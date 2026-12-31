// PURPOSE: Screen.test module or file in chronos-console.
'use strict';
// Multi-size screening (lib/screen.cjs + lib/scan.cjs): every route is screened at a few sizes over the ladder,
// ranked by its best netExpected, dead only when dead at every size; no screen size passes the contract's maxLoan;
// the optimiser stays inside the ladder; and the calls a scan costs are measured before and after. algebra_v1 stays
// quote-only. Stand-ins: fakeSizedPools (constant-product pools answering quotes in process) and fakeMulticallNode (a
// node answering Multicall3 aggregate3 of QuoterV2 calls, counting requests). Their real counterparts are real quotes
// through your node: chronos verify-real screen-sizes, real-quote and multicall3 (test/counterparts.json).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const SC = require('../lib/screen.cjs');
const { runScan } = require('../lib/scan.cjs');
const PR = require('../lib/providers.cjs');

const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831', WETH = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', ARB = '0x912ce59144191c1204e64559fe8253a0e49e6548';
const P8 = { [USDC]: 100000000n, [WETH]: 200000000000n, [ARB]: 50000000n }; // $1, $2000, $0.50 (test data)
const DEC = { [USDC]: 6, [WETH]: 18, [ARB]: 18 };
const raw = (tok, usd) => (BigInt(Math.round(usd * 1e6)) * 10n ** BigInt(DEC[tok]) * 100n) / P8[tok];
const cp = (amtIn, rIn, rOut, feeBps) => { const x = amtIn * BigInt(10000 - feeBps); return (x * rOut) / (rIn * 10000n + x); };
const CFG = { MIN_NET_PROFIT_USD: 0.01, FLOOR_GAS_MULT: 0, MAX_SLIPPAGE_BPS: 2000, GAS_CEILING_GWEI: 1, GAS_UNITS_ASSUMED: 900000, SCREEN_SIZE_USD: 1000, SCAN_TOPK: 10, OPT_REFINE_ITERS: 8, MIN_PROFIT_CAPTURE_BPS: 5000, SLIPPAGE_PROBE_USD: 1, DEADLINE_SECONDS: 120, SIZE_LADDER_USD: [10, 25, 100, 250, 1000, 2500], DEAD_LOSS_PCT: 5 };
const ONE = { SCREEN_SIZES_USD: [1000] }; // the screen before multi-size: one size

/** constant-product pools (test data): { id, a, b, usdA, usdB, feeBps } — usdX is the USD value of that side's reserve */
function fakeSizedPools(pools, { states = false } = {}) {
  const ms = pools.map((p, i) => ({ id: p.id, venueId: 'v' + p.id, kind: 'v3', fee: p.feeBps * 100, pair: [p.a, p.b].sort(), address: '0x' + (i + 1).toString(16).padStart(40, '0'), quoter: '0x' + (i + 101).toString(16).padStart(40, '0'), executable: true, router: '0x' + '11'.repeat(20), r: { [p.a]: raw(p.a, p.usdA), [p.b]: raw(p.b, p.usdB) }, feeBps: p.feeBps }));
  const asked = [];
  const quote = (m, tin, tout, amt) => { asked.push({ m: m.id, tin, amt }); const o = cp(amt, m.r[tin], m.r[tout], m.feeBps); return Promise.resolve(o > 0n ? o : null); };
  const st = new Map();
  if (states) for (const m of ms) { const [t0, t1] = m.pair; const p = Number(m.r[t1]) / Number(m.r[t0]); st.set(m.id, { sqrtPriceX96: BigInt(Math.floor(Math.sqrt(p) * 2 ** 48)) * (1n << 48n) }); }
  const asset = (a, s) => ({ address: a, symbol: s, decimals: DEC[a], flashEnabled: true, price8: P8[a], available: null, notes: [] });
  return { markets: ms, quote, asked, ...(states ? { states: st } : {}), assets: [asset(USDC, 'USDC'), asset(WETH, 'WETH'), asset(ARB, 'ARB')], ethUsd: 2000, gasPriceWei: 10000000n, premiumBps: 5, blockNumber: 1, nowSec: 1700000000 };
}
// a 5% gap that only pays small: a $2,000-a-side pool against a deep one (at $1,000 it loses ~30%: "dead" at one size)
const THIN = [{ id: 'thin', a: USDC, b: WETH, usdA: 2000, usdB: 2100, feeBps: 5 }, { id: 'deep', a: USDC, b: WETH, usdA: 20e6, usdB: 20e6, feeBps: 5 }];
// a 0.3% gap between two deep ARB pools: pays only at size (gas and fees eat it small)
const BIG = [{ id: 'arbA', a: USDC, b: ARB, usdA: 5e6, usdB: 5.015e6, feeBps: 5 }, { id: 'arbB', a: USDC, b: ARB, usdA: 5e6, usdB: 5e6, feeBps: 5 }];

test('screen sizes: smallest rung, the rung nearest the geometric middle, SCREEN_SIZE_USD (clamped into the ladder); explicit sizes win; at most 4', () => {
  assert.deepStrictEqual(SC.screenSizes(CFG), [10, 100, 1000]);
  assert.deepStrictEqual(SC.screenSizes({ SIZE_LADDER_USD: [200, 500, 1000, 2500, 5000, 10000, 25000], SCREEN_SIZE_USD: 1000 }), [200, 500, 1000], 'the suggested ladder and screen: every size is a rung');
  assert.deepStrictEqual(SC.screenSizes({ SIZE_LADDER_USD: [10, 25, 50, 100, 250, 500, 1000], SCREEN_SIZE_USD: 500 }), [10, 100, 500], 'sqrt(10×500)=70.7: 50 and 100 tie on a log scale, the larger wins');
  assert.deepStrictEqual(SC.screenSizes({ SIZE_LADDER_USD: [200, 500, 1000], SCREEN_SIZE_USD: 50000 }), [200, 500, 1000], 'a screen size above the ladder is clamped to its top rung');
  assert.deepStrictEqual(SC.screenSizes({ SIZE_LADDER_USD: [200, 500], SCREEN_SIZE_USD: 50 }), [200], 'below the ladder: its smallest rung');
  assert.deepStrictEqual(SC.screenSizes({ ...CFG, SCREEN_SIZES_USD: [2500, 25, 25, 1e9, 5] }), [25, 2500], 'explicit, deduplicated, outside the ladder dropped');
  assert.deepStrictEqual(SC.screenSizes({ ...CFG, SCREEN_SIZES_USD: [10, 25, 100, 250, 1000] }), [10, 25, 100, 250], 'never more than MAX_SIZES');
  assert.deepStrictEqual(SC.screenSizes({ SIZE_LADDER_USD: [], SCREEN_SIZE_USD: 1000 }), [], 'no ladder: nothing is screened (fail closed)');
  assert.strictEqual(SC.MAX_SIZES, 4);
});

test('capAmounts: the contract cap replaces every amount above it, 0 lends nothing, no cap keeps all', () => {
  assert.deepStrictEqual(SC.capAmounts([100n, 10n, 1000n], undefined), [10n, 100n, 1000n]);
  assert.deepStrictEqual(SC.capAmounts([10n, 100n, 1000n], 500n), [10n, 100n, 500n], 'above the cap → the cap itself, once');
  assert.deepStrictEqual(SC.capAmounts([600n, 1000n], 500n), [500n]);
  assert.deepStrictEqual(SC.capAmounts([10n, 100n], 0n), [], 'the contract does not lend this asset: no quote');
  assert.deepStrictEqual(SC.capAmounts([0n, -1n, 5n], undefined), [5n]);
});

test('judge: ranked by the best netExpected across sizes; dead only when dead at every size; nothing evaluated is null', () => {
  const p = (sizeUsd, grossUsd, netUsd) => ({ sizeUsd, grossUsd, netUsd });
  const j = SC.judge([p(1000, -300, -300.5), p(10, 0.5, 0.45), p(100, 2, 1.9)], 5);
  assert.strictEqual(j.dead, false); assert.strictEqual(j.best.sizeUsd, 100); assert.deepStrictEqual(j.deadAt, [1000]); assert.strictEqual(j.smallest.sizeUsd, 10);
  assert.strictEqual(SC.judge([p(10, -5, -5), p(100, -50, -50)], 5).dead, true, 'dead at every size');
  assert.strictEqual(SC.judge([p(10, -0.4, -0.45), p(100, -6, -6)], 5).dead, false, 'a 4% loss at $10 is not dead (5%)');
  assert.strictEqual(SC.judge([p(10, -0.6, -0.65)], 10).dead, false, 'DEAD_LOSS_PCT is honoured');
  assert.strictEqual(SC.judge([], 5), null); assert.strictEqual(SC.judge([p(10, NaN, 1)], 5), null);
  const t = SC.tally([j, SC.judge([p(10, -5, -5), p(100, -50, -50)], 5), null], [10, 100, 1000]);
  assert.strictEqual(t.rescued, 1, 'alive overall, dead at the largest size: the one-size screen would have dropped it');
  assert.strictEqual(t.smallOnly, 1);
  assert.deepStrictEqual(t.bySize.map((b) => [b.sizeUsd, b.bestHere, b.deadHere]), [[10, 0, 1], [100, 1, 1], [1000, 0, 1]]);
});

test('a gap that only pays at a small size is now optimised (before: dead at the one screen size, never shortlisted)', async () => {
  const before = await runScan({ ...CFG, ...ONE }, fakeSizedPools(THIN));
  assert.ok(!before.candidates.some((c) => c.netUsd > 0), 'one-size screen: the small gap is lost');
  assert.ok(before.routesDead >= 1, 'it was called dead at $1,000');
  const after = await runScan(CFG, fakeSizedPools(THIN));
  const best = after.candidates[0];
  assert.ok(best && best.netUsd > 0.1, `optimised with a positive netExpected: ${best && best.netUsd}`);
  assert.ok(best.amountUsd >= 10 && best.amountUsd < 250, `sized small, inside the ladder: $${best.amountUsd}`);
  assert.deepStrictEqual(after.indicators.raw.screenSizesUsd, [10, 100, 1000]);
  assert.ok(after.indicators.raw.smallOnly >= 1, 'counted as a gap that pays only below the top screen size');
  assert.ok(after.indicators.raw.rescued >= 1, 'counted as rescued from the one-size dead rule');
});

test('a gap that needs size is not lost: with one shortlist slot it still wins over a small gap, and is sized large', async () => {
  const r = await runScan({ ...CFG, SCAN_TOPK: 1 }, fakeSizedPools([...THIN, ...BIG]));
  const top = r.candidates[0];
  assert.ok(top && top.path.includes('ARB'), 'the ARB gap holds the shortlist slot: ' + (top && top.path.join('→')));
  assert.ok(top.amountUsd >= 1000, `sized at $${top.amountUsd}`);
  const small = await runScan({ ...CFG, SCAN_TOPK: 1 }, fakeSizedPools(THIN));
  assert.ok(top.netUsd > small.candidates[0].netUsd, 'the larger netExpected is ranked first');
  for (const c of r.candidates) assert.ok(c.amountUsd >= 10 * 0.999 && c.amountUsd <= 2500 * 1.001, `$${c.amountUsd} inside 10…2500`);
});

test('dead routes are still benched: a pool with a price and nothing behind it is dead at every size, its leg benched, never shortlisted', async () => {
  const w = fakeSizedPools([...THIN, { id: 'empty', a: USDC, b: WETH, usdA: 1, usdB: 1, feeBps: 5 }], { states: true });
  const bench = new Map(); w.deadPools = bench;
  const r = await runScan(CFG, w);
  assert.ok(r.routesDead >= 1, 'a route through the empty pool is dead');
  assert.ok(bench.has('empty'), 'its leg is benched'); assert.strictEqual(bench.get('empty').at, 'screen');
  assert.ok(!r.candidates.some((c) => c.legs.some((l) => l.market === 'empty')), 'never shortlisted');
  assert.ok(r.candidates[0] && r.candidates[0].netUsd > 0, 'the small real gap still wins');
});

test('no screen quote passes the contract\'s maxLoan for the asset; maxLoan 0 spends no screen quote on that asset', async () => {
  const capUsd = 50n; const cap = { [USDC]: capUsd * 10n ** 6n, [WETH]: 0n, [ARB]: 0n };
  const w = fakeSizedPools(THIN); w.contract = { kind: 1, maxLoan: cap };
  const r = await runScan(CFG, w);
  assert.ok(w.asked.some((q) => q.tin === USDC), 'USDC routes were screened');
  // USDC goes in only on the first leg of a USDC-borrowed route here (WETH, capped at 0, is never borrowed): at most the cap
  const usdcStarts = w.asked.filter((q) => q.tin === USDC && q.amt > cap[USDC]);
  assert.deepStrictEqual(usdcStarts, [], 'a USDC amount above the $50 cap was quoted');
  assert.ok(w.asked.some((q) => q.tin === USDC && q.amt === cap[USDC]), 'the cap itself is screened as a size');
  for (const c of r.candidates) assert.ok(c.borrowSymbol === 'USDC' && c.amountUsd <= 50 + 1e-6, `${c.borrowSymbol} $${c.amountUsd}`);
});

// ---- calls per scan: the real quote path (chain.makeQuoter → Batcher → Multicall3) against fakeMulticallNode ----
function fakeMulticallNode(world) {
  const MC = new ethers.Interface(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)']);
  const Q = new ethers.Interface(require('../lib/chain.cjs').ABI.quoterV2);
  const byQuoter = new Map(world.markets.map((m) => [m.quoter, m]));
  const stats = { requests: 0, inner: 0 };
  return {
    stats,
    async call({ data }) {
      stats.requests++;
      const calls = MC.decodeFunctionData('aggregate3', data)[0];
      stats.inner += calls.length;
      const res = calls.map((c) => {
        const m = byQuoter.get(c.target.toLowerCase()); const p = Q.decodeFunctionData('quoteExactInputSingle', c.callData)[0];
        const out = cp(BigInt(p.amountIn), m.r[p.tokenIn.toLowerCase()], m.r[p.tokenOut.toLowerCase()], m.feeBps);
        return out > 0n ? { success: true, returnData: Q.encodeFunctionResult('quoteExactInputSingle', [out, 0, 0, 0]) } : { success: false, returnData: '0x' };
      });
      return MC.encodeFunctionResult('aggregate3', [res]);
    },
  };
}
async function measured(cfg, pools) {
  const C = require('../lib/chain.cjs'); const { Batcher } = require('../lib/batch.cjs');
  const w = fakeSizedPools(pools); const node = fakeMulticallNode(w); const counter = { n: 0, fail: 0, cached: 0 };
  w.quote = C.makeQuoter(node, counter, new Batcher(node, { blockTag: 1, size: 400, maxSize: 2000 }));
  const r = await runScan(cfg, w);
  return { quotes: counter.n, cached: counter.cached, requests: node.stats.requests, inner: node.stats.inner, legQuotes: r.indicators.raw.legQuotes, r };
}

test('calls per scan before and after, measured through the real quote path, and each free plan\'s pacing', async () => {
  const pools = [...THIN, ...BIG, { id: 'wa1', a: WETH, b: ARB, usdA: 4e6, usdB: 4e6, feeBps: 30 }, { id: 'wa2', a: WETH, b: ARB, usdA: 3e6, usdB: 3.006e6, feeBps: 5 }];
  const before = await measured({ ...CFG, ...ONE }, pools);
  const after = await measured(CFG, pools);
  const n = SC.screenSizes(CFG).length;
  // the screen asks (sizes − 1) more quotes per leg of each route; a shortlisted route's ladder rungs come from the cache
  assert.ok(after.legQuotes.screen <= before.legQuotes.screen * n, `screen leg quotes ${before.legQuotes.screen} → ${after.legQuotes.screen}`);
  assert.ok(after.quotes <= before.quotes * n, `inner quotes ${before.quotes} → ${after.quotes}`);
  assert.ok(after.cached > before.cached, 'screen sizes on ladder rungs are answered from the cache by the optimiser');
  // what most plans bill: Multicall3 eth_calls (one each, whatever their size)
  assert.ok(after.requests <= before.requests + 3, `eth_calls ${before.requests} → ${after.requests}`);
  const get = () => undefined; // every provider on its free plan
  // Only providers whose free plan lib/providers.cjs records from the provider's own pricing page are paced; the
  // interval must not grow when the billed eth_calls do not.
  const paced = [];
  for (const url of ['https://arbitrum-mainnet.infura.io/v3/x', 'https://rpc.swiftnodes.io/rpc/arbitrum?key=x', 'https://arbitrum.drpc.org', 'https://rpc.ankr.com/arbitrum', 'https://x.core.chainstack.com/y']) {
    const host = new URL(url).hostname;
    const iv0 = PR.minScanInterval(url, get, before.requests), iv1 = PR.minScanInterval(url, get, after.requests);
    assert.ok(iv0 !== null && iv1 !== null, `${host}: the plan publishes a limit`);
    assert.ok(iv1 >= iv0, `${host}: more eth_calls never pace faster (${iv0} s → ${iv1} s)`);
    assert.ok(iv1 <= Math.max(iv0, 1) + 1, `${host}: ${iv0} s → ${iv1} s`);
    paced.push(`${PR.identify(url).name} ${iv0}s→${iv1}s`);
  }
  // Alchemy and QuickNode: main records no per-method cost for Arbitrum (providers.cjs, providers.test), so no pacing is
  // invented for them; the test says so instead of assuming a limit
  for (const url of ['https://arb-mainnet.g.alchemy.com/v2/x', 'https://x.arbitrum-mainnet.quiknode.pro/y/']) {
    assert.strictEqual(PR.planOf(PR.identify(url).id, get), null, `${new URL(url).hostname}: no published plan data`);
    assert.strictEqual(PR.minScanInterval(url, get, after.requests), null, `${new URL(url).hostname}: no pacing invented`);
  }
  // GetBlock bills every inner call: its interval grows with the quotes, and is reported, not hidden
  const gb = 'https://shared.us-east-1.getblock.io/x/';
  const g0 = PR.minScanInterval(gb, get, { calls: before.inner }), g1 = PR.minScanInterval(gb, get, { calls: after.inner });
  assert.ok(Number.isFinite(g0) && Number.isFinite(g1) && g1 >= g0, `GetBlock ${g0} s → ${g1} s`);
  console.log(`# CALLS PER SCAN before→after (synthetic, ${pools.length} pools, ${n} screen sizes): screen leg quotes ${before.legQuotes.screen}→${after.legQuotes.screen} · inner quotes ${before.quotes}→${after.quotes} · Multicall3 eth_calls ${before.requests}→${after.requests} · cache hits ${before.cached}→${after.cached} · free-plan intervals ${paced.join(", ")} · GetBlock free interval ${g0}s→${g1}s (Alchemy, QuickNode: not paced, no published per-method cost)`);
});

test('settings: SCREEN_SIZES_USD is optional, inside the ladder, at most 4 (fail closed with the fix)', () => {
  const os = require('os');
  const { loadConfig } = require('../lib/config.cjs');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'scr-')), '.env');
  const base = 'ARB_RPC_URL=https://x.example\nMIN_NET_PROFIT_USD=0.05\nMAX_SLIPPAGE_BPS=35\nGAS_CEILING_GWEI=0.05\nGAS_UNITS_ASSUMED=900000\nSCREEN_SIZE_USD=500\nSCAN_TOPK=12\nOPT_REFINE_ITERS=16\nMIN_PROFIT_CAPTURE_BPS=5000\nSLIPPAGE_PROBE_USD=10\nDEADLINE_SECONDS=120\nSIZE_LADDER_USD=10,25,100,500,1000\n';
  const keep = process.env.SCREEN_SIZES_USD; delete process.env.SCREEN_SIZES_USD;
  try {
    const cfg = (extra) => { fs.writeFileSync(f, base + extra); return loadConfig(f); };
    assert.strictEqual(cfg('').SCREEN_SIZES_USD, null); assert.ok(!cfg('').problems.some((p) => /SCREEN_SIZES_USD/.test(p)));
    assert.deepStrictEqual(cfg('SCREEN_SIZES_USD=10,100,500\n').SCREEN_SIZES_USD, [10, 100, 500]);
    assert.match(cfg('SCREEN_SIZES_USD=5,100\n').problems.join(), /must lie inside SIZE_LADDER_USD \(10…1000\).*fix:/);
    assert.match(cfg('SCREEN_SIZES_USD=10,25,100,500,1000\n').problems.join(), /at most 4/);
    assert.match(cfg('SCREEN_SIZES_USD=10,abc\n').problems.join(), /comma list/);
  } finally { if (keep !== undefined) process.env.SCREEN_SIZES_USD = keep; }
});

test('algebra_v1 (Camelot V3) stays quote-only: not executable in venues.json, and the quoter never asks the node for it', async () => {
  // It becomes executable only behind an algebra-math realcheck proving local math equals the chain; main has none,
  // so the venue stays non-executable and the quoter refuses it before any call (counted nowhere).
  const venues = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'venues.json'), 'utf8')).venues;
  const alg = venues.find((v) => v.id === 'algebra_v1');
  assert.ok(alg && alg.kind === 'algebra', 'algebra_v1 is listed');
  assert.strictEqual(alg.factory.toLowerCase(), '0x1a3c9b1d2f0529d97f2afc5136cc23e58f1fd35b');
  assert.strictEqual(alg.executable, false, 'algebra_v1 must stay non-executable until an algebra-math realcheck exists and passes');
  const C = require('../lib/chain.cjs'); const { Batcher } = require('../lib/batch.cjs');
  const node = fakeMulticallNode({ markets: [] }); const counter = { n: 0, fail: 0 };
  const q = C.makeQuoter(node, counter, new Batcher(node, { blockTag: 1, multicall: true }));
  const out = await q({ id: 'algebra_v1:0xb1026b', venueId: 'algebra_v1', kind: 'algebra', fee: 0, pair: [WETH, USDC], address: '0xb1026b8e7276e7ac75410f1fcbbe21796e8f7526', quoter: null, router: '0x' + '22'.repeat(20) }, USDC, WETH, 1000n * 10n ** 6n);
  assert.strictEqual(out, null);
  assert.strictEqual(node.stats.requests, 0, 'no call reached the node');
  assert.strictEqual(counter.n, 0);
});
