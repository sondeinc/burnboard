'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const create = require('../lib/sources/antigravity');
const { finish } = require('../lib/accounting');
const { rateFor } = require('../lib/pricing');
const { createInvestigation } = require('../lib/investigation');
const { sqlite, writeDatabase, writeTranscript, user, call, result } = require('./antigravity-helpers');
const dbTest = sqlite ? test : test.skip;

const PARENT = '11111111-1111-4111-8111-111111111111', CHILD = '22222222222242228222222222222222';
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'burnboard-agy-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, open: () => create({ argVal: (name, fallback) => name === '--antigravity-root' ? root : fallback }) };
}
const scan = (source, file) => source.scanSession(file, fs.statSync(file));
function live(source, file) {
  const sum = source.emptySummary(file);
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) if (line) source.applyLine(sum, line);
  source.enrich(sum);
  finish(sum);
  return sum;
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);

// Editor sessions quote arguments twice, omit the model and can write a result
// before the call it answers.
const rows = [
  user(0, 'Find the bug'),
  result(2, 'on branch main'),
  call(1, [100, 0, 20], [['run_command', { CommandLine: '"git status"' }], ['view_file', { AbsolutePath: '"/work/a.js"', StartLine: '5', EndLine: '9' }]]),
  result(3, 'cannot open', 'VIEW_FILE', 'ERROR'),
  call(4, [50, 100, 10], [], { content: 'Done' }),
];
const calls = [
  { steps: [1, 2, 3], input: 100, cached: 0, output: 20, thinking: 15, model: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (High)' },
  { steps: [4], input: 50, cached: 100, output: 10, thinking: 4, label: 'gemini-4-hydrogen-high' },
];
const place = { uri: 'file:///work/my%20repo', repo: 'example/repo', branch: 'fix/bug' };

test('Antigravity input excludes cache reads and output includes thinking', async t => {
  const { root, open } = setup(t);
  const file = writeTranscript(root, 'antigravity-cli', PARENT, rows.map(o => o.type === 'PLANNER_RESPONSE' ? { ...o, model: 'gemini-4-hydrogen-high' } : o));
  const source = open(), rec = await scan(source, file), sum = live(source, file);
  assert.deepEqual(rec.totals, { billed: 280, total: 280, input: 150, cached: 100, output: 30, reasoning: 0 });
  assert.equal(rec.model, 'gemini-4-hydrogen');
  assert.equal(rec.effort, 'high');
  assert.equal(rec.prompt, 'Find the bug');
  near(rec.billing.cost.total, (150 * 1.5 + 100 * 0.075 + 30 * 7.5) / 1e6);
  assert.deepEqual(rec.cmds.map(c => c.base).sort(), ['git status', 'view_file']);
  assert.equal(rec.recentCmds[0].o, Math.ceil('on branch main'.length / 4), 'an early result still belongs to its call');
  assert.equal(rec.recentCmds[1].c, 'view_file /work/a.js:5-9');
  assert.equal(sum.tokens.total_tokens, 280);
  assert.equal(sum.tokens.reasoning_output_tokens, null, 'thinking is unavailable, not zero');
  assert.equal(sum.lastAssistantText, 'Done');
  assert.equal(sum.lastEventAt, '2026-12-20T10:00:04Z');
  assert.deepEqual([sum.turnsStarted, sum.turnsCompleted, sum.taskActive], [1, 1, false]);
  assert.equal(sum.cwd, null);
});

test('a session without usage or a model reports neither', async t => {
  const { root, open } = setup(t);
  const file = writeTranscript(root, 'antigravity-cli', PARENT, [user(0, 'Hi'), call(1, null, [], { content: 'Hello' })]);
  const source = open(), sum = live(source, file), rec = await scan(source, file);
  assert.equal(sum.tokens, null);
  assert.equal(sum.billing.requests, 0);
  assert.equal(rec.requestUsage.length, 0);
  assert.equal(rec.model, null);
  const unpriced = writeTranscript(root, 'antigravity-cli', 'other', [call(1, [10, 0, 5])]);
  assert.equal((await scan(source, unpriced)).billing.unpriced, 1);
});

dbTest('the database adds model, thinking, repository and lineage without being modified', async t => {
  const { root, open } = setup(t);
  const app = path.join(root, 'antigravity-acp');
  const parent = writeTranscript(root, 'antigravity-acp', PARENT, rows);
  writeDatabase(path.join(app, 'conversations', PARENT + '.db'), { calls, place });
  const child = writeTranscript(root, 'antigravity-acp', CHILD, [
    { step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: '2026-12-20T10:00:00Z',
      content: `<SYSTEM_MESSAGE>\n[Message] timestamp=x sender=${PARENT} priority=HIGH content=Read the config\n</SYSTEM_MESSAGE>` },
    call(1, [7, 0, 3], [], { content: 'Read' }),
  ]);
  const sidecar = path.join(app, 'conversations', 'subagents', PARENT);
  fs.mkdirSync(sidecar, { recursive: true });
  fs.writeFileSync(path.join(sidecar, CHILD + '.json'), JSON.stringify({ subagentDescriptor: { typeName: 'research', role: 'Config Reader' }, workspaceUris: ['file:///work/repo'] }));
  fs.mkdirSync(path.join(app, 'annotations'));
  fs.writeFileSync(path.join(app, 'annotations', PARENT + '.pbtxt'), 'title:"Bug \\"hunt\\""');
  const listing = () => fs.readdirSync(path.join(app, 'conversations')).sort().map(f => [f, fs.statSync(path.join(app, 'conversations', f)).mtimeMs]);
  const before = listing();

  const source = open(), rec = await scan(source, parent), sum = live(source, parent);
  for (const r of [rec, sum]) {
    assert.equal(r.cwd, '/work/my repo');
    assert.deepEqual(r.models, ['gemini-4-hydrogen']);
    assert.equal(r.effort, 'high');
    assert.equal(r.billing.unpriced, 0);
    assert.equal(r.billing.reasoning, 19);
    assert.equal(r.originator, 'antigravity-acp');
  }
  assert.deepEqual(sum.git, { branch: 'fix/bug', repo: 'example/repo', commit: null });
  assert.equal(rec.repo, 'example/repo');
  assert.equal(rec.title, 'Bug "hunt"');
  const kid = await scan(source, child);
  assert.deepEqual([kid.parentId, kid.isSubagent, kid.depth, kid.agentKind, kid.agentNickname, kid.prompt, kid.project],
    [PARENT, true, 1, 'research', 'Config Reader', 'Read the config', 'repo']);
  assert.equal(rec.totals.billed, 280, 'a child is not added to its parent');
  assert.deepEqual(listing(), before);
});

dbTest('a database row that disagrees with the transcript is ignored', async t => {
  const { root, open } = setup(t);
  const file = writeTranscript(root, 'antigravity-acp', PARENT, rows);
  writeDatabase(path.join(root, 'antigravity-acp', 'conversations', PARENT + '.db'), { calls: [{ ...calls[0], input: 999 }] });
  const rec = await scan(open(), file);
  assert.equal(rec.model, null);
  assert.equal(rec.billing.unpriced, 2);
  assert.equal(rec.totals.billed, 280);
});

dbTest('a busy database is read from a copy, and a late one completes earlier usage', async t => {
  const { root, open } = setup(t);
  const file = writeTranscript(root, 'antigravity-acp', PARENT, rows);
  const dir = path.join(root, 'antigravity-acp', 'conversations'), db = path.join(dir, PARENT + '.db');
  const source = open(), sum = live(source, file);
  assert.deepEqual(sum.models, []);
  assert.equal(sum.billing.unpriced, 2);
  const pass = source.createRollupPass(), st = fs.statSync(file);
  const first = await pass(file, st, null);
  assert.equal(await pass(file, st, first), first);

  const writer = writeDatabase(db, { calls, place, keepOpen: true });
  t.after(() => writer.close());
  assert.ok(fs.statSync(db + '-wal').size > 0, 'the rows are only in the write-ahead log');
  const before = [db, db + '-wal', db + '-shm'].map(f => fs.readFileSync(f).toString('base64'));
  source.enrich(sum);
  finish(sum);
  assert.deepEqual(sum.models, ['gemini-4-hydrogen']);
  assert.equal(sum.modelUsage.unknown, undefined);
  assert.equal(sum.billing.unpriced, 0);
  assert.equal(sum.tokens.reasoning_output_tokens, 19);
  assert.equal(sum.git.branch, 'fix/bug');
  assert.notEqual(await pass(file, st, first), first, 'the cached session is read again');
  assert.deepEqual([db, db + '-wal', db + '-shm'].map(f => fs.readFileSync(f).toString('base64')), before);
});

test('sessions run from T3 Code are found beside ~/.gemini unless a root is given', t => {
  const { root, open } = setup(t);
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, ANTIGRAVITY_HOME: process.env.ANTIGRAVITY_HOME };
  t.after(() => { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  process.env.HOME = process.env.USERPROFILE = root;
  delete process.env.ANTIGRAVITY_HOME;
  const standard = () => create({ argVal: (name, fallback) => fallback });
  assert.equal(standard().looksLikeHome(), false);
  const own = writeTranscript(path.join(root, '.t3', 'userdata', 'providers', 'antigravity', 'provider-1'), 'antigravity-acp', PARENT, rows);
  assert.deepEqual(standard().allSessionFiles(), [own]);
  assert.deepEqual(standard().folders().map(f => [f.why, f.found]), [['~/.gemini', false], ['T3 Code', true]]);
  const cli = writeTranscript(path.join(root, '.gemini'), 'antigravity-cli', CHILD, rows);
  assert.deepEqual(standard().allSessionFiles().sort(), [cli, own].sort());
  assert.deepEqual(open().allSessionFiles(), []);
});

test('an absent install stays silent and finds nothing', () => {
  const saved = process.env.ANTIGRAVITY_HOME;
  process.env.ANTIGRAVITY_HOME = path.join(os.tmpdir(), 'burnboard-no-such-folder');
  try {
    const source = create({ argVal: (_, fallback) => fallback });
    assert.equal(source.folders()[0].why, '$ANTIGRAVITY_HOME');
    assert.equal(source.optional, false);
    assert.equal(source.looksLikeHome(), false);
    assert.deepEqual([source.allSessionFiles(), source.availableDates(), source.recentFiles(1e9)], [[], [], []]);
  } finally {
    if (saved === undefined) delete process.env.ANTIGRAVITY_HOME; else process.env.ANTIGRAVITY_HOME = saved;
  }
  assert.equal(rateFor('gemini-4-argon'), null, 'models without a checked price stay unpriced');
});

test('Investigate links results to calls and marks errors', async t => {
  const { root, open } = setup(t);
  writeTranscript(root, 'antigravity-cli', PARENT, rows);
  const service = createInvestigation({ sources: [open()], cacheDir: path.join(root, 'cache') });
  await service.refresh(true);
  assert.deepEqual(service.status().errors, []);
  const { events } = await service.query({ limit: 50 });
  const tools = events.filter(e => e.kind === 'tool'), results = events.filter(e => e.kind === 'result');
  assert.deepEqual(tools.map(e => JSON.parse(e.text)), [{ command: 'git status' }, { path: '/work/a.js', StartLine: '5', EndLine: '9' }]);
  assert.ok(tools.every(e => results.some(r => r.id === e.linkedEventId)));
  assert.deepEqual(results.map(e => e.isError), [false, true]);
  assert.equal(events.find(e => e.kind === 'human').text, 'Find the bug');
  assert.equal(events.filter(e => e.kind === 'usage').reduce((n, e) => n + e.tokens, 0), 280);
  const raw = await service.getRaw(tools[0].session, tools[0].id);
  assert.equal(raw.original.step_index, 1);
});

for (const present of [true, false]) {
  test(`the server ${present ? 'serves' : 'does not mention'} Antigravity when it is ${present ? 'present' : 'absent'}`, { timeout: 15000 }, async t => {
    const { root } = setup(t);
    const repo = path.resolve(__dirname, '..');
    for (const f of ['server.js', 'lib']) fs.cpSync(path.join(repo, f), path.join(root, 'app', f), { recursive: true });
    fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'app', 'node_modules'), 'junction');
    const home = path.join(root, 'home');
    fs.mkdirSync(home);
    if (present) writeTranscript(path.join(home, '.gemini'), 'antigravity-cli', PARENT, rows.map(o => o.type === 'PLANNER_RESPONSE' ? { ...o, model: 'claude-opus-5-5-high' } : o));
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    delete env.ANTIGRAVITY_HOME; delete env.CODEX_HOME; delete env.CLAUDE_HOME; delete env.CLAUDE_CONFIG_DIR;
    const child = spawn(process.execPath, ['server.js', '--no-ai', '--no-spin-check', '--port', '0'], { cwd: path.join(root, 'app'), env });
    const exited = once(child, 'exit');
    t.after(async () => { child.kill(); await exited; });
    let log = '';
    const url = await new Promise((resolve, reject) => {
      child.stderr.on('data', chunk => { log += chunk; });
      child.stdout.on('data', chunk => { log += chunk; const m = log.match(/localhost:(\d+)/); if (m) resolve(`http://127.0.0.1:${m[1]}/api/`); });
      child.once('exit', () => reject(Error(log)));
    });
    const get = async route => {
      for (;;) {
        const data = await (await fetch(url + route)).json();
        if (!data.building) return data;
        await delay(20);
      }
    };
    const facets = await get('facets');
    assert.equal(/antigravity/i.test(log), present);
    assert.equal(facets.modelGroups.some(g => g.id === 'antigravity'), present);
    if (!present) return;
    const cost = await get('cost?by=request&range=all');
    assert.deepEqual(cost.providers.map(p => [p.label, p.tokens, p.unpriced]), [['antigravity', 280, 0]], "another vendor's model still counts as Antigravity");
    const trends = await get('trends?period=day&source=antigravity');
    assert.equal(trends.grand.tokens, 280);
    assert.deepEqual(trends.sources, ['antigravity'], 'the page shows its cache writes as unavailable');
    assert.equal((await get('trends?period=day&source=claude')).sessions, 0);
    const [group] = (await get('agents')).groups;
    assert.deepEqual([group.source, group.tokens, group.commands, group.reasonShare], ['antigravity', 280, 2, null]);
    assert.equal((await get('economy')).totals.toolCalls, 2);
    const [row] = await get('history').then(h => h.rows || h.sessions || h);
    assert.equal(row.source, 'antigravity');
    const session = await get('session/' + PARENT);
    assert.equal(session.summary.tokens.total_tokens, 280);
    assert.equal(session.events.length, 5);
  });
}
