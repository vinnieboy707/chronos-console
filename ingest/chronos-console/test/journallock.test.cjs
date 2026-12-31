// PURPOSE: Journallock.test module or file in chronos-console.
'use strict';
// Two writers at once: the daemon's trade writer (lib/executor.cjs -> recordTrade) and a one-off scan writer
// (scan.cjs -> recordScan + recordQuotes) write to the same receipts journal at the same time. Both run in their own
// Node process and start on a shared barrier. Every row must land, numbered once, with the hash chain intact.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const JOURNAL_LIB = path.join(ROOT, 'lib', 'journal.cjs');
const J = require(JOURNAL_LIB);

const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-journallock-'));

// Each child preloads the real journal module, writes a ready file, waits for the go file, then writes its rows.
// daemon: one sent + one settled trade per i (2 rows). scan: one scan + two quotes per i (3 rows).
const WRITER = `'use strict';
const fs = require('fs');
const path = require('path');
const J = require(process.env.CHRONOS_JOURNAL_LIB);
const dir = process.env.CHRONOS_JOURNAL_DIR;
const role = process.env.CHRONOS_JOURNAL_ROLE;
const n = Number(process.env.CHRONOS_JOURNAL_N);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
fs.writeFileSync(path.join(dir, role + '.ready'), 'ready');
while (!fs.existsSync(path.join(dir, 'go'))) sleep(1);
if (role === 'daemon') {
  for (let i = 0; i < n; i++) {
    const h = '0x' + (i + 1).toString(16).padStart(64, '0');
    J.recordTrade.sent(dir, { venue: 'uniswap_v3 → sushi_v3', sizeUsd: 100 + i, expectedUsd: 0.5, txHash: h, block: 1000 + i, note: 'daemon sent ' + i });
    J.recordTrade.settled(dir, { venue: 'uniswap_v3 → sushi_v3', sizeUsd: 100 + i, expectedUsd: 0.5, realizedUsd: 0.4, gasUsd: 0.01, status: 'success', txHash: h, block: 1000 + i, note: 'daemon settled ' + i });
  }
} else {
  for (let i = 0; i < n; i++) {
    J.recordScan(dir, { block: 2000 + i, ms: 10 + i, routes: 5, quoted: 2, approved: 0, rpcQuotes: 7, status: 'SCANNED' });
    J.recordQuotes(dir, 2000 + i, [
      { buyOn: 'scan-a', sellOn: 'scan-b', borrowSymbol: 'USDC', otherSymbol: 'WETH', amountUsd: 50 + i, netUsd: -0.2, approved: false, reasons: ['net below floor'] },
      { buyOn: 'scan-a', sellOn: 'scan-b', borrowSymbol: 'USDC', otherSymbol: 'WETH', amountUsd: 60 + i, netUsd: -0.1, approved: false, reasons: ['net below floor'] },
    ]);
  }
}
`;

function startWriter(dir, role, n) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', WRITER], {
      cwd: ROOT,
      env: { ...process.env, CHRONOS_JOURNAL_LIB: JOURNAL_LIB, CHRONOS_JOURNAL_DIR: dir, CHRONOS_JOURNAL_ROLE: role, CHRONOS_JOURNAL_N: String(n) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code, signal) => resolve({ role, code, signal, out, err }));
  });
}

const waitFor = async (dir, files, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (files.every((f) => fs.existsSync(path.join(dir, f)))) return true;
    await new Promise((r) => setTimeout(r, 5));
  }
  return false;
};

test('two writers at once (daemon trade writer + one-off scan writer): no row lost, no duplicate sequence, chain intact', async () => {
  const N = 200;
  const dir = fresh();
  const daemon = startWriter(dir, 'daemon', N);
  const scan = startWriter(dir, 'scan', N);
  assert.equal(await waitFor(dir, ['daemon.ready', 'scan.ready'], 10000), true, 'both writers started');
  fs.writeFileSync(path.join(dir, 'go'), 'go'); // start both at the same moment
  const [d, s] = await Promise.all([daemon, scan]);
  for (const r of [d, s]) {
    assert.equal(r.code, 0, `${r.role} writer exited ${r.code} ${r.signal || ''}: ${r.err.slice(0, 400)}`);
  }

  const text = fs.readFileSync(J.file(dir), 'utf8');
  const lines = text.trim().split('\n');
  const expectedRows = N * 2 + N * 3;
  assert.equal(lines.length, expectedRows, `every row must land: expected ${expectedRows}, found ${lines.length}`);
  const records = lines.map((l, i) => { try { return JSON.parse(l); } catch (e) { assert.fail(`line ${i + 1} is not JSON: ${e.message}`); } });

  const v = J.verify(dir);
  assert.equal(v.ok, true, `hash chain broken: ${v.reason} at seq ${v.brokenAt}`);
  assert.equal(v.records, expectedRows);
  assert.equal(v.corrupt, 0);
  const seqs = records.map((r) => r.seq);
  assert.deepEqual(seqs, Array.from({ length: expectedRows }, (_, i) => i + 1), 'sequence numbers 1..N each exactly once');

  // every daemon trade pair and every scan row is present, counted per role
  const daemonRows = records.filter((r) => typeof r.note === 'string' && r.note.startsWith('daemon '));
  const scanRows = records.filter((r) => r.kind === 'scan');
  const quoteRows = records.filter((r) => r.kind === 'quote');
  assert.equal(daemonRows.length, N * 2, 'all daemon trade rows present');
  assert.equal(scanRows.length, N, 'all scan rows present');
  assert.equal(quoteRows.length, N * 2, 'all quote rows present');
  for (let i = 0; i < N; i++) {
    const h = '0x' + (i + 1).toString(16).padStart(64, '0');
    assert.equal(records.filter((r) => r.txHash === h).length, 2, `daemon trade ${i} has both sent and settled rows`);
    assert.equal(records.filter((r) => r.kind === 'scan' && r.block === 2000 + i && r.ms === 10 + i).length, 1, `scan row ${i} present`);
    assert.equal(records.filter((r) => r.kind === 'quote' && r.block === 2000 + i).length, 2, `quote rows ${i} present`);
  }
  const sum = J.summary(dir);
  assert.equal(sum.scans, N);
  assert.equal(sum.quotes, N * 2);
  assert.equal(sum.trades, N);
  assert.equal(sum.settled, N);
});

test('a stale journal lock is removed with a loud line and the write proceeds', () => {
  const dir = fresh();
  const lf = J.lockFile(dir);
  fs.mkdirSync(dir, { recursive: true });
  const old = new Date(Date.now() - 120000);
  fs.writeFileSync(lf, JSON.stringify({ token: 'old', pid: 999999, at: old.getTime() }), { mode: 0o600 });
  fs.utimesSync(lf, old, old);
  const errs = [];
  const orig = console.error;
  console.error = (...a) => errs.push(a.join(' '));
  let rec;
  try { rec = J.append(dir, { kind: 'scan', block: 1, ms: 1 }, { staleMs: 1000, waitMs: 1000 }); }
  finally { console.error = orig; }
  assert.equal(rec.seq, 1);
  assert.equal(fs.existsSync(lf), false, 'the lock is released after the write');
  assert.ok(errs.some((x) => /removed stale lock/.test(x) && /999999/.test(x)), 'stale lock removal is loud and names the old pid');
  assert.equal(J.verify(dir).ok, true);
});

test('a fresh lock that cannot be taken is a loud error and writes no row', () => {
  const dir = fresh();
  fs.mkdirSync(dir, { recursive: true });
  J.append(dir, { kind: 'scan', block: 5, ms: 5 });
  const lf = J.lockFile(dir);
  fs.writeFileSync(lf, JSON.stringify({ token: 'other', pid: 424242, at: Date.now() }), { mode: 0o600 });
  const before = fs.readFileSync(J.file(dir), 'utf8');
  let err;
  try { J.append(dir, { kind: 'scan', block: 6, ms: 6 }, { staleMs: 60000, waitMs: 60 }); }
  catch (e) { err = e; }
  assert.ok(err, 'append must throw when the lock cannot be taken');
  assert.match(err.message, /lock busy/);
  assert.match(err.message, /pid 424242/);
  assert.match(err.message, /no row was written/);
  assert.equal(fs.readFileSync(J.file(dir), 'utf8'), before, 'journal unchanged');
  assert.equal(fs.existsSync(lf), true, 'the other writer lock stays in place');
  assert.equal(J.verify(dir).ok, true);
});

test('a writer waits for a brief lock and then writes under it', () => {
  const dir = fresh();
  const lf = J.lockFile(dir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lf, JSON.stringify({ token: 'brief', pid: process.pid, at: Date.now() }), { mode: 0o600 });
  // a separate process holds the lock for 80 ms; the writer in this process must wait, then write
  const holder = spawn(process.execPath, ['-e', `const fs=require('fs');setTimeout(()=>{try{fs.unlinkSync(process.env.LF)}catch(e){void e}},80);setTimeout(()=>{},400);`], { env: { ...process.env, LF: lf }, stdio: 'ignore' });
  let rec;
  try { rec = J.append(dir, { kind: 'scan', block: 9, ms: 9 }, { staleMs: 60000, waitMs: 1000 }); }
  finally { holder.kill(); }
  assert.equal(rec.seq, 1);
  assert.equal(fs.existsSync(lf), false);
  assert.equal(J.verify(dir).ok, true);
});
