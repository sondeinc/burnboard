'use strict';

const { randomBytes, X509Certificate } = require('node:crypto');
const { hash } = require('../pilot/records');

function requireAccess(ok, message = 'Access denied.', status = 403) {
  if (!ok) throw Object.assign(new Error(message), { status });
}

const roles = ['admin', 'manager', 'member'];
const invitationTtlMs = 2 * 60 * 60 * 1000;
function registry(db, endpoint) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices(
      name TEXT PRIMARY KEY, role TEXT NOT NULL, fingerprint TEXT UNIQUE NOT NULL,
      cert TEXT NOT NULL, expires INTEGER NOT NULL, revoked INTEGER);
    CREATE TABLE IF NOT EXISTS used_certificates(fingerprint TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS invitations(
      name TEXT PRIMARY KEY, role TEXT NOT NULL, digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS device_events(at INTEGER, actor TEXT, action TEXT, name TEXT);
  `);
  const device = name => db.prepare('SELECT * FROM devices WHERE name=?').get(name);
  const devices = () => db.prepare('SELECT * FROM devices ORDER BY name').all();
  const pending = () => db.prepare('SELECT name,role,expires FROM invitations WHERE expires>? ORDER BY name').all(Date.now());
  const history = () => db.prepare('SELECT * FROM device_events ORDER BY rowid DESC LIMIT 20').all();
  function commit(actor, action, fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const name = fn();
      db.prepare('INSERT INTO device_events VALUES(?,?,?,?)').run(Date.now(),actor,action,name);
      db.exec('COMMIT');
      return name;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  function invite(actor, name, role, direct = false) {
    requireAccess(typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(name) &&
      name !== 'team' && roles.includes(role), 'Invalid workstation name or role.', 400);
    const code = randomBytes(32).toString('hex');
    const expires = Date.now() + invitationTtlMs;
    commit(actor, 'invite', () => {
      const old = device(name);
      requireAccess(!old || old.revoked, 'Revoke the current certificate before replacement.', 409);
      db.prepare('INSERT OR REPLACE INTO invitations VALUES(?,?,?,?)').run(name,role,hash(code),expires);
      return name;
    });
    // Bundle the public TLS trust anchor with the one-time code for out-of-band delivery.
    const target = typeof endpoint === 'function' ? endpoint(direct) : endpoint;
    return (target.tunnel ? 'bb2.' : 'bb1.') + Buffer.from(JSON.stringify({ ...target, code })).toString('base64url');
  }
  function enroll(code, cert) {
    requireAccess(typeof code === 'string' && /^[a-f0-9]{64}$/.test(code) && cert instanceof X509Certificate);
    const expires = Date.parse(cert.validTo);
    requireAccess(cert.checkIssued(cert) && cert.verify(cert.publicKey) && !cert.ca &&
      Date.parse(cert.validFrom) <= Date.now() && expires > Date.now() && expires <= Date.now()+366*86400000);
    return commit('enrollment', 'enroll', () => {
      const ticket = db.prepare('SELECT * FROM invitations WHERE digest=? AND expires>?').get(hash(code),Date.now());
      requireAccess(ticket, 'Invitation invalid or expired.');
      const { name, role } = ticket;
      const old = device(name);
      requireAccess(!old || old.revoked);
      requireAccess(db.prepare('INSERT OR IGNORE INTO used_certificates VALUES(?)').run(cert.fingerprint256).changes,
        'Use a new workstation certificate.');
      db.prepare(`INSERT INTO devices VALUES(?,?,?,?,?,NULL)
        ON CONFLICT(name) DO UPDATE SET role=excluded.role, fingerprint=excluded.fingerprint,
        cert=excluded.cert, expires=excluded.expires, revoked=NULL`)
        .run(name,role,cert.fingerprint256,cert.toString(),expires);
      db.prepare('DELETE FROM invitations WHERE name=?').run(name);
      return name;
    });
  }
  function change(actor, { action, name, role }) {
    requireAccess(typeof name === 'string' && (actor !== name || actor === '@operator'), 'Use another administrator for your own device.', 400);
    commit(actor, action, () => {
      if (action === 'cancel') {
        requireAccess(db.prepare('DELETE FROM invitations WHERE name=?').run(name).changes);
      } else {
        const old = device(name);
        requireAccess(old && !old.revoked);
        if (action === 'revoke') {
          db.prepare('UPDATE devices SET revoked=? WHERE name=?').run(Date.now(),name);
        } else {
          requireAccess(action === 'role' && roles.includes(role));
          db.prepare('UPDATE devices SET role=? WHERE name=?').run(role,name);
        }
      }
      return name;
    });
  }
  function authenticate(socket) {
    requireAccess(socket.authorized);
    const fingerprint = socket.getPeerX509Certificate()?.fingerprint256;
    requireAccess(fingerprint);
    const actor = db.prepare('SELECT name,role FROM devices WHERE fingerprint=? AND revoked IS NULL AND expires>?')
      .get(fingerprint, Date.now());
    requireAccess(actor);
    return actor;
  }
  return { devices, pending, history, invite, enroll, authenticate, change };
}

module.exports = { registry, requireAccess };
