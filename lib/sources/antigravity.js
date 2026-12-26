'use strict';

// ---------------------------------------------------------------------------
// Google Antigravity source — reads the plaintext step transcripts under
// ~/.gemini/<app>/brain/<conversation>/.system_generated/logs/.
//
// Each surface (desktop app, CLI, IDE, editor/ACP) has its own app folder with
// the same layout. transcript_full.jsonl holds every step untruncated and
// transcript.jsonl a shortened copy, so the full file is preferred. Usage is
// T3 Code gives each of its Antigravity providers a private folder with the same
// layout in ~/.t3/userdata/providers/antigravity/. Usage is
// self-contained per model call, as in Claude Code. The transcript has no cwd,
// repository, lineage or thinking-token count; see ../antigravity-meta.js.
// ---------------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const os = require('os');
const accounting = require('../accounting');
const { countText, addMeasurement } = require('../text-tokens');
const { shellVerb } = require('../shell-verb');
const { addModelOutput, finalizeModelUsage, recordModel } = require('../model-usage');
const createMeta = require('../antigravity-meta');
const { isModelCall, isRequest, isResult, resultStep, usageOf, splitModel, toolInput, commandText,
  requestText, assignment, isClipped } = require('../antigravity-records');

const { expandHome, given } = require('./folders');

// kept for the whole session, not a recent window — see codex.js
const CMD_CAP = 8000;

module.exports = function createAntigravitySource({ argVal, argAll, localTokens = false }) {
  const named = given('--antigravity-root', { argVal, argAll });
  const explicit = named.length ? named
    : process.env.ANTIGRAVITY_HOME ? [{ path: expandHome(process.env.ANTIGRAVITY_HOME), why: '$ANTIGRAVITY_HOME' }] : null;
  const ROOT = explicit ? explicit[0].path : path.join(os.homedir(), '.gemini');
  // Sessions run from T3 Code never reach ~/.gemini. An explicit root is used alone.
  const T3_ROOT = path.join(os.homedir(), '.t3', 'userdata', 'providers', 'antigravity');
  const meta = createMeta();

  function safeReaddir(d) {
    try { return fs.readdirSync(d); } catch (_) { return []; }
  }
  const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch (_) { return false; } };

  const roots = () => explicit || [{ path: ROOT, why: '~/.gemini' },
    ...safeReaddir(T3_ROOT).sort().map(name => ({ path: path.join(T3_ROOT, name), why: 'T3 Code' }))];
  // A root is the folder holding the app folders, or one app folder itself.
  function appsIn({ path: root }) {
    return [root, ...safeReaddir(root).filter(name => name.startsWith('antigravity')).sort().map(name => path.join(root, name))]
      .filter(dir => isDir(path.join(dir, 'brain')));
  }
  const apps = () => [...new Set(roots().flatMap(appsIn))];
  const folders = () => roots().map(root => ({ ...root, watching: path.join(root.path, 'antigravity*', 'brain'), found: appsIn(root).length > 0 }))
    .filter((folder, i) => i === 0 || explicit || folder.found);
  const looksLikeHome = () => apps().length > 0;

  const LOGS = path.join('.system_generated', 'logs');
  function sessions() {
    const found = new Map();
    for (const app of apps()) {
      for (const id of safeReaddir(path.join(app, 'brain'))) {
        for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) {
          const fp = path.join(app, 'brain', id, LOGS, name);
          let st; try { st = fs.statSync(fp); } catch (_) { continue; }
          if (!(found.get(id)?.mtimeMs >= st.mtimeMs)) found.set(id, { fp, mtimeMs: st.mtimeMs });
          break;
        }
      }
    }
    return [...found.values()];
  }
  function locate(file) {
    const conversation = path.dirname(path.dirname(path.dirname(file)));
    return { id: path.basename(conversation), app: path.dirname(path.dirname(conversation)) };
  }
  const fileId = file => locate(file).id;

  function about(file) {
    const { app, id } = locate(file);
    return { ...meta.describe(app, id), title: meta.title(app, id), client: path.basename(app) };
  }

  // The database row for one call, trusted only when both agree on its tokens.
  function callOf(info, o) {
    const call = info.calls.get(o.step_index);
    return call && call.input === (o.input_tokens || 0) && call.output === (o.output_tokens || 0)
      && call.cached === (o.cache_read_tokens || 0) ? call : null;
  }
  function modelOf(o, call) {
    const own = splitModel(o.model);
    return { model: own.model || call?.model || null, effort: own.effort || call?.effort || null };
  }

  function applyIdentity(record, info) {
    record.project = info.cwd ? path.basename(info.cwd) : null;
    record.cwd = info.cwd;
    record.originator = info.client;
    record.parentId = info.parentId || record._sender || null;
    record.isSubagent = !!record.parentId;
    record.depth = record.isSubagent ? info.depth || 1 : 0;
    record.agentKind = record.isSubagent ? info.agentKind || 'subagent' : null;
    record.agentNickname = info.agentNickname;
  }

  function emptySummary(filePath) {
    return {
      source: 'antigravity',
      file: filePath,
      id: fileId(filePath),
      parentId: null,
      depth: 0,
      agentNickname: null,
      isSubagent: false,
      agentKind: null,
      cwd: null,
      project: null,
      git: null,
      originator: null,
      cliVersion: null,
      startedAt: null,
      lastEventAt: null,
      primaryModel: null,
      models: [],
      modelUsage: {},
      autoReview: false,
      effort: null,
      personality: null,
      serviceTier: null,
      contextWindow: null,
      tokens: null,
      tokenSeries: [],
      lastTotalTokens: 0,
      lastReqTokens: 0,
      lastReqInput: 0,
      lastReqNewTokens: 0,
      messageCount: 0,
      userMessageCount: 0,
      toolCallCount: 0,
      turnsStarted: 0,
      turnsCompleted: 0,
      firstUserText: null,
      lastUserText: null,
      lastAssistantText: null,
      lastExec: null,
      commands: [],
      cmdTally: new Map(),
      tokClasses: { i: 0, cc: 0, cr: 0, o: 0 },
      taskActive: false,
      threadTitle: null,
      _steps: new Map(),     // model calls, to complete from the database
    };
  }

  const callId = (record, o) => `antigravity:${record.id}:${o.step_index}`;
  function commandsOf(o) {
    return (Array.isArray(o.tool_calls) ? o.tool_calls : []).map((c, i) => {
      const name = c.name || 'tool', cmd = commandText(name, toolInput(c.args));
      return { name, cmd, base: baseCommand({ name, cmd }), at: resultStep(o, i) };
    });
  }
  function baseCommand(entry) {
    const name = entry.name || 'tool';
    return name === 'run_command' && entry.cmd !== name ? shellVerb(entry.cmd, name) : name;
  }

  function applyLine(sum, raw) {
    let o;
    try { o = JSON.parse(raw); } catch (_) { return; }
    const ts = o.created_at || null;
    if (ts) {
      if (!sum.startedAt) sum.startedAt = ts;
      if (!(sum.lastEventAt > ts)) sum.lastEventAt = ts;   // steps are not written in order
    }
    const assigned = assignment(o);
    if (assigned) sum._sender = assigned.sender;
    if (isRequest(o) || assigned) {
      const txt = (assigned ? assigned.text : requestText(o)).slice(0, 2000);
      sum.messageCount++; sum.userMessageCount++;
      sum.lastUserText = txt;
      if (!sum.firstUserText) sum.firstUserText = txt;
      sum.turnsStarted++; sum.curTurn = sum.turnsStarted; sum.taskActive = true;
      return;
    }
    if (!isModelCall(o) || sum._steps.has(o.step_index)) return;
    sum._steps.set(o.step_index, o.input_tokens == null && o.output_tokens == null ? null
      : { step_index: o.step_index, model: o.model, input_tokens: o.input_tokens, cache_read_tokens: o.cache_read_tokens, output_tokens: o.output_tokens });
    const { model, effort } = modelOf(o);
    if (model) { recordModel(sum, model); sum.primaryModel = model; }
    if (effort) sum.effort = effort;
    if (o.content) { sum.lastAssistantText = String(o.content).slice(0, 600); sum.messageCount++; }
    const response = accounting.stepResponse(sum, callId(sum, o), { model, usage: usageOf(o) }, ts);
    sum.lastTotalTokens = sum.lastReqInput;
    const calls = commandsOf(o);
    for (const { name, cmd, base, at } of calls) {
      const entry = { ts, name, cmd: cmd.slice(0, 400), base, total: sum.lastTotalTokens,
        cum: sum.cumReqTokens || 0, last: sum.lastReqTokens, turn: sum.curTurn || 0 };
      accounting.registerTool(sum, response, { id: String(at) }, entry);
      sum.toolCallCount++;
      sum.lastExec = { name, first: entry.cmd, ts };
      sum.commands.push(entry);
      if (sum.commands.length > 300) sum.commands.shift();
    }
    if (!calls.length) { sum.turnsCompleted++; sum.taskActive = false; }
  }

  // Runs on every refresh: the database can catch up after the transcript.
  function enrich(sum) {
    const info = about(sum.file);
    applyIdentity(sum, info);
    sum.git = info.repo || info.branch ? { branch: info.branch, repo: info.repo, commit: null } : null;
    sum.threadTitle = info.title;
    for (const o of sum._steps.values()) {
      const call = o && callOf(info, o);
      if (!call) continue;
      const { model, effort } = modelOf(o, call);
      accounting.amendStep(sum, callId(sum, o), { model, reasoning: call.reasoning });
      sum.primaryModel = model;
      if (effort) sum.effort = effort;
    }
  }

  function eventFromParsed(o) {
    const ts = o.created_at;
    const assigned = assignment(o);
    if (isRequest(o) || assigned) {
      return { ts, kind: 'message', role: 'user', text: (assigned ? assigned.text : requestText(o)).slice(0, 4000) };
    }
    if (isResult(o)) return { ts, kind: 'tool_result', text: String(o.content || o.error || '').slice(0, 4000) };
    if (!isModelCall(o)) return null;
    if (o.tool_calls?.length) {
      return { ts, kind: 'tool', name: o.tool_calls.map(c => c.name).join(', '),
        input: o.tool_calls.map(c => JSON.stringify(toolInput(c.args))).join('\n').slice(0, 4000) };
    }
    if (o.content) return { ts, kind: 'message', role: 'assistant', text: String(o.content).slice(0, 4000) };
    if (o.thinking) return { ts, kind: 'reasoning', text: String(o.thinking).slice(0, 2000) };
    const u = usageOf(o);
    return u && { ts, kind: 'tokens', total: u.input_tokens + u.cache_read_input_tokens };
  }

  // -- directory discovery: one folder per conversation, no date folders --
  function dateKeyOf(mtimeMs) {
    const d = new Date(mtimeMs);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const allSessionFiles = () => sessions().map(s => s.fp);
  const availableDates = () => [...new Set(sessions().map(s => dateKeyOf(s.mtimeMs)))].sort().reverse();
  const filesForDate = date => sessions().filter(s => dateKeyOf(s.mtimeMs) === date).map(s => s.fp);
  const recentFiles = sinceMs => sessions().filter(s => Date.now() - s.mtimeMs <= sinceMs);
  const findFile = id => allSessionFiles().find(file => fileId(file) === id) || null;
  function titleFor(id) {
    const file = findFile(id);
    return file && meta.title(locate(file).app, id);
  }

  // The database can change after the last transcript line.
  function createRollupPass() {
    return async (file, st, cached) => {
      const { app, id } = locate(file);
      return cached && cached.metaStamp === meta.stamp(app, id) ? cached : scanSession(file, st);
    };
  }

  async function scanSession(file, st) {
    const info = about(file);
    const rec = {
      source: 'antigravity',
      id: fileId(file), file, mtime: st.mtimeMs, size: st.size, metaStamp: info.stamp,
      startedAt: null, prompt: null, title: info.title, project: null,
      model: null, models: [], modelUsage: {}, effort: null, repo: info.repo, branch: info.branch, agentNickname: null,
      autoReview: false, compactions: 0, originator: null,
      totals: { total: 0, input: 0, output: 0, cached: 0, reasoning: 0, billed: 0 },
      cmds: [],
      recentCmds: [],
      toolCalls: 0, pollTurns: 0, outTokens: 0, textTokenMeasurements: {},
      outByBase: {}, bigOutputs: [], dupes: {}, samples: {}, pollTargets: [],
    };
    const steps = new Map();
    let raw = '';
    try { raw = await fs.promises.readFile(file, 'utf8'); } catch (_) {}
    for (const line of raw.split('\n')) {
      let o; try { o = JSON.parse(line); } catch (_) { continue; }
      if (Number.isInteger(o?.step_index) && !steps.has(o.step_index)) steps.set(o.step_index, o);
    }
    const calls = [];
    for (const o of [...steps.values()].sort((a, b) => a.step_index - b.step_index)) {
      if (!rec.startedAt) rec.startedAt = o.created_at || null;
      const assigned = assignment(o);
      if (assigned) rec._sender = assigned.sender;
      if (!rec.prompt && (isRequest(o) || assigned)) {
        rec.prompt = (assigned ? assigned.text : requestText(o)).replace(/\s+/g, ' ').trim().slice(0, 240) || null;
      }
      if (!isModelCall(o)) continue;
      const call = callOf(info, o), { model, effort } = modelOf(o, call);
      if (model) { recordModel(rec, model); rec.model = model; }
      if (effort && !rec.effort) rec.effort = effort;
      const response = accounting.stepResponse(rec, callId(rec, o), { model, usage: usageOf(o), reasoning: call?.reasoning }, o.created_at);
      for (const { cmd, base, at } of commandsOf(o)) {
        const entry = { base, ts: o.created_at, model };
        accounting.registerTool(rec, response, { id: String(at) }, entry);
        rec.toolCalls++;
        const point = { t: o.created_at, b: base, o: 0, tr: 0, c: cmd.slice(0, 200), m: model };
        if (o.created_at) { calls.push(entry); rec.recentCmds.push(point); }
        const result = steps.get(at);
        if (result && isResult(result)) addOutput(rec, { base, cmd, model, point }, String(result.content || result.error || ''));
      }
    }
    applyIdentity(rec, info);
    delete rec._sender;
    accounting.finish(rec);
    calls.forEach((entry, i) => {
      rec.recentCmds[i].k = entry.newTokens;
      rec.recentCmds[i].usd = entry.cost?.total ?? null;
    });
    if (rec.recentCmds.length > CMD_CAP) rec.recentCmds = rec.recentCmds.slice(-CMD_CAP);
    rec.bigOutputs = rec.bigOutputs.sort((a, b) => b.tokens - a.tokens).slice(0, 8);
    rec.dupes = Object.entries(rec.dupes)
      .filter(([, v]) => v.count >= 3)
      .map(([cmd, v]) => ({ cmd, count: v.count, tokens: v.tokens }))
      .sort((a, b) => b.tokens - a.tokens).slice(0, 12);
    for (const base of Object.keys(rec.samples)) {
      rec.samples[base] = Object.entries(rec.samples[base])
        .map(([cmd, v]) => ({ cmd, count: v.count, out: v.out, trunc: v.trunc }))
        .sort((a, b) => b.out - a.out || b.count - a.count)
        .slice(0, 10);
    }
    return finalizeModelUsage(rec);
  }

  function addOutput(rec, { base, cmd, model, point }, text) {
    const measurement = countText(text, { model, local: localTokens });
    addMeasurement(rec.textTokenMeasurements, measurement);
    const tokens = measurement.tokens, truncated = isClipped(text);
    rec.outTokens += tokens;
    const g = rec.outByBase[base] || (rec.outByBase[base] = { tokens: 0, calls: 0, truncated: 0 });
    g.tokens += tokens; g.calls++;
    if (truncated) g.truncated++;
    addModelOutput(rec, model, { base, cmd, tokens, truncated });
    point.o = tokens; point.textTokens = measurement;
    if (truncated) point.tr = 1;
    const key = cmd.slice(0, 200);
    const samples = rec.samples[base] || (rec.samples[base] = {});
    const s = samples[key] || (samples[key] = { count: 0, out: 0, trunc: 0 });
    s.count++; s.out += tokens; if (truncated) s.trunc++;
    if (tokens >= 4000) rec.bigOutputs.push({ base, cmd: cmd.slice(0, 160), tokens, truncated });
    const d = rec.dupes[key] || (rec.dupes[key] = { count: 0, tokens: 0 });
    d.count++; d.tokens += tokens;
  }

  // -- hooks for the Investigate index, which reads transcript lines itself --
  function describe(file) {
    const info = about(file);
    return { cwd: info.cwd, git: { branch: info.branch, repo: info.repo }, repo: info.repo || (info.cwd ? path.basename(info.cwd) : ''),
      parentId: info.parentId, agent: info.parentId ? 'subagent' : 'main', client: info.client };
  }
  function eventModel(file, o) {
    if (!isModelCall(o)) return null;
    if (o.model) return splitModel(o.model).model;
    const { app, id } = locate(file);
    return callOf(meta.describe(app, id), o)?.model || null;
  }

  return {
    id: 'antigravity',
    recentCmdMs: null,
    label: 'Antigravity',
    // Most machines do not have it. Say nothing about it unless asked to look.
    optional: !explicit,
    root: ROOT,
    folders,
    looksLikeHome,
    fileId,
    titleFor,
    emptySummary,
    applyLine,
    enrich,
    eventFromParsed,
    toolInput: () => '',
    baseCommand,
    availableDates,
    filesForDate,
    recentFiles,
    allSessionFiles,
    findFile,
    scanSession,
    createRollupPass,
    describe,
    eventModel,
  };
};
