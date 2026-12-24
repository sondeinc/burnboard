'use strict';

const { randomUUID } = require('node:crypto');
const { usageReport } = require('../usage-report');
const { outlook } = require('./forecast');
const { repos, fields } = require('./records');

// Team definitions live at the reporting authority. They are never in a
// session, a peer manifest, or the MCP status response.
function requireValue(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function shape(obj, keys) {
  try { fields(obj, keys); } catch { requireValue(false, 'Unexpected settings fields.'); }
}
function selection(items, choices) {
  requireValue(Array.isArray(items) && items.length && items.length <= choices.length &&
    new Set(items).size === items.length && items.every(v => choices.includes(v)),
    'Select at least one valid workstation and repository.');
  return choices.filter(v => items.includes(v));
}

function openTeams(db, stations, pair = JSON.stringify(stations)) {
  db.exec('CREATE TABLE IF NOT EXISTS team_config (pair TEXT PRIMARY KEY, revision INTEGER, settings TEXT)');
  const read = db.prepare('SELECT * FROM team_config WHERE pair=?');
  function config() {
    const row = read.get(pair);
    return row ? { ...JSON.parse(row.settings), revision: row.revision }
      : { revision: 0, teams: [], history: [], paused: false };
  }
  function change(command, actor) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const { teams, revision, history, paused } = config();
      const action = command?.action;
      const editing = action === 'edit' || action === 'delete';
      const saving = action === 'create' || action === 'edit';
      requireValue(saving || editing || action === 'pause' || action === 'resume', 'Unknown action.');
      shape(command, ['action','revision', ...(editing ? ['id'] : []), ...(saving ? ['team'] : [])]);
      requireValue(command.revision === revision, 'Settings changed. Refresh and try again.', 409);
      const index = teams.findIndex(t => t.id === command.id);
      if (editing) requireValue(index >= 0, 'Team no longer exists.', 404);
      let name = teams[index]?.name;
      if (saving) {
        const t = command.team;
        const custom = Object.hasOwn(t ?? {}, 'warningPercent');
        shape(t, ['name','budget','stations','repos', ...(custom ? ['warningPercent'] : [])]);
        const warningPercent = custom ? t.warningPercent : teams[index]?.warningPercent ?? 80;
        requireValue(Number.isInteger(warningPercent) && warningPercent >= 1 && warningPercent < 100,
          'Choose a warning percentage from 1 to 99.');
        requireValue(typeof t.name === 'string' && t.name.trim().length > 0 && t.name.length <= 60 &&
          !/[\p{Cc}\p{Cf}]/u.test(t.name), 'Use a team name of 1–60 characters.');
        name = t.name.trim().normalize();
        requireValue(!teams.some((other,i) => i !== index && other.name.toLowerCase() === name.toLowerCase()),
          'A team already has that name.');
        requireValue(t.budget === null || (Number.isFinite(t.budget) && t.budget > 0 &&
          t.budget <= 1e9 && Math.round(t.budget * 100) / 100 === t.budget),
          'Enter a positive USD budget with at most two decimals, or leave it blank.');
        requireValue(editing || teams.length < 50, 'This pilot supports up to 50 teams.');
        teams[editing ? index : teams.length] = { id: editing ? command.id : randomUUID(), name,
          stations: selection(t.stations, stations), repos: selection(t.repos, repos), budget: t.budget, warningPercent };
      } else if (editing) teams.splice(index, 1);
      history.unshift({ at: Date.now(), action, name, ...(actor ? { actor } : {}) });
      const settings = { teams, history: history.slice(0,20),
        paused: action === 'pause' || (paused && action !== 'resume') };
      db.prepare('INSERT OR REPLACE INTO team_config VALUES(?,?,?)').run(pair, revision + 1, JSON.stringify(settings));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function scope(id) {
    const team = config().teams.find(t => t.id === id);
    requireValue(team, 'Unknown team.', 404);
    return team;
  }
  return { config, change, scope };
}

// Price each deduplicated request once, even when teams overlap. Grouping
// by station and repository bounds the number of reports to one per populated bucket.
function overview(records, teams, now = Date.now(), stations = []) {
  const buckets = new Map();
  for (const r of records) {
    const key = r.station + '/' + r.repo;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
  }
  const stats = () => ({ tokens: 0, requests: 0, unpriced: 0, usd: 0, daily: Array(30).fill(0),
    hasHistory: false, spend: Array.from({ length:30 }, () => ({ usd:0, requests:0, unpriced:0 })) });
  const all = stats();
  const rows = teams.map(team => ({ warningPercent: 80, ...team, usage: stats() }));
  for (const group of buckets.values()) {
    const { station, repo } = group[0];
    const { grand, series } = usageReport(group, 'repo', r => r.repo, '30d', now);
    // A short history must not be extrapolated as a full week of observations.
    const cutoff = series.at(-7).at;
    const hasHistory = group.some(r => r.requestUsage.some(p => Number.isFinite(p.at) && p.at < cutoff));
    const targets = rows.filter(t => t.stations.includes(station) && t.repos.includes(repo));
    for (const to of [all, ...targets.map(t => t.usage)]) {
      for (const k of ['tokens','requests','unpriced']) to[k] += grand[k];
      to.usd += grand.cost.total;
      to.hasHistory ||= hasHistory;
      series.forEach(({ values }, i) => {
        for (const v of Object.values(values)) {
          to.daily[i] += v.tokens;
          for (const key of ['usd','requests','unpriced']) to.spend[i][key] += v[key];
        }
      });
    }
  }
  for (const t of rows) {
    const stale = stations.some(s => s.stale && t.stations.includes(s.name));
    t.forecast = outlook(t.usage, t.budget, t.warningPercent, stale);
  }
  return { all, teams: rows, repos };
}
module.exports = { openTeams, overview };
