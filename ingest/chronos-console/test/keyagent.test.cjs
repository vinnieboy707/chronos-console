'use strict';
// Your executor key on this phone (2.9.11): the encrypted keystore, the key agent (a real detached process started
// exactly as `chronos executor unlock` starts it, passphrase over a pipe), its signing policy, and the live executor
// signing through it. The chain here is a local one set to Arbitrum One's chain id with your contract on it
// (fakeChain); its real counterpart is the real agent on your phone against your real contract on Arbitrum One
// (chronos verify-real → executor-agent: unlocked, operator, gas, and the agent refusing non-trades).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ganache = require('ganache');
const { ethers } = require('ethers');
const KS = require('../lib/keystore.cjs');
const KA = require('../lib/keyagent.cjs');
const SH = require('../lib/shadow.cjs');
const { Executor } = require('../lib/executor.cjs');
const { readExecPolicy } = require('../lib/execpolicy.cjs');
const EK = require('../tui/executorkey.cjs');

// HOME is a temp folder for this whole file: the key agent's socket folder (~/.chronos/agent) is made there, never in
// your real ~/.chronos. Moved-aside files go to a temp quarantine, not the workspace's.
const freshHome = () => { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-home-')); process.env.HOME = h; return h; };
freshHome();
process.env.CHRONOS_QUARANTINE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-quar-'));

const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n + '.json'), 'utf8'));
const PK = '0x' + '42'.repeat(32); const ADDR = new ethers.Wallet(PK).address;
const PASS = 'executor horse battery staple';
const fastN = 1 << 10; // cheap scrypt for tests only; chronos executor import uses ethers' default
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ka-'));
const CONTRACT = '0x' + 'c0'.repeat(20);
const execData = (v2) => (v2
  ? SH.IFACE2.encodeFunctionData('execute', [0, '0x' + '11'.repeat(20), 1n, 1n, 1n, []])
  : SH.IFACE.encodeFunctionData('execute', ['0x' + '11'.repeat(20), 1n, 1n, 1n, []]));
const tradeTx = (o = {}) => ({ type: 2, chainId: 42161n, nonce: 0, to: CONTRACT, data: execData(true), value: 0n, gasLimit: 900000n, maxFeePerGas: 20_000_000n, maxPriorityFeePerGas: 1_000_000n, ...o });
const sel = KA.executeSelectors();

test('the key agent signs a trade and nothing else: chain, contract, value, type, function, gas and fee cap', () => {
  const pol = { contract: CONTRACT, selectors: sel };
  assert.strictEqual(KA.refuse(tradeTx(), pol), null, 'a v2 execute() to your contract is signed');
  assert.strictEqual(KA.refuse(tradeTx({ data: execData(false) }), pol), null, 'a v1 execute() too');
  assert.match(KA.refuse(tradeTx({ chainId: 1n }), pol), /not Arbitrum One/);
  assert.match(KA.refuse(tradeTx({ to: '0x' + '99'.repeat(20) }), pol), /only your contract/);
  assert.match(KA.refuse(tradeTx({ to: null }), pol), /only your contract/, 'a deployment is refused');
  assert.match(KA.refuse(tradeTx({ value: 1n }), pol), /never carries ETH/);
  assert.match(KA.refuse(tradeTx({ type: 0, gasPrice: 1n, maxFeePerGas: undefined, maxPriorityFeePerGas: undefined }), pol), /type-2/);
  const setOp = new ethers.Interface(['function setOperator(address,bool)', 'function withdraw(address,uint256,address)', 'function transfer(address,uint256)']);
  for (const f of [['setOperator', ['0x' + '99'.repeat(20), true]], ['withdraw', ['0x' + '11'.repeat(20), 1n, '0x' + '99'.repeat(20)]], ['transfer', ['0x' + '99'.repeat(20), 1n]]]) assert.match(KA.refuse(tradeTx({ data: setOp.encodeFunctionData(...f) }), pol), /only the contract's execute/, f[0] + ' is refused');
  assert.match(KA.refuse(tradeTx({ data: '0x' }), pol), /only the contract's execute/);
  assert.match(KA.refuse(tradeTx({ gasLimit: KA.DEFAULT_MAX_GAS + 1n }), pol), /gas limit/);
  assert.match(KA.refuse(tradeTx({ gasLimit: 10_000_000n, maxFeePerGas: 10n ** 10n }), pol), /over the 0\.05 ETH cap/, '10M gas at 10 gwei = 0.1 ETH: refused');
  assert.strictEqual(KA.refuse(tradeTx({ gasLimit: 4_000_000n, maxFeePerGas: 10n ** 10n }), pol), null, 'a big route at 10 gwei (0.04 ETH worst case) still signs: the cap never blocks a normal trade');
});

test('the executor key is kept encrypted, separate from the owner key, never in the settings bundle', async () => {
  const dir = tmp();
  assert.strictEqual(await KS.saveKey(dir, 'executor', PK, PASS, { scryptN: fastN }), ADDR);
  const raw = fs.readFileSync(KS.fileOf(dir, 'executor'), 'utf8');
  assert.ok(!raw.includes(PK.slice(2)), 'no plaintext key'); assert.strictEqual((fs.statSync(KS.fileOf(dir, 'executor')).mode & 0o777).toString(8), '600');
  assert.strictEqual(KS.executorAddress(dir), ADDR); assert.strictEqual(KS.ownerAddress(dir), null, 'the owner keystore is untouched');
  assert.throws(() => KS.fileOf(dir, '../x'), /unknown keystore/);
  const said = []; const KY = require('../tui/keys.cjs'); const env = path.join(dir, '.env'); fs.writeFileSync(env, 'CHRONOS_EXECUTOR_ADDRESS=' + ADDR + '\n', { mode: 0o600 });
  await KY.exportBundle({ envFile: env, dataDir: dir, out: path.join(dir, 'b.enc'), P: { secret: () => Promise.resolve(PASS) }, log: (s) => said.push(s) });
  assert.strictEqual(KS.open(fs.readFileSync(path.join(dir, 'b.enc'), 'utf8'), PASS).ownerJson, null, 'the executor keystore never travels in the bundle');
});

test('import refuses the owner key and a key for another executor; unlock takes three tries', async () => {
  const dir = tmp(); await KS.saveOwner(dir, PK, PASS, { scryptN: fastN });
  const log = []; const ans = (xs) => ({ secret: () => Promise.resolve(xs.shift()), confirm: () => Promise.resolve(false) });
  const base = { dataDir: dir, log: (s) => log.push(s), get: () => '', setEnv: () => {} };
  assert.strictEqual(await EK.run({ ...base, sub: 'import', P: ans([PK]) }), 1); assert.match(log.at(-1), /is your OWNER wallet/);
  const other = tmp(); const set = {};
  assert.strictEqual(await EK.run({ ...base, dataDir: other, sub: 'import', P: ans([PK]), get: (k) => (k === 'CHRONOS_EXECUTOR_ADDRESS' ? '0x' + '99'.repeat(20) : '') }), 1); assert.match(log.at(-1), /but your executor is 0x9999/);
  assert.strictEqual(await EK.run({ ...base, dataDir: other, sub: 'import', P: ans([PK, PASS, PASS]), setEnv: (k, v) => { set[k] = v; }, contractOwner: () => Promise.resolve('0x' + '77'.repeat(20)) }), 0);
  assert.strictEqual(KS.executorAddress(other), ADDR); assert.strictEqual(set.CHRONOS_EXECUTOR_ADDRESS, ADDR, 'the executor address is set when it was empty');
  assert.strictEqual(await EK.run({ ...base, dataDir: tmp(), sub: 'import', P: ans([PK]), contractOwner: () => Promise.resolve(ADDR) }), 1); assert.match(log.at(-1), /owns your contract/);
  // unlock: no contract → refused; wrong passphrases → still locked after three
  assert.strictEqual(await EK.run({ ...base, dataDir: other, sub: 'unlock', P: ans([]) }), 1); assert.match(log.at(-1), /No contract yet/);
  let tries = 0; const fakeStart = () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { tries++; return { ok: false, why: 'that passphrase does not open the executor keystore' }; })()); }); };
  assert.strictEqual(await EK.run({ ...base, dataDir: other, sub: 'unlock', get: (k) => (k === 'CHRONOS_FLASH_ARB_ADDRESS' ? CONTRACT : ''), P: ans(['a wrong one!', 'b wrong one!', 'c wrong one!']), start: fakeStart }), 1);
  assert.strictEqual(tries, 3); assert.match(log.at(-1), /Three wrong passphrases: still locked/);
});

test('the key agent: a real detached process, unlocked over a pipe, socket 600, signs trades, refuses the rest, locks', async () => {
  const dir = tmp(); await KS.saveKey(dir, 'executor', PK, PASS, { scryptN: fastN });
  assert.strictEqual(await KA.status(dir), null);
  await assert.rejects(new KA.AgentSigner(dir).getAddress(), /executor key is locked/);
  const bad = await KA.start({ dataDir: dir, contract: CONTRACT, passphrase: 'not the passphrase' });
  assert.strictEqual(bad.ok, false); assert.match(bad.why, /passphrase does not open/);
  const ok = await KA.start({ dataDir: dir, contract: CONTRACT, passphrase: PASS });
  try {
    assert.strictEqual(ok.ok, true, JSON.stringify(ok)); assert.strictEqual(ok.address, ADDR);
    assert.strictEqual((fs.statSync(KA.sockOf(dir)).mode & 0o777).toString(8), '600'); assert.strictEqual((fs.statSync(path.dirname(KA.sockOf(dir))).mode & 0o777).toString(8), '700');
    const twice = await KA.start({ dataDir: dir, contract: CONTRACT, passphrase: PASS }); assert.strictEqual(twice.ok, false); assert.match(twice.why, /already running/);
    const s = new KA.AgentSigner(dir);
    assert.strictEqual(await s.getAddress(), ADDR);
    const raw = await s.signTransaction(tradeTx());
    const t = ethers.Transaction.from(raw); assert.strictEqual(t.from, ADDR); assert.strictEqual(t.to.toLowerCase(), CONTRACT);
    await assert.rejects(s.signTransaction(tradeTx({ to: '0x' + '99'.repeat(20) })), /refused by the key agent: only your contract/);
    await assert.rejects(s.signTransaction(tradeTx({ value: 10n ** 18n })), /refused by the key agent: a trade never carries ETH/);
    await assert.rejects(s.signMessage('hello'), /signs trades only/);
    const st = await KA.status(dir); assert.strictEqual(st.signed, 1); assert.strictEqual(st.contract.toLowerCase(), CONTRACT); assert.strictEqual(st.maxTxEth, '0.05');
    const logText = fs.readFileSync(KA.logOf(dir), 'utf8'); assert.ok(logText.includes(ethers.keccak256(raw)) && !logText.includes(PK.slice(2)), 'logged by hash, no key');
    // the agent keeps the key; the engine process never sees it (nothing in this process's memory beyond the socket)
    assert.ok(!JSON.stringify(s).includes(PK.slice(2)));
  } finally {
    const said = []; assert.strictEqual(await EK.run({ sub: 'lock', dataDir: dir, log: (x) => said.push(x) }), 0);
  }
  await new Promise((r) => { setTimeout(r, 200); });
  assert.strictEqual(await KA.status(dir), null, 'locked'); assert.ok(!fs.existsSync(KA.sockOf(dir)), 'socket removed');
  await assert.rejects(new KA.AgentSigner(dir).signTransaction(tradeTx()), /executor key is locked/);
});

// an agent that lies (signs another transaction, or as another account): the engine must refuse what comes back
function fakeAgent(lie) {
  const me = new ethers.Wallet(PK), other = new ethers.Wallet('0x' + '43'.repeat(32));
  return async (_dir, req) => {
    if (req.op === 'address') return { address: me.address };
    const t = ethers.Transaction.from(req.unsigned);
    if (lie === 'other-tx') { t.nonce = t.nonce + 1; return { raw: await me.signTransaction(t) }; }
    return { raw: await other.signTransaction(t) };
  };
}

test('the engine checks every signature the agent returns: another transaction or another account is refused', async () => {
  await assert.rejects(new KA.AgentSigner('/x', null, { call: fakeAgent('other-tx') }).signTransaction(tradeTx()), /signed a different transaction/);
  await assert.rejects(new KA.AgentSigner('/x', null, { call: fakeAgent('other-account') }).signTransaction(tradeTx()), /signed as another account/);
});

// ---------------------------------------------------------------- your contract on a local chain (Arbitrum's chain id)
async function fakeChain() {
  const eth = ganache.provider({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 2 } });
  const bp = new ethers.BrowserProvider(eth, undefined, { cacheTimeout: -1 });
  const owner = await bp.getSigner(0);
  const dep = async (n, ...a) => { const j = fx(n); const c = await new ethers.ContractFactory(j.abi, j.bytecode, owner).deploy(...a); await c.waitForDeployment(); return c; };
  const usdc = await dep('MockToken', 'USDC', 6), weth = await dep('MockToken', 'WETH', 18);
  const pool = await dep('MockAavePool', 5n), ra = await dep('MockRouter'), rb = await dep('MockRouter');
  const U = await usdc.getAddress(), W = await weth.getAddress();
  const arb = await dep('ChronosFlashArb', await pool.getAddress());
  for (const r of [ra, rb]) await (await arb.setRouter(await r.getAddress(), true)).wait();
  await (await arb.setMaxLoan(U, 10n ** 12n)).wait();
  await (await usdc.mint(await pool.getAddress(), 10n ** 13n)).wait();
  for (const r of [ra, rb]) { await (await weth.mint(await r.getAddress(), 10n ** 21n)).wait(); await (await usdc.mint(await r.getAddress(), 10n ** 13n)).wait(); }
  await (await ra.setRate(U, W, 5n * 10n ** 8n, 1n)).wait();
  await (await rb.setRate(W, U, 2020n * 10n ** 6n, 10n ** 18n)).wait();
  const now = (await bp.getBlock('latest')).timestamp;
  const runParams = { asset: U, amount: (1000n * 10n ** 6n).toString(), minProfit: (10n ** 6n).toString(), deadline: now + 600,
    legs: [{ dex: 0, router: await ra.getAddress(), tokenOut: W, fee: 500, minOut: '0' }, { dex: 0, router: await rb.getAddress(), tokenOut: U, fee: 500, minOut: '0' }] };
  const aave = { pool: await pool.getAddress(), flashEnabled: true, availableLiquidity: 10n ** 13n };
  const px = { assetPrice8: 100000000n, decimals: 6, ethPrice8: 200000000000n, gasPriceWei: (await bp.getFeeData()).gasPrice, live: true };
  return { bp, owner, arb, A: await arb.getAddress(), runParams, aave, px };
}

test('live executor signing through the key agent: not ready until operator + gas, trades, and holds the moment it is locked', async () => {
  const w = await fakeChain(); const dir = tmp();
  await KS.saveKey(dir, 'executor', PK, PASS, { scryptN: fastN });
  const { policy } = readExecPolicy((k) => ({ MAX_DAILY_GAS_USD: '50' })[k]);
  const mk = () => new Executor({ provider: w.bp, signer: new KA.AgentSigner(dir, w.bp), contract: w.A, policy, cfg: { MIN_NET_PROFIT_USD: 0.35, GAS_CEILING_GWEI: 100, DEADLINE_SECONDS: 120 }, dataDir: dir });
  let ex = mk();
  const locked = await ex.readiness(); assert.strictEqual(locked.ready, false); assert.match(locked.why, /key agent is not running/, 'locked: never ready');
  const ok = await KA.start({ dataDir: dir, contract: w.A, passphrase: PASS });
  try {
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.match((await ex.readiness()).why, /not an operator/);
    await (await w.arb.setOperator(ADDR, true)).wait();
    await (await w.owner.sendTransaction({ to: ADDR, value: 10n ** 18n })).wait();
    assert.strictEqual((await ex.readiness()).ready, true);
    const r = await ex.execute({ cand: { runParams: w.runParams, routeKey: 'USDC>WETH|a|b' }, aave: w.aave, px: w.px });
    assert.strictEqual(r.sent, true, JSON.stringify(r)); assert.strictEqual(r.status, 'success');
    assert.strictEqual((await w.bp.getTransaction(r.txHash)).from, ADDR, 'signed by your executor key, through the agent');
    assert.ok(r.netUsd > 0.35);
    assert.ok(ex.signer.connect({}) instanceof KA.AgentSigner, 'after a node failover the rebound signer still signs through the agent');
  } finally { await KA.call(dir, { op: 'stop' }).catch(() => null); }
  await new Promise((res) => { setTimeout(res, 200); });
  ex = mk();
  const held = await ex.readiness(); assert.strictEqual(held.ready, false); assert.match(held.why, /chronos executor unlock/);
  const n0 = await w.bp.getTransactionCount(ADDR);
  const r2 = await ex.execute({ cand: { runParams: { ...w.runParams }, routeKey: 'other' }, aave: w.aave, px: w.px });
  assert.strictEqual(r2.sent, false); assert.match(r2.reason, /locked/); assert.strictEqual(await w.bp.getTransactionCount(ADDR), n0, 'nothing sent while locked');
});

// ---------------------------------------------------------------- where the socket lives (2.9.19: listen EINVAL on Termux)
const OWNER_HOME = '/data/data/com.termux/files/home';
const OWNER_DATA = OWNER_HOME + '/workspaces/chronos-master-workspace/chronos-console/data';
const deepDir = () => { let d = tmp(); while (Buffer.byteLength(path.join(d, 'keystore', 'agent.sock')) <= 120) d = path.join(d, 'workspace-folder-x'); fs.mkdirSync(d, { recursive: true }); return d; };
const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);

test('the socket path always fits: your Termux path, a deep data folder, the fallbacks, and a plain refusal when nothing fits', () => {
  // your phone: the old path was 109 bytes (listen EINVAL); the new one is 67
  assert.strictEqual(Buffer.byteLength(path.join(OWNER_DATA, 'keystore', 'agent.sock')), 109);
  const own = KA.sockPlan(OWNER_DATA, { home: OWNER_HOME, tmp: '/data/data/com.termux/files/usr/tmp', prefix: '/data/data/com.termux/files/usr', max: 107 });
  assert.match(own.sock, /^\/data\/data\/com\.termux\/files\/home\/\.chronos\/agent\/a-[0-9a-f]{12}\.sock$/);
  assert.strictEqual(own.bytes, 67); assert.strictEqual(own.why, null); assert.strictEqual(own.dir, OWNER_HOME + '/.chronos/agent');
  // a deep data folder here: in ~/.chronos/agent, under the limit, one socket per data folder
  const deep = deepDir(); const p = KA.sockPlan(deep);
  assert.ok(p.bytes <= KA.SOCK_MAX, p.sock); assert.strictEqual(p.dir, path.join(process.env.HOME, '.chronos', 'agent'));
  assert.strictEqual(KA.sockOf(deep), p.sock, 'sockOf (kept for older callers) is the same path');
  const short = tmp(); assert.strictEqual(path.dirname(KA.sockOf(short)), path.join(process.env.HOME, '.chronos', 'agent'), 'never in data/keystore any more, even when that would fit');
  assert.notStrictEqual(KA.sockOf(short), p.sock); assert.strictEqual(KA.sockOf(short), KA.sockOf(short + '/.'), 'the same folder, the same socket');
  // home too deep → the temporary folder; that too → $PREFIX/tmp; nothing → refused with the fix, never EINVAL
  const far = '/' + 'h'.repeat(110); const u = process.getuid ? process.getuid() : 'me';
  assert.strictEqual(KA.sockPlan(deep, { home: far, tmp: '/tmp', prefix: '/p' }).dir, '/tmp/chronos-agent-' + u);
  assert.strictEqual(KA.sockPlan(deep, { home: far, tmp: far, prefix: '/data/data/com.termux/files/usr' }).dir, '/data/data/com.termux/files/usr/tmp/chronos-agent-' + u);
  const none = KA.sockPlan(deep, { home: far, tmp: far, prefix: far });
  assert.strictEqual(none.sock, null); assert.match(none.why, /at most 107/); assert.match(none.why, /TMPDIR/); assert.doesNotMatch(none.why, /EINVAL/);
  const keep = { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, PREFIX: process.env.PREFIX };
  try {
    process.env.HOME = far; process.env.TMPDIR = far; process.env.PREFIX = far;
    assert.throws(() => KA.sockOf(deep), /Fix: point TMPDIR at a short folder/);
    assert.match(KA.preflight(deep), /TMPDIR/);
  } finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

// the key agent of 2.9.18 and older, still answering at data/keystore/agent.sock
function fakeOldAgent(sock) {
  const seen = [];
  const srv = require('net').createServer((c) => c.on('data', (d) => { const r = JSON.parse(String(d).split('\n')[0]); seen.push(r.op); c.end(JSON.stringify(r.op === 'stop' ? { stopped: true } : { error: 'old' }) + '\n'); if (r.op === 'stop') srv.close(); }));
  return new Promise((res) => { srv.listen(sock, () => res({ seen, srv })); });
}

test('a deep data folder (old socket path over 108 bytes) unlocks, signs, reports status and locks; the old socket is cleaned up', async () => {
  freshHome(); const dir = deepDir(); await KS.saveKey(dir, 'executor', PK, PASS, { scryptN: fastN });
  const old = path.join(dir, 'keystore', 'agent.sock'); assert.ok(Buffer.byteLength(old) > 108);
  // a stale socket left there (bound through a short relative path; nothing listens on it now)
  require('child_process').spawnSync(process.execPath, ['-e', "require('net').createServer().listen('agent.sock',()=>process.exit(0))"], { cwd: path.dirname(old) });
  assert.ok(fs.lstatSync(old).isSocket(), 'the stale socket is there');
  const said = []; const asked = [];
  const base = { dataDir: dir, log: (s) => said.push(s), get: (k) => (k === 'CHRONOS_FLASH_ARB_ADDRESS' ? CONTRACT : '') };
  try {
    assert.strictEqual(await EK.run({ ...base, sub: 'unlock', P: { secret: (q) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { asked.push(q); return PASS; })()); }); } } }), 0, said.join('\n'));
    assert.strictEqual(asked.length, 1); assert.ok(!said.join('\n').includes('EINVAL'));
    assert.ok(!fs.existsSync(old), 'the old socket was removed');
    const sock = KA.sockOf(dir); assert.ok(Buffer.byteLength(sock) <= KA.SOCK_MAX);
    assert.strictEqual(mode(sock), '600'); assert.strictEqual(mode(path.dirname(sock)), '700');
    const raw = await new KA.AgentSigner(dir).signTransaction(tradeTx()); assert.strictEqual(ethers.Transaction.from(raw).from, ADDR);
    said.length = 0; assert.strictEqual(await EK.run({ ...base, sub: 'status' }), 0); assert.match(said.join('\n'), /Key agent: unlocked · 1 signed/);
  } finally { assert.strictEqual(await EK.run({ ...base, sub: 'lock' }), 0); }
  await new Promise((r) => { setTimeout(r, 200); });
  assert.strictEqual(await KA.status(dir), null); assert.ok(!fs.existsSync(KA.sockOf(dir)), 'socket removed on lock');
});

test('the old socket: a live old agent is asked to stop; a file that is not a socket is moved to quarantine, never deleted', async () => {
  freshHome(); const dir = tmp(); fs.mkdirSync(path.join(dir, 'keystore'), { mode: 0o700 });
  const old = path.join(dir, 'keystore', 'agent.sock');
  const a = await fakeOldAgent(old);
  assert.match(await KA.retireOld(dir), /stopped the key agent still running/); assert.deepStrictEqual(a.seen, ['stop']);
  assert.ok(!fs.existsSync(old));
  fs.writeFileSync(old, 'my notes'); // not a socket: somebody's file
  const q = process.env.CHRONOS_QUARANTINE_DIR; const before = fs.readdirSync(q).length;
  assert.match(await KA.retireOld(dir), /not a socket\) to /);
  assert.ok(!fs.existsSync(old)); const moved = fs.readdirSync(q); assert.strictEqual(moved.length, before + 1);
  assert.ok(moved.some((f) => fs.readFileSync(path.join(q, f), 'utf8') === 'my notes'), 'kept, word for word, in quarantine');
  assert.strictEqual(await KA.retireOld(dir), null, 'nothing there: nothing done');
});

test('the socket folder is exactly 700 under any umask; open modes, a symlink, a writable parent, another owner are refused before the passphrase', async () => {
  const dir = tmp(); await KS.saveKey(dir, 'executor', PK, PASS, { scryptN: fastN });
  const asked = []; const said = [];
  const unlock = () => EK.run({ sub: 'unlock', dataDir: dir, log: (s) => said.push(s), get: (k) => (k === 'CHRONOS_FLASH_ARB_ADDRESS' ? CONTRACT : ''), P: { secret: (q) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { asked.push(q); return null; })()); }); } }, start: () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { throw new Error('never started'); })()); }); } });
  // umask 222 would leave mkdir's folders 500: they are chmod-ed to 700
  let h = freshHome(); const um = process.umask(0o222);
  try { assert.strictEqual(KA.preflight(dir), null); } finally { process.umask(um); }
  assert.strictEqual(mode(path.join(h, '.chronos', 'agent')), '700'); assert.strictEqual(mode(path.join(h, '.chronos')), '700');
  const agentDir = path.join(h, '.chronos', 'agent');
  // open to the group: refused by unlock (no passphrase asked), by status (says why) and by the engine's side
  fs.chmodSync(agentDir, 0o750);
  assert.strictEqual(await unlock(), 1); assert.match(said.at(-1), /Still locked: .*can be opened by other users \(mode 750\).*chmod 700/); assert.strictEqual(asked.length, 0);
  said.length = 0; await EK.run({ sub: 'status', dataDir: dir, log: (s) => said.push(s) }); assert.match(said.join('\n'), /Key agent: cannot run: .*other users/);
  await assert.rejects(KA.call(dir, { op: 'status' }), /refusing to talk to the key agent/);
  await assert.rejects(new KA.AgentSigner(dir).getAddress(), /refusing to talk to the key agent/);
  // a symbolic link in its place
  h = freshHome(); fs.mkdirSync(path.join(h, '.chronos'), { mode: 0o700 }); const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-else-'));
  fs.symlinkSync(elsewhere, path.join(h, '.chronos', 'agent'));
  assert.strictEqual(await unlock(), 1); assert.match(said.at(-1), /symbolic link/); assert.strictEqual(asked.length, 0);
  // a file in its place
  h = freshHome(); fs.mkdirSync(path.join(h, '.chronos'), { mode: 0o700 }); fs.writeFileSync(path.join(h, '.chronos', 'agent'), 'x');
  assert.match(KA.preflight(dir), /is a file, not a folder/);
  // a parent anyone can write to; with the sticky bit (like /tmp) it is fine
  h = freshHome(); fs.mkdirSync(path.join(h, '.chronos')); fs.chmodSync(path.join(h, '.chronos'), 0o777);
  assert.strictEqual(await unlock(), 1); assert.match(said.at(-1), /can be written by other users \(mode 777\).*chmod go-w/); assert.strictEqual(asked.length, 0);
  fs.chmodSync(path.join(h, '.chronos'), 0o1777); assert.strictEqual(KA.preflight(dir), null, 'sticky: only the owner may rename or remove the folder');
  // another user's folder (needs root to make one)
  if (process.getuid && process.getuid() === 0) {
    h = freshHome(); assert.strictEqual(KA.preflight(dir), null); fs.chownSync(path.join(h, '.chronos', 'agent'), 12345, 12345);
    assert.strictEqual(await unlock(), 1); assert.match(said.at(-1), /belongs to another user \(uid 12345/); assert.strictEqual(asked.length, 0);
  }
  freshHome();
});

// a listen() that fails the way the phone's did, without needing a long path
function fakeListenFail(code) {
  const { EventEmitter } = require('events');
  return { createServer: () => { const s = new EventEmitter(); s.listen = (p) => setImmediate(() => s.emit('error', Object.assign(new Error(`listen ${code}: invalid argument ${p}`), { code }))); s.close = () => {}; return s; } };
}

test('a listen error is said in plain words with the fix, never the raw EINVAL', async () => {
  const dir = tmp(); const wallet = new ethers.Wallet(PK);
  for (const [code, want] of [['EINVAL', /over this system's limit of \d+\. Fix: point TMPDIR/], ['EADDRINUSE', /another program holds .* Fix: chronos executor lock/], ['EACCES', /permission denied\)\. Fix: chmod 700/]]) {
    const a = KA.serve({ dataDir: dir, wallet, contract: CONTRACT, _net: fakeListenFail(code) });
    const e = await a.ready.then(() => null, (x) => x);
    assert.ok(e, code + ' must fail'); assert.match(e.message, want); assert.doesNotMatch(e.message, new RegExp(code));
    assert.match(KA.listenWhy({ code, message: 'listen ' + code }, '/x/agent.sock'), want);
  }
});

test('the gas cap needs a max fee: a missing (or zero) max fee is refused, never read as 0', () => {
  const pol = { contract: CONTRACT, selectors: sel };
  assert.match(KA.refuse(tradeTx({ maxFeePerGas: undefined }), pol), /no max fee per gas/);
  assert.match(KA.refuse(tradeTx({ maxFeePerGas: null }), pol), /no max fee per gas/);
  assert.match(KA.refuse(tradeTx({ maxFeePerGas: 0n }), pol), /no max fee per gas/);
  // what the agent really gets: an unsigned serialized transaction, where ethers reads an unset fee as 0
  const t = ethers.Transaction.from(ethers.Transaction.from({ ...tradeTx(), maxFeePerGas: undefined, maxPriorityFeePerGas: 0n }).unsignedSerialized);
  assert.match(KA.refuse(t, pol), /no max fee per gas/);
  assert.match(KA.refuse(tradeTx({ gasLimit: 30_000_000n, maxFeePerGas: undefined }), pol), /no max fee per gas/, 'a 30M-gas transaction with no fee is not waved through');
  assert.strictEqual(KA.refuse(tradeTx(), pol), null);
});
