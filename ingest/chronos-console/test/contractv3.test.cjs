// PURPOSE: Contractv3.test module or file in chronos-console.
'use strict';
// ChronosFlashArbV3 — local proof on the local test EVM chain (chain id 42161, shanghai). Test-only stand-ins: a token, an
// Aave-V3-shaped pool, two fixed-rate routers, and a Uniswap-V4-shaped PoolManager that packs BalanceDelta exactly as
// v4-core does (amount0 << 128 | amount1). Nothing here touches a real chain.
//
// Proves: the artifact matches a fresh compile of the shipped source; the deployed size is under the 24,576-byte limit;
// owner-only configuration; operator-only execution; pause by operator/guardian and unpause by owner only; a 2-leg Aave
// execution paying a measured profit; a V4 pool used as a swap venue inside an Aave loan; V4 legs refused under a V4
// loan; bad leg shapes refused; callback spoofing refused; owner multicall; rescueETH; withdraw to the owner.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const solc = require('solc');
const evm = require('./evm.cjs');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const SOURCE_FILE = 'contracts/v3/ChronosFlashArbV3.sol';
const ARTIFACT_FILE = 'contracts/v3/ChronosFlashArbV3.json';
const V33_MOCKS_FILE = 'test/mocks/V33Mocks.sol'; // 3.2.0/3.3.0 stand-ins, paired in test/counterparts.json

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
    function swapExactTokensForTokens(uint256 amountIn, uint256 minOut, address[] calldata path, address to, uint256) external returns (uint256[] memory amounts) {
        bytes32 k = keccak256(abi.encode(path[0], path[1]));
        uint256 out = amountIn * num[k] / den[k];
        require(out >= minOut, 'slippage');
        T(path[0]).transferFrom(msg.sender, address(this), amountIn);
        T(path[1]).transfer(to, out);
        amounts = new uint256[](2); amounts[0] = amountIn; amounts[1] = out;
    }
}

struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }
struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }

contract PM {
    mapping(bytes32 => uint256) public num; mapping(bytes32 => uint256) public den;
    address public unlocker; address public syncTok; uint256 public syncBal;
    function set(address a, address b, uint256 n, uint256 d) external { num[keccak256(abi.encode(a, b))] = n; den[keccak256(abi.encode(a, b))] = d; }
    function seed(address t, uint256 a) external { T(t).transferFrom(msg.sender, address(this), a); }
    function unlock(bytes calldata data) external returns (bytes memory) {
        unlocker = msg.sender;
        bytes memory r = IPM(msg.sender).unlockCallback(data);
        unlocker = address(0);
        return r;
    }
    function swap(PoolKey calldata key, SwapParams calldata p, bytes calldata) external returns (int256) {
        require(msg.sender == unlocker, 'only unlocker');
        uint256 amountIn = uint256(-p.amountSpecified);
        bytes32 k = p.zeroForOne ? keccak256(abi.encode(key.currency0, key.currency1)) : keccak256(abi.encode(key.currency1, key.currency0));
        uint256 out = amountIn * num[k] / den[k];
        int128 d0 = p.zeroForOne ? -int128(int256(amountIn)) : int128(int256(out));
        int128 d1 = p.zeroForOne ? int128(int256(out)) : -int128(int256(amountIn));
        return int256((uint256(uint128(d0)) << 128) | uint128(d1));
    }
    // StateLibrary's read: the executor asks the manager whether the key's id has state before it unlocks. This
    // stand-in has no storage map, so it answers for every id the way an initialized pool would.
    function extsload(bytes32) external pure returns (bytes32) { return bytes32(uint256(1)); }
    function sync(address t) external { require(msg.sender == unlocker, 'only unlocker'); syncTok = t; syncBal = T(t).balanceOf(address(this)); }
    function settle() external payable returns (uint256 paid) {
        require(msg.sender == unlocker && syncTok != address(0), 'only unlocker');
        paid = T(syncTok).balanceOf(address(this)) - syncBal;
        syncTok = address(0);
    }
    function take(address t, address to, uint256 a) external { require(msg.sender == unlocker, 'only unlocker'); T(t).transfer(to, a); }
}

interface IPM { function unlockCallback(bytes calldata data) external returns (bytes memory); }

contract Force {
    constructor() payable {}
    function boom(address payable to) external { selfdestruct(to); }
}
`;

function compile() {
  const source = fs.readFileSync(path.join(ROOT, SOURCE_FILE), 'utf8');
  const input = {
    language: 'Solidity',
    sources: { [SOURCE_FILE]: { content: source }, 'Mocks.sol': { content: MOCKS }, [V33_MOCKS_FILE]: { content: fs.readFileSync(path.join(ROOT, V33_MOCKS_FILE), 'utf8') } },
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter((e) => e.severity === 'error');
  assert.deepStrictEqual(errs.map((e) => e.formattedMessage), [], 'the shipped source compiles');
  return { source, contracts: out.contracts, input };
}

const compiled = compile();
const V3 = compiled.contracts[SOURCE_FILE].ChronosFlashArbV3;
const mocks = compiled.contracts['Mocks.sol'];
const v33 = compiled.contracts[V33_MOCKS_FILE];

test('the artifact is exactly what the shipped source compiles to', () => {
  const art = JSON.parse(fs.readFileSync(path.join(ROOT, ARTIFACT_FILE), 'utf8'));
  const bytecode = '0x' + V3.evm.bytecode.object;
  // The source moved to 3.3.0 on a machine without the compiler; the JSON stays the 3.1.0 build until it is rebuilt.
  // This says so by name instead of failing on a hash: the deploy refuses the same mismatch (lib/artifactsrc.cjs).
  if (art.sourceSha256 !== crypto.createHash('sha256').update(compiled.source).digest('hex')) {
    assert.fail(`${ARTIFACT_FILE} was not built from ${SOURCE_FILE} on disk (it is an older build). Rebuild it: node contracts/v3/build.cjs (needs npm ci), then commit the JSON`);
  }
  assert.strictEqual(art.source, compiled.source, 'artifact source is the file on disk');
  assert.strictEqual(art.sourceSha256, crypto.createHash('sha256').update(compiled.source).digest('hex'), 'source hash');
  assert.strictEqual(art.bytecode, bytecode, 'artifact bytecode is this compile');
  assert.strictEqual(art.bytecodeSha256, crypto.createHash('sha256').update(bytecode).digest('hex'), 'bytecode hash');
  assert.strictEqual(art.deployedSizeBytes, V3.evm.deployedBytecode.object.length / 2);
  assert.ok(art.deployedSizeBytes < 24576, `deployed size ${art.deployedSizeBytes} is under the EIP-170 limit`);
  // the build script that wrote it compiles the same key with the same settings this test does, and says so in the JSON
  const B = require('../contracts/v3/build.cjs');
  assert.strictEqual(B.KEY, SOURCE_FILE, 'contracts/v3/build.cjs compiles the shipped source');
  assert.deepStrictEqual(B.SETTINGS, compiled.input.settings, 'contracts/v3/build.cjs uses the settings this test compiles with');
  assert.deepStrictEqual(art.settings, B.SETTINGS, 'the artifact records the settings it was built with');
  assert.strictEqual(path.resolve(B.OUT), path.join(ROOT, ARTIFACT_FILE), 'and writes the artifact the console loads');
});

test('V3 on a local chain: config, pause, profit, V4 venue, and every guard', async () => {
  const server = evm.server({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 3 } });
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  let p = null;
  try {
    // cacheTimeout -1: the default 250 ms cache served a pre-rescue balance right after the rescue block
    p = new ethers.JsonRpcProvider(`http://127.0.0.1:${port}`, 42161, { staticNetwork: true, cacheTimeout: -1 });
    const owner = await p.getSigner(0);
    const op = await p.getSigner(1);
    const other = await p.getSigner(2);
    const O = await owner.getAddress();
    const A = await op.getAddress();

    const dep = async (key, ...args) => {
      const c = await new ethers.ContractFactory(mocks[key].abi, '0x' + mocks[key].evm.bytecode.object, owner).deploy(...args);
      await c.waitForDeployment();
      return c;
    };
    const tx = async (x) => { const t = await x; await t.wait(); return t; };

    const usdc = await dep('T', 'USDC', 6), weth = await dep('T', 'WETH', 18);
    const aave = await dep('Aave'), r1 = await dep('Router'), r2 = await dep('Router'), pm = await dep('PM');
    const U = await usdc.getAddress(), W = await weth.getAddress(), PMA = await pm.getAddress();
    const v3 = await new ethers.ContractFactory(V3.abi, '0x' + V3.evm.bytecode.object, owner).deploy(await aave.getAddress(), ethers.ZeroAddress, ethers.ZeroAddress, PMA);
    await v3.waitForDeployment();
    const V = await v3.getAddress();
    // the engine must be able to recognise this contract before it can build a V3 leg for it
    const info = await require('../lib/contractinfo.cjs').read(p, V, []);
    assert.strictEqual(info.kind, 3, 'the reader recognises V3 by its version string');
    assert.strictEqual(info.v4, PMA.toLowerCase(), 'and reports the PoolManager a V4 leg must target');
    const z = ethers.ZeroAddress;
    const iface = new ethers.Interface(V3.abi);
    const expectErr = async (promise, name) => {
      try { await promise; } catch (e) {
        const raw = e.data || (e.info && e.info.error && e.info.error.data);
        const data = typeof raw === 'string' ? raw : raw && raw.result;
        const parsed = data ? iface.parseError(data) : null;
        assert.strictEqual(parsed && parsed.name, name, `expected ${name}, got ${e.shortMessage || e.message}`);
        return;
      }
      assert.fail(`expected ${name}, but the call succeeded`);
    };

    assert.strictEqual(await v3.version(), '3.3.0');
    assert.strictEqual(await v3.MAX_LEGS(), 5n);
    assert.strictEqual(await v3.owner(), O);

    // balances for the trade: Aave lends 1,000 USDC; r1 pays 0.5 WETH; r2 pays 1,005 USDC; PM pays 0.5 WETH
    const E = 10n ** 6n;
    await tx(usdc.mint(await aave.getAddress(), 10_000n * E));
    await tx(weth.mint(await r1.getAddress(), 10n ** 18n));
    await tx(usdc.mint(await r2.getAddress(), 10_000n * E));
    await tx(weth.mint(PMA, 10n ** 18n));
    await tx(r1.set(U, W, 500000000n, 1n)); // 1,000 USDC (1e9) -> 0.5 WETH (5e17)
    await tx(r2.set(W, U, 2010n, 10n ** 12n)); // 0.5 WETH -> 1,005 USDC
    await tx(pm.set(U, W, 500000000n, 1n));

    // owner-only configuration
    await expectErr(v3.connect(other).setMaxLoan.staticCall(U, 5_000n * E), 'NotOwner');
    await tx(v3.setMaxLoan(U, 5_000n * E));
    await tx(v3.setRouter(await r1.getAddress(), true));
    await tx(v3.setRouter(await r2.getAddress(), true));
    await tx(v3.setOperator(A, true));
    // R1 (3.2.0): the loan asset and every leg's output must be allowed tokens
    await tx(v3.setToken(U, true));
    await tx(v3.setToken(W, true));

    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const leg = (dex, target, tokenOut, fee = 0, tickSpacing = 0, hook = z, minOut = 0n) => ({ dex, target, tokenOut, fee, tickSpacing, hook, minOut });
    const legs = [leg(1, await r1.getAddress(), W), leg(1, await r2.getAddress(), U)];

    // operator-only execution
    await expectErr(v3.connect(other).execute.staticCall(0, U, 1000n * E, 1n * E, deadline, legs), 'NotOperator');

    // happy path: 1,000 USDC -> 0.5 WETH -> 1,005 USDC, 0 fee, so profit is 5 USDC
    const p1 = await tx(v3.connect(op).execute(0, U, 1000n * E, 1n * E, deadline, legs));
    const rc = await p1.wait();
    const log = rc.logs.map((l) => { try { return iface.parseLog(l); } catch (_) { return null; } }).find((x) => x && x.name === 'ArbitrageV3');
    assert.ok(log, 'the receipt carries ArbitrageV3');
    assert.strictEqual(log.args.profit, 5n * E, 'profit is measured from the balance, net of the 0 fee');
    assert.strictEqual(log.args.routeHash, ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
      ['uint8', 'address', 'uint256', 'uint256', 'uint256', 'tuple(uint8,address,address,uint24,int24,address,uint256)[]'],
      [0, U, 1000n * E, 1n * E, deadline, legs.map((l) => [l.dex, l.target, l.tokenOut, l.fee, l.tickSpacing, l.hook, l.minOut])]
    )), 'routeHash names the exact route');

    // a second run with the wrong token out must revert before any loan
    await expectErr(v3.connect(op).execute.staticCall(0, U, 1000n * E, 1n * E, deadline, [leg(1, await r1.getAddress(), W), leg(1, await r2.getAddress(), W)]), 'BadLegs');
    await expectErr(v3.connect(op).execute.staticCall(0, U, 1000n * E, 1n * E, deadline, [leg(1, await r1.getAddress(), W)]), 'BadLegs');

    // callback spoofing: only the pool may call back, and only under the guard
    await expectErr(v3.executeOperation.staticCall(U, 1n, 0n, V, '0x'), 'BadCaller');

    // a V4 pool as a swap venue inside an Aave loan
    const v4legs = [leg(5, PMA, W, 500, 10), leg(1, await r2.getAddress(), U)];
    const p2 = await tx(v3.connect(op).execute(0, U, 1000n * E, 1n * E, deadline, v4legs));
    const rc2 = await p2.wait();
    const log2 = rc2.logs.map((l) => { try { return iface.parseLog(l); } catch (_) { return null; } }).find((x) => x && x.name === 'ArbitrageV3');
    assert.strictEqual(log2.args.profit, 5n * E, 'the V4 leg paid 0.5 WETH and the route closed at 1,005 USDC');

    // a V4 leg under a V4 loan is refused: unlock() is not reentrant
    await expectErr(v3.connect(op).execute.staticCall(3, U, 1000n * E, 1n * E, deadline, v4legs), 'NestedV4');

    // pause: an operator may stop trading, only the owner may resume it
    await tx(v3.connect(op).pause());
    await expectErr(v3.connect(op).execute.staticCall(0, U, 1000n * E, 1n * E, deadline, legs), 'IsPaused');
    await expectErr(v3.connect(op).unpause.staticCall(), 'NotOwner');
    await tx(v3.unpause());

    // guardian may pause too
    await tx(v3.setGuardian(A));
    await tx(v3.connect(op).pause());
    await tx(v3.unpause());

    // owner multicall batches configuration in one transaction
    await tx(v3.multicall([
      iface.encodeFunctionData('setMaxLoan', [U, 6_000n * E]),
      iface.encodeFunctionData('setRouter', [await r1.getAddress(), true]),
    ]));
    assert.strictEqual(await v3.maxLoan(U), 6_000n * E);

    // forced ETH is recoverable; withdraw always pays the owner
    const force = await dep('Force', { value: 10n ** 15n });
    await tx(force.boom(V));
    assert.strictEqual(await p.getBalance(V), 10n ** 15n);
    const before = await p.getBalance(O);
    await tx(v3.rescueETH());
    assert.strictEqual(await p.getBalance(V), 0n);
    assert.ok((await p.getBalance(O)) > before);

    await expectErr(v3.connect(other).withdraw.staticCall(U, 1n), 'NotOwner');
    const profitNow = await usdc.balanceOf(V);
    assert.ok(profitNow >= 5n * E, 'the contract holds the profit');
    await tx(v3.withdraw(U, profitNow));
    assert.strictEqual(await usdc.balanceOf(V), 0n);
  } finally {
    // closing the provider first stops the polling sockets the JSON-RPC client would otherwise wait on; the server close is not
    // awaited because the bridge can leave its callback pending after the chain is stopped.
    try { p.removeAllListeners(); p.destroy(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not created */ }
    server.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 3.2.0 (R1-R6) and 3.3.0 (C1-C7) guards. Each guard below has a planted bug in test/mutate.cjs that one of these tests
// kills. Stand-ins from test/mocks/V33Mocks.sol are paired with their real systems in test/counterparts.json.
const LEG_TUPLE = 'tuple(uint8,address,address,uint24,int24,address,uint256)[]';

async function onChain(fn) {
  const server = evm.server({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 3 } });
  await new Promise((r) => server.listen(0, r));
  let p = null;
  try {
    p = new ethers.JsonRpcProvider(`http://127.0.0.1:${server.address().port}`, 42161, { staticNetwork: true, cacheTimeout: -1 });
    const owner = await p.getSigner(0), op = await p.getSigner(1), other = await p.getSigner(2);
    const O = await owner.getAddress(), A = await op.getAddress(), X = await other.getAddress();
    const dep = async (c, ...args) => { const k = await new ethers.ContractFactory(c.abi, '0x' + c.evm.bytecode.object, owner).deploy(...args); await k.waitForDeployment(); return k; };
    const tx = async (x) => { const t = await x; await t.wait(); return t; };
    const iface = new ethers.Interface(V3.abi);
    const revertData = (e) => { const raw = e.data || (e.info && e.info.error && e.info.error.data); return typeof raw === 'string' ? raw : raw && raw.result; };
    const expectErr = async (promise, name) => {
      try { await promise; } catch (e) {
        const data = revertData(e); let parsed = null; try { parsed = data ? iface.parseError(data) : null; } catch (_) { parsed = null; }
        assert.strictEqual(parsed && parsed.name, name, `expected ${name}, got ${e.shortMessage || e.message}`);
        return parsed;
      }
      assert.fail(`expected ${name}, but the call succeeded`);
    };
    const expectRevert = async (promise, what) => { try { await promise; } catch (_) { return; } assert.fail(`expected a revert: ${what}`); };
    const E = 10n ** 6n;
    const usdc = await dep(mocks.T, 'USDC', 6), weth = await dep(mocks.T, 'WETH', 18), dai = await dep(mocks.T, 'DAI', 18);
    const U = await usdc.getAddress(), W = await weth.getAddress(), D = await dai.getAddress();
    const z = ethers.ZeroAddress;
    const leg = (dex, target, tokenOut, fee = 0, tickSpacing = 0, hook = z, minOut = 0n) => ({ dex, target, tokenOut, fee, tickSpacing, hook, minOut });
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    // a configured V3 on a given lender (inline Aave by default) and V4 manager; r2 pays 1,005 USDC for 0.5 WETH
    const setup = async ({ pool = null, manager = null } = {}) => {
      const aave = pool || await dep(mocks.Aave);
      const pm = manager || await dep(v33.MockV4SwapManager);
      await tx(usdc.mint(await aave.getAddress(), 10_000n * E));
      const v3 = await new ethers.ContractFactory(V3.abi, '0x' + V3.evm.bytecode.object, owner).deploy(await aave.getAddress(), z, z, await pm.getAddress());
      await v3.waitForDeployment();
      const r2 = await dep(mocks.Router);
      await tx(usdc.mint(await r2.getAddress(), 10_000n * E));
      await tx(r2.set(W, U, 2010n, 10n ** 12n)); // 0.5 WETH -> 1,005 USDC
      await tx(v3.setMaxLoan(U, 5_000n * E));
      await tx(v3.setRouter(await r2.getAddress(), true));
      await tx(v3.setOperator(A, true));
      await tx(v3.setToken(U, true));
      await tx(v3.setToken(W, true));
      return { v3, V: await v3.getAddress(), aave, pm, PMA: await pm.getAddress(), r2, R2: await r2.getAddress() };
    };
    const profitOf = async (t) => {
      const rc = await t.wait();
      const log = rc.logs.map((l) => { try { return iface.parseLog(l); } catch (_) { return null; } }).find((x) => x && x.name === 'ArbitrageV3');
      assert.ok(log, 'the receipt carries ArbitrageV3');
      return log.args.profit;
    };
    await fn({ p, owner, op, other, O, A, X, dep, tx, iface, expectErr, expectRevert, E, usdc, weth, dai, U, W, D, z, leg, deadline, setup, profitOf });
  } finally {
    try { p.removeAllListeners(); p.destroy(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not created */ }
    server.close();
  }
}

test('R1 token allowlist, R4 code check, R6 zero operator: unlisted tokens refused before any loan; setToken is owner-only', async () => {
  await onChain(async ({ other, X, tx, expectErr, E, U, D, W, leg, deadline, setup }) => {
    const { v3 } = await setup();
    const opv = v3.connect(await v3.runner.provider.getSigner(1));
    await tx(v3.setMaxLoan(D, 5_000n * 10n ** 18n));
    // the loan asset itself must be allowed
    await expectErr(opv.execute.staticCall(0, D, 1000n, 1n, deadline, [leg(1, X, U), leg(1, X, D)]), 'TokenNotAllowed');
    // every leg's output must be allowed: U -> D (not allowed) -> U
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n, deadline, [leg(1, X, D), leg(1, X, U)]), 'TokenNotAllowed');
    // owner-only, never zero
    await expectErr(v3.connect(other).setToken.staticCall(D, true), 'NotOwner');
    await expectErr(v3.setToken.staticCall(ethers.ZeroAddress, true), 'ZeroAddress');
    await tx(v3.setToken(D, true));
    assert.strictEqual(await v3.allowedTokens(D), true);
    await tx(v3.setToken(D, false));
    assert.strictEqual(await v3.allowedTokens(D), false);
    // R6: no zero operator
    await expectErr(v3.setOperator.staticCall(ethers.ZeroAddress, true), 'ZeroAddress');
    // R4: a token address without code is refused, not silently "paid" (an EOA answers a call with success and no data)
    await expectErr(v3.withdraw.staticCall(X, 1n), 'TransferFailed');
    void W;
  });
});

test('R2 Aave loans are single-use: a callback carrying another route, or no callback at all, is refused', async () => {
  await onChain(async ({ dep, tx, expectErr, E, U, W, leg, deadline, setup, profitOf, usdc, weth }) => {
    const liar = await dep(v33.MockLyingAave);
    const { v3, R2 } = await setup({ pool: liar });
    const r1 = await dep(mocks.Router);
    await tx(weth.mint(await r1.getAddress(), 10n ** 18n));
    await tx(r1.set(U, W, 500000000n, 1n)); // 1,000 USDC -> 0.5 WETH
    await tx(v3.setRouter(await r1.getAddress(), true));
    const opv = v3.connect(await v3.runner.provider.getSigner(1));
    const legs = [leg(1, await r1.getAddress(), W), leg(1, R2, U)];
    const enc = (minProfit) => ethers.AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256', LEG_TUPLE], [minProfit, deadline, legs.map((l) => [l.dex, l.target, l.tokenOut, l.fee, l.tickSpacing, l.hook, l.minOut])]);
    // mode 1: the pool calls back with params this contract did not send (a different profit floor)
    await tx(liar.setMode(1, enc(2n * E)));
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, legs), 'BadCaller');
    // mode 3: the right loan, but the pool names someone else as its initiator
    await tx(liar.setMode(3, '0x'));
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, legs), 'BadCaller');
    // mode 2: the pool returns without calling back
    await tx(liar.setMode(2, '0x'));
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, legs), 'BadCallback');
    // mode 0: the honest pool; the same route pays 5 USDC
    await tx(liar.setMode(0, '0x'));
    assert.strictEqual(await profitOf(await opv.execute(0, U, 1000n * E, 1n * E, deadline, legs)), 5n * E);
    void usdc;
  });
});

test('R3 a V3 pool is paid in the token recorded when its swap started, never in one its callback data names', async () => {
  await onChain(async ({ dep, tx, E, U, W, D, leg, deadline, setup, profitOf, usdc, weth, dai }) => {
    const { v3, V, R2 } = await setup();
    const factory = await dep(v33.MockPoolFactory);
    const pool = await dep(v33.MockLyingV3Pool, await factory.getAddress(), U, W);
    const PA = await pool.getAddress();
    await tx(factory.setPool(U, W, 500, PA));
    await tx(v3.setFactory(await factory.getAddress(), true, 0));
    await tx(weth.mint(PA, 10n ** 18n));
    await tx(pool.setRate(500000000n, 1n)); // 1,000 USDC -> 0.5 WETH
    await tx(pool.setLie(D));
    await tx(dai.mint(V, 10n ** 24n)); // a token the pool's data names, held here so paying it would not revert by itself
    const opv = v3.connect(await v3.runner.provider.getSigner(1));
    const before = await usdc.balanceOf(PA);
    assert.strictEqual(await profitOf(await opv.execute(0, U, 1000n * E, 1n * E, deadline, [leg(2, PA, W, 500), leg(1, R2, U)])), 5n * E);
    assert.strictEqual(await usdc.balanceOf(PA) - before, 1000n * E, 'the pool was paid in USDC, the token the swap started with');
    assert.strictEqual(await dai.balanceOf(V), 10n ** 24n, 'nothing of the token the callback named left the contract');
  });
});

test('C1/C7 Curve crypto pool (uint256 indexes): trades at the measured output; allowlist, both coin indexes and the minimum are enforced', async () => {
  await onChain(async ({ dep, tx, expectErr, expectRevert, E, U, W, D, leg, deadline, setup, profitOf, usdc, weth }) => {
    const { v3, V, R2 } = await setup();
    const crypto = await dep(v33.MockCurveCryptoPool, [U, W, D]);
    const CA = await crypto.getAddress();
    await tx(crypto.set(0, 1, 500000000n, 1n)); // coin 0 (USDC) -> coin 1 (WETH): 1,000 USDC -> 0.5 WETH
    await tx(weth.mint(CA, 10n ** 18n));
    const opv = v3.connect(await v3.runner.provider.getSigner(1));
    const idx = (i, j) => (i << 8) | j;
    const route = (fee, dex = 7, minOut = 4n * 10n ** 17n) => [leg(dex, CA, W, fee, 0, ethers.ZeroAddress, minOut), leg(1, R2, U)];
    // not allowlisted yet
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(idx(0, 1))), 'PoolNotAllowed');
    await tx(v3.setCurvePool(CA, true));
    // C7: the input index must name the leg's input coin (coin 2 is DAI, not USDC), and the output index its output
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(idx(2, 1))), 'PoolNotAllowed');
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(idx(0, 2))), 'PoolNotAllowed');
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(idx(1, 1))), 'PoolNotAllowed');
    // a crypto pool has no int128 exchange: sent as a stable leg (Dex 4) it reverts
    await expectRevert(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(idx(0, 1), 4)), 'a stable leg on a crypto pool');
    // the crypto leg: uint256 exchange, the leg's minimum handed to the pool, no allowance left behind
    assert.strictEqual(await profitOf(await opv.execute(0, U, 1000n * E, 1n * E, deadline, route(idx(0, 1)))), 5n * E);
    assert.strictEqual(await crypto.lastMinDy(), 4n * 10n ** 17n, 'the pool was given the leg minimum');
    assert.strictEqual(await usdc.allowance(V, CA), 0n, 'no allowance left with the pool');
  });
});

test('C2 V4 hooks: refused unless allowed; an allowed hook is part of the key and its cut is measured; dynamic fee only with an allowed hook; a key that is not a pool is refused', async () => {
  await onChain(async ({ other, X, tx, expectErr, E, U, W, leg, deadline, setup, profitOf, weth }) => {
    const { v3, pm, PMA, R2 } = await setup();
    await tx(pm.set(U, W, 500000000n, 1n));
    // three trades below take up to 0.5 WETH each out of the manager: it holds enough for all three
    await tx(weth.mint(PMA, 2n * 10n ** 18n));
    const [c0, c1] = U.toLowerCase() < W.toLowerCase() ? [U, W] : [W, U];
    const key = (fee, hooks) => ({ currency0: c0, currency1: c1, fee, tickSpacing: 10, hooks });
    const H = X; // any address stands for a hook contract here: the manager stand-in applies the hook's cut itself
    await tx(pm.initPool(key(500, ethers.ZeroAddress)));
    await tx(pm.initPool(key(500, H)));
    await tx(pm.initPool(key(0x800000, H)));
    const opv = v3.connect(await v3.runner.provider.getSigner(1));
    const route = (fee, hook) => [leg(5, PMA, W, fee, 10, hook), leg(1, R2, U)];
    // hookless trades as before
    assert.strictEqual(await profitOf(await opv.execute(0, U, 1000n * E, 1n * E, deadline, route(500, ethers.ZeroAddress))), 5n * E);
    // a key the manager has no state for is refused before unlocking
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(3000, ethers.ZeroAddress)), 'BadPool');
    // a hook nobody allowed
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(500, H)), 'HookNotAllowed');
    // the dynamic-fee flag on a hookless pool
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(0x800000, ethers.ZeroAddress)), 'BadLegs');
    // setHook: owner-only, never zero
    await expectErr(v3.connect(other).setHook.staticCall(H, true), 'NotOwner');
    await expectErr(v3.setHook.staticCall(ethers.ZeroAddress, true), 'ZeroAddress');
    await tx(v3.setHook(H, true));
    // an allowed hook trades through its own key; its 10 bps cut is measured, not assumed
    await tx(pm.setHookCut(10));
    const pr = await profitOf(await opv.execute(0, U, 1000n * E, 1n * E, deadline, route(500, H)));
    assert.strictEqual(await pm.lastHooks(), H, 'the pool key carried the leg hook');
    assert.strictEqual(pr, 1005n * E * 9990n / 10_000n - 1000n * E, 'profit is the measured output after the hook cut');
    // with an allowed hook the dynamic-fee flag is accepted
    await opv.execute(0, U, 1000n * E, 1n * E, deadline, route(0x800000, H)).then((t) => t.wait());
    assert.strictEqual(await pm.lastFee(), 0x800000n);
    // a hook can be taken back
    await tx(v3.setHook(H, false));
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, route(500, H)), 'HookNotAllowed');
  });
});

test('C4 Dex 6 (UniV3RouterLegacy) is the 8-field router call, allowlisted like Dex 0, and leaves no allowance', async () => {
  await onChain(async ({ dep, tx, expectErr, E, U, W, leg, deadline, setup, profitOf, usdc, weth }) => {
    const { v3, V, R2 } = await setup();
    const rv1 = await dep(v33.MockRouterV1);
    const RV = await rv1.getAddress();
    await tx(rv1.set(U, W, 500000000n, 1n));
    await tx(weth.mint(RV, 10n ** 18n));
    const opv = v3.connect(await v3.runner.provider.getSigner(1));
    await expectErr(opv.execute.staticCall(0, U, 1000n * E, 1n * E, deadline, [leg(6, RV, W, 500), leg(1, R2, U)]), 'RouterNotAllowed');
    await tx(v3.setRouter(RV, true));
    assert.strictEqual(await profitOf(await opv.execute(0, U, 1000n * E, 1n * E, deadline, [leg(6, RV, W, 500), leg(1, R2, U)])), 5n * E);
    assert.strictEqual(await profitOf(await opv.execute(0, U, 1000n * E, 1n * E, deadline, [leg(0, RV, W, 500), leg(1, R2, U)])), 5n * E, 'Dex 0 is the same call on this contract');
    assert.strictEqual(await usdc.allowance(V, RV), 0n);
  });
});
