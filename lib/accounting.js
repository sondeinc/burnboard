'use strict';

const { createHash } = require('node:crypto');
const { rateFor, costOf } = require('./pricing');
const { countText } = require('./text-tokens');
const { addModelTokens, addModelCommand, recordModel } = require('./model-usage');
const { tallyCommand } = require('./cmdtally');

// Only numeric aggregates go to disk. The live parser needs to join fragments
// across refreshes, including fragments arriving after an intervening response.
const states = new WeakMap();
function state(record) {
  if (!states.has(record)) states.set(record, {
    requests: [], messages: new Map(), tools: new Set(), pending: [], instructions: new Map(),
    reads: new Map(), dirty: true, counter: null,
  });
  return states.get(record);
}
const fresh = () => ({ i: 0, cc: 0, ccLong: 0, cr: 0, o: 0 });
const dollars = () => ({ i: 0, cc: 0, cr: 0, o: 0, total: 0 });
function add(dst, src) {
  for (const k of Object.keys(dst)) dst[k] += src[k] || 0;
}
function metrics() {
  return { cls: fresh(), cost: dollars(), tokens: 0, reasoning: 0, savings: 0, requests: 0, long: 0, unpriced: 0,
    peak: 0, covered: 0, agents: 0, claude: 0, agentsUSD: 0, claudeUSD: 0 };
}

function codexPrompt(record, text, local) {
  let t = (text || '').trim();
  if (t.startsWith('# AGENTS.md instructions') && t.includes('<INSTRUCTIONS>')) {
    const end = t.indexOf('</INSTRUCTIONS>');
    const block = end < 0 ? t : t.slice(0, end + 15);
    state(record).instructions.set('AGENTS.md', countText(block, { local, encoding: 'o200k_base' }).tokens);
    t = t.slice(block.length).trim();
  }
  // Opening metadata can share a message with a real request.
  for (const tag of ['environment_context', 'permissions instructions', 'collaboration_mode']) {
    if (t.startsWith('<' + tag + '>')) {
      const end = t.indexOf('</' + tag + '>');
      t = end < 0 ? '' : t.slice(end + tag.length + 3).trim();
    }
  }
  if (t.startsWith('Context handoff (full_thread_summary):') || t.startsWith('[Historical ')) return null;
  return t || null;
}

function instructionName(file) {
  const name = String(file).split('/').pop();
  return name === 'AGENTS.md' || name === 'CLAUDE.md' ? name : null;
}
function claudeContext(record, o) {
  const s = state(record);
  if (o.type === 'cost-state' && Number.isFinite(o.totalCostUSD) && o.totalCostUSD >= 0) {
    // Snapshots are cumulative. Auxiliary model calls may be absent from
    // assistant records, so keep this independent of the comparable list total.
    const models = Object.create(null);
    for (const [model, v] of Object.entries(o.modelUsage || {})) {
      if (!Number.isFinite(v?.costUSD) || v.costUSD < 0) continue;
      const id = model.replace(/\[1m\]$/i, '');
      models[id] = (models[id] || 0) + v.costUSD;
    }
    record.reported = { total: o.totalCostUSD, partial: !!o.hasUnknownModelCost, models };
  }
  if (o.type === 'system' && o.subtype === 'compact_boundary') s.instructions.clear();
  if (o.type !== 'api-request-blob' && o.type !== 'user') return;
  const content = o.message?.content;
  for (const part of Array.isArray(content) ? content : []) {
    if (part?.type === 'tool_result' && s.reads.has(part.tool_use_id)) {
      const file = s.reads.get(part.tool_use_id);
      const text = Array.isArray(part.content) ? part.content.map(c => c?.text || '').join('') : part.content;
      if (!part.is_error && typeof text === 'string') s.instructions.set(file, Math.ceil(text.length / 4));
      s.reads.delete(part.tool_use_id);
    }
    if (typeof part?.text !== 'string' || !part.text.startsWith('<system-reminder>')) continue;
    const reminder = part.text.split('</system-reminder>')[0];
    for (const section of reminder.split('\nContents of ').slice(1)) {
      const newline = section.indexOf('\n');
      const file = section.slice(0, newline).split(' (')[0].trim();
      if (newline > 0 && instructionName(file)) s.instructions.set(file, Math.ceil(section.slice(newline + 1).trim().length / 4));
    }
  }
}

function request(s, model, ts) {
  const r = { model: model && !model.startsWith('<') ? model : 'unknown', ts, calls: [], agents: 0, claude: 0 };
  for (const [file, size] of s.instructions) r[instructionName(file) === 'AGENTS.md' ? 'agents' : 'claude'] += size;
  s.requests.push(r);
  return r;
}
function usage(record, r, u, codex) {
  const s = state(record);
  const cr = (codex ? u.cached_input_tokens : u.cache_read_input_tokens) || 0;
  const ccLong = u.cache_creation?.ephemeral_1h_input_tokens || 0;
  const cc = u.cache_write_input_tokens ?? u.cache_creation_input_tokens ?? (ccLong + (u.cache_creation?.ephemeral_5m_input_tokens || 0));
  const i = Math.max(0, (u.input_tokens || 0) - (codex ? cr + cc : 0));
  const o = u.output_tokens || 0;
  const tokens = u.total_tokens ?? (i + cr + cc + o);
  record.cumReqTokens = (record.cumReqTokens || 0) + tokens - (r.tokens || 0);
  r.cls = { i, cc, ccLong, cr, o };
  r.tokens = tokens;
  r.reasoning = u.reasoning_output_tokens || u.output_tokens_details?.thinking_tokens || 0;
  record.lastReqInput = i + cr + cc;
  record.lastReqTokens = tokens;
  record.lastReqNewTokens = i + cc + o;
  s.dirty = true;
}
function claudeResponse(record, msg, ts) {
  const s = state(record);
  let r = msg.id && s.messages.get(msg.id);
  if (!r) {
    r = request(s, msg.model, ts);
    if (msg.id) {
      s.messages.set(msg.id, r);
      // A copy in another transcript can have a different session or tool list.
      r.messageKey = createHash('sha256').update(String(msg.id)).digest('hex');
    }
  }
  if (msg.usage) usage(record, r, msg.usage, false);
  return r;
}
// Antigravity states a complete usage block once per model call. The model and
// the thinking share of output can arrive later, from outside the transcript.
function stepResponse(record, id, { model, usage: u, reasoning }, ts) {
  const r = claudeResponse(record, { id, model, usage: u }, ts);
  r.reasoning = reasoning ?? 0;
  r.reasoningUnknown = !!u && reasoning == null;
  return r;
}
function amendStep(record, id, { model, reasoning }) {
  const s = state(record), r = s.messages.get(id);
  if (!r) return;
  if (model && r.model !== model) { r.model = model; s.dirty = true; }
  if (reasoning != null && r.reasoningUnknown) {
    r.reasoning = reasoning; r.reasoningUnknown = false; s.dirty = true;
  }
}
function registerTool(record, r, c, entry) {
  const s = state(record);
  if (c.id && s.tools.has(c.id)) return false;
  if (c.id) s.tools.add(c.id);
  if (c.id && c.name === 'Read' && instructionName(c.input?.file_path)) s.reads.set(c.id, c.input.file_path);
  (r ? r.calls : s.pending).push(entry);
  s.dirty = true;
  return true;
}
function codexUsage(record, info, model, ts) {
  const s = state(record);
  const total = info.total_token_usage?.total_tokens;
  const u = info.last_token_usage;
  if (total != null && total === s.counter) return;
  if (!u && !(total > 0)) return;
  const r = request(s, model, ts);
  r.reset = s.counter > 1000 && total < s.counter * 0.5;
  if (r.reset) record.compactions = (record.compactions || 0) + 1;
  // A cumulative-only event still establishes volume, but supplies no
  // reliable class split for pricing a request.
  const delta = total - (s.counter || 0);
  s.counter = total;
  r.counter = total;
  r.calls = s.pending;
  s.pending = [];
  usage(record, r, u || { total_tokens: delta > 0 ? delta : total }, true);
}

function requestPrice(r, rate) {
  const { i, cc, cr, o } = r.cls;
  return r.tokens === i + cc + cr + o ? costOf(r.cls, rate) : null;
}

function measure(m, r, rate = rateFor(r.model), cost = requestPrice(r, rate)) {
  const { i, cc, cr } = r.cls;
  m.requests++;
  m.tokens += r.tokens;
  m.reasoning += Math.min(r.reasoning || 0, r.cls.o);
  add(m.cls, r.cls);
  if (!cost) m.unpriced++;
  else {
    add(m.cost, cost);
    // Same model and input length, with all cache reads and writes priced
    // as fresh input. Short-lived caches can cost more than they save.
    if (cr || cc) m.savings += costOf({ i: i + cc + cr }, rate).i - cost.i - cost.cc - cost.cr;
  }
  if (rate?.threshold && i + cc + cr > rate.threshold) m.long++;
  // The logs don't identify which prefix tokens hit cache. Assume observed
  // instructions remain in the prefix, bounded by the actual input and reads.
  const size = r.agents + r.claude;
  if (!size) return;
  const held = Math.min(size, i + cc + cr);
  m.peak = Math.max(m.peak, held);
  if (held) m.covered++;
  const cached = Math.min(held, cr);
  const usd = cost ? cached * cost.cr / (cr || 1) + (held - cached) * (cost.i + cost.cc) / (i + cc || 1) : 0;
  for (const key of ['agents', 'claude']) {
    m[key] += held * r[key] / size;
    m[key + 'USD'] += usd * r[key] / size;
  }
}

function commandShare(cls, cost, n) {
  const { i, cc, o } = cls || fresh();
  return {
    newTokens: (i + cc + o) / n,
    cls: { i: i / n, cc: cc / n, o: o / n },
    cost: cost && { i: cost.i / n, cc: cost.cc / n, o: cost.o / n, cr: 0,
      total: (cost.i + cost.cc + cost.o) / n },
  };
}

// Rollups finish once. Incremental summaries rebuild only after new usage
// or tools, so a late final usage block replaces every partial value.
function finish(record) {
  const s = state(record);
  if (!s.dirty) return;
  s.dirty = false;
  const live = !!record.tokenSeries;
  const totals = { billed: 0, total: 0, input: 0, cached: 0, output: 0, reasoning: 0 };
  record.billing = metrics();
  record.cmdTally = new Map();
  if (live) record.tokenSeries = [];
  else record.requestUsage = [];
  for (const bucket of Object.values(record.modelUsage)) {
    bucket.totals = { ...totals };
    bucket.billing = metrics();
    bucket.cmds = []; bucket.toolCalls = 0; bucket.pollTurns = 0;
  }
  function allocate(r, cost) {
    const n = r.calls.length;
    if (!n) return;
    const share = commandShare(r.cls, cost, n);
    for (const entry of r.calls) {
      Object.assign(entry, share);
      entry.model = r.model || entry.model;
      tallyCommand(record, entry.base, entry);
      if (!live) addModelCommand(record, entry.model, entry.base, entry.newTokens, share.cls, { poll: entry.poll, cost: share.cost });
    }
  }
  for (const r of s.requests) {
    if (!r.tokens) { allocate(r, null); continue; }
    const { i, cc, cr, o } = r.cls;
    const rate = rateFor(r.model);
    const cost = requestPrice(r, rate);
    const bucket = recordModel(record, r.model);
    measure(record.billing, r, rate, cost);
    if (bucket) measure(bucket.billing ||= metrics(), r, rate, cost);
    const counts = { input: i + cc, cached: cr, output: o, reasoning: r.reasoning, billed: r.tokens };
    addModelTokens(record, r.model, counts);
    add(totals, counts);
    if (live) record.tokenSeries.push({ t: r.ts, model: record.autoReview && r.model === 'unknown' ? 'codex-auto-review' : r.model,
      total: r.counter ?? i + cc + cr, last: r.tokens,
      cum: totals.billed, reset: r.reset || undefined, i, cc, cr, o });
    else record.requestUsage.push({ at: r.ts ? Date.parse(r.ts) : null, model: r.model, cls: r.cls,
      messageKey: r.messageKey,
      bases: r.calls.length ? r.calls.map(call => call.base) : undefined,
      agents: r.agents, claude: r.claude, tokens: r.tokens, reasoning: r.reasoning });
    allocate(r, cost);
  }
  allocate({ calls: s.pending }, null);
  totals.total = totals.billed;
  record.tokClasses = record.billing.cls;
  if (record.source === 'antigravity') {
    const known = s.requests.filter(r => r.tokens);
    record.models = [...new Set(known.map(r => r.model))].filter(m => m !== 'unknown');
    // The name may have arrived after an earlier pass filed the usage as unknown.
    if (!known.some(r => r.model === 'unknown')) delete record.modelUsage.unknown;
    record.reasoningUnknown = known.some(r => r.reasoningUnknown);
  }
  if (live) {
    record.tokenSeries = record.tokenSeries.slice(-4000);
    if (record.source === 'antigravity' && !totals.billed) record.tokens = null;
    else if (record.source === 'claude' || record.source === 'antigravity') record.tokens = { input_tokens: totals.input, output_tokens: totals.output,
      cached_input_tokens: totals.cached, total_tokens: totals.billed, reasoning_output_tokens: record.reasoningUnknown ? null : totals.reasoning };
  } else {
    record.totals = totals;
    record.cmds = [...record.cmdTally.values()];
    delete record.cmdTally;
    states.delete(record);
  }
}

module.exports = { codexPrompt, claudeContext, claudeResponse, registerTool, codexUsage, stepResponse, amendStep, finish, metrics, measure, add, commandShare, requestPrice };
