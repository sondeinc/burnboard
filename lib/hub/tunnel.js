'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { hostname, relay, dnsFailure } = require('./relay');
const { requireAccess } = require('./registry');
const { directory, client } = require('./transport');
const cloudflare = require('./cloudflare');

function config(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir,'tunnel.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}
function invitation(dir, address) {
  const saved = config(dir);
  return saved?.enabled && saved.verified ? { ...address, tunnel:saved.hostname } : address;
}
function controller(dir, hub, address, { request, connect, launch = spawn, relayPort = 44320 } = {}) {
  const origin = 'http://127.0.0.1:' + relayPort;
  const local = name => path.resolve(dir, name);
  const tokenPath = local('connector.token');
  const executable = () => fs.existsSync(local('cloudflared')) ? local('cloudflared') : 'cloudflared';
  let saved = config(dir), bridge, processHandle, retry, busy = false, issue = '', checked = null;
  function replace(name, bytes, mode = 0o600) {
    const temp = local('.' + randomUUID());
    fs.writeFileSync(temp, bytes, { mode, flag:'wx' });
    fs.renameSync(temp, local(name));
  }
  function persist(next) {
    replace('tunnel.json', JSON.stringify(next));
    saved = next;
  }
  function save(info, token) {
    requireAccess(typeof token === 'string' && /^[A-Za-z0-9+/=_-]{40,4096}$/.test(token),
      'Use the tunnel token only, without the install command.', 400);
    replace('connector.token', token);
    persist({ ...info, enabled:true, verified:false });
  }
  async function version() {
    try {
      const {stdout} = await promisify(execFile)(executable(), ['--version'], { timeout:3000 });
      const match = /cloudflared version (\d+)\.(\d+)\.(\d+)/.exec(stdout);
      if (match && (+match[1] > 2025 || (+match[1] === 2025 && +match[2] >= 4))) return match[0];
    } catch { /* Show supported install options. */ }
    return null;
  }
  function startConnector() {
    if (!bridge || processHandle) return;
    const child = launch(executable(), ['tunnel','--no-autoupdate','--metrics','127.0.0.1:0',
      'run','--token-file',tokenPath], {
      stdio:'ignore', cwd:dir, env:{ PATH:process.env.PATH, HOME:dir },
    });
    processHandle = child;
    issue = '';
    child.on('error', () => { issue = 'Cannot start cloudflared. Check installation and file permissions.'; });
    child.once('close', () => {
      if (processHandle !== child) return;
      processHandle = null;
      issue ||= 'Connector stopped. Check the tunnel token. Retrying in 15 seconds.';
      retry = setTimeout(startConnector, 15000);
    });
  }
  async function start() {
    if (!saved?.enabled || bridge) return;
    bridge = relay(hub);
    bridge.listen(relayPort, '127.0.0.1');
    try {
      await once(bridge,'listening');
      startConnector();
    } catch {
      if (bridge?.listening) bridge.shutdown();
      bridge = null;
      issue = 'Cannot start the private relay. Check ' + origin + ' and restart.';
    }
  }
  function stop() {
    clearTimeout(retry);
    bridge?.shutdown();
    bridge = null;
    const child = processHandle;
    processHandle = null;
    child?.kill();
    issue = '';
    checked = null;
  }
  const cleanup = () => processHandle?.kill();
  process.on('exit', cleanup);
  hub.once('close', () => { stop(); process.off('exit',cleanup); });
  async function status() {
    return { ...saved, origin, version:await version(), download:cloudflare.supported ? cloudflare.release : null,
      running:!!processHandle, issue, checked };
  }
  async function command(cmd, operator) {
    if (cmd.action === 'status') return status();
    requireAccess(!busy, 'A tunnel operation is already running.', 409);
    busy = true;
    try {
      if (cmd.action === 'install') {
        requireAccess(!saved, 'Disconnect the current tunnel before installing a connector.', 409);
        replace('cloudflared', await cloudflare.download(request), 0o700);
      } else if (cmd.action === 'publish' || cmd.action === 'attach') {
        requireAccess(!saved, 'Remove the current connection first.', 409);
        requireAccess(await version(), 'Install cloudflared 2025.4.0 or later first.', 400);
        if (cmd.action === 'publish') await cloudflare.provision(cmd, origin, save, request);
        else save({ hostname:hostname(cmd.hostname) }, cmd.token);
        await start();
      } else if (cmd.action === 'test' && saved?.enabled) {
        const state = operator || directory(local('operator'));
        const remote = client(state, { ...address, tunnel:saved.hostname }, connect);
        try {
          const data = await remote('/status');
          requireAccess(data.hub && data.role === 'admin');
          checked = { ok:true, at:Date.now() };
        } catch (error) {
          checked = { ok:false, at:Date.now(), dnsFailed:dnsFailure(error) };
        }
        if (saved.verified !== checked.ok) persist({ ...saved, verified:checked.ok });
      } else if (cmd.action === 'pause' && saved) {
        persist({ ...saved, enabled:false });
        stop();
      } else if (cmd.action === 'resume' && saved) {
        persist({ ...saved, enabled:true });
        await start();
      } else if (cmd.action === 'forget' && saved && !saved.enabled) {
        fs.rmSync(tokenPath,{force:true});
        fs.unlinkSync(local('tunnel.json'));
        saved = undefined;
      } else requireAccess(false, 'Unavailable tunnel action.', 400);
      return await status();
    } finally { busy = false; }
  }
  return { start, command,
    get wanHostname() {
      return saved?.enabled && saved.verified && processHandle && !issue ? saved.hostname : undefined;
    },
  };
}
module.exports = { controller, invitation };
