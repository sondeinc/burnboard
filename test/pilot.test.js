'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const { X509Certificate } = require('node:crypto');
const { project, validate, hash } = require('../lib/pilot/records');
const pilot = Number(process.versions.node.split('.')[0]) >= 22 ? test : test.skip;
const open = (...args) => require('../lib/pilot/store').openStore(...args);
const query = opts => new URLSearchParams({ range:'all', subagents:1, ...opts });
const at = Date.now() - 60000;
function session(id, source = 'codex', tokens = 100) {
  return { id, source, startedAt:new Date(at).toISOString(), repo:'private/project', prompt:'SECRET',
    requestUsage:[{ at, tokens, cls:{i:tokens - 20, cr:10, cc:5, ccLong:3, o:5}, reasoning:1,
      model:source === 'codex' ? 'gpt-6.3-astra' : 'claude-opus-5-6', bases:['SECRET'] }] };
}
const collect = (store, records) => store.collect(records,r => r.repo);
test('pilot records expose only approved dimensions and reject unexpected fields', () => {
  const raw = session('SECRET');
  raw.requestUsage[0].model='gpt-SECRET';
  raw.requestUsage[0].cls.prompt='SECRET';
  raw.effort='SECRET';
  const clean = validate(project(raw, raw.repo));
  assert.equal(clean.repo,'Other');
  assert.ok(!JSON.stringify(clean).includes('SECRET'));
  assert.equal(project(raw,'sondeinc/sonde').repo,'Sonde');
  assert.equal(project(raw,'sondeinc/burnboard').repo,'Burnboard');
  assert.equal(project(raw,'other/sonde').repo,'Other');
  assert.throws(()=>validate({...clean,command:'not allowed'}));
  clean.requestUsage[0].cls.prompt='SECRET';
  assert.throws(()=>validate(clean));
});

pilot('pilot snapshots deduplicate copies, reconcile corrected records and reject stale or incomplete writes', t => {
  const a=open(':memory:','a','b'), b=open(':memory:','b','a');
  t.after(()=>{a.close();b.close();});
  const c=session('1'), child=session('2','claude',200);
  child.isSubagent=true;
  child.requestUsage[0].messageKey=hash('shared');
  collect(a,[c,child]);
  collect(b,[c,{...child,id:'another'},session('3')]);
  const old=b.batch([]);
  a.accept(old);
  a.accept(old);
  assert.equal(b.batch(a.known()).changed.length,0);
  assert.equal(a.query(query()).grand.tokens,400);
  assert.equal(a.query(query({subagents:0})).grand.tokens,200);
  assert.equal(a.query(query({group:'station'})).rows.length,2);
  assert.equal(a.query(query({station:'b'})).grand.tokens,100);
  assert.equal(a.status().duplicates,2);
  assert.throws(()=>a.query(query({group:'prompt'})));
  collect(b,[session('3','codex',300)]);
  const next=b.batch(a.known());
  assert.throws(()=>a.accept({...next,changed:[]}));
  assert.equal(a.query(query()).grand.tokens,400);
  a.accept(next);
  assert.throws(()=>a.accept(old));
  assert.equal(a.query(query()).grand.tokens,600);
  assert.equal(a.query(query({source:'claude'})).grand.tokens,200);
});

pilot('two pinned peers backfill, recover from disconnect and keep private routes inaccessible', async t => {
  const { listen, exchange }=require('../lib/pilot/sync');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bb-pair-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  function identity(id) {
    const key=path.join(dir,id+'.key'), cert=path.join(dir,id+'.pem');
    execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
      '-nodes','-days','1','-subj','/CN='+id,'-addext','subjectAltName=IP:127.0.0.1',
      '-addext','basicConstraints=critical,CA:FALSE','-keyout',key,'-out',cert],{stdio:'ignore'});
    return {key:fs.readFileSync(key),cert:fs.readFileSync(cert)};
  }
  const trust = (me,peer) => ({...me,ca:peer.cert,pin:new X509Certificate(peer.cert).fingerprint256});
  const left=identity('left'),right=identity('right');
  const file=path.join(dir,'test.db');
  let a=open(file,'a','b');
  const b=open(':memory:','b','a');
  const server=listen(b,trust(right,left));
  t.after(()=>{server.close();a.close();b.close();});
  collect(a,[session('1')]);collect(b,[session('2','claude')]);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const options={ ...trust(left,right), host:'127.0.0.1',port:server.address().port };
  await assert.rejects(exchange(a,{...options,cert:undefined,key:undefined}));
  await assert.rejects(exchange(a,{...options,pin:'wrong'}));
  await new Promise((resolve,reject)=>https.get({...options,agent:false,path:'/api/history'},res=>{
    res.resume();assert.equal(res.statusCode,404);resolve();
  }).on('error',reject));
  await exchange(a,options);
  assert.equal(a.query(query()).grand.tokens,200);
  assert.deepEqual(a.query(query()).grand,b.query(query()).grand);
  server.close();await once(server,'close');
  collect(a,[session('1'),session('3')]);
  await assert.rejects(exchange(a,options));
  a.close();
  a=open(file,'a','b');
  assert.equal(a.query(query()).grand.tokens,300);
  server.listen(options.port,'127.0.0.1');await once(server,'listening');
  await exchange(a,options);
  await exchange(a,options);
  assert.equal(b.query(query()).grand.tokens,300);
});
