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

**Correction (2026-12-18).** The empty reverts below came from this console's calldata, not from the quoter. The
2026-12-07 probe encoded the pre-release 4-argument shape `(key, zeroForOne, uint128, uint160 sqrtPriceLimitX96)`,
whose selector the released V4Quoter does not have. The released `IV4Quoter.quoteExactInputSingle` takes one struct,
`QuoteExactSingleParams { poolKey, zeroForOne, uint128 exactAmount, bytes hookData }` (github.com/uniswap/v4-periphery).
Measured 2026-12-18 through Blockscout's `read_contract` on Arbitrum One from no particular account: the struct call to
`0x8928074C…C5219` answered 0.01 WETH → 15004444 USDC on WETH/USDC 0.05% (gas estimate 42717); the 4-argument call
reverted with `0x`. `quoteWithQuoter` now sends the struct. The listed pools below still use the slot0 + liquidity math;
the quote-only pools (next section but one) use the quoter. The paragraph that follows is kept as the record of what was
believed on 2026-12-07.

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

## Executable since 3.1.0

`venues.json` now says `executable: true, quotable: true`, and that is not a claim on paper. `ChronosFlashArbV3` 3.1.0
sends a V4 leg exactly as the docs describe it: `unlock(abi.encode(...))`, an `unlockCallback` that only the PoolManager
may call (and only while the contract's own guard is entered), then `swap(PoolKey, SwapParams, hookData)`,
`sync`/`transfer`/`settle` for the input, `take` for the output, and a zero delta for both currencies when it returns. The
manager reverts `CurrencyNotSettled()` otherwise, so the callback cannot end in debt.

The key is built from the pool's own `currency0`, `currency1`, `fee` and `tickSpacing`, with `hooks` pinned to zero (a
hook can return a delta and change the amount; nothing here allowlists hooks). The pool's id is
`keccak256(abi.encode(key))`, and the key is refused with `BadPool()` unless the manager holds state for that id — so a
wrong fee or tick spacing can no longer unlock and swap into nothing. A dynamic-fee key (the `0x800000` flag) is refused
with `BadLegs()`, because the depth this console quotes assumes a static fee.

Six Foundry tests on an Arbitrum fork prove it against the real manager, the real Balancer vault and the real WETH/USDC
0.05% pool: a winning route (real swap, 0.6702 WETH out for 1000 USDC in, repaid, floor cleared), a slippage revert, a
wrong-caller callback, a settlement left negative (the manager reverts), a pool-id mismatch, and paused. The fork runs
Cancun because the manager's deltas live in transient storage. See `docs/CONTRACTS.md` and
`contracts/forktest/ChronosFlashArbV3Fork.t.sol`.

`quoteWithQuoter` answers from any account once it sends the released struct (see the correction above).

## Quote-only pools from Initialize logs (unreleased)

Every other hookless, static-fee V4 pool between scan tokens is found and measured, never sent (`lib/v4.cjs`
`discoverQuoteOnly`, wired in `lib/chain.cjs` discoverMarkets and makeQuoter).

| What | How |
| --- | --- |
| Addresses | PoolManager `0x360E68fa…9FB32`, StateView `0x76Fd297e…e9990`, V4Quoter `0x8928074C…C5219`, as Uniswap's v4 deployments page lists them for Arbitrum One (read 2026-12-18). Not trusted from the page: before every discovery `checkAddresses` asks the chain for code at all three and for `StateView.poolManager()` and `V4Quoter.poolManager()`, which must both be the PoolManager. Rechecked 2026-12-18 through Blockscout: both return `0x360E68fa…9FB32`. |
| Finding pools | `eth_getLogs` for the PoolManager's `Initialize` with currency0 and currency1 both scan tokens (one filter, OR-lists in topics 2 and 3), from `initFromBlock` 297842872, the PoolManager's creation block (creation tx `0x6ef4f5c1…`, Blockscout, 2026-12-18). Windows of `initLogSpan` blocks, halved when the node refuses one, stopped below `initLogMinSpan`, at most `initLogChunks` windows per discovery. The cursor and every kept key are in `data/v4_init_logs.json`, so a later discovery reads only new blocks. A window that failed is never counted as read. |
| Kept | the logged id is the hash of the logged key; hooks `address(0)`; no 0x800000 dynamic-fee flag; both currencies ERC-20 scan tokens; and at the discovery block (StateView through Multicall3) a price, liquidity above zero and a live `lpFee` equal to the key's fee. A pool already listed in venues.json stays on the listed path. |
| Refused, with the reason | hooked, dynamic-fee, native-ETH (currency `address(0)`), unsorted or malformed keys, ids that do not hash from their key, live `lpFee` different from the key |
| Market | `executable: false`, `quoteOnly: true`. `contractinfo.legMode` answers `none` for it on every contract, `blocked()` names no owner call, and `engine.buildRunParams` and `encode.build` each refuse to encode it. |
| Quotes | `V4Quoter.quoteExactInputSingle(QuoteExactSingleParams)` by eth_call through the scan's batcher, at the scan's block. The quoter is not a view function and is never sent. A revert is no quote, never zero. |
| Reports | per scan `indicators.v4QuoteOnly` (routes through a quote-only pool; how many would count; their quoted amounts after costs; the best; the discovery state). A route counts when every other leg is route-ready, it clears the cost bar and its quoted amount after costs reaches the floor. `lib/session.cjs` counts those as episodes of their own: `summary().v4QuoteOnly`, `inVerdict: false`. |
| Real check | `chronos verify-real v4-quote`: the three addresses, then at one block a real V4Quoter quote (WETH/USDC 0.05%, 0.01 WETH and 10 USDC) against the StateView estimate with the full swap fee (lpFee plus protocol fee, `ProtocolFeeLibrary.calculateSwapFee`); it fails when they differ by more than that fee. The recorded block in `test/fixtures/v4-arb-weth-usdc-500.json` (2026-12-14, protocol fee 125 pips each way) matches to the unit in both directions. |

**Not measured yet.** How many `eth_getLogs` windows a full backfill costs on a given node: it depends on the window the
provider accepts (a 100-block cap would make the first backfill tens of thousands of calls, so `initLogMinSpan` stops it
instead). Read `chronos calls` before and after the first discovery on the device that runs the engine.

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
