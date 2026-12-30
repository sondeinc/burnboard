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

function tally(series, key, point, price, detailed) {
  const cell = get(series, key, () => {
    const data = { tokens: 0, usd: 0, unpriced: 0, requests: 0 };
    if (detailed) Object.assign(data, { i: 0, cc: 0, cr: 0, o: 0, instructions: 0 });
    return data;
  });
  cell.tokens += point.tokens;
  cell.requests++;
  if (price) cell.usd += price.total;
  else cell.unpriced++;
  if (detailed) {
    for (const k of ['i','cc','cr','o']) cell[k] += point.cls[k];
    cell.instructions += (point.agents || 0) + (point.claude || 0);
  }
  return cell;
}

// Use local calendar dates across daylight-saving transitions. The 24h
// option instead uses exactly 24 elapsed hours, ending at the current time.
function usageReport(records, group, repoKeyOf, range, now = Date.now(), comparisons = []) {
  // Keep one priced union. Overlapping lines reuse its request prices and
  // session aggregates, including the common clock for empty buckets.
  const lines = comparisons.map(c => ({ ...c, records: [] }));
  const hourly = range === '24h' || range === 'today';
  const all = range === 'all';
  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const from = range === '24h' ? now - 24 * HOUR
    : range === 'today' ? midnight(now)
    : range === 'week' ? midnight(now, -((new Date(now).getDay() + 6) % 7))
    : all ? -Infinity : midnight(now, 1 - days);
  // Local calendar days can have 23 or 25 hours. Include the hour in progress.
  const hours = range === 'today' ? Math.floor((now - from) / HOUR) + 1 : 24;
  const providers = new Map(), chart = new Map(), selected = [];
  let earliest = now, omitted = 0;
  for (const r of records) {
    const matches = lines.filter(line => line.includes(r));
    if (lines.length && !matches.length) continue;
    const vendor = vendorForRecord(r);
    const points = r.requestUsage || [];
    const billing = metrics(), models = new Map(), commands = {};
    const sessionDays = new Map();
    for (const point of points) {
      if (!Number.isFinite(point.at)) { omitted++; continue; }
      if (point.at < from || point.at > now) continue;
      earliest = Math.min(earliest, point.at);
      const day = midnight(point.at);
      const slot = hourly ? Math.min(hours - 1, Math.floor((point.at - from) / HOUR)) : day;
      const slotData = get(chart, slot, () => ({ providers: new Map(), lines: new Map() }));
      const rate = rateFor(point.model);
      const price = requestPrice(point, rate);
      const provider = tally(slotData.providers, vendor, point, price, lines.length);
      const name = r.autoReview && point.model === 'unknown' ? 'codex-auto-review' : point.model;
      // Only the plotted series need a breakdown. In comparisons, providers
      // supply the deduplicated total and the selected lines own the bands.
      if (!lines.length) tally(provider.models ??= new Map(), name, point, price, false);
      for (const line of matches) {
        const cell = tally(slotData.lines, line.key, point, price, true);
        tally(cell.models ??= new Map(), name, point, price, true);
      }
      measure(billing, point, rate, price);
      if (group === 'day') measure(get(sessionDays, day, metrics), point, rate, price);
      if (group === 'model') {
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
    const record = { ...r, billing, reported, sessionDays,
      modelUsage: Object.fromEntries([...models].map(([name, m]) => [name, { billing: m }])),
      cmds: complete && r.cmds ? r.cmds : tallyStats(commands) };
    selected.push(record);
    for (const line of matches) line.records.push(record);
  }

  const report = costReport(selected, group, repoKeyOf);
  if (lines.length) {
    report.comparisons = lines.map(({ key, label, records }) => {
      const { grand, rows } = costReport(records, group, repoKeyOf);
      return { key, label, grand, rows };
    });
  }
  const start = all ? midnight(earliest) : from;
  const series = [];
  function append(at, slot) {
    const data = chart.get(slot);
    const entry = { at, values: Object.fromEntries(data?.providers || []) };
    if (lines.length) entry.lines = Object.fromEntries(data?.lines || []);
    for (const cell of Object.values(entry.lines || entry.values)) cell.models = Object.fromEntries(cell.models);
    series.push(entry);
  }
  if (hourly) {
    for (let i = 0; i < hours; i++) append(from + i * HOUR, i);
  } else {
    for (let at = start; at <= now; at = midnight(at, 1)) append(at, at);
  }
  return { ...report, hourly, series, start, now, omitted,
    providers: [...providers.values()],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

module.exports = { usageReport };
