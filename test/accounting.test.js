'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { finish } = require('../lib/accounting');
const { rateFor, costOf } = require('../lib/pricing');

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' vs ' + b);
async function both(provider, rows) {
  const source = require('../lib/sources/' + provider)({ argVal: (_, v) => v });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-cost-'));
  const file = path.join(dir, 'session.jsonl');
  try {
    const lines = rows.map(r => JSON.stringify({ timestamp: '2026-12-01T00:00:00Z', ...r }));
    fs.writeFileSync(file, lines.join('\n'));
    const live = source.emptySummary(file);
    for (const line of lines) { source.applyLine(live, line); finish(live); }
    const rollup = await source.scanSession(file, fs.statSync(file));
    assert.deepEqual(live.billing, rollup.billing);
    assert.equal(live.cumReqTokens, rollup.totals.billed);
    assert.equal(live.firstUserText, rollup.prompt);
    assert.deepEqual(live.reported, rollup.reported);
    for (const c of rollup.cmds) assert.deepEqual(live.cmdTally.get(c.base).cost, c.cost);
    return rollup;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('standard rates and request boundaries include cached input, never output', () => {
  for (const m of ['6.3-astra', '6.2-astra', '6.2-sol', '6.1-sol', '6.1-terra', '6-astra', '6-sol', '6-luna', '5.6-sol']) {
    const r = rateFor('gpt-' + m);
    const base = costOf({ i: 1, cr: 271999, o: 10 }, r);
    const long = costOf({ i: 1, cr: 272000, o: 10 }, r);
    close(base.o, r.out * 10 / 1e6);
    close(long.i, base.i * 2);
    close(long.cr, 272000 * r.read * 2 / 1e6);
    close(long.o, base.o * 1.5);
  }
  assert.equal(rateFor('gpt-5.6-sol').out, 30);
  assert.equal(rateFor('claude-opus-5-6-20261101').read, 0.2);
  assert.equal(rateFor('gpt-5.99'), null);
  assert.equal(rateFor('claude-opus-5-99'), null);
});

test('Claude joins split tools, replaces partial usage, keeps last provider snapshot and both TTLs', async () => {
  const tool = id => ({ type: 'tool_use', id, name: 'Read', input: { file_path: '/repo/AGENTS.md' } });
  const msg = (output, content) => ({ type: 'assistant', message: { id: 'same', model: 'claude-opus-5-6', content,
    usage: { input_tokens: 100, cache_creation_input_tokens: 120, cache_read_input_tokens: 200, output_tokens: output,
      cache_creation: { ephemeral_5m_input_tokens: 20, ephemeral_1h_input_tokens: 100 } } } });
  const r = await both('claude', [
    { type: 'cost-state', totalCostUSD: 1 },
    { type: 'api-request-blob', message: { content: [{ text: '<system-reminder>\nContents of /repo/CLAUDE.md (project):\n12345678\n</system-reminder>' }] } },
    { type: 'user', message: { content: 'Actual prompt' } },
    msg(1, [{ type: 'thinking' }]), msg(10, [tool('a')]), msg(10, [tool('b')]), msg(10, [tool('b')]),
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b', content: '0123456789' }] } },
    { type: 'assistant', message: { id: 'other', model: 'claude-sonnet-5-6', usage: { input_tokens: 20 } } },
    { type: 'cost-state', totalCostUSD: 2, modelUsage: { 'claude-opus-5-6': { costUSD: 1.5 } } },
  ]);
  assert.equal(r.totals.billed, 450);
  assert.equal(r.toolCalls, 2);
  assert.equal(r.cmds[0].tokens, 230);
  close(r.cmds[0].cost.total, (400 + 100 + 800 + 200) / 1e6);
  close(r.billing.cost.total, r.cmds[0].cost.total + (40 + 40) / 1e6);
  assert.equal(r.reported.total, 2);
  assert.equal(r.billing.claude, 4);
  assert.equal(r.billing.agents, 3);
  assert.equal(r.prompt, 'Actual prompt');
});

test('Codex uses distinct requests, handles resets and shares one request across parallel tools', async () => {
  const message = text => ({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text }] } });
  const call = name => ({ type: 'response_item', payload: { type: 'function_call', name } });
  const usage = (total, input, cached) => ({ type: 'event_msg', payload: { type: 'token_count', info: {
    total_token_usage: { total_tokens: total }, last_token_usage: { input_tokens: input, cached_input_tokens: cached,
      output_tokens: 10, total_tokens: input + 10 } } } });
  const r = await both('codex', [
    message('# AGENTS.md instructions for /x\n<INSTRUCTIONS>\nRules\n</INSTRUCTIONS>'),
    message('<environment_context>settings</environment_context>'), message('Do it'),
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
    call('a'), call('b'), usage(300010, 300000, 270000), usage(300010, 300000, 270000),
    { type: 'turn_context', payload: { model: 'gpt-5.6-sol' } }, call('a'), usage(110, 100, 50),
  ]);
  assert.equal(r.prompt, 'Do it');
  assert.equal(r.totals.billed, 300120);
  assert.equal(r.totals.input, 30050);
  assert.equal(r.compactions, 1);
  assert.equal(r.billing.long, 1);
  assert.ok(r.billing.agents > 0);
  assert.equal(r.cmds.reduce((a,c) => a + c.tokens, 0), 30070);
  close(r.cmds.reduce((a,c) => a + c.cost.total, 0), (30000 * 16 + 10 * 60 + 50 * 5 + 10 * 30) / 1e6);
  close(r.billing.cost.total, r.billing.cost.cr + r.cmds.reduce((a,c) => a + c.cost.total, 0));
});

test('missing prices stay visible and Codex writes are charged only when reported', async () => {
  const turn = model => ({ type: 'turn_context', payload: { model } });
  const count = (total, last) => ({ type: 'event_msg', payload: { type: 'token_count', info: {
    total_token_usage: { total_tokens: total }, last_token_usage: last } } });
  const r = await both('codex', [
    turn('gpt-6.2-sol'), count(100, { input_tokens: 100, cached_input_tokens: 50, cache_write_input_tokens: 20 }),
    turn('gpt-5.999'), count(110, { input_tokens: 10 }), count(150, undefined),
  ]);
  assert.equal(r.billing.unpriced, 2);
  assert.equal(r.billing.cls.cc, 20);
  assert.equal(r.totals.billed, 150);
  close(r.billing.cost.total, (30 * 2 + 50 * 0.1 + 20 * 2.5) / 1e6);
});

test('an unfinished tool has no price, even if the last request was expensive', async () => {
  const r = await both('codex', [
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
    { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 80000 } } } },
    { type: 'response_item', payload: { type: 'function_call', name: 'unanswered' } },
  ]);
  assert.equal(r.cmds[0].cost.total, 0);
  assert.equal(r.cmds[0].unpriced, 1);
  assert.equal(r.cmds[0].tokens, 0);
});

test('Claude snapshot includes auxiliary models without multiplying the list total', async () => {
  const { costReport } = require('../lib/cost-report');
  const { sliceRecordByModel } = require('../lib/model-usage');
  const r = await both('claude', [
    { type: 'assistant', message: { model: 'claude-opus-5-6', usage: { input_tokens: 10 } } },
    { type: 'assistant', message: { model: 'unknown-model', usage: { input_tokens: 10 } } },
    { type: 'cost-state', totalCostUSD: 4, hasUnknownModelCost: true, modelUsage: {
      'claude-opus-5-6': { costUSD: 1 }, 'claude-opus-5-6[1m]': { costUSD: 2 }, 'claude-haiku-5-5': { costUSD: 1 },
    } },
  ]);
  const d = costReport([r], 'model');
  assert.equal(d.grand.reported, 4);
  assert.equal(d.grand.partial, 1);
  assert.equal(d.grand.unpriced, 1);
  close(d.grand.cost.total, 40 / 1e6);
  assert.equal(d.rows.find(x => x.label === 'claude-haiku-5-5').requests, 0);
  const filtered = costReport([sliceRecordByModel(r, 'claude-opus-5-6')], 'model');
  assert.equal(filtered.rows.length, 1);
  assert.equal(filtered.grand.reported, 3);
  assert.equal(filtered.grand.unpriced, 0);
});

test('Claude family replay handling survives cache reuse and changing parent ownership', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-family-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = require('../lib/sources/claude')({ argVal: (key, fallback) => key === '--claude-root' ? dir : fallback });
  const root = path.join(dir, 'projects/test');
  const nested = path.join(root, 'family/subagents');
  fs.mkdirSync(nested, { recursive: true });
  const write = (file, ids) => fs.writeFileSync(file, ids.map(id => JSON.stringify({
    cwd: dir, type: 'assistant', timestamp: '2026-12-01T00:00:00Z',
    message: { id, model: 'claude-opus-5-6', usage: { input_tokens: 10 } },
  })).join('\n'));
  const parent = path.join(root, 'family.jsonl');
  write(parent, ['shared']);
  write(path.join(nested, 'agent-b.jsonl'), ['shared', 'first', 'second']);
  write(path.join(nested, 'agent-a.jsonl'), ['shared', 'first']);
  const cache = new Map();
  async function scan() {
    const pass = source.createRollupPass(), counts = [];
    for (const file of source.allSessionFiles()) {
      const r = await pass(file, fs.statSync(file), cache.get(file));
      cache.set(file, r);
      counts.push(r.billing.tokens);
    }
    return counts;
  }
  assert.deepEqual(await scan(), [10, 10, 10]);
  assert.deepEqual(await scan(), [10, 10, 10]);
  fs.unlinkSync(parent);
  assert.deepEqual(await scan(), [20, 10]);
  write(parent, ['shared', 'second']);
  cache.delete(parent);
  assert.deepEqual(await scan(), [20, 10, 0]);
});
