'use strict';

const { createHash } = require('node:crypto');
const { rateFor, RATES } = require('../pricing');
const { modelGroups } = require('../model-facets');
const { usageReport } = require('../usage-report');

const repos = ['Sonde', 'Burnboard', 'Other'];
const efforts = ['', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const models = new Set([...RATES.map(r => r.id), 'codex-auto-review', 'unknown']);
const hash = text => createHash('sha256').update(text).digest('hex');
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
function check(condition) {
  if (!condition) throw new Error('Invalid pilot data');
}
function fields(obj, names) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === names.length && names.every(k => Object.hasOwn(obj, k)));
}

// Construct from an explicit allowlist. Never spread a rollup into a wire object.
function project(record, repo) {
  const name = String(repo || '').toLowerCase();
  const id = hash(record.source + '/' + record.id);
  const occurrences = new Map();
  const requestUsage = [];
  for (const p of record.requestUsage || []) {
    const at = Number.isSafeInteger(p.at) ? p.at : null;
    const n = occurrences.get(at) || 0;
    occurrences.set(at, n + 1);
    const { i, cc, cr, o, ccLong } = p.cls;
    requestUsage.push({
      key: p.messageKey || hash(id + '/' + at + '/' + n), at,
      model: rateFor(p.model)?.id || (record.autoReview ? 'codex-auto-review' : 'unknown'),
      cls: { i, cc, cr, o, ccLong: ccLong ?? 0 }, tokens: p.tokens,
      reasoning: p.reasoning ?? 0, agents: p.agents ?? 0, claude: p.claude ?? 0,
    });
  }
  return {
    id, source: record.source, isSubagent: !!record.isSubagent,
    effort: efforts.includes(record.effort) ? record.effort : '',
    repo: repos.find(r => name === r.toLowerCase() || name === 'sondeinc/' + r.toLowerCase()) || 'Other',
    requestUsage,
  };
}

function validate(r) {
  fields(r, ['id','source','repo','effort','isSubagent','requestUsage']);
  check(digest(r.id) && ['codex','claude'].includes(r.source) && typeof r.isSubagent === 'boolean' &&
    repos.includes(r.repo) && efforts.includes(r.effort) && Array.isArray(r.requestUsage));
  for (const p of r.requestUsage) {
    fields(p, ['key','at','model','cls','tokens','reasoning','agents','claude']);
    fields(p.cls, ['i','cc','cr','o','ccLong']);
    check(digest(p.key) && models.has(p.model) && (p.at === null || (count(p.at) && p.at < 4102444800000)) &&
      [p.tokens,p.agents,p.claude,p.reasoning,...Object.values(p.cls)].every(count));
  }
  return r;
}

// Deduplicate before filtering. Prefer the most complete copy, breaking ties
// by station name so both workstations give the same attribution.
function combine(stations) {
  const copies = [];
  for (const [station, rows] of stations) {
    for (const r of rows) copies.push({ ...r, station });
  }
  copies.sort((a,b) => b.requestUsage.length - a.requestUsage.length ||
    a.station.localeCompare(b.station) || a.id.localeCompare(b.id));
  const sessions = new Map(), seen = new Set();
  let duplicates = 0;
  for (const r of copies) {
    let owner = sessions.get(r.id);
    for (const p of r.requestUsage) {
      if (seen.has(p.key)) { duplicates++; continue; }
      seen.add(p.key);
      if (!owner) {
        owner = { ...r, requestUsage: [] };
        sessions.set(r.id, owner);
      }
      owner.requestUsage.push(p);
    }
  }
  const records = [...sessions.values()];
  for (const r of records) r.models = [...new Set(r.requestUsage.map(p => p.model))];
  const facets = { repos, modelGroups: modelGroups(records), efforts: efforts.slice(1).filter(e => records.some(r => r.effort === e)) };
  return { records, duplicates, facets };
}

function report(view, q, now = Date.now()) {
  const group = q.get('group') || 'model';
  check(['model','day','repo','station'].includes(group));
  const selected = [];
  for (const r of view.records) {
    if (!r.isSubagent || q.get('subagents') === '1') {
      if (['source','effort','repo','station'].some(k => q.get(k) && q.get(k) !== r[k])) continue;
      const model = q.get('model');
      if (model && !r.models.includes(model)) continue;
      selected.push(model ? { ...r, requestUsage: r.requestUsage.filter(p => p.model === model) } : r);
    }
  }
  const result = usageReport(selected, group === 'station' ? 'repo' : group,
    r => group === 'station' ? r.station : r.repo, q.get('range'), now);
  return { ...result, group, facets: view.facets };
}
module.exports = { project, validate, combine, report, check, fields, hash, digest };
