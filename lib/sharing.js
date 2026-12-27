'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');

function problem(status, message) {
  return Object.assign(Error(message), { status });
}

// A dashboard owns one collector. Only the local settings file and legacy
// startup arguments can specify directories, never an HTTP request.
function createSharing(port, argVal, collect) {
  const root = path.join(os.homedir(), '.local', 'state', 'burnboard');
  const file = path.join(root, 'sharing-' + port + '.json');
  const modes = ['hub', 'spoke', 'pilot'];
  const dirs = Object.fromEntries(modes.map(mode => [mode, path.join(root, mode)]));
  const exists = (mode, name) => fs.existsSync(path.join(dirs[mode], name));
  let mode = 'standalone', active, timer, issue, busy = true;
  let savedSpokes = [];
  // Browser requests select a known enrollment by an opaque, process-local ID.
  const ids = new Map();
  function idFor(dir) {
    if (!ids.has(dir)) ids.set(dir, randomUUID());
    return ids.get(dir);
  }
  function describe(dir) {
    try {
      const { name, tunnel, host, port } = JSON.parse(fs.readFileSync(path.join(dir,'spoke.json'),'utf8'));
      return { id:idFor(dir), name, endpoint:tunnel || host + ':' + port };
    } catch { return null; }
  }

  function save(next, spoke = dirs.spoke, others = savedSpokes) {
    const temp = file + '.' + randomUUID();
    try {
      fs.mkdirSync(root, { recursive:true, mode:0o700 });
      fs.writeFileSync(temp, JSON.stringify({ mode:next, dirs:{...dirs,spoke}, savedSpokes:others }), { flag:'wx', mode:0o600 });
      fs.renameSync(temp, file);
    } catch {
      try { fs.rmSync(temp, { force:true }); } catch { /* Preserve the save error. */ }
      throw problem(500, 'Could not save sharing preferences. Check permissions and free space.');
    }
  }

  function status() {
    const enrolled = exists('spoke','spoke.json'), paired = exists('pilot','config.json');
    const info = { mode, busy, issue, ...active?.health(), enrolled, paired, hosted:exists('hub','hub.json') };
    if (mode === 'hub') info.enrollmentId = idFor(dirs.hub);
    // Show the destination before asking permission to reconnect. Keep the
    // stored configuration, including certificates, on the server.
    if (enrolled && (mode === 'standalone' || mode === 'spoke')) {
      info.enrollmentId = idFor(dirs.spoke);
      info.savedSpokes = savedSpokes.map(describe).filter(Boolean);
      if (!active) {
        const saved = describe(dirs.spoke);
        info.endpoint = saved?.endpoint;
        info.local = saved?.name;
      }
    }
    if (!active && paired) {
      try { info.peer = JSON.parse(fs.readFileSync(path.join(dirs.pilot,'config.json'),'utf8')).peer; }
      catch { /* The enable action reports invalid settings. */ }
    }
    return info;
  }

  async function enable(next, restore = false, dir = dirs[next]) {
    let service;
    try {
      if (next === 'hub') {
        if (restore && !exists('hub','hub.json')) throw Error('Missing saved hub');
        service = await require('./hub/setup').host(dir);
      } else if (next === 'pilot') service = await require('./pilot/sync').start(dir);
      else service = require('./hub/spoke').start(dir);
    } catch (error) {
      if (error.code === 'EADDRINUSE') throw problem(409, 'The sharing port is in use. Check for another listener.');
      throw problem(400, 'Cannot start sharing. Check Node 24+, OpenSSL, the private setup directory and certificates.');
    }
    if (!restore) {
      const switching = next === 'spoke' && dir !== dirs.spoke;
      if (switching && savedSpokes.includes(dir)) {
        try { await service.status(); }
        catch {
          service.close();
          throw problem(502, 'Could not verify that saved workstation. Your current setup is unchanged.');
        }
      }
      const others = switching ? [dirs.spoke,...savedSpokes.filter(d => d !== dir)] : savedSpokes;
      try { save(next, switching ? dir : dirs.spoke, others); }
      catch (error) { await service.close(); throw error; }
      if (switching) {
        dirs.spoke = dir;
        savedSpokes = others;
        clearInterval(timer);
        active?.close();
      }
    }
    mode = next;
    active = service;
    issue = null;
    const tick = async () => {
      try {
        await collect();
        if (active === service) await service.sync();
      } catch (error) { console.error('Sharing refresh failed', error.code || 'scan error'); }
    };
    timer = setInterval(tick, 60000);
    timer.unref();
    tick();
  }

  async function restore() {
    try {
      let saved;
      try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (saved !== undefined) {
        if (![...modes,'standalone'].includes(saved.mode) ||
            !modes.every(key => path.isAbsolute(saved.dirs[key]))) throw Error('Invalid settings');
        for (const key of modes) dirs[key] = saved.dirs[key];
        savedSpokes = (saved.savedSpokes || []).filter(d => path.isAbsolute(d) && d !== dirs.spoke);
        if (saved.mode !== 'standalone') await enable(saved.mode, true);
        return;
      }
      // Import once. A service manager may keep passing the old flag even
      // after the owner has explicitly disabled sharing.
      const flags = modes.filter(key => argVal('--' + key));
      if (!flags.length) return;
      if (flags.length > 1) throw problem(400, 'Choose one sharing mode in Teams.');
      const [key] = flags;
      dirs[key] = path.resolve(argVal('--' + key));
      if (key === 'spoke' && !exists(key,'spoke.json')) save('standalone');
      else await enable(key);
    } catch (error) {
      issue = error.status ? error.message : 'Cannot read the saved setup. Check your sharing preferences.';
      console.error('Sharing is off.', issue);
    } finally { busy = false; }
  }

  async function command(cmd) {
    if (busy) throw problem(409, 'Sharing settings are changing. Try again shortly.');
    if (cmd?.action === 'status' && active?.setup) return active.setup(cmd);
    busy = true;
    try {
      if (cmd?.action === 'disable') {
        // Even a full disk must not prevent the owner stopping live traffic.
        issue = null;
        try { save('standalone'); }
        catch {
          issue = 'Sharing stopped for this session only. Fix settings permissions or free space and choose Keep standalone before restarting.';
        }
        clearInterval(timer);
        const service = active;
        active = null;
        mode = 'standalone';
        await service?.close();
        if (issue) throw problem(500, issue);
      } else if (cmd?.action === 'enable' && modes.includes(cmd.mode) && !active) {
        await enable(cmd.mode);
      } else if (cmd?.action === 'join' || cmd?.action === 'joinWan' || cmd?.action === 'useSpoke') {
        const enrolled = exists('spoke','spoke.json');
        if (!['standalone','spoke'].includes(mode) || active?.health().operator || (enrolled && cmd.action === 'join'))
          throw problem(403, 'This dashboard cannot accept that invitation.');
        if ((enrolled && cmd.currentId !== idFor(dirs.spoke)) ||
            (!enrolled && (active || cmd.currentId || cmd.action === 'useSpoke')))
          throw problem(409, 'Check the current enrollment in Teams and try again.');
        if (cmd.action === 'useSpoke') {
          const target = savedSpokes.find(d => idFor(d) === cmd.id);
          if (!target) throw problem(409, 'That saved workstation is unavailable. Refresh Teams.');
          await enable('spoke', false, target);
          return { mode };
        }
        const code = typeof cmd.invitation === 'string' ? cmd.invitation.trim() : '';
        if (!code || code.length > 8192) throw problem(400, 'Paste a complete Burnboard invitation.');
        if (cmd.action === 'joinWan' && !code.startsWith('bb2.'))
          throw problem(400, 'Paste the complete Burnboard WAN invitation beginning with bb2.');
        // Keep the current enrollment and its sync running until the new
        // certificate, private database and preferences are all in place.
        const target = enrolled ? path.join(root, 'spoke-' + randomUUID()) : dirs.spoke;
        try {
          await require('../scripts/hub').join(target, code);
        } catch (error) {
          if (enrolled) {
            try { fs.rmdirSync(target); } catch { /* Only remove an empty attempt. */ }
          }
          if (require('./hub/relay').dnsFailure(error))
            throw problem(503, 'DNS could not find the hub. Check the hostname and retry in a minute.');
          throw problem(400, 'Check the invitation and hub connection. Ask for a new code if this one expired or was already used.');
        }
        await enable('spoke', false, target);
        return { joined:true };
      } else if (cmd?.action === 'shareUtilization' && active?.setUtilization) {
        if (cmd.currentId !== idFor(dirs[mode]) || typeof cmd.enabled !== 'boolean')
          throw problem(409,'Check the current workstation in Teams and try again.');
        void active.setUtilization(cmd.enabled);
      } else if (cmd?.action === 'switchRoute' && mode === 'spoke' && active) {
        return await active.switchRoute(cmd.route, cmd.hostname);
      } else if (active?.setup && cmd?.action) {
        return await active.setup(cmd);
      } else throw problem(403, 'Unavailable sharing action. Check your setup in Teams.');
      return { mode };
    } finally { busy = false; }
  }
  return { restore, command, status, get active() { return active; } };
}
module.exports = { createSharing };
