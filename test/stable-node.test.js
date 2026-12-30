'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stableNodePath } = require('../lib/stable-node');
const { parseArgs } = require('../scripts/spin-install');

test('installers retain a local symlink only for the selected Node', { skip: process.platform === 'win32' }, t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'burnboard-node-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const local = path.join(home, '.local', 'bin', 'node');
  fs.mkdirSync(path.dirname(local), { recursive: true });
  assert.equal(stableNodePath(process.execPath, home), process.execPath);
  const other = path.join(home, 'other');
  fs.symlinkSync(other, local);
  assert.equal(stableNodePath(process.execPath, home), process.execPath);
  fs.writeFileSync(other, '');
  assert.equal(stableNodePath(process.execPath, home), process.execPath);
  fs.unlinkSync(local);
  fs.symlinkSync(process.execPath, local);
  assert.equal(stableNodePath(process.execPath, home), local);
  t.mock.method(os, 'homedir', () => home);
  assert.equal(parseArgs([]).node, local);
  assert.equal(parseArgs(['--node', other]).node, other);
});
