'use strict';
// `chronos cadence` shows the gap between scans from the engine log. The log is the only honest source: it is written
// once per successful scan, with a timestamp, by the process that actually scanned.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../lib/cadence.cjs');

const T = (s) => new Date(Date.UTC(2026, 10, 30, 16, 0, s)).toISOString();
const ok = (s, extra = '') => `${T(s)} scan ok · block 528859243 · 8161 ms · 2103 quotes · node ALCHEMY_API_KEY${extra}`;

test('only scan lines count, and their timestamps are used as written', () => {
  const text = [
    `${T(0)} running: 423 pools · Multicall3 on · every 20s`,
    ok(0),
    `${T(10)} scan error 429`,
    `${T(30)} CU budget: this scan 120 CU · month 1 of 2 (0%)`,
    ok(30),
    ok(90),
    'garbage line without a timestamp',
  ].join('\n');
  const at = C.parse(text);
  assert.strictEqual(at.length, 3);
  assert.deepStrictEqual(C.gaps(at), [30000, 60000]);
});

test('the median gap is the cadence, not an average of outliers', () => {
  const at = C.parse([ok(0), ok(20), ok(41), ok(63), ok(963)].join('\n'));
  const s = C.stats(at);
  assert.strictEqual(s.n, 4);
  assert.strictEqual(s.medianMs, 22000, 'upper median of 20/21/22/900 s');
  assert.strictEqual(s.minMs, 20000);
  assert.strictEqual(s.maxMs, 900000);
  assert.strictEqual(s.perHour, Math.round(3600000 / s.medianMs));
});

test('no scan lines is reported as nothing measured, never as a zero gap', () => {
  const s = C.stats(C.parse('2026-11-30T16:00:00.000Z boot\n'));
  assert.strictEqual(s.n, 0);
  assert.strictEqual(s.medianMs, null);
  assert.strictEqual(s.perHour, null);
});
