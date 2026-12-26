'use strict';

// What a transcript leaves out: working directory, repository, branch, lineage,
// title, thinking tokens, and (in editor sessions) the model name. Antigravity
// keeps these beside the transcript, partly in SQLite. The database layout is
// undocumented, so every value here is optional and a row of token counts is
// used only when it agrees with the transcript.
//
// Antigravity's files are never opened for writing. SQLite itself would create
// or update -wal/-shm files next to a database, so a quiet database is opened
// as immutable and a busy one is read from a private copy.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { splitModel } = require('./antigravity-records');

const COPY_LIMIT = 256 * 1024 * 1024;
const COPY_EVERY_MS = 10000;

const stat = file => { try { return fs.statSync(file); } catch (_) { return null; } };
const stampOf = st => st ? `${st.ino}:${st.mtimeMs}:${st.size}` : '-';
const json = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };

// node:sqlite needs Node 22.5 or newer. Without it the fields above are missing.
let sqlite;
function Database() {
  if (sqlite === undefined) {
    try { sqlite = require('node:sqlite').DatabaseSync; } catch (_) { sqlite = null; }
  }
  return sqlite;
}

function read(file, query) {
  const Sqlite = Database();
  if (!Sqlite) return null;
  let db, dir;
  try {
    const wal = stat(file + '-wal');
    if (wal && wal.size) {
      if (stat(file).size + wal.size > COPY_LIMIT) return null;
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'burnboard-agy-'));
      const copy = path.join(dir, 'copy.db');
      fs.copyFileSync(file, copy);
      fs.copyFileSync(file + '-wal', copy + '-wal');
      db = new Sqlite(copy);
    } else db = new Sqlite(pathToFileURL(file).href + '?immutable=1', { readOnly: true });
    return query(db);
  } catch (_) {
    return null;        // mid-checkpoint, a newer layout, or no longer there
  } finally {
    try { db?.close(); } catch (_) {}
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Just enough protobuf to walk to a known field. Throws on malformed input.
function varint(bytes, at) {
  let value = 0, scale = 1;
  for (;;) {
    if (at >= bytes.length || scale > 2 ** 63) throw Error('Malformed record');
    const byte = bytes[at++];
    value += (byte & 127) * scale;
    if (byte < 128) return [value, at];
    scale *= 128;
  }
}
function message(bytes) {
  const out = new Map();
  let at = 0;
  while (at < bytes.length) {
    let tag, value, size;
    [tag, at] = varint(bytes, at);
    const wire = tag % 8;
    if (wire === 0) [value, at] = varint(bytes, at);
    else {
      if (wire === 2) [size, at] = varint(bytes, at);
      else if (wire === 1 || wire === 5) size = wire === 1 ? 8 : 4;
      else throw Error('Malformed record');
      if (at + size > bytes.length) throw Error('Malformed record');
      value = bytes.subarray(at, at += size);
    }
    const field = Math.floor(tag / 8);
    if (out.has(field)) out.get(field).push(value); else out.set(field, [value]);
  }
  return out;
}
const sub = (msg, field) => { const v = msg?.get(field)?.[0]; return v instanceof Uint8Array ? message(v) : null; };
const num = (msg, field) => { const v = msg?.get(field)?.[0]; return typeof v === 'number' ? v : 0; };
const str = (msg, field) => { const v = msg?.get(field)?.[0]; return v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : null; };
function packed(bytes) {
  const out = [];
  let at = 0, value;
  while (bytes instanceof Uint8Array && at < bytes.length) { [value, at] = varint(bytes, at); out.push(value); }
  return out;
}

function folder(uri) {
  if (!uri) return null;
  try { return uri.startsWith('file:') ? fileURLToPath(uri) : uri; } catch (_) { return null; }
}

// gen_metadata: one row per model call, covering that call's step and its results.
function modelCall(data) {
  const row = message(data), chat = sub(row, 1), usage = sub(chat, 4);
  if (!usage) return null;
  // The label is a display name in the CLI and the model id itself in editors.
  const label = str(chat, 21) || '';
  const id = splitModel(str(chat, 19) || (/^[a-z0-9.-]+$/.test(label) ? label : ''));
  if (!id.model) return null;
  const level = (label.match(/\((\w+)\)$/) || label.match(/-(\w+)$/) || [])[1];
  return { steps: packed(row.get(2)?.[0]), model: id.model, effort: id.effort || splitModel('x-' + (level || '')).effort,
    input: num(usage, 2), output: num(usage, 3), cached: num(usage, 5), reasoning: num(usage, 9) };
}
function workspace(data) {
  const place = sub(message(data), 1), remote = sub(place, 3);
  return { cwd: folder(str(place, 1)), repo: str(remote, 1) || null, branch: str(place, 4) || null };
}

module.exports = function createAntigravityMeta() {
  const conversations = new Map();   // database -> last reading
  const listings = new Map();        // app folder -> { stamp, rows }
  const files = new Map();           // small sidecar -> { stamp, value }

  function remembered(file, load) {
    const stamp = stampOf(stat(file));
    let hit = files.get(file);
    if (!hit || hit.stamp !== stamp) files.set(file, hit = { stamp, value: stamp === '-' ? null : load(file) });
    return hit.value;
  }
  const dbStamp = file => `${stampOf(stat(file))}|${stampOf(stat(file + '-wal'))}`;

  function conversation(file) {
    const stamp = dbStamp(file);
    let hit = conversations.get(file);
    if (hit && hit.stamp === stamp) return hit;
    if (stamp.startsWith('-')) return null;
    // A session in progress changes constantly. Reading a copy can wait a moment.
    if (hit && !stamp.endsWith('|-') && Date.now() - hit.at < COPY_EVERY_MS) return hit;
    const ino = stat(file)?.ino;
    const prior = hit && hit.ino === ino ? hit : null;
    const next = read(file, db => {
      const calls = new Map(prior?.calls);
      // The last row can still be filled in; earlier rows are settled.
      let settled = prior ? prior.settled : -1;
      let open = false;
      for (const { idx, data } of db.prepare('SELECT idx, data FROM gen_metadata WHERE idx > ? ORDER BY idx').iterate(settled)) {
        let call = null;
        try { call = modelCall(data); } catch (_) {}
        if (call) for (const step of call.steps) calls.set(step, call);
        else open = true;
        if (!open) settled = idx - 1;
      }
      let place = prior?.place || null;
      if (!place?.cwd) {
        const row = db.prepare('SELECT data FROM trajectory_metadata_blob LIMIT 1').get();
        try { if (row?.data) place = workspace(row.data); } catch (_) {}
      }
      return { calls, settled, place };
    });
    hit = { ...(next || { calls: prior?.calls || new Map(), settled: prior?.settled ?? -1, place: prior?.place || null }),
      stamp, ino, at: Date.now() };
    conversations.set(file, hit);
    return hit;
  }

  function listing(app) {
    const file = path.join(app, 'conversation_summaries.db');
    const stamp = dbStamp(file);
    let hit = listings.get(app);
    if (hit && (hit.stamp === stamp || Date.now() - hit.at < COPY_EVERY_MS)) return hit.rows;
    const rows = stamp.startsWith('-') ? null : read(file, db => new Map(db.prepare(`SELECT conversation_id id, title,
      workspace_uris places, parent_conversation_id parent, nesting_depth depth, agent_name agent
      FROM conversation_summaries`).all().map(row => [row.id, row])));
    listings.set(app, hit = { stamp, at: Date.now(), rows: rows || hit?.rows || new Map() });
    return hit.rows;
  }

  // conversations/subagents/<parent>/<child>.json
  function spawned(app, id) {
    const dir = path.join(app, 'conversations', 'subagents');
    let parents; try { parents = fs.readdirSync(dir); } catch (_) { return null; }
    for (const parent of parents) {
      const row = remembered(path.join(dir, parent, id + '.json'), json);
      if (row) return { parent, type: row.subagentDescriptor?.typeName || null, role: row.subagentDescriptor?.role || null,
        cwd: folder(row.workspaceUris?.[0]) };
    }
    return null;
  }

  function title(app, id) {
    const custom = remembered(path.join(app, 'annotations', id + '.pbtxt'), file => {
      const m = fs.readFileSync(file, 'utf8').match(/^\s*title:\s*("(?:[^"\\]|\\.)*")/m);
      try { return m && JSON.parse(m[1]); } catch (_) { return null; }
    });
    return custom || listing(app).get(id)?.title || null;
  }

  const keyOf = (db, row, child) => [!!Database(), db, row?.places, row?.parent, child?.parent].join('|');

  function describe(app, id) {
    const db = conversation(path.join(app, 'conversations', id + '.db'));
    const row = listing(app).get(id);
    const child = spawned(app, id);
    const place = db?.place;
    let listed = null; try { listed = folder(JSON.parse(row?.places || '[]')[0]); } catch (_) {}
    const recent = remembered(path.join(app, 'cache', 'last_conversations.json'), json) || {};
    const cwd = place?.cwd || remembered(path.join(app, 'conversations', id + '.meta'), json)?.cwd || listed || child?.cwd
      || Object.keys(recent).find(dir => recent[dir] === id) || null;
    const parentId = child?.parent || row?.parent || null;
    return { cwd, repo: place?.repo || null, branch: place?.branch || null, parentId,
      depth: parentId ? row?.depth || 1 : 0, agentKind: parentId ? child?.type || row?.agent || 'subagent' : null,
      agentNickname: child?.role || null, calls: db?.calls || new Map(),
      stamp: keyOf(db ? db.stamp : '-|-', row, child) };
  }

  // Differs from describe().stamp when a session should be read again although
  // its transcript did not change.
  function stamp(app, id) {
    return keyOf(dbStamp(path.join(app, 'conversations', id + '.db')), listing(app).get(id), spawned(app, id));
  }
  return { describe, stamp, title };
};
