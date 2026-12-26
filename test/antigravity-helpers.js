'use strict';
// Synthetic Antigravity data. Field numbers mirror the parts of the SQLite
// records that lib/antigravity-meta.js reads; all text here is made up.
const fs = require('node:fs');
const path = require('node:path');

const sqlite = (() => { try { return require('node:sqlite').DatabaseSync; } catch (_) { return null; } })();

function varint(n) {
  const out = [];
  do { out.push((n % 128) + (n >= 128 ? 128 : 0)); n = Math.floor(n / 128); } while (n);
  return Buffer.from(out);
}
const encode = fields => Buffer.concat(fields.flatMap(([field, value]) => {
  if (value == null) return [];
  if (typeof value === 'number') return [varint(field * 8), varint(value)];
  const bytes = Buffer.from(value);
  return [varint(field * 8 + 2), varint(bytes.length), bytes];
}));
const callRow = c => encode([
  [1, encode([
    [4, encode([[2, c.input], [3, c.output], [5, c.cached], [9, c.thinking]])],
    [19, c.model], [21, c.label],
  ])],
  [2, Buffer.concat(c.steps.map(varint))],
]);
const placeRow = p => encode([[1, encode([[1, p.uri], [3, p.repo && encode([[1, p.repo]])], [4, p.branch]])]]);

function writeDatabase(file, { calls = [], place, keepOpen = false }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new sqlite(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
    CREATE TABLE IF NOT EXISTS gen_metadata(idx integer PRIMARY KEY, data blob);
    CREATE TABLE IF NOT EXISTS trajectory_metadata_blob(id text PRIMARY KEY, data blob);`);
  calls.forEach((c, i) => db.prepare('INSERT OR REPLACE INTO gen_metadata VALUES(?,?)').run(i, callRow(c)));
  if (place) db.prepare('INSERT OR REPLACE INTO trajectory_metadata_blob VALUES(?,?)').run('main', placeRow(place));
  if (keepOpen) return db;
  db.close();
}
function writeTranscript(root, app, id, rows, name = 'transcript_full.jsonl') {
  const file = path.join(root, app, 'brain', id, '.system_generated', 'logs', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  return file;
}
const AT = '2026-12-20T10:00:0';
const user = (step, text) => ({ step_index: step, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: AT + step + 'Z',
  content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>` });
const call = (step, usage, tools = [], extra = {}) => ({ step_index: step, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: AT + step + 'Z',
  ...(usage && { input_tokens: usage[0], cache_read_tokens: usage[1], output_tokens: usage[2] }),
  ...(tools.length && { tool_calls: tools.map(([name, args]) => ({ name, args })) }), ...extra });
const result = (step, content, type = 'GENERIC', status = 'DONE') => ({ step_index: step, source: 'MODEL', type, status, created_at: AT + step + 'Z', content });

// Make a sharing server behave like a release that predates the sources header.
function predateSources(server) {
  server.prependListener('request', (req, res) => {
    delete req.headers['burnboard-sources'];
    const writeHead = res.writeHead;
    res.writeHead = (status, headers) => {
      if (headers) delete headers['burnboard-sources'];
      return writeHead.call(res, status, headers);
    };
  });
}

module.exports = { predateSources, sqlite, writeDatabase, writeTranscript, user, call, result };
