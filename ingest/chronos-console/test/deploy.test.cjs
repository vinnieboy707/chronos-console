// PURPOSE: Deploy.test module or file in chronos-console.
'use strict';
// chronos deploy, end to end on a local test chain (synthetic chain, test only): the real `chronos deploy` code path
// with your real contract artifact, driven by scripted answers instead of a keyboard. The two keys below are
// ganache's public deterministic test keys; they hold nothing on any real network.
// strict-allow: unresolved — the -e and runner scripts run inside a sealed copy whose cwd is the copy root, where ./lib and ./tui exist
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { ethers } = require('ethers');
const D = require('../lib/deploy.cjs');
const I = require('../lib/integrity.cjs');

const ROOT = path.join(__dirname, '..');
const NODE = process.execPath;
const TEST_OWNER_KEY = '0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d'; // ganache account 0 (TEST-ONLY)
const TEST_OTHER_KEY = '0x6cbed15c793ce57650b9877cf6fa156fbef513c4e6134f022a85b1ffdd59b2a1'; // ganache account 1 (TEST-ONLY)
// These tests supply their own key (DEPLOYER_PRIVATE_KEY). Raw operator keys inherited from the shell make the console
// refuse before it reaches the command — even for --plan — so they are removed here rather than exercised by accident.
for (const k of ['GAS_WALLET_PRIVATE_KEY', 'TAX_RESERVE_WALLET_PRIVATE_KEY', 'PAYOUT_WALLET_PRIVATE_KEY']) delete process.env[k];

test('artifact: identical to the bytecode the execution tests run, source hash matches, tampering is refused', () => {
  const art = D.loadArtifact();
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ChronosFlashArb.json'), 'utf8'));
  assert.strictEqual(art.bytecode, fx.bytecode, 'what chronos deploy sends is exactly what the tests exercise');
  assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'contract', 'ChronosFlashArb.sol'), 'utf8')).digest('hex'), art.sourceSha256);
  assert.match(art.compiler, /^solc 0\.8\.24/); assert.strictEqual(art.settings.viaIR, true); assert.strictEqual(art.audited, false);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'art-'));
  fs.writeFileSync(path.join(tmp, 'a.json'), JSON.stringify({ ...art, bytecode: art.bytecode.slice(0, -2) + '00' }));
  assert.throws(() => D.loadArtifact(path.join(tmp, 'a.json')), /does not match its recorded sha256/);
});

test('loan cap: largest ladder size plus headroom at the oracle price, rounded up, exact integer math', () => {
  // $25,000 × 1.20 at $1.00 (USDC, 6 decimals) = 30,000 USDC
  assert.strictEqual(D.capFor({ maxUsd: 25000, headroomPct: 20, decimals: 6, price8: 100000000n }), 30000n * 10n ** 6n);
  // $25,000 × 1.20 at $3,000 (WETH, 18 decimals) = 10 WETH
  assert.strictEqual(D.capFor({ maxUsd: 25000, headroomPct: 20, decimals: 18, price8: 300000000000n }), 10n * 10n ** 18n);
  // rounds up, never down: the largest trade is never refused by a cap one unit too small
  assert.strictEqual(D.capFor({ maxUsd: 1, headroomPct: 0, decimals: 0, price8: 300000000n }), 1n);
  const p = D.readDeployPolicy((k) => ({ MAX_LOAN_HEADROOM_PCT: '500', EXEC_GAS_TOPUP_ETH: '0.01' })[k]);
  assert.strictEqual(p.policy.MAX_LOAN_HEADROOM_PCT, 20); assert.strictEqual(p.policy.EXEC_GAS_TOPUP_ETH, 0.01); assert.strictEqual(p.problems.length, 1);
});

function sealedCopy() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-deploy-'));
  for (const f of I.codeFiles()) { const d = path.join(tmp, f); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), d); fs.chmodSync(d, 0o644); }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'));
  const r = spawnSync(NODE, [path.join(tmp, 'bin', 'chronos.cjs'), 'seal', '--yes'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  return tmp;
}
async function devchain() {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const p = spawn(NODE, [path.join(ROOT, 'test', 'devchain.cjs')], { cwd: ROOT, env: { ...process.env, DEVCHAIN_PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  const line = await new Promise((res, rej) => {
    let buf = ''; const t = setTimeout(() => rej(new Error('devchain timeout')), 90000);
    p.stdout.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) { clearTimeout(t); res(buf.slice(0, i)); } });
    p.on('exit', (c) => rej(new Error('devchain exited ' + c)));
  });
  return { proc: p, env: JSON.parse(line), port };
}
// runs the real `chronos deploy` code in its own process with scripted answers
function runDeploy(copy, env, { answer = 'YES', planOnly = false, v2 = false, v3 = false, key = TEST_OWNER_KEY, owner = null } = {}) {
  const runner = path.join(copy, 'deploy-runner.cjs');
  fs.writeFileSync(runner, `const { runDeploy } = require('./tui/deploy.cjs');
runDeploy({ planOnly: ${planOnly}, v2: ${v2}, v3: ${v3}, owner: ${JSON.stringify(owner)}, ask: { secret: async () => { throw new Error('no prompt expected'); }, input: async () => ${JSON.stringify(answer)} }, svc: { restartIfRunning: () => false } })
  .then((c) => process.exit(c)).catch((e) => { console.log('ERROR ' + e.message); process.exit(9); });`);
  const spawnEnv = { ...process.env, ...env };
  if (key) spawnEnv.DEPLOYER_PRIVATE_KEY = key; else delete spawnEnv.DEPLOYER_PRIVATE_KEY; // key: null = no key at all
  const r = spawnSync(NODE, [runner], { cwd: copy, encoding: 'utf8', timeout: 180000, env: spawnEnv });
  fs.unlinkSync(runner);
  return { code: r.status, out: r.stdout + r.stderr };
}

test('chronos deploy: plan only → refused → deployed and set up → second run sends nothing → wrong owner refused', { timeout: 600000 }, async () => {
  const dc = await devchain();
  const copy = sealedCopy();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-deploy-data-'));
  const executor = ethers.Wallet.createRandom().address;
  const OWNER = new ethers.Wallet(TEST_OWNER_KEY).address;
  const env = { ...dc.env, CHRONOS_DATA_DIR: data, CHRONOS_EXECUTOR_ADDRESS: executor, EXEC_GAS_TOPUP_ETH: '0.005' };
  const provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${dc.port}`, 42161, { staticNetwork: true, cacheTimeout: -1 });
  try {
    // 1. --plan: real gas estimate and cost, nothing sent, .env untouched
    const before = fs.readFileSync(dc.env.ENV_FILE, 'utf8');
    // 0. --v2 on a chain without Balancer: refused with the reason, nothing sent, .env untouched
    const r0 = runDeploy(copy, env, { planOnly: true, v2: true });
    assert.strictEqual(r0.code, 1, r0.out); assert.match(r0.out, /ChronosFlashArbV2/); assert.match(r0.out, /Balancer V2 was not found.*Nothing was sent/);
    assert.strictEqual(fs.readFileSync(dc.env.ENV_FILE, 'utf8'), before);
    let r = runDeploy(copy, env, { planOnly: true });
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /1 transaction: deploy ChronosFlashArb/); assert.match(r.out, /at most \d+\.\d{6} ETH/); assert.match(r.out, /--plan: nothing sent/);
    assert.strictEqual(fs.readFileSync(dc.env.ENV_FILE, 'utf8'), before);
    assert.ok(!r.out.includes(TEST_OWNER_KEY.slice(2, 20)), 'the key is never printed');
    // 2. a plain real run whose owner would be the key sitting in .env is refused before the YES: the owner has to be
    //    chosen with --owner, not inherited from the file the engine reads
    r = runDeploy(copy, env);
    assert.strictEqual(r.code, 2, r.out);
    assert.match(r.out, /hot key named as owner: without --owner the owner would be 0x[0-9a-fA-F]{40}, the key in DEPLOYER_PRIVATE_KEY/);
    assert.match(r.out, /Nothing was sent/);
    assert.ok(!/Type YES/.test(r.out), 'refused before the prompt');
    assert.strictEqual(fs.readFileSync(dc.env.ENV_FILE, 'utf8'), before, 'a refused run writes nothing');
    // 2b. anything but YES sends nothing
    r = runDeploy(copy, env, { answer: 'yes please', owner: OWNER });
    assert.strictEqual(r.code, 1); assert.match(r.out, /Not sent/);
    assert.strictEqual(fs.readFileSync(dc.env.ENV_FILE, 'utf8'), before);
    // 3. YES: deployed, configured, written to .env
    r = runDeploy(copy, env, { owner: OWNER });
    assert.strictEqual(r.code, 0, r.out);
    const addr = (fs.readFileSync(dc.env.ENV_FILE, 'utf8').match(/^CHRONOS_FLASH_ARB_ADDRESS=(0x[0-9a-fA-F]{40})$/m) || [])[1];
    assert.ok(addr, 'contract address written to .env\n' + r.out);
    const c = new ethers.Contract(addr, D.IFACE, provider);
    assert.strictEqual(await c.owner(), OWNER);
    assert.strictEqual((await c.POOL()).toLowerCase(), dc.env.CHRONOS_AAVE_POOL.toLowerCase());
    assert.strictEqual(await c.operators(executor), true);
    const venues = JSON.parse(fs.readFileSync(dc.env.CHRONOS_VENUES_FILE, 'utf8')).venues;
    const sushi = venues.find((v) => v.id === 'sushi_v2').router;
    assert.strictEqual(await c.allowedRouters(sushi), true, 'executable router that passed its check is allowed');
    const camelot = venues.find((v) => v.id === 'camelot_v2');
    if (camelot.router.toLowerCase() !== sushi.toLowerCase()) assert.strictEqual(await c.allowedRouters(camelot.router), false, 'a non-executable venue is never allowed');
    const capLines = r.out.split('\n').filter((l) => /setMaxLoan\(/.test(l));
    assert.ok(capLines.length >= 1, r.out);
    assert.strictEqual(await provider.getBalance(executor), ethers.parseEther('0.005'), 'executor topped up to exactly the target');
    const log = fs.readFileSync(path.join(data, 'deployments.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const confirmed = log.filter((x) => x.state === 'confirmed');
    assert.ok(confirmed.length >= 4 && confirmed.every((x) => x.status === 1 && /^0x[0-9a-f]{64}$/.test(x.txHash)));
    // 4. second run: everything already in place, nothing sent
    r = runDeploy(copy, { ...env }, { owner: OWNER });
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /Nothing left to send/);
    assert.strictEqual(fs.readFileSync(path.join(data, 'deployments.jsonl'), 'utf8').trim().split('\n').length, log.length, 'no new transaction');
    // 5. a different wallet is refused before anything is sent
    r = runDeploy(copy, env, { key: TEST_OTHER_KEY });
    assert.strictEqual(r.code, 9); assert.match(r.out, /is owned by .*not by the wallet you unlocked/);
    // 5b. CONTRACT_ADDRESS that belongs to something else (here the test pool) is left alone, and yours is deployed
    const data2 = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-deploy-data2-'));
    const envText = fs.readFileSync(dc.env.ENV_FILE, 'utf8').replace(/^CHRONOS_FLASH_ARB_ADDRESS=.*\n/m, '') + `CONTRACT_ADDRESS=${dc.env.CHRONOS_AAVE_POOL}\n`;
    fs.writeFileSync(dc.env.ENV_FILE, envText, { mode: 0o600 });
    r = runDeploy(copy, { ...env, CHRONOS_DATA_DIR: data2 }, { owner: OWNER });
    assert.strictEqual(r.code, 0, r.out); assert.match(r.out, /CONTRACT_ADDRESS .* is not a ChronosFlashArb/);
    const after = fs.readFileSync(dc.env.ENV_FILE, 'utf8');
    assert.match(after, new RegExp(`^CONTRACT_ADDRESS=${dc.env.CHRONOS_AAVE_POOL}$`, 'm'), 'the other tool\'s address is left as it was');
    assert.match(after, /^CHRONOS_FLASH_ARB_ADDRESS=0x[0-9a-fA-F]{40}$/m);
    // 5c. through the real command: a refusal is one clear line, never a crash trace, and says nothing was sent
    const bad = ethers.Wallet.createRandom().address;
    const rb = spawnSync(NODE, [path.join(copy, 'bin', 'chronos.cjs'), 'deploy', '--plan'], { encoding: 'utf8', timeout: 180000, env: { ...process.env, ...env, CHRONOS_FLASH_ARB_ADDRESS: bad, DEPLOYER_PRIVATE_KEY: TEST_OWNER_KEY } });
    assert.strictEqual(rb.status, 1); assert.match(rb.stdout, /✗ .*has no contract on Arbitrum One.*nothing was sent/s); assert.ok(!/\n\s+at /.test(rb.stdout + rb.stderr), 'no stack trace');
    // 6. an address in .env without a contract is refused (never "deploys over" it)
    const empty = ethers.Wallet.createRandom().address;
    r = runDeploy(copy, { ...env, CHRONOS_FLASH_ARB_ADDRESS: empty });
    assert.strictEqual(r.code, 9); assert.match(r.out, /has no contract on Arbitrum One/);
  } finally { dc.proc.kill(); provider.destroy(); }
});

test('deploy --v3: the artifact that ships is the v3 one, with v3 bytecode, source hash and a four-argument constructor', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts', 'v3', 'ChronosFlashArbV3.json'), 'utf8'));
  const art = D.artifactFor({ v3: true });
  assert.strictEqual(art.contract, 'ChronosFlashArbV3');
  assert.strictEqual(art.bytecode, raw.bytecode, 'what --v3 sends is the shipped v3 build');
  assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'contracts', 'v3', 'ChronosFlashArbV3.sol'), 'utf8')).digest('hex'), art.sourceSha256);
  assert.strictEqual((art.abi.find((x) => x.type === 'constructor') || { inputs: [] }).inputs.length, 4, 'aave pool, vault, morpho, v4 pool manager');
  for (const fn of ['setOperator', 'setRouter', 'setMaxLoan', 'setFactory', 'setV3Lookup', 'setCurvePool', 'setToken', 'allowedTokens', 'MAX_LEGS', 'POOL', 'VAULT']) assert.ok(art.abi.some((x) => x.type === 'function' && x.name === fn), `v3 carries ${fn}`);
  const pool = '0x' + 'aa'.repeat(20);
  const v = ['0x' + 'bb'.repeat(20), '0x' + 'cc'.repeat(20), '0x' + 'dd'.repeat(20)];
  assert.deepStrictEqual(D.ctorArgs(art, pool, {}), [pool, ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress], 'an unset lender is the zero address, which the contract treats as unused');
  assert.deepStrictEqual(D.ctorArgs(art, pool, { vault: v[0], morpho: v[1], v4: v[2] }).map((x) => x.toLowerCase()), [pool, ...v]);
  // no flag is v3: a deploy command whose default ships a contract that cannot send a V4 leg is a trap
  assert.strictEqual(D.artifactFor({}).contract, 'ChronosFlashArbV3', 'the default is v3');
  assert.strictEqual(D.artifactFor({}).versionText, '3.x · its ABI answers version()');
  assert.strictEqual(D.artifactFor({ v2: true }).contract, 'ChronosFlashArbV2');
  assert.strictEqual(D.artifactFor({ v1: true }).contract, 'ChronosFlashArb', 'v1 is reachable, only by naming it');
  assert.strictEqual(D.artifactFor({ v1: true }).versionText, '1.x · its ABI has no version() (this build predates it)', 'v1 predates version(), and the preflight says so');
  assert.throws(() => D.artifactFor({ v2: true, v3: true }), /pass one of them/);
  assert.throws(() => D.artifactFor({ v1: true, v3: true }), /pass one of them/);
});

test('a deploy refuses an artifact that is not the build its flag implies, judged by its name and its ABI', () => {
  const versionFn = [{ type: 'function', name: 'version', inputs: [], outputs: [{ type: 'string' }] }];
  // the answer comes from the compiled contract name and the compiled ABI: source text that looks like a version (a
  // comment, a docstring, an unreachable return) cannot move it
  assert.throws(() => D.assertVersion({ contract: 'ChronosFlashArbV2', abi: [], source: '// return "3.1.0";' }, '3'), /ChronosFlashArbV2 is 2\.x, not 3\.x/);
  assert.throws(() => D.assertVersion({ contract: 'ChronosFlashArb', abi: [], source: 'return "3.1.0";' }, '3'), /ChronosFlashArb is 1\.x, not 3\.x/);
  assert.throws(() => D.assertVersion({ contract: 'ChronosFlashArbV3', abi: [] }, '3'), /ChronosFlashArbV3's ABI has no version\(\)/);
  assert.throws(() => D.assertVersion({ contract: 'SomethingElse', abi: versionFn }, '3'), /does not say which version/);
  assert.throws(() => D.assertVersion(D.artifactFor({}), '2'), /ChronosFlashArbV3 is 3\.x, not 2\.x/);
  assert.deepStrictEqual(D.versionOf(D.artifactFor({})), { name: 'ChronosFlashArbV3', major: '3', answers: true });
  assert.strictEqual(D.assertVersion(D.artifactFor({ v1: true }), '1').answers, false, 'v1 predates version(): naming it is allowed, and the preflight says its ABI has none');
});

test('the preflight states the contract, owner, operator, gas and the four refusals before YES', () => {
  const art = D.artifactFor({});
  const owner = '0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a';
  const op = '0x' + '11'.repeat(20);
  const gas = {
    baseFee: 20_000_000_000n, deployGas: '1200000', deployWei: 24_000_000_000_000_000n,
    setup: [{ title: 'setOperator(0x1111…, true)', gas: '48036' }], setupWei: 1_152_864_000_000_000n, valueWei: 0n,
    totalWei: 25_152_864_000_000_000n,
  };
  const ok = D.preflight({ art, owner, executor: op, chainId: 42161, gas });
  assert.deepStrictEqual(ok.refusals, [], 'a cold owner, a separate operator and the right chain do not refuse');
  const text = ok.lines.join('\n');
  assert.match(text, /ChronosFlashArbV3 3\.x · its ABI answers version\(\)/, 'which contract and version, and that its ABI answers it');
  assert.ok(text.includes(art.bytecodeSha256), 'the artifact hash it will deploy');
  assert.match(text, /owner .*bdf5cC5F73e81E5BE2d495f04BAc1A864372407a/s, 'the owner it is born with');
  assert.match(text, /operator .*1111111111111111111111111111111111111111/s, 'the operator it is born with');
  assert.match(text, /base fee 20\.0000 gwei/, 'the gas table at the current base fee');
  assert.match(text, /total ≤ 0\.025153 ETH/, 'the worst-case total');
  assert.match(text, /refuses .*owner == operator.*zero owner.*42161/s, 'what it refuses');

  const r = (b) => D.preflight({ art, owner, executor: op, chainId: 42161, ...b }).refusals.join('\n');
  assert.match(r({ operators: [owner] }), /owner == operator/);
  assert.match(r({ owner: ethers.ZeroAddress }), /zero owner/);
  assert.match(r({ chainId: 10 }), /wrong chain: this deploys on Arbitrum One \(42161\), the node answered 10/);
  assert.match(r({ executor: owner }), /hot key named as owner/);
  assert.match(r({ ownerFromEnv: 'DEPLOYER_PRIVATE_KEY' }), /hot key named as owner: without --owner the owner would be .*the key in DEPLOYER_PRIVATE_KEY/);
  assert.deepStrictEqual(D.preflight({ art, owner, executor: op, chainId: 42161, ownerFromEnv: 'DEPLOYER_PRIVATE_KEY', sending: false }).refusals, [], '--plan sends nothing, so nothing stops it');
  const planWarn = D.preflight({ art, owner, executor: op, chainId: 42161, ownerFromEnv: 'DEPLOYER_PRIVATE_KEY', sending: false });
  assert.deepStrictEqual(planWarn.warnings.length, 1, 'but it states the refusal the real run would stop on, instead of saying none apply');
  assert.match(planWarn.warnings[0], /^a plain real run would refuse the .env key as owner: without --owner the owner would be 0xbdf5.*the key in DEPLOYER_PRIVATE_KEY/);
  assert.deepStrictEqual(D.preflight({ art, owner, executor: op, chainId: 42161, ownerFromEnv: 'DEPLOYER_PRIVATE_KEY', sending: true }).warnings, [], 'a real run refuses instead of warning');
  assert.deepStrictEqual(D.preflight({ art, owner, executor: op, chainId: 42161, ownerFromEnv: 'DEPLOYER_PRIVATE_KEY', ownerPinned: true, signer: owner }).refusals, [], '--owner makes the owner a choice rather than an inherited default');
  assert.match(r({ ownerPinned: true, signer: '0x' + '22'.repeat(20) }), /--owner .* is not the key you unlocked/);
  assert.deepStrictEqual(D.preflight({ art, owner, executor: op, chainId: 42161, ownerPinned: true, signer: owner, operators: [op] }).refusals, [], 'a pinned cold owner with a separate operator is fine');
});

test('deploy --v3: deployed and set up on a local chain, then a second run sends nothing', { timeout: 600000 }, async () => {
  const dc = await devchain();
  const copy = sealedCopy();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-deploy-v3-'));
  const executor = ethers.Wallet.createRandom().address;
  const OWNER = new ethers.Wallet(TEST_OWNER_KEY).address;
  const env = { ...dc.env, CHRONOS_DATA_DIR: data, CHRONOS_EXECUTOR_ADDRESS: executor, EXEC_GAS_TOPUP_ETH: '0.005' };
  const provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${dc.port}`, 42161, { staticNetwork: true, cacheTimeout: -1 });
  try {
    const before = fs.readFileSync(dc.env.ENV_FILE, 'utf8');
    // the default path: no flag at all must name v3 — the only build that sends a Uniswap V4 leg — and state the
    // preflight before anything is sent. This is the trap the old default was.
    const spawnPlan = (args) => spawnSync(NODE, [path.join(copy, 'bin', 'chronos.cjs'), 'deploy', ...args, '--plan'], { cwd: copy, encoding: 'utf8', timeout: 180000, env: { ...process.env, ...env, DEPLOYER_PRIVATE_KEY: TEST_OWNER_KEY } });
    const plain = spawnPlan([]);
    assert.strictEqual(plain.status, 0, plain.stdout + plain.stderr);
    assert.match(plain.stdout, /ChronosFlashArbV3 3\.x · its ABI answers version\(\)/, 'no flag is v3');
    assert.match(plain.stdout, /preflight/, 'the preflight is stated before any YES');
    assert.match(plain.stdout, /owner +0x[0-9a-fA-F]{40}/, 'and names the owner it would be born with');
    assert.match(plain.stdout, /refuses +owner == operator/, 'and says what it refuses');
    assert.match(plain.stdout, /a plain real run would refuse the .env key as owner: without --owner the owner would be 0x[0-9a-fA-F]{40}, the key in DEPLOYER_PRIVATE_KEY/, '--plan states the refusal the real run would stop on');
    assert.ok(!/none of the refusals apply/.test(plain.stdout), 'and does not claim the real run would pass');
    assert.match(plain.stdout, /--plan: nothing sent/);
    // the old path stays reachable, but only by naming it, and it says out loud that it has no version()
    const oldv = spawnPlan(['--v1']);
    assert.strictEqual(oldv.status, 0, oldv.stdout + oldv.stderr);
    assert.match(oldv.stdout, /ChronosFlashArb 1\.x · its ABI has no version\(\) \(this build predates it\)/, '--v1 is the only way to the old build, and it says its ABI cannot answer version()');
    assert.match(oldv.stdout, /--plan: nothing sent/);
    assert.ok(!/ChronosFlashArbV3/.test(oldv.stdout), '--v1 does not quietly send v3');
    let r = runDeploy(copy, env, { v3: true, owner: OWNER });
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /ChronosFlashArbV3/);
    assert.match(r.out, /Balancer V2 was not found on this chain read: the v3 contract is deployed with its vault unset/);
    assert.ok(!r.out.includes(TEST_OWNER_KEY.slice(2, 20)), 'the key is never printed');
    const addr = (fs.readFileSync(dc.env.ENV_FILE, 'utf8').match(/^CHRONOS_FLASH_ARB_ADDRESS=(0x[0-9a-fA-F]{40})$/m) || [])[1];
    assert.ok(addr, 'v3 address written to .env\n' + r.out);
    const art = D.artifactFor({ v3: true });
    const c = new ethers.Contract(addr, art.abi, provider);
    assert.strictEqual((await c.owner()).toLowerCase(), new ethers.Wallet(TEST_OWNER_KEY).address.toLowerCase());
    assert.strictEqual((await c.POOL()).toLowerCase(), dc.env.CHRONOS_AAVE_POOL.toLowerCase());
    assert.strictEqual(await c.MAX_LEGS(), 5n, 'v3 accepts five legs');
    assert.strictEqual(await c.VAULT(), ethers.ZeroAddress, 'no Balancer on this chain, so the vault stays unset');
    assert.strictEqual(await c.operators(executor), true);
    // 3.3.0 (R1): the plan allowed the tokens it trades, so a loan can run; WETH is the chain's traded, capped asset
    assert.match(r.out, /setToken\(/, 'the token allowlist steps were planned and sent');
    assert.strictEqual(await c.allowedTokens(dc.env.CHRONOS_WETH), true, 'the capped asset is on the token allowlist');
    assert.ok((await c.maxLoan(dc.env.CHRONOS_WETH)) > 0n, 'and has its cap');
    assert.strictEqual(await provider.getBalance(executor), ethers.parseEther('0.005'), 'executor topped up to exactly the target');
    assert.notStrictEqual(fs.readFileSync(dc.env.ENV_FILE, 'utf8'), before);
    // the flag survives the real command: `chronos deploy --v3 --plan` names the v3 contract and sends nothing
    const ran = spawnSync(NODE, [path.join(copy, 'bin', 'chronos.cjs'), 'deploy', '--v3', '--plan'], { cwd: copy, encoding: 'utf8', timeout: 180000, env: { ...process.env, ...env, DEPLOYER_PRIVATE_KEY: TEST_OWNER_KEY } });
    assert.strictEqual(ran.status, 0, ran.stdout + ran.stderr);
    assert.match(ran.stdout, /ChronosFlashArbV3/, '--v3 reached the artifact choice');
    assert.match(ran.stdout, /--plan: nothing sent|Nothing left to send/);
    // second run: everything already in place, nothing sent
    const n = fs.readFileSync(path.join(data, 'deployments.jsonl'), 'utf8').trim().split('\n').length;
    r = runDeploy(copy, env, { v3: true, owner: OWNER });
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /Nothing left to send/);
    assert.strictEqual(fs.readFileSync(path.join(data, 'deployments.jsonl'), 'utf8').trim().split('\n').length, n, 'no new transaction');
    // 6. --owner pins the account that may own the contract (0xB2B3… in the live install): a different key is refused
    //    before anything is priced, --plan needs no key, and a contract owned by another account is replaced by one
    //    deployed from the pinned owner (the other account keeps its own contract, untouched).
    const other = new ethers.Wallet(TEST_OTHER_KEY).address;
    const envBefore = fs.readFileSync(dc.env.ENV_FILE, 'utf8');
    r = runDeploy(copy, env, { v3: true, owner: other, key: TEST_OWNER_KEY });
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, /not your pinned owner/);
    assert.strictEqual(fs.readFileSync(dc.env.ENV_FILE, 'utf8'), envBefore, 'a pinned owner that does not match the key sends and writes nothing');
    // --plan with a pinned owner and no key at all: priced from that address, nothing signed
    r = runDeploy(copy, { ...env, CHRONOS_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-owner-plan-')) }, { v3: true, planOnly: true, owner: other, key: null });
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(r.out.includes(`Owner account (--owner) ${other}`), r.out);
    assert.match(r.out, /is owned by 0x[0-9a-fA-F]{40}, not by your owner/);
    assert.match(r.out, /--plan: nothing sent/);
    // the flag reaches the screen through the real command too, with no key in the environment
    const binEnv = { ...process.env, ...env }; delete binEnv.DEPLOYER_PRIVATE_KEY;
    const rb2 = spawnSync(NODE, [path.join(copy, 'bin', 'chronos.cjs'), 'deploy', '--v3', '--plan', '--owner', other], { cwd: copy, encoding: 'utf8', timeout: 180000, env: binEnv });
    assert.strictEqual(rb2.status, 0, rb2.stdout + rb2.stderr);
    assert.ok(rb2.stdout.includes(`Owner account (--owner) ${other}`), rb2.stdout);
    // the pinned owner deploys a new v3; the address owned by the other account is left exactly as it is
    const mine = (envBefore.match(/^CHRONOS_FLASH_ARB_ADDRESS=(0x[0-9a-fA-F]{40})$/m) || [])[1];
    r = runDeploy(copy, { ...env, CHRONOS_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-owner-deploy-')) }, { v3: true, owner: other, key: TEST_OTHER_KEY });
    assert.strictEqual(r.code, 0, r.out);
    const fresh = (fs.readFileSync(dc.env.ENV_FILE, 'utf8').match(/^CHRONOS_FLASH_ARB_ADDRESS=(0x[0-9a-fA-F]{40})$/m) || [])[1];
    assert.ok(fresh && fresh.toLowerCase() !== mine.toLowerCase(), 'a new contract address is written\n' + r.out);
    assert.match(r.out, new RegExp(`${mine} is owned by`, 'i'));
    const c3 = new ethers.Contract(fresh, art.abi, provider);
    assert.strictEqual((await c3.owner()).toLowerCase(), other.toLowerCase());
    assert.strictEqual(await c3.MAX_LEGS(), 5n);
    assert.strictEqual((await new ethers.Contract(mine, art.abi, provider).owner()).toLowerCase(), new ethers.Wallet(TEST_OWNER_KEY).address.toLowerCase(), 'the other account keeps its own contract');
  } finally { dc.proc.kill(); provider.destroy(); }
});

test('cloud-pack exports settings and public addresses only: no secret, no signing key, no executor', () => {
  const CP = require('../lib/cloudpack.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-'));
  const env = path.join(dir, '.env');
  fs.writeFileSync(env, ['ARB_RPC_URL=https://arb.example/SECRETNODE', 'ARB_RPC_URL_2=https://b.example/SECRET2', 'OPENROUTER_API_KEY=sk-or-v1-SECRETKEY',
    'CHRONOS_WEBHOOK_URL=https://hook.example/SECRETHOOK', 'PRIVATE_KEY=0x' + '11'.repeat(32), 'DEPLOYER_PRIVATE_KEY=0x' + '22'.repeat(32),
    'CHRONOS_EXECUTOR_ADDRESS=0x' + '33'.repeat(20), 'CHRONOS_EXECUTOR_KMS_KEY=projects/x/locations/y/keyRings/z/cryptoKeys/k/cryptoKeyVersions/1',
    'MIN_NET_PROFIT_USD=0.5', 'SIZE_LADDER_USD=200,500', 'EXEC_TIP_SHARE_BPS=6000', 'GUARD_MIN_SENDS=7', 'MAX_LOAN_HEADROOM_PCT=10',
    'CHRONOS_FLASH_ARB_ADDRESS=0x' + '44'.repeat(20), 'PAYOUT_WALLET_ADDRESS=0x' + '55'.repeat(20)].join('\n') + '\n');
  const r = CP.writePack(env, dir);
  const text = fs.readFileSync(r.file, 'utf8');
  for (const bad of ['SECRET', 'sk-or', '11'.repeat(32), '22'.repeat(32), '33'.repeat(20), 'cryptoKeys']) assert.ok(!text.includes(bad), 'leaked ' + bad);
  for (const good of ['MIN_NET_PROFIT_USD=0.5', 'SIZE_LADDER_USD=200,500', 'EXEC_TIP_SHARE_BPS=6000', 'GUARD_MIN_SENDS=7', 'MAX_LOAN_HEADROOM_PCT=10', 'CHRONOS_FLASH_ARB_ADDRESS=0x' + '44'.repeat(20)]) assert.ok(text.includes(good), 'missing ' + good);
  assert.strictEqual(fs.statSync(r.file).mode & 0o777, 0o600);
  assert.ok(r.missing.includes('GAS_CEILING_GWEI'), 'unset required settings are reported, not invented');
});

test('chronos set: refuses signing keys, secrets on the command line and unknown keys; checks bounds; writes 600', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'set-'));
  const env = path.join(dir, '.env'); fs.writeFileSync(env, 'MIN_NET_PROFIT_USD=0.35\n', { mode: 0o644 });
  const run = (...a) => spawnSync(NODE, [path.join(ROOT, 'bin', 'chronos.cjs'), 'set', ...a], { encoding: 'utf8', env: { ...process.env, ENV_FILE: env, PM2_HOME: path.join(dir, 'pm2') } });
  let r = run('PRIVATE_KEY', '0xabc'); assert.strictEqual(r.status, 2); assert.match(r.stdout, /never stores one/);
  r = run('OPENROUTER_API_KEY', 'sk-or-v1-x'); assert.strictEqual(r.status, 2); assert.match(r.stdout, /hidden prompt/);
  r = run('NOT_A_KEY', '1'); assert.strictEqual(r.status, 2);
  r = run('EXEC_TIP_SHARE_BPS', '9999'); assert.strictEqual(r.status, 1); assert.match(r.stdout, /not saved/);
  r = run('MIN_NET_PROFIT_USD', 'abc'); assert.strictEqual(r.status, 1);
  r = run('CHRONOS_EXECUTOR_ADDRESS', 'not-an-address'); assert.strictEqual(r.status, 1);
  assert.strictEqual(fs.readFileSync(env, 'utf8'), 'MIN_NET_PROFIT_USD=0.35\n', 'nothing written by a refused set');
  r = run('EXEC_TIP_SHARE_BPS', '6000'); assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  r = run('CHRONOS_EXECUTOR_ADDRESS', '0x' + 'ab'.repeat(20)); assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const text = fs.readFileSync(env, 'utf8');
  assert.match(text, /^EXEC_TIP_SHARE_BPS=6000$/m); assert.match(text, /^CHRONOS_EXECUTOR_ADDRESS=0x(ab){20}$/m); assert.match(text, /^MIN_NET_PROFIT_USD=0\.35$/m);
  assert.strictEqual(fs.statSync(env).mode & 0o777, 0o600);
});

test('integrity: a file that is not part of the release is reported as foreign (code stays valid; you are told what it is)', () => {
  const copy = sealedCopy();
  const run = () => JSON.parse(spawnSync(NODE, ['-e', "console.log(JSON.stringify(require('./lib/integrity.cjs').verify()))"], { cwd: copy, encoding: 'utf8' }).stdout);
  let v = run(); assert.strictEqual(v.ok, true); assert.deepStrictEqual(v.foreign, []);
  fs.mkdirSync(path.join(copy, 'scripts')); fs.writeFileSync(path.join(copy, 'scripts', 'evidence_policy_adjuster.cjs'), '// not chronos\n');
  fs.mkdirSync(path.join(copy, 'data'), { recursive: true }); fs.writeFileSync(path.join(copy, 'data', 'mine.json'), '{}'); // your data is never "foreign"
  v = run(); assert.strictEqual(v.ok, true); assert.deepStrictEqual(v.foreign, ['scripts/evidence_policy_adjuster.cjs']);
  const d = spawnSync(NODE, [path.join(copy, 'bin', 'chronos.cjs'), 'verify'], { cwd: copy, encoding: 'utf8' });
  assert.match(d.stdout, /1 file\(s\) in the Chronos folder are not part of this release.*evidence_policy_adjuster/);
});

test('seal: a file the release did not ship forces a re-seal, never "already sealed and unchanged"', () => {
  const copy = sealedCopy();
  const seal = () => spawnSync(NODE, [path.join(copy, 'bin', 'chronos.cjs'), 'seal', '--yes'], { cwd: copy, encoding: 'utf8' });
  const state = () => JSON.parse(spawnSync(NODE, ['-e', "console.log(JSON.stringify(require('./lib/integrity.cjs').verify()))"], { cwd: copy, encoding: 'utf8' }).stdout);
  assert.match(seal().stdout, /already sealed and unchanged/, 'an untouched tree is left alone');
  fs.mkdirSync(path.join(copy, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(copy, 'scripts', 'new_tool.cjs'), '// a file the last seal never saw\n');
  assert.deepStrictEqual(state().foreign, ['scripts/new_tool.cjs'], 'the new file is foreign before the re-seal');
  const r = seal();
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /already sealed and unchanged/, 'a foreign file is a reason to re-seal');
  assert.match(r.stdout, /sealed \d+ files and locked them read-only/);
  const v = state();
  assert.deepStrictEqual(v.foreign, [], 'the file is part of the seal after the re-seal');
  assert.ok(v.ok, JSON.stringify(v.changed.reverse()));
});

test('integrity: every contract, artifact, probe, cloud script and server file is sealed (none can ship unprotected)', () => {
  const sealed = new Set(I.codeFiles());
  const all = ['contract', 'contracts', 'cloud', 'server'].flatMap((d) => { const out = []; const walk = (p) => { for (const e of fs.readdirSync(path.join(ROOT, p), { withFileTypes: true })) e.isDirectory() ? walk(path.join(p, e.name)) : out.push(path.join(p, e.name)); }; if (fs.existsSync(path.join(ROOT, d))) walk(d); return out; });
  assert.ok(all.length >= 7);
  assert.deepStrictEqual(all.filter((f) => !sealed.has(f)), []);
});

test('every shipped contract can be priced and deployed with the same constructor arguments (the deploy screen once priced v2.2 with 2)', async () => {
  const { ethers } = require('ethers'); const Dp = require('../lib/deploy.cjs');
  const A = '0x' + '11'.repeat(20), V = '0x' + '22'.repeat(20), M = '0x' + '33'.repeat(20), P4 = '0x' + '44'.repeat(20);
  for (const f of [Dp.ARTIFACT, Dp.ARTIFACT_V2]) {
    const art = Dp.loadArtifact(f);
    const n = art.abi.find((x) => x.type === 'constructor').inputs.length;
    const args = Dp.ctorArgs(art, A, { vault: V, morpho: M, v4: P4 });
    assert.strictEqual(args.length, n, `${path.basename(f)}: one argument per constructor input`);
    const tx = await new ethers.ContractFactory(art.abi, art.bytecode).getDeployTransaction(...args); // the price shown before YES
    assert.ok(tx.data.startsWith(art.bytecode), 'the priced transaction deploys exactly this bytecode');
  }
  const v2 = Dp.loadArtifact(Dp.ARTIFACT_V2);
  assert.deepStrictEqual(Dp.ctorArgs(v2, A, {}).slice(1), Array(v2.abi.find((x) => x.type === 'constructor').inputs.length - 1).fill(ethers.ZeroAddress), 'unset lenders are the zero address ("not used")');
  const five = { abi: [{ type: 'constructor', inputs: [1, 2, 3, 4, 5].map((i) => ({ name: 'a' + i, type: 'address' })) }] };
  assert.throws(() => Dp.ctorArgs(five, A), /takes 5 arguments/, 'an unknown constructor is refused, never guessed');
});
