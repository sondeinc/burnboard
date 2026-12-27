'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { createSharing } = require('../lib/sharing');

const sharingTest = parseInt(process.versions.node) >= 24 ? test : test.skip;
const bind = async port => {
  const server = net.createServer().listen(port, '127.0.0.1');
  await once(server,'listening');
  return server;
};

async function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-sharing-'));
  t.mock.method(os, 'homedir', () => home);
  const root = path.join(home,'.local','state','burnboard');
  const server = await bind(0);
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const instances = [];
  t.after(async () => {
    for (const instance of instances) await instance.active?.close();
    fs.rmSync(home,{recursive:true,force:true});
  });
  async function dashboard(flags = {}, scan = () => {}) {
    const instance = createSharing(4317, name => flags[name], scan);
    instances.push(instance);
    await instance.restore();
    return instance;
  }
  return { root, port, dashboard };
}

sharingTest('host stops even with a pending TLS connection, releases the port and reuses the operator', async t => {
  const { root, port, dashboard } = await fixture(t);
  const hub = path.join(root,'hub');
  require('../scripts/hub').init(hub,'127.0.0.1',port);
  const instance = await dashboard();
  assert.equal(instance.status().mode,'standalone');
  const enable = () => instance.command({action:'enable',mode:'hub'});
  const pending = enable();
  await assert.rejects(enable(), {status:409});
  await pending;
  const cert = () => fs.readFileSync(path.join(hub,'operator','cert.pem'),'utf8');
  const original = cert();
  assert.equal((await instance.active.status()).role,'admin');
  const socket = net.connect(port,'127.0.0.1');
  await once(socket,'connect');
  socket.on('error', error => assert.equal(error.code,'ECONNRESET'));
  const closed = new Promise(resolve => socket.once('close',resolve));
  await instance.command({action:'disable'});
  await closed;
  const blocker = await bind(port);
  try {
    await assert.rejects(enable(), {status:409});
    assert.equal(instance.status().mode,'standalone');
  } finally { await new Promise(resolve => blocker.close(resolve)); }
  await enable();
  assert.equal(cert(),original);
  const prefs = path.join(root,'sharing-4317.json');
  fs.renameSync(prefs,prefs+'.old');
  fs.mkdirSync(prefs);
  await assert.rejects(instance.command({action:'disable'}), {status:500});
  assert.equal(instance.status().mode,'standalone');
  assert.ok(instance.status().issue.includes('this session only'));
  const available = await bind(port);
  available.close();
  fs.rmdirSync(prefs);
  await instance.command({action:'disable'});
  assert.equal(instance.status().issue,null);
});

sharingTest('a listener can disconnect, rebind, and ignore a scan that finished after shutdown', async t => {
  const { root, port, dashboard } = await fixture(t);
  const dir = path.join(root,'pilot');
  const { init } = require('../scripts/hub');
  init(dir,'127.0.0.1',port);
  fs.copyFileSync(path.join(dir,'cert.pem'),path.join(dir,'peer.pem'));
  fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify({
    local:'one',peer:'two',role:'listen',host:'127.0.0.1',port,
  }));
  let finish;
  const scan = new Promise(resolve => { finish = resolve; });
  const instance = await dashboard({}, () => scan);
  const enable = () => instance.command({action:'enable',mode:'pilot'});
  await enable();
  const old = t.mock.method(instance.active,'sync');
  await instance.command({action:'disable'});
  await enable();
  const current = t.mock.method(instance.active,'sync');
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(old.mock.callCount(),0);
  assert.equal(current.mock.callCount(),1);
  await instance.command({action:'disable'});
  const available = await bind(port);
  available.close();
});

sharingTest('unreadable or missing saved setup stays local even with a legacy startup flag', async t => {
  const { root, dashboard } = await fixture(t);
  fs.mkdirSync(root,{recursive:true});
  const prefs = path.join(root,'sharing-4317.json');
  fs.writeFileSync(prefs,'{');
  const instance = await dashboard({'--hub':path.join(root,'hub')});
  assert.equal(instance.status().mode,'standalone');
  assert.ok(instance.status().issue);
  assert.equal(instance.status().hosted,false);
  await instance.command({action:'disable'});
  const settings = JSON.parse(fs.readFileSync(prefs));
  fs.writeFileSync(prefs,JSON.stringify({...settings,mode:'hub'}));
  const next = await dashboard();
  assert.ok(next.status().issue);
  assert.equal(next.status().hosted,false);
  assert.equal(next.status().mode,'standalone');
});

test('home shows local sync health independently of hub report availability', async () => {
  const nodes = new Map();
  function select(id) {
    if (!nodes.has(id)) nodes.set(id,{ id:id.slice(1), dataset:{}, parentElement:{
      setAttribute(key,value) { this[key] = value; },
      removeAttribute(key) { delete this[key]; },
    } });
    return nodes.get(id);
  }
  const window = {};
  let refresh, info = { mode:'spoke' };
  const source = fs.readFileSync(path.join(__dirname,'../lib/ui/sharing.js'),'utf8');
  const request = async route => {
    assert.equal(route,'/api/sharing');
    return {ok:true, json:async () => info};
  };
  new Function('window','document','$','fetch','setInterval',source)(
    window,{addEventListener(){}},select,request,fn => {refresh=fn;});
  window.BurnboardSharing.membership();
  await new Promise(resolve => setImmediate(resolve));
  const text = () => select('#sharingStatus span').textContent;
  assert.equal(text(),'Team spoke · Awaiting sync');
  assert.equal(select('#joinWan').hidden,false);
  assert.equal(select('#wanJoin').hidden,false);
  info.operator = true;
  await refresh();
  assert.equal(select('#joinWan').hidden,true);
  assert.equal(select('#wanJoin').hidden,true);
  info.operator = false;
  info.viaTunnel = true;
  await refresh();
  for (const button of [select('#joinWan'),select('#wanJoin')]) {
    assert.equal(button.hidden,false);
    assert.equal(button.disabled,true);
    assert.equal(button.parentElement.tabIndex,0);
    assert.equal(button.parentElement['aria-describedby'],'wanJoinHint');
    button.onclick();
  }
  assert.equal(select('#wanJoinLan').hidden,true);
  info.lanEndpoint = '127.0.0.1:44319';
  await refresh();
  assert.equal(select('#wanJoinLan').hidden,false);
  delete info.lanEndpoint;
  info.viaTunnel = false;
  assert.equal(select('#shareOff').hidden,false);
  info.lastSync = Date.now();
  await refresh();
  assert.equal(select('#joinWan').disabled,false);
  assert.equal(select('#wanJoin').disabled,false);
  assert.equal(select('#joinWan').parentElement['aria-describedby'],undefined);
  assert.equal(text(),'Team spoke · Sharing usage');
  info.assignments = 0;
  await refresh();
  assert.equal(text(),'Team spoke · Sharing usage · No team assigned');
  info.assignments = 2;
  await refresh();
  assert.equal(text(),'Team spoke · Sharing usage · 2 teams');
  delete info.assignments;
  info.paused = true;
  await refresh();
  assert.equal(text(),'Team spoke · Sync paused');
  info.paused = false;
  info.lastSync -= 181000;
  await refresh();
  assert.equal(text(),'Team spoke · Sync stale');
  info.failed = true;
  await refresh();
  assert.equal(text(),'Team spoke · Sync failed');
  assert.equal(select('#sharingStatus').dataset.state,'warning');
});
