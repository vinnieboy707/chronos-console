// PURPOSE: Liqpolicy module or file in chronos-console.
'use strict';
// LIQPOLICY — the contested-liquidation policy: every parameter and its bounds, the arithmetic of a bid, and the honest
// ceiling. Two rules hold without exception:
//   * no parameter set wins a contested liquidation every time. The winner is decided by latency, by the auction bid and
//     by block ordering against searchers this install does not control, so the module states GUARANTEE = 'none' and
//     names what cannot be controlled instead of promising a number it cannot keep.
//   * a value outside its bound is refused and named, never silently accepted, and a bid that cannot keep the policy's
//     floor is refused with the arithmetic that shows why.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

// Aave V3's own rules, already relied on elsewhere in this console: the close factor is 50% of the debt, and 100% when
// the health factor is below 0.95. The liquidation bonus is per asset (5% to 10% on the Arbitrum reserves this console
// reads), which is why the policy states a minimum bonus rather than assuming one.
const CLOSE_FACTOR_BPS = 5000;
const CLOSE_FACTOR_FULL_BELOW_HF = 0.95;
const FULL_CLOSE_FACTOR_BPS = 10000;

const POLICY = [
  { key: 'LIQ_WATCH_HF', def: 1.02, min: 1, max: 1.2, what: 'health factor at which an account enters the watch list; below 1 the protocol allows a liquidation', from: 'Aave V3 health factor' },
  { key: 'LIQ_CLOSE_FACTOR_BPS', def: 5000, min: 1000, max: 10000, int: true, what: 'largest share of the debt one call may repay; the protocol caps it at 50%, and at 100% below health factor 0.95', from: 'Aave V3 close factor' },
  { key: 'LIQ_MIN_BONUS_BPS', def: 500, min: 0, max: 2000, int: true, what: 'smallest liquidation bonus worth competing for, in bps of the debt repaid', from: 'the low end of the bonus on the Arbitrum reserves this console reads' },
  { key: 'LIQ_MAX_BID_SHARE_BPS', def: 6000, min: 0, max: 9000, int: true, what: 'largest share of the gross bonus this install will bid away in the auction; the rest is what a win is worth', from: 'the same reasoning as EXEC_TIP_SHARE_BPS, which keeps 10% of the surplus' },
  { key: 'LIQ_PRIORITY_MULT_BPS', def: 12500, min: 10000, max: 50000, int: true, what: 'priority fee as a multiple of the base fee when competing outside the auction', from: 'lib/execpolicy.cjs paces priority against the surplus rather than a fixed number' },
  { key: 'LIQ_MAX_PRIORITY_GWEI', def: 2, min: 0.01, max: 50, what: 'absolute ceiling on the priority fee; a bid above this is a race you should lose', from: 'Arbitrum fee levels measured by lib/gas.cjs' },
  { key: 'LIQ_DEADLINE_BLOCKS', def: 2, min: 1, max: 20, int: true, what: 'blocks after the head in which the call must land, so a stale quote cannot execute later at a worse price', from: 'the deadline the encoder already sets on every execution call' },
  { key: 'LIQ_MIN_KEPT_USD', def: 0.5, min: 0, max: 100, what: 'kept profit under which the attempt is refused before it is sent', from: 'the $1 net per event the liquidation research treats as the build gate, halved for one attempt' },
  { key: 'LIQ_MAX_GAS_USD', def: 1, min: 0.05, max: 50, what: 'gas one attempt may cost, including the priority bid; a revert must stay inside it', from: 'MAX_DAILY_GAS_USD divided across the attempts a day allows' },
  { key: 'LIQ_COOLDOWN_SEC', def: 60, min: 0, max: 3600, int: true, what: 'wait before bidding on the same (user, asset) pair again', from: 'EXEC_ROUTE_COOLDOWN_SEC, for the same reason' },
  { key: 'LIQ_VENUE', def: 'svr-then-public', oneOf: ['svr', 'svr-then-public', 'public'], what: 'svr: the Chainlink SVR/Atlas auction only; svr-then-public: the auction first, then the public mempool; public: no auction', from: 'lib/liquidations.cjs measures the Atlas auction on Arbitrum and Base' },
];

const GUARANTEE = 'none';
const CEILING = {
  guarantee: GUARANTEE,
  sentence: 'No parameter set wins a contested liquidation every time: the winner is decided by latency, by the auction bid and by block ordering against searchers this install does not control, so this policy refuses to promise a rate and reports what it can measure instead.',
  uncontrollable: [
    'the latency from seeing the event to the transaction reaching the sequencer',
    'the bids of other searchers in the same auction round',
    'the order in which the sequencer includes competing transactions',
    'the liquidation bonus the asset pays, which the protocol sets and not this console',
    'whether the protocol allows a full close at this health factor',
  ],
  controllable: [
    'whether to compete at all (minimum bonus, minimum kept profit, gas ceiling)',
    'how much of the bonus to bid away, as a share, never more than the policy allows',
    'the deadline in blocks, so a stale quote cannot land later',
    'the cooldown, so one loss is not followed by the same loss again',
    'the record: every attempt and its arithmetic, so the win rate is measured rather than assumed',
  ],
};

/** read the policy from a getter; an out-of-bounds value falls back to the default and is named */
function read(get) {
  const p = {}; const problems = [];
  for (const s of POLICY) {
    const raw = get(s.key);
    if (raw === undefined || raw === null || String(raw).trim() === '') { p[s.key] = s.def; continue; }
    const v = String(raw).trim();
    if (s.oneOf) {
      if (s.oneOf.includes(v)) p[s.key] = v;
      else { p[s.key] = s.def; problems.push(`${s.key}=${v} is not one of ${s.oneOf.join('/')}; using ${s.def}`); }
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || n < s.min || n > s.max || (s.int && !Number.isInteger(n))) {
      p[s.key] = s.def; problems.push(`${s.key}=${v} outside ${s.min}–${s.max}; using ${s.def}`);
      continue;
    }
    p[s.key] = n;
  }
  return { policy: p, problems };
}

/** the share of the debt Aave permits this call to repay, with the rule named */
function closeFactor({ healthFactor } = {}) {
  const hf = Number(healthFactor);
  if (!Number.isFinite(hf) || hf < 0) throw new Error('liqpolicy: healthFactor must be a number at or above 0');
  if (hf < CLOSE_FACTOR_FULL_BELOW_HF) return { bps: FULL_CLOSE_FACTOR_BPS, rule: `Aave V3: a full close below health factor ${CLOSE_FACTOR_FULL_BELOW_HF}` };
  return { bps: CLOSE_FACTOR_BPS, rule: 'Aave V3: half the debt otherwise' };
}

const usd = (v) => Math.round(v * 100) / 100;

/**
 * The bid for one contested liquidation. grossBonusUsd is the collateral seized minus the debt repaid, before gas.
 * The priority fee is what is left of the bonus share after the base fee, never above the ceiling and never more than
 * LIQ_MAX_BID_SHARE_BPS of the bonus. Everything is returned, so a refusal shows its arithmetic.
 */
function bid({ grossBonusUsd, gasUnits, baseFeeGwei, ethUsd, policy } = {}) {
  const p = policy || read(() => undefined).policy;
  const bonus = Number(grossBonusUsd);
  const gas = Number(gasUnits);
  const base = Number(baseFeeGwei);
  const eth = Number(ethUsd);
  if (!Number.isFinite(gas) || gas <= 0) throw new Error('liqpolicy: gasUnits must be a positive number');
  if (!Number.isFinite(base) || base < 0) throw new Error('liqpolicy: baseFeeGwei must be zero or more');
  if (!Number.isFinite(eth) || eth <= 0) throw new Error('liqpolicy: ethUsd must be a positive number');
  const refuse = (why) => ({
    verdict: 'no-go', why, grossBonusUsd: usd(Number.isFinite(bonus) ? bonus : 0), maxBidUsd: 0,
    baseFeeUsd: 0, priorityUsd: 0, priorityGwei: 0, gasUsd: 0, keptUsd: 0,
  });
  if (!Number.isFinite(bonus) || bonus <= 0) return refuse('no positive gross bonus: there is nothing to bid for');
  const usdPerGwei = 1e-9 * eth; // USD per gwei for one gas unit
  const baseUsd = gas * base * usdPerGwei;
  const capUsd = gas * p.LIQ_MAX_PRIORITY_GWEI * usdPerGwei;
  const shareUsd = (bonus * p.LIQ_MAX_BID_SHARE_BPS) / 10000;
  // three ceilings at once: the absolute cap, the share of the bonus, and what keeps total gas inside LIQ_MAX_GAS_USD.
  // The last one is what stops a large bonus from justifying a gas bill no single attempt should ever carry.
  const ceilingBudget = Math.max(0, p.LIQ_MAX_GAS_USD - baseUsd);
  const priorityUsd = Math.max(0, Math.min(capUsd, shareUsd - baseUsd, ceilingBudget));
  const gasUsd = baseUsd + priorityUsd;
  const keptUsd = bonus - gasUsd;
  const priorityGwei = gas > 0 ? priorityUsd / (gas * usdPerGwei) : 0;
  const out = {
    verdict: 'go', why: '', grossBonusUsd: usd(bonus), maxBidUsd: usd(shareUsd),
    baseFeeUsd: usd(baseUsd), priorityUsd: usd(priorityUsd), priorityGwei: Math.round(priorityGwei * 10000) / 10000,
    gasUsd: usd(gasUsd), keptUsd: usd(keptUsd),
  };
  if (gasUsd > p.LIQ_MAX_GAS_USD) return { ...out, verdict: 'no-go', why: `gas $${usd(gasUsd)} is over the policy ceiling $${p.LIQ_MAX_GAS_USD}` };
  if (keptUsd < p.LIQ_MIN_KEPT_USD) return { ...out, verdict: 'no-go', why: `kept $${usd(keptUsd)} is under the floor $${p.LIQ_MIN_KEPT_USD}` };
  out.why = `kept $${usd(keptUsd)} of a $${usd(bonus)} bonus, bidding $${usd(priorityUsd)} of priority`;
  return out;
}

/**
 * Can this install execute a liquidation at all through the shipped contract? Answered from the contract source, not
 * from hope: the V3 contract trades between allowlisted venues and has no path that calls Aave's liquidationCall, so a
 * policy can be written today and nothing can be executed until the contract gains that leg.
 */
function feasibility() {
  const rel = 'ingest/chronos-console/contracts/v3/ChronosFlashArbV3.sol';
  const file = path.join(ROOT, 'contracts', 'v3', 'ChronosFlashArbV3.sol');
  let src = '';
  try { src = fs.readFileSync(file, 'utf8'); }
  catch (e) { return { canExecute: false, why: `cannot read ${rel}: ${e.message}`, needs: 'the contract source', file: rel }; }
  if (/liquidationCall\s*\(/.test(src)) {
    return { canExecute: true, why: 'the contract has a path that calls liquidationCall', needs: null, file: rel };
  }
  return {
    canExecute: false,
    why: 'the shipped contract has no liquidation entrypoint: its legs swap between allowlisted venues and never call the lending pool, so a policy alone cannot win an event',
    needs: 'a liquidation leg behind the operator check: Aave Pool.liquidationCall(collateral, debt, user, amount, false) with the seized asset returned to the contract before the flash loan is repaid',
    file: rel,
  };
}

function ceiling() { return { ...CEILING }; }

function lines(result = {}) {
  const p = result.policy || read(() => undefined).policy;
  const out = ['CONTESTED LIQUIDATIONS — policy, arithmetic and ceiling', ''];
  out.push(`  guarantee: ${GUARANTEE} — ${CEILING.sentence}`);
  out.push('');
  out.push('  parameter                  value      bounds');
  for (const s of POLICY) out.push(`  ${s.key.padEnd(26)} ${String(p[s.key]).padEnd(10)} ${s.oneOf ? s.oneOf.join('/') : `${s.min}–${s.max}`}`);
  if (result.bid) {
    const b = result.bid;
    out.push('', `  worked bid: bonus $${b.grossBonusUsd} · base $${b.baseFeeUsd} · bid $${b.priorityUsd} (${b.priorityGwei} gwei) · kept $${b.keptUsd} · ${b.verdict}${b.why ? ` — ${b.why}` : ''}`);
  }
  const f = feasibility();
  out.push('', `  feasibility: ${f.canExecute ? 'the contract can execute a liquidation call' : 'CANNOT EXECUTE'} — ${f.why}`);
  if (!f.canExecute) out.push(`  needs: ${f.needs}`, `  file:  ${f.file}`);
  out.push('', '  what cannot be controlled:');
  for (const u of CEILING.uncontrollable) out.push(`    · ${u}`);
  return out;
}

module.exports = { POLICY, read, bid, closeFactor, feasibility, ceiling, lines, GUARANTEE, CEILING, CLOSE_FACTOR_BPS, FULL_CLOSE_FACTOR_BPS, CLOSE_FACTOR_FULL_BELOW_HF };
