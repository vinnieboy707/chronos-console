// PURPOSE: Frontier.test module or file in chronos-console.
'use strict';
// The frontier report must never quietly drop a pool, never call an unpriceable token priced, and never rank a thin
// pool above a deep one when the gap is unknown. These are the pure decisions; the live read is `chronos frontier`.
const test = require('node:test');
const assert = require('node:assert');
const F = require('../lib/frontier.cjs');

const KNOWN = new Set(['0xweth', '0xusdc']);

test('outside: a pool is outside only when neither side is the priced universe', () => {
  assert.strictEqual(F.outside(['0xweth', '0xusdc'], KNOWN), false, 'the majors are inside');
  assert.strictEqual(F.outside(['0xsusdai', '0xusdc'], KNOWN), true, 'one outside token makes the pool outside');
  assert.strictEqual(F.outside(['0xsusdai', '0xother'], KNOWN), true);
  assert.strictEqual(F.outside(['0xweth'], KNOWN), false, 'a malformed pair is not claimed as outside');
  assert.strictEqual(F.outside(null, KNOWN), false);
});

test('dislocationBps: market against the vault NAV, in bps, and unknown stays unknown', () => {
  assert.strictEqual(F.dislocationBps(0.98, 1), -200, 'a 2% discount is -200 bps');
  assert.strictEqual(F.dislocationBps(1.02, 1), 200);
  assert.strictEqual(F.dislocationBps(1, 1), 0);
  assert.strictEqual(F.dislocationBps(0, 1), null, 'no price is not a gap');
  assert.strictEqual(F.dislocationBps(1, 0), null, 'no NAV is not a gap');
  assert.strictEqual(F.dislocationBps(null, 1), null);
});

test('rank: widest gap first, unpriceable pools last, ties by depth; nothing is dropped', () => {
  const rows = [
    { name: 'deep-wide', reserveUsd: 5e6, dislocationBps: -300 },
    { name: 'thin-wide', reserveUsd: 3e5, dislocationBps: 300 },
    { name: 'unknown-deep', reserveUsd: 7e6, dislocationBps: null },
    { name: 'small', reserveUsd: 4e5, dislocationBps: 25 },
  ];
  assert.deepStrictEqual(F.rank(rows).map((r) => r.name), ['deep-wide', 'thin-wide', 'small', 'unknown-deep']);
  assert.strictEqual(F.rank(rows).length, rows.length, 'no pool disappears from the report');
});

test('summarize: counts priced pools and totals reserve without inventing a gap', () => {
  const rows = F.rank([
    { reserveUsd: 1e6, dislocationBps: -150 },
    { reserveUsd: 2e6, dislocationBps: null },
    { reserveUsd: 500000, dislocationBps: 40 },
  ]);
  const s = F.summarize(rows);
  assert.strictEqual(s.outside, 3);
  assert.strictEqual(s.priced, 2, 'a null gap is not priced');
  assert.strictEqual(s.reserveUsd, 3500000);
  assert.strictEqual(s.widestBps, -150, 'the widest gap by absolute size, sign kept');
  assert.strictEqual(F.summarize([]).priced, 0);
  assert.strictEqual(F.summarize([]).widestBps, 0);
});

test('assumedNav: a peg is a reference, and everything else has none', () => {
  assert.strictEqual(F.assumedNav('USDG'), 1, 'a dollar-pegged token is measured against $1');
  assert.strictEqual(F.assumedNav('usdc'), 1);
  assert.strictEqual(F.assumedNav('WETH'), null, 'ETH has no peg');
  assert.strictEqual(F.assumedNav(''), null);
  assert.strictEqual(F.dislocationBps(0.9966, F.assumedNav('USDG')), -34, 'a depeg of 0.34% is -34 bps');
});

test('the depth floor is real and the stable list holds the dollars this report can value', () => {
  assert.ok(F.MIN_RESERVE_USD >= 100000, 'a $100k floor would rank one wallet moving as a signal');
  for (const s of ['usdc', 'usdt', 'dai', 'usdg']) assert.ok(F.STABLE.has(s), `${s} is a dollar`);
  assert.ok(!F.STABLE.has('weth'), 'ETH is not a dollar');
});
