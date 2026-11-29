# Uniswap for Chronos: ranked integration plan

Ranked by expected profit per hour of effort, and aligned with the top-arbitrager research:
- Liquidations come first.
- DEX-DEX arbitrage is pennies, and `chronos study` is its go/no-go gate.
- Local pool math is the big unlock.

Facts are in FACTS.md. [ASSESS] marks judgement.

| # | Item | Honest value | Effort | Go/no-go measurement FIRST | Files to touch (later code cell) | Key / env | Real counterpart for each test stand-in |
|---|---|---|---|---|---|---|---|
| 0 | (Context) **Liquidations first**: V4 PoolManager (fee 0, verified) is already a lender the contract can use. Nothing Uniswap-specific is needed for liquidations beyond the swap leg that sells the seized collateral, which existing V3 routers cover | Value comes from `chronos liquidations`, not from Uniswap | — | `chronos liquidations` verdict | — | — | — |
| 1 | **Local V3 pool math** (tick-walk from `slot0` + `liquidity` + initialized ticks via TickLens 0xbfd8…F573) to size and screen routes without one QuoterV2 eth_call per candidate | **The big unlock** in the research: more routes priced per block, sized exactly, at lower RPC cost. It is still DEX-DEX, so profit per trade stays **pennies** unless the study says otherwise. What it buys is reach and speed | M–L | `chronos study`: the share of winning arbitrage that is reachable with our venues. If reach is low because of quote latency or count (not missing venues), go | lib/cycles.cjs (exact out-for-in, replacing the upper-bound `rate`), lib/live.cjs (tick reads), lib/scan.cjs (use local sizes; keep the quoter as the final check) | none | Local math is the stand-in. Its real counterpart: QuoterV2 `quoteExactInputSingle` on the same pool at the same pinned block, asserted equal in verify-real |
| 2 | **V4 pools as a venue** (StateView `getSlot0`/`getLiquidity` for state, V4Quoter for quotes; the swap leg inside the PoolManager `unlock` that the v2.3 contract already enters for loans) | Unknown until measured. study.cjs already labels V4 swaps "not in venues.json", so the gate is one query away. Hooks can make pools unpriceable: hook-free pools only at first | L (contract leg + pool discovery by `Initialize` logs) | Run `chronos study`. Count winning arbitrages whose pools include `uniswap_v4 (not in venues.json)` and their median net. Below the GATE (50/day, $0.10) = no-go | lib/chain.cjs (discovery), venues.json (`uniswap_v4` kind), lib/cycles.cjs, the contract (owner approves) | none (`CHRONOS_UNI_V4` exists) | Fixture pool state: the real StateView `getSlot0(poolId)` at a pinned block. Fixture quote: the real V4Quoter at the same block |
| 3 | **UniswapX Dutch_V3 filling** (poll the feed, ≤4 RPS, no key; fill with an executor via `executeWithCallback`, sourcing output from our pools) | **Pennies to small.** [PRIOR] About 30 fills a day on Arbitrum, one filler with about 77%: a concentrated, competed niche. Needs a new executor contract | M–L | 24 h passive poll of `orderStatus=filled&chainId=42161&orderType=Dutch_V3`: count, filler concentration, and our AMM price vs the fill price for each order. No-go unless ≥ $1 median edge on ≥ 10 orders a day | new lib/uniswapx.cjs (read-only first), later a contract | none (feed is keyless); proposed `CHRONOS_UNISWAPX=off/watch` | Recorded order JSON: a real order fetched from api.uniswap.org/v2/orders and decoded with the UniswapX SDK; reactor address from the order checked against 0xB274…a87c |
| 4 | **Trading API `/v1/quote`** as an independent cross-check of our best route (`protocols=V2,V3,V4`) | **Pennies.** It is off-chain, at 6 RPS, and its calldata goes through the Universal Router from a wallet, not our flash-loan contract. Use it only as a slow-loop sanity check and V4-route discovery | S (key already in catalog) | Not needed | lib/vpaudit.cjs or a slow-loop helper | `UNISWAP_API_KEY` (exists; propose nothing) | Already real: verify-real's data-apis check calls GET /v1/supported_chains with the key |

## Bottom line
- Spend effort on item 1 (local math), gated by `chronos study`.
- Item 2 is the next measurement to run, because the study already flags V4 pools.
- Items 3 and 4 are pennies.
