# Uniswap: facts for Chronos (Arbitrum One, 42161)

Ingested 2026-11-28 by honeycomb cell D2 with Firecrawl. The docs now live at developers.uniswap.org/docs (per-page
Markdown at `<page>.md`). Raw pages are in `raw/`. On-chain checks: Blockscout MCP, same day.

Legend:
- **[FACT]** means the docs say it.
- **[CHAIN]** means it was read on chain today.
- **[PRIOR]** means it comes from the lost previous run and was not re-checked today.

## 1. Sources ingested
- https://docs.uniswap.org/llms.txt (redirect content: developers.uniswap.org index), saved as `llms.txt.md`
- https://developers.uniswap.org/docs/trading/swapping-api/getting-started.md
- https://developers.uniswap.org/docs/trading/swapping-api/start-building/integration-guide.md
- https://developers.uniswap.org/docs/trading/swapping-api/faqs.md
- https://developers.uniswap.org/docs/protocols/v3/deployments/v3-arbitrum-deployments.md
- https://developers.uniswap.org/docs/protocols/v4/deployments.md (saved as `v4-deployments.md`)
- https://developers.uniswap.org/docs/protocols/v4/concepts/flash-accounting.md
- https://developers.uniswap.org/docs/protocols/v4/guides/state-view.md
- https://developers.uniswap.org/docs/liquidity/uniswapx/filling/dutch-v3-chains/filling-on-dutch-v3-chains.md
- https://developers.uniswap.org/docs/liquidity/uniswapx/deployments.md

## 2. Trading API (trade-api.gateway.uniswap.org)
- **Auth** [FACT] (integration-guide, faqs):
  - Every request needs an API key in the `x-api-key` header, plus `Content-Type: application/json` and `Accept: application/json`.
  - Keys come from https://developers.uniswap.org/dashboard. A free developer account is enough.
  - The API is free, with no per-call cost.
  - A 401 means an invalid key or headers that are wrong in any way.
- **Rate limit** [FACT] (faqs): "each API key is rate limited to **6 requests per second**". You can ask for more through the Help form. Going over returns 429.
- **Endpoints** [FACT] (integration-guide):
  - POST `/v1/quote`
  - POST `/v1/check_approval`
  - POST `/v1/swap`
  - POST `/v1/order` (UniswapX)
  - GET `/v1/swaps`
  - GET `/v1/orders`
  - POST `/v1/swap_5792`
  - POST `/v1/swap_7702`
  - OpenAPI spec: https://trade-api.gateway.uniswap.org/v1/api.json
- **`protocols` values** [FACT]: `V2`, `V3`, `V4`, `UNISWAPX_V2`, `UNISWAPX_V3`. Arbitrum has both UniswapX V2 and V3.
- **Routing types** [FACT]: CLASSIC, DUTCH_V2, DUTCH_V3, PRIORITY, WRAP, UNWRAP, BRIDGE.
- **Quotes** [FACT]:
  - Quotes are simulated.
  - Refresh a quote if it is more than 30 s old.
  - If gas is 20% or more of the trade value, the API returns AMM-only quotes.
- **No sandbox** [FACT]. The testnets are Unichain Sepolia, Base Sepolia and Ethereum Sepolia only.
- **GET `/v1/supported_chains`**: the engine's own key test uses it (lib/catalog.cjs line 162). This cell did not ingest its reference page.
  - [PRIOR] It is the cheapest read-only test.
  - The existing verify-real data-apis check re-tests the key.

## 3. UniswapX on Arbitrum
- [FACT] Arbitrum uses the **DutchV3 reactor**. Exclusivity and decay are counted in **block numbers**.
  - Permissionless fillers can fill during exclusivity only by paying `exclusivityOverrideBps` more. Otherwise the reactor reverts `NoExclusiveOverride`.
  - After exclusivity ends, the order is an open Dutch auction.
- [FACT] Order feed, no key in the docs: `GET https://api.uniswap.org/v2/orders?orderStatus=open&chainId=42161&limit=50&orderType=Dutch_V3`.
  - It returns cached responses, at most the last 50 orders.
  - **Poll at no more than 4 RPS**, or you get 429.
  - Swagger: https://api.uniswap.org/v2/uniswapx/docs
- [FACT] To fill:
  - Call `execute` or `executeBatch` on the reactor named in the order, or `executeWithCallback` from your own executor that implements `IReactorCallback.reactorCallback`.
  - Decode `encodedOrder` with the UniswapX SDK.
  - Becoming an RFQ quoter means a 500 ms response budget and a fade-rate circuit breaker that applies across all chains.
- [PRIOR] About 30 filled Dutch_V3 orders a day on Arbitrum, with 3 fillers, one holding about 77%. **Not re-measured today.** It needs a 24 h poll of the feed (`orderStatus=filled`).

## 4. V4
- **Flash accounting** [FACT] (flash-accounting.md):
  - You call `unlock`, then `unlockCallback` runs any of swap, modifyLiquidity, donate, take, settle, mint, burn, sync.
  - Deltas are kept in transient storage. The PoolManager checks that every delta is resolved before returning.
  - The page names **no fee** for taking and settling within one unlock. [ASSESS] A "flash loan" is a `take` repaid by `settle` in the same unlock, so it costs no fee. That matches the engine's `uniswap_v4` lender with fee 0.
- **StateView** [FACT] (state-view.md). It gives gas-free off-chain reads by `poolId`:
  - `getSlot0` returns (sqrtPriceX96, tick, protocolFee, lpFee).
  - Also `getLiquidity`, `getPositionInfo`, `getFeeGrowthGlobals`.
  - `poolId = keccak256(abi.encode(PoolKey{currency0, currency1, fee, tickSpacing, hooks}))`.
  - On chain, use StateLibrary instead.

## 5. Arbitrum addresses
| Contract | Address | Source | On chain |
|---|---|---|---|
| V3 UniswapV3Factory | 0x1F98431c8aD98523631AE4a59f267346ea31F984 | v3-arbitrum-deployments | [PRIOR] verified; engine re-checks at start |
| V3 QuoterV2 | 0x61fFE014bA17989E743c5F6cB21bF9697530B21e | same | [PRIOR] verified |
| V3 Quoter (v1) | 0xb27308f9F90D607463bb33eA1BeBb41C27CE5AB6 | same | not verified |
| V3 SwapRouter | 0xE592427A0AEce92De3Edee1F18E0157C05861564 | same | [PRIOR] verified |
| V3 SwapRouter02 | 0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45 | same | [PRIOR] verified |
| V3 NonfungiblePositionManager | 0xC36442b4a4522E871399CD717aBDD847Ab11FE88 | same | [PRIOR] verified |
| V3 TickLens | 0xbfd8137f7d1516D3ea5cA83523914859ec47F573 | same | not verified |
| Multicall (Uniswap) | 0xadF885960B47eA2CD9B55E6DAc6B42b7Cb2806dB | same | not verified (the engine uses Multicall3) |
| Permit2 | 0x000000000022D473030F116dDEE9F6B43aC78BA3 | v3, v4 and UniswapX pages | [PRIOR] verified |
| UniversalRouter | 0xa51afafe0263b40edaef0df8781ea9aa03e381a3 | v3 + v4 pages | [PRIOR] verified |
| Universal Router 2.1.1 | 0x8b844f885672f333bc0042cb669255f93a4c1e6b | v4 page | not verified |
| Universal Router 2.1.2 | 0x2d01411773c8C24805306E89A41F7855C3c4Fe65 | v4 page | [PRIOR] verified |
| V4 PoolManager | 0x360e68faccca8ca495c1b759fd9eee466db9fb32 | v4 page | **[CHAIN] VERIFIED**: StateView.poolManager() returns it. Equals the engine default (live.cjs `UNI_V4`, research.cjs `POOL_MANAGER`) |
| V4 StateView | 0x76fd297e2d437cd7f76d50f01afe6160f86e9990 | v4 page | **[CHAIN] VERIFIED** (answers `poolManager()`) |
| V4 Quoter (V4Quoter) | 0x8928074CA1b241D8Ec02815881c1Af11E8bC5219 | v4 page | [PRIOR] verified |
| V4 PositionManager | 0xd88f38f930b7952f2db2432cb002e7abbf3dd869 | v4 page | [PRIOR] verified |
| V4 ReservesLens | 0x0000001b173C3bbF3984D417d8614E3eed34865B | v4 page | not verified |
| UniswapX DutchV3OrderReactor | 0xB274d5F4b833b61B340b654d600A864fB604a87c | uniswapx/deployments | [PRIOR] verified |
| UniswapX OrderQuoter | 0xc6ef4C96Ee89e48Eff1C35545DBEED4Ad8dAC9D4 | uniswapx/deployments | not verified |
| WETH | 0x82aF49447D8a07e3bd95BD0d56f35241523fBab1 | v3 page | used throughout the engine |

## 6. Arbitrum ordering
[PRIOR] On 2026-09-23 Arbitrum switched from Timeboost to priority-fee ordering (PGA). **Not re-verified today.** No
Arbitrum doc was fetched in this cell. A later cell should cite docs.arbitrum.io before anything relies on it.

## 7. What Chronos does with Uniswap today (lib/, 2026-11-28)
- venues.json:
  - `uniswap_v3`: factory, QuoterV2, SwapRouter, fees 100/500/3000/10000.
  - `uniswap_v2`: factory 0xf1D7…bcf9, router 0x4752…aD24.
  - Pools are priced from `slot0` and quoted per candidate through the on-chain quoters (lib/live.cjs, lib/chain.cjs).
- **V4 is a lender** (source 3, fee 0, contract v2.3+, `CHRONOS_UNI_V4`). **V4 pools are not a venue.**
  - research.cjs counts V4 Swap logs by poolId.
  - study.cjs labels them "uniswap_v4 (not in venues.json)".
- `UNISWAP_API_KEY` is already in lib/catalog.cjs and re-tested by realcheck's data-apis check. No change is needed.
- No UniswapX code.
