'use strict';
// R-COR-8 (READINESS.md, 2026-12-19): the shadow preflight (lib/shadow.cjs) checks ChronosFlashArbV3 3.3.0's token
// allowlist before any simulation: allowedTokens(asset) and allowedTokens(tokenOut) for every leg, with the
// setToken(...) fix line for each token that is not allowed. When the contract cannot answer allowedTokens, the check
// fails closed. A v1 or v2 call (no allowlist in their ABI) gets no such check, so the live V2 contract is unchanged.
//
// Stand-in: fakeV3TokenNode answers eth_call for the preflight's getters with the shipped V3 artifact's own ABI
// (lib/encode.cjs load()). Its real counterpart is test/v3call.test.cjs, which runs the same preflight against the
// shipped 3.3.0 bytecode on the local EVM before and after setToken (test/counterparts.json: fakeV3TokenNode).
const test = require('node:test');
const assert = require('node:assert');
const { ethers } = require('ethers');
const SH = require('../lib/shadow.cjs');
const ENC = require('../lib/encode.cjs');

const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const R1 = ethers.getAddress('0x' + 'c3'.repeat(20));
const R2 = ethers.getAddress('0x' + 'd4'.repeat(20));
const POOL = ethers.getAddress('0x' + 'a7'.repeat(20));
const CONTRACT = ethers.getAddress('0x' + 'e5'.repeat(20));
const EXEC = ethers.getAddress('0x' + 'f1'.repeat(20));
const Z = ethers.ZeroAddress;
const NOW = 1_800_000_000;

const v3Params = (over = {}) => ({
  v: 3, source: 0, lender: Z, call: 'execute', asset: USDC, amount: (1000n * 10n ** 6n).toString(), minProfit: '1000000', deadline: NOW + 600,
  legs: [{ dex: 0, target: R1, tokenOut: WETH, fee: 500, tickSpacing: 0, hook: Z, minOut: '0' }, { dex: 1, target: R2, tokenOut: USDC, fee: 0, tickSpacing: 0, hook: Z, minOut: '0' }],
  ...over,
});
const AAVE = { pool: POOL, flashEnabled: true, availableLiquidity: null };

// A node holding a V3 contract whose owner allowed `allowed` tokens. `noAllowlist`: the contract at the address has no
// allowedTokens getter (it reverts), the way an older build or another contract answers.
function fakeV3TokenNode({ allowed = [USDC, WETH], noAllowlist = false, iface = ENC.load().iface } = {}) {
  const ok = new Set(allowed.map((a) => a.toLowerCase()));
  const seen = { allowedTokens: [] };
  const answer = { paused: [false], operators: [true], maxLoan: [10n ** 30n], POOL: [POOL], MAX_LEGS: [5n], VAULT: [Z], allowedRouters: [true] };
  return {
    seen,
    async getCode() { return '0x6080'; },
    async getBlock() { return { number: 100, timestamp: NOW }; },
    async call(tx) {
      const p = iface.parseTransaction({ data: tx.data });
      if (p.name === 'allowedTokens') {
        seen.allowedTokens.push(String(p.args[0]).toLowerCase());
        if (noAllowlist) throw Object.assign(new Error('execution reverted'), { code: 'CALL_EXCEPTION', data: '0x' });
        return iface.encodeFunctionResult('allowedTokens', [ok.has(String(p.args[0]).toLowerCase())]);
      }
      if (!answer[p.name]) throw new Error('fakeV3TokenNode: unexpected ' + p.name);
      return iface.encodeFunctionResult(p.name, answer[p.name]);
    },
  };
}
const tokenCheck = (pf) => pf.checks.find((c) => /token allowed/.test(c.name));
const run = (node, params = v3Params()) => SH.preflight({ provider: node, contract: CONTRACT, executor: EXEC, params, aave: AAVE });

test('V3 preflight passes when the loan asset and every leg output are allowed, and it asked about each', async () => {
  const node = fakeV3TokenNode();
  const pf = await run(node);
  assert.strictEqual(pf.ok, true, JSON.stringify(pf.checks.filter((c) => !c.ok)));
  assert.ok(tokenCheck(pf), 'the preflight names the token check');
  assert.strictEqual(tokenCheck(pf).ok, true);
  assert.deepStrictEqual([...new Set(node.seen.allowedTokens)].sort(), [USDC, WETH].map((a) => a.toLowerCase()).sort());
});

test('an unlisted leg tokenOut fails the preflight, naming "token allowed" and the setToken fix', async () => {
  const pf = await run(fakeV3TokenNode({ allowed: [USDC] }));
  assert.strictEqual(pf.ok, false);
  const c = tokenCheck(pf);
  assert.strictEqual(c.ok, false);
  assert.match(c.fix, new RegExp(`setToken\\(${WETH}, true\\)`));
  assert.doesNotMatch(c.fix, new RegExp(USDC), 'only the token that is missing is named');
});

test('an unlisted loan asset fails the preflight too', async () => {
  const pf = await run(fakeV3TokenNode({ allowed: [WETH] }));
  assert.strictEqual(tokenCheck(pf).ok, false);
  assert.match(tokenCheck(pf).fix, new RegExp(`setToken\\(${USDC}, true\\)`));
});

test('fails closed: a contract that cannot answer allowedTokens does not pass the token check', async () => {
  const pf = await run(fakeV3TokenNode({ noAllowlist: true }));
  assert.strictEqual(pf.ok, false);
  assert.strictEqual(tokenCheck(pf).ok, false);
  assert.match(tokenCheck(pf).fix, /allowedTokens/);
});

test('a v1 call (no allowlist in its ABI) gets no token check, so the live V2/V1 path is unchanged', async () => {
  const v1 = { asset: USDC, amount: '1000000000', minProfit: '1', deadline: NOW + 600, legs: [{ dex: 0, router: R1, tokenOut: WETH, fee: 500, minOut: '0' }, { dex: 0, router: R2, tokenOut: USDC, fee: 500, minOut: '0' }] };
  const node = fakeV3TokenNode({ allowed: [], iface: SH.IFACE });
  const pf = await run(node, v1);
  assert.strictEqual(tokenCheck(pf), undefined);
  assert.strictEqual(node.seen.allowedTokens.length, 0, 'allowedTokens is never asked of a v1 contract');
});
