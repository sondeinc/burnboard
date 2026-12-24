'use strict';

const { metrics, add } = require('./accounting');

function row(label) {
  return { label, ...metrics(), sessions: 0, calls: 0, reported: 0, snapshots: 0, partial: 0 };
}
function accumulate(target, billing, reported) {
  target.sessions++;
  if (billing) {
    add(target.cost, billing.cost);
    add(target.cls, billing.cls);
    target.peak = Math.max(target.peak, billing.peak);
    for (const k of ['tokens', 'reasoning', 'savings', 'covered', 'requests', 'long', 'unpriced', 'agents', 'claude', 'agentsUSD', 'claudeUSD']) target[k] += billing[k];
  }
  if (reported) {
    target.snapshots++;
    target.reported += reported.total;
    if (reported.partial) target.partial++;
  }
}

// Keep session totals, provider snapshots and command shares independent.
// In particular a Claude snapshot can include models absent from the transcript.
function costReport(records, group, repoKeyOf) {
  const grand = row('All sessions'), groups = new Map();
  function get(key, label = key) {
    if (!groups.has(key)) groups.set(key, row(label));
    return groups.get(key);
  }
  for (const r of records) {
    accumulate(grand, r.billing, r.reported);
    if (group === 'model') {
      const models = new Set([...Object.keys(r.modelUsage || {}), ...Object.keys(r.reported?.models || {})]);
      for (const model of models) {
        const amount = r.reported?.models?.[model];
        const billing = r.modelUsage?.[model]?.billing;
        if (!billing?.requests && amount == null) continue;
        accumulate(get(model), billing, amount == null ? null : { total: amount, partial: r.reported.partial });
      }
    } else if (group === 'day') {
      for (const [day, billing] of r.sessionDays) {
        const g = get(day, String(day));
        g.at = day;
        accumulate(g, billing, r.sessionDays.size === 1 ? r.reported : null);
      }
    } else if (group === 'command') {
      for (const c of r.cmds) {
        const g = get(c.base);
        g.calls += c.count;
        g.tokens += c.tokens;
        g.sessions++;
        g.unpriced += c.unpriced || 0;
        add(g.cls, c.cls);
        add(g.cost, c.cost);
      }
    } else {
      const prompt = r.prompt || 'No recorded request';
      const g = group === 'repo' ? get(repoKeyOf(r) || 'Unknown repository')
        : group === 'prompt' ? get(prompt.toLowerCase(), prompt)
        : get(r.id, prompt);
      if (group === 'session') Object.assign(g, { id: r.id, startedAt: r.startedAt, source: r.source, repo: repoKeyOf(r) });
      accumulate(g, r.billing, r.reported);
    }
  }
  return { grand, group, rows: [...groups.values()].sort((a, b) => b.cost.total - a.cost.total || b.reported - a.reported) };
}

// Flat fields keep the existing Trends bucket reductions additive.
function trendCost(target, billing) {
  const { cost, cls } = billing;
  target.usd = (target.usd || 0) + cost.total;
  target.unpriced = (target.unpriced || 0) + billing.unpriced;
  target.requests = (target.requests || 0) + billing.requests;
  target.fresh = (target.fresh || 0) + cls.i;
  target.writes = (target.writes || 0) + cls.cc;
  for (const k of ['i', 'cc', 'cr', 'o']) target[k + 'USD'] = (target[k + 'USD'] || 0) + cost[k];
  for (const k of ['agents', 'claude', 'agentsUSD', 'claudeUSD']) target[k] = (target[k] || 0) + billing[k];
}
function trendAmount(usd, unpriced, ...targets) {
  for (const t of targets) {
    t.usd = (t.usd || 0) + (usd || 0);
    t.unpriced = (t.unpriced || 0) + (unpriced || 0);
  }
}
module.exports = { costReport, trendCost, trendAmount, row, accumulate };
