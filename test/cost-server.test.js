'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

test('Cost, Trends, command detail and session detail share one accounting policy', { timeout: 15000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-cost-api-'));
  const root = path.resolve(__dirname, '..');
  for (const f of ['server.js', 'lib']) fs.cpSync(path.join(root, f), path.join(dir, f), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  const now = Date.now() - 10000, timestamp = new Date(now).toISOString();
  const write = (file, rows) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, rows.map(r => JSON.stringify({ timestamp, cwd: dir, ...r })).join('\n') + '\n');
  };
  const id = '11111111-1111-1111-1111-111111111111';
  const prompt = text => ({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text }] } });
  write(path.join(dir, 'codex/sessions/2026/12/23/rollout-2026-12-23T01-01-01-' + id + '.jsonl'), [
    { type: 'session_meta', payload: { id, cwd: dir, git: { repository_url: 'https://github.com/example/repo.git' } } },
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
    prompt('# AGENTS.md instructions\n<INSTRUCTIONS>private rules</INSTRUCTIONS>'),
    prompt('Build it'),
    { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 100 }, last_token_usage: {
      input_tokens: 100, cached_input_tokens: 90 } } } },
  ]);
  const claudeId = '22222222-2222-2222-2222-222222222222';
  const tool = id => ({ type: 'assistant', message: { model: 'claude-opus-5-6', id: 'shared',
    usage: { input_tokens: 50, output_tokens: 2, cache_read_input_tokens: 100 },
    content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: 'file' } }] } });
  write(path.join(dir, 'claude/projects/test', claudeId + '.jsonl'), [
    { type: 'user', message: { content: 'Check it' } }, tool('one'), tool('two'),
    { type: 'assistant', message: { model: 'claude-sonnet-5-6', id: 'second', usage: { input_tokens: 50 },
      content: [{ type: 'tool_use', id: 'three', name: 'Read' }] } },
    { type: 'cost-state', totalCostUSD: 1.6, modelUsage: { 'claude-haiku-5-5': { costUSD: 0.1 }, 'claude-opus-5-6': { costUSD: 1 }, 'claude-sonnet-5-6': { costUSD: 0.5 } } },
  ]);
  write(path.join(dir, 'claude/projects/test', claudeId, 'subagents/agent-abc.jsonl'), [
    { type: 'user', message: { content: 'Review it' } },
    tool('one'), // replay of an assistant message owned by the parent
    { type: 'assistant', message: { model: 'claude-opus-5-6', id: 'child-only', usage: { input_tokens: 75 } } },
  ]);
  const child = spawn(process.execPath, ['server.js', '--no-ai', '--no-spin-check', '--port', '0',
    '--root', path.join(dir, 'codex'), '--claude-root', path.join(dir, 'claude'), '--antigravity-root', path.join(dir, 'antigravity')], { cwd: dir });
  const exited = once(child, 'exit');
  t.after(async () => { child.kill(); await exited; fs.rmSync(dir, { recursive: true, force: true }); });
  const url = await new Promise((resolve, reject) => {
    let log = '';
    child.stdout.on('data', chunk => {
      log += chunk;
      const port = parseInt(log.split('http://localhost:')[1], 10);
      if (port) resolve('http://127.0.0.1:' + port);
    });
    child.stderr.on('data', chunk => { log += chunk; });
    child.once('exit', () => reject(new Error(log)));
  });
  const get = async route => {
    const response = await fetch(url + '/api/' + route);
    assert.equal(response.status, 200);
    return response.json();
  };
  let all = await get('cost');
  while (all.building) { await delay(20); all = await get('cost'); }
  const near = (v, expected) => assert.ok(Math.abs(v - expected) < 1e-10, v + ' vs ' + expected);
  const total = (80 + 36 + 200 + 40 + 20 + 100) / 1e6;
  near(all.grand.cost.total, total);
  assert.equal(all.grand.reported, 1.6);
  assert.ok(all.facets.models.includes('claude-haiku-5-5'));
  const auxiliary = await get('cost?model=claude-haiku-5-5');
  assert.equal(auxiliary.grand.reported, 0.1);
  assert.equal(auxiliary.grand.requests, 0);
  for (const group of ['model', 'repo', 'session', 'prompt']) {
    const d = await get('cost?group=' + group);
    near(d.rows.reduce((n, r) => n + r.cost.total, 0), total);
    assert.ok(!JSON.stringify(d).includes('private rules'));
  }
  const daily = await get('cost?by=request&range=24h&group=day');
  near(daily.grand.cost.total, total);
  assert.equal(daily.grand.tokens, 302);
  assert.equal(daily.providers.length, 2);
  assert.equal(daily.rows[0].tokens, 302);
  const family = await get('cost?by=request&source=claude&range=all&subagents=1&group=session');
  assert.equal(family.grand.tokens, 277);
  const agent = family.rows.find(r => r.label === 'Review it');
  assert.equal(agent.tokens, 75);
  const agentDetail = (await get('session/' + agent.id)).summary;
  assert.equal(agentDetail.tokenSeries[0].model, 'claude-opus-5-6');
  assert.equal(agentDetail.parentId, claudeId);
  assert.equal(agentDetail.isSubagent, true);
  near(agentDetail.cost.total, 300 / 1e6);
  const familyTrends = await get('trends?period=day&source=claude&subagents=1');
  assert.equal(familyTrends.grand.tokens, family.grand.tokens);
  near(familyTrends.grand.usd, family.grand.cost.total);
  const opus = await get('cost?by=request&range=all&model=claude-opus-5-6');
  assert.equal(opus.grand.tokens, 152);
  assert.equal(opus.grand.reported, 1);
  assert.equal(opus.providers[0].label, 'claude');
  const prompts = await get('cost?group=prompt&repo=example%2Frepo&source=codex');
  assert.equal(prompts.rows[0].label, 'Build it');
  assert.ok(prompts.grand.agents > 0);
  const filtered = await get('cost?group=model&model=claude-opus-5-6');
  near(filtered.grand.cost.total, 260 / 1e6);
  assert.equal(filtered.grand.reported, 1);
  const commands = await get('cost?group=command');
  assert.equal(commands.rows[0].calls, 3);
  near(commands.rows[0].cost.total, 340 / 1e6);
  const read = await get('command?base=Read');
  near(read.cost.total, 340 / 1e6);
  assert.equal(read.totals.calls, 3);
  near((await get('session/' + claudeId)).summary.cost.total, 360 / 1e6);
  for (const period of ['day', 'hour', 'week', 'month']) {
    const data = await get('trends?period=' + period);
    assert.equal(data.grand.models, undefined);
    const bucket = Object.values(data.totals).find(cell => cell.tokens);
    assert.equal(bucket.models['claude-opus-5-6'].tokens, 152);
    assert.equal(bucket.models['claude-sonnet-5-6'].tokens, 50);
    near(Object.values(bucket.models).reduce((sum, m) => sum + m.usd, 0), total);
    const prompt = data.byPrompt.find(p => p.prompt === 'Check it');
    const promptModels = Object.values(prompt.per)[0].models;
    near(promptModels['claude-opus-5-6'].usd, 260 / 1e6);
    assert.equal(promptModels['gpt-6.3-astra'], undefined);
    const cmd = Object.values(data.byCommand[0].per)[0];
    near(cmd.models['claude-opus-5-6'].usd, 240 / 1e6);
    assert.equal(cmd.models['claude-sonnet-5-6'].tokens, 50);
    const detail = await get('command?base=Read&period=' + period);
    const models = Object.values(detail.series.byBucket)[0].models;
    assert.equal(models['claude-opus-5-6'].calls, 2);
    assert.equal(models['claude-sonnet-5-6'].delta, 50);
    near(data.grand.usd, total);
    assert.equal(data.grand.tokens, 302);
    near(data.byCommand[0].usd, 340 / 1e6);
    near(data.byPrompt.find(p => p.prompt === 'Build it').usd, 116 / 1e6);
  }
});
