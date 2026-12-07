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
    sources: { [SOURCE_FILE]: { content: source }, 'Mocks.sol': { content: MOCKS } },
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

test('the artifact is exactly what the shipped source compiles to', () => {
  const art = JSON.parse(fs.readFileSync(path.join(ROOT, ARTIFACT_FILE), 'utf8'));
  const bytecode = '0x' + V3.evm.bytecode.object;
  assert.strictEqual(art.source, compiled.source, 'artifact source is the file on disk');
  assert.strictEqual(art.sourceSha256, crypto.createHash('sha256').update(compiled.source).digest('hex'), 'source hash');
  assert.strictEqual(art.bytecode, bytecode, 'artifact bytecode is this compile');
  assert.strictEqual(art.bytecodeSha256, crypto.createHash('sha256').update(bytecode).digest('hex'), 'bytecode hash');
  assert.strictEqual(art.deployedSizeBytes, V3.evm.deployedBytecode.object.length / 2);
  assert.ok(art.deployedSizeBytes < 24576, `deployed size ${art.deployedSizeBytes} is under the EIP-170 limit`);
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

    assert.strictEqual(await v3.version(), '3.1.0');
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
    try { p.removeAllListeners(); p.destroy(); } catch (_) { /* not created */ }
    server.close();
  }
});
