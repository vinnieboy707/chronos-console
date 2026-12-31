// PURPOSE: Lenders module or file in chronos-console.
'use strict';
// The flash lenders ChronosFlashArbV4 4.2.0 can borrow from, as one table the scanner sizes against
// (chronos-arb-contracts src/ChronosFlashArbV4.sol, enum Source, and docs/LENDERS.md on branch lenders/all-arbitrum).
//
//   source  id              lender argument          fee the contract repays
//   0       aave_v3         address(0) (fixed)       Aave's premium (5 bps), rounded up
//   1       balancer_v2     address(0) (fixed)       the Vault's collector fee (0 today); winding down, so tried last
//   2       morpho_blue     address(0) (fixed)       0
//   3       uniswap_v4      address(0) (fixed)       0; never under a V4 swap leg (unlock is not reentrant: NestedV4)
//   4       balancer_v3     balancerV3Vault()        0; only when the owner set the vault (0 = off)
//   5       v3_pool_flash   the pool                 ceil(amount × fee / 1e6), fee = the pool's tier in pips
//   6       v2_pair_flash   the pair                 ceil(amount × 10000 / (10000 − f)) − amount, f = v2FeeBps[factory]
//
// Sources 4–6 are named per call: executeFrom(source, lender, …). 0–3 go through execute(…) (or executeFrom with
// lender = address(0)). A pool or pair that lends cannot also be a leg of the same trade: it is locked while it lends.
// Pure: no chain, no clock. Liquidity comes in through `reads` (balanceOf at the lender, Aave's available liquidity,
// a pair's reserve), so tests feed stubbed numbers and production feeds the chain.

const ZERO = '0x0000000000000000000000000000000000000000';
const BALANCER_V3_VAULT = '0xba1333333333a1ba1108e8412f11850a5c319ba9'; // Arbitrum One, docs/LENDERS.md
const SOURCE = Object.freeze({ aave_v3: 0, balancer_v2: 1, morpho_blue: 2, uniswap_v4: 3, balancer_v3: 4, v3_pool_flash: 5, v2_pair_flash: 6 });
// When two lenders cost the same at a size, the lower rank wins: Aave stays the default on a tie, Balancer V2 goes last.
const RANK = Object.freeze({ aave_v3: 0, uniswap_v4: 1, morpho_blue: 2, balancer_v3: 3, v3_pool_flash: 4, v2_pair_flash: 5, balancer_v2: 6 });
// The venues whose pools or pairs V4 4.2.0 documents as lenders, and the factory lookup mode each needs on chain
// (_checkFlashPool: 0 = getPool by fee, 2 = Algebra poolByPair; mode 1, tick-spacing CL, has no flash support).
const POOL_LENDER_VENUES = Object.freeze({ uniswap_v3: 0, sushi_v3: 0, pancake_v3: 0, algebra_v1: 2 });
const PAIR_LENDER_VENUES = Object.freeze(new Set(['uniswap_v2', 'sushi_v2', 'pancake_v2']));

const lc = (a) => String(a || '').toLowerCase();
const ceilDiv = (a, b) => (a + b - 1n) / b;

/** true when the deployed contract has executeFrom and sources 4–6 (version 4.2.0 or later). */
function perCallLenders(contract) {
  if (!contract || contract.kind !== 3 || !contract.version) return false;
  const m = /^(\d+)\.(\d+)\./.exec(String(contract.version));
  return !!m && (Number(m[1]) > 4 || (Number(m[1]) === 4 && Number(m[2]) >= 2));
}

/** The fee the contract repays for `amount`, exactly as the lender computes it. */
function premium(l, amount) {
  const a = BigInt(amount);
  if (l.feeKind === 'pips') return ceilDiv(a * BigInt(l.feePips), 1000000n);
  if (l.feeKind === 'v2') { const f = BigInt(l.feeBps); return ceilDiv(a * 10000n, 10000n - f) - a; }
  return ceilDiv(a * BigInt(l.feeBps || 0), 10000n);
}

/** Can this lender lend `amount`? Aave with unknown liquidity is not clamped (the decision and the preflight check it).
 * A lender with flash loans off cannot, unless `anyState` (used only so the decision can name the refusal). */
function canLend(l, amount, anyState = false) {
  if (!anyState && l.flashEnabled === false) return false;
  if (l.available === null || l.available === undefined) return l.id === 'aave_v3';
  return BigInt(amount) <= l.available;
}

/**
 * The lenders the deployed contract can borrow `asset` from for this route, cheapest first at no particular size.
 * deps: { contract, premiumBps, aave: { available, flashEnabled }, altFlash, morphoFlash, v4Flash, balancerV3Flash,
 *         markets, states, v2Fees } — the same deps the scan runs on. `routeMarkets` are the route's own legs.
 * `poolBalance(market)` → BigInt|null|undefined: what a V3-style pool holds of `asset` (balanceOf at the pool).
 * Each entry: { id, source, lender, feeKind, feeBps, feePips?, available, vault?, market? }.
 */
function table({ asset, deps, routeMarkets = [], poolBalance = null }) {
  const a = lc(asset);
  const c = deps.contract || null;
  const flash = !!(c && (c.kind === 2 || c.kind === 3));
  const out = [];
  const aaveAvail = deps.aave ? deps.aave.available : null;
  // Aave is always listed; when it has flash loans off it is used only to report the refusal (pick() skips it first)
  out.push({ id: 'aave_v3', source: 0, lender: ZERO, feeKind: 'bps', feeBps: Number(deps.premiumBps), available: aaveAvail === undefined ? null : aaveAvail, flashEnabled: !deps.aave || deps.aave.flashEnabled !== false });
  if (!flash) return out; // a v1 contract borrows from Aave only
  const held = (l) => (l && l.available && typeof l.available.get === 'function' ? l.available.get(asset) ?? l.available.get(a) : undefined);
  const fixed = (l, id, match) => {
    const v = held(l);
    if (!l || !match || !(v > 0n)) return;
    out.push({ id, source: SOURCE[id], lender: ZERO, feeKind: 'bps', feeBps: Number(l.feeBps) || 0, available: v, vault: lc(l.vault) });
  };
  const hasV4Leg = routeMarkets.some((m) => m && m.kind === 'v4');
  fixed(deps.altFlash, 'balancer_v2', deps.altFlash && c.vault && lc(c.vault) === lc(deps.altFlash.vault));
  fixed(deps.morphoFlash, 'morpho_blue', deps.morphoFlash && c.morpho && lc(c.morpho) === lc(deps.morphoFlash.vault));
  if (!hasV4Leg) fixed(deps.v4Flash, 'uniswap_v4', deps.v4Flash && c.v4 && lc(c.v4) === lc(deps.v4Flash.vault));
  if (!perCallLenders(c)) return out;
  // 4: Balancer V3, only the vault the owner set on the contract
  const b3 = deps.balancerV3Flash;
  const v3v = held(b3);
  if (b3 && c.balancerV3Vault && lc(c.balancerV3Vault) === lc(b3.vault) && v3v > 0n) {
    out.push({ id: 'balancer_v3', source: 4, lender: lc(b3.vault), feeKind: 'bps', feeBps: 0, available: v3v, vault: lc(b3.vault) });
  }
  // 5 and 6: pools and pairs holding the asset, from a factory the contract allows as that kind, never a leg of this route
  const legAddrs = new Set(routeMarkets.map((m) => lc(m && m.address)).filter(Boolean));
  const fac = c.factories || {};
  // every market the snapshot found, not only those priced for routing: a pool lends on its balance, not its price
  for (const m of deps.allMarkets || deps.markets || []) {
    if (!m || !m.address || legAddrs.has(lc(m.address))) continue;
    if (!(m.pair || []).some((t) => lc(t) === a)) continue;
    const f = fac[lc(m.factory)];
    if (!f || !f.allowed) continue;
    if ((m.kind === 'v3' || m.kind === 'algebra') && m.venueId in POOL_LENDER_VENUES) {
      if (f.v2FeeBps !== 0 || f.lookup !== POOL_LENDER_VENUES[m.venueId]) continue;
      // the pool's flash fee: the V3 tier in pips; an Algebra pool's fee is read into its state when known, else skipped
      const st = deps.states ? deps.states.get(m.id) : null;
      const pips = m.kind === 'v3' ? Number(m.fee) : Number(m.flashFeePips ?? (st && st.fee));
      if (!Number.isInteger(pips) || pips < 0 || pips >= 1000000) continue;
      const bal = typeof poolBalance === 'function' ? poolBalance(m) : undefined;
      if (!(typeof bal === 'bigint' && bal > 0n)) continue;
      out.push({ id: 'v3_pool_flash', source: 5, lender: lc(m.address), feeKind: 'pips', feePips: pips, feeBps: pips / 100, available: bal, market: m.id, venue: m.venueId });
    } else if (m.kind === 'v2' && PAIR_LENDER_VENUES.has(m.venueId)) {
      const fee = Number(f.v2FeeBps); // what the contract repays with (_onV2Flash reads v2FeeBps[factory])
      if (!(fee > 0 && fee < 10000)) continue;
      const st = deps.states ? deps.states.get(m.id) : null;
      if (!st || !(st.r0 > 0n) || !(st.r1 > 0n)) continue;
      const t0 = lc(m.pair[0]) < lc(m.pair[1]) ? lc(m.pair[0]) : lc(m.pair[1]); // the pair orders tokens by address
      const reserve = a === t0 ? st.r0 : st.r1;
      if (!(reserve > 1n)) continue; // the pair refuses amountOut >= reserve
      out.push({ id: 'v2_pair_flash', source: 6, lender: lc(m.address), feeKind: 'v2', feeBps: fee, available: reserve - 1n, market: m.id, venue: m.venueId });
    }
  }
  return out;
}

/** The cheapest lender that can lend `amount`: least repaid at that size, then RANK (Aave on a tie), then the most liquid.
 * When no enabled lender can, Aave is returned with `disabled: true` if only its off switch stops it, so the decision
 * refuses the route by name instead of the route vanishing. Null when nobody holds the size. */
function pick(lenders, amount, anyState = false) {
  const a = BigInt(amount);
  let best = null; let bestFee = null;
  for (const l of lenders) {
    if (!canLend(l, a, anyState)) continue;
    const fee = premium(l, a);
    if (best === null || fee < bestFee || (fee === bestFee && (RANK[l.id] < RANK[best.id]
      || (RANK[l.id] === RANK[best.id] && (l.available ?? 0n) > (best.available ?? 0n))))) { best = l; bestFee = fee; }
  }
  if (best) return { lender: best, premium: bestFee, ...(anyState && best.flashEnabled === false ? { disabled: true } : {}) };
  return anyState ? null : pick(lenders.filter((l) => l.id === 'aave_v3'), a, true);
}

/** The most any listed lender can lend (null: no limit known, only when Aave's liquidity is unknown). */
function maxLendable(lenders) {
  let m = 0n;
  for (const l of lenders) {
    if (l.available === null || l.available === undefined) { if (l.id === 'aave_v3') return null; continue; }
    if (l.available > m) m = l.available;
  }
  return m;
}

/** V3-style pools that may lend `asset` and whose balance has to be read (cheapest tier first, at most `limit`). */
function poolsToRead({ asset, deps, limit = 6 }) {
  const a = lc(asset); const c = deps.contract || null;
  if (!perCallLenders(c)) return [];
  const fac = c.factories || {};
  return (deps.allMarkets || deps.markets || []).filter((m) => m && m.address && (m.kind === 'v3' || m.kind === 'algebra') && m.venueId in POOL_LENDER_VENUES
    && (m.pair || []).some((t) => lc(t) === a) && fac[lc(m.factory)] && fac[lc(m.factory)].allowed
    && fac[lc(m.factory)].v2FeeBps === 0 && fac[lc(m.factory)].lookup === POOL_LENDER_VENUES[m.venueId])
    .sort((x, y) => (Number(x.fee) || 0) - (Number(y.fee) || 0) || (x.id < y.id ? -1 : 1))
    .slice(0, Math.max(0, limit));
}

/** What the opportunity records for the executor: the source, the lender argument and the call that takes them. */
function describe(l, amount, fee) {
  return {
    provider: l.id, source: l.source, lender: l.lender, call: l.source > 3 ? 'executeFrom' : 'execute',
    feeBps: l.feeBps, ...(l.feePips !== undefined ? { feePips: l.feePips } : {}), premium: String(fee),
    available: l.available === null || l.available === undefined ? null : String(l.available),
    ...(l.vault ? { vault: l.vault } : {}), ...(l.market ? { market: l.market, venue: l.venue } : {}), amount: String(amount),
  };
}

module.exports = { ZERO, BALANCER_V3_VAULT, SOURCE, RANK, POOL_LENDER_VENUES, PAIR_LENDER_VENUES, perCallLenders, premium, canLend, table, pick, maxLendable, poolsToRead, describe };
