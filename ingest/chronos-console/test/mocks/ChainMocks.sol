// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
// TEST-ONLY mocks that expose the same function signatures the scanner calls on Aave, Uniswap V3 and Uniswap-V2-style venues.

contract MockERC20 {
    string public symbol; uint8 public decimals; mapping(address => uint256) public balanceOf;
    constructor(string memory s, uint8 d) { symbol = s; decimals = d; }
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function transfer(address to, uint256 a) external returns (bool) { require(balanceOf[msg.sender] >= a, 'balance'); balanceOf[msg.sender] -= a; balanceOf[to] += a; return true; }
}
contract MockAave {
    struct Cfg { uint256 data; }
    struct RD {
        Cfg configuration; uint128 liquidityIndex; uint128 currentLiquidityRate; uint128 variableBorrowIndex; uint128 currentVariableBorrowRate;
        uint128 currentStableBorrowRate; uint40 lastUpdateTimestamp; uint16 id; address aTokenAddress; address stableDebtTokenAddress;
        address variableDebtTokenAddress; address interestRateStrategyAddress; uint128 accruedToTreasury; uint128 unbacked; uint128 isolationModeTotalDebt;
    }
    address[] public list; mapping(address => uint256) cfg; mapping(address => address) aTok; address public provider; uint128 public FLASHLOAN_PREMIUM_TOTAL = 5;
    function add(address a, uint256 c, address at) external { list.push(a); cfg[a] = c; aTok[a] = at; }
    function setProvider(address p) external { provider = p; }
    function ADDRESSES_PROVIDER() external view returns (address) { return provider; }
    function getReservesList() external view returns (address[] memory) { return list; }
    function getConfiguration(address a) external view returns (Cfg memory) { return Cfg(cfg[a]); }
    function getReserveData(address a) external view returns (RD memory r) { r.configuration = Cfg(cfg[a]); r.aTokenAddress = aTok[a]; }
}
contract MockAP { address public o; constructor(address x) { o = x; } function getPriceOracle() external view returns (address) { return o; } }
contract MockOracle {
    mapping(address => uint256) public p; uint256 public unit = 1e8;
    // like the real Aave oracle, every asset has a price source; set() gives it a fresh Chainlink-style feed, setSource()
    // installs any other source (a fixed-price source, a capped or ratio adapter, a stale feed)
    mapping(address => address) src; mapping(address => bool) custom;
    function set(address a, uint256 v) external {
        p[a] = v;
        if (custom[a]) return;
        if (src[a] == address(0)) src[a] = address(new MockFeed(int256(v))); else MockFeed(src[a]).set(int256(v));
    }
    function setSource(address a, address s) external { src[a] = s; custom[a] = true; }
    function getSourceOfAsset(address a) external view returns (address) { return src[a]; }
    function setUnit(uint256 u) external { unit = u; }
    function getAssetPrice(address a) external view returns (uint256) { return p[a]; }
    function BASE_CURRENCY_UNIT() external view returns (uint256) { return unit; }
}
contract MockV3Factory {
    mapping(bytes32 => address) pools;
    function setPool(address a, address b, uint24 f, address p) external { pools[keccak256(abi.encode(a, b, f))] = p; pools[keccak256(abi.encode(b, a, f))] = p; }
    function getPool(address a, address b, uint24 f) external view returns (address) { return pools[keccak256(abi.encode(a, b, f))]; }
    function feeAmountTickSpacing(uint24 f) external pure returns (int24) { return f == 500 ? int24(10) : f == 3000 ? int24(60) : f == 100 ? int24(1) : int24(200); }
}
contract MockV3Pool { uint128 public liquidity; constructor(uint128 l) { liquidity = l; } }
// The real Algebra pool exposes no token getters, so validation proves the pool through the factory
// (poolByPair); the pool itself only needs liquidity (discovery) and globalState word 0, the Q96 sqrt
// price in the same layout as Uniswap V3 slot0 (marginal rates).
contract MockAlgebraPool {
    uint128 public liquidity;
    uint160 public price;
    constructor(uint128 l, uint160 p) { liquidity = l; price = p; }
    function globalState() external view returns (uint160,int24,uint16,uint16,uint16,uint8,uint8,bool) {
        return (price, 0, 0, 0, 0, 0, 0, true);
    }
}
contract MockAlgebraFactory {
    mapping(bytes32 => address) pools;
    function setPool(address a, address b, address p) external { pools[keccak256(abi.encode(a, b))] = p; pools[keccak256(abi.encode(b, a))] = p; }
    function poolByPair(address a, address b) external view returns (address) { return pools[keccak256(abi.encode(a, b))]; }
}
contract MockQuoter {
    struct P { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }
    address public factory; mapping(bytes32 => uint256) public rate;
    constructor(address f) { factory = f; }
    function setRate(address a, address b, uint24 fee, uint256 r) external { rate[keccak256(abi.encode(a, b, fee))] = r; }
    function quoteExactInputSingle(P memory p) external returns (uint256 amountOut, uint160 s, uint32 t, uint256 g) {
        if (p.amountIn == 8) { // a revert whose bytes look exactly like a valid quote result
            bytes memory fake = abi.encode(uint256(123456789), uint160(0), uint32(0), uint256(0));
            assembly { revert(add(fake, 32), mload(fake)) }
        }
        require(p.amountIn != 7, "this revert message is deliberately long so that its encoded bytes are longer than a real quote result");
        uint256 r = rate[keccak256(abi.encode(p.tokenIn, p.tokenOut, p.fee))]; require(r != 0, "no rate");
        return (p.amountIn * r / 1e18, 0, 0, 0);
    }
}
// Dromos CL (Slipstream fork): the factory mapping is order-sensitive, so only the exact stored order
// resolves — the engine tries both. Pools are minimal proxies here; only slot0 word 0 (Q96 sqrt price),
// liquidity and factory() matter to the scanner.
contract MockDromosFactory {
    mapping(bytes32 => address) pools;
    function setPool(address a, address b, uint24 f, address p) external { pools[keccak256(abi.encode(a, b, f))] = p; }
    function getPool(address a, address b, uint24 f) external view returns (address) { return pools[keccak256(abi.encode(a, b, f))]; }
    function owner() external view returns (address) { return address(this); }
}
contract MockDromosPool {
    uint128 public liquidity;
    uint160 public price;
    address public factory;
    constructor(uint128 l, uint160 p, address f) { liquidity = l; price = p; factory = f; }
    function slot0() external view returns (uint160,int24,uint16,uint16,uint16,bool) {
        return (price, 0, 0, 0, 0, true);
    }
}
// The official MetaQuoter quotes one pool (not one pair+fee): a quoter serving another factory's pools
// answers a different pool or reverts, and the engine treats both as no quote.
contract MockMetaQuoter {
    mapping(bytes32 => uint256) public rate;
    function setRate(address pool, address tokenIn, uint256 r) external { rate[keccak256(abi.encode(pool, tokenIn))] = r; }
    function quoteExactInputSingleV3(address pool, address tokenIn, uint256 amountIn, uint160) external returns (uint256 amountOut, uint160 s, uint32 t) {
        uint256 r = rate[keccak256(abi.encode(pool, tokenIn))]; require(r != 0, "no rate");
        return (amountIn * r / 1e18, 0, 0);
    }
}
// Ramses V3: the factory key is an int24 TICK SPACING (not a Uniswap fee) — the ABI must say int24 or the
// selector is wrong and every call reverts. The real factory maps both token orders; the stand-in stores the exact
// order only (stricter than real) so the test proves the engine tries both. The official QuoterV2 is NON-view
// (it simulates the swap): the stand-in mirrors that, proving the batcher path handles non-view quoters.
contract MockRamsesFactory {
    mapping(bytes32 => address) pools;
    function setPool(address a, address b, int24 ts, address p) external { pools[keccak256(abi.encode(a, b, ts))] = p; }
    function getPool(address a, address b, int24 ts) external view returns (address) { return pools[keccak256(abi.encode(a, b, ts))]; }
}
contract MockRamsesPool {
    uint128 public liquidity;
    uint160 public price;
    address public factory;
    constructor(uint128 l, uint160 p, address f) { liquidity = l; price = p; factory = f; }
    function slot0() external view returns (uint160,int24,uint16,uint16,uint16,bool) {
        return (price, 0, 0, 0, 0, true);
    }
}
contract MockRamsesQuoter {
    struct Quote { address tokenIn; address tokenOut; uint256 amountIn; int24 tickSpacing; uint160 sqrtPriceLimitX96; }
    mapping(bytes32 => uint256) public rate;
    function setRate(address tokenIn, address tokenOut, int24 ts, uint256 r) external { rate[keccak256(abi.encode(tokenIn, tokenOut, ts))] = r; }
    function quoteExactInputSingle(Quote memory p) external returns (uint256 amountOut, uint160 s, uint32 t, uint256 g) {
        uint256 r = rate[keccak256(abi.encode(p.tokenIn, p.tokenOut, p.tickSpacing))]; require(r != 0, "no rate");
        return (p.amountIn * r / 1e18, 0, 0, 0);
    }
}
contract MockV2Factory {
    mapping(bytes32 => address) pairs;
    function setPair(address a, address b, address p) external { pairs[keccak256(abi.encode(a, b))] = p; pairs[keccak256(abi.encode(b, a))] = p; }
    function getPair(address a, address b) external view returns (address) { return pairs[keccak256(abi.encode(a, b))]; }
}
contract MockV2Router {
    address public factory; mapping(bytes32 => uint256) public rate;
    constructor(address f) { factory = f; }
    function setRate(address a, address b, uint256 r) external { rate[keccak256(abi.encode(a, b))] = r; }
    function getAmountsOut(uint256 amountIn, address[] memory path) external view returns (uint256[] memory amts) {
        uint256 r = rate[keccak256(abi.encode(path[0], path[1]))]; require(r != 0, "no rate");
        amts = new uint256[](2); amts[0] = amountIn; amts[1] = amountIn * r / 1e18;
    }
}

contract MockMulticall3 {
    struct Call3 { address target; bool allowFailure; bytes callData; }
    struct Result { bool success; bytes returnData; }
    function aggregate3(Call3[] calldata calls) external payable returns (Result[] memory returnData) {
        returnData = new Result[](calls.length);
        for (uint256 i = 0; i < calls.length; i++) {
            (bool ok, bytes memory ret) = calls[i].target.call(calls[i].callData);
            require(ok || calls[i].allowFailure, "Multicall3: call failed");
            returnData[i] = Result(ok, ret);
        }
    }
}
contract BrokenMulticall { fallback() external payable { revert("broken"); } }
// Chainlink-style price feed (AggregatorV3 proxy): rounds with updatedAt; setRound() makes stale or incomplete rounds,
// setSynthetic() a constant answer dressed as a feed (round 0, updatedAt = now)
contract MockFeed {
    uint80 r; int256 a; uint256 u; uint80 ar; bool synth;
    constructor(int256 x) { set(x); }
    function set(int256 x) public { r += 1; a = x; u = block.timestamp; ar = r; }
    function setRound(uint80 roundId, int256 x, uint256 updatedAt, uint80 answeredInRound) external { r = roundId; a = x; u = updatedAt; ar = answeredInRound; }
    function setSynthetic(bool s) external { synth = s; }
    function decimals() external pure returns (uint8) { return 8; }
    function aggregator() external view returns (address) { return address(this); }
    function latestAnswer() external view returns (int256) { return a; }
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        if (synth) return (0, a, block.timestamp, block.timestamp, 0);
        return (r, a, u, u, ar);
    }
}
// a fixed-price source (like the ones Aave returns for MAI, LUSD, FRAX, GHO): an answer, no Chainlink round data
contract MockFixedPrice { int256 public latestAnswer; constructor(int256 x) { latestAnswer = x; } function decimals() external pure returns (uint8) { return 8; } }
// a capped stable adapter (Aave CAPO, as for USDC / USDT / DAI): no round data of its own, the feed behind it has it
contract MockCappedAdapter {
    address public ASSET_TO_USD_AGGREGATOR; int256 public cap;
    constructor(address f, int256 c) { ASSET_TO_USD_AGGREGATOR = f; cap = c; }
    function latestAnswer() external view returns (int256) { int256 x = MockFeed(ASSET_TO_USD_AGGREGATOR).latestAnswer(); return x > cap ? cap : x; }
}
// an LST ratio adapter (wstETH, rETH, weETH …): ETH/USD feed × an exchange ratio
contract MockRatioAdapter {
    address public BASE_TO_USD_AGGREGATOR; int256 public ratio;
    constructor(address f, int256 q) { BASE_TO_USD_AGGREGATOR = f; ratio = q; }
    function latestAnswer() external view returns (int256) { return MockFeed(BASE_TO_USD_AGGREGATOR).latestAnswer() * ratio / 1e18; }
}
