// PURPOSE: Cadence.test module or file in chronos-console.
'use strict';
// `chronos cadence` shows the gap between scans from the engine log. The log is the only honest source: it is written
// once per successful scan, with a timestamp, by the process that actually scanned. A long gap is explained from the
// same file: the lines between the two scans are classified into plan pace, rate limit, scan error and restart.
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

test('a long gap is explained by the waits and errors written between the two scans', () => {
  const text = [
    ok(0),
    `${T(1)} plan pacing: SwiftNodes free allows one scan of 88 requests every 1179 s at most (5 req/s, 250,000 a month); fast lane paused 1 h. Add an unmetered node or set SWIFTNODES_PLAN to your plan`,
    `${T(2)} every node is at its plan pace; next scan in 1179 s`,
    `${T(3)} ALCHEMY_API_KEY is at its plan limit: resting 30 s; retrying the scan on ARB_RPC_URL_2`,
    `${T(4)} CU budget: this scan 120 CU · month 1 of 2 (0%) · full 1 · fast 0`,
    ok(1200),
  ].join('\n');
  const x = C.explain(text, { minMs: 60000, now: Date.parse(T(1200)) });
  assert.strictEqual(x.long.length, 1);
  const g = x.long[0];
  assert.strictEqual(g.ms, 1200000);
  assert.strictEqual(g.open, false);
  assert.deepStrictEqual(g.kinds, { 'plan-pace': 2, 'rate-limit': 1 });
  assert.strictEqual(g.total, 3);
  assert.strictEqual(g.others, 1, 'a CU budget line is not a reason and is only counted');
  assert.strictEqual(g.lines.length, 3);
  assert.strictEqual(g.lines[0].kind, 'plan-pace');
  assert.match(g.lines[0].text, /plan pacing/);
  assert.strictEqual(x.unexplained, 0);
});

test('scan errors, a rate limit inside one, and restarts are told apart', () => {
  const text = [
    ok(0),
    `${T(5)} scan error 429 Too Many Requests`,
    `${T(20)} scan error nonce too low`,
    `${T(60)} stopped (forced: a wait did not return within 5000 ms; nothing was left running)`,
    `${T(90)} running: 423 pools · Multicall3 on · every 20s`,
    ok(200),
  ].join('\n');
  const g = C.explain(text, { minMs: 60000, now: Date.parse(T(200)) }).long[0];
  assert.deepStrictEqual(g.kinds, { 'rate-limit': 1, 'scan-error': 1, restart: 2 });
  assert.strictEqual(g.total, 4);
  assert.deepStrictEqual(g.lines.map((l) => l.kind), ['rate-limit', 'scan-error', 'restart', 'restart']);
});

test('a gap under the threshold is not explained, and a stall still open is reported as open', () => {
  const text = [ok(0), `${T(5)} scan error nonce too low`, ok(20)].join('\n');
  const x = C.explain(text, { minMs: 60000, now: Date.parse(T(600)) });
  assert.strictEqual(x.long.length, 1, 'the 20 s gap is not long; the 580 s stall with no second scan is');
  assert.strictEqual(x.long[0].open, true);
  assert.strictEqual(x.long[0].ms, 580000);
  assert.deepStrictEqual(x.long[0].kinds, {});
});

test('the default threshold is three times the median, never under a minute', () => {
  const fast = Array.from({ length: 11 }, (_, i) => ok(i * 20));
  const x = C.explain([...fast, ok(500)].join('\n'), { now: Date.parse(T(500)) });
  assert.strictEqual(x.minMs, 60000);
  assert.strictEqual(x.long.length, 1);
  assert.strictEqual(x.long[0].ms, 300000);
  // a deliberately slow engine's normal pace is not a long gap: its own median sets the bar
  const paced = [ok(0), `${T(1179)} plan pacing: a slow plan`, ok(1179), ok(2358), ok(3537)].join('\n');
  const y = C.explain(paced, { now: Date.parse(T(3537)) });
  assert.strictEqual(y.minMs, 3 * 1179000);
  assert.strictEqual(y.long.length, 0);
});

test('a long gap with nothing in it says so, rather than guessing', () => {
  const text = [ok(0), `${T(10)} CU budget: this scan 120 CU · month 1 of 2 (0%)`, ok(600)].join('\n');
  const x = C.explain(text, { minMs: 60000, now: Date.parse(T(600)) });
  assert.strictEqual(x.long[0].total, 0);
  assert.strictEqual(x.long[0].lines.length, 0);
  assert.strictEqual(x.long[0].others, 1);
  assert.strictEqual(x.unexplained, 1);
});

test('the lines it shows are redacted like every other log line', () => {
  const text = [ok(0), `${T(5)} ARB_RPC_URL is at its plan limit: https://arb-mainnet.g.alchemy.com/v2/abcdefghijklmnop`, ok(600)].join('\n');
  const g = C.explain(text, { minMs: 60000, now: Date.parse(T(600)) }).long[0];
  assert.match(g.lines[0].text, /\[rpc-url\]/);
  assert.doesNotMatch(g.lines[0].text, /alchemy\.com/);
});
