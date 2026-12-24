'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { outlook } = require('../lib/pilot/forecast');
const { overview } = require('../lib/pilot/teams');
const { combine, project, report } = require('../lib/pilot/records');

function stats(entries) {
  const spend = Array.from({length:30}, (_, i) => ({
    usd: entries[i] || 0, requests: entries[i] ? 1 : 0, unpriced: 0,
  }));
  return { spend, usd: spend.reduce((n, d) => n + d.usd, 0), hasHistory: true };
}

test('forecast uses seven completed calendar days, counts quiet days and ignores today for pace', () => {
  const u = stats({21:210,22:49,28:21,29:300});
  const f = outlook(u, null, 80, false);
  assert.equal(f.dailyUSD,10);
  assert.equal(f.next30,300);
  assert.equal(f.alert,null);
  assert.equal(f.daysToLimit,null);
});

test('a rolling budget drops old costs and detects even a temporary crossing', () => {
  // Both scopes have $90 now and $30 forecast. Only the second reaches $100.
  const early = outlook(stats({0:83,22:7}),100,95,false);
  const late = outlook(stats({20:83,22:7}),100,95,false);
  assert.equal(early.alert,null);
  assert.equal(late.next30,30);
  assert.equal(late.alert,'projected');
  assert.equal(late.daysToLimit,10);
  assert.equal(outlook(stats({22:70}),300,80,false).daysToLimit,30);
  assert.equal(outlook(stats({22:70}),80,80,false).daysToLimit,1);
});

test('current warnings compare whole cents at the chosen threshold, and reached takes priority', () => {
  assert.equal(outlook(stats({0:79.99}),100,80,false).alert,null);
  assert.equal(outlook(stats({0:80}),100,80,false).alert,'near');
  assert.equal(outlook(stats({0:60}),100,60,false).alert,'near');
  assert.equal(outlook(stats({0:60}),100,80,false).alert,null);
  assert.equal(outlook(stats({0:0.1 + 0.2}),.30,80,false).alert,'reached');
  assert.equal(outlook(stats({22:101}),100,80,true).alert,'reached');
});

test('unavailable and partial forecasts never treat missing prices as a free week', () => {
  const u = stats({22:7});
  assert.equal(outlook({...u,hasHistory:false},100,80,false).unavailable,'history');
  assert.equal(outlook(stats({0:2}),100,80,false).unavailable,'idle');
  assert.equal(outlook(u,10,80,true).unavailable,'stale');
  assert.equal(outlook(u,10,80,true).alert,null);
  u.spend[27].unpriced = u.spend[27].requests = 1;
  const partial = outlook(u,10,80,false);
  assert.equal(partial.next30,30);
  assert.equal(partial.unpriced,1);
  const unknown = outlook(statsWithUnknown(),10,80,false);
  assert.equal(unknown.unavailable,'unpriced');
  assert.equal(unknown.next30,null);
  assert.equal(unknown.alert,null);
  function statsWithUnknown() {
    const s = stats({});
    s.spend[28].unpriced = s.spend[28].requests = 2;
    return s;
  }
});

test('team forecasts reconcile with daily Usage after deduplication and follow only assigned workstations', () => {
  // Local noon across the US spring time change. Run with TZ=America/Los_Angeles.
  const day = n => new Date(2026,2,12+n,12).getTime();
  const raw = (id, days) => ({
    id, source:'codex', requestUsage:days.map(n=>({at:day(n),model:'gpt-6.3-astra',tokens:10000,
      cls:{i:10000,o:0,cr:0,cc:0,ccLong:0}})),
  });
  const first = project(raw('a',[-7,-5,-1,0]),'Sonde');
  const second = project(raw('b',[-1]),'Burnboard');
  const view = combine(new Map([['a',[first]],['b',[first,second]]]));
  const teams = [
    { stations:['a'],repos:['Sonde'], budget:null },
    { stations:['a','b'],repos:['Sonde','Burnboard'],budget:1 },
    { stations:['b'],repos:['Burnboard'],budget:null },
  ];
  const result = overview(view.records, teams, day(0), [{name:'b',stale:true}]);
  const [one,both,other] = result.teams;
  assert.equal(view.duplicates,4);
  assert.equal(result.all.requests,5);
  assert.equal(one.warningPercent,80);
  assert.equal(one.usage.requests,4);
  const usage = report(view,new URLSearchParams('range=30d&subagents=1&group=day'),day(0),teams[0]);
  const sum = usage.rows.filter(r => r.at < new Date(2026,2,12).getTime()).reduce((n,r)=>n+r.cost.total,0);
  assert.ok(sum>0);
  assert.ok(Math.abs(one.forecast.next30 - sum/7*30)<1e-9);
  assert.equal(both.forecast.unavailable,'stale');
  assert.equal(other.forecast.next30,null);
  assert.equal(overview(view.records,teams,day(0)).teams[2].forecast.unavailable,'history');
});
