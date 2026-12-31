// SPDX-License-Identifier: MIT
// PURPOSE: Solidity source Flash Liquidator V2 for chronos-console.
pragma solidity 0.8.24;

// FlashLiquidatorV2 — Chronos fork (cell C2, 2026-12-15) of the audited FlashLiquidator that is live on Ethereum
// (0xeD36…0Fa) and Base (0xb157…807d), source: vinnieboy707/aave-keeper-base @6102fd1 contracts/FlashLiquidator.sol
// (solc 0.8.26 there). Self-contained (no imports) so this one file is the whole audit surface.
//
// Kept from the audited source, unchanged in behaviour: the one-shot hash binding the callback to the call this
// contract made; the pause checked before the loan and again inside the callback; the deadline checked at the front
// door, before the swap and by the router; the owner-allowlisted packed swap paths (keccak256(path)) and swap target;
// both balances measured as deltas (what Aave really covered, what was really seized), so dust cannot move a floor; the
// capped-repay case (unspent loan counted towards repayment, RepayShortfall by name); the owner-set profit floor on the
// debt covered; allowances reset to zero after the Pool and the router; profit paid to the owner in the same call; the
// Liquidated event's shape (the keeper decodes it).
//
// Changed, each fail-closed, for the findings of the 2026-12-14 audit (cell K):
//  L1 (High)   The only lender was Balancer V2, which is winding down (BIP-928, withdrawal-only since 2026-10-30).
//              Aave V3's flashLoanSimple is now the lender of liquidate(); its callback is bound to the loan exactly
//              like Balancer's (msg.sender = the Pool, initiator = this, hash of asset, amount and params). Balancer is
//              optional: liquidateWithBalancer() needs a vault given at deployment AND the owner's setBalancerEnabled
//              (off by default).
//  L2 (Medium) No price bound on the collateral swap (sandwichable in Ethereum's public mempool). The swap's minimum is
//              now also the seized collateral's value at the Aave oracle (the `oracle` the contract always stored,
//              never a price written here) less an owner-set maximum deviation, in debt-asset units. A zero price or
//              unusable decimals revert (BadPrice / BadDecimals).
//  L3 (Medium) The owner was immutable. Two-step ownership now (transferOwnership + acceptOwnership by the new owner);
//              there is no renounce.
//  L4 (Medium) `oracle` was stored but unused: it is what L2 reads.
//  L5 (Low)    rescueToken could send to any address: it now pays only the owner.
//  L6 (Low)    setOperator took the zero address and the owner: both refused (ZeroAddress / BadRoles). Revoking the
//              operator is an explicit revokeOperator(), so a zero never arrives by mistake.
//  L7          Token calls require code at the token address (a call to an empty address "succeeds" silently).
//  L8 (2026-12-18, reconciliation cell) the swap path is checked against the liquidation it closes: a well-formed
//              Uniswap V3 path (20 + 23·n bytes, n ≥ 1) that starts at the collateral and ends at the debt asset, and a
//              collateral that is not the debt asset (BadRoute). Before, an allowed path for another pair failed later
//              and less clearly (router pull or RepayShortfall); now it is refused before any loan.
//  L9          a zero debtToCover or a zero user is refused before any loan (BadRoute).
//  L10         acceptOwnership logs the new owner before the writes, as ChronosFlashArbV4 does.
//  L11         the oracle bound is checked on the measured swap output too (SwapBelowBound), so a swap target that
//              ignored its own minimum still cannot sell the collateral below the bound.
// Not carried over: the RouteExecutor of the same file (a separate multi-lender path that is not deployed).
// Never deployed by this console: no command sends it (contracts/liquidator/build.cjs only compiles).

interface IERC20Like {
    function balanceOf(address account) external view returns (uint256);
    function decimals() external view returns (uint8);
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IAavePool {
    function flashLoanSimple(address receiverAddress, address asset, uint256 amount, bytes calldata params, uint16 referralCode) external;
    function liquidationCall(address collateralAsset, address debtAsset, address user, uint256 debtToCover, bool receiveAToken) external;
}

interface IBalancerVault {
    function flashLoan(address recipient, address[] calldata tokens, uint256[] calldata amounts, bytes calldata userData) external;
}

/// AaveOracle: prices in the pool's base currency (USD, 8 decimals on Ethereum and Base).
interface IAaveOracle {
    function getAssetPrice(address asset) external view returns (uint256);
}

/// Uniswap V3 SwapRouter02: ExactInputParams has no deadline; multicall(deadline, …) enforces it.
interface ISwapRouter02 {
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(ExactInputParams calldata params) external payable returns (uint256 amountOut);
    function multicall(uint256 deadline, bytes[] calldata data) external payable returns (bytes[] memory results);
}

contract FlashLiquidatorV2 {
    error NotVault();
    error NotPool();
    error NotOwner();
    error NotPendingOwner();
    error NotOperator();
    error Paused();
    error ZeroAddress();
    error NotProfitable(uint256 available, uint256 required);
    error RepayShortfall(uint256 available, uint256 required);
    error ApproveFailed();
    error TransferFailed();
    error NotPending();
    error DeadlineExpired();
    error BadPrice();
    error BadDecimals();
    error BadBps();
    error BadRoles();
    error PathNotAllowed(bytes32 pathHash);
    error SwapTargetNotAllowed(address target);
    error NothingSeized();
    error BadRoute();
    error BalancerDisabled();
    error NoCode(address token);
    error SwapBelowBound(uint256 received, uint256 bound);

    event Liquidated(
        address indexed user,
        address indexed debtAsset,
        address indexed collateralAsset,
        uint256 debtCovered,
        uint256 collateralSeized,
        uint256 flashFee,
        uint256 profit
    );
    event OperatorChanged(address indexed operator);
    event PausedChanged(bool paused);
    event MinProfitBpsChanged(uint256 minProfitBps);
    event MaxDeviationBpsChanged(uint256 maxDeviationBps);
    event BalancerEnabledChanged(bool enabled);
    event PathAllowedChanged(bytes32 indexed pathHash, bool allowed);
    event SwapTargetAllowedChanged(address indexed target, bool allowed);
    event Rescued(address indexed token, address indexed to, uint256 amount);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    /// @notice the largest deviation from the oracle the owner may allow (50 %): a bound looser than that is no bound
    uint256 public constant MAX_DEVIATION_CAP_BPS = 5_000;
    uint8 internal constant LENDER_AAVE = 1;
    uint8 internal constant LENDER_BALANCER = 2;

    IAavePool public immutable pool;
    ISwapRouter02 public immutable router;
    IAaveOracle public immutable oracle;
    /// @notice zero when Balancer was not wired at deployment (then it can never be enabled)
    IBalancerVault public immutable vault;

    address public owner;
    address public pendingOwner;
    address public operator;
    bool public paused;
    /// @notice Balancer loans are off until the owner turns them on (and only with a vault wired at deployment)
    bool public balancerEnabled;
    uint256 public minProfitBps;
    /// @notice L2: the swap must return at least the seized collateral's oracle value in debt units less this share
    uint256 public maxDeviationBps;
    bytes32 public pending;
    mapping(bytes32 => bool) public allowedPath;
    mapping(address => bool) public swapTargetAllowed;

    struct Params {
        address collateralAsset;
        address debtAsset;
        address user;
        uint256 debtToCover;
        bytes swapPath;
        uint256 deadline;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @param vault_ the Balancer V2 vault, or zero to leave Balancer out for good (the deploy plan's default)
    constructor(
        address owner_,
        address operator_,
        address vault_,
        address pool_,
        address router_,
        address oracle_,
        uint256 minProfitBps_,
        uint256 maxDeviationBps_
    ) {
        if (owner_ == address(0) || operator_ == address(0)) revert ZeroAddress();
        if (operator_ == owner_) revert BadRoles();
        if (pool_ == address(0) || router_ == address(0) || oracle_ == address(0)) revert ZeroAddress();
        if (minProfitBps_ > 10_000) revert BadBps();
        if (maxDeviationBps_ == 0 || maxDeviationBps_ > MAX_DEVIATION_CAP_BPS) revert BadBps();
        owner = owner_;
        operator = operator_;
        vault = IBalancerVault(vault_);
        pool = IAavePool(pool_);
        router = ISwapRouter02(router_);
        oracle = IAaveOracle(oracle_);
        minProfitBps = minProfitBps_;
        maxDeviationBps = maxDeviationBps_;
        swapTargetAllowed[router_] = true;
        emit OwnershipTransferred(address(0), owner_);
        emit OperatorChanged(operator_);
    }

    function version() external pure returns (string memory) {
        return "2.0.0";
    }

    // ------------------------------------------------------------------ entry

    /// @notice L1: liquidate with an Aave V3 flash loan of exactly `debtToCover` of the debt asset.
    function liquidate(Params calldata p) external {
        bytes memory data = _open(p);
        bytes32 h = keccak256(abi.encode(LENDER_AAVE, p.debtAsset, p.debtToCover, data));
        pending = h;
        pool.flashLoanSimple(address(this), p.debtAsset, p.debtToCover, data, 0);
        if (pending != bytes32(0)) revert NotPending(); // the pool never called back
    }

    /// @notice the same through Balancer V2, only when the owner enabled it and a vault was wired at deployment
    function liquidateWithBalancer(Params calldata p) external {
        if (!balancerEnabled || address(vault) == address(0)) revert BalancerDisabled();
        bytes memory data = _open(p);
        pending = keccak256(abi.encode(LENDER_BALANCER, p.debtAsset, p.debtToCover, data));
        address[] memory tokens = new address[](1);
        tokens[0] = p.debtAsset;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = p.debtToCover;
        vault.flashLoan(address(this), tokens, amounts, data);
        if (pending != bytes32(0)) revert NotPending();
    }

    function _open(Params calldata p) private view returns (bytes memory) {
        if (msg.sender != owner && msg.sender != operator) revert NotOperator();
        if (paused) revert Paused();
        if (block.timestamp > p.deadline) revert DeadlineExpired();
        if (pending != bytes32(0)) revert NotPending();
        if (p.debtToCover == 0 || p.user == address(0)) revert BadRoute(); // L9
        _checkPath(p.swapPath, p.collateralAsset, p.debtAsset); // L8
        return abi.encode(p);
    }

    /// @notice L8: a Uniswap V3 packed path (token, fee, token, …) from `collateral` to `debt`, at least one pool
    function _checkPath(bytes calldata path, address collateral, address debt) private pure {
        uint256 n = path.length;
        if (collateral == debt || n < 43 || (n - 20) % 23 != 0) revert BadRoute();
        if (address(bytes20(path[0:20])) != collateral || address(bytes20(path[n - 20:n])) != debt) revert BadRoute();
    }

    // -------------------------------------------------------------- callbacks

    /// @notice Aave V3 flashLoanSimple callback. Aave pulls amount + premium after it returns.
    function executeOperation(address asset, uint256 amount, uint256 premium, address initiator, bytes calldata params)
        external
        returns (bool)
    {
        if (msg.sender != address(pool)) revert NotPool();
        if (initiator != address(this)) revert NotPending();
        if (pending == bytes32(0) || keccak256(abi.encode(LENDER_AAVE, asset, amount, params)) != pending) revert NotPending();
        pending = bytes32(0);
        if (paused) revert Paused();
        Params memory p = abi.decode(params, (Params));
        uint256 owed = amount + premium;
        _execute(p, owed, premium);
        _approve(asset, address(pool), owed); // the repayment Aave pulls; nothing more
        return true;
    }

    /// @notice Balancer V2 callback. Must return amounts + feeAmounts to the vault.
    function receiveFlashLoan(address[] calldata tokens, uint256[] calldata amounts, uint256[] calldata feeAmounts, bytes calldata userData)
        external
    {
        if (msg.sender != address(vault) || address(vault) == address(0)) revert NotVault();
        if (tokens.length != 1 || amounts.length != 1 || feeAmounts.length != 1) revert BadRoute();
        if (pending == bytes32(0) || keccak256(abi.encode(LENDER_BALANCER, tokens[0], amounts[0], userData)) != pending) revert NotPending();
        pending = bytes32(0);
        if (paused) revert Paused();
        Params memory p = abi.decode(userData, (Params));
        uint256 owed = amounts[0] + feeAmounts[0];
        _execute(p, owed, feeAmounts[0]);
        _transfer(tokens[0], address(vault), owed);
    }

    // -------------------------------------------------------------- the work

    function _execute(Params memory p, uint256 owed, uint256 flashFee) private {
        _approve(p.debtAsset, address(pool), p.debtToCover);
        (uint256 covered, uint256 seized) = _liquidateAndMeasure(p);
        if (seized == 0) revert NothingSeized();
        _approve(p.debtAsset, address(pool), 0);
        uint256 profit = _settle(p, covered, seized, owed);
        emit Liquidated(p.user, p.debtAsset, p.collateralAsset, covered, seized, flashFee, profit);
    }

    /// @dev Keeps `owed` here for the lender and pays the owner the rest.
    function _settle(Params memory p, uint256 covered, uint256 seized, uint256 owed) private returns (uint256 profit) {
        uint256 unspent = p.debtToCover - covered;
        uint256 required = owed + _profitFloor(covered);
        uint256 need = required > unspent ? required - unspent : 0;
        // L2: never sell below the oracle value of what was seized, less the owner's maximum deviation
        uint256 bound = oracleFloor(p.collateralAsset, p.debtAsset, seized);
        uint256 received = _swapCollateral(p, seized, need > bound ? need : bound);
        // L11: the oracle bound is also checked on the measured output, not only handed to the router as its minimum
        if (received < bound) revert SwapBelowBound(received, bound);
        uint256 available = unspent + received;
        if (available < owed) revert RepayShortfall(available, owed);
        if (available < required) revert NotProfitable(available, required);
        profit = available - owed;
        if (profit > 0) _transfer(p.debtAsset, owner, profit);
    }

    /// @notice L2: the least debt-asset amount `amount` of `collateral` may be sold for: its value at the Aave oracle,
    ///         converted into the debt asset at the oracle, less maxDeviationBps. Reverts on a zero price.
    function oracleFloor(address collateral, address debt, uint256 amount) public view returns (uint256) {
        if (amount == 0) return 0;
        uint256 pc = oracle.getAssetPrice(collateral);
        uint256 pd = oracle.getAssetPrice(debt);
        if (pc == 0 || pd == 0) revert BadPrice();
        uint8 dc = IERC20Like(collateral).decimals();
        uint8 dd = IERC20Like(debt).decimals();
        if (dc > 36 || dd > 36) revert BadDecimals();
        // amount · pc / pd, rescaled from the collateral's decimals to the debt's; rounded down
        uint256 fair = (amount * pc * (10 ** dd)) / (pd * (10 ** dc));
        return (fair * (10_000 - maxDeviationBps)) / 10_000;
    }

    function _profitFloor(uint256 covered) private view returns (uint256) {
        uint256 bps = minProfitBps;
        if (bps == 0 || covered == 0) return 0;
        return (covered * bps) / 10_000;
    }

    /// @return received the debt asset this swap really added here (a balance delta, never the router's return)
    function _swapCollateral(Params memory p, uint256 amountIn, uint256 amountOutMinimum) private returns (uint256 received) {
        if (block.timestamp > p.deadline) revert DeadlineExpired();
        uint256 beforeSwap = IERC20Like(p.debtAsset).balanceOf(address(this));
        bytes32 pathHash = keccak256(p.swapPath);
        if (!allowedPath[pathHash]) revert PathNotAllowed(pathHash);
        if (!swapTargetAllowed[address(router)]) revert SwapTargetNotAllowed(address(router));
        _approve(p.collateralAsset, address(router), amountIn);
        bytes[] memory calls = new bytes[](1);
        calls[0] = abi.encodeCall(
            ISwapRouter02.exactInput,
            (ISwapRouter02.ExactInputParams({ path: p.swapPath, recipient: address(this), amountIn: amountIn, amountOutMinimum: amountOutMinimum }))
        );
        router.multicall(p.deadline, calls);
        _approve(p.collateralAsset, address(router), 0);
        received = _increase(beforeSwap, IERC20Like(p.debtAsset).balanceOf(address(this)));
    }

    function _liquidateAndMeasure(Params memory p) private returns (uint256 covered, uint256 seized) {
        uint256 debtBefore = IERC20Like(p.debtAsset).balanceOf(address(this));
        uint256 collateralBefore = IERC20Like(p.collateralAsset).balanceOf(address(this));
        pool.liquidationCall(p.collateralAsset, p.debtAsset, p.user, p.debtToCover, false);
        covered = _decrease(debtBefore, IERC20Like(p.debtAsset).balanceOf(address(this)));
        seized = _increase(collateralBefore, IERC20Like(p.collateralAsset).balanceOf(address(this)));
    }

    function _decrease(uint256 before, uint256 afterBalance) private pure returns (uint256) {
        return before > afterBalance ? before - afterBalance : 0;
    }

    function _increase(uint256 before, uint256 afterBalance) private pure returns (uint256) {
        return afterBalance > before ? afterBalance - before : 0;
    }

    // ------------------------------------------------------------------ owner

    /// @notice L3: step one of an ownership move; the new owner must accept. Never the operator (one key, both roles).
    function transferOwnership(address next) external onlyOwner {
        if (next == address(0)) revert ZeroAddress();
        if (next == operator) revert BadRoles();
        pendingOwner = next;
        emit OwnershipTransferStarted(owner, next);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        if (msg.sender == operator) revert BadRoles();
        emit OwnershipTransferred(owner, msg.sender); // L10: the log names the new owner before the writes
        pendingOwner = address(0);
        owner = msg.sender;
    }

    /// @notice L6: a new hot keeper key; never zero (use revokeOperator) and never the owner
    function setOperator(address operator_) external onlyOwner {
        if (operator_ == address(0)) revert ZeroAddress();
        if (operator_ == owner || operator_ == pendingOwner) revert BadRoles();
        operator = operator_;
        emit OperatorChanged(operator_);
    }

    /// @notice only the owner may liquidate afterwards
    function revokeOperator() external onlyOwner {
        operator = address(0);
        emit OperatorChanged(address(0));
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedChanged(paused_);
    }

    function setMinProfitBps(uint256 minProfitBps_) external onlyOwner {
        if (minProfitBps_ > 10_000) revert BadBps();
        minProfitBps = minProfitBps_;
        emit MinProfitBpsChanged(minProfitBps_);
    }

    /// @notice L2: how far below the oracle value the swap may sell (basis points, 1 … MAX_DEVIATION_CAP_BPS)
    function setMaxDeviationBps(uint256 bps) external onlyOwner {
        if (bps == 0 || bps > MAX_DEVIATION_CAP_BPS) revert BadBps();
        maxDeviationBps = bps;
        emit MaxDeviationBpsChanged(bps);
    }

    /// @notice L1: Balancer loans, off by default; enabling needs a vault wired at deployment
    function setBalancerEnabled(bool enabled) external onlyOwner {
        if (enabled && address(vault) == address(0)) revert BalancerDisabled();
        balancerEnabled = enabled;
        emit BalancerEnabledChanged(enabled);
    }

    function setPathAllowed(bytes calldata path, bool allowed) external onlyOwner {
        bytes32 pathHash = keccak256(path);
        allowedPath[pathHash] = allowed;
        emit PathAllowedChanged(pathHash, allowed);
    }

    function setSwapTarget(address target, bool allowed) external onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        swapTargetAllowed[target] = allowed;
        emit SwapTargetAllowedChanged(target, allowed);
    }

    /// @notice L5: tokens stranded here go to the owner, nowhere else
    function rescueToken(address token, uint256 amount) external onlyOwner {
        _transfer(token, owner, amount);
        emit Rescued(token, owner, amount);
    }

    // --------------------------------------------------------- token helpers

    function _approve(address token, address spender, uint256 amount) private {
        if (token.code.length == 0) revert NoCode(token); // L7
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IERC20Like.approve.selector, spender, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert ApproveFailed();
    }

    function _transfer(address token, address to, uint256 amount) private {
        if (token.code.length == 0) revert NoCode(token); // L7
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IERC20Like.transfer.selector, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
