// PURPOSE: Liquidatorv2.test module or file in chronos-console.
'use strict';
// FlashLiquidatorV2 (contracts/liquidator/FlashLiquidatorV2.sol) on the local test EVM chain (chain id 42161). Never
// deployed by this console: no command sends it. Stand-ins from test/mocks/V33Mocks.sol (an Aave V3 pool that lends and
// liquidates, its oracle, SwapRouter02, and an Aave pool that lies about its callback) are paired with their real
// systems in test/counterparts.json; lib/realcheck.cjs `liquidator-v2-real` reads the real ones.
//
// Proves every guard has a test that fails without it (planted bugs in test/mutate.cjs): Aave V3 is the lender and its
// callback is bound to the loan this contract opened; Balancer is off unless wired and enabled; two-step ownership;
// operator and owner are two keys; rescueToken pays the owner only; the swap path is allowlisted and runs from the
// collateral to the debt asset; the collateral is never sold below its oracle value less the owner's deviation, both as
// the router's minimum and on the measured output; repayment and the profit floor are measured.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');
const evm = require('./evm.cjs');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const SOURCE_FILE = 'contracts/liquidator/FlashLiquidatorV2.sol';
const V33_MOCKS_FILE = 'test/mocks/V33Mocks.sol';
// the same test-only token contract/v3's test uses (mint, approve, transfer, transferFrom, decimals)
const TOKEN = `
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
`;

const SETTINGS = { optimizer: { enabled: true, runs: 200 }, viaIR: false, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } };
function compile() {
  const input = {
    language: 'Solidity',
    sources: {
      [SOURCE_FILE]: { content: fs.readFileSync(path.join(ROOT, SOURCE_FILE), 'utf8') },
      [V33_MOCKS_FILE]: { content: fs.readFileSync(path.join(ROOT, V33_MOCKS_FILE), 'utf8') },
      'Token.sol': { content: TOKEN },
    },
    settings: SETTINGS,
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter((e) => e.severity === 'error');
  assert.deepStrictEqual(errs.map((e) => e.formattedMessage), [], 'the liquidator source compiles');
  return out.contracts;
}
const C = compile();
const LIQ = C[SOURCE_FILE].FlashLiquidatorV2;
const M = C[V33_MOCKS_FILE];
const TK = C['Token.sol'].T;

test('the liquidator fits the EIP-170 limit and its shipped artifact is a build of this source', () => {
  const size = LIQ.evm.deployedBytecode.object.length / 2;
  assert.ok(size < 24576, `deployed size ${size} is under 24,576 bytes`);
  const art = path.join(ROOT, 'contracts', 'liquidator', 'FlashLiquidatorV2.json');
  // the artifact is sealed and shipped (lib/integrity.cjs): it must be here, and it must be this compile, byte for byte
  assert.ok(fs.existsSync(art), 'contracts/liquidator/FlashLiquidatorV2.json is missing: node contracts/liquidator/build.cjs (needs npm ci)');
  const a = JSON.parse(fs.readFileSync(art, 'utf8'));
  const H = (s) => require('node:crypto').createHash('sha256').update(s).digest('hex');
  const source = fs.readFileSync(path.join(ROOT, SOURCE_FILE), 'utf8');
  assert.strictEqual(a.sourceSha256, H(source), 'contracts/liquidator/FlashLiquidatorV2.json is stale: node contracts/liquidator/build.cjs (needs npm ci)');
  assert.strictEqual(a.source, source, 'the artifact carries the source on disk');
  assert.strictEqual(a.bytecode, '0x' + LIQ.evm.bytecode.object, 'the artifact bytecode is this compile');
  assert.strictEqual(a.bytecodeSha256, H(a.bytecode), 'bytecode hash');
  assert.strictEqual(a.deployedSizeBytes, size);
  // the build script that wrote it compiles the same key with the same settings this test does
  const B = require('../contracts/liquidator/build.cjs');
  assert.strictEqual(B.KEY, SOURCE_FILE, 'contracts/liquidator/build.cjs compiles the shipped source');
  assert.deepStrictEqual(B.SETTINGS, SETTINGS, 'contracts/liquidator/build.cjs uses the settings this test compiles with');
  assert.deepStrictEqual(a.settings, B.SETTINGS, 'the artifact records the settings it was built with');
  assert.strictEqual(path.resolve(B.OUT), art, 'and writes the artifact this test reads');
});

async function onChain(fn) {
  const server = evm.server({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 4 } });
  await new Promise((r) => server.listen(0, r));
  let p = null;
  try {
    p = new ethers.JsonRpcProvider(`http://127.0.0.1:${server.address().port}`, 42161, { staticNetwork: true, cacheTimeout: -1 });
    const owner = await p.getSigner(0), op = await p.getSigner(1), other = await p.getSigner(2), next = await p.getSigner(3);
    const [O, A, X, N] = await Promise.all([owner, op, other, next].map((s) => s.getAddress()));
    const dep = async (c, ...args) => { const k = await new ethers.ContractFactory(c.abi, '0x' + c.evm.bytecode.object, owner).deploy(...args); await k.waitForDeployment(); return k; };
    const tx = async (x) => { const t = await x; await t.wait(); return t; };
    const iface = new ethers.Interface(LIQ.abi);
    const expectErr = async (promise, name) => {
      try { await promise; } catch (e) {
        const raw = e.data || (e.info && e.info.error && e.info.error.data);
        const data = typeof raw === 'string' ? raw : raw && raw.result;
        let parsed = null; try { parsed = data ? iface.parseError(data) : null; } catch (_) { parsed = null; }
        assert.strictEqual(parsed && parsed.name, name, `expected ${name}, got ${e.shortMessage || e.message}`);
        return parsed;
      }
      assert.fail(`expected ${name}, but the call succeeded`);
    };
    const E = 10n ** 6n, WAD = 10n ** 18n;
    const usdc = await dep(TK, 'USDC', 6), weth = await dep(TK, 'WETH', 18), dai = await dep(TK, 'DAI', 18);
    const [U, W, D] = await Promise.all([usdc, weth, dai].map((t) => t.getAddress()));
    const pool = await dep(M.MockLiqPool), oracle = await dep(M.MockAaveOracle), router = await dep(M.MockSwapRouter02);
    const [PL, OR, RT] = await Promise.all([pool, oracle, router].map((c) => c.getAddress()));
    await tx(usdc.mint(PL, 10_000n * E)); await tx(weth.mint(PL, 10n * WAD)); await tx(usdc.mint(RT, 10_000n * E));
    await tx(pool.setPremium(5)); // 0.05 %
    await tx(pool.setLiq(ethers.MaxUint256, 525_000_000n, 1n)); // 1,000 USDC repaid -> 0.525 WETH seized (oracle + 5 % bonus)
    await tx(oracle.setPrice(U, 100_000_000n)); await tx(oracle.setPrice(W, 2000n * 100_000_000n)); await tx(oracle.setPrice(D, 100_000_000n));
    await tx(router.set(W, U, 2000n * E, WAD)); // 1 WETH -> 2,000 USDC, the oracle price
    const LF = new ethers.ContractFactory(LIQ.abi, '0x' + LIQ.evm.bytecode.object, owner);
    const deployLiq = async (o = {}) => {
      const a = { owner: O, operator: A, vault: ethers.ZeroAddress, pool: PL, router: RT, oracle: OR, minProfitBps: 50n, maxDeviationBps: 300n, ...o };
      const c = await LF.deploy(a.owner, a.operator, a.vault, a.pool, a.router, a.oracle, a.minProfitBps, a.maxDeviationBps);
      await c.waitForDeployment(); return c;
    };
    const liq = await deployLiq();
    const L = await liq.getAddress();
    const pathOf = (a, b, fee = 500) => ethers.solidityPacked(['address', 'uint24', 'address'], [a, fee, b]);
    const P = pathOf(W, U);
    await tx(liq.setPathAllowed(P, true));
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const params = (o = {}) => ({ collateralAsset: W, debtAsset: U, user: X, debtToCover: 1000n * E, swapPath: P, deadline, ...o });
    await fn({ p, owner, op, other, next, O, A, X, N, dep, tx, iface, expectErr, E, WAD, usdc, weth, dai, U, W, D, pool, oracle, router, PL, OR, RT, LF, deployLiq, liq, L, pathOf, P, deadline, params });
  } finally {
    try { p.removeAllListeners(); p.destroy(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not created */ }
    server.close();
  }
}

test('L1/L2 an Aave-funded liquidation: profit to the owner, the router told the oracle bound, nothing left approved or pending', async () => {
  await onChain(async ({ op, O, liq, L, tx, iface, usdc, weth, router, pool, PL, RT, E, params, X }) => {
    const before = await usdc.balanceOf(O);
    const t = await tx(liq.connect(op).liquidate(params()));
    const rc = await t.wait();
    const ev = rc.logs.map((l) => { try { return iface.parseLog(l); } catch (_) { return null; } }).find((x) => x && x.name === 'Liquidated');
    assert.ok(ev, 'the receipt carries Liquidated');
    // seized 0.525 WETH -> 1,050 USDC; owed 1,000.5 (5 bps premium); profit 49.5 USDC
    assert.strictEqual(ev.args.debtCovered, 1000n * E);
    assert.strictEqual(ev.args.collateralSeized, 525n * 10n ** 15n);
    assert.strictEqual(ev.args.flashFee, 500_000n);
    assert.strictEqual(ev.args.profit, 49_500_000n);
    assert.strictEqual(await usdc.balanceOf(O) - before, 49_500_000n, 'the profit went to the owner');
    // the router was told max(need, oracle bound): 1,050 USDC at the oracle less 3 % = 1,018.5 USDC (need was 1,005.5)
    assert.strictEqual(await router.lastMinOut(), 1_018_500_000n);
    assert.strictEqual(await pool.lastUser(), X);
    assert.strictEqual(await usdc.balanceOf(L), 0n); assert.strictEqual(await weth.balanceOf(L), 0n);
    assert.strictEqual(await usdc.allowance(L, PL), 0n, 'nothing approved to the pool after it pulled its repayment');
    assert.strictEqual(await weth.allowance(L, RT), 0n, 'nothing approved to the router');
    assert.strictEqual(await liq.pending(), ethers.ZeroHash);
    // the oracle floor itself: 1 WETH at 2,000 USDC less 3 %
    assert.strictEqual(await liq.oracleFloor(await weth.getAddress(), await usdc.getAddress(), 10n ** 18n), 1940n * E);
  });
});

test('L1 capped repay: unspent loan counts towards repayment; a liquidation that seizes nothing is refused', async () => {
  await onChain(async ({ op, O, liq, tx, usdc, pool, E, params, expectErr }) => {
    await tx(pool.setLiq(600n * E, 525_000_000n, 1n)); // the pool repays only 600 USDC of debt: 0.315 WETH seized
    const before = await usdc.balanceOf(O);
    await tx(liq.connect(op).liquidate(params()));
    // available = 400 unspent + 630 from the swap = 1,030; owed 1,000.5 -> 29.5 USDC
    assert.strictEqual(await usdc.balanceOf(O) - before, 29_500_000n);
    await tx(pool.setLiq(ethers.MaxUint256, 0n, 1n));
    await expectErr(liq.connect(op).liquidate.staticCall(params()), 'NothingSeized');
  });
});

test('L2/L11 the oracle bound: refused on a zero price, enforced on the measured output; repayment and the profit floor are measured', async () => {
  await onChain(async ({ op, liq, tx, oracle, router, W, U, E, WAD, params, expectErr }) => {
    await tx(router.setLie(true)); // a swap target that ignores its minimum: only the liquidator's own checks remain
    await tx(router.set(W, U, 1010n * E * WAD / (525n * 10n ** 15n), WAD)); // 0.525 WETH -> 1,010 USDC, under the 1,018.5 bound
    await expectErr(liq.connect(op).liquidate.staticCall(params()), 'SwapBelowBound');
    await tx(liq.setMaxDeviationBps(5000)); // bound now 525 USDC: the measured repayment checks decide
    await tx(router.set(W, U, 1003n * E * WAD / (525n * 10n ** 15n), WAD)); // 1,003: repays 1,000.5 but misses the 1,005.5 floor
    await expectErr(liq.connect(op).liquidate.staticCall(params()), 'NotProfitable');
    await tx(router.set(W, U, 990n * E * WAD / (525n * 10n ** 15n), WAD)); // 990: cannot even repay
    await expectErr(liq.connect(op).liquidate.staticCall(params()), 'RepayShortfall');
    await tx(oracle.setPrice(W, 0n));
    await expectErr(liq.oracleFloor.staticCall(W, U, WAD), 'BadPrice');
  });
});

test('L1 the Aave callback is bound to the loan this contract opened; Balancer is off unless wired and enabled', async () => {
  await onChain(async ({ op, other, liq, L, U, tx, dep, deployLiq, pool, params, expectErr, E, usdc }) => {
    // a direct call, and a loan someone else opened with this contract as receiver (Aave passes that caller as initiator)
    await expectErr(liq.connect(other).executeOperation.staticCall(U, 1n, 0n, L, '0x'), 'NotPool');
    await expectErr(pool.connect(other).flashLoanSimple.staticCall(L, U, 1n * E, ethers.AbiCoder.defaultAbiCoder().encode(['uint256'], [1n]), 0), 'NotPending');
    await expectErr(liq.connect(other).receiveFlashLoan.staticCall([U], [1n], [0n], '0x'), 'NotVault');
    // a pool that calls back with other params, or never calls back
    const liar = await dep(M.MockLyingAave);
    await tx(usdc.mint(await liar.getAddress(), 10_000n * E));
    const lq = await deployLiq({ pool: await liar.getAddress() });
    await tx(lq.setPathAllowed(params().swapPath, true));
    await tx(liar.setMode(3, '0x')); // the right loan, but the pool names itself as the initiator
    await expectErr(lq.connect(op).liquidate.staticCall(params()), 'NotPending');
    await tx(liar.setMode(1, ethers.AbiCoder.defaultAbiCoder().encode(['tuple(address,address,address,uint256,bytes,uint256)'], [[params().collateralAsset, U, params().user, 1n, params().swapPath, params().deadline]])));
    await expectErr(lq.connect(op).liquidate.staticCall(params()), 'NotPending');
    await tx(liar.setMode(2, '0x'));
    await expectErr(lq.connect(op).liquidate.staticCall(params()), 'NotPending');
    // Balancer: no vault wired, so it can be neither used nor enabled
    await expectErr(liq.connect(op).liquidateWithBalancer.staticCall(params()), 'BalancerDisabled');
    await expectErr(liq.setBalancerEnabled.staticCall(true), 'BalancerDisabled');
  });
});

test('L3/L6 two keys: two-step ownership, never the operator as owner, operator checks, revoke', async () => {
  await onChain(async ({ op, other, next, O, A, X, N, liq, tx, params, expectErr, LF }) => {
    // constructor refusals
    const z = ethers.ZeroAddress; const R = (await liq.router()), PO = await liq.pool(), OR = await liq.oracle();
    await expectErr(LF.deploy(z, A, z, PO, R, OR, 50, 300), 'ZeroAddress');
    await expectErr(LF.deploy(O, O, z, PO, R, OR, 50, 300), 'BadRoles');
    await expectErr(LF.deploy(O, A, z, z, R, OR, 50, 300), 'ZeroAddress');
    await expectErr(LF.deploy(O, A, z, PO, R, z, 50, 300), 'ZeroAddress');
    await expectErr(LF.deploy(O, A, z, PO, R, OR, 10_001, 300), 'BadBps');
    await expectErr(LF.deploy(O, A, z, PO, R, OR, 50, 0), 'BadBps');
    await expectErr(LF.deploy(O, A, z, PO, R, OR, 50, 5001), 'BadBps');
    // only the operator or the owner may liquidate
    await expectErr(liq.connect(other).liquidate.staticCall(params()), 'NotOperator');
    // setOperator: owner-only, never zero, never the owner
    await expectErr(liq.connect(other).setOperator.staticCall(X), 'NotOwner');
    await expectErr(liq.setOperator.staticCall(z), 'ZeroAddress');
    await expectErr(liq.setOperator.staticCall(O), 'BadRoles');
    // two-step ownership, never to the operator
    await expectErr(liq.connect(other).transferOwnership.staticCall(N), 'NotOwner');
    await expectErr(liq.transferOwnership.staticCall(A), 'BadRoles');
    await tx(liq.transferOwnership(N));
    assert.strictEqual(await liq.owner(), O, 'nothing moves until the new owner accepts');
    await expectErr(liq.setOperator.staticCall(N), 'BadRoles'); // the pending owner cannot be made the operator
    await expectErr(liq.connect(other).acceptOwnership.staticCall(), 'NotPendingOwner');
    await tx(liq.connect(next).acceptOwnership());
    assert.strictEqual(await liq.owner(), N);
    assert.strictEqual(await liq.pendingOwner(), z);
    await expectErr(liq.setPaused.staticCall(true), 'NotOwner'); // the old owner is no one now
    // revoke: the operator may no longer liquidate
    await tx(liq.connect(next).revokeOperator());
    await expectErr(liq.connect(op).liquidate.staticCall(params()), 'NotOperator');
  });
});

test('L5/L7 rescueToken pays the owner only and refuses an address without code; owner-only settings stay in bounds', async () => {
  await onChain(async ({ other, O, X, liq, L, tx, usdc, E, expectErr }) => {
    await tx(usdc.mint(L, 7n * E));
    await expectErr(liq.connect(other).rescueToken.staticCall(await usdc.getAddress(), 7n * E), 'NotOwner');
    const before = await usdc.balanceOf(O);
    await tx(liq.rescueToken(await usdc.getAddress(), 7n * E));
    assert.strictEqual(await usdc.balanceOf(O) - before, 7n * E);
    await expectErr(liq.rescueToken.staticCall(X, 1n), 'NoCode');
    await expectErr(liq.setMaxDeviationBps.staticCall(0), 'BadBps');
    await expectErr(liq.setMaxDeviationBps.staticCall(5001), 'BadBps');
    await expectErr(liq.setMinProfitBps.staticCall(10_001), 'BadBps');
    await expectErr(liq.connect(other).setMinProfitBps.staticCall(1), 'NotOwner');
    await expectErr(liq.connect(other).setPathAllowed.staticCall('0x', true), 'NotOwner');
  });
});

test('L8/L9 the route is refused before any loan: wrong pair, same asset, malformed or unlisted path, zero debt or user, pause, deadline', async () => {
  await onChain(async ({ op, liq, tx, D, U, W, pathOf, params, expectErr }) => {
    const opl = liq.connect(op);
    const DU = pathOf(D, U); await tx(liq.setPathAllowed(DU, true)); // allowed, but for another pair
    await expectErr(opl.liquidate.staticCall(params({ swapPath: DU })), 'BadRoute');
    await expectErr(opl.liquidate.staticCall(params({ swapPath: pathOf(W, D) })), 'BadRoute');
    await expectErr(opl.liquidate.staticCall(params({ collateralAsset: U, swapPath: pathOf(U, U) })), 'BadRoute');
    await expectErr(opl.liquidate.staticCall(params({ swapPath: pathOf(W, U) + '00' })), 'BadRoute');
    // right ends, wrong length: one stray byte between the fee and the debt asset
    await expectErr(opl.liquidate.staticCall(params({ swapPath: ethers.concat([W, '0x0001f4', '0x00', U]) })), 'BadRoute');
    await expectErr(opl.liquidate.staticCall(params({ swapPath: W })), 'BadRoute');
    await expectErr(opl.liquidate.staticCall(params({ swapPath: '0x1234' })), 'BadRoute'); // shorter than one address
    await expectErr(opl.liquidate.staticCall(params({ debtToCover: 0n })), 'BadRoute');
    await expectErr(opl.liquidate.staticCall(params({ user: ethers.ZeroAddress })), 'BadRoute');
    await expectErr(opl.liquidate.staticCall(params({ swapPath: pathOf(W, U, 3000) })), 'PathNotAllowed');
    await expectErr(opl.liquidate.staticCall(params({ deadline: 1n })), 'DeadlineExpired');
    await tx(liq.setPaused(true));
    await expectErr(opl.liquidate.staticCall(params()), 'Paused');
  });
});
