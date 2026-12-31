// PURPOSE: Contractv33static.test module or file in chronos-console.
'use strict';
// Contract v3 3.3.0 and FlashLiquidatorV2, the checks that need no compiler: the Dex ordinals agree with
// ChronosFlashArbV4 (so one number never means two legs across V3 and V4), the console's preflight treats Dex 6 as a
// router leg on both, a deploy refuses an artifact older than its source on disk (lib/artifactsrc.cjs), the deploy plan
// must allow tokens once the shipped artifact has the token allowlist (R1), and nothing in the console sends the
// liquidator. The behaviour of both contracts is proved on a local chain in test/contractv3.test.cjs and
// test/liquidatorv2.test.cjs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const AS = require('../lib/artifactsrc.cjs');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SOL = read('contracts/v3/ChronosFlashArbV3.sol');
const enumOf = (src, name) => src.match(new RegExp(`enum\\s+${name}\\s*\\{([^}]*)\\}`))[1].split(',').map((s) => s.trim());

// ChronosFlashArbV4 4.1.0 (chronos-arb-contracts, branch v4-audit-fixes, src/ChronosFlashArbV4.sol), copied by hand:
// that repository is not part of this one.
const V4_DEX = ['UniV3Router', 'UniV2Router', 'V3Pool', 'V2Pair', 'CurvePool', 'V4Pool', 'UniV3RouterLegacy'];

test('3.3.0: Dex ordinals 0-6 are V4\'s, the Curve crypto leg is 7, the lenders keep their order, version answers 3.3.0', () => {
  const dex = enumOf(SOL, 'Dex');
  assert.deepStrictEqual(dex.slice(0, V4_DEX.length), V4_DEX, 'one ordinal means the same leg on V3 and V4');
  assert.strictEqual(dex.indexOf('CurveCryptoPool'), 7);
  assert.strictEqual(dex.length, 8);
  assert.deepStrictEqual(enumOf(SOL, 'Source'), ['AaveV3', 'BalancerV2', 'MorphoBlue', 'UniswapV4'], 'Aave V3 is Source 0, the default lender');
  assert.match(SOL, /function version\(\) external pure returns \(string memory\) \{\s*return "3\.3\.0";/);
  assert.match(SOL, /constructor\(address aavePool,[^)]*\) \{\s*if \(aavePool == address\(0\)\) revert ZeroAddress\(\);/, 'C3: no build without an Aave pool');
});

test('the console\'s preflight counts Dex 6 as a router leg that needs the router allowlist (V3 and V4 alike)', () => {
  assert.match(read('lib/shadow.cjs'), /l\.dex === 0 \|\| l\.dex === 1 \|\| l\.dex === 6/);
  assert.match(SOL, /\(l\.dex == Dex\.UniV3Router \|\| l\.dex == Dex\.UniV2Router \|\| l\.dex == Dex\.UniV3RouterLegacy\) && !allowedRouters\[l\.target\]/);
});

test('artifactsrc: a build of its source passes; a changed or missing source is refused by name with the rebuild command', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artsrc-'));
  fs.mkdirSync(path.join(dir, 'contracts', 'x'), { recursive: true });
  const f = path.join(dir, 'contracts', 'x', 'C.sol');
  fs.writeFileSync(f, 'contract C {}\n');
  const art = { contract: 'C', origin: 'contracts/x/C.sol', sourceSha256: crypto.createHash('sha256').update('contract C {}\n').digest('hex') };
  assert.strictEqual(AS.sourceDrift(art, dir), null);
  assert.strictEqual(AS.assertBuiltFromSource(art, dir), true);
  fs.writeFileSync(f, 'contract C { uint256 x; }\n');
  assert.ok(AS.sourceDrift(art, dir), 'a changed source is drift');
  assert.throws(() => AS.assertBuiltFromSource(art, dir), /C artifact is not a build of contracts\/x\/C\.sol: .*Rebuild it: node contracts\/x\/build\.cjs .*Nothing was sent\./);
  fs.unlinkSync(f);
  assert.throws(() => AS.assertBuiltFromSource(art, dir), /the file is missing/);
  // V1/V2 name their origin in prose, and a path that leaves the folder is not followed: neither is judged here
  assert.strictEqual(AS.sourceDrift({ origin: 'your Google Drive ChronosFlashArb.sol (file id 1)', sourceSha256: 'x' }, dir), null);
  assert.strictEqual(AS.sourceDrift({ origin: '../outside/C.sol', sourceSha256: 'x' }, dir), null);
});

test('chronos deploy runs the artifact-source check before anything is planned or sent', () => {
  let D;
  try { D = require('../lib/deploy.cjs'); } catch (e) { assert.fail(`lib/deploy.cjs did not load (${e.message}): run npm ci, then this test`); }
  const mod = require('../lib/artifactsrc.cjs');
  const real = mod.assertBuiltFromSource;
  mod.assertBuiltFromSource = () => { throw new Error('artifact-source check ran'); };
  try { assert.throws(() => D.artifactFor({ v3: true }), /artifact-source check ran/); } finally { mod.assertBuiltFromSource = real; }
});

test('R1: once the shipped artifact has the token allowlist, the deploy plan must allow tokens (or no loan could run)', () => {
  const art = JSON.parse(read('contracts/v3/ChronosFlashArbV3.json'));
  const hasSetToken = art.abi.some((x) => x.type === 'function' && x.name === 'setToken');
  if (!hasSetToken) return; // the shipped JSON is the 3.1.0 build until contracts/v3/build.cjs runs; the deploy refuses it meanwhile
  assert.match(read('lib/deploy.cjs'), /fn: 'setToken'/, 'contracts/v3/ChronosFlashArbV3.json now has setToken (R1): add setToken steps to lib/deploy.cjs plan for every capped asset and every token a leg outputs before this build ships');
});

test('R1: the deploy plan allows every capped asset and every listed leg output once, keeps what is allowed, and refuses a contract with no allowlist', async () => {
  const D = require('../lib/deploy.cjs');
  const { ethers } = require('ethers');
  assert.strictEqual(D.tokenAllowlist(JSON.parse(read('contracts/v3/ChronosFlashArbV3.json'))), true, 'the shipped 3.3.0 build has the allowlist');
  assert.strictEqual(D.tokenAllowlist({ abi: [{ type: 'function', name: 'setMaxLoan' }] }), false, 'an older build has none, so its plan sends no setToken');
  const A = (n) => ethers.getAddress('0x' + n.repeat(40));
  const POOL = A('9'), OWNER = A('8'), C = A('7');
  const assets = [{ address: A('1').toLowerCase(), symbol: 'USDC', decimals: 6, price8: 100000000n }];
  const tokens = [{ address: A('1'), symbol: 'USDC' }, { address: A('2').toLowerCase(), symbol: 'WETH' }, { address: A('3'), symbol: null }];
  const base = { owner: OWNER, aavePool: POOL, executor: null, routers: [], assets, maxLadderUsd: 1000, headroomPct: 20, topUpEth: 0.001 };
  const noChain = { getCode: async () => { throw new Error('a fresh plan reads no code'); }, call: async () => { throw new Error('a fresh plan reads nothing'); } };
  const fresh = await D.plan({ ...base, provider: noChain, contract: null, tokens });
  const set = fresh.steps.filter((s) => s.fn === 'setToken');
  assert.deepStrictEqual(set.map((s) => s.args), [[A('1'), true], [A('2'), true], [A('3'), true]], 'the asset and each output once, checksummed');
  assert.ok(set.every((s) => /TokenNotAllowed/.test(s.why)), 'each step says what an unlisted token does');
  assert.strictEqual((await D.plan({ ...base, provider: noChain, contract: null, tokens: null })).steps.filter((s) => s.fn === 'setToken').length, 0, 'no allowlist build, no setToken');
  const onlyAssets = await D.plan({ ...base, provider: noChain, contract: null, tokens: [] });
  assert.deepStrictEqual(onlyAssets.steps.filter((s) => s.fn === 'setToken').map((s) => s.args[0]), [A('1')], 'a capped asset is allowed even when the caller lists no outputs');
  // an existing contract: WETH already allowed is kept; the read is per token at the contract
  const I = D.IFACE;
  const chain = (allowedTokens) => ({
    getCode: async () => '0x6000',
    call: async ({ data }) => {
      const f = I.getFunction(data.slice(0, 10)); const args = [...I.decodeFunctionData(f, data)];
      const r = { owner: OWNER, POOL, MAX_LEGS: 5, maxLoan: 0n, allowedTokens: allowedTokens && args.length ? allowedTokens(args[0]) : null }[f.name];
      if (r === null || r === undefined) throw new Error('execution reverted');
      return I.encodeFunctionResult(f, [r]);
    },
  });
  const again = await D.plan({ ...base, provider: chain((t) => t === A('2')), contract: C, tokens });
  assert.deepStrictEqual(again.steps.filter((s) => s.fn === 'setToken').map((s) => s.args[0]), [A('1'), A('3')]);
  assert.ok(again.kept.includes('WETH already an allowed token'));
  await assert.rejects(D.plan({ ...base, provider: chain(null), contract: C, tokens }), /answered no allowedTokens\(0x1111111111111111111111111111111111111111\).*not a build with the token allowlist.*nothing was sent/);
});

test('lib/v3real.cjs reads the EIP-1967 implementation slot, computed from its definition rather than pasted as 32-byte hex', () => {
  const { IMPL_SLOT } = require('../lib/v3real.cjs');
  assert.match(IMPL_SLOT, /^0x360894a1[0-9a-f]{50}382bbc$/, 'keccak256("eip1967.proxy.implementation") - 1');
});

test('nothing in the console sends FlashLiquidatorV2: only its build script and its tests name it', () => {
  const names = [];
  for (const dir of ['bin', 'lib', 'tui']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
      if (/\.(c|m)?js$/.test(f) && /FlashLiquidator/.test(read(path.join(dir, f)))) names.push(`${dir}/${f}`);
    }
  }
  // lib/v3real.cjs reads the REAL systems the liquidator would call (Aave, its oracle, SwapRouter02) and lib/realcheck.cjs
  // names that check; neither sends anything. lib/integrity.cjs seals its files and lib/t0proof.cjs names the test that
  // proves them: both name it only as a path under contracts/liquidator/, never as something to load or send.
  const pathOnly = ['lib/integrity.cjs', 'lib/t0proof.cjs'];
  for (const f of pathOnly) assert.doesNotMatch(read(f).replace(/contracts\/liquidator\/FlashLiquidatorV2\.(sol|json)/g, ''), /FlashLiquidator/, `${f} names the liquidator only as a sealed path`);
  assert.deepStrictEqual(names.filter((n) => !['lib/v3real.cjs', 'lib/realcheck.cjs', ...pathOnly].includes(n)), [], 'a module names the liquidator: it must not deploy or call it');
  assert.doesNotMatch(read('lib/v3real.cjs'), /sendTransaction|ContractFactory|\.deploy\(|signer/i);
});
