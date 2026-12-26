'use strict';

const { directory, client } = require('./transport');
const { openSnapshots } = require('../pilot/store');
const { isLegacy } = require('../pilot/records');

function start(dir) {
  const state = directory(dir);
  const config = JSON.parse(state.read('spoke.json'));
  const local = config.name;
  const send = client(state, config);
  const db = state.open('spoke.sqlite');
  const snapshots = openSnapshots(db, [local]);
  let ready = false, syncing = false, failed = false;
  async function sync() {
    if (!ready || syncing) return;
    syncing = true;
    try {
      let legacy = true;
      const known = await send('/known', undefined, headers => { legacy = isLegacy(headers); });
      await send('/upload', snapshots.batch(local, known, legacy));
      failed = false;
    } catch (e) {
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
    status: async () => ({ ...await send('/status'), viaTunnel:!!config.tunnel }),
    query: q => send('/usage?' + q),
    list: () => send('/teams?list=1'),
    alerts: () => send('/teams?alerts=1'),
    async dashboard() {
      return { ...await send('/teams'), viaTunnel:!!config.tunnel, syncing, failed, ready,
        hubEndpoint:config.tunnel || config.host + ':' + config.port };
    },
    async administer(cmd) {
      if (cmd?.action === 'sync') { await sync(); return; }
      return send('/teams', cmd);
    },
    close: () => db.close(),
  };
}
module.exports = { start };
