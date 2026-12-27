# Provider docs — ingested 2026-11-27

Source-of-truth summaries for the APIs and platforms the engine and its witnesses call. Each entry: what we use, the
provider's hard requirements, and where Chronos enforces them. Full URLs in `SOURCES` in `lib/providers.cjs` and per-file
header comments. Assistant-only OAuth connections (GitHub, Gmail, Google Drive and the Uniswap API) are catalogued in
`lib/foresight.cjs`, not here.

Extended 2026-12-05: Base/OP Mainnet RPC, Uniswap SwapRouter02 + QuoterV2, the key inventory, and what
`honeycomb-export` is (and is not). Completed 2026-12-05: the three chains with every registered contract, all four
flash-loan lenders, and every venue in `venues.json`. Extended 2026-12-27: Ethereum mainnet added with PublicNode and
dRPC fallbacks, every chain now carries USDC and QuoterV2 for the read-only WETH→USDC quote (`lib/multichain.cjs`),
and the attached arbitrage contract is read from its chain (`lib/attach.cjs`). The addresses here are checked against
the code by `test/providers-doc.test.cjs`, in both directions.

## Chains

Four chains are registered in `lib/networks.cjs`. Arbitrum One is the one this install trades on, because it is where
`ChronosFlashArb` is deployed; Ethereum, Base and OP Mainnet carry the same shared contracts so the console can read,
verify and quote them, and every command that sends or signs refuses them until a contract exists there
(`deployed: false`, `guard()`).

| Chain | id | Explorer | RPC env → fallback | Contract env | Trading |
| --- | --- | --- | --- | --- | --- |
| Arbitrum One | 42161 | arbiscan.io | `ARB_RPC_URL`, `ARBITRUM_RPC_URL` → `https://arb1.arbitrum.io/rpc` | `CHRONOS_FLASH_ARB_ADDRESS` | yes |
| Base | 8453 | basescan.org | `BASE_RPC_URL` → `https://mainnet.base.org` | `CHRONOS_FLASH_BASE_ADDRESS` | read-only |
| OP Mainnet | 10 | optimistic.etherscan.io | `OP_RPC_URL`, `OPTIMISM_RPC_URL` → `https://mainnet.optimism.io` | `CHRONOS_FLASH_OP_ADDRESS` | read-only |
| Ethereum | 1 | etherscan.io | `ETH_RPC_URL` → `https://ethereum-rpc.publicnode.com` (fallback `https://eth.drpc.org`) | `CHRONOS_FLASH_ETH_ADDRESS` | read-only |

Every contract the registry carries, per chain (`lib/networks.cjs`; the ingestion test fails if this table and the
registry disagree):

| Chain | Aave V3 pool | Balancer V2 vault | Uniswap V3 factory | SwapRouter02 | Morpho Blue | WETH | USDC | QuoterV2 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Arbitrum One | `0x794a…4814aD` | `0xBA12…BF2C8` | `0x1F98…1F984` | `0x68b3…65Fc45` | `0x6c24…8F5e` | `0x82aF…3fBab1` | `0xaf88…8e5831` | `0x61fF…30B21e` |
| Base | `0xA238…98d1c5` | `0xBA12…BF2C8` | `0x3312…f6FDfD` | `0x2626…41e481` | `0xBBBB…EEFFCb` | `0x4200…000006` | `0x8335…A02913` | `0x3d4e…35B76a` |
| OP Mainnet | `0x794a…4814aD` | `0xBA12…BF2C8` | `0x1F98…1F984` | `0x68b3…65Fc45` | absent | `0x4200…000006` | `0x0b2C…97Ff85` | `0x61fF…30B21e` |
| Ethereum | `0x8787…4fa4E2` | `0xBA12…BF2C8` | `0x1F98…1F984` | `0x68b3…65Fc45` | `0xBBBB…EEFFCb` | `0xC02a…756Cc2` | `0xA0b8…06eB48` | `0x61fF…30B21e` |

Morpho Blue has no code at the superchain address on OP Mainnet (verified live 2026-12-04), so the registry records it
as absent rather than guessing one. `verify()` asks each chain for its id and for code at every address before anything
is quoted, so a wrong or dead entry is a named failed check, not a working venue.

**Multichain read, quote and attach (2026-12-27).** `lib/multichain.cjs` reads every chain from `lib/networks.cjs`
through its fallback list: public hosts are paced at 500 ms per host (headroom) and a first HTTP 429 rests that host
for `Retry-After` (or 1 s, up to 60 s) while the read moves to the next host. Each chain quotes 0.01 WETH → USDC at
fee 0.05% through its own `QuoterV2` address in the table above (`eth_call` only, never sent). A failed chain read or
quote returns `FAILED` with the reason and a null value — never zero. `lib/attach.cjs` attaches the arbitrage
executor only: `ChronosFlashArbV2` at `0x3183…5D076` on Arbitrum One (code size, owner, paused, MAX_LEGS, lenders,
maxLoan and allowlist read live). The Base address `0xb157…C807d` answers `oracle()`, `pool()`, `router()` and
`minProfitBps()`: it is the FlashLiquidator, so it is recorded as refused and is not attached.

## RPC providers

### Infura (docs.infura.io)
- Endpoints: `https://arbitrum-mainnet.infura.io/v3/<KEY>`, WSS `wss://.../ws/v3/<KEY>`.
- Metered in **credits**: `eth_call` 80, `eth_getLogs` 255, `eth_subscribe` 5 + **50/newHeads block**, trace 300 (Ethereum only — **not verified for Arbitrum**, treated unavailable).
- Plans: Free 3M/day 500/s, Developer 15M/day 4000/s, Team 75M/day 40000/s, Custom unlimited. Reset 00:00 UTC. Enforced in `lib/providers.cjs` + `lib/nodepool.cjs` + `lib/fan.cjs`.
- Limit signals: **402** = daily quota spent (halt until reset, WS severed); **429** = throughput/key limit (not charged). Honour `Retry-After` when present. `isLimitError()` matches 402/429/credit messages.
- Keys confidential, no sale/transfer; failover only Growth/Custom mainnet.
- Status: COMPLIANT after this change (added 402 handling, corrected trace flag, documented reset).

### Alchemy (alchemy.com/docs)
- Endpoints: `https://arb-mainnet.g.alchemy.com/v2/<KEY>`, WSS same host.
- Free: 30M CU/month, 300 CU/s over 10 s window (~15 req/s); WS 100 conns Free / 2000 paid, 1000 subs/conn.
- Keys confidential (Authorized Users only); no attribution requirement found.
- Status: COMPLIANT — deliberately no pacing invented (per-method CU costs unverified): `planOf` stays null so burst mode treats Alchemy as billing-unknown and excludes it unless `CHRONOS_BURST_NODES=all`; limits documented in code comments + SOURCES.

### SwiftNodes (swiftnodes.io/docs)
- Free: 20 req/s, 250k req/month, batch ≤ 20, logs ≤ 100 blocks, 1 conn newHeads-only; Starter 70/s, Growth 150/s, Scale 300/s, Pro 600/s.
- 429 + `Retry-After: 1` + `{"error":"Rate limited"}`; refused not billed/queued. Keys secret, no client-side sharing.
- Status: COMPLIANT (already encoded; `fan.cjs` honours Retry-After).

### QuickNode / Chainstack / dRPC / Ankr / GetBlock / public
- QuickNode: Arbitrum ~20 credits/call; trial 15/s, Build 50/s 80M, Accelerate 125/s 450M, Scale 250/s 950M, Business 500/s 2B. 429 → exponential backoff + Retry-After. Endpoint URLs are credentials.
- Chainstack: Developer 25/s logs 100 blocks, Growth 250/s, Business 600/s; Arbitrum `debug_traceBlockByNumber` 20/s all plans; RU billing (full node 1 RU, archive 2 RU). No key sharing to evade limits.
- dRPC free 25 RPS, batch ≤ 3, 2 s timeout; Ankr public/freemium ~30/s, premium WS only; GetBlock free 50k CU/day 20/s (Arbitrum 20 CU/call).
- Status: COMPLIANT — deliberately no pacing invented (credit-to-call mapping varies by method): `planOf` stays null so burst mode excludes QuickNode as billing-unknown unless `CHRONOS_BURST_NODES=all`; published numbers documented in code comments.

### Base and OP Mainnet RPC (docs.base.org, docs.optimism.io)
- Registered in `lib/networks.cjs` beside Arbitrum: `BASE_RPC_URL` (fallback `https://mainnet.base.org`),
  `OP_RPC_URL` / `OPTIMISM_RPC_URL` (fallback `https://mainnet.optimism.io`). Arbitrum keeps `ARB_RPC_URL` /
  `ARBITRUM_RPC_URL` and the provider keys above. Neither Base nor OP variable is in the catalog's tested list yet:
  they are read per command, not verified at startup.
- Base public RPC: free, rate-limited and best effort — the docs say outright it is not for production. Since
  2026-10-08 it serves no `debug`, `trace` or `txpool` namespaces and its read rate limit was lowered;
  `mainnet-sequencer.base.org` exists only to submit transactions, never for reads.
- Base via Coinbase CDP Node: 10M Billing Units a month free, 7,500 BU per 5 s (≈50 requests/s), then $0.50 per
  million BU; a payment method is required from January 2026. The Client API Key sits in the endpoint URL and is
  safe only for browsers; the Secret API Key is server-side only — this console holds neither.
- OP Mainnet public RPC: documented as a free, rate-limited public endpoint; a dedicated provider URL in
  `OP_RPC_URL` is what production would use.
- Enforcement: `verify()` asks the chain for its id and for code at every registered address, so a wrong RPC or a
  dead pool is a named failed check, not a working venue. `guard()` refuses every command that sends or signs on
  Base/OP until a `ChronosFlashArb` is deployed there (`deployed: false`), so these chains are read-only today.
- Status: COMPLIANT — read-only, no key held, public endpoints used only as fallbacks.

## Witnesses / data

### Blockscout (docs.blockscout.com)
- Current API: `https://api.blockscout.com/42161/api/v2/...`; per-instance `arbitrum.blockscout.com` deprecated but served. `CHRONOS_BLOCKSCOUT_URL` accepts either; default unchanged for stability, multichain documented.
- Free: 5 req/s, 100k credits/day; token list 30 credits/call. Excess → 429.
- No API-specific ToS/redistribution terms found; software-licence "Powered by Blockscout" applies to hosted UIs, not verified for API-only use.
- Changes: `User-Agent: chronos-console/2.9`, explicit 429 error, multichain constant. Token discovery caches 12 h and degrades to Aave+extras when unreachable.
- Status: COMPLIANT.

### Etherscan API V2 (docs.etherscan.io, etherscan.io/apiterms)
- Base `https://api.etherscan.io/v2/api` + `chainid=42161` + `apikey`. Free: **3 calls/s, 100k/day** cumulative.
- Key server-side only (env/secrets, never client or public repo).
- **Attribution required where displayed: "Powered by Etherscan.io APIs" + link** (private use exempt). Free = personal/research; commercial display needs paid plan. No bulk redistribution as standalone DB/API.
- Changes: 350 ms pacing (≈3/s), 429 throws to backoff, header comment states ToS. Portal/System tabs showing Etherscan-derived balances must carry the attribution line (added to audit checklist).
- Status: COMPLIANT in code; ACTION for portal: add attribution footer where Etherscan numbers appear.

### Token discovery (Blockscout tokens endpoint)
- `GET /api/v2/tokens?type=ERC-20`, reputation `ok` + 24 h volume filter, on-chain decimals/symbol check, pool-liquidity check. Nothing from the list used as price/amount.
- Status: COMPLIANT.

## DeFi protocols (called, not copied)

### Aave V3 (aave.com/docs, address book)
- Fee from `FLASHLOAN_PREMIUM_TOTAL()` live (never assumed 5 bps); `getReserveData`/`getConfiguration` for flags; oracle `BASE_CURRENCY_UNIT` asserted 1e8 (market-specific).
- Pool resolved via `PoolAddressesProvider.getPool()` with hardcoded `0x794a…4814aD` fallback; provider `0xa976…B3CDb` (new `CHRONOS_AAVE_PROVIDER` override). Added `resolveAavePool()`.
- Per-chain pools in `lib/networks.cjs`: Arbitrum One `0x794a…4814aD`, Base `0xA238Dd80C259a72e81d7e4664a9801593F98d1c5`, OP Mainnet `0x794a…4814aD`. Only Arbitrum has a deployed contract; Base/OP are code-checked reads.
- ToS: Developer Tools terms — comply with law, sanctions/prohibited-party restrictions; never leave funds on receiver (griefing). Read-only use here.
- Status: COMPLIANT after change.

### Uniswap V3 SwapRouter02 and QuoterV2 (swap router)
- Router per chain in `lib/networks.cjs`: Arbitrum One and OP Mainnet `0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45`,
  Base `0x2626664c2603336E57B271c5C0b26F421741e481`; the factory beside it is what `validateVenues()` checks.
- `QuoterV2.quoteExactInputSingle` is **not** a view function: it simulates the swap. Chronos quotes it through
  `eth_call`/Multicall3 only (`makeQuoter` in `lib/chain.cjs`) and never sends it; a quote that reverts is counted
  as no quote, never as zero output.
- The router is a target, not an API: `lib/encode.cjs` sets `Dex.UniV3Router` with the router as the leg target, and
  the deployed ChronosFlashArb makes the call. Nothing here calls the router from the console, and no key is used.
- Licence: V3 core BUSL-1.1 (converts to GPL after its change date), periphery GPL-2.0. Call-only; no Uniswap file is
  vendored, so no notice needs shipping beyond the lockfile-free integration.
- Status: COMPLIANT.

### Flash-loan lenders

A route is borrowed for and repaid inside one transaction. Four lenders fund that borrow; the fee is never assumed —
it is read on-chain when the engine starts and again each scan (`lib/live.cjs`), and a lender whose fee or balance
cannot be read is left out rather than guessed.

| Lender | Fee | Where | How it is borrowed | What stops it |
| --- | --- | --- | --- | --- |
| Aave V3 | `FLASHLOAN_PREMIUM_TOTAL()` live (5 bps today) | pool per chain (see Chains); resolved through `PoolAddressesProvider.getPool()`, pool as fallback | pool `flashLoan`, principal plus premium repaid before the call returns | reserve inactive, paused, or `flashLoanEnabled` unset |
| Balancer V2 | `getProtocolFeesCollector().getFlashLoanFeePercentage()` live (0 today) | vault `0xBA12…BF2C8` on all three chains | vault `flashLoan` to the contract as receiver | vault balance for that token |
| Morpho Blue | 0 | Arbitrum One `0x6c24…8F5e` (`CHRONOS_MORPHO`); Base registers `0xBBBB…EEFFCb`; OP has none | the token balance the Morpho contract holds is the liquidity | that balance |
| Uniswap V4 | 0 | Arbitrum One `0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32` (`CHRONOS_UNI_V4`) | `PoolManager.unlock`, tagged as a flash loan; hookless pools only, and a V4 loan cannot contain a V4 leg (`NestedV4()`) | PoolManager balance; a contract older than v2.3 has no `V4()` getter |

Own capital is the fifth source: a route that does not repay inside the transaction is not sent. Aave enforces the
premium itself, and the console never leaves funds at the receiver (`contracts/v3/ChronosFlashArbV3.sol`, `Source`).
No key and no ToS acceptance beyond on-chain use.
- Status: COMPLIANT.

### Exchanges and venues (`venues.json`)

Every venue the engine can use is one entry in `venues.json`. `validateVenues()` checks each one on-chain at startup
(`factory()`, `feeAmountTickSpacing()`, the Curve pool's coins) and drops an entry that disagrees. "Can trade" means
the deployed `ChronosFlashArb` can call it; "quote only" means its prices feed the indicators and are never routed.

| Venue | Kind | Factory | Router | Quoter | Fees | Can trade |
| --- | --- | --- | --- | --- | --- | --- |
| `uniswap_v3` | v3 | `0x1F98…1F984` | `0xE592…61564` | `0x61fF…0B21e` | 100 / 500 / 3000 / 10000 | yes |
| `uniswap_v2` | v2 | `0xf1D7…Fbcf9` | `0x4752…2aD24` | — | read from reserves | yes |
| `pancake_v3` | v3 | `0x0BFb…091865` | `0x1b81…13eB14` | `0xB048…25997` | 100 / 500 / 2500 / 10000 | yes, after `setRouter` |
| `pancake_v2` | v2 | `0x02a8…5749E` | `0x8cFe…3a2Eb` | — | read from reserves | yes |
| `sushi_v3` | v3 | `0x1af4…2231e` | `0x8A21…E820c` | `0x0524…64Ce1` | 100 / 500 / 3000 / 10000 | yes, after `setRouter` |
| `sushi_v2` | v2 | `0xc35D…74C4` | `0x1b02…97506` | — | read from reserves | yes |
| `camelot_v2` | v2 | `0x6EcC…3A652` | `0xc873…2448d` (not callable: referrer argument) | — | 30 bps measured 2026-11-29 | yes, pool-direct |
| `algebra_v1` | algebra | `0x1a3c…FD35B` | — | — | dynamic | quote only |
| `dromos_v3` | dromos (CL) | `0x88a6…EC03a` | `0x9Ee3…D418` (not callable) | `0x1dDf…27868` | tick spacing 1 / 100 | yes, pool-direct with `setV3Lookup` |
| `ramses_v3` | ramses | `0xd001…5d28b` | `0x4730…770a6` | `0x00d4…7E124` | tick spacing 10 / 50 / 100 | quote only, no usable liquidity today |
| `uniswap_v4` | v4 | PoolManager `0x360E…B9FB32` | — | Quoter `0x8928…C5219`, StateView `0x76Fd…e9990` | per-pool `fee` in pips plus its own `tickSpacing`; 1000/1, 500/10, 3000/60, 10000/200 | quoted and sized from slot0 + liquidity; **executable** via ChronosFlashArbV3 3.1.0 (unlock → callback → swap → settle/take, zero delta, key checked against the manager) |
| `curve_stable` | curve | — | — | — | dynamic (`get_dy`) | yes, contract v2.3+ with each pool allowlisted |

`curve_stable` lists four pools (USDC/USDT0, USDC.e/USDT0, crvUSD/USDC, crvUSD/USDT0), `dromos_v3` six,
`ramses_v3` three and `algebra_v1` one. Their addresses and coins live in `venues.json`, and a pool whose coins do
not match what the file says is dropped at startup. `uniswap_v4` is the exception in shape: a pool has no address, it has an id, `keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))`, so its seven entries in `venues.json` carry a `poolId` instead of a pool address and every one of them is reproduced from its key at startup (docs/V4-VENUES.md).

`algebra_v1` has no verified quoter, which is why it is priced
for the indicators only.

Licences: Uniswap V3 BUSL-1.1 until its change date, then GPL; periphery GPL-2.0; Pancake GPL-2.0-or-later; Curve
**stableswap-ng grants no licence to fork — call it, never copy it**. Nothing is vendored here, so no notice ships
beyond the lockfile's closure.
- Status: COMPLIANT (call-only; no copied venue code).

## Keys held, and what each one authorises
- RPC (Arbitrum): `ARB_RPC_URL`, `ARBITRUM_RPC_URL`, `RPC_URL`, `ALCHEMY_RPC_URL`, `ARB_RPC_URL_2`…`_5` (URLs that
  carry the key), plus bare keys `ALCHEMY_API_KEY`, `INFURA_API_KEY` (+`INFURA_PLAN`), `SWIFTNODES_API_KEY`
  (+`SWIFTNODES_PLAN`), `DRPC_ARB_URL` (+`DRPC_PLAN`), `ANKR_ARB_URL` (+`ANKR_PLAN`), `CHAINSTACK_ARB_URL`
  (+`CHAINSTACK_PLAN`), `GETBLOCK_API_KEY` (+`GETBLOCK_REGION`, `GETBLOCK_PLAN`). All server-side, all paced by
  `lib/providers.cjs` inside the plan you declare.
- Read-only data: `ETHERSCAN_API_KEY` (V2, `chainid=42161`, 350 ms pacing, attribution where displayed),
  `ONEINCH_API_KEY` (Business, `api.1inch.com`, read-only gas/quote calls; all eleven documented products answered
  HTTP 200 on Arbitrum One on 2026-12-05 — `docs/vendor/1inch/FACTS.md` §18).
- AI: `OPENROUTER_API_KEY` and `_2`…`_5`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` /
  `GOOGLE_API_KEY`, each tested with a read-only call by `lib/catalog.cjs` and rotated; spend is bounded by
  `CHRONOS_AI_CALL_USD` and `CHRONOS_DAILY_SPEND_CAP_USD`, not by provider quota numbers.
- Derivatives context: `BYKARANTELI_API_KEY` (Bybit market data: funding, open interest, liquidations).
- Storage/sync: `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` (service role = RLS bypass, server only), and
  `CHRONOS_ALERT_WEBHOOK_SECRET` for the HMAC over `timestamp.body`.
- Scraping: `FIRECRAWL_API_KEY` (`tooling/lib/firecrawl.mjs`, 1 req/s, robots.txt honoured, cached).
- Cloud: `GOOGLE_APPLICATION_CREDENTIALS` (path only) and the KMS key version in `CHRONOS_EXECUTOR_KMS_KEY`.
- No key held: Blockscout and all DEX quoters/routers above, Base/OP public RPC, and the local honeycomb export.

## The honeycomb mind (not a provider)
- `tooling/lib/honeycomb-export.mjs` writes `tooling/schema/honeycomb-cells.json`: a local map of the engine's cells
  (alpha/beta/gamma/delta/epsilon) built from sealed repo metadata (version, seal, deployed functions, tables).
- It makes no network call, has no API key and is not the Honeycomb observability SaaS. Nothing to ingest, nothing
  to rate-limit; `CHRONOS_MIND_MAX_CELLS` bounds the cell count.
- Deploy (refresh) the cell map with `node tooling/lib/honeycomb-export.mjs`: it writes
  `tooling/schema/honeycomb-cells.json` from the sealed package (version, seal time, cells, tables and deployed
  functions). The file is committed, so a consumer reads the deployed map from the repository, not from a service.

## Supabase (supabase.com/docs)
- Edge Functions: 256 MB, 2 s CPU, 150 s timeout (Free) / 400 s paid; function-to-function 30 calls/60 s; `verify_jwt=true` default, `auth:'secret'` for service calls, `auth:'none'` only with in-handler signature verify.
- Realtime: 200 conns Free / 500 Pro / 10k Pro-no-cap/Team; 429 over cap; 100 channels/conn.
- Storage: 50 MB max Free (up to 500 GB Pro/Team); RLS on `storage.objects` required; no upload by default.
- Keys: `service_role`/secret keys **server-side only, bypass RLS** — never browser/app/public repo; publishable keys for clients; `apikey` header (realtime query-string `apikey=` per docs is the documented exception).
- HMAC: Platform webhooks verify `webhook-signature` HMAC-SHA256 over `{id}.{ts}.{body}`; Chronos device auth is Ed25519 over `ts.body` with 60 s window (server enforces; `lib/sync.cjs` + `server/`).
- Changes: none needed in `sync.cjs` (already device-signed, no shared secret, bounded queue, 4xx-split). Documented service-key rule in catalog text.
- Status: COMPLIANT.

## Google Cloud (cloud.google.com)
- KMS: `ASYMMETRIC_SIGN`, `EC_SIGN_SECP256K1_SHA256`, HSM only; `digest.sha256` carries keccak256 (no re-hash); DER→low-S (EIP-2) + recovery check in `lib/kms.cjs`.
- IAM least privilege: `roles/cloudkms.signer` on the key for the VM signer + `roles/cloudkms.publicKeyViewer` only where address derived; never Admin. (Fixed comment that said `signerVerifier`.)
- Secret Manager: `secretAccessor` per secret, version pinned, 64 KiB payload limit, 90k accesses/min/project, audit logs, no env-file payloads, no payload printing.
- Quotas: 50 HSM ops/s/region. Pricing ≈$2.50/mo per active HSM version.
- Status: COMPLIANT after comment fix; verify `cloud/gcp-setup.sh` grants only signer+viewer (audit item below).

## AI (openrouter.ai, anthropic)
- OpenRouter: key `sk-or-v1-` + 64 hex; check via `GET /api/v1/key` (fixed from `/auth/key`); keys server-side only; free-model caps 50/day (<$10 credit) / 1000/day (≥$10); model ids `provider/model`.
- Anthropic: `sk-ant-` + `/v1/models` check; `anthropic-version: 2023-06-01`.
- Spend caps: `CHRONOS_DAILY_SPEND_CAP_USD` + `CHRONOS_AI_CALL_USD` enforced in spend/watchdog paths.
- Status: COMPLIANT after endpoint fix.

## 1inch / Firecrawl
- 1inch Business key: `Authorization: Bearer` on `api.1inch.com`; 402 = pay-per-call refusal (already handled in `testHttpKey`); key server-side.
- Firecrawl (`tooling/lib/firecrawl.mjs`, direct HTTP to `api.firecrawl.dev`): key server-side, respect crawled sites' ToS/robots.
- Status: COMPLIANT; no console changes.

### Firebase Hosting (firebase.google.com/docs/hosting)

- What we use: the portal package (`chronos-portal`) is hosted on Firebase, and this console holds no Firebase key,
  no service account and no project id, so every Firebase action belongs to the portal rather than here
  (README, *Portal data*). `lib/inbox.cjs` classifies a Firebase hosting or billing notice and says the same thing in
  its own words: there is no `firebase.json`, no `.firebaserc` and no project id in this repository, so a Firebase
  notice cannot be about a deploy from here until one exists.
- Billing is per **project**, not per site or channel. Hosting storage is free to 10 GB and data transfer is free to
  10 GB/month, both at project level; an individual file may be at most 2 GB.
- Every deploy creates a release, and retained releases keep counting against the storage level, so a site that
  deploys often without pruning grows until it stops. Pruning old releases is the documented way back under the limit.
- On the free Spark plan, passing 10 GB of storage stops new deploys, and passing 10 GB/month of transfer disables the
  sites until the month turns. Blaze instead bills $0.026 per GB of storage and $0.15 per GB transferred. Budget
  alerts on Blaze are alerts only: they do not cap the charge, so a cap has to be a Cloud Billing action, not a wish.
- What a notice means, and the reply: a *deploy blocked* or *site disabled* mail from Firebase cannot be about a
  deploy from this repository. Read the project id in the mail against the portal's own project, then prune releases
  or move that project to Blaze — never add a billing method or a config file here to answer it.
- Status: COMPLIANT — no key held, no deploy path from this console. The console-side behaviour is the inbox recipe,
  and `test/github.test.cjs` pins this section against that recipe and against the repository's own lack of config.

**Web SDK setup (firebase.google.com/docs/web/setup, read 2026-12-06).** The portal is the side that could carry a
Firebase web app, so what the setup page requires is recorded here instead of being assumed:

- An app is registered against a project in the console, and registration hands back a `firebaseConfig` object. That
  object is written into client code and is what `initializeApp(firebaseConfig)` consumes, so every value in it ships
  to the browser; the page defers what each field may expose to *API keys for Firebase*.
- The supported path is the modular API: `npm install firebase`, `import { initializeApp } from 'firebase/app'`, then
  each service from its own sub-package (`firebase/auth`, `firebase/firestore`, `firebase/firestore/lite`,
  `firebase/functions`, `firebase/storage`, and so on). The namespaced `window.firebase` form is the legacy path.
- The modular API is built for a module bundler, so unused code is tree-shaken away, and a bundler is what the docs
  recommend for production. Serving the same modules as browser ES modules from Firebase's CDN is described as a quick
  start rather than the production path; the version the page pinned on 2026-12-06 was 12.19.0.
- A `Firebase App` object holds the shared configuration and shares authentication across services. An app that
  renders on the server needs `FirebaseServerApp`, so the configuration survives the server and client passes.
- What it means here: a `firebaseConfig` inside the portal bundle is expected, and it is not a credential this console
  may hold — the console keeps no Firebase configuration at all. If a value must stay out of a browser, the control is
  the project's own Security Rules and App Check, not a secret store in this repository.
- Status: COMPLIANT — nothing to configure here; the section exists so the portal's client setup is not mistaken for a
  secret this console should own.

## Verified on-chain (2026-12-05)

Read-only run over the public RPCs (`https://arb1.arbitrum.io/rpc`, `https://mainnet.base.org`,
`https://mainnet.optimism.io`): each chain was asked for its id (`eth_chainId`) and for code at every address this
document names (`eth_getCode`). No transaction was sent and no key was used. Re-run it with
`node tooling/verify-providers.mjs`; `chronos chains --verify` covers the registry rows alone.

**Result: 45 of 45 addresses hold code, 0 failed.** Every address written in this document was among them (4 in full,
48 elided).

| Chain | Checked | Hold code | Failed |
| --- | --- | --- | --- |
| Arbitrum One (42161) | 34 | 34 | 0 |
| Base (8453) | 6 | 6 | 0 |
| OP Mainnet (10) | 5 | 5 | 0 |

Arbitrum One carried the registry's six contracts, the Aave provider, Morpho, the V4 PoolManager, the 24
factory/router/quoter addresses of the venues, and the deployed `ChronosFlashArb` named by this install's
`CHRONOS_FLASH_ARB_ADDRESS` (13,436 bytes). `PoolAddressesProvider.getPool()` answered `0x794a…4814aD`, the pool the
engine uses, so the provider path is live rather than falling back.

What did not pass: nothing failed. Two rows are not applicable rather than passed — Base and OP Mainnet have no
`ChronosFlashArb` for this install (they stay read-only behind `guard()`), and Morpho Blue is absent on OP Mainnet, as
the registry records.
