'use strict';
const test = require('node:test');
const assert = require('node:assert');
const CB = require('../lib/costbreak.cjs');

test('costs add up to the break-even, and the price gap is recoverable from the net', () => {
  // 200 USD, best route lost 0.15 before the loan and gas: 5 bps of pool fee on each leg, 2 bps of impact total
  const c = CB.decompose({ amountUsd: 200, netUsd: -0.15, gasUsd: 0.046, loanBps: 0, legs: [{ feeBps: 5, impactBps: 1 }, { feeBps: 5, impactBps: 1 }] });
  assert.strictEqual(c.feeBps, 10);
  assert.strictEqual(c.impactBps, 2);
  assert.strictEqual(c.loanBps, 0);
  assert.strictEqual(c.gasBps, 2.3);
  assert.strictEqual(c.totalBps, 14.3);
  assert.strictEqual(c.netBps, -7.5);
  // raw = net + total: the gap the pools actually offered, before fees, impact, loan and gas
  assert.strictEqual(c.rawBps, 6.8);
  assert.strictEqual(c.shortBps, 7.5);
  assert.strictEqual(c.mustFall.cost, 'pool fee');
  assert.match(c.verdict, /needs 7.5 bps more: pool fee/);
});

test('the loan fee is zero when a fee-free lender is used, and never named as the thing to fix', () => {
  const c = CB.decompose({ amountUsd: 5000, netUsd: 0.47, gasUsd: 0.031, loanBps: 0, legs: [{ feeBps: 1, impactBps: 0.5 }, { feeBps: 1, impactBps: 0.5 }] });
  assert.strictEqual(c.loanBps, 0);
  assert.ok(c.parts.every((p) => p.cost !== 'flash loan' || p.bps === 0));
  assert.notStrictEqual(c.mustFall.cost, 'flash loan');
  assert.match(c.verdict, /^positive: 0.94 bps after every cost/);
});

test('the largest cost is named with what would remove it', () => {
  const c = CB.decompose({ amountUsd: 1000, netUsd: -2, gasUsd: 0.03, loanBps: 0, legs: [{ feeBps: 2, impactBps: 18 }] });
  assert.strictEqual(c.mustFall.cost, 'price impact');
  assert.strictEqual(c.mustFall.bps, 18);
  assert.match(c.mustFall.how, /smaller size|more depth/);
  assert.strictEqual(c.parts[0].cost, 'price impact');
});

test('a size of zero reports nulls instead of dividing by it', () => {
  const c = CB.decompose({ amountUsd: 0, netUsd: 0, gasUsd: 0.03, loanBps: 5, legs: [{ feeBps: 2, impactBps: 1 }] });
  assert.strictEqual(c.netBps, null);
  assert.strictEqual(c.gasBps, null);
  assert.strictEqual(c.rawBps, null);
  assert.strictEqual(c.verdict, null);
  assert.strictEqual(c.totalBps, 8); // costs are still named
});

test('a missing fee is named as unknown, never counted as free', () => {
  const c = CB.decompose({ amountUsd: 200, netUsd: -0.2, gasUsd: 0.05, loanBps: 0, legs: [{ feeBps: null, impactBps: 2 }] });
  assert.strictEqual(c.feeBps, 0);
  assert.strictEqual(c.feeKnown, false);
  assert.strictEqual(c.unknownLegs, 1);
  assert.strictEqual(c.totalBps, 4.5); // impact 2 + gas 2.5; the fee is unknown, not zero
  assert.match(c.verdict, /fee unknown on 1 leg\(s\)/);
  assert.match(c.verdict, /needs 10 bps more/);
});

test('a known fee on every leg says the model is complete', () => {
  const c = CB.decompose({ amountUsd: 200, netUsd: -0.2, gasUsd: 0.05, loanBps: 0, legs: [{ feeBps: 30, impactBps: 1 }, { feeBps: 4, impactBps: 1 }] });
  assert.strictEqual(c.feeKnown, true);
  assert.strictEqual(c.unknownLegs, 0);
  assert.strictEqual(c.feeBps, 34);
  assert.ok(!/fee unknown/.test(c.verdict));
});

test('an unpriced gas or net is unknown, never a substituted zero (ported in 2.10.1)', () => {
  const c = CB.decompose({ amountUsd: 200, netUsd: null, gasUsd: undefined, loanBps: 0, legs: [{ feeBps: 5, impactBps: 1 }] });
  assert.strictEqual(c.gasBps, null);
  assert.strictEqual(c.netBps, null);
  assert.strictEqual(c.verdict, null, 'no verdict is made from a missing price');
});
