'use strict';

// tools whose first arg is a sub-verb worth keeping in the "base command"
const MULTI_VERB = new Set([
  'git', 'cargo', 'npm', 'npx', 'pnpm', 'yarn', 'go', 'docker', 'kubectl', 'gh',
  'poetry', 'pip', 'uv', 'bundle', 'rake', 'make', 'terraform', 'aws', 'systemctl',
  'apt', 'apt-get', 'brew', 'rustup', 'deno', 'bun',
]);

// "export FOO=1; pnpm build" is a pnpm run, not an export — step over the
// setup clauses (exports, bare assignments, cd, source) that precede the
// command someone actually cares about.
const SETUP_CLAUSE = /^(?:export\s+(?:\w+=(?:"[^"]*"|'[^']*'|\S+)\s*)+|\w+=(?:"[^"]*"|'[^']*'|\S+)|cd\s+\S+|source\s+\S+|\.\s+\S+)\s*(?:;|&&)\s*/;
function stripSetup(s) {
  let out = String(s || '').trim();
  for (let i = 0; i < 8 && SETUP_CLAUSE.test(out); i++) out = out.replace(SETUP_CLAUSE, '').trim();
  return out || String(s || '').trim();
}

// The verb of a plain shell string, or `fallback` when there is none.
function shellVerb(cmd, fallback) {
  let s = (cmd || '').trim();
  if (!s) return fallback;
  s = s.replace(/^\(\s*/, '');
  s = s.replace(/^cd\s+\S+\s*&&\s*/, '');
  s = s.replace(/^(?:\w+=(?:"[^"]*"|'[^']*'|\S+)\s+)+/, '');
  s = stripSetup(s);
  s = s.split(/\s*(?:\||&&|\|\||;|>|<)\s*/)[0].trim();
  const toks = s.split(/\s+/).filter(Boolean);
  if (!toks.length) return fallback;
  const w1 = toks[0].replace(/^['"]/, '').split('/').pop();
  if (MULTI_VERB.has(w1) && toks[1] && !toks[1].startsWith('-')) {
    return `${w1} ${toks[1].replace(/[^\w:-].*$/, '')}`;
  }
  return w1;
}

module.exports = { shellVerb };
