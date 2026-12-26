'use strict';

// One line of an Antigravity transcript: { step_index, source, type, status,
// created_at, content?, tool_calls?, model?, input_tokens?, cache_read_tokens?,
// output_tokens?, ... }. Field meanings were checked against real sessions from
// agy 1.6.4 (145 model calls, transcript and SQLite record compared one by one):
//   input_tokens       excludes cache reads
//   cache_read_tokens  is additional to input_tokens
//   output_tokens      includes thinking
// `agy -p --output-format json` reports input *including* cache reads. That is a
// different surface; do not carry its meaning over to this file.

const isModelCall = o => o.type === 'PLANNER_RESPONSE';
const isRequest = o => o.type === 'USER_INPUT' && o.source === 'USER_EXPLICIT';
// Every other step the model caused is the outcome of a tool call. A call's
// result is at the call's own step plus its position in tool_calls plus one, so
// that step number identifies the pair even when lines arrive out of order.
const isResult = o => o.source === 'MODEL' && !isModelCall(o);
const resultStep = (o, i) => o.step_index + 1 + i;

function usageOf(o) {
  if (![o.input_tokens, o.cache_read_tokens, o.output_tokens].some(Number.isFinite)) return null;
  return { input_tokens: o.input_tokens || 0, cache_read_input_tokens: o.cache_read_tokens || 0,
    output_tokens: o.output_tokens || 0 };
}

// Antigravity appends the thinking level to the model: gemini-4-hydrogen-high.
function splitModel(name) {
  const text = String(name || '').trim().toLowerCase();
  const m = text.match(/^(.+)-(none|minimal|low|medium|high|xhigh|max)$/);
  return m ? { model: m[1], effort: m[2] } : { model: text || null, effort: null };
}

// The editor (ACP) sessions encode each string argument as JSON a second time.
function unquote(value) {
  if (typeof value !== 'string' || !/^".*"$/s.test(value)) return value;
  try { return JSON.parse(value); } catch (_) { return value; }
}
const PATH_KEYS = ['Path', 'AbsolutePath', 'absolute_path', 'target_file', 'TargetFile', 'DirectoryPath'];
function toolInput(args) {
  const out = {};
  for (const [key, raw] of Object.entries(args && typeof args === 'object' ? args : {})) {
    const value = unquote(raw);
    if (key === 'CommandLine') out.command = value;
    else if (PATH_KEYS.includes(key)) out.path = value;
    else out[key] = value;
  }
  return out;
}
function commandText(name, input) {
  if (typeof input.command === 'string') return input.command;
  if (typeof input.path === 'string') {
    const from = input.StartLine ?? input.start_line, to = input.EndLine ?? input.end_line;
    return `${name} ${input.path}${from != null || to != null ? `:${from ?? 1}-${to ?? ''}` : ''}`;
  }
  for (const key of ['Url', 'Query', 'query', 'Action', 'toolSummary']) {
    if (typeof input[key] === 'string') return `${name} ${input[key]}`;
  }
  return name;
}

// The typed request is wrapped together with generated metadata.
function requestText(o) {
  const text = String(o.content || '');
  const m = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  return (m ? m[1] : text).trim();
}

// A subagent has no typed request. Its first step carries the parent's message.
function assignment(o) {
  if (o.step_index !== 0 || o.type !== 'SYSTEM_MESSAGE') return null;
  const m = String(o.content || '').match(/\[Message\][^\n]*?\bsender=([\w-]+)[^\n]*? content=([\s\S]*?)\s*<\/SYSTEM_MESSAGE>/);
  return m ? { sender: m[1], text: m[2].trim() } : null;
}

// Seen on clipped file reads: "truncated at the 46080-byte limit".
const isClipped = text => /\btruncated at the [\d,]+-byte limit\b/.test(text);

module.exports = { isModelCall, isRequest, isResult, resultStep, usageOf, splitModel, toolInput, commandText,
  requestText, assignment, isClipped };
