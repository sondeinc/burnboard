'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const tls = require('node:tls');
const { X509Certificate } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { encode, decode } = require('../pilot/sync');

function directory(dir) {
  const stat = fs.statSync(dir);
  if (!stat.isDirectory() || (stat.mode & 0o077)) throw Error('State requires a private directory (0700).');
  return {
    read: name => fs.readFileSync(path.join(dir, name), 'utf8'),
    write: (name, value) => fs.writeFileSync(path.join(dir, name), value, { mode:0o600, flag:'wx' }),
    open(name) {
      const file = path.join(dir, name);
      const db = new DatabaseSync(file, {timeout:5000});
      fs.chmodSync(file, 0o600);
      return db;
    },
  };
}
function options(state) {
  const key = state.read('key.pem'), cert = state.read('cert.pem');
  return { key, cert, minVersion:'TLSv1.3' };
}
function checkAddress(host, port) {
  if (!(require('node:net').isIPv4(host) && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) &&
    Number.isInteger(port) && port > 1023 && port <= 65535))
    throw Error('Use a private IPv4 address and a port between 1024 and 65535.');
}
function endpoint({host, port, ca}) {
  checkAddress(host, port);
  const pin = new X509Certificate(ca).fingerprint256;
  return { host, port, ca, rejectUnauthorized:true, checkServerIdentity(name, cert) {
    return tls.checkServerIdentity(host, cert) ||
      (cert.fingerprint256 !== pin ? Error('Unexpected hub certificate.') : undefined);
  } };
}
function client(state, config, connect, stop, socketPath) {
  const agent = config.tunnel && !socketPath ? require('./relay').tunnelAgent(config.tunnel, connect) : false;
  const tlsOptions = { ...options(state), ...endpoint(config), agent, socketPath };
  return async (route, data, onHeaders) => {
    const body = data === undefined ? null : await encode(data);
    stop?.throwIfAborted();
    // A local install or provision can take several upstream requests.
    const timeout = AbortSignal.timeout(socketPath ? (data ? 180000 : 5000) : route === '/status' ? 5000 : 30000);
    return new Promise((resolve, reject) => {
      let response;
      const req = https.request({ ...tlsOptions, path:'/v1' + route, method:body ? 'POST' : 'GET',
        signal:stop ? AbortSignal.any([stop, timeout]) : timeout, headers:body ? {'Content-Length':body.length} : {} }, async res => {
        response = res;
        try {
          const result = await decode(res);
          if (res.statusCode !== 200) throw Object.assign(Error(result.error), { status:res.statusCode });
          onHeaders?.(res.headers);
          resolve(result);
        } catch (e) { reject(e); }
      });
      // A WebSocket can close while TLS sends its final close notification.
      // A complete HTTP response still needs to finish gzip decoding.
      req.on('error', error => { if (!response?.complete) reject(error); });
      req.end(body);
    });
  };
}
module.exports = { directory, options, checkAddress, endpoint, client };
