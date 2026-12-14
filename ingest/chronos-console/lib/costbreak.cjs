'use strict';
// Where a route's cost actually goes, in bps of the trade size. The scan used to print a flash-loan column that is
// usually 0 (a fee-free lender is chosen first) beside one impact figure, which read as if the loan fee were the
// barrier. It is not: the barrier is pool fees plus price impact. This turns every route into four named costs so the
// question "what has to fall for this to turn positive" has a number for an answer.
const BPS = 1e4;
const round = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 10 ** d) / 10 ** d);

/**
 * amountUsd/netUsd/gasUsd in USD for the optimised size; loanBps the chosen lender's fee; legs = [{ feeBps, impactBps }]
 * measured per leg (fee from a tiny probe's rate against the pool's marginal price, impact from the optimised size's
 * rate against that same probe, so the pool fee cancels out of the impact and the probe's own impact is negligible).
 *
 * The identity rawBps = netBps + totalBps is the point: rawBps is the price gap the pools offered before any cost, so
 * a route turns positive exactly when that gap exceeds totalBps — or when a cost falls by shortBps.
 */
function decompose({ amountUsd, netUsd, gasUsd, loanBps, legs = [] }) {
  const amount = Number(amountUsd);
  const util = Number.isFinite(amount) && amount > 0;
  const sum = (k) => legs.reduce((s, l) => s + (Number(l[k]) || 0), 0);
  const feeBps = sum('feeBps');
  // a leg whose pool fee is unknown is named as unknown, never counted as free: that would hide the very cost the
  // owner is looking for
  const unknown = legs.filter((l) => l && (l.feeBps === null || l.feeBps === undefined)).length;
  const impactBps = sum('impactBps');
  const loan = Number(loanBps) || 0;
  // an unpriced gas or net is unknown (null), never a substituted zero
  const fin = (x) => x !== null && x !== undefined && Number.isFinite(Number(x));
  const gasBps = util && fin(gasUsd) ? Number(gasUsd) / amount * BPS : null;
  const netBps = util && fin(netUsd) ? Number(netUsd) / amount * BPS : null;
  const totalBps = feeBps + impactBps + loan + (gasBps || 0);
  const rawBps = netBps === null ? null : netBps + totalBps;
  const parts = [
    { cost: 'pool fee', bps: feeBps, removable: false, how: 'trade a cheaper venue or a lower-fee tier' },
    { cost: 'price impact', bps: impactBps, removable: true, how: 'smaller size, or a pool with more depth' },
    { cost: 'flash loan', bps: loan, removable: true, how: 'a lender with a lower or zero fee' },
    { cost: 'gas', bps: gasBps || 0, removable: false, how: 'nothing here: it is cents at this size' },
  ].sort((a, b) => b.bps - a.bps);
  const mustFall = parts[0];
  return {
    amountUsd: round(amount, 2), netUsd: round(netUsd, 4),
    feeBps: round(feeBps), impactBps: round(impactBps), loanBps: round(loan), gasBps: round(gasBps, 3),
    totalBps: round(totalBps), netBps: round(netBps), rawBps: round(rawBps),
    shortBps: netBps === null ? null : round(-netBps), // how far below break-even, in bps of size
    feeKnown: legs.length > 0 && unknown === 0,
    unknownLegs: unknown,
    mustFall: { cost: mustFall.cost, bps: round(mustFall.bps), how: mustFall.how },
    parts: parts.map((p) => ({ cost: p.cost, bps: round(p.bps), removable: p.removable, how: p.how })),
    verdict: netBps === null ? null
      : (unknown ? `fee unknown on ${unknown} leg(s); ` : '') + (netBps >= 0 ? `positive: ${round(netBps)} bps after every cost`
      : `needs ${round(-netBps)} bps more: ${mustFall.cost} is the largest cost at ${round(mustFall.bps)} bps`),
  };
}

/**
 * How far a route still is from your floor, in bps of its own trade size: (floor − net) / size. Bps is the unit the
 * market moves in and it cancels the size: at $25 the fixed gas and the floor are ~20 bps each, so a dead stablecoin
 * triangle needs ~40 bps while a $5,000 route can need a fraction of one. Ranking by absolute net at the smallest size
 * hid exactly that, and put the triangle on top.
 */
function needBps(c, floorUsd) {
  const amount = Number(c && c.amountUsd), net = Number(c && c.netUsd);
  const floor = Number(floorUsd === undefined || floorUsd === null ? c && c.floorUsd : floorUsd);
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(net)) return null;
  return round(Math.max(0, (Number.isFinite(floor) ? floor : 0) - net) / amount * BPS, 2);
}

/** closest first: fewest bps still to close, then the larger dollar net, then the route key (a stable order) */
function rankClosest(cands, floorOf = (c) => c && c.floorUsd) {
  return (cands || []).map((c) => {
    const need = needBps(c, floorOf(c));
    return need === null ? c : { ...c, needBps: need };
  }).sort((a, b) => {
    const na = Number.isFinite(a.needBps) ? a.needBps : Infinity;
    const nb = Number.isFinite(b.needBps) ? b.needBps : Infinity;
    if (na !== nb) return na - nb;
    const x = Number(a.netUsd), y = Number(b.netUsd);
    if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return y - x;
    return String(a.key || a.buyOn || '') < String(b.key || b.buyOn || '') ? -1 : 1;
  });
}

module.exports = { decompose, needBps, rankClosest, BPS };
