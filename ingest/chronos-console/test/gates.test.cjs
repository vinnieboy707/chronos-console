// PURPOSE: Gates.test module or file in chronos-console.
'use strict';
// The gates from docs/EDGE-EVIDENCE.md. The numbers are the study's: a $10 route at $0.05 gas needs 55 bps before it is
// worth ranking, the median winner cleared 6.1 bps at a 4.4 bps median divergence, and 60% of real attempts had a leg
// the contract could not execute.
const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/gates.cjs');

test('the cost bar is gas plus premium in bps of the size', () => {
  // $0.0501 of gas on $10 is 50.1 bps, plus Aave's 5 bps premium
  assert.ok(Math.abs(G.costBarBps({ gasUsd: 0.0501, premiumBps: 5, notionalUsd: 10 }) - 55.1) < 1e-9);
  // the same gas on $5,000 is a tenth of a bp
  assert.ok(Math.abs(G.costBarBps({ gasUsd: 0.0501, premiumBps: 5, notionalUsd: 5000 }) - 5.1002) < 1e-3);
  // a zero-fee lender drops the premium, not the gas
  assert.ok(Math.abs(G.costBarBps({ gasUsd: 0.0501, premiumBps: 0, notionalUsd: 10 }) - 50.1) < 1e-9);
  assert.strictEqual(G.costBarBps({ gasUsd: 0.05, premiumBps: 5, notionalUsd: 0 }), null);
  assert.strictEqual(G.costBarBps({ gasUsd: NaN, premiumBps: 5, notionalUsd: 10 }), null);
  assert.strictEqual(G.costBarBps({ gasUsd: -1, premiumBps: 5, notionalUsd: 10 }), null);
});

test('a route that cannot pay for itself is rejected, however wide the divergence', () => {
  // the study's typical case: 4.4 bps of divergence at $10
  const small = G.clearsCostBar({ edgeBps: 4.4, gasUsd: 0.0501, premiumBps: 5, notionalUsd: 10 });
  assert.strictEqual(small.ok, false);
  assert.ok(small.bar > 50 && small.bar < 60, `bar ${small.bar}`);
  assert.match(small.why, /under the/);
  // the same 4.4 bps at $5,000 still fails while the loan costs 5 bps: gas stops mattering, the premium does not. This is
  // why the bar has to carry the loan and not only gas, and why a zero-fee lender changes which routes are worth ranking.
  assert.strictEqual(G.clearsCostBar({ edgeBps: 4.4, gasUsd: 0.0501, premiumBps: 5, notionalUsd: 5000 }).ok, false);
  assert.strictEqual(G.clearsCostBar({ edgeBps: 4.4, gasUsd: 0.0501, premiumBps: 0, notionalUsd: 5000 }).ok, true);
  // the median winner's 6.1 bps cleared its own bar at its own size
  assert.strictEqual(G.clearsCostBar({ edgeBps: 6.1, gasUsd: 0.0388, premiumBps: 5, notionalUsd: 500 }).ok, true);
  // exactly at the bar is not enough of a margin to rank, but it is not a rejection either
  assert.strictEqual(G.clearsCostBar({ edgeBps: 55.1, gasUsd: 0.0501, premiumBps: 5, notionalUsd: 10 }).ok, true);
  // unknown edge or size never passes
  assert.strictEqual(G.clearsCostBar({ edgeBps: null, gasUsd: 0.05, premiumBps: 5, notionalUsd: 10 }).ok, false);
  assert.strictEqual(G.clearsCostBar({ edgeBps: 100, gasUsd: 0.05, premiumBps: 5, notionalUsd: 0 }).ok, false);
});

test('venue coverage counts sendable legs, and names the ones that are only prices', () => {
  const ready = (m) => m.ready;
  assert.deepStrictEqual(G.venueCoverage([{ venueId: 'uniswap_v3', ready: true }, { venueId: 'uniswap_v2', ready: true }], ready), { ok: true, legs: 2, sendable: 2, missing: [] });
  const mixed = G.venueCoverage([{ venueId: 'uniswap_v3', ready: true }, { venueId: 'uniswap_v4', ready: false }], ready);
  assert.strictEqual(mixed.ok, false);
  assert.strictEqual(mixed.sendable, 1);
  assert.deepStrictEqual(mixed.missing, ['uniswap_v4']);
  // no legs is not a route
  assert.strictEqual(G.venueCoverage([], ready).ok, false);
  assert.strictEqual(G.venueCoverage(null, ready).ok, false);
});

test('the stale-thin signal needs all four conditions', () => {
  const good = { depthUsd: 8000, movedBps: 120, competing: 0, edgeBps: 60, costBarBps: 12 };
  assert.strictEqual(G.staleThinSignal(good).fire, true, 'thin, moved, alone, and pays');
  // each one on its own stops it
  assert.strictEqual(G.staleThinSignal({ ...good, depthUsd: 90000 }).fire, false, 'not thin');
  assert.strictEqual(G.staleThinSignal({ ...good, movedBps: 3 }).fire, false, 'did not move');
  assert.strictEqual(G.staleThinSignal({ ...good, competing: 2 }).fire, false, 'someone else traded it');
  assert.strictEqual(G.staleThinSignal({ ...good, edgeBps: 4 }).fire, false, 'edge under the cost bar');
  // depth unknown is not depth zero
  const unknown = G.staleThinSignal({ ...good, depthUsd: null });
  assert.strictEqual(unknown.fire, false);
  assert.match(unknown.why.join(' '), /depth unknown/);
  // and it says why, so a quiet run can be read
  assert.match(G.staleThinSignal({ ...good, competing: 1, movedBps: 1 }).why.join(' '), /competing|did not move/);
});
