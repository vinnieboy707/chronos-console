// PURPOSE: Gates module or file in chronos-console.
'use strict';
// Two gates and one signal, from the flash-loan study (docs/EDGE-EVIDENCE.md).
//
// 1. The cost bar. A route has to clear its own costs before it is worth ranking: gas, the flash premium and the
//    slippage it will really pay, all as basis points of the size it borrows. The study measured the bar at 6.1 bps
//    median and 47 bps at p90 for $10-100 sizes, against a median venue divergence of 4.4 bps. Divergence alone did
//    not separate winners from controls (49% vs 43% at 5 bps, and 0.94x - backwards - at 25 bps); cost per notional
//    did. So this is a gate, not a ranking weight: a route that cannot pay for itself is rejected before it is ranked.
//
// 2. Venue coverage. 60% of the real attempts in the study used a venue the contract cannot execute. A route with one
//    such leg is not a route: it is a price. It is reported, never ranked.
//
// 3. The stale-thin-pair signal (read-only). The one pattern the study rewarded: a thin pool whose price has moved,
//    with no competing trade in the same block to take it back, and enough edge left after the cost bar. LSETH paid
//    three times at about $86. This never approves anything; it flags where to look.
//
// Pure functions: no network, no clock. Every number is tested in test/gates.test.cjs.

const BPS = 10000;

/** What a route must earn, in bps of the notional, to break even: gas + flash premium + slippage allowance. */
function costBarBps({ gasUsd, premiumBps = 0, slippageBps = 0, notionalUsd }) {
  const notional = Number(notionalUsd);
  const gas = Number(gasUsd);
  const premium = Number(premiumBps);
  const slip = Number(slippageBps);
  if (!(notional > 0) || !Number.isFinite(gas) || gas < 0) return null;
  const gasBps = (gas / notional) * BPS;
  return gasBps + (Number.isFinite(premium) ? premium : 0) + (Number.isFinite(slip) ? slip : 0);
}

/** Does this route's gross edge clear its own cost bar? An unknown edge or size never passes. */
function clearsCostBar({ edgeBps, gasUsd, premiumBps = 0, slippageBps = 0, notionalUsd }) {
  const bar = costBarBps({ gasUsd, premiumBps, slippageBps, notionalUsd });
  const edge = Number(edgeBps);
  if (bar === null) return { ok: false, bar: null, edgeBps: null, why: 'no size to price the bar against' };
  if (!Number.isFinite(edge)) return { ok: false, bar, edgeBps: null, why: 'no edge measured' };
  return edge >= bar
    ? { ok: true, bar, edgeBps: edge, why: `edge ${round(edge)} bps clears the ${round(bar)} bps cost bar` }
    : { ok: false, bar, edgeBps: edge, why: `edge ${round(edge)} bps under the ${round(bar)} bps cost bar` };
}

/** How much of a route the deployed contract can actually trade: every leg must be sendable, not just priced. */
function venueCoverage(markets, ready) {
  const ms = (markets || []).filter(Boolean);
  const flags = ms.map((m) => !!ready(m));
  const missing = ms.filter((m, i) => !flags[i]).map((m) => m.venueId || m.id || 'unknown');
  return {
    ok: flags.length > 0 && flags.every(Boolean),
    legs: flags.length,
    sendable: flags.filter(Boolean).length,
    missing: [...new Set(missing)],
  };
}

/**
 * The stale-thin signal. Fires only when all four hold:
 *   the pool is thin, its price moved, nothing else traded that pair in the same block, and the edge left after the
 *   cost bar is positive. `competing` is the count of other pools of the same pair that traded in the block.
 */
function staleThinSignal({ depthUsd, movedBps, competing = 0, edgeBps, costBarBps: bar, minDepthUsd = 20000, minMoveBps = 10 }) {
  const depth = Number(depthUsd);
  const move = Number(movedBps);
  const edge = Number(edgeBps);
  const b = Number(bar);
  const out = { fire: false, why: [] };
  if (!Number.isFinite(depth) || depth <= 0) { out.why.push('depth unknown'); return out; }
  if (!(depth <= minDepthUsd)) out.why.push(`not thin ($${round(depth)} > $${round(minDepthUsd)})`);
  if (!(Math.abs(move) >= minMoveBps)) out.why.push(`price did not move (${round(move)} bps < ${minMoveBps})`);
  if (!(Number(competing) === 0)) out.why.push(`${competing} competing pool(s) traded the pair in the block`);
  if (!Number.isFinite(edge) || !Number.isFinite(b) || edge < b) out.why.push(`edge ${Number.isFinite(edge) ? round(edge) : '?'} bps does not clear the bar ${Number.isFinite(b) ? round(b) : '?'} bps`);
  out.fire = out.why.length === 0;
  return out;
}

function round(x) { return Math.round(Number(x) * 100) / 100; }

module.exports = { BPS, costBarBps, clearsCostBar, venueCoverage, staleThinSignal };
