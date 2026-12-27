'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { directory, client } = require('./transport');
const { localOperator } = require('./operator');
const { requireAccess } = require('./registry');
const { openSnapshots } = require('../pilot/store');
const { isLegacy } = require('../pilot/records');
const workstation = require('../workstation');

function start(dir, tunnel, connect) {
  const state = directory(dir);
  const config = JSON.parse(state.read('spoke.json'));
  const local = config.name;
  const lan = config.host + ':' + config.port;
  const controller = new AbortController();
  let send = client(state, config, connect, controller.signal);
  const operator = localOperator(dir, state, config, controller.signal);
  const db = state.open('spoke.sqlite');
  const snapshots = openSnapshots(db, [local]);
  let ready = false, syncing = false, failed = false, lastSync = 0, assignments, isOperator = !!tunnel;
  function save(next) {
    const temp = path.join(dir, 'spoke.json.' + randomUUID());
    try {
      fs.writeFileSync(temp, JSON.stringify(next), {mode:0o600, flag:'wx'});
      fs.renameSync(temp, path.join(dir, 'spoke.json'));
    } catch {
      fs.rmSync(temp, {force:true});
      requireAccess(false, 'Could not save workstation settings. Your connection is unchanged.', 500);
    }
  }
  // Serialize publication and withdrawal without blocking local opt-out or
  // letting a sensor/older hub failure mark usage accounting as failed.
  let publication = Promise.resolve(), utilizationState;
  function publish(enabled) {
    utilizationState = 'pending';
    publication = publication.then(async () => {
      if (controller.signal.aborted || enabled !== config.shareUtilization) return;
      const sample = enabled ? workstation.summary(await workstation.snapshot()) : null;
      if (controller.signal.aborted || enabled !== config.shareUtilization) return;
      await send('/utilization',{sample});
      if (enabled === config.shareUtilization) utilizationState = 'sent';
    }).catch(() => {
      if (enabled === config.shareUtilization) utilizationState = 'failed';
    });
    return publication;
  }
  function setUtilization(enabled) {
    save({...config,shareUtilization:enabled});
    config.shareUtilization = enabled;
    return publish(enabled);
  }
  async function switchRoute(route, hostname) {
    const wan = route === 'wan';
    requireAccess(!tunnel && (wan ? !config.tunnel : route === 'lan' && config.tunnel && config.returnToLan),
      'This route is unavailable. Refresh Teams.', 409);
    const next = { ...config };
    if (wan) {
      requireAccess(!await operator.available(), 'The hub computer stays connected locally.');
      // Resolve the destination from the authenticated hub. The browser
      // can confirm the advertised name but cannot supply a new endpoint.
      const info = await send('/status').catch(() => null);
      requireAccess(info, 'Connect to the LAN hub before switching to WAN.', 503);
      requireAccess(info.wanHostname && info.wanHostname === hostname,
        'The WAN route changed. Refresh Teams and try again.', 409);
      next.tunnel = info.wanHostname;
      next.returnToLan = true;
    } else {
      // Recovery must work even if the tunnel is offline.
      delete next.tunnel;
      delete next.returnToLan;
    }
    const probe = client(state, next, connect, controller.signal);
    const status = await probe('/status').catch(() => null);
    requireAccess(status?.hub && status.local === local && (!wan || status.wanHostname === next.tunnel),
      'Could not verify the hub over ' + (wan ? 'WAN' : 'LAN') + '. Your connection is unchanged.', 502);
    requireAccess(!syncing, 'A sync is in progress. Try again in a moment.', 409);
    save(next);
    config.tunnel = next.tunnel;
    config.returnToLan = next.returnToLan;
    send = probe;
    lastSync = 0;
    failed = false;
    void sync();
    return { route };
  }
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
      if (config.shareUtilization === true) await publish(true);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (!failed) console.error('Hub upload failed. Retrying every minute.', e.code || e.status);
      failed = true;
    } finally { syncing = false; }
  }
  return {
    hub:true, sync, switchRoute, setUtilization,
    collect(rows, repoKey) {
      ready = false;
      snapshots.collect(local, rows, repoKey);
      ready = true;
    },
    async status() {
      const info = await send('/status');
      isOperator = info.role === 'admin' && (!!tunnel || await operator.available());
      return { ...info, viaTunnel:!!config.tunnel, operator:isOperator };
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
      const dashboard = await send('/teams?utilization=1');
      assignments = dashboard.teams.filter(team => team.stations.includes(local)).length;
      return { ...dashboard, viaTunnel:!!config.tunnel, syncing, failed, ready,
        hubEndpoint:config.tunnel || lan };
    },
    async administer(cmd) {
      if (cmd?.action === 'sync') { await sync(); return; }
      return send('/teams', cmd);
    },
    health: () => ({ local, operator:isOperator, viaTunnel:!!config.tunnel,
      shareUtilization:config.shareUtilization === true, utilizationState,
      endpoint:config.tunnel || lan, lanEndpoint:config.returnToLan ? lan : undefined,
      failed, syncing, lastSync, assignments }),
    close() {
      controller.abort();
      db.close();
    },
  };
}
module.exports = { start };
