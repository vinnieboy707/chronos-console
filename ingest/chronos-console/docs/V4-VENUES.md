# Uniswap V4, Algebra and Ramses in the registry

The flash-loan study (`docs/EDGE-EVIDENCE.md`) found that 152 of 253 real attempts on Arbitrum One used at least one
venue the console could not execute, and that 111 of them used Uniswap V4, which was not in the registry at all. This
is what was added, how each address was proven, and what is still only a price.

Everything below was verified with live `eth_call` on Arbitrum One on 2026-12-07 by
`tooling/chain-history/edge-evidence/verify-venues.cjs` and `v4-probe.cjs` (read-only, public RPC, no key, nothing
signed). An address that did not answer is not in the registry: a missing venue costs a route, a wrong one costs money.

## What is registered now

| Venue | Address | Proven by | Fee model | Can the console execute it? |
|---|---|---|---|---|
| `uniswap_v4` | PoolManager `0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32` | 24,009 bytes of code; `owner()` = `0x2BAD8182…46CD`; `protocolFeeController()` = `0x6b3C0456…b2Cc`; slot0 read for four tiers and each `lpFee` matches its tier; `tick` matches each pool's own Swap log | per-pool `fee` in pips (1e6 = 100%) **plus** a separate `tickSpacing`; `lpFee` and `protocolFee` are read from slot0 | **No.** Price only, see below |
| `algebra_v1` | factory `0x1a3c9B1d…D35B`, pool `0xB1026b8e…7526` | `poolByPair(WETH,USDC)` returns that pool; `token0()` = WETH; `liquidity()` = 3,130,713,811,115,139; `globalState()` sqrtPrice 3.050077535559e24 (about $1,487, matching V4's $1,482) | adaptive per pool, `globalState` word 2 (read 101); the pricing path uses fee 0 so the rate stays an upper bound | **No.** Quote-only: no verified Algebra quoter, and a swap needs an `algebraSwapCallback` the deployed contract does not implement |
| `ramses_v3` | factory `0xd0019e86…d28b`, quoter `0x00d4FeA3…E124`, pools `0xaF4C…`/`0x3111…`/`0xA9e6…` | `getPool(WETH,USDC,tickSpacing)` returns each pool; the quoter answers `quoteExactInputSingle` for ts=100 ($10 WETH → 5.3696 USDC); it reverts on ts=10 and ts=50, whose pools hold `liquidity()` 0 | `tickSpacing` tiers (10/50/100) plus a per-pool dynamic fee, so the quoter is the only honest price | **No.** Quote-only: the quoter answers, but ts100 holds 221,784,561,092 and quotes about 2.8× off the oracle, so there is nothing to trade |

## Uniswap V4: how a pool is named

A V4 pool has no address. Every pool lives inside the one PoolManager, and a pool is named by the hash of its key:

```
poolId = keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))
```

- `currency0` and `currency1` are sorted by address ascending; native ETH is `address(0)`, so it is always `currency0`
  against a token. Passing them in either order must give the same id (`test/v4.test.cjs` pins this).
- `fee` is in hundredths of a bip: 1e6 = 100%, so 500 = 0.05%. It is independent of `tickSpacing`; V4 has no fixed
  fee-to-spacing table like V3's `feeAmountTickSpacing`.
- `hooks` is part of the key. A non-zero hook is a different pool with behaviour the console does not model, so a
  hooked pool is refused rather than guessed at.

The seven ids in `venues.json` were not copied from a blog. Each was taken from the PoolManager's own `Swap` logs
(`Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)`, pool id in topic 1) and then reproduced from its
key: 5 of 14 ids in a 1,500-block window matched, and the seven listed are those whose key matched *and* whose slot0
decoded to the tick in their own Swap log.

## Uniswap V4: how the price is read

State lives in the manager: `StateLibrary` keeps `mapping(PoolId => State) pools` at slot 6, and slot0 is the first
word of State.

```
slot  = keccak256(abi.encode(poolId, 6))
word  = PoolManager.extsload(slot)            // 0x1e2eaeaf
slot0 = sqrtPriceX96 (160 bits) | tick (24) | protocolFee (24) | lpFee (24)
```

`lib/v4.cjs` does the arithmetic, and `lib/live.cjs` reads it once per scan alongside every other pool's price. The
marginal rate is the spot price less `lpFee`: size-independent, and honest about it.

## What is quote-only, and why

- **Depth is not readable here.** Every State word past slot0 reads zero on this deployment, and raw
  `eth_getStorageAt` agrees with `extsload` — while the same manager's Swap events report liquidity (3.4e19 on one
  pool). So there is no size-dependent quote: `makeQuoter` returns `null` for a V4 market rather than inventing an
  `amountOut` that would clear the cost bar for a route that cannot fill. A V4 market is priced for the cycle graph and
  never sized.
- **No V4 swap call is built.** A V4 swap is `unlock` → `swap(key, params, hookData)` → `settle`/`take` inside an
  `unlockCallback`. That needs a contract implementing the callback, and the deployed `ChronosFlashArb` is not it.
  `engine.buildRunParams` already encodes a V4 leg (`dex: 5`, PoolManager, tick spacing, zero hook) for a `kind 3`
  contract whose `V4()` equals this manager; nothing in the fleet is that contract yet. When one is, the leg encoder is
  ready and only depth reading stands between this venue and execution.

## The gates this was added for

`lib/gates.cjs`, wired into `lib/scan.cjs` before ranking:

1. **Cost bar** — `10^4 · (gas + premium) / notional`, compared with the route's gross edge in bps. A $10 route at
   $0.0501 gas needs 55 bps; a 4.4 bps divergence does not pay a 5 bps premium at any size (tested). A route under its
   bar is rejected before it is ranked, and counted in `indicators.costGate`.
2. **Venue coverage** — every leg must be sendable, not merely priced. A route with a quote-only leg is reported in
   `indicators.excludedEdges` with the venue named, never ranked.
3. **Stale-thin signal** (read-only) — thin pool, price moved, no other pool of the same pair moving in the same
   interval, edge left after the cost bar. It never approves anything; it names pools for the research pass. Depth is
   judged only where the scan reads it (V2 reserves); a concentrated pool's depth is unknown and reported as unknown.

## Re-verifying

```
env -u ALCHEMY_API_KEY node tooling/chain-history/edge-evidence/verify-venues.cjs   # manager, Algebra, Ramses
env -u ALCHEMY_API_KEY node tooling/chain-history/edge-evidence/v4-probe.cjs        # V4 ids, keys, slot0
```

Both are read-only and need no key. `chain.validateVenues` re-checks every entry at startup: the manager must answer its
two getters, each listed key must hash to its id, and each pool must have a price in slot0, or it is dropped.
