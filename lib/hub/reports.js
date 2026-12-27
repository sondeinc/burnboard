'use strict';

const { openTeams, overview } = require('../pilot/teams');
const { comparisonLines, report, repos, fields } = require('../pilot/records');
const { requireAccess } = require('./registry');

// The hub is the only authority. Authorize station/repository pairs before
// deduplication so even copied sessions, facets and totals respect membership.
function reports(db, registry, snapshots, routes) {
  const names = registry.devices().map(d => d.name);
  const groups = openTeams(db, names, 'hub-v1');
  // The authenticated alias and hub clock are authoritative. Never write
  // utilization into the usage database or accept IDs from the sender.
  const samples = new Map();
  function utilization(name, value) {
    if (value !== null) {
      fields(value, ['cpu','ram','gpu','vram','disk','wsl']);
      requireAccess(typeof value.wsl === 'boolean' &&
        [value.cpu,value.ram,value.gpu,value.vram,value.disk].every(n =>
          n === null || (Number.isInteger(n) && n >= 0 && n <= 100)), 'Invalid workstation readings.', 400);
    }
    clearTimeout(samples.get(name)?.timer);
    samples.delete(name);
    if (value) {
      const at = Date.now();
      const timer = setTimeout(() => samples.delete(name), 120000).unref();
      samples.set(name, { data:{ ...value, at }, timer });
    }
  }
  function addStation(name) {
    utilization(name,null);
    if (!names.includes(name)) names.push(name);
    snapshots.addStation(name);
  }
  function read(actor, path, q) {
    const config = groups.config();
    const admin = actor.role === 'admin';
    const teams = config.teams.filter(t => admin || t.stations.includes(actor.name));
    if (path === '/teams' && q.has('list'))
      return teams.map(({id,name,stations,repos}) => ({id,name,stations,repos}));
    if (path === '/teams' && q.has('alerts') && !teams.some(t => t.budget))
      return { count:0, reached:false };
    const visible = new Set(admin ? names : teams.flatMap(t => t.stations));
    const allowed = new Set(teams.flatMap(t => t.stations.flatMap(s => t.repos.map(r => s + '/' + r))));
    const view = snapshots.current(admin ? undefined : (s, r) => allowed.has(s + '/' + r));
    const stations = snapshots.health().filter(s => visible.has(s.name));
    const status = {
      hub: true, local: actor.name, role: actor.role, stations, repos,
      duplicates: view.duplicates, paused: false,
    };
    if (path === '/status') return status;
    if (path === '/usage') {
      const team = q.has('team') ? teams.find(t => t.id === q.get('team')) : null;
      requireAccess(!q.has('team') || team);
      requireAccess(!q.get('station') || visible.has(q.get('station')));
      const lines = comparisonLines(q.getAll('compare'), visible, teams);
      return { ...report(view, q, Date.now(), team, lines), pilot: status };
    }
    const now = Date.now();
    const totals = overview(view.records, teams, now, stations);
    if (q.has('alerts')) {
      const active = totals.teams.filter(t => t.forecast.alert);
      return { count: active.length, reached: active.some(t => t.forecast.alert === 'reached') };
    }
    const history = admin ? [...config.history, ...registry.history()].sort((a,b) => b.at-a.at).slice(0,20) : [];
    const devices = registry.devices();
    const cards = stations.map(s => {
      const { role, expires, revoked } = devices.find(d => d.name === s.name);
      const sample = q.has('utilization') && !revoked && expires > now && samples.get(s.name)?.data;
      return { ...s, expires, revoked, route:revoked ? null : routes.get(s.name) || null, ...(admin ? { role } : {}),
        ...(sample && now - sample.at < 120000 ? {utilization:sample} : {}) };
    });
    return { ...status, ...totals, stations:cards, history, now, localRoute:routes.get(actor.name),
      ...(admin ? { hubName:require('node:os').hostname().split('.')[0] } : {}),
      timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone, ready:true, revision:config.revision,
      invitations: admin ? registry.pending() : [] };
  }
  function write(actor, cmd) {
    const admin = actor.role === 'admin';
    if (cmd.action === 'budget') {
      fields(cmd, ['action','revision','id','budget','warningPercent']);
      const t = groups.config().teams.find(t => t.id === cmd.id);
      requireAccess(t);
      requireAccess(admin || (actor.role === 'manager' && t.stations.includes(actor.name)));
      const { name, stations, repos } = t;
      groups.change({ action:'edit', revision:cmd.revision, id:t.id,
        team:{ name, stations, repos, budget:cmd.budget, warningPercent:cmd.warningPercent } }, actor.name);
      return;
    }
    requireAccess(admin);
    if (cmd.action === 'invite') return registry.invite(actor.name, cmd.name, cmd.role);
    if (['role','cancel','revoke'].includes(cmd.action)) {
      registry.change(actor.name, cmd);
      if (cmd.action === 'revoke') utilization(cmd.name,null);
      return;
    }
    requireAccess(['create','edit','delete'].includes(cmd.action));
    groups.change(cmd, actor.name);
  }
  // Admin visibility includes every team. Membership counts only explicit
  // assignments for the authenticated workstation.
  function assignments(name) {
    return groups.config().teams.filter(team => team.stations.includes(name)).length;
  }
  return { read, write, addStation, assignments, utilization };
}
module.exports = { reports };
