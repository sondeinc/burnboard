'use strict';

const { directory, client } = require('./transport');
const { localOperator } = require('./operator');
const { requireAccess } = require('./registry');
const { openSnapshots } = require('../pilot/store');
const { isLegacy } = require('../pilot/records');

function start(dir, tunnel) {
  const state = directory(dir);
  const config = JSON.parse(state.read('spoke.json'));
  const local = config.name;
  const endpoint = config.tunnel || config.host + ':' + config.port;
  const controller = new AbortController();
  const send = client(state, config, undefined, controller.signal);
  const operator = localOperator(dir, state, config, controller.signal);
  const db = state.open('spoke.sqlite');
  const snapshots = openSnapshots(db, [local]);
  let ready = false, syncing = false, failed = false, lastSync = 0, assignments;
  async function sync() {
    if (!ready || syncing) return;
    syncing = true;
    try {
      let legacy = true;
      const known = await send('/known', undefined, headers => { legacy = isLegacy(headers); });
      controller.signal.throwIfAborted();
      const receipt = await send('/upload', snapshots.batch(local, known, legacy));
      assignments = receipt.assignments; // Older hubs omit this field.
      failed = false;
      lastSync = Date.now();
    } catch (e) {
      if (controller.signal.aborted) return;
      if (!failed) console.error('Hub upload failed. Retrying every minute.', e.code || e.status);
      failed = true;
    } finally { syncing = false; }
  }
  return {
    hub:true, sync,
    collect(rows, repoKey) {
      ready = false;
      snapshots.collect(local, rows, repoKey);
      ready = true;
    },
    async status() {
      const info = await send('/status');
      return { ...info, viaTunnel:!!config.tunnel,
        operator:info.role === 'admin' && (!!tunnel || await operator.available()) };
    },
    async setup(command) {
      if (!tunnel) return operator.command(command);
      requireAccess((await send('/status')).role === 'admin');
      return tunnel.command(command);
    },
    query: q => send('/usage?' + q),
    list: () => send('/teams?list=1'),
    alerts: () => send('/teams?alerts=1'),
    async dashboard() {
      const dashboard = await send('/teams');
      assignments = dashboard.teams.filter(team => team.stations.includes(local)).length;
      return { ...dashboard, viaTunnel:!!config.tunnel, syncing, failed, ready,
        hubEndpoint:endpoint };
    },
    async administer(cmd) {
      if (cmd?.action === 'sync') { await sync(); return; }
      return send('/teams', cmd);
    },
    health: () => ({ local, endpoint, failed, syncing, lastSync, assignments }),
    close() {
      controller.abort();
      db.close();
    },
  };
}
module.exports = { start };
