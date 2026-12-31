// PURPOSE: Highrisk3.test module or file in chronos-console.
'use strict';
// The untested program, group "acts or refuses", third slice: the names that can move money or a key. Each test
// drives the refusal, because the refusal is the part that stops a send: a wrong passphrase, a holding that no second
// source confirms, a report with no URL or a short key, an archive that is not one, a service manager that is absent.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const KS = require('../lib/keystore.cjs');
const PO = require('../lib/payout.cjs');
const HR = require('../lib/handoffreport.cjs');
const DV = require('../lib/device.cjs');
const SV = require('../lib/service.cjs');
const EX = require('../lib/executor.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hr3-'));
const PK = '0x' + '42'.repeat(32); const ADDR = new ethers.Wallet(PK).address;
const PASS = 'executor horse battery staple';
const fastN = 1 << 10; // cheap scrypt, tests only
const enc = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const node = (amount) => ({ send: async () => '0x10', getBalance: async () => 0n, call: async () => enc(amount) });

test('keystore: a wrong passphrase opens nothing, and a missing keystore file is refused by name', async () => {
  const dir = tmp();
  await KS.saveKey(dir, 'executor', PK, PASS, { scryptN: fastN });
  assert.strictEqual(KS.executorAddress(dir), ADDR);
  await assert.rejects(KS.unlockKey(dir, 'executor', 'not the passphrase'), /invalid password|Incorrect password|could not decrypt|bad decrypt/i);
  const w = await KS.unlockKey(dir, 'executor', PASS);
  assert.strictEqual(w.address, ADDR, 'the right passphrase opens the key it was saved with');
  await assert.rejects(KS.unlockKey(tmp(), 'executor', PASS), /ENOENT|no such file/i, 'no keystore means no key');
});

test('executor: a trade it never sent is not settled, and the daily counters start clean', () => {
  const dir = tmp();
  const ex = new EX.Executor({ provider: null, signer: null, contract: '0x' + 'c0'.repeat(20), policy: {}, cfg: {}, dataDir: dir });
  assert.strictEqual(ex.settle('0x' + '1'.repeat(64), { status: 'success', gasUsd: 1 }), false, 'an unknown hash is not this executor\'s');
  assert.ok(Array.isArray(ex.stats.pending));
  assert.strictEqual(ex.stats.sent, 0); assert.strictEqual(ex.stats.gasUsd, 0);
});

test('payout: holdings are only kept where a second source agrees, and no second source stops the payout', async () => {
  const contract = '0x' + 'a'.repeat(40);
  const token = { symbol: 'USDC', address: '0x' + '1'.repeat(40), decimals: 6 };
  const agree = await PO.verifiedHoldings({ provider: node(1000000n), secondary: node(1000000n), contract, tokens: [token] });
  assert.strictEqual(agree.rows.length, 1); assert.strictEqual(agree.rows[0].verified, true); assert.strictEqual(agree.rows[0].amount, 1000000n);
  assert.strictEqual(agree.source, 'second node, same block');
  const differ = await PO.verifiedHoldings({ provider: node(1000000n), secondary: node(999999n), contract, tokens: [token] });
  assert.strictEqual(differ.rows[0].verified, false, 'two sources that disagree confirm nothing');
  await assert.rejects(PO.verifiedHoldings({ provider: node(1n), contract, tokens: [token] }), /no second source to confirm balances/, 'one source is not a confirmation: the payout stops here');
});

test('handoffreport: no URL, a short key or a refused POST never reports success', async () => {
  const calls = [];
  const fetchImpl = async (u, o) => { calls.push({ u, o }); return { ok: true, status: 201, text: async () => '' }; };
  await assert.rejects(HR.postReport({ url: '', key: 'k'.repeat(40), row: { day: '2026-12-12' }, fetchImpl }), /SUPABASE_URL is missing/);
  await assert.rejects(HR.postReport({ url: 'https://abc.supabase.co', key: 'short', row: {}, fetchImpl }), /SUPABASE_SERVICE_KEY is missing/);
  assert.strictEqual(calls.length, 0, 'nothing is sent when the report itself is wrong');
  await HR.postReport({ url: 'https://abc.supabase.co', key: 'k'.repeat(40), row: { day: '2026-12-12' }, fetchImpl });
  assert.strictEqual(calls.length, 1, 'a good report is sent exactly once'); assert.match(calls[0].u, /\/rest\/v1\/reports$/);
  assert.strictEqual(calls[0].o.method, 'POST');
  assert.ok(String(calls[0].o.body).includes('2026-12-12'), 'the row is the body');
  const bad = async () => ({ ok: false, status: 500, text: async () => 'no' });
  await assert.rejects(HR.postReport({ url: 'https://abc.supabase.co', key: 'k'.repeat(40), row: {}, fetchImpl: bad }), /500|report/i, 'a refused POST is an error, not a quiet success');
});

test('device: publishing a file that is not a release archive stops before anything is sent', async () => {
  const dir = tmp(); const f = path.join(dir, 'not-an-archive.tgz');
  fs.writeFileSync(f, 'this is not a tar\n');
  await assert.rejects(DV.publish(f), /release archive unreadable|cannot open|ENOENT/i);
});

test('device: enrolling with the release service unreachable is an error, never a silent device', async () => {
  await assert.rejects(DV.enroll('box.example'), /./);
});

test('service: without PM2 every control is refused by name, and status says so instead of guessing', async (t) => {
  // "without PM2" is made true here rather than assumed: a machine that has pm2 on PATH (a dev box, the Oracle CI runner)
  // used to fail this test. Only node's own folder stays on PATH, so pm2 cannot be found whatever is installed.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'no-pm2-'));
  const saved = process.env.PATH; process.env.PATH = empty; t.after(() => { process.env.PATH = saved; fs.rmSync(empty, { recursive: true, force: true }); });
  assert.throws(() => SV.control('start'), /PM2 not found/, 'no package manager means nothing is started');
  const st = await SV.statusAsync();
  assert.strictEqual(st.pm2, false); assert.strictEqual(st.installed, false); assert.strictEqual(st.status, null);
  assert.strictEqual(SV.restartIfRunning(), false, 'nothing running means nothing to restart');
  assert.strictEqual(SV.restartSoon(), 'no pm2');
});
