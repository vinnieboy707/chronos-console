# Uniswap V4, Algebra and Ramses in the registry

The flash-loan study (`docs/EDGE-EVIDENCE.md`) found that 152 of 253 real attempts on Arbitrum One used a venue the
console could not execute, and that 111 of them used Uniswap V4, which was not in the registry at all. This is what was
added, how each address was proven, what is quotable, and what is executable.

Everything below was verified with live `eth_call` on Arbitrum One on 2026-12-07 by
`tooling/chain-history/edge-evidence/{verify-venues,v4-probe,v4-quoter-probe,validate-v4-math}.cjs` — read-only, public
RPC, no key, nothing signed. An address that did not answer is not in the registry.

## What is registered

| Venue | Addresses | Proven by | Fee model | Quotable? | Executable? |
|---|---|---|---|---|---|
| `uniswap_v4` | PoolManager `0x360E68fa…db9FB32`, Quoter `0x8928074C…8bC5219`, StateView `0x76Fd297e…60f86e9990` | 24,009 bytes at the manager; `owner()` and `protocolFeeController()` answer; all three published Arbitrum quoters answer `poolManager()` with this address; 7 pool ids reproduced from their keys; slot0 and liquidity match StateView and the pools' own Swap logs | per-pool `fee` in pips (1e6 = 100%) **plus** a separate `tickSpacing` | **yes** | **no** |
| `algebra_v1` | factory `0x1a3c9B1d…D35B`, pool `0xB1026b8e…7526` | `poolByPair(WETH,USDC)` returns that pool; `token0()` = WETH; `liquidity()` = 3,130,713,811,115,139; `globalState` sqrtPrice 3.0500775e24 (about $1,487) | adaptive per pool, `globalState` word 2 (read 101) | no | no |
| `ramses_v3` | factory `0xd0019e86…d28b`, quoter `0x00d4FeA3…E124`, pools `0xaF4C…`/`0x3111…`/`0xA9e6…` | `getPool(WETH,USDC,tickSpacing)` returns each pool; the quoter answers for ts=100 ($10 WETH → 5.3696 USDC) and reverts on ts=10 and ts=50, which hold `liquidity()` 0 | `tickSpacing` tiers 10/50/100 plus a per-pool dynamic fee | yes (dust only) | no |

## Uniswap V4: how a pool is named

A V4 pool has no address. Every pool lives inside the one PoolManager, and a pool is named by the hash of its key:

```
poolId = keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))
```

- currencies sorted by address ascending; native ETH is `address(0)`, so it is `currency0` against a token;
- `fee` in hundredths of a bip (1e6 = 100%, so 500 = 0.05%), independent of `tickSpacing` (V4 has no fixed table);
- `hooks` is part of the key: a hooked pool is a different pool and is refused, not guessed at.

The seven ids in `venues.json` came from the manager's own `Swap` logs and were reproduced from their keys: 5 of 14 ids
in a 1,500-block window matched, and each listed pool also decoded to the tick in its own Swap log with `lpFee` equal
to its tier.

## Uniswap V4: where the state is, and the mistake that was made here

State lives in the manager at `mapping(PoolId => State) pools` (slot 6). The entry base is `keccak256(abi.encode(poolId, 6))`,
and the members are **base + n**:

```
base + 0   slot0     = sqrtPriceX96 (160) | tick (24) | protocolFee (24) | lpFee (24)
base + 1   feeGrowthGlobal0X128
base + 2   feeGrowthGlobal1X128
base + 3   liquidity (uint128)
```

On 2026-12-07 this console reported that every word past slot0 read zero, and concluded that V4 depth was unreadable.
That was wrong, and the chain was right. The reads hashed `keccak256(abi.encode(poolId, 6 + offset))` instead of adding
the offset to the hashed base, which is a different slot. Corrected:

```
ETH/USDC 0.05%   base + 3 = 18524092633894279   StateView.getLiquidity = 18524092633894279   its Swap log = the same
WETH/USDC 0.05%  base + 3 =  1995655161652225   StateView.getLiquidity =  1995655161652225
ETH/USDT0 0.05%  base + 3 =  3614052428853744   StateView.getLiquidity =  3614052428853744
keccak256(abi.encode(poolId, 9)) = 0 on all three (the slot that was being read)
```

`test/v4.test.cjs` pins it: `slotOf(id, 3n)` is `base + 3` and is not `keccak256(abi.encode(id, 9))`.

## Uniswap V4: the quoter, and why the console does not use it

The published Arbitrum quoters are `0x8928074CA1b241D8Ec02815881c1Af11E8bC5219` (the deployments feed), `0x3972c00f7ed4885e145823eb7c655375d275a1c5`
(the docs mirror) and `0x5C834B6CAC4173bfE288c5722A38e04B9E366e30` (the msgSender-capable build). All three hold code,
all three answer `poolManager()` with `0x360E68fa…db9FB32`, and **every quote reverts with empty revert data** from an
account holding nothing — both directions, every fee tier, on two independent nodes (arb1 and dRPC). V4Quoter settles
the input currency inside its unlock callback, so it only answers for a caller that already holds or is owed the input;
a read-only scanner is not that caller.

So the console quotes V4 the other way: `lib/v4.cjs` runs the single-range constant-liquidity swap math over
`slot0` and `liquidity`, the same numbers `StateView` returns.

**The quote carries a measured margin.** Quoting 123 consecutive real swaps in three ETH/USDC pools from the state the
previous swap left gives a result 12.5–20.4 bps low (median 14.4, and 0 of 123 over). A V4 quote is therefore a lower
bound by construction and is published 15 bps under the raw math (`MARGIN_BPS`). Anything ranking a V4 leg gets a number
the chain will beat, never one it will miss. `quoteWithQuoter` is kept for the day this runs from a contract or a funded
caller.

## Quotable and sizeable, not executable

`venues.json` says `executable: false, quotable: true`. A V4 market is discovered, priced, quoted and sized like any
other, so the console can see the opportunity and measure it. It is never approved, because a V4 swap needs the
manager's `unlock` → `swap` → `settle`/`take` dance from a contract implementing `unlockCallback`, and the deployed
`ChronosFlashArb` is not that contract. `engine.buildRunParams` already encodes a V4 leg (`dex: 5`) for a `kind 3`
contract whose `V4()` is this manager; nothing in the fleet is that contract yet. The route is reported in
`excludedEdges` as waiting for exactly that.

## The gates this was added for

`lib/gates.cjs`, wired into `lib/scan.cjs` before ranking:

1. **Cost bar** — `10^4 · (gas + premium) / notional` against the route's gross edge in bps. A $10 route at $0.0501 gas
   needs 55 bps; 4.4 bps does not pay a 5 bps premium at any size.
2. **Venue coverage** — every leg must be sendable, not merely priced.
3. **Stale-thin signal** (read-only) — thin pool, price moved, no other pool of the same pair moving in the same
   interval, edge left after the bar.

## Re-verifying

```
env -u ALCHEMY_API_KEY node tooling/chain-history/edge-evidence/verify-venues.cjs      # manager, Algebra, Ramses
env -u ALCHEMY_API_KEY node tooling/chain-history/edge-evidence/v4-probe.cjs           # ids, keys, slot0
env -u ALCHEMY_API_KEY node tooling/chain-history/edge-evidence/v4-quoter-probe.cjs    # quoters, StateView, the slot
env -u ALCHEMY_API_KEY node tooling/chain-history/edge-evidence/validate-v4-math.cjs   # the quote against real swaps
```
