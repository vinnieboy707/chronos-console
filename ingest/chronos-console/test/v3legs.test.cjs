// PURPOSE: V3legs.test module or file in chronos-console.
'use strict';
// The V3 contract takes a fixed Leg tuple (dex, target, tokenOut, fee, tickSpacing, hook, minOut). These tests pin the
// exact object the engine builds for it — a hookless V4 leg, a direct pool/pair/router leg — and pin that the V1 and V2
// shapes did not change while V3 support was added.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../lib/engine.cjs');

const CFG = { MIN_NET_PROFIT_USD: 0.01, MAX_SLIPPAGE_BPS: 50, MIN_PROFIT_CAPTURE_BPS: 5000, DEADLINE_SECONDS: 120 };
const Z = '0x' + '0'.repeat(40);
const PM = '0x' + '11'.repeat(20);
const U = '0x' + 'aa'.repeat(20);
const W = '0x' + 'bb'.repeat(20);
const R = '0x' + 'cc'.repeat(20);
const POOL = '0x' + 'dd'.repeat(20);
const PAIR = '0x' + 'ee'.repeat(20);
const F = '0x' + 'ff'.repeat(20);

const v4 = (over = {}) => ({ id: 'uni-v4', kind: 'v4', fee: 500, tickSpacing: 60, poolManager: PM, ...over });
const router = { id: 'uni-v3', kind: 'v3', router: R, fee: 500 };
const build = (over = {}) => E.buildRunParams({
  asset: U, tokenB: W, amount: 1000n,
  cand: { contractProfit: 100n, premium: 0n, outs: [900n, 1100n] },
  route: { markets: [v4(), router], path: [U, W, U] },
  cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec: 1000,
  contract: { kind: 3, v4: PM }, source: 0, ...over,
});

test('a V4 leg is encoded hookless, with its tick spacing and the contract\'s PoolManager as target', () => {
  const p = build();
  assert.strictEqual(p.v, 3);
  assert.strictEqual(p.source, 0);
  assert.deepStrictEqual(Object.keys(p.legs[0]).sort(), ['dex', 'fee', 'hook', 'minOut', 'target', 'tickSpacing', 'tokenOut'],
    'a V3 leg is exactly the struct: no v2dex, factory, router or kind field');
  assert.strictEqual(p.legs[0].dex, 5, 'Dex.V4Pool');
  assert.strictEqual(p.legs[0].target, PM);
  assert.strictEqual(p.legs[0].tokenOut, W);
  assert.strictEqual(p.legs[0].fee, 500);
  assert.strictEqual(p.legs[0].tickSpacing, 60);
  assert.strictEqual(p.legs[0].hook, Z, 'hookless: the contract reverts any other hook');
});

test('a V4 pool with a hook is refused, not silently encoded hookless', () => {
  assert.throws(() => build({ route: { markets: [v4({ hook: '0x' + '22'.repeat(20) }), router], path: [U, W, U] } }), /hook.*not allowed on a V3 swap leg/);
});

test('a V4 leg without a tick spacing, or on another PoolManager, is refused', () => {
  assert.throws(() => build({ route: { markets: [v4({ tickSpacing: undefined }), router], path: [U, W, U] } }), /needs its tick spacing/);
  assert.throws(() => build({ route: { markets: [v4({ tickSpacing: 0 }), router], path: [U, W, U] } }), /needs its tick spacing/);
  assert.throws(() => build({ route: { markets: [v4({ poolManager: '0x' + '33'.repeat(20) }), router], path: [U, W, U] } }), /not this contract's V4/);
  assert.throws(() => build({ contract: { kind: 3, v4: null }, route: { markets: [v4(), router], path: [U, W, U] } }), /no V4 PoolManager/);
});

test('non-V4 V3 legs use the same market modes as v2, in the V3 tuple', () => {
  const pm = { kind: 3, v4: PM, factories: { [F]: { allowed: true, v2FeeBps: 30, lookup: 0 } }, curvePools: {} };
  const p = build({ contract: pm, route: { markets: [router, { id: 'v2', kind: 'v2', address: PAIR, factory: F, fee: 30, router: R }], path: [U, W, U] } });
  assert.deepStrictEqual([p.legs[0].dex, p.legs[0].target], [0, R], 'a V3 venue by router is UniV3Router');
  assert.strictEqual(p.legs[0].tickSpacing, 0);
  assert.strictEqual(p.legs[0].hook, Z);
  assert.deepStrictEqual([p.legs[1].dex, p.legs[1].target], [3, PAIR], 'an allowed V2 factory is a direct V2Pair leg');
});

test('the V2 call is byte-for-byte what it was: v2dex, factory, kind, no tickSpacing or hook', () => {
  const contract = { kind: 2, factories: { [F]: { allowed: true, v2FeeBps: 0, lookup: 1 } }, curvePools: {}, vault: '0x' + '44'.repeat(20) };
  const dromos = { id: 'dromos', kind: 'dromos', address: POOL, factory: F, fee: 0, tickSpacing: 100, router: R };
  const p = build({ contract, route: { markets: [router, dromos], path: [U, W, U] } });
  assert.strictEqual(p.v, 2);
  assert.strictEqual(p.source, 0);
  assert.deepStrictEqual(Object.keys(p.legs[0]).sort(), ['dex', 'fee', 'kind', 'minOut', 'router', 'target', 'tokenOut', 'v2dex']);
  assert.deepStrictEqual([p.legs[1].v2dex, p.legs[1].kind, p.legs[1].fee, p.legs[1].target], [2, 'dromos', 100, POOL]);
  for (const l of p.legs) assert.ok(!('tickSpacing' in l) && !('hook' in l), 'the V2 shape is untouched');
});

test('the V1 call is unchanged: no version tag, no leg kind', () => {
  const p = build({ contract: null, route: { markets: [router, { ...router, kind: 'v2' }], path: [U, W, U] } });
  assert.ok(!('v' in p) && !('source' in p));
  assert.deepStrictEqual(Object.keys(p.legs[0]).sort(), ['dex', 'fee', 'minOut', 'router', 'tokenOut']);
});
