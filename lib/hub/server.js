'use strict';

const https = require('node:https');
const { encode, decode } = require('../pilot/sync');
const { openSnapshots } = require('../pilot/store');
const { fields, capability } = require('../pilot/records');
const { directory, options, endpoint } = require('./transport');
const { registry, requireAccess } = require('./registry');
const { reports } = require('./reports');
const { controller, invitation } = require('./tunnel');
const operator = require('./operator');

function openHub(dir) {
  const state = directory(dir);
  const address = { ...JSON.parse(state.read('hub.json')), ca:state.read('cert.pem') };
  endpoint(address);
  const db = state.open('hub.sqlite');
  const devices = registry(db, direct => direct ? address : invitation(dir, address));
  return { state, db, devices, address };
}
function serve(dir, dependencies) {
  const { state, db, devices, address } = openHub(dir);
  const snapshots = openSnapshots(db, devices.devices().map(d => d.name));
  // Display only. Remember the last authenticated route, never a peer IP.
  // The Cloudflare relay supplies a duplex stream without a TCP peer address.
  const routes = new Map();
  const api = reports(db, devices, snapshots, routes);
  const credentials = options(state);
  const context = () => ({ ...credentials, ca:devices.devices().filter(d => !d.revoked).map(d => d.cert) });
  let control;
  function updateTrust() {
    const next = context();
    server.setSecureContext(next);
    control?.setSecureContext(next);
  }
  async function dispatch(req) {
    const url = new URL(req.url, 'https://hub');
    const route = url.pathname;
    // Enrollment is the sole exception to CA verification. TLS proves possession
    // of the presented key. The one-time invitation binds it to a station and role.
    if (route === '/v1/enroll' && req.method === 'POST') {
      requireAccess(Number(req.headers['content-length']) <= 1024);
      const data = await decode(req);
      fields(data, ['code']);
      const name = devices.enroll(data.code, req.socket.getPeerX509Certificate());
      routes.delete(name);
      api.addStation(name);
      updateTrust();
      return { name };
    }
    let actor = devices.authenticate(req.socket);
    // The operator also probes the tunnel via /status from the hub itself.
    // Those tests must not change the workstation's displayed route.
    if (route === '/v1/known' || route === '/v1/teams') {
      const peer = req.socket.remoteAddress;
      routes.set(actor.name, !peer ? 'tunnel' : peer === req.socket.localAddress ? 'host' : 'lan');
    }
    if (req.method === 'GET') {
      if (route === '/v1/known') return snapshots.known(actor.name);
      if (['/v1/status','/v1/teams','/v1/usage'].includes(route)) {
        const result = api.read(actor, route.slice(3), url.searchParams);
        // Only authenticated stations learn the verified public hostname.
        if (result.hub) result.wanHostname = server.tunnel.wanHostname;
        return result;
      }
    }
    if (req.method === 'POST' && ['/v1/upload','/v1/teams','/v1/utilization'].includes(route)) {
      if (route === '/v1/utilization') requireAccess(Number(req.headers['content-length']) <= 512);
      const body = await decode(req);
      // A long upload may have been revoked or demoted during decompression.
      actor = devices.authenticate(req.socket);
      if (route === '/v1/utilization') {
        fields(body,['sample']);
        api.utilization(actor.name,body.sample);
        return { ok:true };
      }
      if (route === '/v1/upload') {
        snapshots.accept(actor.name, body);
        return { ok:true, assignments:api.assignments(actor.name) };
      }
      if (body.action === 'invite' && body.wanHostname !== undefined)
        requireAccess(body.wanHostname === server.tunnel.wanHostname,
          'The WAN route changed. Refresh Teams before inviting a workstation.', 409);
      const invitation = api.write(actor, body);
      if (body.action === 'revoke') updateTrust();
      return { invitation };
    }
    requireAccess(false, 'Unknown hub route.', 404);
  }
  function listener(handle) {
    return https.createServer({ ...context(), requestCert:true, rejectUnauthorized:false,
      requestTimeout:30000, headersTimeout:10000 }, async (req, res) => {
      let status = 200, bytes;
      try {
        bytes = await encode(await handle(req));
      } catch (e) {
        status = e.status || 400;
        bytes = await encode({ error:e.status ? e.message : 'Invalid hub request.' });
      }
      res.writeHead(status, { 'Cache-Control':'no-store', 'Content-Type':'application/gzip', ...capability, Connection:'close' });
      res.end(bytes);
    });
  }
  const server = listener(dispatch);
  server.tunnel = controller(dir, server, address, dependencies);
  server.once('listening', () => {
    if (dependencies?.dedicated && process.platform !== 'win32') {
      control = listener(req => operator.dispatch(req, devices, server.tunnel));
      operator.listen(server, control, address.ca);
    }
    server.tunnel.start();
  });
  server.on('close', () => db.close());
  return server.listen(address.port, address.host);
}
module.exports = { serve, openHub };
