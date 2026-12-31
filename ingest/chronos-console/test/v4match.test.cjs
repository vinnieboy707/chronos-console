// PURPOSE: V4match.test module or file in chronos-console.
'use strict';
// The console and ChronosFlashArbV4 must agree on every leg before anything can trade. V4 (chronos-arb-contracts
// src/ChronosFlashArbV4.sol) keeps V3's 7-field Leg tuple, but answers version() "4.x" and splits the V3 router leg:
// Dex.UniV3Router (0) is SwapRouter02's 7-field call, Dex.UniV3RouterLegacy (6) is the 8-field call with a deadline.
// Before 2026-12-14 the console read "4.0.0" as a v2 contract and encoded the old 5-field leg, so no V4 call matched.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const E = require('../lib/engine.cjs');
const CI = require('../lib/contractinfo.cjs');
const VENUES = require('../lib/venues.cjs');

const CFG = { MIN_NET_PROFIT_USD: 0.01, MAX_SLIPPAGE_BPS: 50, MIN_PROFIT_CAPTURE_BPS: 5000, DEADLINE_SECONDS: 3 };
const U = '0x' + 'aa'.repeat(20);
const W = '0x' + 'bb'.repeat(20);
const POOL = '0x' + 'dd'.repeat(20);

// the real venue entries, not stand-ins: the routers come from the venues.json that ships
const venue = (id) => VENUES.loadList().find((v) => v.id === id);
const routerMarket = (id) => { const v = venue(id); return { id: `${id}:500`, venueId: id, kind: 'v3', fee: 500, router: v.router }; };
const build = (markets, contract) => E.buildRunParams({
  asset: U, tokenB: W, amount: 1000n,
  cand: { contractProfit: 100n, premium: 0n, outs: [900n, 1100n] },
  route: { markets, path: [U, W, U] }, cfg: CFG, assetPrice8: 100000000n, decimals: 6, nowSec: 1000, contract, source: 1,
});

test('version() 4.x is read as the V3 leg tuple (kind 3), not the old v2 shape', () => {
  assert.strictEqual(CI.kindFor('4.0.0'), 3);
  assert.strictEqual(CI.kindFor('3.1.0'), 3);
  assert.strictEqual(CI.kindFor(null), 2, 'ChronosFlashArbV2 has no version(): it stays kind 2');
  assert.strictEqual(CI.kindFor('5.0.0'), 2, 'an unknown major is not guessed into the V3 tuple');
  assert.ok(CI.flashKind({ kind: 3 }) && CI.flashKind({ kind: 2 }) && !CI.flashKind({ kind: 1 }) && !CI.flashKind(null));
});

test('on V4, a Uniswap V3 router leg goes to SwapRouter02 as Dex.UniV3Router (0)', () => {
  const p = build([routerMarket('uniswap_v3'), routerMarket('uniswap_v3')], { kind: 3, routerSplit: true });
  assert.strictEqual(p.v, 3);
  assert.strictEqual(p.legs[0].dex, 0);
  assert.strictEqual(p.legs[0].target.toLowerCase(), '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', 'SwapRouter02, the router Deploy.s.sol allowlists');
});

test('on V4, a SwapRouter-V1 fork (Pancake V3) is sent as Dex.UniV3RouterLegacy (6) with its own router', () => {
  const p = build([routerMarket('pancake_v3'), routerMarket('pancake_v3')], { kind: 3, routerSplit: true });
  assert.strictEqual(p.legs[0].dex, 6);
  assert.strictEqual(p.legs[0].target, venue('pancake_v3').router);
});

test('on V3 (3.x) nothing changed: a V3 router leg is still Dex 0 to the venue router', () => {
  const p = build([routerMarket('uniswap_v3'), routerMarket('pancake_v3')], { kind: 3, routerSplit: false });
  assert.deepStrictEqual(p.legs.map((l) => [l.dex, l.target]), [[0, venue('uniswap_v3').router], [0, venue('pancake_v3').router]]);
});

test('a pool-direct leg on V4 stays Dex.V3Pool (2) when the factory is allowlisted', () => {
  const v = venue('pancake_v3');
  const m = { id: 'pancake_v3:500', venueId: 'pancake_v3', kind: 'v3', fee: 500, router: v.router, factory: v.factory.toLowerCase(), address: POOL };
  const contract = { kind: 3, routerSplit: true, factories: { [v.factory.toLowerCase()]: { allowed: true, v2FeeBps: 0, lookup: 0 } } };
  const p = build([m, m], contract);
  assert.deepStrictEqual(p.legs.map((l) => [l.dex, l.target]), [[2, POOL], [2, POOL]]);
});

// The real counterpart: the enum order the encoder relies on, read from the contract that will be deployed. The source
// lives in vinnieboy707/chronos-arb-contracts; point CHRONOS_ARB_CONTRACTS at that checkout (CI and the dev box do).
const V4_SRC = path.join(process.env.CHRONOS_ARB_CONTRACTS || path.join(__dirname, '..', '..', '..', '..', 'chronos-arb-contracts'), 'src', 'ChronosFlashArbV4.sol');
test('the Dex values the console sends are the ones ChronosFlashArbV4.sol declares', { skip: fs.existsSync(V4_SRC) ? false : `no chronos-arb-contracts checkout at ${V4_SRC}` }, () => {
  const sol = fs.readFileSync(V4_SRC, 'utf8');
  const dex = sol.match(/enum\s+Dex\s*\{([^}]*)\}/)[1].split(',').map((s) => s.trim()).filter(Boolean);
  assert.strictEqual(dex.indexOf('UniV3Router'), 0);
  assert.strictEqual(dex.indexOf('UniV2Router'), 1);
  assert.strictEqual(dex.indexOf('V3Pool'), 2);
  assert.strictEqual(dex.indexOf('V2Pair'), 3);
  assert.strictEqual(dex.indexOf('CurvePool'), 4);
  assert.strictEqual(dex.indexOf('V4Pool'), 5);
  assert.strictEqual(dex.indexOf('UniV3RouterLegacy'), 6);
  const leg = sol.match(/struct\s+Leg\s*\{([^}]*)\}/)[1].split(';').map((s) => s.replace(/\/\/.*$/gm, '').trim().split(/\s+/).pop()).filter(Boolean);
  assert.deepStrictEqual(leg, ['dex', 'target', 'tokenOut', 'fee', 'tickSpacing', 'hook', 'minOut'], 'V4 keeps the V3 Leg tuple the encoder sends');
  assert.match(sol, /function version\(\)[^}]*"4\./, 'V4 answers version() 4.x, which kindFor maps to the V3 tuple');
});
