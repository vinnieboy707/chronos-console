# Balancer: facts for Chronos (Arbitrum One, 42161)

Ingested 2026-11-28 by honeycomb cell D2 with Firecrawl (firecrawl_scrape). Raw pages are in `raw/`. On-chain checks
were made the same day with Blockscout MCP (`read_contract`, `get_address_info`, chain 42161, latest block).

Legend:
- **[FACT]** means the official docs say it (URL given).
- **[CHAIN]** means it was read on chain today.
- **[NOT VERIFIED]** means it was not checked this run.

## 1. Sources ingested
| Raw file | URL |
|---|---|
| llms.txt.md | https://docs.balancer.fi/llms.txt |
| docs.balancer.fi_developer-reference_contracts_deployment-addresses_arbitrum.html.md | https://docs.balancer.fi/developer-reference/contracts/deployment-addresses/arbitrum.html (the rendered tables; the `.md` version only holds Vue placeholders) |
| docs.balancer.fi_concepts_vault_flash-loans.md | https://docs.balancer.fi/concepts/vault/flash-loans.md |
| docs.balancer.fi_data-and-analytics_..._balancer-api.md | https://docs.balancer.fi/data-and-analytics/data-and-analytics/balancer-api/balancer-api.md |
| docs.balancer.fi_data-and-analytics_..._swap-query-sor.md | https://docs.balancer.fi/data-and-analytics/data-and-analytics/balancer-api/swap-query-sor.md |
| docs.balancer.fi_integration-guides_aggregators_fetching-pools-and-data.md | https://docs.balancer.fi/integration-guides/aggregators/fetching-pools-and-data.md |

Indexed in llms.txt but **not fetched** (for a later cell):
- vault-api.md
- router-api.md
- batch-router-api.md
- transient-accounting.md
- boosted-pool.md
- stable-math.md
- weighted-math.md
- integration-guides/aggregators/events.md (it links IVaultEvents.sol)

## 2. Flash loans
- **V3** [FACT] (flash-loans.md):
  - A flash loan runs inside `vault.unlock(data)`.
  - The callback calls `vault.sendTo(token, to, amount)`, transfers `amount` back, then calls `vault.settle(token, amount)`.
  - The docs example repays exactly `amount`.
  - The page mentions no flash-loan fee, and no fee getter is documented for V3.
  - [ASSESS] V3 flash loans are fee-free. This rests on the absence of any fee in the docs, not on a stated "0".
- **V3 liquidity to lend** [CHAIN]. Balances held by the V3 Vault `0xbA1333333333a1BA1108E8412f11850A5C319bA9`:
  - WETH `balanceOf` = 428931683466831636 wei, which is **0.429 WETH**.
  - USDC (native, 0xaf88…5831) `balanceOf` = 371057463, which is **371.06 USDC**.
  - So the V3 Vault can lend almost nothing of the two main assets.
  - [ASSESS] V3 pools mostly hold ERC-4626 wrapped tokens (boosted pools), so base tokens are not in the Vault.
- **V2** [CHAIN]:
  - `0xBA12222222228d8Ba445958a75a0704d566BF2C8.getProtocolFeesCollector()` = `0xce88686553686DA562CE7Cea497CE749DA109f9F`.
  - `getFlashLoanFeePercentage()` on that collector = **0**, so V2 flash loans are fee-free today.
  - The engine reads this live every scan (lib/live.cjs), so a governance change would be seen.

## 3. Balancer API / SOR
- [FACT] It is a GraphQL server at **https://api-v3.balancer.fi** (balancer-api.md).
  - Domains: Pools, Gauges, Events, Users, Tokens, Prices, SOR.
  - Changing state goes under `dynamicData`.
- [FACT] SOR query `sorGetSwapPaths(chain, swapAmount (human units), swapType EXACT_IN|EXACT_OUT, tokenIn, tokenOut)` returns `swapAmountRaw`, `returnAmountRaw` and `priceImpact` (swap-query-sor.md).
- [FACT] `aggregatorPools(where:{chainIn, protocolVersionIn, includeHooks})` returns the pool list with immutable swap data (fetching-pools-and-data.md).
- [FACT] **API dynamic data is subject to a 5-minute cache**, so it "may not provide the required accuracy".
  - For live state, use the pool helpers `getXPoolDynamicData()` / `getXPoolImmutableData()`.
  - Or use the Vault views: `getPoolTokenRates`, `getCurrentLiveBalances`, `getPoolConfig`, `totalSupply`, `isPoolPaused`, `getHooksConfig`.
- [FACT] On-chain pool lists come from each factory's `getPools()` and `getPoolsInRange(start, count)`.
- **API key:**
  - [FACT] None of the ingested pages mention a key, auth header or rate limit.
  - [CHAIN-ish] A plain GET to https://api-v3.balancer.fi returned HTTP 200 with the GraphQL IDE page and asked for no auth.
  - A POSTed query was **not** tested: the tools here can only GET.
  - [NOT VERIFIED] So: no key is documented, and the rate limit is unknown.

## 4. Pool types (from the llms.txt index; pages not fetched)
- Weighted, 80/20, Stable, StableSurge (hook), Boosted (ERC-4626 buffers), Gyro 2-CLP / E-CLP, ReClamm, LBP and fixed-price LBP.
- Reference math in JS and Python: https://github.com/balancer/balancer-maths (linked from hooks-reference in llms.txt).

## 5. Arbitrum addresses
Source: https://docs.balancer.fi/developer-reference/contracts/deployment-addresses/arbitrum.html

| Contract | Address | Docs | On chain |
|---|---|---|---|
| V3 Vault | 0xbA1333333333a1BA1108E8412f11850A5C319bA9 | active (20241204-v3-vault) | **VERIFIED**: `getProtocolFeeController()` returns 0x4638ab64…551C, the docs' ProtocolFeeController v2 |
| V3 ProtocolFeeController (v2) | 0x4638ab64022927C9bD5947607459D13f57f1551C | active (20250214) | **VERIFIED** (returned by the Vault) |
| V3 Router (v2) | 0xEAedc32a51c510d35ebC11088fD5fF2b47aACF2E | active (20250307-v3-router-v2) | **VERIFIED**: Blockscout shows a verified contract named "Router" with token transfers. `getVault()` reverted, so that getter does not exist on it; the link to the Vault is not proven by a read |
| V3 BatchRouter | 0xaD89051bEd8d96f045E8912aE1672c6C0bF8a85E | active (20241205-v3-batch-router) | **VERIFIED**: verified contract "BatchRouter", OLI tag "Batch Router v3" |
| V3 AggregatorRouter | 0x4b979eD48F982Ba0baA946cB69c1083eB799729c | active | not verified |
| V3 AggregatorBatchRouter | 0xb21A277466e7dB6934556a1Ce12eb3F032815c8A | active | not verified |
| V3 BufferRouter | 0x311334883921Fb1b813826E585dF1C2be4358615 | active | not verified |
| V3 VaultExplorer (v2) | 0xB9d01CA61b9C181dA1051bFDd28e1097e920AB14 | active | not verified |
| V3 VaultExtension | 0x0E8B07657D719B86e06bF0806D6729e3D528C9A9 | active | not verified |
| V3 WeightedPoolFactory | 0x83bf399FA3DC49Af8fb5c34031a50c7C93F56129 | active (20260115-v2) | not verified |
| V3 StablePoolFactory | 0x1FC7F1F84CFE61a04224AC8D3F87f56214FeC08c | active (20260116-v3) | not verified |
| V3 StableSurgePoolFactory | 0x8A8B9f35765899B3a0291700141470D79EA2eA88 | active | not verified |
| V3 old Router | 0x0f08eEf2C785AA5e7539684aF04755dEC1347b7c | deprecated | not verified |
| V2 Vault | 0xBA12222222228d8Ba445958a75a0704d566BF2C8 | engine default (lib/live.cjs); V2 docs not ingested | **VERIFIED**: `getProtocolFeesCollector()` answers |
| V2 ProtocolFeesCollector | 0xce88686553686DA562CE7Cea497CE749DA109f9F | — | **VERIFIED**: read from the V2 Vault, flash fee = 0 |

Older V3 factories that are still listed as deprecated are in the raw file. The pools they created may still trade.

## 6. What Chronos does with Balancer today (read from lib/, 2026-11-28)
- **Lender: Balancer V2 only.**
  - `lib/live.cjs` holds `BALANCER_VAULT = 0xBA12…C8`. It reads the collector's flash fee and the Vault's `balanceOf` for each flash-enabled asset on every scan, giving `altFlash` id `balancer_v2`.
  - `lib/engine.cjs` sets contract source `1 = Balancer`.
  - `lib/realcheck.cjs` fails a v2 contract whose vault is not this V2 Vault.
  - `CHRONOS_BALANCER_VAULT` (lib/envkeys.cjs) can switch it off or override it. It is not in lib/catalog.cjs.
- **The V3 Vault is not used anywhere** in lib/. `docs/reference/FLASH_LENDERS.md` lists it as "not used yet".
  - Note for the VP: the brief for this cell says the engine borrows from the "Balancer V3 Vault". The code borrows from the **V2** Vault.
- **Balancer pools are not scanned as venues.** venues.json has no Balancer entry.
- `lib/research.cjs` and `lib/study.cjs` recognise the V2 Vault's `Swap(bytes32,address,address,uint256,uint256)` log as "Balancer pool". They also recognise the V2 `FlashLoan` log.
  - They do **not** recognise V3 Vault events. Their signatures are in IVaultEvents.sol (linked from https://docs.balancer.fi/integration-guides/aggregators/events.md), which was not fetched.
