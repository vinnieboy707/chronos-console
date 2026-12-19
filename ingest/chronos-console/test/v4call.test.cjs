'use strict';
// ChronosFlashArbV4 4.2.0 trade calldata: execute(...) for the fixed lenders (sources 0–3), executeFrom(source, lender, ...)
// for the lenders named per call (4 Balancer V3, 5 a V3-style pool, 6 a V2 pair), built by lib/shadow.cjs (the encoder the
// shadow run and the executor both use) and signed only through the key agent's allowlist (lib/keyagent.cjs).
//
// What this file pins:
//   1. the two signatures and their selectors, computed from the exact signature strings with keccak256 (ethers.id), and —
//      when chronos-arb-contracts is checked out beside this repo — the same selectors solc gives for the real Solidity;
//   2. full calldata for one source in each group, decoded back through an interface built only from the signature
//      strings and compared field by field, and rebuilt a second way (selector + abi.encode of the arguments);
//   3. the refusals: a per-call source (4–6) with no lender, a fixed source (0–3) with a lender, a source past 6, a recorded
//      `call` that disagrees with the source;
//   4. simulate() and preflight() on a per-call source send executeFrom and check that lender, never Aave;
//   5. the key agent signs execute and executeFrom to your contract and still nothing else.
// The node answering eth_call here is a stand-in (fakeV4Node); its real counterpart is the deployed contract on Arbitrum
// One (test/counterparts.json → contract-deployed, contract-v2-probe).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');
const SH = require('../lib/shadow.cjs');
const KA = require('../lib/keyagent.cjs');

const SIG_EXECUTE = 'execute(uint8,address,uint256,uint256,uint256,(uint8,address,address,uint24,int24,address,uint256)[])';
const SIG_EXECUTE_FROM = 'executeFrom(uint8,address,address,uint256,uint256,uint256,(uint8,address,address,uint24,int24,address,uint256)[])';
// a second, independent reading of the two functions: nothing but the signature strings (no names, no lib/ code)
const PLAIN = new ethers.Interface([`function ${SIG_EXECUTE} returns (uint256)`, `function ${SIG_EXECUTE_FROM} returns (uint256)`]);
const LEG_TYPES = ['uint8', 'address', 'address', 'uint24', 'int24', 'address', 'uint256'];

const USDC = ethers.getAddress('0x' + 'a1'.repeat(20));
const WETH = ethers.getAddress('0x' + 'b2'.repeat(20));
const ROUTER = ethers.getAddress('0x' + 'c3'.repeat(20));
const PAIR = ethers.getAddress('0x' + 'd4'.repeat(20));
const POOL = ethers.getAddress('0x' + 'e5'.repeat(20));
const VAULT3 = ethers.getAddress('0xba1333333333a1ba1108e8412f11850a5c319ba9');
const CONTRACT = ethers.getAddress('0x' + 'c0'.repeat(20));
const EXECUTOR = ethers.getAddress('0x' + '0e'.repeat(20));
const ZERO = ethers.ZeroAddress;

const legs = () => [
  { dex: 0, target: ROUTER, tokenOut: WETH, fee: 500, tickSpacing: 0, hook: ZERO, minOut: '400000000000000000' },
  { dex: 3, target: PAIR, tokenOut: USDC, fee: 30, tickSpacing: 0, hook: ZERO, minOut: '1000600000' },
];
const params = (source, lender, extra = {}) => ({ v: 3, source, ...(lender === undefined ? {} : { lender }), asset: USDC, amount: '1000000000', minProfit: '600000', deadline: 1900000000, legs: legs(), ...extra });
const legTuple = (l) => [l.dex, l.target, l.tokenOut, l.fee, l.tickSpacing, l.hook, l.minOut];

/** field-by-field: what the bytes say against what was asked for */
function sameLegs(decoded, want) {
  assert.strictEqual(decoded.length, want.length, 'leg count');
  want.forEach((l, i) => {
    const d = decoded[i];
    assert.strictEqual(Number(d[0]), l.dex, `leg ${i} dex`);
    assert.strictEqual(d[1], l.target, `leg ${i} target`);
    assert.strictEqual(d[2], l.tokenOut, `leg ${i} tokenOut`);
    assert.strictEqual(Number(d[3]), l.fee, `leg ${i} fee`);
    assert.strictEqual(Number(d[4]), l.tickSpacing, `leg ${i} tickSpacing`);
    assert.strictEqual(d[5], l.hook, `leg ${i} hook`);
    assert.strictEqual(d[6], BigInt(l.minOut), `leg ${i} minOut`);
  });
}

test('the V4 signatures and selectors: keccak256 of the exact strings, and solc agrees on the real Solidity', (t) => {
  assert.strictEqual(SH.V4_SIGNATURES.execute, SIG_EXECUTE);
  assert.strictEqual(SH.V4_SIGNATURES.executeFrom, SIG_EXECUTE_FROM);
  assert.strictEqual(SH.V4_SELECTORS.execute, ethers.id(SIG_EXECUTE).slice(0, 10));
  assert.strictEqual(SH.V4_SELECTORS.executeFrom, ethers.id(SIG_EXECUTE_FROM).slice(0, 10));
  assert.strictEqual(SH.V4_SELECTORS.execute, '0x5bd1cb5a');
  assert.strictEqual(SH.V4_SELECTORS.executeFrom, '0x04fcbb5a');
  // V4 keeps V3's execute: the shipped V3 artifact's selector is the same one
  assert.strictEqual(require('../lib/encode.cjs').load().iface.getFunction('execute').selector, SH.V4_SELECTORS.execute);

  const p = path.join(process.env.CHRONOS_ARB_CONTRACTS || path.join(__dirname, '..', '..', '..', '..', 'chronos-arb-contracts'), 'src', 'ChronosFlashArbV4.sol');
  if (!fs.existsSync(p)) { t.skip('chronos-arb-contracts is not checked out beside this repo'); return; }
  const sol = fs.readFileSync(p, 'utf8');
  if (!/return "4\.2\./.test(sol)) { t.skip('the checked-out contract is not 4.2.x'); return; }
  const solc = require('solc');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'ChronosFlashArbV4.sol': { content: sol } }, settings: { outputSelection: { '*': { ChronosFlashArbV4: ['abi', 'evm.methodIdentifiers'] } } } })));
  assert.deepStrictEqual((out.errors || []).filter((e) => e.severity === 'error').map((e) => e.formattedMessage), [], 'the real contract compiles');
  const c = out.contracts['ChronosFlashArbV4.sol'].ChronosFlashArbV4;
  assert.strictEqual('0x' + c.evm.methodIdentifiers[SIG_EXECUTE], SH.V4_SELECTORS.execute, 'solc: execute');
  assert.strictEqual('0x' + c.evm.methodIdentifiers[SIG_EXECUTE_FROM], SH.V4_SELECTORS.executeFrom, 'solc: executeFrom');
  // the Leg field order of the real struct is the order the encoder writes
  const real = new ethers.Interface(c.abi).getFunction('executeFrom');
  assert.deepStrictEqual(real.inputs.map((i) => i.name), ['source', 'lender', 'asset', 'amount', 'minProfit', 'deadline', 'legs']);
  assert.deepStrictEqual(real.inputs[6].arrayChildren.components.map((x) => x.name), ['dex', 'target', 'tokenOut', 'fee', 'tickSpacing', 'hook', 'minOut']);
  assert.deepStrictEqual(SH.IFACE4.getFunction('executeFrom').inputs[6].arrayChildren.components.map((x) => x.name), real.inputs[6].arrayChildren.components.map((x) => x.name));
});

test('sources 0–3 encode execute(): full calldata decoded field by field and rebuilt a second way', () => {
  for (const source of [0, 3]) {
    const p = params(source, ZERO, { call: 'execute' });
    const data = SH.encodeExecute(p);
    assert.strictEqual(data.slice(0, 10), SH.V4_SELECTORS.execute, `source ${source}: execute selector`);
    const d = PLAIN.decodeFunctionData('execute', data);
    assert.strictEqual(Number(d[0]), source, 'source');
    assert.strictEqual(d[1], USDC, 'asset');
    assert.strictEqual(d[2], 1000000000n, 'amount');
    assert.strictEqual(d[3], 600000n, 'minProfit');
    assert.strictEqual(d[4], 1900000000n, 'deadline');
    sameLegs(d[5], legs());
    const again = SH.V4_SELECTORS.execute + ethers.AbiCoder.defaultAbiCoder().encode(['uint8', 'address', 'uint256', 'uint256', 'uint256', `tuple(${LEG_TYPES.join(',')})[]`], [source, USDC, 1000000000n, 600000n, 1900000000n, legs().map(legTuple)]).slice(2);
    assert.strictEqual(data, again, 'selector + abi.encode gives the same bytes');
  }
  // no lender at all (an older params object) is execute() with source 0, byte for byte what it was
  assert.strictEqual(SH.encodeExecute({ ...params(undefined), source: undefined }).slice(0, 10), SH.V4_SELECTORS.execute);
});

test('sources 4–6 encode executeFrom() with the recorded lender: full calldata decoded field by field and rebuilt a second way', () => {
  for (const [source, lender] of [[4, VAULT3], [5, POOL], [6, '0x' + 'f6'.repeat(20)]]) {
    const p = params(source, lender.toLowerCase(), { call: 'executeFrom' });
    const data = SH.encodeExecute(p);
    assert.strictEqual(data.slice(0, 10), SH.V4_SELECTORS.executeFrom, `source ${source}: executeFrom selector`);
    const d = PLAIN.decodeFunctionData('executeFrom', data);
    assert.strictEqual(Number(d[0]), source, 'source');
    assert.strictEqual(d[1], ethers.getAddress(lender), 'lender');
    assert.strictEqual(d[2], USDC, 'asset');
    assert.strictEqual(d[3], 1000000000n, 'amount');
    assert.strictEqual(d[4], 600000n, 'minProfit');
    assert.strictEqual(d[5], 1900000000n, 'deadline');
    sameLegs(d[6], legs());
    const again = SH.V4_SELECTORS.executeFrom + ethers.AbiCoder.defaultAbiCoder().encode(['uint8', 'address', 'address', 'uint256', 'uint256', 'uint256', `tuple(${LEG_TYPES.join(',')})[]`], [source, lender, USDC, 1000000000n, 600000n, 1900000000n, legs().map(legTuple)]).slice(2);
    assert.strictEqual(data, again, 'selector + abi.encode gives the same bytes');
  }
});

test('runParams from the engine reach the right function: execute for Aave, executeFrom for a pool lender', () => {
  const E = require('../lib/engine.cjs');
  const args = (source, lender) => ({ asset: USDC, tokenB: WETH, amount: 1000n, cand: { contractProfit: 100n, premium: 1n, outs: [900n, 1101n], gasUsd: 0 },
    route: { markets: [{ id: 'r1', kind: 'v2', router: ROUTER }, { id: 'r2', kind: 'v2', router: ROUTER }], path: [USDC, WETH, USDC] },
    cfg: { MIN_NET_PROFIT_USD: 0, MAX_SLIPPAGE_BPS: 50, MIN_PROFIT_CAPTURE_BPS: 5000, DEADLINE_SECONDS: 3 }, assetPrice8: 100000000n, decimals: 6, nowSec: 1,
    contract: { kind: 3, version: '4.2.0', routerSplit: false, maxLegs: 5, factories: {} }, source, lender });
  assert.strictEqual(SH.encodeExecute(E.buildRunParams(args(0, ZERO))).slice(0, 10), SH.V4_SELECTORS.execute);
  const d = SH.encodeExecute(E.buildRunParams(args(5, POOL)));
  assert.strictEqual(d.slice(0, 10), SH.V4_SELECTORS.executeFrom);
  assert.strictEqual(PLAIN.decodeFunctionData('executeFrom', d)[1], POOL);
});

test('refusals: a per-call source without its lender, a fixed source with one, a source past 6, a call that disagrees', () => {
  for (const s of [4, 5, 6]) {
    assert.throws(() => SH.encodeExecute(params(s)), /needs the lender's address/, `source ${s} with no lender`);
    assert.throws(() => SH.encodeExecute(params(s, null)), /needs the lender's address/, `source ${s} with a null lender`);
    assert.throws(() => SH.encodeExecute(params(s, ZERO)), /needs the lender's address/, `source ${s} with address(0)`);
    assert.throws(() => SH.encodeExecute(params(s, '0x1234')), /needs the lender's address/, `source ${s} with a malformed lender`);
    assert.throws(() => SH.encodeExecute(params(s, POOL, { call: 'execute' })), /must be sent through executeFrom/, `source ${s} recorded as execute`);
  }
  for (const s of [0, 1, 2, 3]) {
    assert.throws(() => SH.encodeExecute(params(s, POOL)), /fixed lender/, `source ${s} with a lender (BadSource on chain)`);
    assert.throws(() => SH.encodeExecute(params(s, ZERO, { call: 'executeFrom' })), /must be sent through execute/, `source ${s} recorded as executeFrom`);
  }
  for (const s of [7, -1, 1.5, 'x']) assert.throws(() => SH.encodeExecute(params(s, POOL)), /not one of ChronosFlashArbV4's lenders/, `source ${s}`);
});

/**
 * A node answering eth_call for the deployed contract by selector: the stand-in for Arbitrum One + the real contract.
 * allowedTokens answers true: the preflight asks it of every kind-3 call (READINESS R-COR-8) and fails closed when it
 * cannot be read; that ChronosFlashArbV4 4.2.0 has it, as V3 3.3.0 does, is unconfirmed from this repository.
 */
function fakeV4Node({ b3Vault = VAULT3, profit = 777n } = {}) {
  const A = require('../lib/encode.cjs').load().iface;
  const calls = [];
  const enc = (I, fn, v) => I.encodeFunctionResult(fn, v);
  const node = {
    calls,
    async getCode() { return '0x6000'; },
    async getBlock() { return { number: 100, timestamp: 1000 }; },
    async estimateGas() { return 300000n; },
    async call(tx) {
      const data = tx.data; calls.push(data.slice(0, 10));
      const sel = data.slice(0, 10);
      const by = (I, fn) => { const f = I.getFunction(fn); return f && f.selector === sel; };
      if (by(SH.IFACE4, 'executeFrom')) return enc(SH.IFACE4, 'executeFrom', [profit]);
      if (by(A, 'execute')) return enc(A, 'execute', [profit]);
      if (by(SH.IFACE4, 'balancerV3Vault')) return enc(SH.IFACE4, 'balancerV3Vault', [b3Vault]);
      for (const [fn, v] of [['paused', [false]], ['operators', [true]], ['maxLoan', [10n ** 30n]], ['POOL', ['0x' + '99'.repeat(20)]], ['MAX_LEGS', [5]], ['VAULT', [ZERO]], ['allowedRouters', [true]], ['allowedTokens', [true]]]) if (by(A, fn)) return enc(A, fn, v);
      throw new Error('fakeV4Node: no answer for ' + sel);
    },
  };
  return node;
}

test('simulate() and preflight() on a per-call source call executeFrom and check that lender, never Aave', async () => {
  const node = fakeV4Node();
  const p = params(5, POOL, { call: 'executeFrom' });
  const sim = await SH.simulate({ provider: node, contract: CONTRACT, executor: EXECUTOR, params: p });
  assert.ok(sim.ok, sim.error);
  assert.strictEqual(sim.profit, 777n);
  assert.strictEqual(sim.data.slice(0, 10), SH.V4_SELECTORS.executeFrom);
  const flash = { provider: 'v3_pool_flash', source: 5, lender: POOL.toLowerCase(), available: '5000000000' };
  let pf = await SH.preflight({ provider: node, contract: CONTRACT, executor: EXECUTOR, params: p, aave: { pool: '0x' + '11'.repeat(20), flashEnabled: false }, flash });
  assert.ok(pf.ok, JSON.stringify(pf.checks.filter((c) => !c.ok)));
  assert.ok(!pf.checks.some((c) => /Aave/.test(c.name)), 'a pool loan is never checked against Aave');
  pf = await SH.preflight({ provider: node, contract: CONTRACT, executor: EXECUTOR, params: p, aave: null, flash: { ...flash, lender: PAIR } });
  assert.ok(!pf.ok && pf.checks.some((c) => !c.ok && /lender the scan chose/.test(c.name)), 'a lender other than the recorded one is refused');
  pf = await SH.preflight({ provider: node, contract: CONTRACT, executor: EXECUTOR, params: params(6, PAIR, { call: 'executeFrom' }), aave: null, flash: { ...flash, source: 6, lender: PAIR } });
  assert.ok(!pf.ok && pf.checks.some((c) => !c.ok && /not a leg/.test(c.name)), 'a pair that is a leg of the route cannot lend to it');
  pf = await SH.preflight({ provider: node, contract: CONTRACT, executor: EXECUTOR, params: p, aave: null, flash: { ...flash, available: '10' } });
  assert.ok(!pf.ok && pf.checks.some((c) => !c.ok && /holds enough/.test(c.name)), 'a lender short of the amount');
  // Balancer V3: only the vault the contract was set to
  const b3 = params(4, VAULT3, { call: 'executeFrom' });
  pf = await SH.preflight({ provider: node, contract: CONTRACT, executor: EXECUTOR, params: b3, aave: null, flash: { source: 4, lender: VAULT3, available: null } });
  assert.ok(pf.ok, JSON.stringify(pf.checks.filter((c) => !c.ok)));
  pf = await SH.preflight({ provider: fakeV4Node({ b3Vault: ZERO }), contract: CONTRACT, executor: EXECUTOR, params: b3, aave: null, flash: { source: 4, lender: VAULT3, available: null } });
  assert.ok(!pf.ok && pf.checks.some((c) => !c.ok && /Balancer V3 vault/.test(c.name)), 'Balancer V3 off on the contract');
  // and a missing lender never reaches the node
  await assert.rejects(SH.preflight({ provider: node, contract: CONTRACT, executor: EXECUTOR, params: params(5), aave: null, flash }), /needs the lender's address/);
  // sources 0–3 still simulate through execute
  const s0 = await SH.simulate({ provider: node, contract: CONTRACT, executor: EXECUTOR, params: params(0, ZERO) });
  assert.ok(s0.ok && s0.data.slice(0, 10) === SH.V4_SELECTORS.execute);
});

test('the key agent signs execute and executeFrom to your contract, and still nothing else', () => {
  const sel = KA.executeSelectors();
  const pol = { contract: CONTRACT, selectors: sel };
  const tx = (data, o = {}) => ({ type: 2, chainId: 42161n, nonce: 0, to: CONTRACT, data, value: 0n, gasLimit: 900000n, maxFeePerGas: 20_000_000n, maxPriorityFeePerGas: 1_000_000n, ...o });
  assert.strictEqual(KA.refuse(tx(SH.encodeExecute(params(5, POOL))), pol), null, 'executeFrom (source 5) is signed');
  assert.strictEqual(KA.refuse(tx(SH.encodeExecute(params(0, ZERO))), pol), null, 'V3/V4 execute (source 0) is signed');
  assert.match(KA.refuse(tx(SH.encodeExecute(params(5, POOL)), { to: '0x' + '99'.repeat(20) }), pol), /only your contract/);
  const other = new ethers.Interface(['function setBalancerV3Vault(address)', 'function withdraw(address,uint256,address)', 'function approve(address,uint256)']);
  for (const [fn, a] of [['setBalancerV3Vault', [VAULT3]], ['withdraw', [USDC, 1n, EXECUTOR]], ['approve', [EXECUTOR, 1n]]]) assert.match(KA.refuse(tx(other.encodeFunctionData(fn, a)), pol), /only the contract's execute/, fn + ' is refused');
});
