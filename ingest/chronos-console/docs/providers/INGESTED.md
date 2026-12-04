# Provider docs — ingested 2026-11-27

Source-of-truth summaries for the APIs and platforms the engine and its witnesses call. Each entry: what we use, the
provider's hard requirements, and where Chronos enforces them. Full URLs in `SOURCES` in `lib/providers.cjs` and per-file
header comments. Assistant-only OAuth connections (GitHub, Gmail, Google Drive and the Uniswap API) are catalogued in
`lib/foresight.cjs`, not here.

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
- Pool resolved via `PoolAddressesProvider.getPool()` with hardcoded `0x794a…4814aD` fallback; provider `0xa976…BaB3CD` (new `CHRONOS_AAVE_PROVIDER` override). Added `resolveAavePool()`.
- ToS: Developer Tools terms — comply with law, sanctions/prohibited-party restrictions; never leave funds on receiver (griefing). Read-only use here.
- Status: COMPLIANT after change.

### Balancer V2 / Morpho Blue / Uniswap V4 (reference lenders)
- Fees/liquidity read live each scan (Balancer `getFlashLoanFeePercentage`, Morpho/UniV4 `balanceOf`). No key, no ToS acceptance beyond on-chain use.
- Status: COMPLIANT.

### DEX venues (Uniswap/Pancake/Sushi/Camelot-Algebra/Curve)
- Use chain-specific deployment addresses (docs.uniswap.org, developer.pancakeswap.finance); verify `factory()`/`feeAmountTickSpacing()` at startup; Pancake 0.25% tier differs from Uni 0.30% — never assume tiers.
- Curve `get_dy(i,j,dx)` with int128 indexes; dynamic fees; **stableswap-ng repo grants no fork licence — do not copy its code**, only call it.
- Uniswap V3 BUSL→GPL, periphery GPL-2.0; Pancake GPL-2.0-or-later — retain notices on any copied file (none currently vendored).
- Status: COMPLIANT (call-only; no forked code in `vendor/`).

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
