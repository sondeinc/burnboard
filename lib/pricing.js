'use strict';

// Standard API USD per million tokens. Checked 2026-12-23 against
// https://developers.openai.com/api/docs/pricing and
// https://platform.claude.com/docs/en/about-claude/pricing.
// Gemini checked 2026-12-26 against https://ai.google.dev/gemini-api/docs/pricing.
// Use the same list rates across history, independent of subscription or tier.
function claude(id, input, out, read) {
  return { id: 'claude-' + id, in: input, out, read, write: input * 1.25, writeLong: input * 2 };
}
function gpt(id, input, out, read, long = false, writes = false) {
  return { id: 'gpt-' + id, in: input, out, read, write: writes ? input * 1.25 : input,
    writeLong: writes ? input * 2.5 : input, threshold: long ? 272000 : null };
}
// Output includes thinking. Gemini 4 cache writes cost 1.25x input from January 12,
// 2027. Antigravity transcripts do not report writes, so there is nothing to apply it to.
// Older Gemini models are left out: their rates change on January 1, 2027 or with
// prompt size in ways this table cannot express.
function gemini(id, input, out, read) {
  return { id: 'gemini-' + id, in: input, out, read, write: input, writeLong: input };
}
const RATES = [
  claude('fable-5-2', 8, 40, 0.2), claude('fable-5-1', 10, 50, 0.25), claude('fable-5', 10, 50, 1),
  claude('opus-5-6', 4, 20, 0.2), claude('opus-5-5', 4, 20, 0.2),
  ...['opus-5', 'opus-4-8', 'opus-4-7', 'opus-4-6'].map(id => claude(id, 5, 25, 0.5)),
  claude('sonnet-5-6', 2, 10, 0.1), claude('sonnet-5-5', 2, 10, 0.1),
  claude('sonnet-5', 2, 10, 0.2), claude('sonnet-4-6', 3, 15, 0.3),
  { ...claude('haiku-5-5', 0.1, 0.5, 0.01), threshold: 100000 },
  claude('haiku-4-5', 1, 5, 0.1),
  gpt('6.3-astra', 8, 40, 0.4, true, true), gpt('6.2-astra', 8, 40, 0.4, true, true),
  gpt('6-astra', 10, 50, 1, true, true), gpt('6.2-sol', 2, 10, 0.1, true, true),
  gpt('6.1-sol', 2, 10, 0.1, true, true), gpt('6-sol', 2, 10, 0.2, true, true),
  gpt('6.1-terra', 1, 5, 0.05, true, true), gpt('6-luna', 0.1, 0.5, 0.01, true, true),
  gpt('5.6-astra', 10, 50, 1, true), gpt('5.6-sol', 5, 30, 0.5, true, true),
  gpt('5.6-terra', 2, 12, 0.2, true, true), gpt('5.6-luna', 0.2, 1.2, 0.02, true, true),
  gpt('5.5', 5, 30, 0.5, true), gpt('5.4', 2.5, 15, 0.25, true),
  gpt('5.4-mini', 0.75, 4.5, 0.075), gpt('5.4-nano', 0.2, 1.25, 0.02),
  gpt('5.2', 1.75, 14, 0.175), gpt('5.1', 1.25, 10, 0.125),
  gpt('5', 1.25, 10, 0.125), gpt('5-mini', 0.25, 2, 0.025), gpt('5-nano', 0.05, 0.4, 0.005),
  gemini('4-carbon', 4, 20, 0.2), gemini('4-neon', 3, 15, 0.15),
  gemini('helium', 1.5, 7.5, 0.075), gemini('4-hydrogen', 1.5, 7.5, 0.075),
];
const byId = new Map(RATES.map(rate => [rate.id, rate]));
function rateFor(model) {
  // Only strip dated snapshots. A prefix such as gpt-5 must never price an unknown variant.
  const id = String(model || '').toLowerCase();
  return byId.get(id) || byId.get(id.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, '')) || null;
}

// Price one request. ccLong is part of cc. A cache read counts toward the threshold.
function costOf(cls, rate) {
  if (!rate || !cls) return null;
  const long = rate.threshold && (cls.i || 0) + (cls.cc || 0) + (cls.cr || 0) > rate.threshold;
  const input = long ? (rate.threshold === 100000 ? 5 : 2) : 1;
  const output = long ? (rate.threshold === 100000 ? 5 : 1.5) : 1;
  const extended = Math.min(cls.ccLong || 0, cls.cc || 0);
  const per = {
    i: (cls.i || 0) * rate.in * input / 1e6,
    cc: (((cls.cc || 0) - extended) * rate.write + extended * (rate.writeLong ?? rate.write)) * input / 1e6,
    cr: (cls.cr || 0) * rate.read * input / 1e6,
    o: (cls.o || 0) * rate.out * output / 1e6,
  };
  return { ...per, total: per.i + per.cc + per.cr + per.o };
}

module.exports = { RATES, rateFor, costOf };
