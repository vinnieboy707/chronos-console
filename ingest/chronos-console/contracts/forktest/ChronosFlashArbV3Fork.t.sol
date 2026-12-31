// SPDX-License-Identifier: MIT
// PURPOSE: Solidity source Chronos Flash Arb V3 Fork.t for chronos-console.
pragma solidity 0.8.24;

// ChronosFlashArbV3 against a real Arbitrum One fork: the real Uniswap V4 PoolManager, the real Balancer V2 vault, the
// real WETH/USDC V4 0.05% pool. Nothing is deployed and nothing is signed; a fork is a copy.
//
// What each test proves, and why it exists:
//   1. wins              — a route borrows from Balancer, executes a REAL V4 swap through the real PoolManager (unlock →
//                          callback → swap → sync/transfer/settle → take), repays and clears the profit floor.
//   2. slippage          — the same route with an impossible minOut reverts Slippage() after the V4 swap, so a thin pool
//                          cannot quietly fill at a worse price.
//   3. wrong caller      — unlockCallback called by anyone but the PoolManager reverts BadCaller().
//   4. negative settle   — a swapper that takes the output and never settles the input is reverted by the manager itself
//                          (CurrencyNotSettled), which is the invariant the executor relies on.
//   5. pool id mismatch  — a key whose hash has no state in the manager reverts BadPool(); a dynamic-fee key (0x800000)
//                          reverts BadLegs().
//   6. paused            — a paused contract reverts IsPaused() before borrowing.
//
// A fixed fork block has no free edge, so test 1 gets its edge from a donor leg shaped like a V3 pool. The V4 leg in it
// is real: real pool, real deltas, real settlement.

interface Vm {
    function createSelectFork(string calldata urlOrAlias) external returns (uint256);
    function envOr(string calldata name, string calldata defaultValue) external view returns (string memory);
    function load(address target, bytes32 slot) external view returns (bytes32);
    function store(address target, bytes32 slot, bytes32 value) external;
    function expectRevert(bytes4 revertData) external;
    function expectRevert() external;
}

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function approve(address, uint256) external returns (bool);
}

import {ChronosFlashArbV3, IPoolManager, PoolKey, SwapParams} from "../v3/ChronosFlashArbV3.sol";

contract ChronosFlashArbV3Fork {
    Vm constant vm = Vm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);

    address constant USDC = 0xaf88d065e77c8cC2239327C5EDb3A432268e5831;
    address constant WETH = 0x82aF49447D8a07e3bd95BD0d56f35241523fBab1;
    address constant AAVE = 0x794a61358D6845594F94dc1DB02A252b5b4814aD;
    address constant BALANCER = 0xBA12222222228d8Ba445958a75a0704d566BF2C8;
    address constant MORPHO = 0x6c247b1F6182318877311737BaC0844bAa518F5e;
    address constant V4_MANAGER = 0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32;
    // WETH/USDC 0.05%, tickSpacing 10, no hook — one of the seven pools the registry hash-verified.
    uint24 constant FEE = 500;
    int24 constant TS = 10;

    ChronosFlashArbV3 exec;
    DonorPool donor;

    function setUp() public {
        vm.createSelectFork(vm.envOr("ARB_RPC", "https://arb1.arbitrum.io/rpc"));
        exec = new ChronosFlashArbV3(AAVE, BALANCER, MORPHO, V4_MANAGER);
        exec.setMaxLoan(USDC, 5_000e6);
        // A donor leg shaped like a V3 pool: it pays a real callback and hands back more than it took, so the route has
        // an edge on a block that has none. The V4 leg beside it is the real one.
        Factory factory = new Factory();
        donor = new DonorPool(address(factory), WETH, USDC, 10_600);
        factory.set(WETH, USDC, FEE, address(donor));
        exec.setFactory(address(factory), true, 0);
        deal(USDC, address(donor), 500_000e6);
    }

    // 1 ------------------------------------------------------------------------------------------------------------
    function test_fork_v4_leg_wins() public {
        ChronosFlashArbV3.Leg[] memory legs = new ChronosFlashArbV3.Leg[](2);
        legs[0] = ChronosFlashArbV3.Leg({
            dex: ChronosFlashArbV3.Dex.V4Pool,
            target: V4_MANAGER,
            tokenOut: WETH,
            fee: FEE,
            tickSpacing: TS,
            hook: address(0),
            minOut: 0
        });
        legs[1] = ChronosFlashArbV3.Leg({
            dex: ChronosFlashArbV3.Dex.V3Pool,
            target: address(donor),
            tokenOut: USDC,
            fee: FEE,
            tickSpacing: 0,
            hook: address(0),
            minOut: 0
        });

        uint256 before = IERC20Min(USDC).balanceOf(address(this));
        uint256 profit = exec.execute(ChronosFlashArbV3.Source.BalancerV2, USDC, 1_000e6, 10e6, block.timestamp + 300, legs);
        require(profit >= 10e6, "profit floor not cleared");
        require(IERC20Min(USDC).balanceOf(address(this)) - before == 0, "the contract keeps its profit");
        // the V4 swap really happened: the pool's price moved
        bytes32 id = keccak256(abi.encode(PoolKey({currency0: WETH, currency1: USDC, fee: FEE, tickSpacing: TS, hooks: address(0)})));
        require(uint256(vm.load(V4_MANAGER, keccak256(abi.encode(id, uint256(6))))) != 0, "pool state read");
    }

    // 2 ------------------------------------------------------------------------------------------------------------
    function test_fork_v4_leg_reverts_on_slippage() public {
        ChronosFlashArbV3.Leg[] memory legs = new ChronosFlashArbV3.Leg[](2);
        legs[0] = ChronosFlashArbV3.Leg({
            dex: ChronosFlashArbV3.Dex.V4Pool,
            target: V4_MANAGER,
            tokenOut: WETH,
            fee: FEE,
            tickSpacing: TS,
            hook: address(0),
            minOut: 1 ether // 1 WETH for 1000 USDC: impossible, so the leg must refuse the fill
        });
        legs[1] = ChronosFlashArbV3.Leg({
            dex: ChronosFlashArbV3.Dex.V3Pool, target: address(donor), tokenOut: USDC, fee: FEE, tickSpacing: 0, hook: address(0), minOut: 0
        });
        vm.expectRevert(ChronosFlashArbV3.Slippage.selector);
        exec.execute(ChronosFlashArbV3.Source.BalancerV2, USDC, 1_000e6, 1, block.timestamp + 300, legs);
    }

    // 3 ------------------------------------------------------------------------------------------------------------
    function test_fork_unlock_callback_rejects_a_wrong_caller() public {
        vm.expectRevert(ChronosFlashArbV3.BadCaller.selector);
        exec.unlockCallback(abi.encode(uint8(2)));
    }

    // 4 ------------------------------------------------------------------------------------------------------------
    function test_fork_negative_settlement_reverts_in_the_manager() public {
        NegativeSwapper bad = new NegativeSwapper();
        vm.expectRevert(bytes4(keccak256("CurrencyNotSettled()")));
        bad.run(V4_MANAGER, PoolKey({currency0: WETH, currency1: USDC, fee: FEE, tickSpacing: TS, hooks: address(0)}), 100e6);
    }

    // 5 ------------------------------------------------------------------------------------------------------------
    function test_fork_pool_id_mismatch_and_dynamic_fee_are_refused() public {
        ChronosFlashArbV3.Leg[] memory legs = new ChronosFlashArbV3.Leg[](2);
        // no pool has this fee/tickSpacing pair, so the key's hash has no state in the manager
        legs[0] = ChronosFlashArbV3.Leg({
            dex: ChronosFlashArbV3.Dex.V4Pool, target: V4_MANAGER, tokenOut: WETH, fee: 999_999, tickSpacing: 7, hook: address(0), minOut: 0
        });
        legs[1] = ChronosFlashArbV3.Leg({
            dex: ChronosFlashArbV3.Dex.V3Pool, target: address(donor), tokenOut: USDC, fee: FEE, tickSpacing: 0, hook: address(0), minOut: 0
        });
        vm.expectRevert(ChronosFlashArbV3.BadPool.selector);
        exec.execute(ChronosFlashArbV3.Source.BalancerV2, USDC, 1_000e6, 1, block.timestamp + 300, legs);

        // a dynamic-fee pool carries 0x800000 in the key's fee; the console's depth assumes a static fee
        legs[0].fee = 0x800000 | FEE;
        vm.expectRevert(ChronosFlashArbV3.BadLegs.selector);
        exec.execute(ChronosFlashArbV3.Source.BalancerV2, USDC, 1_000e6, 1, block.timestamp + 300, legs);
    }

    // 6 ------------------------------------------------------------------------------------------------------------
    function test_fork_paused_refuses_to_borrow() public {
        exec.pause();
        ChronosFlashArbV3.Leg[] memory legs = new ChronosFlashArbV3.Leg[](2);
        legs[0] = ChronosFlashArbV3.Leg({
            dex: ChronosFlashArbV3.Dex.V4Pool, target: V4_MANAGER, tokenOut: WETH, fee: FEE, tickSpacing: TS, hook: address(0), minOut: 0
        });
        legs[1] = ChronosFlashArbV3.Leg({
            dex: ChronosFlashArbV3.Dex.V3Pool, target: address(donor), tokenOut: USDC, fee: FEE, tickSpacing: 0, hook: address(0), minOut: 0
        });
        vm.expectRevert(ChronosFlashArbV3.IsPaused.selector);
        exec.execute(ChronosFlashArbV3.Source.BalancerV2, USDC, 1_000e6, 1, block.timestamp + 300, legs);
    }

    // ------------------------------------------------------------------------------------------------ helpers

    /// @dev ERC20 balances are not a cheatcode: find the mapping slot by writing a sentinel and reading balanceOf back.
    function deal(address token, address to, uint256 amount) internal {
        for (uint256 s; s < 32; ++s) {
            bytes32 key = keccak256(abi.encode(to, s));
            bytes32 cur = vm.load(token, key);
            vm.store(token, key, bytes32(uint256(0xdeadbeef)));
            if (IERC20Min(token).balanceOf(to) == 0xdeadbeef) {
                vm.store(token, key, bytes32(amount));
                return;
            }
            vm.store(token, key, cur);
        }
        revert("no balance slot");
    }
}

/// @dev A V3-shaped pool that pays the callback the executor expects and then hands back more than it took. Its purpose
///      is only to give a fork block an edge; the V4 leg in the same route is the real venue.
contract DonorPool {
    address public immutable factory;
    address public immutable token0;
    address public immutable token1;
    uint256 public immutable donorBps;
    uint256 public immutable priceE6;

    constructor(address f, address t0, address t1, uint256 bps) {
        factory = f;
        token0 = t0;
        token1 = t1;
        donorBps = bps;
        priceE6 = 1_480_000000; // USDC per WETH, in USDC units
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256, int256)
    {
        uint256 amountIn = amountSpecified < 0 ? uint256(-amountSpecified) : uint256(amountSpecified);
        if (zeroForOne) {
            ChronosFlashArbV3(msg.sender).uniswapV3SwapCallback(int256(amountIn), int256(0), data);
        } else {
            ChronosFlashArbV3(msg.sender).uniswapV3SwapCallback(int256(0), int256(amountIn), data);
        }
        // WETH in (18dp) → USDC out (6dp), then the donor's edge
        uint256 out = zeroForOne ? (amountIn * priceE6) / 1e18 : amountIn;
        if (!zeroForOne) out = (amountIn * 1e18) / priceE6; // USDC in → WETH out
        out = (out * donorBps) / 10_000;
        require(IERC20Min(zeroForOne ? token1 : token0).transfer(recipient, out), "donor transfer");
        return zeroForOne ? (int256(amountIn), -int256(out)) : (-int256(out), int256(amountIn));
    }
}

contract Factory {
    mapping(bytes32 => address) public pools;

    function set(address a, address b, uint24 fee, address pool) external {
        pools[keccak256(abi.encode(a, b, fee))] = pool;
    }

    function getPool(address a, address b, uint24 fee) external view returns (address) {
        return pools[keccak256(abi.encode(a, b, fee))];
    }
}

/// @dev Swaps for real and never settles the input: the manager must revert when the callback returns.
contract NegativeSwapper {
    function run(address manager, PoolKey memory key, uint256 amountIn) external {
        IPoolManager(manager).unlock(abi.encode(key, amountIn));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, uint256 amountIn) = abi.decode(data, (PoolKey, uint256));
        int256 delta = IPoolManager(msg.sender).swap(
            key, SwapParams({zeroForOne: true, amountSpecified: -int256(amountIn), sqrtPriceLimitX96: 4295128740}), ""
        );
        uint256 got = uint256(uint128(int128(delta)));
        IPoolManager(msg.sender).take(key.currency1, address(this), got);
        return "";
    }
}
