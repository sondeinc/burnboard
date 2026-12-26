#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { directory, client, endpoint, checkAddress } = require('../lib/hub/transport');
const { openHub, serve } = require('../lib/hub/server');

function identity(dir, host) {
  fs.mkdirSync(dir, { recursive:true, mode:0o700 });
  const state = directory(dir);
  if (fs.readdirSync(dir).length) throw Error('Choose a new empty state directory.');
  execFileSync('openssl', ['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
    '-nodes','-days','365','-subj','/CN=burnboard-' + (host ? 'hub' : 'spoke'),
    '-addext','basicConstraints=critical,CA:FALSE','-addext','extendedKeyUsage=' + (host ? 'serverAuth' : 'clientAuth'),
    ...(host ? ['-addext','subjectAltName=IP:' + host] : []),
    '-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem')], { stdio:'ignore' });
  return state;
}

function init(dir, host, port = 44319) {
  checkAddress(host, port);
  const state = identity(dir, host);
  state.write('hub.json', JSON.stringify({ host, port }));
}
async function join(dir, invitation, connect) {
  const remote = invitation.startsWith('bb2.');
  if (!remote && !invitation.startsWith('bb1.')) throw Error('Expected a Burnboard invitation on stdin.');
  const { host, port, ca, code, tunnel } = JSON.parse(Buffer.from(invitation.slice(4),'base64url'));
  const address = { host, port, ca };
  if (remote) address.tunnel = require('../lib/hub/relay').hostname(tunnel);
  endpoint(address);
  const state = identity(dir);
  let name;
  try {
    ({ name } = await client(state, address, connect)('/enroll', { code }));
  } catch (e) {
    // Only these two files were generated in a new, empty directory.
    for (const file of ['key.pem','cert.pem']) fs.unlinkSync(path.join(dir,file));
    throw e;
  }
  state.write('spoke.json', JSON.stringify({ ...address, name }));
  return name;
}
async function main([action, dir, arg, extra]) {
  process.umask(0o077);
  if (!dir) throw Error('Usage: node scripts/hub.js init|serve|invite|join|revoke DIR ...');
  if (action === 'init') return init(dir, arg, extra === undefined ? undefined : Number(extra));
  if (action === 'serve') {
    process.once('SIGINT', () => process.exit(130));
    process.once('SIGTERM', () => process.exit(143));
    const server = serve(dir, { dedicated:true });
    server.on('listening', () => console.log('Burnboard hub listening on port', server.address().port));
    return;
  }
  if (action === 'join') {
    if (process.stdin.isTTY) throw Error('Pipe the invitation on stdin. See docs/hub.md.');
    let value = '';
    for await (const chunk of process.stdin) {
      value += chunk;
      if (value.length > 8192) throw Error('Invalid invitation.');
    }
    console.log('Enrolled', await join(dir, value.trim()));
    return;
  }
  const { db, devices } = openHub(dir);
  try {
    if (action === 'invite') console.log(devices.invite('@operator', arg, extra || 'member'));
    else if (action === 'revoke') devices.change('@operator', { action, name:arg });
    else throw Error('Unknown hub command.');
  } finally { db.close(); }
}
if (require.main === module) main(process.argv.slice(2)).catch(e => {
  console.error(process.argv[2] === 'join' && !e.status ? 'Enrollment failed. Check the invitation, hub and empty state directory.' : e.message);
  process.exitCode = 1;
});
module.exports = { init, join };
