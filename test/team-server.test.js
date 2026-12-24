'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { once } = require('node:events');
const { X509Certificate } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');

test('only local dashboard writes can change settings, pause exchanges and resume a real pair', {
  skip: Number(process.versions.node.split('.')[0]) < 22, timeout: 20000,
}, async t => {
  const { listen } = require('../lib/pilot/sync');
  const { openStore } = require('../lib/pilot/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bb-admin-'));
  const root = path.resolve(__dirname,'..');
  const peer = openStore(':memory:','b','a');
  peer.collect([],()=>null);
  let child, server;
  t.after(async () => {
    if (child?.exitCode === null) { const done = once(child,'exit'); child.kill(); await done; }
    server?.close();
    peer.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  for (const name of ['server.js','lib']) fs.cpSync(path.join(root,name),path.join(dir,name),{recursive:true});
  fs.symlinkSync(path.join(root,'node_modules'), path.join(dir,'node_modules'),'junction');
  const file = name => path.join(dir,name);
  fs.mkdirSync(file('codex/sessions'),{recursive:true});
  fs.mkdirSync(file('claude/projects'),{recursive:true});
  function identity(key, cert) {
    execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
      '-nodes','-days','1','-subj','/CN='+key,'-addext','subjectAltName=IP:127.0.0.1',
      '-addext','basicConstraints=critical,CA:FALSE','-keyout',file(key),'-out',file(cert)],{stdio:'ignore'});
    return {key:fs.readFileSync(file(key)),cert:fs.readFileSync(file(cert))};
  }
  const a=identity('key.pem','cert.pem'), b=identity('peer.key','peer.pem');
  server=listen(peer,{...b,ca:a.cert,pin:new X509Certificate(a.cert).fingerprint256});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port;
  fs.writeFileSync(file('config.json'),JSON.stringify({local:'a',peer:'b',role:'connect',host:'127.0.0.1',port}));
  await new Promise((resolve,reject)=>https.get({...a,ca:b.cert,host:'127.0.0.1',port,
    agent:false,path:'/api/pilot/teams'},res=>{
    res.resume();assert.equal(res.statusCode,404);resolve();
  }).on('error',reject));
  async function start() {
    child=spawn(process.execPath,['server.js','--pilot',dir,'--no-ai','--no-spin-check','--port','0',
      '--root',file('codex'),'--claude-root',file('claude')],{cwd:dir,env:{...process.env,HOME:dir}});
    return new Promise((resolve,reject)=>{
      let logs='';
      child.stdout.on('data',chunk=>{
        logs+=chunk;
        const dashboard=parseInt(logs.split('http://localhost:')[1],10);
        if(dashboard) resolve('http://127.0.0.1:'+dashboard);
      });
      child.stderr.on('data',chunk=>{logs+=chunk;});
      child.once('exit',()=>reject(Error(logs)));
    });
  }
  let base=await start();
  const route='/api/pilot/teams';
  const get=async()=> (await fetch(base+route)).json();
  const post=(data,headers={})=>fetch(base+route,{method:'POST',body:JSON.stringify(data),
    headers:{Origin:base,'Content-Type':'application/json',...headers}});
  const create={action:'create',revision:0,team:{name:'Internal',stations:['a'],repos:['Other'],budget:10}};
  assert.equal((await post(create,{Origin:'http://example.org'})).status,403);
  assert.equal((await post(create,{Origin:''})).status,403);
  assert.equal((await post(create,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await post(create)).status,200);
  assert.equal((await post(create)).status,409);
  assert.equal((await get()).teams.length,1);
  assert.equal((await (await fetch(base+route+'?list=1')).json())[0].name,'Internal');
  for(let i=0;i<100 && !(await get()).stations[1].received;i++) await new Promise(r=>setTimeout(r,30));
  const initial=await get();
  assert.ok(initial.stations[1].received);
  assert.ok(initial.expires.every(at=>at>Date.now()));
  assert.equal((await post({action:'pause',revision:1})).status,200);
  const done=once(child,'exit'); child.kill(); await done;
  peer.collect([],()=>null);
  base=await start();
  assert.equal((await get()).paused,true);
  assert.equal((await post({action:'sync'})).status,409);
  assert.equal((await get()).stations[1].received,initial.stations[1].received);
  const resumed=await (await post({action:'resume',revision:2})).json();
  assert.equal(resumed.paused,false);
  assert.ok(resumed.stations[1].scanned>initial.stations[1].scanned);
  assert.equal((await post({action:'sync'})).status,200);
  assert.equal(peer.dashboard().teams.length,0);
});
