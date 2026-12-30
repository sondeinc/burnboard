'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// execPath resolves symlinks. Keep the upgrade-safe name only when it
// points to the runtime the user chose to run the installer with.
function stableNodePath(node = process.execPath, home = os.homedir()) {
  const local = path.join(home, '.local', 'bin', 'node');
  try {
    if (fs.realpathSync(local) === fs.realpathSync(node)) return local;
  } catch {
    // Missing, broken or inaccessible link.
  }
  return node;
}

module.exports = { stableNodePath };
