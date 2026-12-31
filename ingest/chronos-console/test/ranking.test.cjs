// PURPOSE: Ranking.test module or file in chronos-console.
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
