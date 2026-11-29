# Sushi for Chronos: ranked integration plan

Ranked by expected profit per hour of effort, and aligned with the top-arbitrager research:
- Liquidations come first.
- DEX-DEX arbitrage is pennies, and `chronos study` is its go/no-go gate.
- Local pool math is the big unlock.

Facts are in FACTS.md. [ASSESS] marks judgement.

| # | Item | Honest value | Effort | Go/no-go measurement FIRST | Files to touch (later code cell) | Key / env | Real counterpart for each test stand-in |
|---|---|---|---|---|---|---|---|
| 1 | **Venue-gap feed**: a daily `GET /liquidity-providers/v7/42161` (free, no key), diffed against venues.json and reported by the VP | Information, not money, and the cheapest item on the list. It tells `chronos study` which families to look for (Fluid, Maverick2, RamsesV3, DackieSwap, UniV4, SushiSwapV4, Wagmi, …) | S (an hour) | `chronos study`: for each missing family, the winning arbitrages that touch its pools. Add a venue only if its reachable count and median net pass the GATE | lib/vpaudit.cjs or lib/insights.cjs (report only); research.cjs SWAPS when a family's Swap topic is known | none (keyless); `SUSHI_API_KEY` optional | Stand-in: a recorded provider list. Real counterpart: the live call in verify-real's data-apis check (200 + JSON array containing "SushiSwapV3") |
| 2 | **Sushi `/quote/v7` with `onlyPools=`** as an independent quote of the exact pools of a route we found | **Pennies.** It is a second opinion off-chain, useful in shadow tests to catch a wrong local-math or quoter result. It does not make money itself | S | — | lib/shadow.cjs (optional cross-check line) | `SUSHI_API_KEY` (format-only, optional) | It is itself the real counterpart for our local math; its own stand-in in unit tests must be backed by a live call in verify-real |
| 3 | **SushiSwap V4 (CL on the Infinity Vault 0xeb4f…54b2) as a venue, and possibly as a lender** | Unknown. [ASSESS] An Infinity-style Vault uses lock/settle flash accounting like Uniswap V4, so it may lend fee-free. **That is not documented in the pages ingested, and the Vault's holdings were not read.** Treat it as a hypothesis | M–L (new pool kind; contract leg) | (a) Read the Vault's `balanceOf` for WETH/USDC/USDT0. (b) `chronos study` count of winning arbitrages touching SushiSwapV4 pools | lib/live.cjs (lender read), venues.json, contract | none | Fixture Vault balance: the real `balanceOf(0xeb4f…)` at a pinned block |
| 4 | **`/swap/v7` (RedSnwapper) execution** | **No-go** for arbitrage. Its route is built off-chain and sent to a facade from a wallet or a proxy, so it cannot be one leg priced atomically against our flash loan without trusting stale off-chain data | — | — | — | — | — |

## Bottom line
- Sushi's real value to Chronos is item 1: a free, keyless list of the venues we do not scan, feeding `chronos study`.
- Everything else is pennies or a hypothesis.
