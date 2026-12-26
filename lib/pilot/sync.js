'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const tls = require('node:tls');
const net = require('node:net');
const { X509Certificate } = require('node:crypto');
const { promisify } = require('node:util');
const { gzip, gunzip } = require('node:zlib');
const { fields, check, repos, capability, isLegacy } = require('./records');
const { openStore } = require('./store');
const zip = promisify(gzip), unzip = promisify(gunzip);
const LIMIT = 64 * 1024 * 1024;

async function encode(data) {
  const raw = JSON.stringify(data);
  check(Buffer.byteLength(raw) <= LIMIT);
  return zip(raw);
}
async function decode(stream) {
  let size = 0;
  const parts = [];
  for await (const part of stream) {
    size += part.length;
    check(size <= LIMIT);
    parts.push(part);
  }
  return JSON.parse(await unzip(Buffer.concat(parts), { maxOutputLength: LIMIT }));
}

// The listener exposes only the two sync operations. It has no dashboard,
// transcript, shell or local account endpoints. A peer cannot select its name.
function listen(store, options, received = () => {}) {
  const server = https.createServer({ ...options, requestCert: true, rejectUnauthorized: true,
    requestTimeout: 30000, headersTimeout: 10000 }, async (req, res) => {
    if (!req.socket.authorized || req.socket.getPeerCertificate().fingerprint256 !== options.pin) {
      res.writeHead(403).end(); return;
    }
    if (req.url !== '/v1/sync' || !['POST','PUT'].includes(req.method)) {
      res.writeHead(404).end(); return;
    }
    try {
      const data = await decode(req);
      if (req.method === 'POST') {
        fields(data, ['v','known']);
        check(data.v === 1);
        const reply = await encode({ known: store.known(), batch: store.batch(data.known, isLegacy(req.headers)) });
        res.writeHead(200, { 'Content-Type': 'application/gzip', ...capability }).end(reply);
      } else {
        store.accept(data);
        received();
        res.writeHead(204).end();
      }
    } catch { res.writeHead(400).end(); }
  });
  return server;
}

async function send({ stop, ...options }, method, data) {
  const body = await encode(data);
  stop?.throwIfAborted();
  return new Promise((resolve,reject) => {
    const req = https.request({ ...options, method, path: '/v1/sync', agent: false,
      headers: { 'Content-Type': 'application/gzip', 'Content-Length': body.length, ...capability },
      checkServerIdentity(host, cert) {
        return tls.checkServerIdentity(host, cert) ||
          (cert.fingerprint256 !== options.pin ? new Error('Wrong peer') : undefined);
      }, signal: stop ? AbortSignal.any([stop, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) }, res => {
      if (res.statusCode === 204 && method === 'PUT') { res.resume(); resolve(); }
      else if (res.statusCode === 200 && method === 'POST')
        resolve(decode(res).then(data => ({ data, legacy: isLegacy(res.headers) })));
      else { res.resume(); reject(new Error('Sync refused')); }
    });
    req.on('error',reject);
    req.end(body);
  });
}
async function exchange(store, options) {
  const { data: reply, legacy } = await send(options, 'POST', { v: 1, known: store.known() });
  options.stop?.throwIfAborted();
  fields(reply, ['batch','known']);
  store.accept(reply.batch);
  await send(options, 'PUT', store.batch(reply.known, legacy));
}

async function start(dir) {
  const read = file => fs.readFileSync(path.join(dir,file));
  const config = JSON.parse(read('config.json'));
  const { local, peer, role, host, port } = config;
  check((fs.statSync(dir).mode & 0o077) === 0 && (fs.statSync(path.join(dir,'key.pem')).mode & 0o077) === 0);
  check([local,peer].every(n => typeof n === 'string' && /^[a-z0-9-]{1,40}$/.test(n)) && local !== peer);
  check(['listen','connect'].includes(role) && net.isIPv4(host) &&
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host) &&
    Number.isInteger(port) && port > 1023 && port < 65536);
  const ca = read('peer.pem');
  const options = { ca, cert: read('cert.pem'), key: read('key.pem'), minVersion: 'TLSv1.3',
    pin: new X509Certificate(ca).fingerprint256 };
  tls.createSecureContext(options);
  const filename = path.join(dir, 'usage.sqlite');
  const store = openStore(filename, local, peer);
  fs.chmodSync(filename, 0o600);
  const expires = [options.cert, ca].map(pem => Date.parse(new X509Certificate(pem).validTo));
  const controller = new AbortController();
  let shutdown, lastSync = 0;
  if (role === 'listen') {
    const server = listen(store, options, () => { lastSync = Date.now(); });
    shutdown = require('../sharing-listener').trackConnections(server);
    try {
      server.listen(port, host);
      await require('node:events').once(server, 'listening');
    } catch (error) {
      await shutdown();
      store.close();
      throw error;
    }
  }
  let syncing = false, failed = false, collected = 0;
  function status() {
    return { ...store.status(), repos, paused: store.admin.config().paused };
  }
  async function sync() {
    if (!collected || syncing || role !== 'connect' || store.admin.config().paused) return false;
    syncing = true;
    try {
      await exchange(store, { ...options, host, port, stop:controller.signal });
      lastSync = Date.now();
      failed = false;
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      if (!failed) console.error('Pilot sync unavailable. Will retry.', error.code || 'peer rejected exchange');
      failed = true;
      return false;
    } finally { syncing = false; }
  }
  return {
    collect(rollups, repoKey) {
      if (Date.now() - collected < 20000) return;
      store.collect(rollups, repoKey);
      collected = Date.now();
    },
    sync, status,
    health() {
      return { local, peer, paused:store.admin.config().paused, failed, syncing, lastSync };
    },
    async close() {
      controller.abort();
      if (shutdown) await shutdown();
      store.close();
    },
    query(q) {
      const result = store.query(q);
      result.pilot.paused = store.admin.config().paused;
      return result;
    },
    list() { return store.admin.config().teams.map(({id,name,stations,repos}) => ({id,name,stations,repos})); },
    alerts() {
      if (!store.admin.config().teams.some(t => t.budget)) return { count: 0, reached: false };
      const active = store.dashboard().teams.filter(t => t.forecast.alert);
      return { count: active.length, reached: active.some(t => t.forecast.alert === 'reached') };
    },
    dashboard() {
      return { ...store.dashboard(), role, expires, syncing, failed, ready: !!collected };
    },
    async administer(command) {
      if (['sync','pause','resume'].includes(command?.action)) {
        if (role !== 'connect' || syncing || (command.action === 'sync' && (!collected || store.admin.config().paused)))
          throw Object.assign(new Error('Sync is unavailable. Refresh and retry.'), { status: 409 });
        if (command.action === 'sync') {
          if (Object.keys(command).length !== 1) throw Object.assign(new Error('Unexpected fields.'), {status:400});
          await sync();
          return;
        }
      }
      store.admin.change(command);
      if (command.action === 'resume') await sync();
    },
  };
}
module.exports = { start, listen, exchange, encode, decode };
