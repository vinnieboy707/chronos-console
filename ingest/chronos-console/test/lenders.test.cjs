// PURPOSE: Lenders.test module or file in chronos-console.
'use strict';
// The scanner borrows from every lender ChronosFlashArbV4 4.2.0 supports (lib/lenders.cjs) and sizes each route
// against the chosen lender's liquidity and fee: Aave, Balancer V2, Morpho Blue, Uniswap V4, and the three named per call
// through executeFrom — Balancer V3, a V3-style pool, a V2 pair. Chain reads are stubbed here (fakeLenderReads); the real
// counterpart is `chronos verify-real flash-lenders`, which feeds the same table from Arbitrum One (test/counterparts.json).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const LN = require('../lib/lenders.cjs');
const E = require('../lib/engine.cjs');
const { runScan } = require('../lib/scan.cjs');

const A = '0x' + 'aa'.repeat(20), B = '0x' + 'bb'.repeat(20), C = '0x' + 'cc'.repeat(20);
const F3 = '0x' + '31'.repeat(20), F2 = '0x' + '21'.repeat(20), FA = '0x' + '41'.repeat(20);
const POOL = '0x' + 'd3'.repeat(20), PAIR = '0x' + 'd2'.repeat(20), ALG = '0x' + 'd4'.repeat(20);
const VAULT3 = LN.BALANCER_V3_VAULT;

/** balanceOf(token, holder) from a table — the stand-in for the scan-block batcher's balanceOf in lib/live.cjs */
function fakeLenderReads(balances) {
  const calls = [];
  const fn = async (token, holder) => { calls.push([token, holder]); const v = balances[`${String(holder).toLowerCase()}|${String(token).toLowerCase()}`]; return v === undefined ? null : v; };
  fn.calls = calls;
  return fn;
}

const c42 = (extra = {}) => ({ kind: 3, version: '4.2.0', routerSplit: true, maxLegs: 5, vault: null, morpho: null, v4: null,
  factories: { [F3]: { allowed: true, v2FeeBps: 0, lookup: 0 }, [F2]: { allowed: true, v2FeeBps: 30, lookup: 0 }, [FA]: { allowed: true, v2FeeBps: 0, lookup: 2 } }, ...extra });
const poolM = { id: 'q1', venueId: 'uniswap_v3', kind: 'v3', fee: 500, factory: F3, address: POOL, pair: [A, C] };
const pairM = { id: 'p3', venueId: 'uniswap_v2', kind: 'v2', fee: 0, factory: F2, address: PAIR, pair: [A, C] };
const algM = { id: 'g1', venueId: 'algebra_v1', kind: 'algebra', factory: FA, address: ALG, pair: [A, C] };
const big = 10n ** 30n;

test('the contract repays exactly these fees: Aave and V3 pools rounded up, a V2 pair by its k formula', () => {
  assert.strictEqual(LN.premium({ feeKind: 'bps', feeBps: 5 }, 1000001n), 501n, 'Aave 5 bps, rounded up');
  assert.strictEqual(LN.premium({ feeKind: 'pips', feePips: 500 }, 1000001n), 501n, 'a 0.05% pool: ceil(amount × 500 / 1e6)');
  assert.strictEqual(LN.premium({ feeKind: 'pips', feePips: 100 }, 12345n), 2n, 'a 0.01% pool rounds 1.2345 up to 2');
  // ChronosFlashArbV4._onV2Flash: repay = (amount × 10000 + (10000 − f) − 1) / (10000 − f)
  for (const [amount, f] of [[1000000n, 30n], [999999937n, 25n], [7n, 30n]]) {
    const repay = (amount * 10000n + (10000n - f) - 1n) / (10000n - f);
    assert.strictEqual(LN.premium({ feeKind: 'v2', feeBps: Number(f) }, amount), repay - amount, `V2 pair at ${f} bps on ${amount}`);
  }
  assert.ok(LN.premium({ feeKind: 'v2', feeBps: 30 }, 10n ** 18n) > LN.premium({ feeKind: 'bps', feeBps: 30 }, 10n ** 18n), 'a V2 flash costs a little more than its fee in bps');
  assert.strictEqual(LN.premium({ feeKind: 'bps', feeBps: 0 }, 10n ** 18n), 0n);
});

test('the per-call lenders (4–6) exist only on 4.2.0 and later', () => {
  assert.ok(LN.perCallLenders({ kind: 3, version: '4.2.0' }));
  assert.ok(LN.perCallLenders({ kind: 3, version: '4.10.1' }));
  assert.ok(!LN.perCallLenders({ kind: 3, version: '4.1.0' }));
  assert.ok(!LN.perCallLenders({ kind: 3, version: '3.2.0' }));
  assert.ok(!LN.perCallLenders({ kind: 2, version: null }));
  assert.deepStrictEqual(LN.SOURCE, { aave_v3: 0, balancer_v2: 1, morpho_blue: 2, uniswap_v4: 3, balancer_v3: 4, v3_pool_flash: 5, v2_pair_flash: 6 });
});

test('the Source enum and executeFrom match ChronosFlashArbV4 4.2.0 when its source is beside this repo', (t) => {
  const p = path.join(process.env.CHRONOS_ARB_CONTRACTS || path.join(__dirname, '..', '..', '..', '..', 'chronos-arb-contracts'), 'src', 'ChronosFlashArbV4.sol');
  if (!fs.existsSync(p)) { t.skip('chronos-arb-contracts is not checked out beside this repo'); return; }
  const sol = fs.readFileSync(p, 'utf8');
  if (!/return "4\.2\./.test(sol)) { t.skip('the checked-out contract is not 4.2.x'); return; }
  const body = /enum Source \{([^}]*)\}/.exec(sol)[1].replace(/\/\/[^\n]*/g, '');
  const names = body.split(',').map((x) => x.trim()).filter(Boolean);
  assert.deepStrictEqual(names, ['AaveV3', 'BalancerV2', 'MorphoBlue', 'UniswapV4', 'BalancerV3', 'V3PoolFlash', 'V2PairFlash']);
  assert.match(sol, /function executeFrom\(\s*Source source,\s*address lender,/);
});

const base = (contract, extra = {}) => ({ contract, premiumBps: 5, aave: { available: 0n, flashEnabled: true }, markets: [poolM, pairM, algM], states: new Map([['p3', { r0: 5000n * 10n ** 6n, r1: big }]]), ...extra });

test('the table: pools, pairs and Balancer V3 on 4.2.0; none of them before; Aave always first in rank', () => {
  const d = base(c42({ balancerV3Vault: VAULT3 }), { balancerV3Flash: { id: 'balancer_v3', feeBps: 0, vault: VAULT3, available: new Map([[A, 777n]]) } });
  const t = LN.table({ asset: A, deps: d, poolBalance: (m) => (m.id === 'q1' ? 9000n : undefined) });
  const by = Object.fromEntries(t.map((l) => [l.id, l]));
  assert.deepStrictEqual(Object.keys(by).sort(), ['aave_v3', 'balancer_v3', 'v2_pair_flash', 'v3_pool_flash']);
  assert.strictEqual(by.balancer_v3.lender, VAULT3); assert.strictEqual(by.balancer_v3.source, 4); assert.strictEqual(by.balancer_v3.available, 777n);
  assert.strictEqual(by.v3_pool_flash.lender, POOL); assert.strictEqual(by.v3_pool_flash.feePips, 500); assert.strictEqual(by.v3_pool_flash.available, 9000n);
  // A (0xaa…) sorts after C (0xcc…)? no: 0xaa < 0xcc, so A is token0 and its reserve is r0; the pair refuses amountOut ≥ reserve
  assert.strictEqual(by.v2_pair_flash.lender, PAIR); assert.strictEqual(by.v2_pair_flash.feeBps, 30); assert.strictEqual(by.v2_pair_flash.available, 5000n * 10n ** 6n - 1n);
  assert.strictEqual(by.aave_v3.lender, LN.ZERO);
  const old = LN.table({ asset: A, deps: { ...d, contract: { ...d.contract, version: '4.1.0' } }, poolBalance: () => 9000n });
  assert.deepStrictEqual(old.map((l) => l.id), ['aave_v3'], 'a 4.1 contract has no executeFrom: only the fixed lenders');
});

test('a pool or pair that is a leg of the route never lends to it; a V4 loan never runs under a V4 leg', () => {
  const d = base(c42());
  const t = LN.table({ asset: A, deps: d, routeMarkets: [pairM, { ...poolM }], poolBalance: () => 9000n });
  assert.deepStrictEqual(t.map((l) => l.id), ['aave_v3']);
  const v4 = { id: 'uniswap_v4', feeBps: 0, vault: '0x' + '44'.repeat(20), available: new Map([[A, 10n ** 12n]]) };
  const dv = base(c42({ v4: v4.vault }), { v4Flash: v4 });
  assert.ok(LN.table({ asset: A, deps: dv }).some((l) => l.id === 'uniswap_v4'));
  assert.ok(!LN.table({ asset: A, deps: dv, routeMarkets: [{ id: 'x', kind: 'v4' }] }).some((l) => l.id === 'uniswap_v4'), 'NestedV4 would revert');
});

test('a factory the contract does not allow as that lender kind, or an Algebra pool with no known fee, is not a lender', () => {
  const c = c42(); c.factories[F3] = { allowed: true, v2FeeBps: 0, lookup: 1 }; // tick-spacing lookup: no flash support
  c.factories[F2] = { allowed: false, v2FeeBps: 0, lookup: 0 };
  assert.deepStrictEqual(LN.table({ asset: A, deps: base(c), poolBalance: () => 9000n }).map((l) => l.id), ['aave_v3']);
  const withFee = LN.table({ asset: A, deps: base(c42(), { markets: [{ ...algM, flashFeePips: 100 }] }), poolBalance: () => 9000n });
  assert.ok(withFee.some((l) => l.id === 'v3_pool_flash' && l.lender === ALG && l.feePips === 100), 'Camelot/Algebra lends once its fee is known');
  assert.ok(!LN.table({ asset: A, deps: base(c42()), poolBalance: (m) => (m.id === 'g1' ? 9000n : undefined) }).some((l) => l.lender === ALG));
  assert.deepStrictEqual(LN.table({ asset: B, deps: base(c42()), poolBalance: () => 9000n }).map((l) => l.id), ['aave_v3'], 'a pool without the asset cannot lend it');
});

test('pick: cheapest at the size; Aave on a tie; Balancer V2 last among free lenders; nobody when nobody holds it', () => {
  const aave = { id: 'aave_v3', source: 0, lender: LN.ZERO, feeKind: 'bps', feeBps: 5, available: 10n ** 9n, flashEnabled: true };
  const pool5 = { id: 'v3_pool_flash', source: 5, lender: POOL, feeKind: 'pips', feePips: 500, feeBps: 5, available: 10n ** 9n };
  const pool1 = { ...pool5, feePips: 100, feeBps: 1, available: 10n ** 6n };
  const bal2 = { id: 'balancer_v2', source: 1, lender: LN.ZERO, feeKind: 'bps', feeBps: 0, available: 10n ** 9n };
  const morpho = { id: 'morpho_blue', source: 2, lender: LN.ZERO, feeKind: 'bps', feeBps: 0, available: 10n };
  assert.strictEqual(LN.pick([pool5, aave], 10n ** 6n).lender.id, 'aave_v3', 'same fee: Aave stays the default');
  assert.strictEqual(LN.pick([aave, pool1], 10n ** 6n).lender.id, 'v3_pool_flash', 'the 1 bp pool is cheaper while it holds the size');
  assert.strictEqual(LN.pick([aave, pool1], 10n ** 6n + 1n).lender.id, 'aave_v3', 'past its balance the pool cannot lend');
  assert.strictEqual(LN.pick([bal2, morpho, aave], 10n).lender.id, 'morpho_blue', 'zero fee tie: Balancer V2 (winding down) last');
  assert.strictEqual(LN.pick([bal2, morpho, aave], 11n).lender.id, 'balancer_v2', 'but it still lends when it is the only free one');
  assert.strictEqual(LN.pick([{ ...aave, available: 5n }], 6n), null);
  const off = LN.pick([{ ...aave, flashEnabled: false }], 5n);
  assert.ok(off && off.disabled && off.lender.id === 'aave_v3', 'Aave with flash loans off is named so the decision can refuse it');
  assert.strictEqual(LN.maxLendable([aave, pool1]), 10n ** 9n);
  assert.strictEqual(LN.pick([aave, pool1], 1000n).lender.id, 'aave_v3', 'at 1000 units both round up to 1: a tie, so Aave');
  assert.strictEqual(LN.maxLendable([{ ...aave, available: null }]), null, 'unknown Aave liquidity is not a cap');
});

test('runParams name the lender: executeFrom for 4–6 with its address, execute with address(0) for 0–3; never a per-call source without one', () => {
  const args = (source, lender) => ({ asset: A, tokenB: B, amount: 1000n, cand: { contractProfit: 100n, premium: 1n, outs: [900n, 1101n], gasUsd: 0 },
    route: { markets: [{ id: 'r1', kind: 'v2', router: '0x' + '11'.repeat(20) }, { id: 'r2', kind: 'v2', router: '0x' + '11'.repeat(20) }], path: [A, B, A] },
    cfg: { MIN_NET_PROFIT_USD: 0, MAX_SLIPPAGE_BPS: 50, MIN_PROFIT_CAPTURE_BPS: 5000, DEADLINE_SECONDS: 3 }, assetPrice8: 100000000n, decimals: 6, nowSec: 1, contract: c42(), source, lender });
  const p5 = E.buildRunParams(args(5, POOL));
  assert.deepStrictEqual([p5.source, p5.lender, p5.call], [5, POOL, 'executeFrom']);
  const p0 = E.buildRunParams(args(0, LN.ZERO));
  assert.deepStrictEqual([p0.source, p0.lender, p0.call], [0, LN.ZERO, 'execute']);
  assert.throws(() => E.buildRunParams(args(6, null)), /needs its lender's address/);
  assert.throws(() => E.buildRunParams(args(4, LN.ZERO)), /needs its lender's address/);
});

// ── the scan, end to end on synthetic pools ───────────────────────────────────────────────────────────────────────
const pr = [A, B].sort();
const isA = (t) => t === A; // A: 6-decimal $1 token; B: 18-decimal $1,000 token
const mk = (id, r0, r1) => ({ m: { id, venueId: 'uni', kind: 'v2', fee: 0, pair: pr, address: id, executable: true, router: '0x' + '11'.repeat(20) }, s: { r0, r1 } });
const P = [mk('0x' + '01'.repeat(20), isA(pr[0]) ? 50000000n * 10n ** 6n : 50000n * 10n ** 18n, isA(pr[0]) ? 50000n * 10n ** 18n : 50000000n * 10n ** 6n),
  mk('0x' + '02'.repeat(20), isA(pr[0]) ? 50000000n * 10n ** 6n : 51000n * 10n ** 18n, isA(pr[0]) ? 51000n * 10n ** 18n : 50000000n * 10n ** 6n)];
const cp = (x, ri, ro) => (x * 997n * ro) / (ri * 1000n + x * 997n);
const CFG = { MIN_NET_PROFIT_USD: -1e9, MAX_SLIPPAGE_BPS: 10000, GAS_CEILING_GWEI: 1, GAS_UNITS_ASSUMED: 900000, SCREEN_SIZE_USD: 1000, SCAN_TOPK: 4, OPT_REFINE_ITERS: 4, SLIPPAGE_PROBE_USD: 10, SIZE_LADDER_USD: [1000, 5000, 25000], DEADLINE_SECONDS: 3, MIN_PROFIT_CAPTURE_BPS: 5000 };
const scanDeps = ({ contract, aaveA = 0n, extraMarkets = [], extraStates = [], balanceOf }) => {
  const states = new Map([...P.map((p) => [p.m.id, p.s]), ...extraStates]);
  return {
    assets: pr.map((t) => ({ address: t, symbol: isA(t) ? 'A' : 'B', decimals: isA(t) ? 6 : 18, flashEnabled: true, price8: isA(t) ? 100000000n : 100000000000n, available: isA(t) ? aaveA : 0n })),
    ethUsd: 3000, gasPriceWei: 20000000n, premiumBps: 5, markets: [...P.map((p) => p.m), ...extraMarkets], states, v2Fees: { uni: 30 }, blockNumber: 1, nowSec: 1, gasUnits: {}, contract, balanceOf,
    quote: async (m, tin, tout, amt) => { const st = states.get(m.id); if (!st) return null; const [ri, ro] = tin === m.pair[0] ? [st.r0, st.r1] : [st.r1, st.r0]; const o = cp(amt, ri, ro); return o > 0n ? o : null; },
  };
};
const fromA = (res) => res.candidates.filter((c) => c.borrowSymbol === 'A');

test('scan: Balancer V3 lends free, and the size is capped at what its vault holds', async () => {
  const reads = fakeLenderReads({ [`${VAULT3}|${A}`]: 3000n * 10n ** 6n });
  const res = await runScan(CFG, scanDeps({ contract: c42({ balancerV3Vault: VAULT3 }), balanceOf: reads }));
  const cs = fromA(res);
  assert.ok(cs.length, 'the A-borrowing route survives on the Balancer V3 loan (Aave lends 0 here)');
  for (const c of cs) {
    assert.strictEqual(c.flash.provider, 'balancer_v3'); assert.strictEqual(c.flash.source, 4); assert.strictEqual(c.flash.lender, VAULT3); assert.strictEqual(c.flash.call, 'executeFrom');
    assert.ok(c.amountUsd <= 3000 + 1e-6, `sized $${c.amountUsd}, within the vault's $3,000`);
    assert.strictEqual(c.premiumUsd, 0);
    if (c.runParams) assert.deepStrictEqual([c.runParams.source, c.runParams.lender, c.runParams.call], [4, VAULT3, 'executeFrom']);
  }
  assert.ok(cs.some((c) => Math.abs(c.amountUsd - 3000) < 1), 'the vault balance itself is tried as a size');
  assert.ok(reads.calls.some(([t, h]) => t === A && h === VAULT3), 'the vault balance was read at the scan block');
  assert.ok(res.candidates.every((c) => c.borrowSymbol !== 'B'), 'nobody lends B: no B-borrowing route');
});

test('scan: a V3 pool lends at its tier and the fee is taken out of the profit; Aave wins the tie at 5 bps', async () => {
  const reads = fakeLenderReads({ [`${POOL}|${A}`]: 10n ** 12n * 10n ** 6n });
  const pool = await runScan(CFG, scanDeps({ contract: c42(), extraMarkets: [poolM], balanceOf: reads }));
  const c = fromA(pool)[0];
  assert.ok(c, 'routed through the pool loan');
  assert.deepStrictEqual([c.flash.provider, c.flash.source, c.flash.lender, c.flash.feePips], ['v3_pool_flash', 5, POOL, 500]);
  const amt = BigInt(c.quote.amount);
  assert.strictEqual(BigInt(c.quote.premium), (amt * 500n + 999999n) / 1000000n, 'premium = ceil(amount × 500 / 1e6)');
  assert.strictEqual(BigInt(c.quote.contractProfit), BigInt(c.quote.out2) - amt - BigInt(c.quote.premium), 'the lender fee comes out of the profit');
  const tie = await runScan(CFG, scanDeps({ contract: c42(), aaveA: 10n ** 12n * 10n ** 6n, extraMarkets: [poolM], balanceOf: reads }));
  assert.strictEqual(fromA(tie)[0].flash.provider, 'aave_v3', 'the pool and Aave cost the same 5 bps: Aave');
  assert.strictEqual(fromA(tie)[0].flash.lender, LN.ZERO);
});

test('scan: a V2 pair lends when it is the only one, repaid by its k formula, capped below its reserve', async () => {
  const reserveA = 4000n * 10n ** 6n;
  const st = A < C ? { r0: reserveA, r1: big } : { r0: big, r1: reserveA };
  const res = await runScan(CFG, scanDeps({ contract: c42(), extraMarkets: [pairM], extraStates: [['p3', st]], balanceOf: fakeLenderReads({}) }));
  const cs = fromA(res);
  assert.ok(cs.length);
  for (const c of cs) {
    assert.deepStrictEqual([c.flash.provider, c.flash.source, c.flash.lender], ['v2_pair_flash', 6, PAIR]);
    const amt = BigInt(c.quote.amount);
    assert.ok(amt <= reserveA - 1n, 'never the whole reserve');
    assert.strictEqual(BigInt(c.quote.premium), (amt * 10000n + 9969n) / 9970n - amt);
  }
  const before = await runScan(CFG, scanDeps({ contract: { ...c42(), version: '4.1.0' }, extraMarkets: [pairM], extraStates: [['p3', st]], balanceOf: fakeLenderReads({}) }));
  assert.strictEqual(fromA(before).length, 0, 'a 4.1 contract cannot borrow from a pair, and Aave lends nothing here');
});
