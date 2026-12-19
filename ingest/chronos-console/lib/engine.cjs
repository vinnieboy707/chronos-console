'use strict';
// Pure math + decision logic. No network, no clock, no randomness: everything here is unit-tested.
// All token amounts are BigInt in token units. USD figures are Numbers for display and gating only.

const BPS = 10000n;
// the contract's zero address: a V3 swap leg is hookless by construction
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const ceilDiv = (a, b) => (a + b - 1n) / b;

/** Aave V3 flash-loan premium, rounded up like the pool does. */
function flashPremium(amount, premiumBps) { return ceilDiv(amount * BigInt(premiumBps), BPS); }

/** USD (Number) -> token units, using an Aave-oracle price with 8 decimals (USD per 1 token * 1e8). */
function usdToAsset(usd, price8, decimals) {
  const usd8 = BigInt(Math.round(usd * 1e8));
  return (usd8 * 10n ** BigInt(decimals)) / price8;
}
/** USD value (a Number) of `amount` raw units of an asset with `decimals`, at price8 = USD × 1e8. */
function assetToUsd(amount, price8, decimals) {
  return Number((amount * price8) / 10n ** BigInt(decimals)) / 1e8;
}

/** USD cost of one transaction at the current gas price. gasUnits is an assumption supplied by the caller. */
function gasCostUsd({ gasPriceWei, gasUnits, ethUsd }) {
  return (Number(gasPriceWei) * gasUnits / 1e18) * ethUsd;
}

/**
 * One cycle: borrow `amount`, swap through every leg in order, end in the borrowed asset. legs = [quoteFn(amountIn)].
 * Returns null if any quote fails. ins/outs are per leg; out1 = first leg's output, out2 = what comes back.
 */
async function evaluateCycle({ amount, legs, premiumBps, gasCostAsset, premiumFn = null }) {
  const ins = [], outs = [];
  let x = amount;
  for (const q of legs) {
    const o = await q(x);
    if (o === null || o === undefined || o <= 0n) return null;
    ins.push(x); outs.push(o); x = o;
  }
  // the lender's own fee at this size (lib/lenders.cjs premium: pips for a V3 pool, the V2 pair's repay formula), else bps
  const premium = premiumFn ? premiumFn(amount) : flashPremium(amount, premiumBps);
  const gross = x - amount;                    // before flash premium and gas
  const contractProfit = gross - premium;      // what the contract's own profit check sees (gas is paid in ETH)
  const net = contractProfit - gasCostAsset;   // real economics
  return { amount, ins, outs, out1: outs[0], out2: x, premium, gross, contractProfit, net };
}

/** One round trip: borrow `amount`, buy on market 1, sell on market 2 (a 2-leg cycle). */
async function evaluateRoundTrip({ amount, quoteBuy, quoteSell, premiumBps, gasCostAsset }) {
  return evaluateCycle({ amount, legs: [quoteBuy, quoteSell], premiumBps, gasCostAsset });
}

/**
 * Try every ladder size at once, then refine around the best: each round quotes 8 sizes in parallel (one network
 * round trip) and keeps the bracket around the best one, so the search needs few round trips. It stops once the
 * bracket is within 0.5% of the size (profit is flat near the best size). Never searches outside the ladder's smallest/largest size; never trusts a failed quote.
 */
async function optimizeSize(evalFn, ladderIn, iters, { points = 8 } = {}) {
  // sizes ascending and unique, whatever order they were written in
  const ladder = [...new Set(ladderIn.map((x) => x.toString()))].map((x) => BigInt(x)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (!ladder.length) return null;
  const pts = (await Promise.all(ladder.map((a) => evalFn(a)))).filter(Boolean);
  if (!pts.length) return null;
  let bi = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].net > pts[bi].net) bi = i;
  let best = pts[bi];
  // The ladder's smallest and largest sizes are the operator's size limits (from .env). Never search outside them.
  const minAmt = ladder[0];
  const maxAmt = ladder[ladder.length - 1];
  let lo = bi > 0 ? pts[bi - 1].amount : minAmt;
  let hi = bi < pts.length - 1 ? pts[bi + 1].amount : maxAmt;
  for (let i = 0; i < iters && hi - lo > 2n; i++) {
    if ((hi - lo) * 200n <= best.amount) break; // bracket within 0.5% of the size: profit is flat there, close enough
    const step = (hi - lo) / BigInt(points + 1);
    if (step === 0n) break;
    const xs = Array.from({ length: points }, (_, k) => lo + step * BigInt(k + 1));
    const rs = await Promise.all(xs.map((x) => evalFn(x)));
    let bk = -1;
    rs.forEach((r, k) => {
      if (!r) return;
      if (bk < 0 || r.net > rs[bk].net) bk = k;
      if (r.net > best.net) best = r;
    });
    if (bk < 0) break;
    lo = bk === 0 ? lo : xs[bk - 1];
    hi = bk === points - 1 ? hi : xs[bk + 1];
  }
  // Which limit the chosen size sits on, so a clipped search is visible: 'ladder-top' (a larger size was never tried;
  // a one-rung ladder counts as its top), 'ladder-bottom' (a smaller size was never tried), null (inside the ladder).
  // Refinement points are strictly between two rungs, so only a rung can sit on a bound. Measurement only.
  const sizeBound = best.amount === maxAmt ? 'ladder-top' : best.amount === minAmt ? 'ladder-bottom' : null;
  return { ...best, sizeBound };
}

/**
 * The largest size whose every leg stays within the impact cap, searched between `lo` (the ladder's smallest size) and
 * `hi` (a size that broke the cap). Measurement only: nothing here approves, sizes or sends a trade.
 * evalFn(size) → evaluateCycle result or null; impactsAt(result) → per-leg impact in bps (null = not measured).
 * Bisection, one quote of the route per round: at most rounds + 1 evaluations. A failed quote counts as over the cap,
 * so a size that could not be quoted is never reported. Assumes impact grows with size (true of a constant-product
 * pool and of a concentrated pool within one tick range); the answer is within (hi - lo) / 2^rounds below the boundary.
 * Returns { found: result|null, impacts, evals, rounds }.
 */
async function inCapSize(evalFn, impactsAt, lo, hi, capBps, rounds) {
  const within = (res) => {
    if (!res) return null;
    const imps = impactsAt(res);
    return Array.isArray(imps) && imps.length && imps.every((x) => x !== null && x !== undefined && x <= capBps) ? imps : null;
  };
  let evals = 0, used = 0;
  const ev = async (x) => { evals++; return evalFn(x); };
  if (!(lo > 0n) || !(hi > lo)) return { found: null, impacts: null, evals, rounds: used };
  const r0 = await ev(lo);
  const i0 = within(r0);
  if (!i0) return { found: null, impacts: null, evals, rounds: used }; // the smallest size already breaks the cap
  let good = { res: r0, imps: i0 };
  let a = lo, b = hi; // a: within the cap; b: over it (or not quotable)
  for (let k = 0; k < rounds && b - a > 1n; k++) {
    used++;
    const mid = a + (b - a) / 2n;
    const rm = await ev(mid);
    const im = within(rm);
    if (im) { good = { res: rm, imps: im }; a = mid; } else b = mid;
  }
  return { found: good.res, impacts: good.imps, evals, rounds: used };
}

/** Price impact of a leg versus a small probe, in bps (positive = worse than the probe price). */
function impactBps({ amountIn, amountOut, probeIn, probeOut }) {
  if (probeOut <= 0n || amountIn <= 0n || probeIn <= 0n) return null;
  // effective price = out/in. impact = 1 - (out/in) / (probeOut/probeIn)
  const num = amountOut * probeIn * BPS;
  const den = probeOut * amountIn;
  const ratioBps = num / den; // 10000 = same price as probe
  return Number(BPS - ratioBps);
}

/**
 * The profit floor for one route: the larger of MIN_NET_PROFIT_USD (your absolute minimum) and FLOOR_GAS_MULT × the
 * route's own gas cost (default 1.5: a trade must keep at least one and a half times what it pays in gas). FLOOR_GAS_MULT=0 keeps the
 * fixed floor. Competitors on Arbitrum keep $0.06–$1.50 a trade at ~$0.02 gas, so a fixed $0.35 skips most real wins.
 */
function floorUsd(cfg, gasUsd) {
  const min = Number(cfg.MIN_NET_PROFIT_USD); const mult = cfg.FLOOR_GAS_MULT === undefined || cfg.FLOOR_GAS_MULT === null ? 1.5 : Number(cfg.FLOOR_GAS_MULT);
  const byGas = Number.isFinite(gasUsd) && gasUsd > 0 && mult > 0 ? mult * gasUsd : 0;
  return Math.max(Number.isFinite(min) ? min : 0, byGas);
}

/**
 * Guardrails. This function only ever says yes or no; it never loosens a limit.
 * Every limit comes from cfg (which comes from .env).
 */
function decide({ cand, cfg, gasGwei, assetUsd, route, availableLiquidity, flashEnabled }) {
  const reasons = [];
  if (!flashEnabled) reasons.push('asset not flash-loanable on Aave right now');
  if (gasGwei > cfg.GAS_CEILING_GWEI) reasons.push(`STANDBY_GAS_WAIT: gas ${gasGwei.toFixed(4)} gwei > ceiling ${cfg.GAS_CEILING_GWEI}`);
  const ms = route.markets || [route.buy, route.sell];
  if (ms.some((m) => !m.executable)) reasons.push('NOT_EXECUTABLE: contract has no adapter for ' + [...new Set(ms.filter((m) => !m.executable).map((m) => m.venueId))].join(', '));
  // the adapter exists, the owner has just not allowlisted what it needs yet: a different problem, with its own fix
  const wait = ms.filter((m) => m.executable && m.routeReady === false);
  if (wait.length) reasons.push('AWAITING_ALLOWLIST: ' + wait.map((m) => `${m.venueId} (${(m.pending && m.pending.call) || 'owner allowlist'})`).join(', '));
  if (ms.length > (cfg.MAX_LEGS || 4)) reasons.push(`${ms.length} legs > contract MAX_LEGS ${cfg.MAX_LEGS || 4}`);
  const floor = floorUsd(cfg, cand.gasUsd);
  if (cand.netUsd < floor) reasons.push(`net $${cand.netUsd.toFixed(4)} below floor $${floor.toFixed(4)}`);
  const imps = cand.impacts || [cand.impact1, cand.impact2];
  if (imps.some((x) => x === null || x === undefined)) reasons.push('price impact could not be measured');
  else imps.forEach((x, i) => { if (x > cfg.MAX_SLIPPAGE_BPS) reasons.push(`leg ${i + 1} impact ${x} bps > cap ${cfg.MAX_SLIPPAGE_BPS}`); });
  if (availableLiquidity !== null && availableLiquidity !== undefined && cand.amount > availableLiquidity) reasons.push('amount exceeds Aave available liquidity');
  return { approved: reasons.length === 0, reasons };
}

/** SwapRouter02 for a venue, from venues.json (`router02`), or null. Markets built by lib/chain.cjs carry `router`
 * only, so a V4 contract's router leg looks the 7-field router up here. A bad venues.json throws (lib/venues.cjs). */
const _r02 = new Map();
function router02For(venueId) {
  if (!venueId) return null;
  const file = require('./venues.cjs').fileOf();
  if (!_r02.has(file)) _r02.set(file, new Map(require('./venues.cjs').loadList(file).filter((v) => v.router02).map((v) => [v.id, v.router02])));
  return _r02.get(file).get(venueId) || null;
}

/** Parameters for ChronosFlashArb.execute(asset, amount, minProfit, deadline, legs). Nothing here is sent. */
/**
 * The exact call for the deployed contract. v1 (contract.kind 1 or unknown): Aave loan, router legs, as before.
 * v2: `source` 0 = Aave, 1 = Balancer, 2 = Morpho Blue, 3 = Uniswap V4 (cand.premium is that source's fee); a Curve leg is
 * Dex.CurvePool (4) on an allowlisted pool, its coin indexes packed in `fee` as (i << 8) | j; each other leg is a direct pool/pair swap when the
 * contract allows that market's factory as that kind, otherwise the venue's router (contractinfo.legMode).
 * amountUsd: the loan's size in USD at the scan's price (assetToUsd). It is bookkeeping, never encoded on-chain: the
 * executor writes it as sizeUsd on the journal's sent and settled trade rows (READINESS R-ENG-3).
 */
function buildRunParams({ asset, tokenB, amount, cand, route, cfg, assetPrice8, decimals, nowSec, contract = null, source = 0, v2Fees = null, lender = null }) {
  const slip = BigInt(Math.floor(cfg.MAX_SLIPPAGE_BPS));
  const floorAsset = usdToAsset(floorUsd(cfg, cand.gasUsd), assetPrice8, decimals);
  let minProfit = (cand.contractProfit * BigInt(Math.floor(cfg.MIN_PROFIT_CAPTURE_BPS))) / BPS;
  if (minProfit < floorAsset) minProfit = floorAsset;
  if (minProfit > cand.contractProfit) minProfit = cand.contractProfit; // never ask for more than the quote shows
  if (minProfit <= 0n) minProfit = 1n; // the contract rejects 0
  // every leg's own floor; the last leg must at least repay the loan, the flash fee and minProfit
  const markets = route.markets || [route.buy, route.sell];
  const path = route.path || [asset, tokenB, asset];
  const outs = cand.outs || [cand.out1, cand.out2];
  const mustReturn = amount + cand.premium + minProfit;
  const v2 = !!(contract && contract.kind === 2);
  const v3 = !!(contract && contract.kind === 3);
  const { legMode } = require('./contractinfo.cjs');
  const legs = markets.map((m, i) => {
    let minOut = (outs[i] * (BPS - slip)) / BPS;
    if (i === markets.length - 1 && minOut < mustReturn) minOut = mustReturn;
    // V3 Leg is a fixed tuple: no router/factory/v2dex fields, and a V4 leg carries the pool's tick spacing and a zero
    // hook (the contract refuses a hook). Built exactly, not by adding fields to the v1 shape.
    if (v3) {
      const tokenOut = path[i + 1];
      if (m.kind === 'v4') {
        if (m.quoteOnly) throw new Error(`${m.id}: a quote-only V4 pool is never encoded as a leg (it is measured, not sent)`);
        if (!contract.v4) throw new Error(`${m.id}: this contract has no V4 PoolManager, so a V4 leg cannot be encoded`);
        const pm = String(m.poolManager || contract.v4).toLowerCase();
        if (pm !== String(contract.v4).toLowerCase()) throw new Error(`${m.id}: its PoolManager is not this contract's V4 (${contract.v4})`);
        if (m.hook && String(m.hook).toLowerCase() !== ZERO_ADDRESS) throw new Error(`${m.id}: a V4 pool with a hook cannot be encoded (hooks are not allowed on a V3 swap leg)`);
        if (!Number.isInteger(m.tickSpacing) || m.tickSpacing <= 0) throw new Error(`${m.id}: a V4 pool needs its tick spacing, and none was read`);
        return { dex: 5, target: pm, tokenOut, fee: m.fee || 0, tickSpacing: m.tickSpacing, hook: ZERO_ADDRESS, minOut: minOut.toString() }; // enum Dex { …, V4Pool }
      }
      const mode = legMode(contract, m);
      if (mode === 'none') throw new Error(`no way for your contract to trade on ${m.id}`);
      if (mode === 'curve') { const ci = m.coins.indexOf(path[i]), cj = m.coins.indexOf(tokenOut); return { dex: 4, target: m.address, tokenOut, fee: (ci << 8) | cj, tickSpacing: 0, hook: ZERO_ADDRESS, minOut: minOut.toString() }; }
      if (mode === 'pool') return { dex: 2, target: m.address, tokenOut, fee: m.kind === 'dromos' || m.kind === 'ramses' ? m.tickSpacing || 0 : m.fee || 0, tickSpacing: 0, hook: ZERO_ADDRESS, minOut: minOut.toString() };
      if (mode === 'pair') return { dex: 3, target: m.address, tokenOut, fee: v2Fees && Number.isFinite(v2Fees[m.venueId]) ? v2Fees[m.venueId] : m.fee || 0, tickSpacing: 0, hook: ZERO_ADDRESS, minOut: minOut.toString() };
      // a V3-style router leg. On ChronosFlashArbV4 (routerSplit) Dex 0 is SwapRouter02's 7-field call and Dex 6 the 8-field
      // call with a deadline that SwapRouter V1 and its forks (Pancake V3, Sushi V3) take, so the venue's router02 is used
      // when it lists one and its legacy router is sent as Dex 6 otherwise. On ChronosFlashArbV3, Dex 0 is the 8-field call.
      if (m.kind === 'v3' && contract.routerSplit) {
        const r02 = m.router02 || router02For(m.venueId);
        return r02
          ? { dex: 0, target: r02, tokenOut, fee: m.fee || 0, tickSpacing: 0, hook: ZERO_ADDRESS, minOut: minOut.toString() }
          : { dex: 6, target: m.router, tokenOut, fee: m.fee || 0, tickSpacing: 0, hook: ZERO_ADDRESS, minOut: minOut.toString() };
      }
      return { dex: m.kind === 'v3' ? 0 : 1, target: m.router, tokenOut, fee: m.fee || 0, tickSpacing: 0, hook: ZERO_ADDRESS, minOut: minOut.toString() };
    }
    const leg = { dex: m.kind === 'v3' ? 0 : 1, router: m.router, tokenOut: path[i + 1], fee: m.fee || 0, minOut: minOut.toString() }; // enum Dex { UniV3, UniV2 } in v1
    if (v2) {
      leg.kind = m.kind; // for the shadow preflight's venue-specific checks; never encoded on chain
      const mode = legMode(contract, m); // v2 enum Dex { UniV3Router, UniV2Router, V3Pool, V2Pair }
      if (mode === 'curve') { const ci = m.coins.indexOf(path[i]), cj = m.coins.indexOf(path[i + 1]); Object.assign(leg, { v2dex: 4, target: m.address, fee: (ci << 8) | cj }); }
      else if (mode === 'none') throw new Error(`no way for your contract to trade on ${m.id}`); // never sent: decide() refuses such routes first
      // pool-direct on a CL venue (dromos/ramses): the leg fee carries the tick spacing (v3Lookup mode 1)
      else if (mode === 'pool' && (m.kind === 'dromos' || m.kind === 'ramses')) Object.assign(leg, { v2dex: 2, target: m.address, factory: m.factory, fee: m.tickSpacing || 0 });
      // a direct V2 pair carries the scanner's measured fee so preflight can compare it with the owner's setting
      else if (mode === 'pair') Object.assign(leg, { v2dex: 3, target: m.address, factory: m.factory, fee: v2Fees && Number.isFinite(v2Fees[m.venueId]) ? v2Fees[m.venueId] : (m.fee || 0) });
      else Object.assign(leg, mode === 'pool' ? { v2dex: 2, target: m.address, factory: m.factory } : { v2dex: leg.dex, target: m.router });
    }
    return leg;
  });
  const out = { asset, amount: amount.toString(), minProfit: minProfit.toString(), deadline: nowSec + cfg.DEADLINE_SECONDS, legs, amountUsd: assetToUsd(amount, assetPrice8, decimals) };
  if (v2) Object.assign(out, { v: 2, source });
  // V4 4.2.0: sources 4–6 (Balancer V3, a V3 pool, a V2 pair) name their lender per call through executeFrom; 0–3 pass
  // address(0). A per-call source without a lender address is never built: the contract would revert BadSource.
  if (v3) {
    const named = Number(source) > 3;
    if (named && !(lender && /^0x[0-9a-fA-F]{40}$/.test(String(lender)) && String(lender) !== ZERO_ADDRESS)) throw new Error(`source ${source} is named per call and needs its lender's address`);
    Object.assign(out, { v: 3, source, lender: named ? String(lender) : ZERO_ADDRESS, call: named ? 'executeFrom' : 'execute' });
  }
  return out;
}

module.exports = { BPS, floorUsd, flashPremium, usdToAsset, assetToUsd, gasCostUsd, evaluateCycle, evaluateRoundTrip, optimizeSize, inCapSize, impactBps, decide, buildRunParams };
