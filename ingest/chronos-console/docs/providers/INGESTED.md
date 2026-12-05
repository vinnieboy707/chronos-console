# Provider docs — ingested 2026-11-27

Source-of-truth summaries for the APIs and platforms the engine and its witnesses call. Each entry: what we use, the
provider's hard requirements, and where Chronos enforces them. Full URLs in `SOURCES` in `lib/providers.cjs` and per-file
header comments. Assistant-only OAuth connections (GitHub, Gmail, Google Drive and the Uniswap API) are catalogued in
`lib/foresight.cjs`, not here.

Extended 2026-12-05: Base/OP Mainnet RPC, Uniswap SwapRouter02 + QuoterV2, the key inventory, and what
`honeycomb-export` is (and is not).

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
- Other registry contracts in `lib/networks.cjs`: Balancer V2 vault `0xBA12…BF2C8` on all three chains; Uniswap V3
  factory Arbitrum One and OP Mainnet `0x1F98…1F984`, Base `0x3312…f6FDfD`; WETH Arbitrum One `0x82aF…3fBab1`,
  Base and OP Mainnet `0x4200…0006`.
- Morpho Blue (`lib/networks.cjs`): Arbitrum One `0x6c24…8F5e`, Base `0xBBBB…EEFFCb`, OP Mainnet absent — no code
  at the superchain address (verified live 2026-12-04).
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

### Balancer V2 / Morpho Blue / Uniswap V4 (reference lenders)
- Fees/liquidity read live each scan (Balancer `getFlashLoanFeePercentage`, Morpho/UniV4 `balanceOf`). No key, no ToS acceptance beyond on-chain use.
- Status: COMPLIANT.

### DEX venues (Uniswap/Pancake/Sushi/Camelot-Algebra/Curve)
- Use chain-specific deployment addresses (docs.uniswap.org, developer.pancakeswap.finance); verify `factory()`/`feeAmountTickSpacing()` at startup; Pancake 0.25% tier differs from Uni 0.30% — never assume tiers.
- Curve `get_dy(i,j,dx)` with int128 indexes; dynamic fees; **stableswap-ng repo grants no fork licence — do not copy its code**, only call it.
- Uniswap V3 BUSL→GPL, periphery GPL-2.0; Pancake GPL-2.0-or-later — retain notices on any copied file (none currently vendored).
- Status: COMPLIANT (call-only; no forked code in `vendor/`).

## Keys held, and what each one authorises
- RPC (Arbitrum): `ARB_RPC_URL`, `ARBITRUM_RPC_URL`, `RPC_URL`, `ALCHEMY_RPC_URL`, `ARB_RPC_URL_2`…`_5` (URLs that
  carry the key), plus bare keys `ALCHEMY_API_KEY`, `INFURA_API_KEY` (+`INFURA_PLAN`), `SWIFTNODES_API_KEY`
  (+`SWIFTNODES_PLAN`), `DRPC_ARB_URL` (+`DRPC_PLAN`), `ANKR_ARB_URL` (+`ANKR_PLAN`), `CHAINSTACK_ARB_URL`
  (+`CHAINSTACK_PLAN`), `GETBLOCK_API_KEY` (+`GETBLOCK_REGION`, `GETBLOCK_PLAN`). All server-side, all paced by
  `lib/providers.cjs` inside the plan you declare.
- Read-only data: `ETHERSCAN_API_KEY` (V2, `chainid=42161`, 350 ms pacing, attribution where displayed),
  `ONEINCH_API_KEY` (Business, `api.1inch.com`, read-only gas/quote calls).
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

## 1inch / Firecrawl / Firebase
- 1inch Business key: `Authorization: Bearer` on `api.1inch.com`; 402 = pay-per-call refusal (already handled in `testHttpKey`); key server-side.
- Firecrawl (`tooling/lib/firecrawl.mjs`, direct HTTP to `api.firecrawl.dev`): key server-side, respect crawled sites' ToS/robots.
- Firebase (portal hosting/auth): console itself holds no Firebase keys; portal package owns them.
- Status: COMPLIANT; no console changes.
