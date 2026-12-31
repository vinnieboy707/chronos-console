// PURPOSE: Sizes.test module or file in chronos-console.
'use strict';
// chronos study --sizes (lib/sizes.cjs): netExpected and netRealized by trade size from the receipts journal, never
// mixed; a fill is realizedUsd − gasUsd; the what-if counts positive quotes inside / below / above a ladder and by the
// nearest screen size; the last scan's multi-size screen tally is read back. No stand-in: the journal lines are written
// by the real lib/journal.cjs writer into a temporary folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const J = require('../lib/journal.cjs');
const SZ = require('../lib/sizes.cjs');

function journal() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sizes-'));
  J.recordQuotes(dir, 100, [
    { buyOn: 'a', sellOn: 'b', borrowSymbol: 'USDC', otherSymbol: 'WETH', approved: true, amountUsd: 20, netUsd: 0.4 },
    { buyOn: 'a', sellOn: 'c', borrowSymbol: 'USDC', otherSymbol: 'WETH', approved: false, reasons: ['below floor'], amountUsd: 30, netUsd: 0.1 },
    { buyOn: 'a', sellOn: 'b', borrowSymbol: 'USDC', otherSymbol: 'ARB', approved: false, reasons: ['below floor'], amountUsd: 2500, netUsd: -1.5 },
    { buyOn: 'd', sellOn: 'b', borrowSymbol: 'WETH', otherSymbol: 'ARB', approved: true, amountUsd: 600, netUsd: 1.5 },
  ]);
  J.recordTrade.sent(dir, { venue: 'a → b', sizeUsd: 20, expectedUsd: 0.4, txHash: '0x' + '1'.repeat(64), block: 101 });
  J.recordTrade.settled(dir, { venue: 'a → b', sizeUsd: 20, expectedUsd: 0.4, realizedUsd: 0.35, gasUsd: 0.05, status: 'success', txHash: '0x' + '1'.repeat(64), block: 101 });
  J.recordTrade.settled(dir, { venue: 'a → b', sizeUsd: 600, expectedUsd: 1.5, realizedUsd: 0, gasUsd: 0.06, status: 'reverted', txHash: '0x' + '2'.repeat(64), block: 102 });
  J.recordTrade.settled(dir, { venue: 'a → b', sizeUsd: 600, expectedUsd: 1.5, realizedUsd: null, gasUsd: null, status: 'pending', txHash: '0x' + '3'.repeat(64), block: 103 });
  return J.read(dir).records;
}

test('buckets by order of magnitude; quotes and fills are read apart; a fill is realizedUsd − gasUsd (a revert is −gas)', () => {
  assert.strictEqual(SZ.bucketOf(20), '$10–$25'); assert.strictEqual(SZ.bucketOf(600), '$250–$1000'); assert.strictEqual(SZ.bucketOf(30000), '$25000+'); assert.strictEqual(SZ.bucketOf(0), null);
  const j = SZ.fromJournal(journal());
  assert.strictEqual(j.quotes.length, 4);
  assert.deepStrictEqual(j.fills.map((f) => [f.sizeUsd, Math.round(f.netRealizedUsd * 100) / 100, f.status]), [[20, 0.3, 'success'], [600, -0.06, 'reverted']], 'gas is subtracted; the pending trade is no fill');
  assert.ok(!j.fills.some((f) => f.status === 'sent'), 'a sent line is an expectation, never a fill');
  const odd = SZ.fromJournal([{ kind: 'trade', phase: 'settled', status: 'pending', sizeUsd: 50, realizedUsd: 1, gasUsd: 0.1 }, { kind: 'trade', phase: 'sent', status: 'sent', sizeUsd: 50, realizedUsd: 1, gasUsd: 0.1 }]);
  assert.deepStrictEqual(odd.fills, [], 'only a receipt (success or reverted) is a fill, whatever numbers a line carries');
});

test('the distribution: n, total, median and share of the positive total per size bucket', () => {
  const d = SZ.distribution(SZ.fromJournal(journal()).quotes, 'netExpectedUsd');
  const by = Object.fromEntries(d.map((x) => [x.bucket, x]));
  assert.strictEqual(by['$10–$25'].n, 1); assert.strictEqual(by['$25–$100'].n, 1);
  assert.strictEqual(by['$250–$1000'].positiveSharePct, 75, '1.5 of the 2.0 positive netExpected');
  assert.strictEqual(by['$1000–$5000'].totalUsd, -1.5); assert.strictEqual(by['$1000–$5000'].positiveSharePct, 0);
  assert.deepStrictEqual(SZ.distribution([], 'netExpectedUsd'), [], 'nothing recorded: an empty result, not an error');
});

test('the what-if: positive quotes inside / below / above a ladder, and the nearest screen size of each', () => {
  const q = SZ.fromJournal(journal()).quotes;
  const w = SZ.whatIf(q, { ladder: [200, 500, 1000, 2500], screenSizeUsd: 1000 });
  assert.strictEqual(w.positive, 3);
  assert.deepStrictEqual([w.inLadder, w.belowLadder, w.aboveLadder], [1, 2, 0], 'the $20 and $30 quotes sit below a $200 ladder');
  assert.deepStrictEqual(w.screenSizesUsd, [200, 500, 1000]);
  assert.deepStrictEqual(w.nearestScreenSize.map((x) => [x.sizeUsd, x.n]), [[200, 2], [500, 1], [1000, 0]]);
  const small = SZ.whatIf(q, { ladder: [10, 25, 100, 500, 1000], screenSizesUsd: [10, 100, 500] });
  assert.deepStrictEqual([small.inLadder, small.belowLadder], [3, 0]);
  assert.strictEqual(SZ.whatIf(q, { ladder: [] }).ok, false);
});

test('the last scan\'s multi-size screen is read back; a scan from before it reads as none; lines label every number', () => {
  const scan = { blockNumber: 7, routesScreened: 12, routesDead: 3, indicators: { raw: { screenSizesUsd: [200, 500, 1000], bySize: [{ sizeUsd: 200, bestHere: 4, deadHere: 1 }], rescued: 2, smallOnly: 3, legQuotes: { screen: 90, after: 40 } } } };
  assert.strictEqual(SZ.fromLastScan({ indicators: { raw: { screenSizeUsd: 1000 } } }), null);
  const a = SZ.assess({ records: journal(), lastScan: scan, ladder: [200, 500, 1000], screenSizeUsd: 1000 });
  assert.strictEqual(a.lastScan.rescued, 2);
  for (const part of [a.quotes, a.fills]) for (const k of ['n', 'window', 'source', 'bound']) assert.ok(part[k] !== undefined, `${k} is stated`);
  const text = SZ.lines(a).join('\n');
  assert.match(text, /netExpected by size · n 4/); assert.match(text, /netRealized by size · n 2/);
  assert.match(text, /rescued \(dead at the largest size, alive smaller\) 2/);
  assert.doesNotMatch(text, /\bnet\b(?![A-Z])/, 'never a bare "net" (VOCABULARY.md §5)');
});
