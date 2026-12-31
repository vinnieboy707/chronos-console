// SPDX-License-Identifier: MIT
// PURPOSE: Solidity source Chronos Flash Arb V3 for chronos-console.
pragma solidity 0.8.24;

// ChronosFlashArbV3 — self-contained (no OpenZeppelin import) so the shipped source compiles from this file alone.
//
// What is new against V2 (contract/ChronosFlashArbV2.sol), and why each mechanic is here:
//  1. Uniswap V4 as a SWAP VENUE, not only as a flash-loan source. V2 could borrow from the V4 PoolManager but could
//     not trade a V4 pool. A V4 leg runs inside unlock(): swap → sync → transfer → settle for the input, take() for the
//     output, so the PoolManager's delta for this contract is exactly zero. Hookless pools, and since 3.3.0 pools whose
//     hook the owner allowed (C2 below): a hook can return a delta and change the amount.
//     A V4 flash loan already holds the PoolManager's unlock, and unlock() is not reentrant, so a V4 leg under a V4
//     loan is refused up front with NestedV4() instead of failing halfway through.
//  2. Two-step ownership, a guardian that can only pause (never unpause, never move funds), and a pause that operators
//     can trigger: Aave's guardian pattern, so a compromised operator can stop trading but cannot resume it.
//  3. Owner multicall: allowlisting six routers, three factories and four assets no longer needs eight transactions.
//  4. rescueETH(): the contract still has no receive()/fallback, so ETH can only arrive by force (selfdestruct); before
//     this, that ETH was stuck forever.
//  5. Every execution emits routeHash = keccak256(source, asset, amount, minProfit, deadline, legs) so a receipt can be
//     matched to the exact route it executed, not only to the profit.
// Chronos revision 3.2.0 (cell K, 2026-12-14), audited against the owner's contract standard; each change is fail-closed:
//  R1. Token allowlist: the borrowed asset and every leg's tokenOut must be allowed by the owner (TokenNotAllowed).
//  R2. Aave loans are single-use too: execute() records a hash of (asset, amount, params) and the callback accepts only
//      that loan, exactly like Balancer and Morpho (before, Aave relied on initiator == this alone).
//  R3. A V3 pool's swap callback is paid in the token recorded when the swap started, never in a token named by the
//      callback's own data.
//  R4. Token calls require contract code at the token address (a call to an empty address "succeeds" silently).
//  R5. V2 pair legs: the pair's own getAmountOut when it has one, else the factory fee the owner set (setFactory). A fee
//      set above the pair's real fee asks the pair for less than it would pay; the console's deploy plan still rounds a
//      measured fee up, so an exact-fee planner is open work, not part of this contract.
//  R6. setOperator refuses the zero address.
// Chronos revision 3.3.0 (cell C2, 2026-12-15), same standard, each change fail-closed:
//  C1. Curve crypto pools (Twocrypto-NG / Tricrypto-NG) as a leg type: exchange(uint256 i, uint256 j, uint256 dx,
//      uint256 min_dy) and coins(uint256), as published by Curve (docs.curve.finance/developer/amm/router/curve-router-ng,
//      interface CryptoPool; .../amm/twocrypto-ng/pools/twocrypto, def exchange). A stable pool takes int128 indexes and
//      a crypto pool uint256, so the two are separate leg types. Same owner pool allowlist (setCurvePool) and the same
//      on-chain coin-index check as stable pools; the output is measured, never taken from the pool's return.
//  C2. Uniswap V4 hooks allowlist (allowedHooks, owner-set, empty by default). A hookless pool trades as before; a pool
//      with a hook trades only when the owner allowed that hook; the dynamic-fee flag is accepted only on a pool whose
//      hook is allowed (a hookless pool cannot set a dynamic fee, so the flag there is refused as before).
//  C3. Aave V3 is the default lender: the constructor refuses a zero Aave pool and Source 0 is Aave. Balancer (winding
//      down, BIP-928) is a lender only when a vault is passed to the constructor; zero leaves it off for good. Morpho
//      Blue and the Uniswap V4 PoolManager stay as zero-fee lenders where the chain has them.
// Reconciled with ChronosFlashArbV4 4.1.0 (chronos-arb-contracts, branch v4-audit-fixes), 2026-12-18:
//  C4. Dex ordinals match V4's: 6 is UniV3RouterLegacy (the 8-field exactInputSingle with a deadline, a router leg that
//      needs the router allowlist) and the Curve crypto leg is 7. On this contract Dex 0 stays the 8-field call too
//      (the console encodes 3.x router legs that way and only allowlists routers that answer it), so 0 and 6 are the
//      same call here and one ordinal never means two things across V3 and V4.
//  C5. A V3-style pool swap passes empty callback data, as V4 does: the callback pays the recorded token (R3).
//  C6. acceptOwnership logs the new owner before the two writes, as V4 does.
//  C7. A Curve leg's coin indexes are checked on both sides again (coins(i) == tokenIn as well as coins(j) == tokenOut):
//      a wrong i would have the pool pull another coin this contract holds.
//  Not taken from V4: owner and operator as constructor arguments with SameRole and OwnerIsDeployer, and an operator
//  check that excludes the owner (an owner decision: this console deploys with the owner key and its encode --send
//  trades with it); Dex 0 as SwapRouter02's 7-field call (V3 keeps the 8-field call at 0, see C4); the deadline read a
//  second time in runLegs (one transaction has one block.timestamp, so it can never fail where execute()'s passed).
// Chain-specific addresses are constructor arguments only (Aave V3 Pool, Balancer V2 vault, Morpho, Uniswap V4
// PoolManager; zero = that lender/venue disabled), so one build serves Arbitrum One and Base.
// Kept from V2 unchanged in behaviour: operators only, per-asset loan caps, allowlisted routers, factory-confirmed pools,
// Curve coin-index checks, V2 pair fee maths, one-time callback hashes for Balancer and Morpho, measured per-leg output,
// on-chain minimum profit, owner-only withdraw, renounce disabled, 5 legs max, four lenders.

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IAavePool {
    function flashLoanSimple(address receiverAddress, address asset, uint256 amount, bytes calldata params, uint16 referralCode) external;
}

interface IBalancerVault {
    function flashLoan(address recipient, address[] calldata tokens, uint256[] calldata amounts, bytes calldata userData) external;
}

interface IMorpho {
    function flashLoan(address token, uint256 assets, bytes calldata data) external;
}

/// Uniswap V4 PoolManager. PoolKey's Currency/IHooks are address-sized, so an address tuple encodes identically.
struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey calldata key, SwapParams calldata params, bytes calldata hookData) external returns (int256 balanceDelta);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
    function take(address currency, address to, uint256 amount) external;
    /// @dev Pool state is read through the manager itself; this is the call StateLibrary makes.
    ///      https://developers.uniswap.org/docs/protocols/v4/guides/read-pool-state
    function extsload(bytes32 slot) external view returns (bytes32);
}

interface ICurvePool {
    function exchange(int128 i, int128 j, uint256 dx, uint256 minDy) external returns (uint256);
    function coins(uint256 i) external view returns (address);
}

/// Curve crypto pools (Twocrypto-NG, Tricrypto-NG): uint256 indexes. Declared without a return value, as Curve's own
/// Router NG declares it, so a pool that returns nothing is also accepted; the leg's output is measured by balance.
interface ICurveCryptoPool {
    function exchange(uint256 i, uint256 j, uint256 dx, uint256 minDy) external;
}

interface IUniswapV3Router {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

interface IUniswapV2Router {
    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        returns (uint256[] memory amounts);
}

interface IV3Pool {
    function factory() external view returns (address);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

interface IV3Factory {
    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address);
}

interface IV3FactoryTS {
    function getPool(address tokenA, address tokenB, int24 tickSpacing) external view returns (address);
}

interface IAlgebraFactory {
    function poolByPair(address tokenA, address tokenB) external view returns (address);
}

interface IV2Pair {
    function factory() external view returns (address);
    function token0() external view returns (address);
    function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast);
    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external;
}

interface IV2Factory {
    function getPair(address tokenA, address tokenB) external view returns (address);
}

contract ChronosFlashArbV3 {
    enum Dex { UniV3Router, UniV2Router, V3Pool, V2Pair, CurvePool, V4Pool, UniV3RouterLegacy, CurveCryptoPool }
    enum Source { AaveV3, BalancerV2, MorphoBlue, UniswapV4 }

    // The V4 unlock payload is tagged: 1 = flash loan, 2 = swap leg. Only one tag is pending at a time.
    uint8 internal constant TAG_LOAN = 1;
    uint8 internal constant TAG_SWAP = 2;

    struct Leg {
        Dex dex;
        address target;   // router, pool, pair, or the V4 PoolManager
        address tokenOut; // tokenIn is the previous leg's tokenOut (leg 0: the borrowed asset)
        uint24 fee;       // V3 fee tier · tick spacing (lookup mode 1) · Curve coin indexes (i << 8 | j)
        int24 tickSpacing; // V4 pools only
        address hook;     // V4 pools only; address(0) (hookless) or a hook the owner allowed (C2)
        uint256 minOut;
    }

    uint8 public constant MAX_LEGS = 5;
    uint160 internal constant MIN_SQRT_RATIO_PLUS_1 = 4295128740;
    uint160 internal constant MAX_SQRT_RATIO_MINUS_1 = 1461446703485210103287273052203988822378723970341;
    // StateLibrary.POOLS_SLOT: mapping(PoolId => State) pools is slot 6 of the PoolManager, and slot0 is its first word.
    // https://developers.uniswap.org/docs/protocols/v4/guides/read-pool-state
    uint256 internal constant POOLS_SLOT = 6;

    IAavePool public immutable POOL;
    IBalancerVault public immutable VAULT;
    IMorpho public immutable MORPHO;
    IPoolManager public immutable V4;

    address public owner;
    address public pendingOwner;
    address public guardian;
    bool public paused;

    mapping(address => bool) public operators;
    mapping(address => bool) public allowedRouters;
    mapping(address => uint256) public maxLoan;
    mapping(address => bool) public allowedFactories;
    mapping(address => uint16) public v2FeeBps;
    mapping(address => bool) public allowedCurvePools;
    mapping(address => uint8) public v3Lookup;
    mapping(address => bool) public allowedTokens; // R1: the asset and every tokenOut must be allowed
    mapping(address => bool) public allowedHooks;  // C2: V4 hooks a leg may trade through (none by default)

    uint256 private _locked = 1;
    bytes32 private _pendingAaveLoan;     // R2
    bytes32 private _pendingBalancerLoan;
    bytes32 private _pendingMorphoLoan;
    bytes32 private _pendingV4;
    address private _activePool;
    uint256 private _activeMaxIn;
    address private _activeTokenIn;       // R3: what the active pool is paid in

    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event GuardianSet(address indexed guardian);
    event Paused(address indexed by);
    event Unpaused(address indexed by);
    event Arbitrage(address indexed asset, uint256 amount, uint256 premium, uint256 profit);
    event ArbitrageV2(Source indexed source, address indexed asset, uint256 amount, uint256 fee, uint256 profit);
    event ArbitrageV3(Source indexed source, address indexed asset, uint256 amount, uint256 fee, uint256 profit, bytes32 routeHash);
    event OperatorSet(address indexed operator, bool allowed);
    event RouterSet(address indexed router, bool allowed);
    event FactorySet(address indexed factory, bool allowed, uint16 v2FeeBps);
    event MaxLoanSet(address indexed asset, uint256 cap);
    event V3LookupSet(address indexed factory, uint8 mode);
    event CurvePoolSet(address indexed pool, bool allowed);
    event Withdrawn(address indexed token, uint256 amount);
    event Rescued(address indexed token, uint256 amount);
    event TokenSet(address indexed token, bool allowed);
    event HookSet(address indexed hook, bool allowed);

    error NotOwner();
    error NotPendingOwner();
    error RenounceDisabled();
    error NotOperator();
    error BadCaller();
    error Expired();
    error LoanNotAllowed();
    error BadLegs();
    error RouterNotAllowed();
    error PoolNotAllowed();
    error BadSource();
    error BadCallback();
    error ZeroMinProfit();
    error Slippage();
    error Unprofitable(uint256 endBalance, uint256 required);
    error ZeroAddress();
    error TransferFailed(address token);
    error ApproveFailed(address token);
    error Reentrant();
    error IsPaused();
    error NestedV4();
    error BadPool();
    error NothingToRescue();
    error TokenNotAllowed(address token);
    error HookNotAllowed(address hook);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (!operators[msg.sender] && msg.sender != owner) revert NotOperator();
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrant();
        _locked = 2;
        _;
        _locked = 1;
    }

    modifier whenNotPaused() {
        if (paused) revert IsPaused();
        _;
    }

    constructor(address aavePool, address balancerVault, address morpho, address v4PoolManager) {
        if (aavePool == address(0)) revert ZeroAddress();
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
        POOL = IAavePool(aavePool);
        VAULT = IBalancerVault(balancerVault);
        MORPHO = IMorpho(morpho);
        V4 = IPoolManager(v4PoolManager);
    }

    function version() external pure returns (string memory) {
        return "3.3.0";
    }

    /// @notice PoolIdLibrary.toId: the hash of a key is how every V4 pool is named.
    function poolIdOf(PoolKey calldata key) external pure returns (bytes32) {
        return keccak256(abi.encode(key));
    }

    /// @notice true only while a loan this contract started is executing
    function guardEntered() public view returns (bool) {
        return _locked == 2;
    }

    // ---------------------------------------------------------------- ownership

    function transferOwnership(address next) external onlyOwner {
        if (next == address(0)) revert ZeroAddress();
        pendingOwner = next;
        emit OwnershipTransferStarted(owner, next);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address prev = owner;
        address next = pendingOwner;
        emit OwnershipTransferred(prev, next); // C6: the log names the new owner before the writes
        pendingOwner = address(0);
        owner = next;
    }

    function renounceOwnership() external pure {
        revert RenounceDisabled();
    }

    // ------------------------------------------------------------------- pause

    function setGuardian(address next) external onlyOwner {
        guardian = next;
        emit GuardianSet(next);
    }

    /// @notice the owner, the guardian, or any operator may stop trading; only the owner resumes it
    function pause() external {
        if (msg.sender != owner && msg.sender != guardian && !operators[msg.sender]) revert NotOperator();
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    // ----------------------------------------------------------------- trading

    function execute(Source source, address asset, uint256 amount, uint256 minProfit, uint256 deadline, Leg[] calldata legs)
        external
        onlyOperator
        nonReentrant
        whenNotPaused
        returns (uint256 profit)
    {
        if (block.timestamp > deadline) revert Expired();
        if (minProfit == 0) revert ZeroMinProfit();
        uint256 cap = maxLoan[asset];
        if (cap == 0 || amount == 0 || amount > cap) revert LoanNotAllowed();
        if (!allowedTokens[asset]) revert TokenNotAllowed(asset);

        uint256 n = legs.length;
        if (n < 2 || n > MAX_LEGS) revert BadLegs();
        address prev = asset;
        for (uint256 i; i < n; ++i) {
            Leg calldata l = legs[i];
            if (l.tokenOut == address(0) || l.tokenOut == prev) revert BadLegs();
            if (!allowedTokens[l.tokenOut]) revert TokenNotAllowed(l.tokenOut);
            if (l.dex == Dex.V4Pool) {
                if (address(V4) == address(0) || l.target != address(V4)) revert BadSource();
                if (l.hook != address(0) && !allowedHooks[l.hook]) revert HookNotAllowed(l.hook); // C2
                if (source == Source.UniswapV4) revert NestedV4(); // unlock() is not reentrant
            } else if (l.target == address(0)) {
                revert BadLegs();
            }
            if ((l.dex == Dex.UniV3Router || l.dex == Dex.UniV2Router || l.dex == Dex.UniV3RouterLegacy) && !allowedRouters[l.target]) revert RouterNotAllowed();
            if ((l.dex == Dex.CurvePool || l.dex == Dex.CurveCryptoPool) && !allowedCurvePools[l.target]) revert PoolNotAllowed();
            prev = l.tokenOut;
        }
        if (prev != asset) revert BadLegs();

        bytes memory params = abi.encode(minProfit, deadline, legs);
        uint256 balBefore = IERC20(asset).balanceOf(address(this));

        if (source == Source.AaveV3) {
            _pendingAaveLoan = keccak256(abi.encode(asset, amount, params));
            POOL.flashLoanSimple(address(this), asset, amount, params, 0);
            if (_pendingAaveLoan != bytes32(0)) revert BadCallback(); // the pool never called back
        } else if (source == Source.UniswapV4) {
            if (address(V4) == address(0)) revert BadSource();
            bytes memory data = abi.encode(TAG_LOAN, asset, amount, params);
            _pendingV4 = keccak256(data);
            V4.unlock(data);
            if (_pendingV4 != bytes32(0)) revert BadCallback();
        } else if (source == Source.MorphoBlue) {
            if (address(MORPHO) == address(0)) revert BadSource();
            bytes memory data = abi.encode(asset, params);
            _pendingMorphoLoan = keccak256(abi.encode(amount, data));
            MORPHO.flashLoan(asset, amount, data);
            if (_pendingMorphoLoan != bytes32(0)) revert BadCallback();
        } else {
            if (address(VAULT) == address(0)) revert BadSource();
            address[] memory tokens = new address[](1);
            uint256[] memory amounts = new uint256[](1);
            tokens[0] = asset;
            amounts[0] = amount;
            _pendingBalancerLoan = keccak256(abi.encode(asset, amount, params));
            VAULT.flashLoan(address(this), tokens, amounts, params);
            if (_pendingBalancerLoan != bytes32(0)) revert BadCallback();
        }

        profit = IERC20(asset).balanceOf(address(this)) - balBefore;
    }

    function executeOperation(address asset, uint256 amount, uint256 premium, address initiator, bytes calldata params)
        external
        returns (bool)
    {
        if (msg.sender != address(POOL) || initiator != address(this) || !guardEntered()) revert BadCaller();
        if (_pendingAaveLoan == bytes32(0) || keccak256(abi.encode(asset, amount, params)) != _pendingAaveLoan) revert BadCaller();
        _pendingAaveLoan = bytes32(0);
        _run(Source.AaveV3, asset, amount, premium, params);
        _forceApprove(asset, address(POOL), amount + premium);
        return true;
    }

    function receiveFlashLoan(address[] calldata tokens, uint256[] calldata amounts, uint256[] calldata feeAmounts, bytes calldata userData)
        external
    {
        if (msg.sender != address(VAULT) || address(VAULT) == address(0) || !guardEntered()) revert BadCaller();
        if (tokens.length != 1 || amounts.length != 1 || feeAmounts.length != 1) revert BadCaller();
        bytes32 h = keccak256(abi.encode(tokens[0], amounts[0], userData));
        if (_pendingBalancerLoan == bytes32(0) || h != _pendingBalancerLoan) revert BadCaller();
        _pendingBalancerLoan = bytes32(0);
        _run(Source.BalancerV2, tokens[0], amounts[0], feeAmounts[0], userData);
        _safeTransfer(tokens[0], address(VAULT), amounts[0] + feeAmounts[0]);
    }

    function onMorphoFlashLoan(uint256 assets, bytes calldata data) external {
        if (msg.sender != address(MORPHO) || address(MORPHO) == address(0) || !guardEntered()) revert BadCaller();
        if (_pendingMorphoLoan == bytes32(0) || keccak256(abi.encode(assets, data)) != _pendingMorphoLoan) revert BadCaller();
        _pendingMorphoLoan = bytes32(0);
        (address asset, bytes memory params) = abi.decode(data, (address, bytes));
        _run(Source.MorphoBlue, asset, assets, 0, params);
        _forceApprove(asset, address(MORPHO), assets);
    }

    /// @dev One callback for both V4 flows; the tag says which, and the hash binds it to the call this contract made.
    ///      Only the PoolManager may call this, and only while this contract's own nonReentrant guard is entered, so it
    ///      can never be driven from outside.
    ///      https://developers.uniswap.org/docs/protocols/v4/guides/unlock-callback-and-deltas
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(V4) || address(V4) == address(0) || !guardEntered()) revert BadCaller();
        if (_pendingV4 == bytes32(0) || keccak256(data) != _pendingV4) revert BadCaller();
        _pendingV4 = bytes32(0);
        uint8 tag = abi.decode(data, (uint8));
        if (tag == TAG_LOAN) {
            (, address asset, uint256 amount, bytes memory params) = abi.decode(data, (uint8, address, uint256, bytes));
            V4.take(asset, address(this), amount);
            _run(Source.UniswapV4, asset, amount, 0, params);
            V4.sync(asset);
            _safeTransfer(asset, address(V4), amount);
            V4.settle();
        } else {
            (, PoolKey memory key, bool zeroForOne, uint256 amountIn) = abi.decode(data, (uint8, PoolKey, bool, uint256));
            _v4Swap(key, zeroForOne, amountIn);
        }
        return "";
    }

    function _run(Source source, address asset, uint256 amount, uint256 fee, bytes memory params) internal {
        this.runLegs(source, asset, amount, fee, params);
    }

    function runLegs(Source source, address asset, uint256 amount, uint256 fee, bytes calldata params) external {
        if (msg.sender != address(this) || !guardEntered()) revert BadCaller();
        (uint256 minProfit, uint256 deadline, Leg[] memory legs) = abi.decode(params, (uint256, uint256, Leg[]));
        uint256 startBal = IERC20(asset).balanceOf(address(this));
        address tokenIn = asset;
        uint256 amountIn = amount;
        for (uint256 i; i < legs.length; ++i) {
            amountIn = _swap(legs[i], tokenIn, amountIn, deadline);
            tokenIn = legs[i].tokenOut;
        }
        uint256 endBal = IERC20(asset).balanceOf(address(this));
        uint256 required = startBal + fee + minProfit;
        if (endBal < required) revert Unprofitable(endBal, required);
        uint256 profit = endBal - startBal - fee;
        emit Arbitrage(asset, amount, fee, profit);
        emit ArbitrageV2(source, asset, amount, fee, profit);
        emit ArbitrageV3(source, asset, amount, fee, profit, keccak256(abi.encode(source, asset, amount, minProfit, deadline, legs)));
    }

    function _swap(Leg memory leg, address tokenIn, uint256 amountIn, uint256 deadline) internal returns (uint256 received) {
        if (leg.dex == Dex.V4Pool) return _swapV4(leg, tokenIn, amountIn);

        IERC20 out = IERC20(leg.tokenOut);
        uint256 balBefore = out.balanceOf(address(this));

        if (leg.dex == Dex.UniV3Router || leg.dex == Dex.UniV3RouterLegacy) { // C4: both are the 8-field call here
            if (!allowedRouters[leg.target]) revert RouterNotAllowed();
            _forceApprove(tokenIn, leg.target, amountIn);
            IUniswapV3Router(leg.target).exactInputSingle(
                IUniswapV3Router.ExactInputSingleParams({
                    tokenIn: tokenIn,
                    tokenOut: leg.tokenOut,
                    fee: leg.fee,
                    recipient: address(this),
                    deadline: deadline,
                    amountIn: amountIn,
                    amountOutMinimum: leg.minOut,
                    sqrtPriceLimitX96: 0
                })
            );
            _forceApprove(tokenIn, leg.target, 0);
        } else if (leg.dex == Dex.UniV2Router) {
            if (!allowedRouters[leg.target]) revert RouterNotAllowed();
            _forceApprove(tokenIn, leg.target, amountIn);
            address[] memory path = new address[](2);
            path[0] = tokenIn;
            path[1] = leg.tokenOut;
            IUniswapV2Router(leg.target).swapExactTokensForTokens(amountIn, leg.minOut, path, address(this), deadline);
            _forceApprove(tokenIn, leg.target, 0);
        } else if (leg.dex == Dex.V3Pool) {
            _checkV3Pool(leg.target, tokenIn, leg.tokenOut, leg.fee);
            if (amountIn > uint256(type(int256).max)) revert BadLegs();
            bool zeroForOne = tokenIn < leg.tokenOut;
            _activePool = leg.target;
            _activeMaxIn = amountIn;
            _activeTokenIn = tokenIn;
            IV3Pool(leg.target).swap(
                address(this), zeroForOne, int256(amountIn), zeroForOne ? MIN_SQRT_RATIO_PLUS_1 : MAX_SQRT_RATIO_MINUS_1, "" // C5
            );
            if (_activePool != address(0)) revert BadCallback();
        } else if (leg.dex == Dex.CurvePool || leg.dex == Dex.CurveCryptoPool) {
            // the pool allowlist is checked in execute() for every leg before any loan is taken (legs reach here only
            // through the hash-bound loan callback), so it is checked once, there
            uint256 i = uint256(leg.fee >> 8);
            uint256 j = uint256(leg.fee & 0xff);
            // coins(uint256) is the same getter on stable and crypto pools: the indexes must name this leg's two tokens.
            // C7: both, not only j: a wrong i would have the pool pull another coin this contract holds.
            if (i == j || ICurvePool(leg.target).coins(i) != tokenIn || ICurvePool(leg.target).coins(j) != leg.tokenOut) revert PoolNotAllowed();
            _forceApprove(tokenIn, leg.target, amountIn);
            if (leg.dex == Dex.CurvePool) ICurvePool(leg.target).exchange(int128(int256(i)), int128(int256(j)), amountIn, leg.minOut);
            else ICurveCryptoPool(leg.target).exchange(i, j, amountIn, leg.minOut); // C1: uint256 indexes
            _forceApprove(tokenIn, leg.target, 0);
        } else {
            _swapV2Pair(leg, tokenIn, amountIn);
        }

        received = out.balanceOf(address(this)) - balBefore;
        if (received < leg.minOut) revert Slippage();
    }

    /// @dev a Uniswap V4 pool as a venue: exact input, paid and taken inside the unlock this leg opens
    function _swapV4(Leg memory leg, address tokenIn, uint256 amountIn) internal returns (uint256 received) {
        if (address(V4) == address(0) || leg.target != address(V4)) revert BadSource();
        // C2: a hook can return a delta and change the amount, so only a hook the owner allowed may sit on a leg (checked
        // in execute() for every leg before any loan). The manager's swap() returns the caller's delta after the hook's,
        // and that is what is settled, so the delta for this contract stays zero; the output is still measured and held
        // to minOut. https://developers.uniswap.org/docs/protocols/v4/concepts/hooks
        // A dynamic-fee pool carries the 0x800000 flag in the key's fee and its hook sets the LP fee per swap. Only a
        // pool whose hook the owner allowed may carry it (a hookless pool with the flag cannot set a fee at all).
        // https://developers.uniswap.org/docs/protocols/v4/concepts/dynamic-fees
        if (leg.fee & 0x800000 != 0 && leg.hook == address(0)) revert BadLegs();
        if (amountIn > uint256(type(int256).max)) revert BadLegs();
        address c0 = tokenIn < leg.tokenOut ? tokenIn : leg.tokenOut;
        address c1 = tokenIn < leg.tokenOut ? leg.tokenOut : tokenIn;
        PoolKey memory key = PoolKey({ currency0: c0, currency1: c1, fee: leg.fee, tickSpacing: leg.tickSpacing, hooks: leg.hook });
        // The pool is named by the hash of its key (PoolIdLibrary.toId). The manager reports a pool's state under that
        // id; no state means this key is not a pool, so refuse it here instead of unlocking and swapping into nothing.
        // https://developers.uniswap.org/docs/protocols/v4/guides/read-pool-state
        bytes32 id = keccak256(abi.encode(key));
        if (uint256(V4.extsload(keccak256(abi.encode(id, POOLS_SLOT)))) & type(uint160).max == 0) revert BadPool();
        bool zeroForOne = tokenIn == c0;
        bytes memory data = abi.encode(TAG_SWAP, key, zeroForOne, amountIn);
        uint256 before = IERC20(leg.tokenOut).balanceOf(address(this));
        _pendingV4 = keccak256(data);
        V4.unlock(data);
        if (_pendingV4 != bytes32(0)) revert BadCallback();
        received = IERC20(leg.tokenOut).balanceOf(address(this)) - before;
        if (received < leg.minOut) revert Slippage();
    }

    /// @dev Inside the unlock: one exact-input swap, then the input is settled and the output taken, so this contract's
    ///      delta for both currencies is zero when it returns or the manager reverts `CurrencyNotSettled()` itself.
    ///      https://developers.uniswap.org/docs/protocols/v4/concepts/flash-accounting
    ///      https://developers.uniswap.org/docs/protocols/v4/guides/unlock-callback-and-deltas
    function _v4Swap(PoolKey memory key, bool zeroForOne, uint256 amountIn) internal {
        int256 delta = V4.swap(
            key,
            SwapParams({ zeroForOne: zeroForOne, amountSpecified: -int256(amountIn), sqrtPriceLimitX96: zeroForOne ? MIN_SQRT_RATIO_PLUS_1 : MAX_SQRT_RATIO_MINUS_1 }),
            ""
        );
        int128 d0 = int128(delta >> 128);
        int128 d1 = int128(delta);
        int256 owe = zeroForOne ? -int256(d0) : -int256(d1);
        int256 get = zeroForOne ? int256(d1) : int256(d0);
        if (owe <= 0 || uint256(owe) > amountIn) revert BadCallback();
        if (get <= 0) revert Slippage();
        address tokenIn = zeroForOne ? key.currency0 : key.currency1;
        address tokenOut = zeroForOne ? key.currency1 : key.currency0;
        V4.sync(tokenIn);
        _safeTransfer(tokenIn, address(V4), uint256(owe));
        V4.settle();
        V4.take(tokenOut, address(this), uint256(get));
    }

    function _swapV2Pair(Leg memory leg, address tokenIn, uint256 amountIn) internal {
        uint16 feeBps = _checkV2Pair(leg.target, tokenIn, leg.tokenOut);
        bool inIs0 = IV2Pair(leg.target).token0() == tokenIn;
        // R5: the pair's own maths when it exposes it, else the factory fee the owner set (a fee above the pair's real
        // fee asks for less than the pair would pay; never more, so the pair's own K check cannot be failed by it).
        uint256 amountOut = 0;
        (bool outOk, bytes memory outRet) = leg.target.staticcall(
            abi.encodeWithSelector(bytes4(keccak256("getAmountOut(uint256,address)")), amountIn, tokenIn)
        );
        if (outOk && outRet.length >= 32) {
            amountOut = abi.decode(outRet, (uint256));
            if (amountOut == 0) outOk = false;
        }
        if (!outOk) {
            (uint112 r0, uint112 r1,) = IV2Pair(leg.target).getReserves();
            (uint256 rIn, uint256 rOut) = inIs0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
            uint256 inWithFee = amountIn * (10_000 - feeBps);
            amountOut = (inWithFee * rOut) / (rIn * 10_000 + inWithFee);
        }
        _safeTransfer(tokenIn, leg.target, amountIn);
        IV2Pair(leg.target).swap(inIs0 ? 0 : amountOut, inIs0 ? amountOut : 0, address(this), new bytes(0));
    }

    function _checkV3Pool(address pool, address a, address b, uint24 fee) internal view {
        address f = IV3Pool(pool).factory();
        if (!allowedFactories[f] || v2FeeBps[f] != 0) revert PoolNotAllowed();
        uint8 mode = v3Lookup[f];
        address expected = mode == 0
            ? IV3Factory(f).getPool(a, b, fee)
            : mode == 1
                ? IV3FactoryTS(f).getPool(a, b, int24(fee))
                : IAlgebraFactory(f).poolByPair(a, b);
        if (expected != pool) revert PoolNotAllowed();
    }

    function _checkV2Pair(address pair, address a, address b) internal view returns (uint16 feeBps) {
        address f = IV2Pair(pair).factory();
        feeBps = v2FeeBps[f];
        if (!allowedFactories[f] || feeBps == 0 || feeBps >= 10_000) revert PoolNotAllowed();
        if (IV2Factory(f).getPair(a, b) != pair) revert PoolNotAllowed();
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        _payPool(amount0Delta, amount1Delta, data);
    }

    function pancakeV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        _payPool(amount0Delta, amount1Delta, data);
    }

    function ramsesV2SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        _payPool(amount0Delta, amount1Delta, data);
    }

    function solidlyV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        _payPool(amount0Delta, amount1Delta, data);
    }

    function algebraSwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        _payPool(amount0Delta, amount1Delta, data);
    }

    function _payPool(int256 amount0Delta, int256 amount1Delta, bytes calldata data) internal {
        if (_activePool == address(0) || msg.sender != _activePool) revert BadCallback();
        uint256 pay = amount0Delta > 0 ? uint256(amount0Delta) : amount1Delta > 0 ? uint256(amount1Delta) : 0;
        if (pay == 0 || pay > _activeMaxIn) revert BadCallback();
        _activePool = address(0);
        _activeMaxIn = 0;
        address tokenIn = _activeTokenIn;
        _activeTokenIn = address(0);
        data; // R3: the callback's data is not trusted to name the token
        _safeTransfer(tokenIn, msg.sender, pay);
    }

    // ------------------------------------------------------------------- admin

    function multicall(bytes[] calldata calls) external onlyOwner returns (bytes[] memory results) {
        results = new bytes[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory ret) = address(this).delegatecall(calls[i]);
            if (!ok) {
                assembly {
                    revert(add(ret, 32), mload(ret))
                }
            }
            results[i] = ret;
        }
    }

    function setOperator(address op, bool allowed) external onlyOwner {
        if (op == address(0)) revert ZeroAddress();
        operators[op] = allowed;
        emit OperatorSet(op, allowed);
    }

    function setRouter(address router, bool allowed) external onlyOwner {
        allowedRouters[router] = allowed;
        emit RouterSet(router, allowed);
    }

    function setFactory(address factory, bool allowed, uint16 feeBps) external onlyOwner {
        if (factory == address(0) || feeBps >= 10_000) revert ZeroAddress();
        allowedFactories[factory] = allowed;
        v2FeeBps[factory] = allowed ? feeBps : 0;
        emit FactorySet(factory, allowed, feeBps);
    }

    function setV3Lookup(address factory, uint8 mode) external onlyOwner {
        if (factory == address(0) || mode > 2) revert ZeroAddress();
        v3Lookup[factory] = mode;
        emit V3LookupSet(factory, mode);
    }

    function setCurvePool(address pool, bool allowed) external onlyOwner {
        if (pool == address(0)) revert ZeroAddress();
        allowedCurvePools[pool] = allowed;
        emit CurvePoolSet(pool, allowed);
    }

    /// @notice R1: allow a token as a loan asset or as any leg's output; 0 legs may touch a token not allowed here
    function setToken(address token, bool allowed) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        allowedTokens[token] = allowed;
        emit TokenSet(token, allowed);
    }

    /// @notice C2: allow a Uniswap V4 hook on swap legs (and with it the dynamic-fee flag on its pools); none by default
    function setHook(address hook, bool allowed) external onlyOwner {
        if (hook == address(0)) revert ZeroAddress();
        allowedHooks[hook] = allowed;
        emit HookSet(hook, allowed);
    }

    function setMaxLoan(address asset, uint256 cap) external onlyOwner {
        maxLoan[asset] = cap;
        emit MaxLoanSet(asset, cap);
    }

    function withdraw(address token, uint256 amount) external onlyOwner {
        _safeTransfer(token, owner, amount);
        emit Withdrawn(token, amount);
    }

    /// @notice ETH can only arrive by force (no receive/fallback); this returns it instead of leaving it stuck
    function rescueETH() external onlyOwner {
        uint256 bal = address(this).balance;
        if (bal == 0) revert NothingToRescue();
        (bool ok,) = owner.call{ value: bal }("");
        if (!ok) revert TransferFailed(address(0));
        emit Rescued(address(0), bal);
    }

    // ----------------------------------------------------------- token helpers

    function _safeTransfer(address token, address to, uint256 amount) internal {
        if (token.code.length == 0) revert TransferFailed(token); // R4
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed(token);
    }

    function _forceApprove(address token, address spender, uint256 amount) internal {
        uint256 cur = IERC20(token).allowance(address(this), spender);
        if (cur == amount) return;
        if (cur != 0) _approve(token, spender, 0);
        _approve(token, spender, amount);
    }

    function _approve(address token, address spender, uint256 amount) internal {
        if (token.code.length == 0) revert ApproveFailed(token); // R4
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0x095ea7b3, spender, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert ApproveFailed(token);
    }

    // no receive()/fallback: the contract cannot accept ETH
}
