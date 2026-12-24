'use strict';

const { randomUUID, createHash } = require('node:crypto');
const { hostname, route } = require('./relay');
const { requireAccess } = require('./registry');

// Only these fields reach a network destination. Never follow a redirect with
// a management token, save the token, or return upstream errors containing it.
async function provision({ domain, label, token }, origin, save, request = fetch) {
  const name = hostname(label + '.' + hostname(domain));
  requireAccess(typeof label === 'string' && !label.includes('.') && typeof token === 'string' &&
    /^[\w.-]{20,512}$/.test(token), 'Check the subdomain and Cloudflare API token.', 400);
  async function api(path, method = 'GET', body) {
    const response = await request('https://api.cloudflare.com/client/v4' + path, {
      method, redirect:'error', signal:AbortSignal.timeout(15000),
      headers:{ Authorization:'Bearer ' + token, 'Content-Type':'application/json' },
      body:body && JSON.stringify(body),
    });
    const data = await response.json();
    requireAccess(response.ok && data.success, 'Cloudflare rejected the request. Check the token expiration and permissions. Look for Cloudflare One Connector: cloudflared Write on the account, plus DNS Write and Zone Read on this domain.', 502);
    return data.result;
  }
  const zones = await api('/zones?name=' + domain);
  const zone = zones.find(z => z.name === domain && z.status === 'active');
  requireAccess(zone?.account?.id, 'No active zone found. Check the domain and token scope.', 400);
  const records = '/zones/' + zone.id + '/dns_records';
  const existing = await api(records + '?name=' + name);
  requireAccess(existing.length === 0, 'That hostname already has a DNS record. Choose a new subdomain.', 409);
  const base = '/accounts/' + zone.account.id + '/cfd_tunnel';
  const tunnel = await api(base, 'POST', { name:'burnboard-' + randomUUID(), config_src:'cloudflare' });
  const resource = base + '/' + tunnel.id;
  let dns;
  try {
    const connectorToken = tunnel.token || await api(resource + '/token');
    await api(resource + '/configurations', 'PUT', { config:{ ingress:[
      { hostname:name, path:'^' + route + '$', service:origin, originRequest:{} },
      { service:'http_status:404' },
    ] } });
    dns = await api(records, 'POST', {
      name, type:'CNAME', content:tunnel.id + '.cfargotunnel.com', proxied:true,
    });
    save({ hostname:name, tunnelId:tunnel.id, recordId:dns.id }, connectorToken);
  } catch (e) {
    // Only undo resources created by this attempt. No existing routes are edited.
    try {
      if (dns) await api(records + '/' + dns.id, 'DELETE');
      await api(resource, 'DELETE');
    } catch {
      requireAccess(false, 'Setup incomplete. Check Cloudflare for ' + name + ' and tunnel ' + tunnel.id + ' before retrying.', 502);
    }
    if (e.status) throw e;
    requireAccess(false, 'Setup interrupted. Check DNS for ' + name + ' before retrying.', 502);
  }
}

const release = '2026.12.2';
const builds = {
  x64: ['amd64','758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2'],
  arm64: ['arm64','4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947'],
};
const build = process.platform === 'linux' && builds[process.arch];
async function download(request = fetch) {
  requireAccess(build, 'Install cloudflared on the hub host and refresh.', 400);
  const response = await request('https://github.com/cloudflare/cloudflared/releases/download/' +
    release + '/cloudflared-linux-' + build[0], { signal:AbortSignal.timeout(90000) });
  requireAccess(response.ok, 'Connector download failed. Check GitHub connectivity.', 502);
  const bytes = Buffer.from(await response.arrayBuffer());
  requireAccess(createHash('sha256').update(bytes).digest('hex') === build[1],
    'Connector verification failed. No binary was installed.', 502);
  return bytes;
}
module.exports = { provision, download, release, supported:!!build };
