// PURPOSE: Solpolicy module or file in chronos-console.
'use strict';
// The policy a Solana route must pass before anyone may act on it, and the measurement each number comes from.
//
// A route can be a real profit and still be unusable: it can clear 20 bps and be inside the slippage its own quote
// allows, it can need a size the pool cannot absorb, or it can rest on one quote per venue that a second look would
// not repeat. So "cleared its fees" (a measurement) and "actionable" (a policy decision) are two different answers,
// and this file owns the second one. Nothing here measures anything: every parameter below is tied to a run whose
// result is named in EVIDENCE, and a route that fails a rule is reported with that rule's name, never quietly dropped.
//
// Read-only: judge() is pure and reads nothing, sends nothing and holds no key.

const POLICY = Object.freeze({
  version: 1,
  // A route is a spread between two places: one pool is fee capture, not arbitrage.
  minLegs: 2,
  // Each quote guarantees its minimum output 50 bps below the quoted amount, and a route has two legs, so a route that
  // clears less than 100 bps is profitable only inside the band it already agreed to lose.
  minNetBps: 100,
  // Gas must not be a large share of the take. The old-block sample's median winner kept $0.05 against $0.02 of gas.
  minNetToFeeRatio: 3,
  // One leg's quoted price impact at the tested size. Above this the pool is too thin for the size, not mispriced.
  maxLegImpactBps: 100,
  // The largest size the measurements support acting on at all.
  maxSizeUsd: 1000,
  // One quote per venue is one look. A moment must repeat in the next round before it is treated as a gap.
  minRounds: 2,
});

// What each parameter was measured from. Kept beside the value so a reader can audit the number, not the prose.
const EVIDENCE = Object.freeze({
  minLegs: 'old-block sample: 222 of 582 studied trades (38.1%) moved funds through one pool only — fee capture, not a spread',
  minNetBps: 'the scan\'s own quotes: each sets its minimum output 50 bps (0.50%) below the quoted amount, and a route has two legs',
  minNetToFeeRatio: 'old-block sample: 582 trades, 227 winners, median winner kept $0.05 against $0.02 gas (gas 51% of the take); the lesson list asks for 3× gas',
  maxLegImpactBps: 'runs at 100/1,000/10,000 USD on 2026-12-13: largest leg impact was 47/66/291 bps; the routes at 254–291 bps lost 234–274 bps',
  maxSizeUsd: 'same runs: at 10,000 USD the best net fell to −13.82 bps and four routes lost 2.3–2.7% to price impact',
  minRounds: 'each round quotes a venue once, so one round cannot prove the two prices existed at the same moment',
});

// Where each rule is enforced. "scan" is this console's row gate; "contract" is a check the shipped V3 makes on chain.
// A rule with no contract entry is not enforceable there: a contract never sees a quote, so it cannot check impact,
// venue fee or a repeat, and pretending otherwise would be a control that does not exist.
const ENFORCEMENT = Object.freeze({
  minLegs: 'contract: ChronosFlashArbV3.execute reverts BadLegs() when legs < 2 or > MAX_LEGS (5); encode.build refuses first',
  minNetBps: 'scan: judge() marks the row; contract: execute reverts Unprofitable(endBalance, required) when the take is under minProfit',
  minNetToFeeRatio: 'scan: judge() marks the row (no contract equivalent: gas is paid by the transaction, not by the loan)',
  maxLegImpactBps: 'scan: judge() marks the row (a contract cannot see a quote)',
  maxSizeUsd: 'scan: judge() marks the row; the contract has an owner-set per-asset loan cap',
  minRounds: 'watch: a route is re-judged with the rounds that showed it (a contract cannot see the previous block\'s quote)',
});

const r2 = (n) => Math.round(n * 100) / 100;

/**
 * Judge one measured row. Pure. Returns every rule it fails, the first of which is the headline reason; an empty list
 * means the row may be acted on. `rounds` is how many rounds have shown this route (1 for a single scan).
 */
function judge(row, { policy = POLICY, rounds = 1 } = {}) {
  const blocks = [];
  const add = (rule, detail) => blocks.push({ rule, detail });
  if (!row || row.status !== 'OK') return { actionable: false, blocks: [{ rule: 'not-measured', detail: (row && row.why) || 'the route was not measured' }] };
  if (row.netBps === null || row.netBps === undefined) add('unmeasured', 'the chained quotes returned no net');
  if (row.feesBps === null || row.feesBps === undefined) add('fees-unmeasured', 'a venue fee was not measured, so the net cannot be checked against it');
  if (row.sizeUsd > policy.maxSizeUsd) add('size-above-measured-depth', `${row.sizeUsd} USD is above the ${policy.maxSizeUsd} USD the runs support (at 10,000 USD four routes lost 2.3–2.7% to impact)`);
  if (row.legImpactBps !== null && row.legImpactBps !== undefined && row.legImpactBps > policy.maxLegImpactBps) add('impact-above-cap', `one leg moved the price ${r2(row.legImpactBps)} bps, above ${policy.maxLegImpactBps} bps: too thin for this size`);
  if (Number.isFinite(row.netBps) && row.netBps < policy.minNetBps) add('net-below-floor', `net ${r2(row.netBps)} bps is below the ${policy.minNetBps} bps floor (two legs × the 50 bps slippage a quote allows)`);
  if (Number.isFinite(row.netBps) && Number.isFinite(row.feesBps) && row.feesBps >= 0 && row.netBps < policy.minNetToFeeRatio * row.feesBps) {
    add('gas-share', `net ${r2(row.netBps)} bps is under ${policy.minNetToFeeRatio}× its ${r2(row.feesBps)} bps of fees`);
  }
  if (rounds < policy.minRounds) add('one-round-only', `seen in ${rounds} round(s); the policy needs ${policy.minRounds} before a gap is not a single stale quote`);
  return { actionable: blocks.length === 0, blocks };
}

/** Counts for a scan or a watch report: how many rows were measured, cleared, and passed the policy. */
function summary(rows = []) {
  const ok = rows.filter((r) => r && r.status === 'OK');
  return {
    tested: rows.length, measured: ok.length,
    cleared: ok.filter((r) => r.netBps > 0).length,
    actionable: rows.filter((r) => r && r.actionable === true).length,
  };
}

/** The policy as terminal lines, with the evidence that set each value. */
function explain(policy = POLICY) {
  const out = ['policy (a route may be acted on only when it passes every rule):'];
  for (const k of ['minLegs', 'minNetBps', 'minNetToFeeRatio', 'maxLegImpactBps', 'maxSizeUsd', 'minRounds']) {
    out.push(`  ${k} = ${policy[k]} — ${EVIDENCE[k]}`);
  }
  out.push('', 'where each rule is enforced:');
  for (const k of ['minLegs', 'minNetBps', 'minNetToFeeRatio', 'maxLegImpactBps', 'maxSizeUsd', 'minRounds']) out.push(`  ${k} — ${ENFORCEMENT[k]}`);
  return out;
}

module.exports = { POLICY, EVIDENCE, ENFORCEMENT, judge, summary, explain };
