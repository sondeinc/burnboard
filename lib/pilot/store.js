'use strict';

const { DatabaseSync } = require('node:sqlite');
const { legacyRecord, project, validate, combine, report, comparisonLines, hash, check, fields, digest } = require('./records');

const { openTeams, overview } = require('./teams');

function manifest(list) {
  check(Array.isArray(list) && list.length <= 100000 && list.every(digest));
  const values = new Set(list);
  check(values.size === list.length);
  return values;
}

function openStore(filename, local, peer) {
  const db = new DatabaseSync(filename);
  const snapshots = openSnapshots(db, [local, peer]);
  const admin = openTeams(db, [local, peer]);
  const current = () => snapshots.current();
  const status = () => ({ local, duplicates: current().duplicates, stations: snapshots.health() });
  function dashboard() {
    const config = admin.config();
    const health = status();
    return { ...health, ...config, ...overview(current().records, config.teams, Date.now(), health.stations) };
  }
  return {
    collect: (rollups, repoKey) => snapshots.collect(local, rollups, repoKey),
    known: () => snapshots.known(peer),
    batch: (existing, legacy) => snapshots.batch(local, existing, legacy),
    accept: data => snapshots.accept(peer, data),
    status, admin, dashboard, query(q) {
      const stations = new Set([local, peer]);
      check(!q.get('station') || stations.has(q.get('station')));
      const team = q.has('team') ? admin.scope(q.get('team')) : null;
      const lines = q.has('compare') ? comparisonLines(q.getAll('compare'), stations, admin.config().teams) : [];
      return { ...report(current(), q, Date.now(), team, lines), pilot: status() };
    }, close: () => db.close()
  };
}

// Callers bind the station to a verified identity, never to a field in the upload.
function openSnapshots(db, names) {
  db.exec(`CREATE TABLE IF NOT EXISTS sessions(
    station TEXT, id TEXT, revision TEXT, body TEXT, PRIMARY KEY(station,id));
    CREATE TABLE IF NOT EXISTS scans(station TEXT PRIMARY KEY, scanned INTEGER, received INTEGER);`);
  const save = db.prepare('INSERT OR REPLACE INTO sessions VALUES(?,?,?,?)');
  const remove = db.prepare('DELETE FROM sessions WHERE station=? AND id=?');
  const stamp = db.prepare('INSERT OR REPLACE INTO scans VALUES(?,?,?)');
  const stations = new Map();
  function addStation(name) {
    if (stations.has(name)) return;
    const records = new Map();
    for (const row of db.prepare('SELECT * FROM sessions WHERE station=?').iterate(name)) {
      check(hash(row.body) === row.revision);
      records.set(row.id, { revision: row.revision, record: validate(JSON.parse(row.body)) });
    }
    const info = db.prepare('SELECT scanned,received FROM scans WHERE station=?').get(name);
    stations.set(name, { records, ...info });
  }
  names.forEach(addStation);
  let view;
  const cached = new WeakMap();
  function replace(name, records, scanned) {
    const prev = stations.get(name);
    const received = Date.now();
    let changed = false;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [id, item] of records) {
        if (prev.records.get(id)?.revision === item.revision) continue;
        save.run(name, id, item.revision, JSON.stringify(item.record));
        changed = true;
      }
      for (const id of prev.records.keys()) {
        if (!records.has(id)) { remove.run(name,id); changed = true; }
      }
      stamp.run(name, scanned, received);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    stations.set(name, { records, scanned, received });
    if (changed) view = null;
  }

  function collect(local, rollups, repoKey) {
    const records = new Map();
    for (const r of rollups) {
      if (!r.startedAt || !r.requestUsage?.length) continue;
      const repo = repoKey(r);
      let item = cached.get(r);
      if (!item || item.repo !== repo) {
        const record = validate(project(r, repo));
        item = { record, revision: hash(JSON.stringify(record)), repo };
        cached.set(r, item);
      }
      records.set(item.record.id, item);
    }
    replace(local, records, Math.max(Date.now(), (stations.get(local).scanned || 0) + 1));
  }
  const known = peer => [...stations.get(peer).records.values()].map(item => item.revision);
  // Pass legacy for a peer that predates Antigravity. See records.js.
  function batch(local, existing, legacy = false) {
    const have = manifest(existing);
    const { records, scanned } = stations.get(local);
    check(!!scanned);
    const revisions = [], changed = [];
    for (let item of records.values()) {
      if (legacy) {
        const record = legacyRecord(item.record);
        if (!record) continue;
        if (record !== item.record) item = { record, revision: hash(JSON.stringify(record)) };
      }
      revisions.push(item.revision);
      if (!have.has(item.revision)) changed.push(item.record);
    }
    return { v: 1, scanned, revisions, changed };
  }
  function accept(peer, data) {
    fields(data, ['v','scanned','revisions','changed']);
    const old = stations.get(peer);
    check(data.v === 1 && Number.isSafeInteger(data.scanned) && data.scanned >= (old.scanned || 1) &&
      data.scanned <= Date.now() + 300000 && Array.isArray(data.changed));
    const wanted = manifest(data.revisions);
    const records = new Map();
    for (const record of data.changed) {
      validate(record);
      const revision = hash(JSON.stringify(record));
      check(wanted.has(revision) && !records.has(record.id));
      records.set(record.id, { record, revision });
    }
    for (const [id, item] of old.records) {
      if (wanted.has(item.revision)) records.set(id, item);
    }
    check(records.size === wanted.size);
    if (old.scanned === data.scanned) {
      check(old.records.size === records.size && [...old.records.values()].every(item => wanted.has(item.revision)));
    }
    replace(peer, records, data.scanned);
  }
  function current(include) {
    if (!include && view) return view;
    const snapshots = new Map();
    for (const [name, s] of stations) {
      const rows = [];
      for (const { record } of s.records.values()) {
        if (!include || include(name, record.repo)) rows.push(record);
      }
      snapshots.set(name, rows);
    }
    const result = combine(snapshots);
    if (!include) view = result;
    return result;
  }
  function health() {
    return [...stations].map(([name,s]) => ({
      name, scanned: s.scanned || null, received: s.received || null,
      stale: !s.scanned || Date.now() - Math.min(s.scanned, s.received) > 180000,
    }));
  }
  return { addStation, collect, known, batch, accept, current, health };
}
module.exports = { openStore, openSnapshots };
