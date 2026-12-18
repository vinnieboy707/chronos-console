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

test('nothing in the console sends FlashLiquidatorV2: only its build script and its tests name it', () => {
  const names = [];
  for (const dir of ['bin', 'lib', 'tui']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
      if (/\.(c|m)?js$/.test(f) && /FlashLiquidator/.test(read(path.join(dir, f)))) names.push(`${dir}/${f}`);
    }
  }
  // lib/v3real.cjs reads the REAL systems the liquidator would call (Aave, its oracle, SwapRouter02) and lib/realcheck.cjs
  // names that check; neither sends anything
  assert.deepStrictEqual(names.filter((n) => !['lib/v3real.cjs', 'lib/realcheck.cjs'].includes(n)), [], 'a module names the liquidator: it must not deploy or call it');
  assert.doesNotMatch(read('lib/v3real.cjs'), /sendTransaction|ContractFactory|\.deploy\(|signer/i);
});
