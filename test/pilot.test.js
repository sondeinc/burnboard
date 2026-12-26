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
const { predateSources } = require('./antigravity-helpers');
const pilot = Number(process.versions.node.split('.')[0]) >= 22 ? test : test.skip;
const open = (...args) => require('../lib/pilot/store').openStore(...args);
const query = opts => new URLSearchParams({ range:'all', subagents:1, ...opts });
const at = Date.now() - 60000;
function session(id, source = 'codex', tokens = 100) {
  return { id, source, startedAt:new Date(at).toISOString(), repo:'private/project', prompt:'SECRET',
    requestUsage:[{ at, tokens, cls:{i:tokens - 20, cr:10, cc:5, ccLong:3, o:5}, reasoning:1,
      model:source === 'codex' ? 'gpt-6.3-astra' : 'claude-opus-5-6', bases:['SECRET'] }] };
}
function antigravity(id, tokens = 100) {
  const s = session(id,'antigravity',tokens);
  s.requestUsage[0].model = 'gemini-4-hydrogen';
  return s;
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

pilot('Antigravity usage is shared with current peers and withheld from older ones', () => {
  const a=open(':memory:','a','b'),b=open(':memory:','b','a');
  try {
    const mixed = antigravity('mixed',300);
    mixed.source = 'codex';
    collect(a,[session('1'),antigravity('2',200),mixed]);
    collect(b,[]);
    b.accept(a.batch([]));
    const all = b.query(query({group:'provider'}));
    assert.deepEqual(all.rows.map(r=>[r.label,r.tokens]).sort(),[['Antigravity',200],['Codex',400]]);
    assert.equal(b.query(query({source:'antigravity'})).grand.tokens,200);
    assert.equal(all.grand.unpriced,0);

    const old = a.batch([],true);
    assert.deepEqual(old.changed.map(r=>r.source),['codex','codex']);
    assert.deepEqual(old.changed.map(r=>r.requestUsage[0].model).sort(),['gpt-6.3-astra','unknown']);
    assert.equal(old.revisions.length,2);
    const c=open(':memory:','c','a');
    try {
      collect(c,[]);
      c.accept(old);
      assert.equal(c.query(query()).grand.tokens,400);
      assert.deepEqual(a.batch(c.known(),true).changed,[],'older peers are not sent the same records again');
    } finally { c.close(); }
  } finally { a.close();b.close(); }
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

  collect(a,[session('1'),antigravity('4')]);collect(b,[session('2','claude'),antigravity('5')]);
  await exchange(a,options);
  assert.equal(a.query(query({source:'antigravity'})).grand.tokens,200);
  assert.equal(b.query(query({source:'antigravity'})).grand.tokens,200);
  predateSources(server);
  collect(a,[session('1'),antigravity('4')]);collect(b,[session('2','claude'),antigravity('5')]);
  await exchange(a,options);
  assert.equal(a.query(query({source:'antigravity'})).grand.tokens,100,'the reply to an older caller is filtered');
  assert.equal(b.query(query({source:'antigravity'})).grand.tokens,100,'the upload to an older peer is filtered');
  assert.equal(b.query(query({source:'codex'})).grand.tokens,100,'other usage keeps syncing');
});

pilot('local reporting teams survive restarts and match Usage without inflating combined totals', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bb-teams-'));
  const file = path.join(dir, 'usage.sqlite');
  let a = open(file,'a','b');
  const b = open(':memory:','b','a');
  t.after(() => { a.close(); b.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const shared = { ...session('copied'), repo:'Sonde' };
  const child = { ...session('two','claude',200), repo:'Burnboard', isSubagent:true };
  const old = session('old');
  old.requestUsage[0].at -= 40 * 86400000;
  const unknown = session('unknown');
  unknown.requestUsage[0].model = 'unknown';
  collect(a,[shared,old]);
  collect(b,[shared,child,unknown]);
  a.accept(b.batch([]));
  const team = { name:'Private Group', stations:['a','b'], repos:['Sonde','Burnboard'], budget: 99.99 };
  const change = (action, args) => a.admin.change({ action, revision:a.admin.config().revision, ...args });
  change('create',{team});
  change('create',{team:{...team,name:'Peer',stations:['b'],repos:['Other','Burnboard']}});
  const d = a.dashboard();
  const [first, second] = d.teams;
  assert.equal(d.all.tokens,400);
  assert.equal(d.all.unpriced,1);
  assert.equal(d.duplicates,1);
  assert.equal(first.usage.tokens,300);
  assert.equal(second.usage.tokens,300);
  assert.equal(second.usage.unpriced,1);
  assert.equal(first.usage.daily.reduce((n,v)=>n+v,0),300);
  const report = a.query(query({team:first.id, range:'30d'}));
  assert.equal(report.grand.tokens,first.usage.tokens);
  assert.equal(report.grand.cost.total,first.usage.usd);
  assert.deepEqual(report.facets.repos,team.repos);
  assert.equal(a.query(query({team:first.id,source:'claude'})).grand.tokens,200);
  assert.equal(a.query(query({team:first.id,subagents:0})).grand.tokens,100);
  assert.equal(a.query(query({team:second.id,station:'a'})).grand.tokens,0);
  assert(!JSON.stringify([a.batch([]),a.status(),report]).includes(team.name));
  a.close();
  a = open(file,'a','b');
  assert.deepEqual(a.dashboard().teams, d.teams);
  change('edit',{id:first.id,team:{...team,stations:['a'],budget:null}});
  assert.equal(a.dashboard().teams[0].usage.tokens,100);
  change('delete',{id:first.id});
  assert.throws(()=>a.query(query({team:first.id})),/Unknown team/);
  assert.equal(a.dashboard().all.tokens,400);
  assert.equal(a.dashboard().history[0].action,'delete');
  assert.equal(b.dashboard().teams.length,0);
});

pilot('team administration rejects stale changes, malformed settings and unknown scope values', t => {
  const a = open(':memory:','a','b');
  t.after(()=>a.close());
  const team = {name:'Private', stations:['a'],repos:['Sonde'],budget:null};
  const create = {action:'create',team,revision:0};
  for (const patch of [{stations:[]},{stations:['c']},{repos:['Sonde','Sonde']},{repos:['secret']},
    {warningPercent:0},{warningPercent:100},{warningPercent:'80'},{warningPercent:65.5},{warningPercent:null},
    {repo:'Sonde'},{budget:-2},{budget:0.009},{budget:'5'},{name:''},{name:'bad\nname'}])
    assert.throws(()=>a.admin.change({...create,team:{...team,...patch}}));
  a.admin.change(create);
  assert.throws(()=>a.admin.change(create),{status:409});
  assert.throws(()=>a.admin.change({...create,revision:1,team:{...team,name:' private '}}),/already/);
  assert.throws(()=>a.admin.change({action:'pause',revision:1,host:'localhost'}));
  assert.throws(()=>a.admin.change({action:'delete',revision:1,id:'not-a-team'}));
  assert.equal(a.admin.config().revision,1);
  assert.equal(a.admin.config().paused,false);
  const id = a.admin.config().teams[0].id;
  assert.equal(a.dashboard().teams[0].warningPercent,80);
  a.admin.change({action:'edit',id,revision:1,team:{...team,warningPercent:65}});
  a.admin.change({action:'edit',id,revision:2,team});
  assert.equal(a.dashboard().teams[0].warningPercent,65);
  assert.throws(()=>a.query(query({team:''})));
});

pilot('shared comparison lines reuse prices and count overlaps only once in totals and buckets', t => {
  const a=open(':memory:','a','b'), b=open(':memory:','b','a');
  t.after(()=>{a.close();b.close();});
  const common={...session('1'),repo:'sonde',effort:'high'};
  const child={...session('2','claude',200),isSubagent:true,repo:'Burnboard'};
  collect(a,[common]);
  collect(b,[common,child,session('3','codex',300)]);
  a.accept(b.batch([]));
  const create=(name,stations,repos)=>a.admin.change({action:'create',revision:a.admin.config().revision,
    team:{name,stations,repos,budget:null}});
  create('Engineering',['a','b'],['Sonde','Burnboard']);
  create('Design',['b'],['Burnboard']);
  const [first,second]=a.admin.config().teams;
  const keys=['team:'+first.id,'team:'+second.id,'station:a','repo:Burnboard'];
  const compare=(opts={},lines=keys)=>{
    const q=query(opts);
    for(const key of lines) q.append('compare',key);
    return a.query(q);
  };
  const d=compare({group:'provider',range:'24h'});
  assert.equal(d.series.length,24);
  assert.deepEqual(d.comparisons.map(c=>c.grand.tokens),[300,200,100,200]);
  assert.equal(d.grand.tokens,300);
  assert.equal(d.grand.requests,2);
  assert.deepEqual(d.grand,a.query(query({team:first.id})).grand);
  assert.deepEqual(d.comparisons[0].rows,d.rows);
  assert.deepEqual(d.rows.map(r=>r.label).sort(),['Claude Code','Codex']);
  const last=d.series.at(-1);
  assert.equal(last.lines[keys[0]].usd,d.grand.cost.total);
  assert.equal(last.lines['station:a'].tokens,last.values.codex.tokens);
  assert.equal(last.lines['station:a'].i,80);
  assert.equal(last.lines[keys[0]].cr,d.grand.cls.cr);
  assert.equal(last.lines[keys[0]].o,d.grand.cls.o);
  assert.equal(last.values.claude.tokens,200);
  assert.equal(Object.keys(last.values).length,2);
  assert.deepEqual(d.series[0].lines,{});
  assert(!JSON.stringify(d).includes('SECRET'));
  assert.equal(compare({team:second.id}).grand.tokens,200);
  assert.equal(compare({group:'level',subagents:0}).rows[0].label,'Parent agent');
  assert.equal(compare({group:'effort',source:'codex'}).rows[0].label,'high');
  for (const filter of [{model:'gpt-6.3-astra'},{repo:'Sonde'},{station:'a'},{effort:'high'}]) {
    const result=compare(filter);
    assert.equal(result.grand.tokens,100);
    assert.equal(result.comparisons[1].grand.requests,0);
  }
  assert.equal(compare({group:'day'}).comparisons[0].rows[0].tokens,300);
  assert.equal(compare({group:'model'}).comparisons[0].rows.length,2);
  assert.equal(compare({group:'station'}).comparisons[0].rows.length,2);
  assert.equal(compare({},['repo:Other']).grand.tokens,300);
  assert.equal(compare({},[]).comparisons,undefined);
  for(const invalid of [['team:missing'],['repo:SECRET'],['station:c'],['station:a:'],['__proto__'],['repo:Sonde','repo:Sonde'],[...keys,'station:b','repo:Sonde','repo:Other','a','b']])
    assert.throws(()=>compare({},invalid));
  a.admin.change({action:'delete',revision:2,id:first.id});
  assert.throws(()=>compare());
});
