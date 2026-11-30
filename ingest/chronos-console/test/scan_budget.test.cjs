'use strict';
// Quotes are the expensive part of a scan. Every route used to get one, which cost ~1,000 RPC calls and, on a metered
// node, paced the engine to one scan every ~50 minutes (2.9.49). The budget keeps the routes with the best price-only
// spread and never reorders what the scan then decides on.
const test = require('node:test');
const assert = require('node:assert');
const { pickQuoted } = require('../lib/scan.cjs');

const R = (spot, idx) => ({ idx, c: { spot } });

test('the budget keeps the best price spread, and only those', () => {
  const routes = [R(1.001, 0), R(1.02, 1), R(1.005, 2), R(1.01, 3)];
  const p = pickQuoted(routes, 2);
  assert.strictEqual(p.all, false);
  assert.deepStrictEqual(p.idx, [1, 3]);
  assert.strictEqual(p.skipped, 2);
});

test('0, a missing budget, or a budget past the list quotes every route', () => {
  const routes = [R(1.001, 0), R(1.02, 1)];
  for (const b of [0, undefined, null, 5, 2]) assert.deepStrictEqual(pickQuoted(routes, b).idx, [0, 1], String(b));
  assert.strictEqual(pickQuoted(routes, 0).all, true);
});

test('ties and missing spreads are ordered deterministically by enumeration', () => {
  const routes = [{ idx: 0, c: {} }, R(1.01, 1), { idx: 2, c: { spot: null } }, R(1.01, 3)];
  assert.deepStrictEqual(pickQuoted(routes, 2).idx, [1, 3]);
  assert.deepStrictEqual(pickQuoted(routes, 2).idx, pickQuoted(routes, 2).idx);
});
