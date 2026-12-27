'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once, EventEmitter } = require('node:events');
const { WebSocket } = require('ws');
const { provision, download } = require('../lib/hub/cloudflare');

const zone = { id:'zone', name:'example.com', status:'active', account:{ id:'account' } };
const token = 'a'.repeat(48);
const args = { domain:zone.name, label:'board', token:'b'.repeat(40) };
const origin = 'http://127.0.0.1:44320';
function mockAPI(records = []) {
  const calls = [];
  const request = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer ' + args.token);
    assert.equal(options.redirect, 'error');
    assert.ok(url.startsWith('https://api.cloudflare.com/client/v4/'));
    calls.push({ url, method:options.method, body:options.body && JSON.parse(options.body) });
    const result = url.includes('/zones?') ? [zone] : url.includes('/dns_records?') ? records
      : url.endsWith('/cfd_tunnel') ? {id:'tunnel',token} : {id:'record'};
    return Response.json({success:true,result});
  };
  return { calls, request };
}

test('Cloudflare provisions an exact relay route and a new proxied record only', async () => {
  const { calls, request } = mockAPI();
  let local;
  await provision(args, origin, (info, secret) => {local = info; assert.equal(secret,token);},request);
  assert.deepEqual(local, { hostname:'board.example.com', tunnelId:'tunnel', recordId:'record' });
  assert.equal(calls.length,5);
  assert.deepEqual(calls[3].body.config.ingress,[
    {hostname:local.hostname,path:'^/burnboard/v1$',service:origin,originRequest:{}},
    {service:'http_status:404'},
  ]);
  assert.deepEqual(calls[4].body, { name:local.hostname, type:'CNAME', content:'tunnel.cfargotunnel.com', proxied:true });
  const conflict = mockAPI([{type:'A'}]);
  await assert.rejects(provision(args,origin,assert.fail,conflict.request),{status:409});
  assert.ok(conflict.calls.every(c=>c.method==='GET'));
  await assert.rejects(provision({...args,domain:'example.com/path'},origin,assert.fail,request));
  await assert.rejects(download(async () => new Response('wrong checksum')));
});

test('Cloudflare undoes new resources on a local persistence failure', async () => {
  const { calls, request } = mockAPI();
  await assert.rejects(provision(args,origin,()=>{throw Error('disk full');},request),{status:502});
  assert.deepEqual(calls.filter(c=>c.method==='DELETE').map(c=>new URL(c.url).pathname),[
    '/client/v4/zones/zone/dns_records/record','/client/v4/accounts/account/cfd_tunnel/tunnel',
  ]);
});

test('Cloudflare permission errors point to the token review labels without exposing credentials', async () => {
  const reject = async () => Response.json({ success:false, errors:[{message:args.token}] }, {status:403});
  await assert.rejects(provision(args,origin,assert.fail,reject), error => {
    assert.equal(error.status,502);
    for (const label of ['Cloudflare One Connector: cloudflared Write','DNS Write','Zone Read'])
      assert.ok(error.message.includes(label));
    assert.ok(!error.message.includes(args.token));
    return true;
  });
});

const hubTest = Number(process.versions.node.split('.')[0]) >= 24 ? test : test.skip;
hubTest('a TLS-terminating proxy carries pinned enrollment, upload and revocation without trusting identity headers',
  t => exerciseTunnel(t, false));
hubTest('a dedicated hub verifies the public route with the existing local admin enrollment',
  {skip:process.platform === 'win32'}, t => exerciseTunnel(t, true));

async function exerciseTunnel(t, dedicated) {
  const {init,join} = require('../scripts/hub');
  const {serve, openHub} = require('../lib/hub/server');
  const {directory,client} = require('../lib/hub/transport');
  const {openSnapshots} = require('../lib/pilot/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bb-wss-'));
  const file = name => path.join(dir,name);
  const bind = async server => {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return server.address().port;
  };
  const free = require('node:net').createServer();
  const port = await bind(free);
  const spare = require('node:net').createServer();
  const relayPort = await bind(spare);
  const relayOrigin = 'http://127.0.0.1:' + relayPort;
  spare.close();
  await once(spare,'close');
  free.close();
  await once(free,'close');
  init(dir,'127.0.0.1',port);
  const edge = file('edge');
  init(edge,'127.0.0.1',port);
  const outer = directory(edge);
  const proxy = require('node:https').createServer({key:outer.read('key.pem'),cert:outer.read('cert.pem')});
  const edgePort = await bind(proxy);
  const fakeConnector = new EventEmitter();
  fakeConnector.kill = () => fakeConnector.emit('close');
  let launches = 0;
  function launch(binary, argv) {
    assert.ok(argv.includes('--token-file'));
    assert.ok(!argv.join(' ').includes(token));
    launches++;
    return fakeConnector;
  }
  // Use the real WebSocket lookup path, but keep the edge and its
  // certificate on loopback. No test traffic goes to a public resolver.
  const dns = require('node:dns');
  const lookup = dns.lookup;
  let lookups = 0;
  const failures = [];
  t.mock.method(dns, 'lookup', (name, options, done) => {
    if (name !== 'board.example.com') return lookup(name,options,done);
    lookups++;
    const code = failures.shift();
    if (code) return process.nextTick(done, Object.assign(Error(code), { code }));
    return lookup('127.0.0.1',options,done);
  });
  const connect = (url,options) => {
    assert.equal(url,'wss://board.example.com/burnboard/v1');
    return new WebSocket('wss://board.example.com:' + edgePort + '/burnboard/v1', {
      ...options, ca:outer.read('cert.pem'),
      checkServerIdentity:(_,cert)=>require('node:tls').checkServerIdentity('127.0.0.1',cert),
    });
  };
  // Exercise the dedicated control path with a real enrolled admin whose
  // keys live outside the embedded hub's operator directory.
  t.mock.method(os, 'homedir', () => dir);
  const dependencies = { connect, launch, relayPort, dedicated };
  let hub = serve(dir, dependencies);
  await once(hub,'listening');
  const data = openHub(dir);
  let dashboardAdmin;
  t.after(async () => {
    dashboardAdmin?.close();
    proxy.close();
    hub.close();
    data.db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  proxy.on('upgrade', (req,socket,head) => {
    const bridge = require('node:net').connect(relayPort,'127.0.0.1',()=>{
      bridge.write('GET ' + req.url + ' HTTP/1.1\r\nHost: board.example.com\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n' +
        'X-Forwarded-User: hub-admin\r\nSec-WebSocket-Key: ' + req.headers['sec-websocket-key'] + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
      bridge.write(head);
      socket.pipe(bridge).pipe(socket);
    });
    bridge.on('error',()=>socket.destroy());
    socket.on('error',()=>bridge.destroy());
  });
  const admin = data.devices.invite('operator','hub-admin','admin');
  const adminDir = file(dedicated ? 'local-dashboard' : 'operator');
  await join(adminDir,admin);
  if (dedicated) {
    dashboardAdmin = require('../lib/hub/spoke').start(adminDir);
    assert.equal((await dashboardAdmin.status()).operator,true);
  }
  fs.writeFileSync(file('cloudflared'),'#!/bin/sh\necho "cloudflared version 2026.12.2"\n',{mode:0o700});
  const act = (action, fields) => dedicated
    ? dashboardAdmin.setup({action,...fields}) : hub.tunnel.command({action,...fields});
  const info = await act('attach',{hostname:'board.example.com',token});
  assert.equal(info.running,true);
  assert.equal(JSON.stringify(info).includes(token),false);
  assert.equal(fs.statSync(file('connector.token')).mode & 0o777,0o600);
  assert.equal((await fetch(relayOrigin + '/api/pilot/teams')).status,404);
  assert.equal((await fetch(relayOrigin + '/burnboard/v1')).status,404);
  const adminState = directory(adminDir);
  const send = client(adminState,JSON.parse(adminState.read('spoke.json')));
  const invite = async () => (await send('/teams',{action:'invite',name:'reader',role:'member'})).invitation;
  assert.ok((await invite()).startsWith('bb1.'));
  assert.equal((await send('/status')).wanHostname,undefined);
  await join(file('lan'),data.devices.invite('operator','lan','member'));
  assert.equal((await act('test')).checked.ok,true);
  lookups = 0;
  failures.push('ENOTFOUND','EAI_AGAIN','ENOTFOUND','ENOTFOUND');
  const unavailable = await act('test');
  assert.equal(unavailable.verified,false);
  assert.equal(unavailable.checked.dnsFailed,true);
  assert.equal(lookups,4);
  assert.ok((await invite()).startsWith('bb1.'));
  failures.push('EACCES');
  assert.equal((await act('test')).checked.dnsFailed,false);
  assert.equal(lookups,5);
  failures.push('EAI_AGAIN');
  assert.equal((await act('test')).verified,true);
  assert.equal(lookups,7);
  const hostname = 'board.example.com';
  assert.equal((await send('/teams')).wanHostname,hostname);
  await assert.rejects(send('/teams',{action:'invite',name:'wrong',role:'member',wanHostname:'old.example.com'}),{status:409});
  assert(!data.devices.pending().some(i => i.name === 'wrong'));
  if (dedicated) await assert.rejects(dashboardAdmin.switchRoute('wan',hostname),{status:403});
  const {start} = require('../lib/hub/spoke');
  const credentials = directory(file('lan'));
  const original = credentials.read('spoke.json');
  const cert = credentials.read('cert.pem');
  let station = start(file('lan'),undefined,connect);
  try {
    await assert.rejects(station.switchRoute('wan','other.example.com'),{status:409});
    failures.push('EACCES');
    await assert.rejects(station.switchRoute('wan',hostname),{status:502});
    assert.equal(credentials.read('spoke.json'),original);
    assert.equal((await station.status()).viaTunnel,false);
    await station.switchRoute('wan',hostname);
    assert.equal((await station.dashboard()).localRoute,'tunnel');
    station.close();
    station = start(file('lan'),undefined,connect);
    assert.equal((await station.status()).viaTunnel,true);
    assert.equal(station.health().endpoint,hostname);
    assert.equal(station.health().lanEndpoint,'127.0.0.1:' + port);
    await act('pause');
    assert.equal((await send('/teams')).wanHostname,undefined);
    await station.switchRoute('lan');
    assert.equal(credentials.read('spoke.json'),original);
    assert.equal(credentials.read('cert.pem'),cert);
    assert.equal((await station.status()).viaTunnel,false);
    await assert.rejects(station.switchRoute('wan',hostname),{status:409});
    await act('resume');
  } finally { station.close(); }
  const overWan = client(adminState,{...JSON.parse(adminState.read('spoke.json')),tunnel:'board.example.com'},connect);
  await assert.rejects(overWan('/operator',{action:'status'}),{status:404});
  const ticket = await invite();
  assert.ok(ticket.startsWith('bb2.'));
  failures.push('EACCES');
  await assert.rejects(join(file('reader'),ticket,connect), {code:'EACCES'});
  assert.deepEqual(fs.readdirSync(file('reader')),[]);
  lookups = 0;
  failures.push('ENOTFOUND');
  assert.equal(await join(file('reader'),ticket,connect),'reader');
  assert.equal(lookups,2);
  const reader = directory(file('reader'));
  const config = JSON.parse(reader.read('spoke.json'));
  const remote = client(reader,config,connect);
  assert.equal((await remote('/status')).role,'member');
  const sample = {cpu:42,ram:75,gpu:null,vram:null,disk:51,wsl:true};
  const reading = async () => (await send('/teams?utilization=1')).stations.find(s=>s.name==='reader').utilization;
  await remote('/utilization',{sample});
  assert.equal((await reading()).cpu,42);
  await remote('/utilization',{sample:null});
  assert.equal(await reading(),undefined);
  await assert.rejects(remote('/teams',{action:'revoke',name:'hub-admin'}),{status:403});
  await assert.rejects(remote('/api/sharing'),{status:404});
  // Invalid schema deliberately larger than a single frame. A 400 confirms
  // that the full upload reached validation rather than dropping the socket.
  const oversized = require('node:crypto').randomBytes(2300000).toString('base64');
  await assert.rejects(remote('/upload',{extra:oversized}), {status:400});
  lookups = 0;
  await assert.rejects(client(reader,{...config,ca:outer.read('cert.pem')},connect)('/status'));
  assert.equal(lookups,1);
  const db = reader.open('spoke.sqlite');
  const snapshot = openSnapshots(db,['reader']);
  const at = Date.now()-1000;
  snapshot.collect('reader',[{id:'one',source:'codex',startedAt:new Date(at).toISOString(),requestUsage:[
    {at,model:'gpt-6.3-astra',tokens:123,cls:{i:123,cc:0,cr:0,o:0}},
  ]}],()=> 'Sonde');
  const batch = snapshot.batch('reader',await remote('/known'));
  lookups = 0;
  failures.push('EAI_AGAIN','ENOTFOUND');
  await remote('/upload',batch);
  assert.equal(lookups,3);
  db.close();
  assert.equal((await send('/usage?range=all')).grand.tokens,123);
  const dashboard = await send('/teams');
  assert.equal(dashboard.stations.find(s => s.name === 'hub-admin').route,'host');
  assert.equal(dashboard.stations.find(s => s.name === 'reader').route,'tunnel');
  assert.equal((await remote('/teams')).localRoute,'tunnel');
  await send('/teams',{action:'revoke',name:'reader'});
  lookups = 0;
  await assert.rejects(remote('/status'),{status:403});
  assert.equal(lookups,1);
  if (dedicated) await exerciseWanInvitations(t,send,connect);
  hub.close();
  await once(hub,'close');
  hub = serve(dir,dependencies);
  await once(hub,'listening');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(launches,3);
  assert.equal((await act('test')).checked.ok,true);
  assert.equal((await act('pause')).running,false);
  assert.equal((await act('resume')).running,true);
  await act('pause');
  assert.equal((await act('forget')).hostname,undefined);
  assert.equal(fs.existsSync(file('connector.token')),false);
}

async function exerciseWanInvitations(t, send, connect) {
  const {createSharing} = require('../lib/sharing');
  const hub = require('../scripts/hub'), spoke = require('../lib/hub/spoke');
  const {join} = hub, {start} = spoke;
  t.mock.method(hub,'join',(dir,code) => join(dir,code,connect));
  t.mock.method(spoke,'start',(dir,tunnel) => start(dir,tunnel,connect));
  const invite = async (name,role) => (await send('/teams',{action:'invite',name,role})).invitation;
  const dashboard = () => createSharing(4317,()=>undefined,()=>{});
  let app = dashboard();
  await app.restore();
  try {
    const enroll = (invitation,currentId) => app.command({action:'joinWan',invitation,currentId});
    await assert.rejects(enroll('bb1.invalid'),{status:400});
    await assert.rejects(enroll('connector-token'),{status:400});
    const code = await invite('desk','admin');
    await enroll(code);
    const original = app.status();
    assert.equal(original.local,'desk');
    assert.equal(original.viaTunnel,true);
    const second = await invite('second','manager');
    await assert.rejects(enroll(second),{status:409});
    await assert.rejects(enroll(second,'stale'),{status:409});
    await assert.rejects(enroll(code,original.enrollmentId),{status:400});
    assert.equal((await app.active.status()).role,'admin');
    assert.deepEqual(app.status().savedSpokes,[]);
    await enroll(second,original.enrollmentId);
    assert.equal((await app.active.status()).role,'manager');
    assert.deepEqual(app.status().savedSpokes,[
      {id:original.enrollmentId,name:'desk',endpoint:'board.example.com'},
    ]);
    await app.command({action:'disable'});
    app = dashboard();
    await app.restore();
    const next = app.status();
    assert.equal(next.local,'second');
    assert.notEqual(next.savedSpokes[0].id,original.enrollmentId);
    const use = id => app.command({action:'useSpoke',id,currentId:next.enrollmentId});
    await assert.rejects(use('../spoke'),{status:409});
    await use(next.savedSpokes[0].id);
    assert.equal((await app.active.status()).role,'admin');
    assert.equal(app.status().local,'desk');
    await send('/teams',{action:'revoke',name:'second'});
    const {enrollmentId,savedSpokes} = app.status();
    await assert.rejects(app.command({action:'useSpoke',currentId:enrollmentId,id:savedSpokes[0].id}),{status:502});
    assert.equal((await app.active.status()).role,'admin');
  } finally { await app.command({action:'disable'}); }
}
