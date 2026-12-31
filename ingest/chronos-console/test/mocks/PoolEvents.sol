// SPDX-License-Identifier: MIT
// PURPOSE: Solidity source Pool Events for chronos-console.
pragma solidity ^0.8.20;
// TEST ONLY: pools that change their state the way the real ones do and emit the real events for it, so the websocket log
// subscription (lib/blockfeed.cjs) and the pool-state tracker (lib/poolstate.cjs) are exercised against real logs on the
// local EVM. The fixtures' MockV3Pool and MockV2Pair emit no events, so they cannot stand in for this.

// A Uniswap V3 pool's slot0 layout (word 0: sqrtPriceX96) and its Swap event, byte for byte the real signature.
contract EvV3Pool {
    uint160 public sqrtPriceX96;
    int24 public tick;
    uint128 public liquidity = 1e18;
    event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick);
    constructor(uint160 p) { sqrtPriceX96 = p; }
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) { return (sqrtPriceX96, tick, 0, 1, 1, 0, true); }
    /// a swap: the price moves and Swap is emitted, as UniswapV3Pool.swap does
    function swapTo(uint160 p) external { sqrtPriceX96 = p; emit Swap(msg.sender, msg.sender, 1, -1, p, liquidity, tick); }
}

// A Uniswap V2 pair's reserves and its Sync event (emitted on every swap, mint, burn and sync()), plus its Swap event.
contract EvV2Pair {
    uint112 private reserve0;
    uint112 private reserve1;
    uint32 private stamp;
    event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to);
    event Sync(uint112 reserve0, uint112 reserve1);
    constructor(uint112 r0, uint112 r1) { reserve0 = r0; reserve1 = r1; }
    function getReserves() external view returns (uint112, uint112, uint32) { return (reserve0, reserve1, stamp); }
    /// a swap: Swap then Sync, in UniswapV2Pair's order
    function swapTo(uint112 r0, uint112 r1) external { emit Swap(msg.sender, 1, 0, 0, 1, msg.sender); _update(r0, r1); }
    /// a mint or burn: the reserves change with Sync and no Swap
    function mintTo(uint112 r0, uint112 r1) external { _update(r0, r1); }
    function _update(uint112 r0, uint112 r1) private { reserve0 = r0; reserve1 = r1; stamp = uint32(block.timestamp); emit Sync(r0, r1); }
}
