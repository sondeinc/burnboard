'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { usageReport } = require('../lib/usage-report');

const now = new Date(2026, 11, 23, 12).getTime();
const hour = 3600000;
const at = (hours, model = 'claude-opus-5-6') => ({
  at: now - hours * hour, model, cls: { i: 10, cc: 10, ccLong: 2, cr: 70, o: 10 },
  tokens: 100, reasoning: 4, agents: 0, claude: 0, bases: ['Read', 'Write'],
});
function session(points, source = 'claude') {
  return { source, startedAt: new Date(points[0].at).toISOString(), requestUsage: points,
    billing: { requests: points.length }, reported: source === 'claude' ? { total: 2 } : null };
}
const report = (records, group = 'model', range = '7d') => usageReport(records, group, () => 'repo', range, now);
test('usage counts requests in local days, retains zero days and counts distinct sessions', () => {
  const d = report([session([at(170), at(14), at(10), at(9)]), session([at(2, 'gpt-6.3-astra')], 'codex')], 'day');
  assert.equal(d.series.length, 7);
  assert.deepEqual(d.series[0].values, {});
  assert.equal(d.series[5].values.claude.tokens, 100);
  assert.equal(d.series[6].values.claude.tokens, 200);
  assert.equal(d.series[6].values.codex.tokens, 100);
  assert.equal(d.grand.sessions, 2);
  assert.equal(d.grand.snapshots, 0);
  assert.equal(d.grand.tokens, 400);
  assert.equal(d.grand.reasoning, 16);
  assert.equal(d.rows.length, 2);
  assert.equal(d.rows.reduce((n, r) => n + r.sessions, 0), 3);
  assert.equal(d.providers.reduce((n, r) => n + r.tokens, 0), 400);
  assert.equal(d.rows.reduce((n, r) => n + r.tokens, 0), 400);
});
test('rolling day clips tool shares and never multiplies a saved estimate across days', () => {
  const sessions = [session([at(25), at(24), at(0)])];
  const d = report(sessions, 'command', '24h');
  assert.equal(d.series.length, 24);
  assert.equal(d.series[0].values.claude.tokens, 100);
  assert.equal(d.series[23].values.claude.tokens, 100);
  assert.deepEqual(d.rows.map(r => [r.tokens, r.calls]), [[30, 2], [30, 2]]);
  assert.equal(d.grand.reported, 0);
  const all = report(sessions, 'day', 'all');
  assert.equal(all.grand.reported, 2);
  assert.ok(all.rows.every(r => !r.snapshots));
});
test('net cache savings include write premiums and omit unknown prices without hiding tokens', () => {
  const d = report([session([at(2), at(1, 'unknown'), at(-1)])]);
  assert.equal(d.grand.tokens, 200);
  assert.equal(d.grand.unpriced, 1);
  assert.equal(d.series.at(-1).values.claude.unpriced, 1);
  assert.ok(Math.abs(d.grand.savings - (70 * 3.8 - 8 - 2 * 4) / 1e6) < 1e-12);
  assert.equal(d.rows.find(r => r.label === 'unknown').tokens, 100);
  assert.equal(report([], 'model', '90d').series.length, 90);
});

test('Today and This week count request times from local midnight and Monday', () => {
  // Wednesday at noon. The same session began on the previous Sunday.
  const records = [session([at(61),at(60),at(13),at(12),at(0),at(-1)])];
  const today = report(records, 'day', 'today');
  assert.equal(today.start, now - 12 * hour);
  assert.equal(today.series.length, 13);
  assert.equal(today.series[0].values.claude.tokens, 100);
  assert.equal(today.series[12].values.claude.tokens, 100);
  assert.equal(today.grand.tokens, 200);
  const week = report(records, 'day', 'week');
  assert.equal(week.start, now - 60 * hour);
  assert.equal(week.series.length, 3);
  assert.equal(week.grand.tokens, 400);
  assert.equal(week.grand.snapshots, 0);
  const midnight = usageReport(records, 'model', ()=>'repo', 'today', today.start);
  assert.equal(midnight.series.length, 1);
  assert.equal(midnight.grand.tokens, 100);
});
