// SPDX-License-Identifier: MIT
// PURPOSE: Solidity source V33 Mocks for chronos-console.
pragma solidity 0.8.24;

// Test-only stand-ins for contract v3 3.3.0 (test/contractv3.test.cjs) and FlashLiquidatorV2 (test/liquidatorv2.test.cjs).
// Each is paired with the real system it imitates in test/counterparts.json, and lib/realcheck.cjs (chronos verify-real)
// runs the matching read-only check against that real system. Nothing here touches a real chain.

interface IERC20Min {
    function balanceOf(address a) external view returns (uint256);
    function transfer(address to, uint256 a) external returns (bool);
    function transferFrom(address f, address to, uint256 a) external returns (bool);
}

struct PoolKeyM { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }
struct SwapParamsM { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }

interface IUnlockCb { function unlockCallback(bytes calldata data) external returns (bytes memory); }
interface IV3Cb { function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata data) external; }
interface IAaveCb { function executeOperation(address asset, uint256 amount, uint256 premium, address initiator, bytes calldata params) external returns (bool); }

/// Curve Twocrypto-NG / Tricrypto-NG: uint256 indexes, exchange without a return value (as Curve Router NG declares it).
/// Fixed rate num/den per (i, j); refuses the stable int128 signature by not having it.
contract MockCurveCryptoPool {
    address[] public coinList;
    mapping(bytes32 => uint256) public num;
    mapping(bytes32 => uint256) public den;
    uint256 public lastMinDy;
    constructor(address[] memory c) { coinList = c; }
    function coins(uint256 i) external view returns (address) { return coinList[i]; }
    function set(uint256 i, uint256 j, uint256 n, uint256 d) external { num[keccak256(abi.encode(i, j))] = n; den[keccak256(abi.encode(i, j))] = d; }
    function get_dy(uint256 i, uint256 j, uint256 dx) public view returns (uint256) { bytes32 k = keccak256(abi.encode(i, j)); return dx * num[k] / den[k]; }
    function exchange(uint256 i, uint256 j, uint256 dx, uint256 minDy) external {
        uint256 dy = get_dy(i, j, dx);
        require(dy >= minDy, "slippage");
        lastMinDy = minDy;
        require(IERC20Min(coinList[i]).transferFrom(msg.sender, address(this), dx), "pull");
        require(IERC20Min(coinList[j]).transfer(msg.sender, dy), "pay");
    }
}

/// Uniswap V4 PoolManager: unlock / swap / sync / settle / take, and extsload that answers only for keys initialised
/// here (slot keccak256(abi.encode(PoolId, 6)), StateLibrary.POOLS_SLOT). A key with a hook pays `hookCutBps` less
/// output, the way a hook's returned delta would; the last key's hook is recorded.
contract MockV4SwapManager {
    mapping(bytes32 => uint256) public num;
    mapping(bytes32 => uint256) public den;
    mapping(bytes32 => bytes32) internal slots;
    address public unlocker; address public syncTok; uint256 public syncBal;
    address public lastHooks; uint24 public lastFee;
    uint256 public hookCutBps;
    function set(address a, address b, uint256 n, uint256 d) external { num[keccak256(abi.encode(a, b))] = n; den[keccak256(abi.encode(a, b))] = d; }
    function setHookCut(uint256 bps) external { hookCutBps = bps; }
    function initPool(PoolKeyM calldata key) external {
        bytes32 id = keccak256(abi.encode(key));
        slots[keccak256(abi.encode(id, uint256(6)))] = bytes32(uint256(79228162514264337593543950336)); // sqrtPriceX96 = 2^96
    }
    function extsload(bytes32 slot) external view returns (bytes32) { return slots[slot]; }
    function unlock(bytes calldata data) external returns (bytes memory) {
        unlocker = msg.sender;
        bytes memory r = IUnlockCb(msg.sender).unlockCallback(data);
        unlocker = address(0);
        return r;
    }
    function swap(PoolKeyM calldata key, SwapParamsM calldata p, bytes calldata) external returns (int256) {
        require(msg.sender == unlocker, "only unlocker");
        lastHooks = key.hooks; lastFee = key.fee;
        uint256 amountIn = uint256(-p.amountSpecified);
        bytes32 k = p.zeroForOne ? keccak256(abi.encode(key.currency0, key.currency1)) : keccak256(abi.encode(key.currency1, key.currency0));
        uint256 out = amountIn * num[k] / den[k];
        if (key.hooks != address(0)) out = out * (10_000 - hookCutBps) / 10_000;
        int128 d0 = p.zeroForOne ? -int128(int256(amountIn)) : int128(int256(out));
        int128 d1 = p.zeroForOne ? int128(int256(out)) : -int128(int256(amountIn));
        return int256((uint256(uint128(d0)) << 128) | uint128(d1));
    }
    function sync(address t) external { require(msg.sender == unlocker, "only unlocker"); syncTok = t; syncBal = IERC20Min(t).balanceOf(address(this)); }
    function settle() external payable returns (uint256 paid) {
        require(msg.sender == unlocker && syncTok != address(0), "only unlocker");
        paid = IERC20Min(syncTok).balanceOf(address(this)) - syncBal;
        syncTok = address(0);
    }
    function take(address t, address to, uint256 a) external { require(msg.sender == unlocker, "only unlocker"); require(IERC20Min(t).transfer(to, a), "take"); }
}

/// SwapRouter V1 and its forks (PancakeSwap V3): exactInputSingle with the 8-field struct that carries a deadline.
contract MockRouterV1 {
    struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }
    mapping(bytes32 => uint256) public num;
    mapping(bytes32 => uint256) public den;
    function set(address a, address b, uint256 n, uint256 d) external { num[keccak256(abi.encode(a, b))] = n; den[keccak256(abi.encode(a, b))] = d; }
    function exactInputSingle(ExactInputSingleParams calldata p) external payable returns (uint256 out) {
        require(block.timestamp <= p.deadline, "expired");
        bytes32 k = keccak256(abi.encode(p.tokenIn, p.tokenOut));
        out = p.amountIn * num[k] / den[k];
        require(out >= p.amountOutMinimum, "slippage");
        require(IERC20Min(p.tokenIn).transferFrom(msg.sender, address(this), p.amountIn), "pull");
        require(IERC20Min(p.tokenOut).transfer(p.recipient, out), "pay");
    }
}

/// Uniswap V3 factory: getPool(tokenA, tokenB, fee) in either token order.
contract MockPoolFactory {
    mapping(bytes32 => address) internal pools;
    function setPool(address a, address b, uint24 fee, address pool) external {
        pools[keccak256(abi.encode(a, b, fee))] = pool; pools[keccak256(abi.encode(b, a, fee))] = pool;
    }
    function getPool(address a, address b, uint24 fee) external view returns (address) { return pools[keccak256(abi.encode(a, b, fee))]; }
}

/// Uniswap V3 pool (attack stand-in for R3): pays the output first, then calls back with data that NAMES ANOTHER TOKEN,
/// and, like the real pool, requires its own input balance to have grown by what it asked for ("IIA").
contract MockLyingV3Pool {
    address public factory; address public token0; address public token1; address public lie;
    uint256 public num; uint256 public den;
    constructor(address f, address a, address b) { factory = f; (token0, token1) = a < b ? (a, b) : (b, a); }
    function setRate(uint256 n, uint256 d) external { num = n; den = d; }
    function setLie(address t) external { lie = t; }
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata) external returns (int256 a0, int256 a1) {
        uint256 amountIn = uint256(amountSpecified);
        uint256 out = amountIn * num / den;
        (address tin, address tout) = zeroForOne ? (token0, token1) : (token1, token0);
        require(IERC20Min(tout).transfer(recipient, out), "pay");
        (a0, a1) = zeroForOne ? (int256(amountIn), -int256(out)) : (-int256(out), int256(amountIn));
        uint256 before = IERC20Min(tin).balanceOf(address(this));
        IV3Cb(msg.sender).uniswapV3SwapCallback(a0, a1, abi.encode(lie));
        require(IERC20Min(tin).balanceOf(address(this)) >= before + amountIn, "IIA");
    }
}

/// Aave V3 Pool (attack stand-in for R2): in mode 1 it calls back with params other than the loan's (`alt`); in mode 2
/// it never calls back; in mode 3 it names itself as the initiator. Mode 0 behaves like the real pool: one callback with
/// the loan it was asked for and the caller as initiator, premium 0.
contract MockLyingAave {
    uint8 public mode; bytes public alt;
    function setMode(uint8 m, bytes calldata a) external { mode = m; alt = a; }
    function flashLoanSimple(address r, address asset, uint256 amount, bytes calldata p, uint16) external {
        if (mode == 2) return;
        require(IERC20Min(asset).transfer(r, amount), "lend");
        bytes memory q = p;
        if (mode == 1) q = alt;
        require(IAaveCb(r).executeOperation(asset, amount, 0, mode == 3 ? address(this) : msg.sender, q), "callback");
        require(IERC20Min(asset).transferFrom(r, address(this), amount), "repay");
    }
}

/// Aave V3 Pool for liquidations: flashLoanSimple (premium in bps, initiator = msg.sender exactly as Aave passes it)
/// and liquidationCall, which pulls at most `closeCap` of the debt and pays collateral at collNum/collDen per debt unit
/// (the oracle rate plus the liquidation bonus, set by the test).
contract MockLiqPool {
    uint256 public premiumBps; uint256 public closeCap = type(uint256).max; uint256 public collNum; uint256 public collDen = 1;
    address public lastUser;
    function setPremium(uint256 bps) external { premiumBps = bps; }
    function setLiq(uint256 cap, uint256 n, uint256 d) external { closeCap = cap; collNum = n; collDen = d; }
    function flashLoanSimple(address r, address asset, uint256 amount, bytes calldata p, uint16) external {
        uint256 premium = amount * premiumBps / 10_000;
        require(IERC20Min(asset).transfer(r, amount), "lend");
        require(IAaveCb(r).executeOperation(asset, amount, premium, msg.sender, p), "callback");
        require(IERC20Min(asset).transferFrom(r, address(this), amount + premium), "repay");
    }
    function liquidationCall(address collateral, address debt, address user, uint256 debtToCover, bool) external {
        uint256 take = debtToCover < closeCap ? debtToCover : closeCap;
        lastUser = user;
        require(IERC20Min(debt).transferFrom(msg.sender, address(this), take), "pull debt");
        require(IERC20Min(collateral).transfer(msg.sender, take * collNum / collDen), "pay collateral");
    }
}

/// AaveOracle: getAssetPrice in the base currency (8 decimals), set by the test.
contract MockAaveOracle {
    mapping(address => uint256) public price;
    function setPrice(address a, uint256 p) external { price[a] = p; }
    function getAssetPrice(address a) external view returns (uint256) { return price[a]; }
}

/// Uniswap SwapRouter02: exactInput(path, recipient, amountIn, amountOutMinimum) and multicall(deadline, data). One pool
/// per path; the rate is set per (tokenIn, tokenOut). With `lie` set it ignores amountOutMinimum (attack stand-in: the
/// real router enforces it), so the liquidator's own measured checks are what refuse.
contract MockSwapRouter02 {
    struct ExactInputParams { bytes path; address recipient; uint256 amountIn; uint256 amountOutMinimum; }
    mapping(bytes32 => uint256) public num;
    mapping(bytes32 => uint256) public den;
    bool public lie; uint256 public lastMinOut;
    function set(address a, address b, uint256 n, uint256 d) external { num[keccak256(abi.encode(a, b))] = n; den[keccak256(abi.encode(a, b))] = d; }
    function setLie(bool l) external { lie = l; }
    function exactInput(ExactInputParams calldata p) external payable returns (uint256 out) {
        bytes calldata path = p.path;
        address tin = address(bytes20(path[0:20]));
        address tout = address(bytes20(path[path.length - 20:path.length]));
        bytes32 k = keccak256(abi.encode(tin, tout));
        out = p.amountIn * num[k] / den[k];
        lastMinOut = p.amountOutMinimum;
        if (!lie) require(out >= p.amountOutMinimum, "Too little received");
        require(IERC20Min(tin).transferFrom(msg.sender, address(this), p.amountIn), "pull");
        require(IERC20Min(tout).transfer(p.recipient, out), "pay");
    }
    function multicall(uint256 deadline, bytes[] calldata data) external payable returns (bytes[] memory results) {
        require(block.timestamp <= deadline, "Transaction too old");
        results = new bytes[](data.length);
        for (uint256 i; i < data.length; ++i) {
            (bool ok, bytes memory r) = address(this).delegatecall(data[i]);
            if (!ok) { assembly { revert(add(r, 32), mload(r)) } }
            results[i] = r;
        }
    }
}
