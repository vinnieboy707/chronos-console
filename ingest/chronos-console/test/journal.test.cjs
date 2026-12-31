// PURPOSE: Journal.test module or file in chronos-console.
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

test('importExecutions reads executions.jsonl in full: every field kept, every row kept, duplicate tx hashes not merged', () => {
  const dir = fresh();
  const rows = [
    { txHash: '0x' + '1'.repeat(64), at: '2026-09-01T10:00:00.000Z', route: '["0x' + 'a'.repeat(40) + '"]', expectedNetUsd: 0.42, tipGwei: '0.01', gasLimit: '180000', block: 400000001 },
    { txHash: '0x' + '1'.repeat(64), at: '2026-09-01T10:05:00.000Z', route: '["0x' + 'a'.repeat(40) + '"]', expectedNetUsd: 0.43, tipGwei: '0.02', gasLimit: '180000', block: 400000002 },
    { txHash: '0x' + '2'.repeat(64), at: '2026-10-15T03:00:00.000Z', route: '["0x' + 'b'.repeat(40) + '","0x' + 'c'.repeat(40) + '"]', expectedNetUsd: 1.5, tipGwei: '0.03', gasLimit: '220000', block: 450000000, extraField: { nested: [1, 2, 3] } },
    { txHash: '0x' + '3'.repeat(64), at: '2026-11-20T08:30:00.000Z', route: 'daemon-v → d', expectedNetUsd: -0.1, note: 'old shape with fewer fields', block: 500000000 },
  ];
  const file = path.join(dir, 'executions.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n\n');
  J.append(dir, { kind: 'scan', block: 1, ms: 2 });
  const r = J.importExecutions(dir, file);
  assert.equal(r.rows, 4);
  assert.equal(r.imported, 4);
  assert.equal(r.before, 1);
  assert.equal(r.after, 5);
  assert.equal(r.dropped, 0);
  assert.equal(r.merged, 0);
  assert.deepEqual(r.fields.slice().sort(), ['at', 'block', 'expectedNetUsd', 'extraField', 'gasLimit', 'note', 'route', 'tipGwei', 'txHash'].sort());
  const { records } = J.read(dir);
  const imported = records.slice(1);
  assert.equal(imported.length, 4);
  assert.deepEqual(imported.map((x) => x.imported.line), [1, 2, 3, 4]);
  for (let i = 0; i < rows.length; i++) {
    assert.deepEqual(imported[i].imported.fields, rows[i], 'every original field is kept verbatim');
    assert.equal(imported[i].kind, 'trade');
    assert.equal(imported[i].phase, 'sent');
    assert.equal(imported[i].txHash, rows[i].txHash);
    assert.equal(imported[i].at, rows[i].at);
    assert.equal(imported[i].expectedUsd, rows[i].expectedNetUsd);
    assert.equal(imported[i].block, rows[i].block);
  }
  assert.equal(J.verify(dir).ok, true);
  const s = J.summary(dir);
  assert.equal(s.trades, 4, 'duplicate tx hashes stay as separate rows, none merged');
  assert.equal(s.settled, 0);
  assert.equal(s.byDay['2026-09-01'].trades, 2);
  assert.equal(s.byDay['2026-10-15'].trades, 1);
  assert.equal(s.byDay['2026-11-20'].trades, 1);
  const before = fs.readFileSync(J.file(dir), 'utf8');
  assert.throws(() => J.importExecutions(dir, file), /already imported/);
  assert.equal(fs.readFileSync(J.file(dir), 'utf8'), before, 'a second import writes nothing');
});

test('chronos journal lists the imported old trades in its summary and tail', () => {
  const dir = fresh();
  const rows = [
    { txHash: '0x' + '4'.repeat(64), at: '2026-07-04T12:00:00.000Z', route: 'uniswap_v3 → sushi_v3', expectedNetUsd: 0.77, tipGwei: '0.01', gasLimit: '180000', block: 390000001 },
    { txHash: '0x' + '5'.repeat(64), at: '2026-08-19T09:30:00.000Z', route: 'pancake_v3 → uniswap_v3', expectedNetUsd: 0.31, tipGwei: '0.02', gasLimit: '190000', block: 410000002 },
  ];
  const file = path.join(dir, 'executions.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const out = [];
  const orig = console.log;
  console.log = (...a) => out.push(a.join(' '));
  let code;
  try { code = J.cli(dir, ['import', file]); } finally { console.log = orig; }
  assert.equal(code, 0);
  assert.match(out.join('\n'), /rows read 2 · imported 2 · dropped 0 · merged 0/);
  assert.match(out.join('\n'), /journal records 0 → 2/);
  assert.match(out.join('\n'), /chain intact over 2 records/);

  const summaryOut = [];
  console.log = (...a) => summaryOut.push(a.join(' '));
  try { code = J.cli(dir, []); } finally { console.log = orig; }
  const summaryText = summaryOut.join('\n');
  assert.equal(code, 0);
  assert.match(summaryText, /trades 2 sent, 0 settled/);
  assert.match(summaryText, /expected \$1\.08/);
  assert.match(summaryText, /window 2026-07-04T12:00:00\.000Z → 2026-08-19T09:30:00\.000Z/);
  assert.match(summaryText, /uniswap_v3 → sushi_v3/);

  const tailOut = [];
  console.log = (...a) => tailOut.push(a.join(' '));
  try { code = J.cli(dir, ['tail', '10']); } finally { console.log = orig; }
  const tailText = tailOut.join('\n');
  assert.equal(code, 0);
  assert.match(tailText, /2026-07-04T12:00:00\.000Z\s+trade\s+sent/);
  assert.match(tailText, /2026-08-19T09:30:00\.000Z\s+trade\s+sent/);
});

test('journal import fails loudly and writes nothing on a missing file, a bad line, a key or URL, or an empty file', () => {
  const dir = fresh();
  assert.throws(() => J.importExecutions(dir, path.join(dir, 'executions.jsonl')), /file not found/);
  assert.equal(fs.existsSync(J.file(dir)), false, 'no journal is created by a failed import');

  const bad = path.join(dir, 'bad.jsonl');
  fs.writeFileSync(bad, JSON.stringify({ txHash: '0x' + '6'.repeat(64), at: '2026-07-04T12:00:00.000Z' }) + '\n{not json\n');
  assert.throws(() => J.importExecutions(dir, bad), /line 2 is not valid JSON/);
  assert.equal(J.read(dir).records.length, 0, 'no partial import on a bad line');

  const secret = path.join(dir, 'secret.jsonl');
  fs.writeFileSync(secret, JSON.stringify({ txHash: '0x' + '7'.repeat(64), at: '2026-07-04T12:00:00.000Z', route: 'https://rpc.example/v2/SECRET' }) + '\n');
  assert.throws(() => J.importExecutions(dir, secret), /looks like a key or URL/);
  assert.equal(J.read(dir).records.length, 0, 'no row with a URL or key is written');

  const empty = path.join(dir, 'empty.jsonl');
  fs.writeFileSync(empty, '\n');
  assert.throws(() => J.importExecutions(dir, empty), /has no executions rows/);

  const out = [];
  const orig = console.log;
  console.log = (...a) => out.push(a.join(' '));
  let code;
  try { code = J.cli(dir, ['import']); } finally { console.log = orig; }
  assert.equal(code, 1);
  assert.match(out.join('\n'), /file not found/);
});

test('chronos journal import and chronos journal exit 0 and list the old trades through the CLI', () => {
  const { spawnSync } = require('child_process');
  const dir = fresh();
  const rows = [
    { txHash: '0x' + '8'.repeat(64), at: '2026-05-11T06:00:00.000Z', route: 'uniswap_v3 → sushi_v3', expectedNetUsd: 0.55, tipGwei: '0.01', gasLimit: '180000', block: 380000001 },
    { txHash: '0x' + '9'.repeat(64), at: '2026-06-22T14:15:00.000Z', route: 'pancake_v3 → uniswap_v3', expectedNetUsd: 0.25, tipGwei: '0.02', gasLimit: '190000', block: 385000002 },
  ];
  const file = path.join(dir, 'executions.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const env = { ...process.env, CHRONOS_DATA_DIR: dir };
  const bin = path.join(__dirname, '..', 'bin', 'chronos.cjs');
  const imp = spawnSync(process.execPath, [bin, 'journal', 'import', file], { env, encoding: 'utf8' });
  assert.equal(imp.status, 0, imp.stdout + imp.stderr);
  assert.match(imp.stdout, /rows read 2 · imported 2 · dropped 0 · merged 0/);
  assert.match(imp.stdout, /journal records 0 → 2/);
  const sum = spawnSync(process.execPath, [bin, 'journal'], { env, encoding: 'utf8' });
  assert.equal(sum.status, 0, sum.stdout + sum.stderr);
  assert.match(sum.stdout, /trades 2 sent, 0 settled/);
  assert.match(sum.stdout, /window 2026-05-11T06:00:00\.000Z → 2026-06-22T14:15:00\.000Z/);
  const tail = spawnSync(process.execPath, [bin, 'journal', 'tail', '10'], { env, encoding: 'utf8' });
  assert.equal(tail.status, 0, tail.stdout + tail.stderr);
  assert.match(tail.stdout, /2026-05-11T06:00:00\.000Z\s+trade\s+sent/);
  assert.match(tail.stdout, /2026-06-22T14:15:00\.000Z\s+trade\s+sent/);
  // a missing executions.jsonl is a loud exit 1, not a quiet pass
  const emptyDir = fresh();
  const miss = spawnSync(process.execPath, [bin, 'journal', 'import'], { env: { ...process.env, CHRONOS_DATA_DIR: emptyDir }, encoding: 'utf8' });
  assert.equal(miss.status, 1, miss.stdout + miss.stderr);
  assert.match(miss.stdout, /file not found/);
});
