'use strict';
// Path-to-profit ranking: the route worth watching is the one whose spread has the fewest basis points left to widen
// against its fees and your floor — not the one with the largest absolute net at the smallest trade size.
const test = require('node:test');
const assert = require('node:assert');
const CB = require('../lib/costbreak.cjs');
const I = require('../lib/insights.cjs');
const MONEY = require('../lib/money.cjs');

const route = (o) => ({ legsCount: 2, path: ['USDC', 'WETH', 'USDC'], buyOn: 'a', sellOn: 'b', borrowSymbol: 'USDC', otherSymbol: 'WETH', amountUsd: 1000, grossUsd: 1, premiumUsd: 0, gasUsdAssumed: 0.02, netUsd: 0, reasons: [], ...o });
// the two shapes that exposed the old order: a dead stablecoin triangle at $25 and a volatile route at $5,000
const stable = (o) => route({ key: 'stable', borrowSymbol: 'USDC', otherSymbol: 'DAI', amountUsd: 25, grossUsd: -0.004, premiumUsd: 0, gasUsdAssumed: 0.046, netUsd: -0.05, reasons: ['net $-0.0500 below floor $0.0500'], ...o });
const vol = (o) => route({ key: 'vol', borrowSymbol: 'WETH', otherSymbol: 'USDC', amountUsd: 5000, grossUsd: 1.0, premiumUsd: 2.5, gasUsdAssumed: 0.5, netUsd: -2.0, reasons: ['net $-2.0000 below floor $0.3500'], ...o });

test('the distance to profit is bps of the trade size against the floor, never dollars alone', () => {
  assert.strictEqual(CB.needBps(route({ amountUsd: 25, netUsd: -0.05 }), 0.05), 40, '$0.10 short on $25 is 40 bps');
  assert.strictEqual(CB.needBps(route({ amountUsd: 5000, netUsd: 0.15 }), 0.35), 0.4, '$0.20 short on $5,000 is 0.4 bps');
  assert.strictEqual(CB.needBps(route({ amountUsd: 5000, netUsd: 2 }), 0.35), 0, 'at or above the floor: nothing left');
  assert.strictEqual(CB.needBps(route({ amountUsd: 1000, netUsd: -1, floorUsd: 2 }), null), 30, 'the route\'s own floor is used when none is passed');
  assert.strictEqual(CB.needBps(route({ amountUsd: 0, netUsd: -1 }), 1), null, 'no size, no measurement');
  assert.strictEqual(CB.needBps(route({ netUsd: NaN }), 1), null);
});

test('a dead stablecoin triangle no longer outranks a volatile route whose gap is reachable', () => {
  const s = stable(), v = vol();
  assert.strictEqual([s, v].sort((a, b) => b.netUsd - a.netUsd)[0].key, 'stable', 'the old order picked the dead route');
  const ranked = CB.rankClosest([s, v], (c) => (c.key === 'stable' ? 0.05 : 0.35));
  assert.deepStrictEqual(ranked.map((c) => c.key), ['vol', 'stable']);
  assert.deepStrictEqual(ranked.map((c) => c.needBps), [4.7, 40]);
});

test('the path to profit uploaded for the portal is ordered the same way', () => {
  const res = { blockNumber: 1, candidates: [stable({ path: ['USDC', 'DAI', 'USDC'] }), vol({ path: ['WETH', 'USDC', 'WETH'] })] };
  assert.deepStrictEqual(I.nearMisses(res, 0.35, 2).map((r) => r.path), ['WETH>USDC>WETH', 'USDC>DAI>USDC']);
});

test('the console shows the route with the fewest bps left, and says how many', () => {
  // the scan hands its candidates in net order; the closest route is ranked here, not taken as candidates[0]
  const S = { cfg: { MIN_NET_PROFIT_USD: 0.35 }, session: { startedAt: Date.now() - 60000 }, res: { approved: 0, candidates: [vol(), stable()] } };
  const why = MONEY.explain({ n: 3 }, S, { episodes: 0, scans: 1 }, {}).why.join(' | ');
  assert.match(why, /closest: WETH → USDC/);
  assert.match(why, /needs 4\.7 bps more/);
  assert.doesNotMatch(why, /closest: USDC → DAI/);
});

// the nearest wall (ported from Freebuff's console tests, 2.9.65)
const cand = (i, net, approved) => ({ approved, reasons: approved ? [] : ['net $-0.7 below floor $0.35'], borrowSymbol: 'USDC', otherSymbol: 'WETH', buyOn: `uniswap_v3:500:0xabc${i}`, sellOn: 'sushi_v2:0xdef', amountUsd: 5000, grossUsd: 20, premiumUsd: 2.5, gasUsdAssumed: 0.018, netUsd: net, impact1: 0, impact2: 1, quote: {}, runParams: approved ? { asset: '0x' + '1'.repeat(40), amount: '5000000000', minProfit: '8750000', deadline: 1, legs: [] } : undefined });

test('the blocker is chosen by shortfall, not by the first reason in code order', () => {
  const MONEY = require('../lib/money.cjs');
  // decide() pushes the adapter check before the floor, so reasons[0] is code order and not the nearest wall
  const c = { ...cand(1, 0.01, false), grossUsd: 0.5, premiumUsd: 0, gasUsdAssumed: 0.02, amountUsd: 25, reasons: ['NOT_EXECUTABLE: contract has no adapter for ramses_v3', 'net $0.0100 below floor $0.0500'] };
  const S = { cfg: { MIN_NET_PROFIT_USD: 0.35 }, session: { startedAt: Date.now() - 60000 }, res: { approved: 0, candidates: [c] } };
  const e = MONEY.explain({ n: 3 }, S, { episodes: 0, scans: 1 }, {});
  assert.match(e.why.join(' | '), /nearest wall: below your profit floor — \$0\.04 still to close/);
  assert.strictEqual(MONEY.rejectionMix(S.res)[0][0], 'below your profit floor', 'the mix counts the nearest wall, not reasons[0]');
  assert.doesNotMatch(e.fix.join(' | '), /ramses_v3/, 'a $0.04 floor gap is nearer than a missing adapter');
});

test('a route whose fees exceed its gap is said plainly, never explained as an adapter gap', () => {
  const MONEY = require('../lib/money.cjs');
  // the shape a phone reported: USDC→DAI→USDC at $25, gross −$0.004, gas $0.046, floor $0.05
  const c = { ...cand(1, -0.05, false), grossUsd: -0.004, premiumUsd: 0, gasUsdAssumed: 0.046, amountUsd: 25, borrowSymbol: 'USDC', otherSymbol: 'DAI', reasons: ['NOT_EXECUTABLE: contract has no adapter for algebra_v1', 'net $-0.0500 below floor $0.0500'] };
  const S = { cfg: { MIN_NET_PROFIT_USD: 0.05 }, session: { startedAt: Date.now() - 60000 }, res: { approved: 0, candidates: [c] } };
  const e = MONEY.explain({ n: 3 }, S, { episodes: 0, scans: 1 }, {});
  assert.match(e.why.join(' | '), /fees exceed the gap: the closest route's gross is −\$0\.0040 on \$25 \(−1\.6 bps\), so it stays negative at every size and on every venue/);
  assert.match(e.fix.join(' | '), /nothing to do: the pools cost more in fees than the gap is worth/);
  assert.doesNotMatch(e.fix.join(' | '), /adapter|allowlist|Camelot/, 'no venue fix is offered for a route no venue can save');
});

test('the venue fix names the venues that route needs, and a missing allowlist is not a missing adapter', () => {
  const MONEY = require('../lib/money.cjs');
  const S = (reasons) => ({ cfg: { MIN_NET_PROFIT_USD: 0.35 }, session: { startedAt: Date.now() - 60000 }, res: { approved: 0, candidates: [{ ...cand(1, 0.6, false), grossUsd: 1.1, premiumUsd: 0.4, amountUsd: 5000, reasons }] } });
  const noAdapter = MONEY.explain({ n: 3 }, S(['NOT_EXECUTABLE: contract has no adapter for ramses_v3, algebra_v1']), { episodes: 0, scans: 1 }, {}).fix.join(' | ');
  assert.match(noAdapter, /your contract has no adapter for ramses_v3, algebra_v1 — adding one means a contract change and a new review/);
  assert.doesNotMatch(noAdapter, /Camelot/, 'Camelot has an adapter: it is never the example');
  const allow = MONEY.explain({ n: 3 }, S(['AWAITING_ALLOWLIST: camelot_v2 (setFactory(0xabc, true, 31))']), { episodes: 0, scans: 1 }, {}).fix.join(' | ');
  assert.match(allow, /the adapter exists: your contract's owner must allowlist camelot_v2 \(setFactory\(0xabc, true, 31\)\)/);
  assert.doesNotMatch(allow, /contract change/);
});
