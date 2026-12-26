'use strict';

// Where a source keeps its data. A tool can be told to store its sessions
// elsewhere, by its own settings or by an app that launches it, so every source
// reads a list of folders. A folder flag may be given more than once.
const fs = require('fs');
const os = require('os');
const path = require('path');

function expandHome(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

// Two names for one folder must not count its sessions twice.
function distinct(folders) {
  const seen = new Set();
  return folders.filter(({ path: dir }) => {
    let real; try { real = fs.realpathSync(dir); } catch (_) { real = path.resolve(dir); }
    return !seen.has(real) && seen.add(real);
  });
}

// Every value of a repeatable flag: [{ path, why }].
function given(name, { argVal, argAll }) {
  const values = argAll ? argAll(name) : [argVal(name, null)].filter(Boolean);
  return distinct(values.map(value => ({ path: expandHome(value), why: 'given' })));
}

// A copied folder holds the same sessions as the original. Keep the copy that
// was written last, in the place of the first.
function uniqueSessions(files, fileId, folders) {
  if (folders.length < 2) return files;
  const kept = new Map(), time = file => { try { return fs.statSync(file).mtimeMs; } catch (_) { return -1; } };
  for (const file of files) {
    const id = fileId(file), prior = kept.get(id);
    if (!prior || time(file) > time(prior)) kept.set(id, file);
  }
  return [...kept.values()];
}

const within = (file, dir) => !path.relative(dir, file).startsWith('..') && !path.isAbsolute(path.relative(dir, file));

module.exports = { expandHome, distinct, given, uniqueSessions, within };
