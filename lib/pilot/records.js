'use strict';

const { createHash } = require('node:crypto');
const { rateFor, RATES } = require('../pricing');
const { modelGroups } = require('../model-facets');
const { usageReport } = require('../usage-report');

const repos = ['Sonde', 'Burnboard', 'Other'];
const sources = ['codex', 'claude', 'antigravity'];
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
  check(digest(r.id) && sources.includes(r.source) && typeof r.isSubagent === 'boolean' &&
    repos.includes(r.repo) && efforts.includes(r.effort) && Array.isArray(r.requestUsage));
  for (const p of r.requestUsage) {
    fields(p, ['key','at','model','cls','tokens','reasoning','agents','claude']);
    fields(p.cls, ['i','cc','cr','o','ccLong']);
    check(digest(p.key) && models.has(p.model) && (p.at === null || (count(p.at) && p.at < 4102444800000)) &&
      [p.tokens,p.agents,p.claude,p.reasoning,...Object.values(p.cls)].every(count));
  }
  return r;
}

// A peer refuses a whole upload if it holds a source or model it does not know.
// Each side therefore names the sources it accepts in an HTTP header, which
// versions that predate the header ignore. Without it, send only what the first
// protocol version allowed so the rest of the usage keeps syncing.
const HEADER = 'burnboard-sources';
const capability = { [HEADER]: sources.join(',') };
const isLegacy = headers => !String(headers?.[HEADER] || '').split(',').includes('antigravity');
function legacyRecord(r) {
  if (r.source === 'antigravity') return null;
  if (!r.requestUsage.some(p => p.model.startsWith('gemini-'))) return r;
  return { ...r, requestUsage: r.requestUsage.map(p => p.model.startsWith('gemini-') ? { ...p, model: 'unknown' } : p) };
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
  return { records, duplicates, facets: facetsFor(records, repos) };
}

function facetsFor(records, labels) {
  return { repos: labels, modelGroups: modelGroups(records),
    efforts: efforts.slice(1).filter(e => records.some(r => r.effort === e)) };
}

const inTeam = (r, team) => team.stations.includes(r.station) && team.repos.includes(r.repo);

function comparisonLines(keys, stations, teams) {
  check(keys.length <= 8 && new Set(keys).size === keys.length);
  return keys.map(key => {
    const [kind, value, extra] = key.split(':');
    check(value && extra === undefined);
    if (kind === 'team') {
      const team = teams.find(t => t.id === value);
      check(team);
      return { key, label: team.name, includes: r => inTeam(r, team) };
    }
    check((kind === 'station' && stations.has(value)) || (kind === 'repo' && repos.includes(value)));
    return { key, label: value, includes: r => r[kind] === value };
  });
}

function report(view, q, now = Date.now(), team, comparisons = []) {
  const group = q.get('group') || 'model';
  const dimensions = {
    station: r => r.station, repo: r => r.repo,
    provider: r => ({ codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' })[r.source],
    level: r => r.isSubagent ? 'Subagent' : 'Parent agent',
    effort: r => r.effort || 'Unspecified',
  };
  check(['model','day'].includes(group) || Object.hasOwn(dimensions, group));
  const selected = [];
  const records = team ? view.records.filter(r => inTeam(r, team)) : view.records;
  for (const r of records) {
    if (!r.isSubagent || q.get('subagents') === '1') {
      if (['source','effort','repo','station'].some(k => q.get(k) && q.get(k) !== r[k])) continue;
      const model = q.get('model');
      if (model && !r.models.includes(model)) continue;
      selected.push(model ? { ...r, requestUsage: r.requestUsage.filter(p => p.model === model) } : r);
    }
  }
  const result = usageReport(selected, dimensions[group] ? 'repo' : group,
    dimensions[group] || dimensions.repo, q.get('range'), now, comparisons);
  return { ...result, group, facets: team ? facetsFor(records, team.repos) : view.facets };
}
module.exports = { repos, capability, isLegacy, legacyRecord, project, validate, combine, report, comparisonLines, check, fields, hash, digest };
