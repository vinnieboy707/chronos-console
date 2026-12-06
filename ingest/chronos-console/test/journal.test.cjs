'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const J = require('../lib/journal.cjs');

const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-journal-'));

test('append writes one line per record and numbers them from one', () => {
  const dir = fresh();
  const a = J.append(dir, { kind: 'scan', block: 100, ms: 1200, routes: 40, approved: 1, rpcQuotes: 88 });
  const b = J.append(dir, { kind: 'quote', venue: 'a → b', symbol: 'USDC→WETH', sizeUsd: 5000, expectedUsd: 2.4, status: 'approved' });
  assert.equal(a.seq, 1);
  assert.equal(b.seq, 2);
  assert.equal(a.prev, null);
  assert.equal(b.prev, a.hash);
  assert.equal(fs.readFileSync(J.file(dir), 'utf8').trim().split('\n').length, 2);
});

test('an unknown kind is refused instead of logged', () => {
  const dir = fresh();
  assert.throws(() => J.append(dir, { kind: 'profit' }), /unknown kind/);
});

test('the chain verifies until a line is edited, then names the sequence', () => {
  const dir = fresh();
  for (let i = 0; i < 5; i++) J.append(dir, { kind: 'scan', block: 100 + i, ms: 900 });
  assert.equal(J.verify(dir).ok, true);

  const file = J.file(dir);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const third = JSON.parse(lines[2]);
  third.ms = 1; // the edit an accountant would make
  lines[2] = JSON.stringify(third);
  fs.writeFileSync(file, lines.join('\n') + '\n');

  const v = J.verify(dir);
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, 3);
  assert.match(v.reason, /altered/);
});

test('a deleted line is caught by the sequence, not by hope', () => {
  const dir = fresh();
  for (let i = 0; i < 4; i++) J.append(dir, { kind: 'scan', block: i, ms: 10 });
  const file = J.file(dir);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  fs.writeFileSync(file, [lines[0], lines[2], lines[3]].join('\n') + '\n');
  const v = J.verify(dir);
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, 3);
  assert.match(v.reason, /sequence/);
});

test('summary counts scans, quotes and trades, and nets gas off realized', () => {
  const dir = fresh();
  J.recordScan(dir, { block: 500, ms: 2100, routes: 40, quoted: 12, approved: 1, rpcQuotes: 88, status: 'ok' });
  J.recordQuotes(dir, 500, [
    { buyOn: 'uniswap-v3', sellOn: 'sushi', borrowSymbol: 'USDC', otherSymbol: 'WETH', amountUsd: 4000, netUsd: 3.1, approved: true },
    { buyOn: 'camelot', sellOn: 'ramses', borrowSymbol: 'USDC', otherSymbol: 'WETH', amountUsd: 9000, netUsd: -1.2, approved: false, reasons: ['net below floor'] },
  ]);
  J.recordTrade.sent(dir, { venue: 'uniswap-v3 → sushi', sizeUsd: 4000, expectedUsd: 3.1, txHash: '0x' + 'a'.repeat(64), block: 500 });
  J.recordTrade.settled(dir, { venue: 'uniswap-v3 → sushi', sizeUsd: 4000, expectedUsd: 3.1, realizedUsd: 2.8, gasUsd: 0.21, status: 'success', txHash: '0x' + 'a'.repeat(64), block: 501 });
  J.recordTrade.settled(dir, { venue: 'camelot → ramses', sizeUsd: 900, expectedUsd: 0.4, realizedUsd: 0, gasUsd: 0.18, status: 'reverted', txHash: '0x' + 'b'.repeat(64), block: 502 });

  const s = J.summary(dir);
  assert.equal(s.scans, 1);
  assert.equal(s.quotes, 2);
  assert.equal(s.approved, 1);
  assert.equal(s.trades, 1);
  assert.equal(s.settled, 2);
  assert.equal(s.wins, 1);
  assert.equal(s.losses, 1);
  assert.equal(s.realizedUsd, 2.8);
  assert.equal(s.gasUsd, 0.39);
  assert.equal(s.netUsd, 2.41);
  assert.equal(J.verify(dir).ok, true);
});

test('a trade settled twice for one hash counts once', () => {
  const dir = fresh();
  const hash = '0x' + 'c'.repeat(64);
  J.recordTrade.sent(dir, { venue: 'v', sizeUsd: 100, expectedUsd: 1, txHash: hash, block: 1 });
  J.recordTrade.settled(dir, { venue: 'v', sizeUsd: 100, realizedUsd: 1, gasUsd: 0.1, status: 'success', txHash: hash });
  J.recordTrade.settled(dir, { venue: 'v', sizeUsd: 100, realizedUsd: 1, gasUsd: 0.1, status: 'success', txHash: hash });
  const s = J.summary(dir);
  assert.equal(s.settled, 1);
  assert.equal(s.realizedUsd, 1);
});

test('notes are redacted before they are stored, and a bad tx hash is dropped', () => {
  const dir = fresh();
  const longHex = '0x' + 'd'.repeat(64);
  const r = J.append(dir, { kind: 'trade', phase: 'sent', venue: 'v', txHash: 'not-a-hash', note: 'failed with re_live_secretvalue123 and key ' + longHex + ' at https://rpc.example/v2/SECRET' });
  assert.equal(r.txHash, null);
  assert.ok(!JSON.stringify(r).includes('re_live_secretvalue123'), 'a provider key reached the journal');
  assert.ok(!JSON.stringify(r).includes('d'.repeat(64)), 'a 64-hex secret reached the journal');
  assert.ok(!JSON.stringify(r).includes('SECRET'), 'an RPC URL reached the journal');
});

test('quotes are capped so one scan cannot write an unbounded file', () => {
  const dir = fresh();
  const many = Array.from({ length: 12 }, (_, i) => ({ buyOn: 'a', sellOn: 'b', borrowSymbol: 'X', otherSymbol: 'Y', amountUsd: 100 + i, netUsd: i, approved: i % 2 === 0 }));
  const written = J.recordQuotes(dir, 7, many, 5);
  assert.equal(written, 5);
  assert.equal(J.read(dir).records.length, 5);
});

test('an empty journal verifies and reports zero rather than throwing', () => {
  const dir = fresh();
  assert.deepEqual(J.verify(dir).ok, true);
  const s = J.summary(dir);
  assert.equal(s.records, 0);
  assert.equal(s.netUsd, 0);
});
