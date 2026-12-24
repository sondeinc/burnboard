'use strict';

const { metrics, measure, commandShare, requestPrice } = require('./accounting');
const { costReport, row, accumulate } = require('./cost-report');
const { tallyCommand, tallyStats } = require('./cmdtally');
const { vendorForRecord } = require('./model-facets');
const { rateFor } = require('./pricing');

const HOUR = 3600000;
function midnight(at, offset = 0) {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
}
function get(map, key, init) {
  if (!map.has(key)) map.set(key, init());
  return map.get(key);
}

// Use local calendar dates across daylight-saving transitions. The 24h
// option instead uses exactly 24 elapsed hours, ending at the current time.
function usageReport(records, group, repoKeyOf, range, now = Date.now()) {
  const hourly = range === '24h';
  const all = range === 'all';
  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const from = hourly ? now - 24 * HOUR : all ? -Infinity : midnight(now, 1 - days);
  const providers = new Map(), chart = new Map(), selected = [];
  let earliest = now, omitted = 0;
  for (const r of records) {
    const vendor = vendorForRecord(r);
    const points = r.requestUsage || [];
    const billing = metrics(), models = new Map(), commands = {};
    const sessionDays = new Map();
    for (const point of points) {
      if (!Number.isFinite(point.at)) { omitted++; continue; }
      if (point.at < from || point.at > now) continue;
      earliest = Math.min(earliest, point.at);
      const day = midnight(point.at);
      const slot = hourly ? Math.min(23, Math.floor((point.at - from) / HOUR)) : day;
      const series = get(chart, slot, () => new Map());
      const cell = get(series, vendor, () => ({ tokens: 0, usd: 0, unpriced: 0, requests: 0 }));
      const rate = rateFor(point.model);
      const price = requestPrice(point, rate);
      cell.tokens += point.tokens;
      cell.requests++;
      if (price) cell.usd += price.total;
      else cell.unpriced++;
      measure(billing, point, rate, price);
      if (group === 'day') measure(get(sessionDays, day, metrics), point, rate, price);
      if (group === 'model') {
        const name = r.autoReview && point.model === 'unknown' ? 'codex-auto-review' : point.model;
        measure(get(models, name, metrics), point, rate, price);
      }
      if (group === 'command' && point.bases?.length) {
        const share = commandShare(point.cls, price, point.bases.length);
        for (const name of point.bases) tallyCommand(commands, name, share);
      }
    }
    // Never prorate a saved session estimate across days or include one
    // from a session that crosses the requested window.
    const complete = billing.requests === points.length && billing.requests === (r.billing?.requests || 0);
    const reported = complete && (billing.requests || (Date.parse(r.startedAt) >= from && Date.parse(r.startedAt) <= now))
      ? r.reported : null;
    if (!billing.requests && !reported) continue;
    if (billing.requests) accumulate(get(providers, vendor, () => row(vendor)), billing, reported);
    selected.push({ ...r, billing, reported, sessionDays,
      modelUsage: Object.fromEntries([...models].map(([name, m]) => [name, { billing: m }])),
      cmds: complete && r.cmds ? r.cmds : tallyStats(commands) });
  }

  const report = costReport(selected, group, repoKeyOf);
  const start = all ? midnight(earliest) : from;
  const series = [];
  function append(at, slot) {
    series.push({ at, values: Object.fromEntries(chart.get(slot) || []) });
  }
  if (hourly) {
    for (let i = 0; i < 24; i++) append(from + i * HOUR, i);
  } else {
    for (let at = start; at <= now; at = midnight(at, 1)) append(at, at);
  }
  return { ...report, hourly, series, start, now, omitted,
    providers: [...providers.values()],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

module.exports = { usageReport };
