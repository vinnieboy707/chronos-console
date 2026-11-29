# Sushi: facts for Chronos (Arbitrum One, 42161)

Ingested 2026-11-28 by honeycomb cell D2 with Firecrawl. Raw pages are in `raw/`.

Legend:
- **[FACT]** means the docs say it.
- **[LIVE]** means a live API response today.
- **[PRIOR]** means it comes from the lost previous run and was not re-checked today.

## 1. Sources ingested
- https://docs.sushi.com/llms.txt
- https://docs.sushi.com/openapi.yaml (Sushi API v7.0.0)
- https://docs.sushi.com/contracts/red-snwapper
- https://docs.sushi.com/contracts/v4
- https://docs.sushi.com/api/errors/ratelimit-exceeded
- https://api.sushi.com/liquidity-providers/v7/42161 (live response, no key)

Indexed but not fetched:
- /api/examples/quote, /api/examples/swap, /api/examples/pricing
- /api/errors/invalid-api-key
- /contracts/clamm, /contracts/cpamm

## 2. Sushi API (https://api.sushi.com)
| Endpoint | Method | Purpose | Notes |
|---|---|---|---|
| `/quote/v7/{chainId}` | GET | quote | needs `tokenIn`, `tokenOut`, `amount`. Optional: `maxPriceImpact`, `maxSlippage`, `onlyDEX`, `excludeDEX`, `onlyPools`, `excludePools`, `excludeTokens`, `fee`, `feeBy`, `referrer`, `visualize`. Returns `swapPrice`, `priceImpact`, `amountIn`, `assumedAmountOut` |
| `/swap/v7/{chainId}` | GET | quote + tx | adds `sender` (required), `recipient`, `source` = `sender` or `self`, `simulate`, `override`, `validate`. Returns `tx {from, to, gas, gasPrice, data, value}`; `to` is RedSnwapper |
| `/price/v1/{chainId}` | GET | map of token → USD price | — |
| `/price/v1/{chainId}/{tokenAddress}` | GET | one USD price | — |
| `/token/v1/{chainId}/{tokenAddress}` | GET | token metadata | — |
| `/liquidity-providers/v7/{chainId}` | GET | DEX names usable in `onlyDEX` / `excludeDEX` | — |

- [FACT] Error codes: 422 invalid parameters, 500 server error, **529 server overloaded**.
- **Auth:**
  - [FACT] The OpenAPI spec declares **no** security scheme.
  - [FACT] The docs do have error pages for "Invalid Api Key", "Unauthorized" and "Ratelimit Exceeded". The rate-limit page says: 429, code `429-01`, "API key rate limit exceeded".
  - [LIVE] `GET /liquidity-providers/v7/42161` with **no key** returned 200 today.
  - [PRIOR] A made-up key also got 200, so a key cannot be checked live. It can only be format-checked.
  - The docs do not state how the key is sent, what format it has, or the numeric limit.

## 3. Liquidity providers on Arbitrum
[LIVE] 2026-11-28 response:
`UniswapV2, SushiSwapV2, PancakeSwap, Elk, ApeSwap, Dfyn, DackieSwapV2, UniswapV3, SushiSwapV3, PancakeSwapV3, Wagmi, DackieSwapV3, RamsesV3, CurveSwap, Fluid, Maverick2, UniV4, SushiSwapV4`

Compared with venues.json, which has uniswap_v3/v2, pancake_v3/v2, sushi_v3/v2, camelot_v2 (not executable) and curve_stable (4 pools):
- **Missing from our scan:**
  - Fluid
  - Maverick2
  - RamsesV3
  - DackieSwapV2/V3
  - UniV4
  - SushiSwapV4
  - Wagmi
  - Elk
  - ApeSwap
  - Dfyn
- This confirms the prior list (Fluid, Maverick2, RamsesV3, DackieSwap, UniV4, SushiSwapV4) and adds Wagmi, Elk, ApeSwap and Dfyn.
- Camelot is absent from Sushi's list.

## 4. Contracts on Arbitrum
| Contract | Address | Source | On chain |
|---|---|---|---|
| RedSnwapper | 0xac4c6e212a361c968f1725b4d055b47e63f80b75 | /contracts/red-snwapper (ARBITRUM ONE row) | [PRIOR] verified |
| V4 Vault | 0xeb4f1e157d18b1a4d09a5207a96e17601ea354b2 | /contracts/v4 | [PRIOR] verified |
| V4 CL Pool Manager | 0x81d732702f87d2d652ae79e9f52bf44928eca210 | /contracts/v4 | [PRIOR] verified |
| V4 CL Quoter | 0x2a0819373b09ec553e7b15808f76601362b1c291 | /contracts/v4 | [PRIOR] verified |
| V4 CL Position Manager | 0xd3d35fbc4e44523ca3cd383c1948322ddb42f644 | /contracts/v4 | not verified |
| V4 CL Tick Lens | 0xbb9757cb480a08730f372dfe3068a6e86f35c63a | /contracts/v4 | not verified |
| V4 Protocol Fee Controller | 0x6774ca40df651c3139d25f61d3b5cdbc8aec63de | /contracts/v4 | not verified |
| V3 factory | 0x1af415a1EbA07a4986a52B6f2e7dE7003D82231e | venues.json | verified 2026-11-23 (router.factory()) |
| V3 router | 0x8A21F6768C1f8075791D08546Dadf6daA0bE820c | venues.json | verified 2026-11-23 |
| V3 quoter | 0x0524E833cCD057e4d7A296e3aaAb9f7675964Ce1 | venues.json | [PRIOR] quoter → factory verified |
| V2 factory | 0xc35DADB65012eC5796536bD9864eD8773aBc74C4 | venues.json | [PRIOR] router → factory verified |
| V2 router | 0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506 | venues.json | [PRIOR] verified |

- [FACT] SushiSwap V4 is "the CL-only Infinity deployment": a Vault plus a CL Pool Manager.
- [FACT] RedSnwapper is described as "a facade for the execution router contracts (RouteProcessor)".
  - `snwap(tokenIn, amountIn, recipient, tokenOut, amountOutMin, executor, executorData)` sends `amountIn` to the executor, runs it, then checks that the recipient's `tokenOut` balance grew by at least `amountOutMin`.
  - `amountIn = 0` means "take from the contract balance", which goes with `source=self`.
  - The docs include a proxy-contract example.

## 5. What Chronos does with Sushi today
- `sushi_v3` and `sushi_v2` are in venues.json and executable. The audit treats SushiSwap and Sushi names as one venue.
- The Sushi API is not used. There is no `SUSHI_API_KEY` in lib/catalog.cjs.
