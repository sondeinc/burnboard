'use strict';

// Work in whole cents only at comparison boundaries. Rounding individual
// requests or even individual days can lose most of a small team's spend.
const cents = usd => Math.round(usd * 100);

function outlook(usage, budget, warningPercent, stale) {
  const { spend, usd } = usage;
  // Today's partial observations belong to the current balance, not the pace.
  const week = spend.slice(-8, -1);
  const unpriced = week.reduce((n, day) => n + day.unpriced, 0);
  const requests = week.reduce((n, day) => n + day.requests, 0);
  const unavailable = stale ? 'stale' : !usage.hasHistory ? 'history' :
    !requests ? 'idle' : requests === unpriced ? 'unpriced' : null;
  const dailyUSD = unavailable ? null : week.reduce((n, day) => n + day.usd, 0) / 7;
  const next30 = unavailable ? null : dailyUSD * 30;
  const result = { unavailable, dailyUSD, next30, unpriced, alert: null, daysToLimit: null };
  if (budget == null) return result;

  const limit = cents(budget);
  if (cents(usd) >= limit) {
    result.alert = 'reached';
    return result;
  }
  if (cents(usd) * 100 >= limit * warningPercent) result.alert = 'near';
  if (unavailable) return result;

  // Advance the rolling window one day at a time. A temporary peak may
  // cross the budget even if the next 30 days' total is below it.
  let rolling = usd;
  for (let i = 0; i < spend.length; i++) {
    rolling += dailyUSD - spend[i].usd;
    if (cents(rolling) >= limit) {
      result.alert = 'projected';
      result.daysToLimit = i + 1;
      break;
    }
  }
  return result;
}

module.exports = { outlook };
