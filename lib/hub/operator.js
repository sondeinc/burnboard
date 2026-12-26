'use strict';

// The dedicated hub and its local dashboard share a private Unix socket.
// Discover it by the pinned hub identity, independent of both state paths.
// No operator endpoint is registered on the LAN or WebSocket listeners.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { X509Certificate } = require('node:crypto');
const { client, directory } = require('./transport');
const { requireAccess } = require('./registry');
const { decode } = require('../pilot/sync');

function socketPath(ca, create = false) {
  const root = path.join(os.homedir(), '.local', 'state', 'burnboard', 'control');
  if (create) fs.mkdirSync(root, {recursive:true, mode:0o700});
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    throw Error('Private operator directory required.');
  const id = new X509Certificate(ca).fingerprint256.replaceAll(':','').slice(0,16);
  const file = path.join(root, id + '.sock');
  if (Buffer.byteLength(file) > 103) throw Error('Operator socket path is too long.');
  return file;
}

function listen(hub, control, ca) {
  const unavailable = e => console.warn('Local tunnel controls unavailable.', e.code || e.message);
  control.on('error', unavailable);
  hub.once('close', () => control.close());
  try {
    const file = socketPath(ca, true);
    // Called only after binding the dedicated hub successfully. A previous
    // service process can leave its socket behind on abrupt shutdown.
    if (fs.lstatSync(file, {throwIfNoEntry:false})?.isSocket()) fs.unlinkSync(file);
    control.listen(file);
  } catch (e) { unavailable(e); }
}

function localOperator(dir, state, config, signal) {
  function socket() {
    if (config.tunnel || process.platform === 'win32') return;
    try {
      const file = socketPath(config.ca);
      if (file && fs.lstatSync(file).isSocket()) return file;
    } catch { /* A normal remote spoke has no control directory. */ }
  }
  async function send(command) {
    const file = socket();
    requireAccess(!!file, 'Open Cloudflare Tunnel on the hub computer.');
    const request = client(state, config, undefined, signal, file);
    // Only the local dashboard supplies the enrolled directory. Browser
    // input can never override it or select a socket.
    return request('/operator', command && { command, spokeDir:path.resolve(dir) });
  }
  return {
    async available() {
      try { return (await send()).operator === true; }
      catch { return false; }
    },
    command:send,
  };
}

async function dispatch(req, devices, tunnel) {
  requireAccess(req.url === '/v1/operator');
  requireAccess(devices.authenticate(req.socket).role === 'admin');
  if (req.method === 'GET') return { operator:true };
  requireAccess(req.method === 'POST' && Number(req.headers['content-length']) <= 16384);
  const { command, spokeDir } = await decode(req);
  requireAccess(devices.authenticate(req.socket).role === 'admin');
  // The public-route probe must use this very same workstation identity.
  // Never copy the key, enroll another admin or let the browser supply a path.
  let state;
  if (command.action === 'test') {
    state = directory(spokeDir);
    requireAccess(new X509Certificate(state.read('cert.pem')).fingerprint256 ===
      req.socket.getPeerX509Certificate().fingerprint256);
  }
  return tunnel.command(command, state);
}

module.exports = { listen, localOperator, dispatch };
