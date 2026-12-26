'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const codex = require('../lib/sources/codex');
const claude = require('../lib/sources/claude');
const { within } = require('../lib/sources/folders');

const VARS = ['HOME', 'USERPROFILE', 'CODEX_HOME', 'CLAUDE_HOME', 'CLAUDE_CONFIG_DIR', 'ANTIGRAVITY_HOME', 'XDG_CONFIG_HOME'];
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'burnboard-folders-'));
  const saved = Object.fromEntries(VARS.map(v => [v, process.env[v]]));
  for (const v of VARS) delete process.env[v];
  process.env.HOME = process.env.USERPROFILE = dir;
  t.after(() => {
    for (const v of VARS) if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v];
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
const flags = (name, ...values) => ({ argVal: (n, d) => n === name && values[0] || d, argAll: n => n === name ? values : [] });
const ID = n => `00000000-0000-4000-8000-00000000000${n}`;
function write(file, rows, seconds) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  if (seconds) fs.utimesSync(file, seconds, seconds);
  return file;
}
const claudeSession = (root, id, seconds, extra = {}) => write(path.join(root, 'projects', 'app', id + '.jsonl'), [{ type: 'assistant', timestamp: new Date().toISOString(), cwd: '/work/app',
  message: { id: 'm-' + id, role: 'assistant', model: 'claude-opus-5-6', content: [], usage: { input_tokens: 5, output_tokens: 7 } }, ...extra }], seconds);
const codexSession = (root, id, rows, seconds) => write(path.join(root, 'sessions', '2026', '12', '20', `rollout-2026-12-20T10-00-00-${id}.jsonl`), rows || [], seconds);

test('a repeated Claude folder reads each one, once per session and place', t => {
  const dir = setup(t), a = path.join(dir, 'a'), b = path.join(dir, 'b'), link = path.join(dir, 'link');
  const one = claudeSession(a, ID(1)), two = claudeSession(b, ID(2));
  claudeSession(a, ID(3), 1000);
  const newer = claudeSession(b, ID(3), 2000);
  fs.symlinkSync(a, link, 'junction');
  const source = claude(flags('--claude-root', a, b, link));
  assert.deepEqual(source.folders().map(f => f.path), [a, b]);
  assert.deepEqual(source.allSessionFiles().sort(), [one, two, newer].sort());
  assert.equal(source.findFile(ID(3)), newer);
});

test('Claude limits come from the first folder only', t => {
  const dir = setup(t), a = path.join(dir, 'a'), b = path.join(dir, 'b');
  const limit = { quotaLimits: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600 } };
  const other = claudeSession(b, ID(2), null, limit), own = claudeSession(a, ID(1), null, limit);
  const source = claude(flags('--claude-root', a, b));
  const read = file => source.applyLine(source.emptySummary(file), fs.readFileSync(file, 'utf8').trim());
  read(other);
  assert.equal(source.quota(), null);
  read(own);
  assert.equal(source.quota().windows[0].used_percent, 100);
});

test('Claude Code\'s own variable is honoured, with the account file inside it', t => {
  const dir = setup(t), moved = path.join(dir, 'moved');
  const file = claudeSession(moved, ID(1));
  const cached = { cachedUsageUtilization: { fetchedAtMs: 1, utilization: { five_hour: { utilization: 42 } } } };
  fs.writeFileSync(path.join(moved, '.claude.json'), JSON.stringify(cached));
  process.env.CLAUDE_CONFIG_DIR = moved;
  const source = claude(flags());
  assert.deepEqual(source.allSessionFiles(), [file]);
  assert.equal(source.folders()[0].why, '$CLAUDE_CONFIG_DIR');
  assert.equal(source.quota().windows[0].used_percent, 42);
  process.env.CLAUDE_HOME = path.join(dir, 'mine');
  assert.equal(claude(flags()).folders()[0].why, '$CLAUDE_HOME');
});

test('the usual Claude folder keeps its account file beside it', t => {
  const dir = setup(t);
  claudeSession(path.join(dir, '.claude'), ID(1));
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ cachedUsageUtilization: { utilization: { seven_day: { utilization: 9 } } } }));
  assert.equal(claude(flags()).quota().windows[0].used_percent, 9);
});

test('several Codex folders share dates, titles and archives; limits stay with the first', t => {
  const dir = setup(t), a = path.join(dir, 'a'), b = path.join(dir, 'b');
  const limits = [{ timestamp: '2026-12-20T10:00:00Z', type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: 5 } } } }];
  const one = codexSession(a, ID(1), limits), two = codexSession(b, ID(2), limits);
  const archived = write(path.join(b, 'archived_sessions', `rollout-2026-12-01T10-00-00-${ID(3)}.jsonl`), []);
  write(path.join(b, 'session_index.jsonl'), [{ id: ID(2), thread_name: 'Second' }]);
  const source = codex(flags('--root', a, b));
  assert.deepEqual(source.availableDates(), ['2026-12-20']);
  assert.deepEqual(source.allSessionFiles().sort(), [one, two, archived].sort());
  assert.equal(source.titleFor(ID(2)), 'Second');
  assert.equal(source.titleFor(ID(1)), null);
  const limitsOf = file => { const s = source.emptySummary(file); source.applyLine(s, JSON.stringify(limits[0])); return s.rateLimits; };
  assert.ok(limitsOf(one));
  assert.equal(limitsOf(two), undefined);
});

test('a missing folder is reported and does not hide the others', t => {
  const dir = setup(t), a = path.join(dir, 'a');
  codexSession(a, ID(1));
  const source = codex(flags('--root', path.join(dir, 'gone'), a));
  assert.deepEqual(source.folders().map(f => f.found), [false, true]);
  assert.equal(source.looksLikeHome(), true);
  assert.equal(source.allSessionFiles().length, 1);
});

test('a folder holds its own files, not those of a similar name', () => {
  assert.equal(within('/x/.claude/projects/a', '/x/.claude/'), true);
  assert.equal(within('/x/.claude-work/projects/a', '/x/.claude'), false);
});

test('the server reads repeated folders and reports the sessions in each', { timeout: 20000 }, async t => {
  const dir = setup(t), a = path.join(dir, 'a'), b = path.join(dir, 'b'), app = path.join(dir, 'app'), repo = path.join(__dirname, '..');
  for (const f of ['server.js', 'lib']) fs.cpSync(path.join(repo, f), path.join(app, f), { recursive: true });
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(app, 'node_modules'), 'junction');
  claudeSession(a, ID(1)); claudeSession(b, ID(2)); claudeSession(b, ID(3));
  const child = spawn(process.execPath, ['server.js', '--no-ai', '--no-spin-check', '--port', '0', '--claude-root', a, '--claude-root', b], { cwd: app });
  const closed = new Promise(resolve => child.once('close', resolve));
  t.after(async () => { child.kill(); await closed; });
  const port = await new Promise((resolve, reject) => {
    let log = ''; child.once('close', () => reject(Error('server stopped: ' + log)));
    for (const s of [child.stdout, child.stderr]) s.on('data', d => { log += d; const m = log.match(/localhost:(\d+)/); if (m) resolve(m[1]); });
  });
  const body = await new Promise((resolve, reject) => http.get(`http://127.0.0.1:${port}/api/folders`, res => {
    let s = ''; res.on('data', d => { s += d; }); res.on('end', () => resolve(JSON.parse(s))); }).on('error', reject));
  assert.deepEqual(body.agents.find(x => x.id === 'claude').folders,
    [{ path: a, why: 'given', found: true, sessions: 1 }, { path: b, why: 'given', found: true, sessions: 2 }]);
  assert.equal(body.agents.some(x => x.id === 'antigravity'), false);
});
