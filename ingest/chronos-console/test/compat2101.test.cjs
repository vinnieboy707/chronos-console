// PURPOSE: Compat2101.test module or file in chronos-console.
'use strict';
// 2.15.0 upgrade from 2.10.1 (the owner's phone H8S8): what it has must keep working, and where a meaning changed it
// must fail closed or say so. Contract v2 (version 2.x), the executor keystore 2.10.1 wrote, the key agent 2.10.1 left
// running, and the owner's .env values (MIN_NET_PROFIT_USD=0.01, PROMOTE_MIN_WINS=1, GO_MIN_USD_PER_DAY=0, a size
// ladder, a screen size, an EXEC_TIP_SHARE_BPS set under its old meaning). Contract v2 trading itself is proven on the
// real v2 bytecode in test/v2engine.test.cjs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const tmpDir = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('contract v2 (version 2.x, e.g. 0x3183…5D076) is still read as v2 and gets the v2 leg format; the key agent still signs v2 execute()', () => {
  const CI = require('../lib/contractinfo.cjs'); const KA = require('../lib/keyagent.cjs');
  for (const v of ['2.0.0', '2.3.0', '2.9.1']) assert.strictEqual(CI.kindFor(v), 2, v);
  assert.strictEqual(CI.kindFor('3.1.0'), 3); assert.strictEqual(CI.kindFor('4.0.0'), 3);
  assert.ok(CI.flashKind({ kind: 2 }), 'a v2 contract borrows from every lender it is wired to');
  const { ethers } = require('ethers');
  const v2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'v2', 'ChronosFlashArbV2.json'), 'utf8'));
  const sel = new ethers.Interface(v2.abi).getFunction('execute').selector;
  assert.ok(KA.executeSelectors().has ? KA.executeSelectors().has(sel) : KA.executeSelectors().includes(sel), 'the agent signs contract v2 execute()');
});

test('the executor keystore 2.10.1 wrote (standard scrypt/AES-128-CTR JSON) opens with this version and names the same address', async () => {
  const KS = require('../lib/keystore.cjs');
  const dir = tmpDir('chronos-ks2101-'); fs.mkdirSync(path.join(dir, 'keystore'), { mode: 0o700 });
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'keystore-2101-executor.json'), KS.fileOf(dir, 'executor'));
  const want = '0xc843e4c4d7E390ddF98513059d9A74a13c1C3031'; // a throwaway key made for this test with 2.10.1's keystore.cjs
  assert.strictEqual(KS.executorAddress(dir), want);
  const w = await KS.unlockKey(dir, 'executor', 'compat-2101-throwaway-pass');
  assert.strictEqual(w.address, want);
  await assert.rejects(KS.unlockKey(dir, 'executor', 'not the passphrase'), 'a wrong passphrase still opens nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a key agent 2.10.1 left running is never signed through (the engine holds trading); unlock and lock stop it; status names it', { timeout: 30000 }, async () => {
  const KA = require('../lib/keyagent.cjs');
  const home = tmpDir('chronos-legacyhome-'); const dataDir = tmpDir('chronos-legacydata-');
  const sock = KA.legacySocks(dataDir, { home, tmp: '', prefix: '' })[0];
  assert.match(sock, /\.chronos\/agent\/a-[0-9a-f]{12}\.sock$/, '2.10.x socket place: ~/.chronos/agent/a-<12 hex>.sock');
  fs.mkdirSync(path.dirname(sock), { recursive: true, mode: 0o700 });
  // a stand-in for the 2.10.1 agent process: the same line protocol (status, stop); it would sign if asked
  const seen = [];
  const fakeLegacyAgent = net.createServer((c) => { let b = ''; c.on('data', (d) => { b += d; const i = b.indexOf('\n'); if (i < 0) return; const r = JSON.parse(b.slice(0, i)); seen.push(r.op);
    const ans = r.op === 'status' ? { address: '0xf98C000000000000000000000000000000000001', contract: '0x31837899Aa8e17a5EF802A17e86149216545D076', signed: 3, upSec: 60 } : r.op === 'stop' ? { stopped: true } : { raw: '0x' };
    c.end(JSON.stringify(ans) + '\n'); if (r.op === 'stop') setImmediate(() => fakeLegacyAgent.close()); }); });
  await new Promise((r) => fakeLegacyAgent.listen(sock, r));
  try {
    // this version's engine path: the agent is "locked" here, so nothing is signed (fail closed)
    await assert.rejects(KA.call(dataDir, { op: 'address' }, 2000), (e) => e.message === KA.LOCKED);
    await assert.rejects(new KA.AgentSigner(dataDir).getAddress(), (e) => e.message === KA.LOCKED);
    assert.ok(!seen.includes('sign') && !seen.includes('address'), 'the engine never asks the old agent for anything');
    const st = await KA.legacyStatus(dataDir, { home, tmp: '', prefix: '' });
    assert.strictEqual(st.status.address, '0xf98C000000000000000000000000000000000001');
    const stopped = await KA.retireLegacy(dataDir, { home, tmp: '', prefix: '' });
    assert.deepStrictEqual(stopped.map((x) => x.address), ['0xf98C000000000000000000000000000000000001']);
    assert.deepStrictEqual(seen, ['status', 'status', 'stop']);
    assert.strictEqual(await KA.legacyStatus(dataDir, { home, tmp: '', prefix: '' }), null, 'stopped');
  } finally { try { fakeLegacyAgent.close(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* already closed by stop */ } fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('the owner\'s .env values are kept as set: floor $0.01, one shadow win, GO at $0/day, the ladder, the screen size, the tip share', () => {
  const C = require('../lib/config.cjs'); const EP = require('../lib/execpolicy.cjs'); const T = require('../lib/thresholds.cjs');
  const dir = tmpDir('chronos-env2101-'); const f = path.join(dir, '.env');
  fs.writeFileSync(f, ['ARB_RPC_URL=https://arb.example.invalid', 'MIN_NET_PROFIT_USD=0.01', 'MAX_SLIPPAGE_BPS=50', 'GAS_CEILING_GWEI=1', 'GAS_UNITS_ASSUMED=600000', 'SCREEN_SIZE_USD=50',
    'SCAN_TOPK=8', 'OPT_REFINE_ITERS=4', 'MIN_PROFIT_CAPTURE_BPS=5000', 'SLIPPAGE_PROBE_USD=10', 'DEADLINE_SECONDS=3', 'SIZE_LADDER_USD=25,50,100,250',
    'PROMOTE_MIN_WINS=1', 'GO_MIN_USD_PER_DAY=0', 'EXEC_TIP_SHARE_BPS=5000'].join('\n') + '\n');
  const keep = {}; for (const k of Object.keys(C.REQUIRED_NUMBERS)) { keep[k] = process.env[k]; delete process.env[k]; }
  for (const k of ['SIZE_LADDER_USD', 'PROMOTE_MIN_WINS', 'GO_MIN_USD_PER_DAY', 'EXEC_TIP_SHARE_BPS']) { keep[k] = process.env[k]; delete process.env[k]; }
  try {
    const cfg = C.loadConfig(f);
    assert.strictEqual(cfg.MIN_NET_PROFIT_USD, 0.01); assert.strictEqual(cfg.SCREEN_SIZE_USD, 50); assert.deepStrictEqual(cfg.SIZE_LADDER_USD, [25, 50, 100, 250]);
    const env = C.parseEnvFile(f);
    const { policy, problems } = EP.readExecPolicy((k) => env[k]);
    assert.strictEqual(policy.PROMOTE_MIN_WINS, 1); assert.strictEqual(policy.EXEC_TIP_SHARE_BPS, 5000, 'kept as set: the owner changes it, not the upgrade');
    assert.deepStrictEqual(problems, []);
    assert.strictEqual(T.readThresholds(f).GO_MIN_USD_PER_DAY, 0, '$0/day stays 0, not "unset"');
    // where a value cannot be honoured, it falls back to the default and says so (fail closed)
    const bad = EP.readExecPolicy((k) => (k === 'EXEC_TIP_SHARE_BPS' ? '9500' : undefined));
    assert.strictEqual(bad.policy.EXEC_TIP_SHARE_BPS, 1000); assert.match(bad.problems.join(' '), /EXEC_TIP_SHARE_BPS=9500 outside 0–9000/);
  } finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } fs.rmSync(dir, { recursive: true, force: true }); }
});

test('EXEC_TIP_SHARE_BPS set under the old meaning gets one upgrade note; the new default and a fresh value get none; nothing is changed', () => {
  const U = require('../lib/upgradenotes.cjs');
  for (const v of ['5000', '8000']) {
    const n = U.notes({ env: { EXEC_TIP_SHARE_BPS: v }, from: '2.10.1' });
    assert.strictEqual(n.length, 1); assert.match(n[0], new RegExp(`EXEC_TIP_SHARE_BPS=${v} `)); assert.match(n[0], new RegExp(`up to ${Number(v) / 100}% of gross`));
    assert.match(n[0], /chronos set EXEC_TIP_SHARE_BPS 1000/); assert.ok(!n[0].includes('\n'), 'one line');
  }
  assert.strictEqual(U.notes({ env: { EXEC_TIP_SHARE_BPS: '400' }, from: '2.10.1' }).length, 1, 'any value set before 2.11.1 had the old meaning');
  assert.deepStrictEqual(U.notes({ env: { EXEC_TIP_SHARE_BPS: '5000' }, from: '2.13.0' }), [], 'set under the new meaning');
  assert.deepStrictEqual(U.notes({ env: { EXEC_TIP_SHARE_BPS: '5000' }, from: '2.11.1' }), []);
  assert.deepStrictEqual(U.notes({ env: {}, from: '2.10.1' }), [], 'unset: the new default applies');
  assert.deepStrictEqual(U.notes({ env: { EXEC_TIP_SHARE_BPS: '' }, from: '2.10.1' }), []);
  // the version before is unknown (an install not run by go.sh): a value above 20% of gross is taken as old-style
  assert.strictEqual(U.notes({ env: { EXEC_TIP_SHARE_BPS: '5000' } }).length, 1);
  assert.deepStrictEqual(U.notes({ env: { EXEC_TIP_SHARE_BPS: '1500' } }), []);
  assert.strictEqual(U.OLD_MEANING_BEFORE, '2.11.1');
});

test('install.sh prints the upgrade notes after every install, and go.sh tells it the version it upgrades from', () => {
  const inst = fs.readFileSync(path.join(__dirname, '..', 'install.sh'), 'utf8'); const go = fs.readFileSync(path.join(__dirname, '..', 'go.sh'), 'utf8');
  assert.match(inst, /\nnode bin\/chronos\.cjs upgrade-notes \|\| true\n/);
  assert.match(go, /CHRONOS_FROM_VERSION="\$CUR" sh install\.sh/);
  const { spawnSync } = require('child_process');
  const dir = tmpDir('chronos-notes-'); fs.writeFileSync(path.join(dir, '.env'), 'EXEC_TIP_SHARE_BPS=8000\n');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'chronos.cjs'), 'upgrade-notes'], { encoding: 'utf8', cwd: dir, env: { ...process.env, CHRONOS_FROM_VERSION: '2.10.1', ENV_FILE: path.join(dir, '.env') } });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim().split('\n').length, 1, r.stdout); assert.match(r.stdout, /^note: EXEC_TIP_SHARE_BPS=8000 .*up to 80% of gross/);
});

test('chronos executor unlock and lock stop a 2.10.1 agent first (it held the key in memory), then go on as before', { timeout: 30000 }, async () => {
  const KA = require('../lib/keyagent.cjs'); const KS = require('../lib/keystore.cjs'); const X = require('../tui/executorkey.cjs');
  const home = tmpDir('chronos-legacyhome2-'); const dataDir = tmpDir('chronos-legacydata2-');
  fs.mkdirSync(path.join(dataDir, 'keystore'), { mode: 0o700 });
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'keystore-2101-executor.json'), KS.fileOf(dataDir, 'executor'));
  const was = process.env.HOME; process.env.HOME = home; // os.homedir(): where 2.10.x put ~/.chronos/agent
  const servers = [];
  const serveLegacy = async () => {
    const sock = KA.legacySocks(dataDir)[0]; fs.mkdirSync(path.dirname(sock), { recursive: true, mode: 0o700 });
    const ops = [];
    const fakeLegacyAgent2 = net.createServer((c) => { let b = ''; c.on('data', (d) => { b += d; const i = b.indexOf('\n'); if (i < 0) return; const r = JSON.parse(b.slice(0, i)); ops.push(r.op);
      c.end(JSON.stringify(r.op === 'status' ? { address: '0xf98C000000000000000000000000000000000001', contract: '0x31837899Aa8e17a5EF802A17e86149216545D076', signed: 0, upSec: 5 } : { stopped: true }) + '\n');
      if (r.op === 'stop') setImmediate(() => fakeLegacyAgent2.close()); }); });
    await new Promise((r) => fakeLegacyAgent2.listen(sock, r)); servers.push(fakeLegacyAgent2);
    return { ops, srv: fakeLegacyAgent2 };
  };
  try {
    let a = await serveLegacy(); const lines = []; let started = 0;
    const code = await X.run({ sub: 'unlock', dataDir, log: (s) => lines.push(s), get: (k) => (k === 'CHRONOS_FLASH_ARB_ADDRESS' ? '0x31837899Aa8e17a5EF802A17e86149216545D076' : undefined), pass: 'p', start: async () => { started++; return { ok: true, address: '0xc843e4c4d7E390ddF98513059d9A74a13c1C3031' }; } });
    assert.strictEqual(code, 0); assert.strictEqual(started, 1, 'this version\'s agent is started');
    assert.ok(a.ops.includes('stop'), 'the 2.10.1 agent was told to stop'); assert.ok(lines.some((l) => /Stopped the key agent 2\.10\.x/.test(l)), lines.join('\n'));
    a = await serveLegacy(); const l2 = [];
    assert.strictEqual(await X.run({ sub: 'lock', dataDir, log: (s) => l2.push(s), get: () => undefined }), 0);
    assert.ok(a.ops.includes('stop'), 'lock stops it too'); assert.ok(l2.some((l) => /Stopped the key agent 2\.10\.x/.test(l)));
  } finally { for (const x of servers) { try { x.close(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* stopped already */ } } if (was === undefined) delete process.env.HOME; else process.env.HOME = was; fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('an old agent that does not confirm its stop is not reported as stopped', { timeout: 30000 }, async () => {
  const KA = require('../lib/keyagent.cjs');
  const home = tmpDir('chronos-legacyhome3-'); const dataDir = tmpDir('chronos-legacydata3-');
  const sock = KA.legacySocks(dataDir, { home, tmp: '', prefix: '' })[0]; fs.mkdirSync(path.dirname(sock), { recursive: true, mode: 0o700 });
  const fakeStubbornAgent = net.createServer((c) => { let b = ''; c.on('data', (d) => { b += d; const i = b.indexOf('\n'); if (i < 0) return; const r = JSON.parse(b.slice(0, i));
    c.end(JSON.stringify(r.op === 'status' ? { address: '0xf98C000000000000000000000000000000000001' } : { error: 'busy' }) + '\n'); }); });
  await new Promise((r) => fakeStubbornAgent.listen(sock, r));
  try {
    assert.deepStrictEqual(await KA.retireLegacy(dataDir, { home, tmp: '', prefix: '' }), []);
    assert.ok(await KA.legacyStatus(dataDir, { home, tmp: '', prefix: '' }), 'still running, and status still says so');
  } finally { fakeStubbornAgent.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(dataDir, { recursive: true, force: true }); }
});
