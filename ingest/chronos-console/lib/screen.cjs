// PURPOSE: Screen module or file in chronos-console.
'use strict';
// Multi-size screening: the sizes every route is screened at, the rule that calls a route dead, and the tally the scan
// reports. Pure: no network, no clock. Ported from the 2.10 line (handoff cZ) onto main.
//
// Why: the scan screened EVERY route at one size (SCREEN_SIZE_USD), ranked by that one netExpected, shortlisted
// SCAN_TOPK and called a route dead when it lost more than DEAD_LOSS_PCT of that one size. A gap that pays only at a
// small size (a thin pool against a deep one) lost heavily at the screen size, was called dead and never reached the
// optimiser. Now each route is screened at a few sizes spread over the ladder, ranked by its best netExpected across
// them, and called dead only when it is dead at EVERY size screened. The optimiser is unchanged: it still searches only
// inside SIZE_LADDER_USD, under the deployed contract's maxLoan for the asset.
//
// The API budget: every screened size is a ladder rung where it can be, so the optimiser asks the same amounts and the
// scan's quote cache (lib/chain.cjs makeQuoter, keyed by exact amount) answers them without a call: a shortlisted route
// costs no extra quote. A route that is NOT shortlisted costs (sizes − 1) × legs more leg quotes, all packed into the
// scan's Multicall3 batches. At most MAX_SIZES sizes. test/screen.test.cjs measures the calls per scan before and after.

const MAX_SIZES = 4;

const finite = (x) => Number.isFinite(x) && x > 0;

/** the rung of `ladder` nearest to `usd` on a log scale (ties go to the larger rung); null when the ladder is empty */
function nearestRung(ladder, usd) {
  let best = null;
  for (const r of ladder) {
    if (!finite(r) || !finite(usd)) continue;
    const d = Math.abs(Math.log(r / usd));
    if (best === null || d < best.d - 1e-12 || (Math.abs(d - best.d) <= 1e-12 && r > best.r)) best = { r, d };
  }
  return best ? best.r : null;
}

/**
 * The sizes (USD) every route is screened at, ascending and unique.
 * SCREEN_SIZES_USD set → exactly those inside the ladder, at most MAX_SIZES (lib/config.cjs refuses anything else).
 * Unset → the smallest ladder rung, the rung nearest the geometric middle of [smallest, SCREEN_SIZE_USD], and
 * SCREEN_SIZE_USD itself clamped into the ladder (the screen never ranks a size the optimiser may not trade).
 * A ladder with no valid rung → [] (the caller screens nothing: fail closed).
 */
function screenSizes(cfg) {
  const ladder = [...new Set(((cfg && cfg.SIZE_LADDER_USD) || []).map(Number).filter(finite))].sort((a, b) => a - b);
  if (!ladder.length) return [];
  const lo = ladder[0], hi = ladder[ladder.length - 1];
  const clamp = (x) => Math.min(hi, Math.max(lo, x));
  const explicit = Array.isArray(cfg.SCREEN_SIZES_USD) ? cfg.SCREEN_SIZES_USD.map(Number).filter(finite) : [];
  let out;
  if (explicit.length) out = [...new Set(explicit)].filter((x) => x >= lo && x <= hi).sort((a, b) => a - b).slice(0, MAX_SIZES);
  else {
    const top = finite(Number(cfg.SCREEN_SIZE_USD)) ? clamp(Number(cfg.SCREEN_SIZE_USD)) : hi;
    out = [lo, nearestRung(ladder.filter((r) => r <= top), Math.sqrt(lo * top)), top];
  }
  return [...new Set(out.filter(finite))].sort((a, b) => a - b);
}

/**
 * The screen amounts for one route in the borrowed asset's raw units, under the deployed contract's loan cap for that
 * asset (maxLoan, 2.11.1): an amount above the cap is replaced by the cap itself, exactly as the optimiser's ladder is
 * (a size the contract refuses is never screened). cap 0n → [] (the contract does not lend this asset: no quote spent).
 * cap undefined → every amount. Amounts ≤ 0 are dropped. Ascending and unique.
 */
function capAmounts(amounts, cap) {
  const xs = (amounts || []).filter((a) => typeof a === 'bigint' && a > 0n);
  if (cap === 0n) return [];
  const kept = cap === undefined || cap === null ? xs : [...xs.filter((a) => a <= cap), ...(xs.some((a) => a > cap) ? [cap] : [])];
  return [...new Set(kept)].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
}

/**
 * One route's screen from its evaluations at each size: [{ sizeUsd, netUsd, grossUsd, res }] (a failed quote is left
 * out by the caller). Dead at one size: gross below −DEAD_LOSS_PCT % of that size. The route is dead only when EVERY
 * evaluated size is dead (and at least one was evaluated). Ranked by the best netExpected across the sizes.
 * → null (nothing evaluated) | { dead, best, points, deadAt: [sizes dead], smallest: the point at the smallest size }
 */
function judge(points, deadLossPct = 5) {
  const pts = (points || []).filter((p) => p && Number.isFinite(p.netUsd) && Number.isFinite(p.grossUsd) && finite(p.sizeUsd)).sort((a, b) => a.sizeUsd - b.sizeUsd);
  if (!pts.length) return null;
  const pct = Number.isFinite(Number(deadLossPct)) ? Number(deadLossPct) : 5;
  const deadAt = pts.filter((p) => p.grossUsd < -(pct / 100) * p.sizeUsd).map((p) => p.sizeUsd);
  let best = pts[0];
  for (const p of pts) if (p.netUsd > best.netUsd) best = p;
  return { dead: deadAt.length === pts.length, best, points: pts, deadAt, smallest: pts[0] };
}

/**
 * The scan's report on the screen (measurement only): per screened size, how many routes had their best netExpected
 * there and how many were dead there; `rescued` = routes alive overall but dead at the largest size screened (the ones
 * the one-size screen would have thrown away); `smallOnly` = routes whose best netExpected is positive and sits below
 * the largest size. `judged` is the list of { judge result } per route (null entries skipped).
 */
function tally(judged, sizesUsd) {
  const top = sizesUsd && sizesUsd.length ? Math.max(...sizesUsd) : null;
  const bySize = (sizesUsd || []).map((s) => ({ sizeUsd: s, bestHere: 0, deadHere: 0 }));
  const at = new Map(bySize.map((b) => [b.sizeUsd, b]));
  let rescued = 0, smallOnly = 0;
  for (const j of judged || []) {
    if (!j) continue;
    if (!j.dead && at.has(j.best.sizeUsd)) at.get(j.best.sizeUsd).bestHere++;
    for (const s of j.deadAt) if (at.has(s)) at.get(s).deadHere++;
    if (!j.dead && top !== null && j.deadAt.includes(top)) rescued++;
    if (!j.dead && top !== null && j.best.sizeUsd < top && j.best.netUsd > 0) smallOnly++;
  }
  return { bySize, rescued, smallOnly };
}

module.exports = { MAX_SIZES, screenSizes, nearestRung, capAmounts, judge, tally };
