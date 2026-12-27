'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { spawn } = require('node:child_process');

const hubTest = Number(process.versions.node.split('.')[0]) >= 24 ? test : test.skip;
const q = fields => new URLSearchParams({ range:'all', subagents:1, ...fields });
const denied = fn => assert.rejects(fn, { status:403 });
const root = path.resolve(__dirname,'..');

async function fixture(t) {
  const { serve, openHub } = require('../lib/hub/server');
  const { init, join } = require('../scripts/hub');
  const { start } = require('../lib/hub/spoke');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'burnboard-hub-'));
  const at = name => path.join(dir,name);
  const addr = '127.0.0.1';
  const free = require('node:net').createServer().listen(0, addr);
  await once(free,'listening');
  const port = free.address().port;
  free.close();
  await once(free,'close');
  init(at('hub'), addr, port);
  const { db, devices } = openHub(at('hub'));
  let server;
  const spokes = [];
  async function stop() {
    if (server?.listening) {
      server.close();
      await once(server,'close');
    }
  }
  async function listen(dedicated = false) {
    server = serve(at('hub'), { dedicated });
    await once(server,'listening');
  }
  t.after(async () => {
    for (const s of spokes) s.close();
    await stop();
    db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  await listen();
  async function enroll(alias, code = devices.invite('operator', alias, 'member')) {
    await join(at(alias), code);
    const s = start(at(alias));
    spokes.push(s);
    return s;
  }
  const admin = await enroll('alpha', devices.invite('operator','alpha','admin'));
  return { at, admin, enroll, db, devices, listen, stop, server:() => server };
}

const now = Date.now()-60000;
function record(id, repo, tokens) {
  return { id, source:'codex', repo, startedAt:new Date(now).toISOString(), prompt:'SECRET',
    requestUsage:[{ at:now, model:'gpt-6.3-astra', tokens, cls:{ i:tokens, cc:0, cr:0, o:0 }, bases:['SECRET'] }] };
}
async function upload(s, ...rows) {
  s.collect(rows, r => r.repo);
  await s.sync();
  assert.equal((await s.dashboard()).failed, false);
}
hubTest('spokes share Antigravity usage with a current hub and withhold it from an older one', async t => {
  const f = await fixture(t);
  const agy = record('agy','Sonde',200);
  agy.source = 'antigravity';
  agy.requestUsage[0].model = 'gemini-4-hydrogen';
  const tokens = async source => (await f.admin.query(q({ source }))).grand.tokens;
  await upload(f.admin, record('one','Sonde',100), agy);
  assert.equal(await tokens('antigravity'),200);
  require('./antigravity-helpers').predateSources(f.server());
  await upload(f.admin, record('one','Sonde',150), agy);
  assert.equal(await tokens('codex'),150);
  assert.equal(await tokens('antigravity'),0);
});

async function team(admin, name, stations, repos) {
  const { revision } = await admin.dashboard();
  await admin.administer({ action:'create', revision, team:{name,stations,repos,budget:null} });
  return (await admin.list()).find(t => t.name === name);
}
hubTest('workstation readings require local opt-in, respect team access, expire and clear on revocation', async t => {
  const {admin,enroll,at,stop,listen} = await fixture(t);
  const sender = await enroll('desk'), viewer = await enroll('laptop'), outside = await enroll('outside');
  const workstation = require('../lib/workstation');
  const sensor = t.mock.method(workstation,'snapshot',async () => ({
    cpu:43.2,ram:{total:100,used:74},gpus:[],wsl:false,private:'never share',
  }));
  const group = await team(admin,'Pair',['desk','laptop'],['Other']);
  const sample = async user => (await user.dashboard()).stations.find(s=>s.name==='desk')?.utilization;
  await upload(sender,record('hello','Other',10));
  assert.equal(sender.health().shareUtilization,false);
  assert.equal(sensor.mock.callCount(),0);
  assert.equal(await sample(viewer),undefined);
  await sender.setUtilization(true);
  const first = await sample(viewer);
  assert.deepEqual(first,{cpu:43,ram:74,gpu:null,vram:null,disk:null,wsl:false,at:first.at});
  assert.deepEqual(await sample(admin),first);
  assert.ok(!(await outside.dashboard()).stations.some(s=>s.name==='desk'));
  assert.ok(!JSON.stringify(await viewer.status()).includes('utilization'));
  const {directory,client} = require('../lib/hub/transport');
  const state = directory(at('desk')), config = JSON.parse(state.read('spoke.json'));
  assert.equal(config.shareUtilization,true);
  const send = client(state,config);
  const {at:received,...valid} = first;
  for (const change of [{cpu:130},{ram:'74'},{name:'alpha'},{path:'private'},{at:received},{wsl:1}])
    await assert.rejects(send('/utilization',{sample:{...valid,...change}}),{status:400});
  assert.deepEqual(await sample(viewer),first);
  const clock = t.mock.method(Date,'now',()=>received+120000);
  assert.equal(await sample(viewer),undefined);
  clock.mock.restore();
  await sender.sync();
  assert.ok(await sample(viewer));
  await admin.administer({action:'delete',revision:(await admin.dashboard()).revision,id:group.id});
  assert.equal(await sample(viewer),undefined);
  await sender.setUtilization(false);
  assert.equal(await sample(admin),undefined);
  await sender.setUtilization(true);
  await stop(); await listen();
  assert.equal(await sample(admin),undefined);
  await sender.sync();
  assert.ok(await sample(admin));
  await admin.administer({action:'revoke',name:'desk'});
  assert.equal(await sample(admin),undefined);
  await denied(()=>send('/utilization',{sample:valid}));
});

hubTest('hub invitations expire, are single use and cannot revive a revoked identity', async t => {
  const { admin, enroll, devices, at, stop, listen } = await fixture(t);
  const https = require('node:https');
  const { host, port } = JSON.parse(fs.readFileSync(at('hub/hub.json')));
  const ca = fs.readFileSync(at('hub/cert.pem'));
  await new Promise((resolve,reject) => {
    https.get({host,port,ca,agent:false,path:'/v1/status'}, res => {
      res.resume();
      resolve(res.statusCode);
    }).on('error',reject);
  }).then(status => assert.equal(status,403));
  const invite = async () => (await admin.administer({action:'invite', name:'beta', role:'manager'})).invitation;
  const issued = Date.now();
  let now = issued;
  const clock = t.mock.method(Date, 'now', () => now);
  const expired = await invite();
  const deadline = issued + 2 * 60 * 60 * 1000;
  assert.equal(devices.pending()[0].expires,deadline);
  now = deadline;
  assert.deepEqual(devices.pending(),[]);
  await denied(() => enroll('expired', expired));
  const cancelled = await invite();
  await admin.administer({action:'cancel',name:'beta'});
  await denied(() => enroll('cancelled', cancelled));
  const code = await invite();
  now += 2 * 60 * 60 * 1000 - 1;
  const b = await enroll('beta', code);
  await denied(() => enroll('reuse', code));
  clock.mock.restore();
  assert.equal((await b.status()).role, 'manager');
  await assert.rejects(invite, { status:409 });
  await denied(() => b.administer({action:'invite',name:'new',role:'admin'}));
  const {client,directory} = require('../lib/hub/transport');
  const send = client(directory(at('beta')), JSON.parse(fs.readFileSync(at('beta/spoke.json'))));
  await assert.rejects(send('/api/history'), {status:404});
  await assert.rejects(send('/upload',{station:'alpha'}), {status:400});
  await admin.administer({action:'revoke',name:'beta'});
  await denied(() => b.status());
  await denied(() => send('/known'));
  await denied(() => send('/upload',{}));
  await stop(); await listen();
  const newCode = await invite();
  const { code:secret } = JSON.parse(Buffer.from(newCode.slice(4),'base64url'));
  await denied(() => send('/enroll',{code:secret}));
  // A rejected enrollment leaves the destination reusable.
  const replacement = await enroll('expired',newCode);
  assert.equal((await replacement.status()).local,'beta');
  await denied(() => b.status());
});

hubTest('hub scopes totals, filters, comparisons, budgets and health to actual team pairs across restarts', async t => {
  const { at, admin, enroll, devices, stop, listen } = await fixture(t);
  const manager = await enroll('beta',devices.invite('operator','beta','manager'));
  const member = await enroll('gamma'), other = await enroll('delta');
  const a = record('a','Sonde',10), b = record('b','Burnboard',20), c = record('c','Other',30);
  await upload(admin,a,b);
  await upload(manager,a,c);
  await upload(member,record('d','Sonde',40),record('e','Burnboard',50));
  await upload(other,record('f','Sonde',60));
  assert.equal((await admin.query(q())).grand.tokens,210);
  assert.equal((await admin.status()).duplicates,1);
  const dashboard = await admin.dashboard();
  assert.equal(dashboard.hubName,os.hostname().split('.')[0]);
  const {host, port} = JSON.parse(fs.readFileSync(at('hub/hub.json')));
  assert.equal(dashboard.hubEndpoint,host + ':' + port);
  assert.equal(dashboard.stations.find(s => s.name === 'alpha').route,'host');
  assert.equal((await member.dashboard()).localRoute,'host');
  assert.equal((await member.query(q())).grand.tokens,0);
  const one = await team(admin,'One',['alpha','beta'],['Sonde']);
  const two = await team(admin,'Two',['beta','gamma'],['Burnboard']);
  const hidden = await team(admin,'Secret',['delta'],['Other','Sonde']);
  assert.equal((await manager.dashboard()).all.tokens,60);
  assert.equal((await manager.query(q())).grand.tokens,60);
  assert.equal((await member.query(q())).grand.tokens,50);
  assert.equal((await manager.query(q({station:'gamma',repo:'Sonde'}))).grand.tokens,0);
  assert.deepEqual((await member.list()).map(t => t.name),['Two']);
  const view = await member.dashboard();
  assert.deepEqual(view.stations.map(s => s.name), ['beta','gamma']);
  assert.deepEqual(view.history,[]);
  assert.ok(!('hubName' in view));
  assert.ok(!JSON.stringify(view).includes('delta'));
  await denied(() => member.query(q({station:'alpha'})));
  await denied(() => manager.query(q({team:hidden.id})));
  await assert.rejects(member.query(q({compare:'team:'+one.id})));
  await assert.rejects(member.query(q({compare:'station:delta'})));
  const lines = q({compare:'team:'+two.id});
  lines.append('compare','station:gamma');
  const result = await manager.query(lines);
  assert.deepEqual(result.comparisons.map(r=>r.grand.tokens),[50,50]);
  assert.equal(result.grand.tokens,50);
  assert.ok(!JSON.stringify(result).includes('requestUsage'));
  const update = {action:'budget',revision:view.revision,id:two.id,budget:20,warningPercent:90};
  await denied(() => member.administer(update));
  await denied(() => manager.administer({...update,id:hidden.id}));
  await denied(() => manager.administer({action:'delete',revision:view.revision,id:two.id}));
  await assert.rejects(manager.administer({...update,stations:['delta']}));
  await manager.administer(update);
  assert.equal((await member.dashboard()).teams[0].budget,20);
  await assert.rejects(manager.administer(update),{status:409});
  await admin.administer({action:'role',name:'beta',role:'member'});
  await denied(() => manager.administer({...update,revision:view.revision+1}));
  await stop();
  manager.collect([record('changed','Sonde',70)],r=>r.repo);
  await listen();
  const restarted = await admin.dashboard();
  assert.equal(restarted.stations.find(s => s.name === 'beta').route,null);
  await manager.sync();
  await manager.sync();
  assert.equal((await admin.query(q())).grand.tokens,250);
  assert.equal((await manager.dashboard()).all.tokens,130);
  assert.equal((await member.dashboard()).teams[0].budget,20);
  assert.ok(!fs.readFileSync(at('hub/hub.sqlite')).includes('SECRET'));
  await admin.administer({action:'delete',id:two.id,revision:view.revision+1});
  assert.equal((await member.query(q())).grand.tokens,0);
});

hubTest('loopback spoke dashboard exposes hub reports and blocks cross-origin administration', async t => {
  const { at, admin } = await fixture(t);
  await upload(admin,record('one','Sonde',31));
  const { invitation } = await admin.administer({ action:'invite', name:'reader', role:'member' });
  for (const name of ['server.js','lib','index.html','scripts/hub.js','docs']) fs.cpSync(path.join(root,name),at(name),{recursive:true});
  fs.symlinkSync(path.join(root,'node_modules'),at('node_modules'),'junction');
  fs.mkdirSync(at('codex/sessions'),{recursive:true});
  fs.mkdirSync(at('claude/projects'),{recursive:true});
  const child=spawn(process.execPath,['server.js','--no-ai','--no-spin-check','--port','0',
    '--root',at('codex'),'--claude-root',at('claude'), '--antigravity-root', at('antigravity')],{cwd:at(''),env:{...process.env,HOME:at('')}});
  try {
    const base = await new Promise((resolve,reject) => {
      let logs='';
      child.stdout.on('data',chunk => {
        logs+=chunk;
        const port = parseInt(logs.split('http://localhost:')[1],10);
        if(port) resolve('http://127.0.0.1:'+port);
      });
      child.stderr.on('data',chunk=>{logs+=chunk;});
      child.once('exit',()=>reject(Error(logs)));
    });
    const get = async route => (await fetch(base+'/api/pilot'+route)).json();
    const local = async () => (await fetch(base+'/api/sharing')).json();
    const change = (action,mode) => fetch(base+'/api/sharing',{method:'POST',
      headers:{'Content-Type':'application/json',Origin:base}, body:JSON.stringify({action,mode})});
    assert.equal((await local()).mode,'standalone');
    const performance = await fetch(base+'/api/workstation');
    assert.equal(performance.status,200);
    assert.equal(performance.headers.get('cache-control'),'no-store');
    const readings = await performance.json();
    assert.ok(readings.ram.total > 0);
    assert.ok(!JSON.stringify(readings).includes(at('')));
    assert.equal((await fetch(base+'/api/workstation',{headers:{origin:'https://example.org'}})).status,403);
    assert.equal((await fetch(base+'/api/workstation',{headers:{'cf-ray':'test'}})).status,403);
    assert.equal((await change('enable','pilot')).status,400);
    assert.equal((await local()).mode,'standalone');
    assert.equal((await get('')).join,true);
    for (const guide of ['cloudflare','hub','team-pilot']) {
      const response = await fetch(base+'/guides/'+guide+'.md');
      assert.ok((await response.text()).startsWith('# '));
    }
    const accept = origin => fetch(base+'/api/sharing',{method:'POST',
      headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({action:'join',invitation})});
    assert.equal((await accept('https://example.org')).status,403);
    assert.equal((await accept(base)).status,200);
    assert.equal((await accept(base)).status,403);
    assert.equal((await local()).mode,'spoke');
    const setUtil = (currentId,enabled,origin=base) => fetch(base+'/api/sharing',{method:'POST',
      headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({action:'shareUtilization',currentId,enabled})});
    const {enrollmentId} = await local();
    assert.equal((await setUtil('stale',true)).status,409);
    assert.equal((await setUtil(enrollmentId,true,'https://example.org')).status,403);
    assert.equal((await local()).shareUtilization,false);
    assert.equal((await setUtil(enrollmentId,true)).status,200);
    assert.equal((await local()).shareUtilization,true);
    assert.equal((await setUtil(enrollmentId,false)).status,200);
    assert.equal((await change('disable')).status,200);
    assert.equal((await get('')).enabled,false);
    assert.equal((await local()).enrolled,true);
    assert.equal((await change('enable','spoke')).status,200);
    assert.equal((await local()).mode,'spoke');
    await team(admin,'Engineering',['alpha','reader'],['Sonde']);
    assert.equal((await get('')).hub,true);
    const sharing = await fetch(base+'/api/sharing',{ method:'POST', headers:{
      Origin:base,'Content-Type':'application/json'}, body:JSON.stringify({action:'status'}) });
    assert.equal(sharing.status,403);
    assert.equal((await fetch(base+'/', { headers:{ 'cf-ray':'test' } })).status,403);
    assert.equal((await get('/teams?list=1'))[0].name,'Engineering');
    assert.equal((await get('/usage?group=station')).grand.tokens,31);
    const post = origin => fetch(base+'/api/pilot/teams',{method:'POST',
      headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({action:'sync'})});
    assert.equal((await post('https://example.org')).status,403);
    assert.equal((await post(base)).status,200);
    assert.ok((await admin.status()).stations.find(s=>s.name==='reader').received);
    assert.equal((await local()).assignments,1);
    const sdk = path.join(root,'scripts/team-mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/');
    if (fs.existsSync(sdk)) await t.test('MCP shares team visibility and totals without write tools', async () => {
      const { pathToFileURL } = require('node:url');
      const { Client } = await import(pathToFileURL(sdk+'index.js'));
      const { StdioClientTransport } = await import(pathToFileURL(sdk+'stdio.js'));
      const mcp = new Client({ name:'test', version:'1.0.0' });
      await mcp.connect(new StdioClientTransport({ command:process.execPath,
        args:[path.join(root,'scripts/team-mcp/server.mjs')], env:{BURNBOARD_PORT:new URL(base).port} }));
      try {
        const { tools } = await mcp.listTools();
        assert.deepEqual(tools.map(t=>t.name).sort(), ['collector_status','cost_breakdown','reporting_teams','usage_summary']);
        assert.ok(tools.every(t => t.annotations.readOnlyHint));
        const call = async (name, args = {}) =>
          JSON.parse((await mcp.callTool({ name, arguments:args })).content[0].text);
        const visible = await call('reporting_teams');
        assert.deepEqual(visible.map(t=>t.name), ['Engineering']);
        assert.equal((await call('usage_summary',{team:visible[0].id})).grand.tokens,31);
        const hidden = await team(admin,'Hidden',['alpha'],['Other']);
        const result = await mcp.callTool({name:'cost_breakdown',arguments:{team:hidden.id}});
        assert.equal(result.isError,true);
      } finally { await mcp.close(); }
    });
  } finally {
    if(child.exitCode === null) { child.kill(); await once(child,'exit'); }
  }
});

hubTest('a dedicated hub shares its tunnel controls only with a local enrolled admin', {skip:process.platform === 'win32'}, async t => {
  const { at, devices, admin, enroll, stop, listen } = await fixture(t);
  const { start } = require('../lib/hub/spoke');
  const { client, directory } = require('../lib/hub/transport');
  let home = at('home');
  t.mock.method(os,'homedir', () => home);
  // Restart as the dedicated service. The dashboard keeps the same enrollment.
  await stop();
  await listen(true);
  const local = start(at('alpha'));
  t.after(() => local.close());
  assert.equal((await local.status()).operator,true);
  assert.equal((await local.setup({action:'status'})).origin,'http://127.0.0.1:44320');
  const state = directory(at('alpha'));
  const config = JSON.parse(state.read('spoke.json'));
  await assert.rejects(client(state,config)('/operator',{action:'status'}),{status:404});
  const member = await enroll('local-member');
  assert.equal((await member.status()).operator,false);
  await denied(() => member.setup({action:'status'}));
  devices.change('@operator',{action:'role',name:'alpha',role:'member'});
  await denied(() => local.setup({action:'status'}));
  devices.change('@operator',{action:'role',name:'alpha',role:'admin'});
  assert.equal((await local.status()).operator,true);
  await stop();
  await listen(true);
  assert.equal((await local.setup({action:'status'})).origin,'http://127.0.0.1:44320');
  assert.equal((await admin.dashboard()).localRoute,'host');
  home = at('other-home');
  const remote = start(at('alpha'));
  t.after(() => remote.close());
  assert.equal((await remote.status()).operator,false);
  await denied(() => remote.setup({action:'status'}));
});
