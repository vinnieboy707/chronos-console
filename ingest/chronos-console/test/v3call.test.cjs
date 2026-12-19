'use strict';
// The V3 leg encoder, proved against the shipped artifact — and one simulated call end to end.
//
// What this file pins:
//   1. the artifact and lib/encode.cjs agree, and both agree with the Solidity that ships (enum order, leg tuple field
//      order, MAX_LEGS) — the encoder must READ those, not hardcode them;
//   2. every lender maps to its contract Source index, and every malformed route is refused with the contract's reason;
//   3. on a local test EVM the shipped artifact bytecode, deployed as-is, executes a call this encoder built: eth_call
//      returns the contract's own profit, and the same bytes signed and mined produce an ArbitrageV3 event whose
//      routeHash is the one the encoder computed.
// Nothing here touches a real chain and nothing here is a recompile of the contract: the bytecode under test is the
// artifact's own `bytecode`, hash-checked by lib/deploy.loadArtifact inside lib/encode.cjs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');
const evm = require('./evm.cjs');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const ARTIFACT_FILE = path.join(ROOT, 'contracts', 'v3', 'ChronosFlashArbV3.json');
const SOURCE_FILE = path.join(ROOT, 'contracts', 'v3', 'ChronosFlashArbV3.sol');
const ENC = require('../lib/encode.cjs');

const art = JSON.parse(fs.readFileSync(ARTIFACT_FILE, 'utf8'));
const sol = fs.readFileSync(SOURCE_FILE, 'utf8');
const ABI = new ethers.Interface(art.abi);

const U = '0x' + 'a1'.repeat(20);
const W = '0x' + 'b2'.repeat(20);
const R1 = '0x' + 'c3'.repeat(20);
const R2 = '0x' + 'd4'.repeat(20);
const PM = '0x' + 'e5'.repeat(20);
const Z = ethers.ZeroAddress;

const routerRoute = () => ({
  path: [U, W, U],
  markets: [{ id: 'uniswap_v3', kind: 'v3', router: R1, fee: 500 }, { id: 'sushi_v2', kind: 'v2', router: R2, fee: 30 }],
});
const CONTRACT_INFO = { kind: 3, v4: null, factories: {}, curvePools: {} };
const build = (over = {}) => ENC.build({ route: routerRoute(), lender: 'aave_v3', asset: U, amount: 1_000_000n, minProfit: 1n, nowSec: 1_000, contract: CONTRACT_INFO, ...over });

const MOCKS = `
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

contract T {
    string public symbol; uint8 public decimals;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    constructor(string memory s, uint8 d) { symbol = s; decimals = d; }
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address s, uint256 a) external returns (bool) { allowance[msg.sender][s] = a; return true; }
    function transfer(address to, uint256 a) external returns (bool) { require(balanceOf[msg.sender] >= a, 'bal'); balanceOf[msg.sender] -= a; balanceOf[to] += a; return true; }
    function transferFrom(address f, address to, uint256 a) external returns (bool) { require(balanceOf[f] >= a && allowance[f][msg.sender] >= a, 'allow'); allowance[f][msg.sender] -= a; balanceOf[f] -= a; balanceOf[to] += a; return true; }
}

interface IFlash { function executeOperation(address asset, uint256 amount, uint256 premium, address initiator, bytes calldata params) external returns (bool); }

contract Aave {
    function flashLoanSimple(address r, address asset, uint256 amount, bytes calldata p, uint16) external {
        T(asset).transfer(r, amount);
        require(IFlash(r).executeOperation(asset, amount, 0, r, p), 'callback');
        T(asset).transferFrom(r, address(this), amount);
    }
}

contract Router {
    mapping(bytes32 => uint256) public num; mapping(bytes32 => uint256) public den;
    function set(address a, address b, uint256 n, uint256 d) external { num[keccak256(abi.encode(a, b))] = n; den[keccak256(abi.encode(a, b))] = d; }
    // the V3 entry point the contract's UniV3Router leg calls, with the struct exactly as the contract sends it
    struct ExactInputSingleParams {
        address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 deadline;
        uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96;
    }
    function exactInputSingle(ExactInputSingleParams calldata p) external payable returns (uint256 out) {
        bytes32 k = keccak256(abi.encode(p.tokenIn, p.tokenOut));
        out = p.amountIn * num[k] / den[k];
        require(out >= p.amountOutMinimum, 'slippage');
        T(p.tokenIn).transferFrom(msg.sender, address(this), p.amountIn);
        T(p.tokenOut).transfer(p.recipient, out);
    }
    function swapExactTokensForTokens(uint256 amountIn, uint256 minOut, address[] calldata path, address to, uint256) external returns (uint256[] memory amounts) {
        bytes32 k = keccak256(abi.encode(path[0], path[1]));
        uint256 out = amountIn * num[k] / den[k];
        require(out >= minOut, 'slippage');
        T(path[0]).transferFrom(msg.sender, address(this), amountIn);
        T(path[1]).transfer(to, out);
        amounts = new uint256[](2); amounts[0] = amountIn; amounts[1] = out;
    }
}
`;

function compileMocks() {
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: { 'Mocks.sol': { content: MOCKS } },
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  })));
  const errs = (out.errors || []).filter((e) => e.severity === 'error');
  assert.deepStrictEqual(errs.map((e) => e.formattedMessage), [], 'the mocks compile');
  return out.contracts['Mocks.sol'];
}

test('the shipped artifact, the shipped source and the encoder agree on the call the contract takes', () => {
  // read straight from the artifact JSON: this block deliberately does not go through lib/encode.cjs
  const fn = ABI.getFunction('execute');
  assert.ok(fn, 'the artifact has execute');
  assert.strictEqual(
    fn.format('sighash'),
    'execute(uint8,address,uint256,uint256,uint256,(uint8,address,address,uint24,int24,address,uint256)[])',
    'the deployed execute takes a Source, an asset, an amount, a minProfit, a deadline and a Leg[]',
  );
  const legs = fn.inputs[5];
  assert.strictEqual(legs.arrayChildren.type, 'tuple', 'the sixth argument is a struct array');
  assert.deepStrictEqual(
    legs.arrayChildren.components.map((c) => c.name),
    ['dex', 'target', 'tokenOut', 'fee', 'tickSpacing', 'hook', 'minOut'],
    'the Leg field order the artifact was built with',
  );
  assert.deepStrictEqual(legs.arrayChildren.components.map((c) => c.type), ['uint8', 'address', 'address', 'uint24', 'int24', 'address', 'uint256']);

  // the enums come from the Solidity, and the encoder's copy is that same order
  const enumOf = (name) => sol.match(new RegExp(`enum\\s+${name}\\s*\\{([^}]*)\\}`))[1].split(',').map((s) => s.trim());
  const source = enumOf('Source'), dex = enumOf('Dex');
  assert.deepStrictEqual(source, ['AaveV3', 'BalancerV2', 'MorphoBlue', 'UniswapV4'], 'four lenders in this order');
  // 3.3.0: 6 is UniV3RouterLegacy (the same ordinal as ChronosFlashArbV4) and 7 the Curve crypto leg; 0-5 never moved
  assert.deepStrictEqual(dex, ['UniV3Router', 'UniV2Router', 'V3Pool', 'V2Pair', 'CurvePool', 'V4Pool', 'UniV3RouterLegacy', 'CurveCryptoPool'], 'eight DEX kinds in this order');
  assert.strictEqual(Number(sol.match(/MAX_LEGS\s*=\s*(\d+)/)[1]), 5);

  const L = ENC.load();
  assert.deepStrictEqual(L.sources, source, 'the encoder reads Source order from the .sol');
  assert.deepStrictEqual(L.dex, dex, 'the encoder reads Dex order from the .sol');
  assert.deepStrictEqual(L.names, legs.arrayChildren.components.map((c) => c.name), 'and the Leg field order from the artifact');
  assert.strictEqual(L.maxLegs, 5);
  assert.strictEqual(L.tupleType, 'tuple(uint8,address,address,uint24,int24,address,uint256)[]');

  const a = ENC.artifact();
  assert.strictEqual(a.bytecodeSha256, art.bytecodeSha256, 'the encoder names the bytecode that ships');
  assert.strictEqual(a.deployedSizeBytes, art.deployedSizeBytes);
});

test('every lender encodes its own Source index, and the built call decodes back through the artifact', () => {
  const want = { aave_v3: 0, balancer_v2: 1, morpho_blue: 2, v4: 3 };
  for (const [id, index] of Object.entries(want)) {
    const p = build({ lender: id });
    assert.strictEqual(p.source, index, `${id} is Source ${index}`);
    assert.strictEqual(BigInt('0x' + p.data.slice(10, 74)), BigInt(index), 'the first calldata word is the source');
    const back = ABI.decodeFunctionData('execute', p.data);
    assert.strictEqual(Number(back[0]), index);
    assert.strictEqual(String(back[1]).toLowerCase(), U.toLowerCase());
    assert.strictEqual(back[2], 1_000_000n);
    assert.strictEqual(back[3], 1n);
    assert.strictEqual(back[4], 1_120n);
    assert.strictEqual(back[5].length, 2, 'two legs');
    assert.deepStrictEqual(back[5].map((l) => [Number(l.dex), String(l.target).toLowerCase(), String(l.tokenOut).toLowerCase(), Number(l.fee)]),
      [[0, R1.toLowerCase(), W.toLowerCase(), 500], [1, R2.toLowerCase(), U.toLowerCase(), 30]], 'the legs decode to the route');
  }
  assert.strictEqual(ENC.lender('aave_v3').name, 'AaveV3');
  assert.strictEqual(ENC.lender('v4').name, 'UniswapV4');
});

test('a route the contract would reject is refused here, with the contract\'s own reason', () => {
  const refuses = (fn, re) => assert.throws(fn, re);
  refuses(() => build({ lender: 'kraken' }), /unknown lender .*aave_v3, balancer_v2, morpho_blue or v4/);
  refuses(() => build({ route: { path: [U, W], markets: [{ id: 'uni', kind: 'v3', router: R1, fee: 500 }] } }), /2 to 5 .*MAX_LEGS/);
  refuses(() => build({ route: { path: [U, W, W], markets: routerRoute().markets } }), /start and end at the borrowed asset .*BadLegs/);
  refuses(() => build({ minProfit: 0n }), /ZeroMinProfit/);
  refuses(() => build({ amount: 0n }), /LoanNotAllowed/);
  refuses(() => build({ route: { path: [U, W, U], markets: [{ id: 'uni-v4', kind: 'v4', poolManager: PM, tickSpacing: 60, hook: '0x' + '99'.repeat(20) }, routerRoute().markets[1]] }, contract: { kind: 3, v4: PM, factories: {}, curvePools: {} } }), /hook cannot be encoded/);
  refuses(() => build({ route: { path: [U, W, U], markets: [{ id: 'uni-v4', kind: 'v4', poolManager: '0x' + '77'.repeat(20), tickSpacing: 60 }, routerRoute().markets[1]] }, contract: { kind: 3, v4: PM, factories: {}, curvePools: {} } }), /not this contract's V4/);
});

test('end to end: the shipped artifact executes a call this encoder built, simulated and mined', async () => {
  const server = evm.server({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 3 } });
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  let p = null;
  try {
    p = new ethers.JsonRpcProvider(`http://127.0.0.1:${port}`, 42161, { staticNetwork: true, cacheTimeout: -1 });
    const owner = await p.getSigner(0);
    const op = await p.getSigner(1);
    const A_OP = await op.getAddress();

    const mocks = compileMocks();
    const dep = async (key, ...args) => {
      const c = await new ethers.ContractFactory(mocks[key].abi, '0x' + mocks[key].evm.bytecode.object, owner).deploy(...args);
      await c.waitForDeployment();
      return c;
    };
    const tx = async (x) => { const t = await x; await t.wait(); return t; };

    const usdc = await dep('T', 'USDC', 6), weth = await dep('T', 'WETH', 18);
    const aave = await dep('Aave'), r1 = await dep('Router'), r2 = await dep('Router');
    const [UA, WA] = [await usdc.getAddress(), await weth.getAddress()];
    const [R1A, R2A] = [await r1.getAddress(), await r2.getAddress()];

    // the artifact's own bytecode, exactly as shipped (lib/encode.loadArtifact hash-checks it)
    const v3 = await new ethers.ContractFactory(art.abi, art.bytecode, owner).deploy(await aave.getAddress(), Z, Z, Z);
    await v3.waitForDeployment();
    const V = await v3.getAddress();
    // The artifact stores immutables as placeholders; the chain's copy has the constructor's addresses patched in, so
    // the runtime is compared where it cannot differ: its size, and the dispatch prologue ahead of the immutable block.
    const code = String(await p.getCode(V)).toLowerCase();
    const artCode = String(art.deployedBytecode).replace(/^0x/, '').toLowerCase();
    assert.strictEqual((code.length - 2) / 2, art.deployedSizeBytes, 'the chain holds the artifact\'s runtime size');
    assert.ok(code.startsWith('0x' + artCode.slice(0, 512)), 'and its code is the artifact\'s own, not a look-alike');

    const E6 = 10n ** 6n;
    await tx(usdc.mint(await aave.getAddress(), 10_000n * E6));
    await tx(weth.mint(R1A, 10n ** 18n));
    await tx(usdc.mint(R2A, 10_000n * E6));
    await tx(r1.set(UA, WA, 500_000_000n, 1n)); // 1,000 USDC (1e9) -> 0.5 WETH
    await tx(r2.set(WA, UA, 2010n, 10n ** 12n)); // 0.5 WETH -> 1,005 USDC
    await tx(v3.setMaxLoan(UA, 5_000n * E6));
    await tx(v3.setRouter(R1A, true));
    await tx(v3.setRouter(R2A, true));
    await tx(v3.setOperator(A_OP, true));

    const params = ENC.build({
      route: { path: [UA, WA, UA], markets: [{ id: 'uniswap_v3', kind: 'v3', router: R1A, fee: 500 }, { id: 'sushi_v2', kind: 'v2', router: R2A }] },
      lender: 'aave_v3', asset: UA, amount: 1_000n * E6, minProfit: 1n * E6, nowSec: Math.floor(Date.now() / 1000) + 3_600,
    });
    // 3.3.0 (R1): the loan asset and every leg's output must be allowed first, as chronos deploy's plan does with setToken
    const unlisted = await ENC.simulate({ provider: p, contract: V, params, from: A_OP });
    assert.strictEqual(unlisted.ok, false, 'a token nobody allowed is refused');
    assert.match(String(unlisted.error), /TokenNotAllowed/);
    // R-COR-8: the shadow preflight sees the same refusal before any simulation, names it, and gives the setToken fix
    // (the real counterpart of test/preflighttokens.test.cjs's fakeV3TokenNode)
    const SH = require('../lib/shadow.cjs');
    const pfParams = { v: 3, source: 0, lender: Z, call: 'execute', asset: UA, amount: (1_000n * E6).toString(), minProfit: (1n * E6).toString(), deadline: Math.floor(Date.now() / 1000) + 3_600,
      legs: [{ dex: 0, target: R1A, tokenOut: WA, fee: 500, tickSpacing: 0, hook: Z, minOut: '0' }, { dex: 1, target: R2A, tokenOut: UA, fee: 0, tickSpacing: 0, hook: Z, minOut: '0' }] };
    const aaveRead = { pool: await aave.getAddress(), flashEnabled: true, availableLiquidity: null };
    const tokenCheck = (pf) => pf.checks.find((c) => /token allowed/.test(c.name));
    let pf = await SH.preflight({ provider: p, contract: V, executor: A_OP, params: pfParams, aave: aaveRead });
    assert.strictEqual(tokenCheck(pf).ok, false, 'preflight refuses the unlisted tokens');
    assert.match(tokenCheck(pf).fix, /setToken/);
    await tx(v3.setToken(UA, true));
    await tx(v3.setToken(WA, true));
    pf = await SH.preflight({ provider: p, contract: V, executor: A_OP, params: pfParams, aave: aaveRead });
    assert.strictEqual(tokenCheck(pf).ok, true, 'and passes once the owner allowed both');

    const sim = await ENC.simulate({ provider: p, contract: V, params, from: A_OP });
    assert.strictEqual(sim.ok, true, `simulation runs: ${sim.error || ''}`);
    assert.strictEqual(sim.profit, 5n * E6, 'the contract itself measures 5 USDC of profit');
    assert.ok(sim.gas > 0n, 'and the node prices it in gas');

    const sent = await ENC.send({ wallet: op, contract: V, params });
    assert.strictEqual(sent.profit, 5n * E6, 'the mined call paid 5 USDC');
    assert.strictEqual(sent.routeHash, params.routeHash, 'the event names the route this encoder built');
    assert.strictEqual(sent.matchesRoute, true);

    // the same build with a route that does not close is refused before anything could be sent
    assert.throws(() => ENC.build({
      route: { path: [UA, WA, WA], markets: [{ id: 'uniswap_v3', kind: 'v3', router: R1A, fee: 500 }, { id: 'sushi_v2', kind: 'v2', router: R2A }] },
      lender: 'aave_v3', asset: UA, amount: 1_000n * E6, minProfit: 1n * E6,
    }), /start and end at the borrowed asset/);

    // a wallet on another chain is refused before signing
    const stub = { provider: { getNetwork: async () => ({ chainId: 10n }) }, sendTransaction: async () => { throw new Error('must not send'); } };
    await assert.rejects(() => ENC.send({ wallet: stub, contract: V, params }), /not Arbitrum One \(42161\): this encoder sends only where this install trades/);

    const L = ENC.load();
    const legText = params.legs.map((l, i) => `${i + 1}) ${L.dex[l[0]]} ${l[1]} fee ${l[3]} -> ${l[2]} minOut ${l[6]}`).join(' · ');
    console.log(`◆ V3 call end to end · contract ${V} · selector ${params.selector} · ${(params.data.length - 2) / 2} bytes · ${legText} · simulated profit ${sim.profit} (5 USDC) · gas ${sim.gas} · tx ${sent.hash} · routeHash ${params.routeHash}`);
  } finally {
    try { p.removeAllListeners(); p.destroy(); } catch (_) { /* not created */ }
    server.close();
  }
});
