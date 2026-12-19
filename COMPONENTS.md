# COMPONENTS — everything Chronos talks to, A–Z

One index of every outside thing this console uses: chain nodes and public endpoints, indexers, AI providers, data
APIs, the database and its storage, Google, the phone, the tools and the venues. It is **generated** by `chronos docs`
from the code's own tables (`lib/components.cjs`, `lib/providers.cjs`, `lib/networks.cjs`, `venues.json`,
`server/schema.sql`), so it cannot describe a service the code does not have, and cannot miss one the code does:
`test/components.test.cjs` fails when a catalog key, a provider, a measured endpoint or a venue has no entry here.

Read it with `MASTER-FILES.md` (which file is authoritative) and `ENV-LEDGER.md` (which variable is set). This page is
the third question: *what is it, where is it called, and with which parameters.*

## The zero-waste rules these parameters exist to enforce

1. **Ask once, at the widest page the service serves** — never wider than it accepts, never a second request for the
   same page.
2. **Dedupe an identical question** inside its cache window instead of paying for it twice.
3. **Batch** writes and JSON-RPC calls up to the plan's limit; a batch of one where the plan allows 100 is waste.
4. **Never retry a limit on the same host.** `attempts` is 1 everywhere on purpose: a refusal fails over (another node,
   another endpoint) and the refusal is named.
5. **Never poll.** Scans run on a signal (block, `newHeads`, cron for retention), not on a timer that asks the same
   question on a schedule.
6. **Bound the range** to what the endpoint measured: a 10,000-block query on an endpoint that accepts 100 is a wasted
   call and a false "provider is broken" conclusion.

## Services, chains and tools

<!-- GENERATED:components -->
| Component | Kind | What it is for | Where | Variable names it owns |
| --- | --- | --- | --- | --- |
| **1inch** | DEX aggregator | routing, prices and liquidity sources on Arbitrum One | `lib/oneinch.cjs` | `ONEINCH_` |
| **1RPC** | Chain node | a keyless Ethereum read endpoint of last resort (200 requests a day) — public tier 200 requests a day, 50-block logs (chainstack.com, read 2026-12-19); day cap CHRONOS_1RPC_DAY_CAP | `lib/networks.cjs` | — |
| **Alchemy** | Chain node | primary Arbitrum One reads and the block feed | `lib/providers.cjs` | `ALCHEMY_API_KEY`, `ALCHEMY_RPC_URL`, `ALCHEMY_WSS_URL` |
| **Ankr** | Chain node | Arbitrum (and Base) node; its keyless path now refuses calls without a key | `lib/providers.cjs` | `ANKR_ARB_URL`, `ANKR_PLAN` |
| **Anthropic** | AI provider | the VP's analyst when its key is the one in use | `lib/agents.cjs` | `ANTHROPIC_API_KEY` |
| **Arbitrum One** | Chain | the chain this install trades on: contract, venues, Aave and Morpho reads | `lib/networks.cjs` | `ARB_RPC_URL`, `ARBITRUM_RPC_URL`, `RPC_URL`, `ARB_PRIVATE_RPC`, `ARB_RPC_URL_2`, `ARB_RPC_URL_3`, `ARB_RPC_URL_4`, `ARB_RPC_URL_5`, `ARB_WSS_URL`, `ARBITRUM_WSS_URL`, `ARBITRUM_WSS_URL_2` |
| **Arbitrum sequencer** | Chain endpoint | speed pack, off by default: trades also sent straight to arb1-sequencer.arbitrum.io (once, only the bytes the executor recorded), and the PGA priority-fee bid read from your own node (one eth_feeHistory per send) — the endpoint takes only eth_sendRawTransaction(Conditional) (docs.arbitrum.io node-providers); chronos latency and verify-real ask it eth_chainId only | `lib/seqsubmit.cjs, lib/pgabid.cjs` | `EXEC_SEQUENCER_SUBMIT`, `EXEC_PGA_BID`, `EXEC_PGA_PERCENTILE` |
| **Base** | Chain | read-only: Aave pool, Uniswap and Morpho addresses; no contract deployed here yet — logs are read from PublicNode at up to 10,000 blocks; base.org refuses eth_getLogs (-32011), so it carries head and eth_call only | `lib/networks.cjs` | `BASE_RPC_URL` |
| **Blockscout** | Chain indexer | the independent witness: chain head, a contract, balances, receipts — per-instance hosts answer 403 to non-browser clients and the multichain API answers 402 without a key (measured 2026-12-05): it is the witness, never the reader | `lib/blockscout.cjs` | `CHRONOS_BLOCKSCOUT_URL`, `BLOCKSCOUT_API_KEY` |
| **Bykaranteli** | Derivatives data | funding and basis readings for the derivatives checks | `lib/dataapis.cjs` | `BYKARANTELI_API_KEY` |
| **CarsXE** | Data API | catalogued vehicle lookup (enabled only when its key is set) | `lib/dataapis.cjs` | `CARSXE_API_KEY` |
| **Chainstack** | Chain node | an Arbitrum node you own, paced inside its plan — the developer plan caps eth_getLogs at 100 blocks; a paid plan is read at its own cap (lib/providers.cjs) | `lib/providers.cjs` | `CHAINSTACK_ARB_URL`, `CHAINSTACK_PLAN` |
| **Cloud KMS** | Signing service | the HSM key that signs trades when the phone key agent is not the signer | `lib/kms.cjs` | `CHRONOS_EXECUTOR_KMS_KEY` |
| **Data.gov** | Data API | catalogued public dataset lookup (enabled only when its key is set) | `lib/dataapis.cjs` | `DATA_GOV_API_KEY` |
| **dRPC** | Chain node | keyless Arbitrum/Base reads in 100-block windows, or your own endpoint | `lib/providers.cjs` | `DRPC_ARB_URL`, `DRPC_PLAN` |
| **Ethereum** | Chain | read-only: ETH and main token balances of your owner, executor and contract for chronos balances; nothing is sent — your ETH_RPC_URL, else the public https://ethereum-rpc.publicnode.com (rate limited); each node must answer as chain 1 | `lib/walletbalances.cjs` | `ETH_RPC_URL` |
| **Etherscan V2** | Chain indexer | verification, receipts and the Arbitrum liquidation measurement — responses cap at 1,000 records: narrow the range instead of paging past it | `lib/etherscan.cjs` | `ETHERSCAN_API_KEY` |
| **Firecrawl** | Web scraper | allowlisted documentation reads for research — robots.txt and a per-url cache are enforced in tooling/lib/firecrawl.mjs | `lib/foresight.cjs + tooling/lib/firecrawl.mjs` | `FIRECRAWL_API_KEY` |
| **Gemini** | AI provider | an alternate model for the VP and Genie | `lib/agents.cjs` | `GEMINI_API_KEY`, `GOOGLE_API_KEY` |
| **GetBlock** | Chain node | an Arbitrum node you own, metered in compute units | `lib/providers.cjs` | `GETBLOCK_API_KEY`, `GETBLOCK_ARB_URL`, `GETBLOCK_PLAN`, `GETBLOCK_REGION` |
| **GitHub** | Tooling | pushing sealed commits (assistant-only; the engine never reads it) | `tooling (GITHUB_TOKEN)` | `GITHUB_TOKEN` |
| **Gmail** | Tooling | reading the owner's mail when asked (assistant-only: an integration, not a variable) | `assistant integrations` | — |
| **Google Drive** | Object storage | the env-file pull on update and the release mirror | `lib/drivepull.cjs` | `GOOGLE_DRIVE_FOLDER_ID`, `GOOGLE_APPLICATION_CREDENTIALS`, `CHRONOS_DRIVE_ENV_FOLDER` |
| **Helius** | Chain node | Solana reads and address history (getSignaturesForAddress), asked before SOL_RPC_URL and the public node — free plan 1M credits a month, RPC 10 req/s, 1 credit a call (helius.dev/docs/billing, read 2026-12-19); day cap CHRONOS_HELIUS_DAY_CAP | `lib/explorers.cjs` | `HELIUS_API_KEY` |
| **HeritageDeed** | Data API | catalogued deed lookup (enabled only when its key is set) | `lib/dataapis.cjs` | `HERITAGEDEED_API_KEY` |
| **IDScan** | Data API | catalogued identity-document lookup (enabled only when its keys are set) | `lib/dataapis.cjs` | `IDSCAN_API_KEY`, `IDSCAN_BEARER_TOKEN` |
| **Infura** | Chain node | an Arbitrum node you own, paced inside its daily credits | `lib/providers.cjs` | `INFURA_API_KEY`, `INFURA_PLAN` |
| **Jupiter** | DEX aggregator | Solana quotes pinned to one venue at a time, so two venues can be compared at the same block — the lite plan needs no key and allows 60 quotes a minute; a scan asks one a second | `lib/solana.cjs` | `SOL_QUOTE_URL`, `SOL_SCAN_` |
| **LlamaRPC** | Chain node | a keyless Arbitrum option: listed and named, but measured as not answering — no TLS answer on 2026-12-05: kept as the last try so a failure names LlamaRPC | `lib/networks.cjs` | — |
| **OKLink** | Chain indexer | a third explorer on Ethereum, Arbitrum One and Base (head, receipts, logs): the only free keyed reader on Base — free plan 1,000,000 calls at 3 calls/s, key in the Ok-Access-Key header (oklink.com/docs/en, read 2026-12-19); day cap CHRONOS_OKLINK_DAY_CAP | `lib/explorers.cjs` | `OKLINK_API_KEY` |
| **OP Mainnet** | Chain | read-only: registry entry and shared contract addresses; no contract deployed here yet | `lib/networks.cjs` | `OP_RPC_URL`, `OPTIMISM_RPC_URL` |
| **OpenAI** | AI provider | an alternate model for the VP and Genie | `lib/agents.cjs` | `OPENAI_API_KEY` |
| **OpenRouter** | AI provider | the default model route, with a key rotation of up to five keys | `lib/agents.cjs` | `OPENROUTER_API_KEY` |
| **PublicNode** | Chain node | keyless Arbitrum (head and eth_call only: eth_getLogs answered HTTP 403), Base (10,000-block logs) and Ethereum reads | `lib/providers.cjs` | — |
| **QuickNode** | Chain node | an Arbitrum node you own (no published per-call cost, so it is never a burst member) | `lib/providers.cjs` | — |
| **RapidAPI** | Data API | catalogued marketplace gateway (enabled only when its key is set) | `lib/dataapis.cjs` | `RAPIDAPI_KEY` |
| **Resend** | Email | the report and alert mail the Supabase functions send | `server/functions + Supabase Vault` | `resend_api_key` |
| **Routescan** | Chain indexer | the keyless Etherscan-style explorer lib/explorers.cjs asks between Blockscout and Etherscan, on Ethereum (and Arbitrum, Base and OP where it serves them) — keyless 2 req/s and 10,000 calls a day per IP; a free key (sent in the apikey header) gives 5 req/s and 100k a day (docs.routescan.io, read 2026-12-18) | `lib/explorers.cjs` | `ROUTESCAN_API_KEY` |
| **Solana** | Chain | the read-only scan's priority fee and the mints its routes are quoted between | `lib/solana.cjs` | `SOL_RPC_URL`, `SOL_SCAN_SIZE_USD`, `SOL_SCAN_VENUES` |
| **Supabase** | Database and storage | Postgres, PostgREST, Realtime, Storage and Vault behind the portal and the engine — PostgREST answers at most 1,000 rows: page with limit/offset rather than asking again for everything | `lib/supabase.cjs + server/` | `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_KEY`, `CHRONOS_PORTAL_URL`, `CHRONOS_PORTAL_PUBLISHABLE_KEY`, `CHRONOS_SYNC_URL`, `CHRONOS_RELEASE_BASE`, `CHRONOS_RELAY` |
| **SwiftNodes** | Chain node | an Arbitrum node you own, paced inside its monthly requests — the free plan caps eth_getLogs at 100 blocks; a paid plan is read at its own cap (lib/providers.cjs) | `lib/providers.cjs` | `SWIFTNODES_API_KEY`, `SWIFTNODES_PLAN` |
| **Termux:API** | Device | the phone: notifications, speech and the key agent behind its signature | `lib/notify.cjs` | `CHRONOS_VOICE_ENGINE` |
| **Uniswap Trading API** | Order book | read-only: open UniswapX Dutch_V3 orders on Arbitrum One for chronos uniswapx (nothing is signed or sent) — at most --pages requests per run (default 5), 4 a second | `lib/uniswapx.cjs` | `UNISWAP_API_KEY` |
| **Veryfi** | Data API | catalogued document-capture lookup (enabled only when its keys are set) | `lib/dataapis.cjs` | `VERYFI_CLIENT_ID`, `VERYFI_USERNAME`, `VERYFI_API_KEY` |
| **Wallets you control** | On-chain addresses | gas wallet, payout wallet, tax reserve and operating treasury (public addresses, never keys) | `lib/payout.cjs` | `GAS_WALLET_ADDRESS`, `PAYOUT_WALLET_ADDRESS`, `TAX_RESERVE_VAULT`, `OPERATING_TREASURY`, `CHRONOS_FLASH_ARB_ADDRESS`, `CONTRACT_ADDRESS`, `CHRONOS_EXECUTOR_ADDRESS` |
| **Webhooks you own** | Outbound alerts | your own alert endpoint: HMAC-signed, device-signed when it is this project's function | `lib/webhook.cjs` | `CHRONOS_ALERT_WEBHOOK_URL`, `CHRONOS_ALERT_WEBHOOK_SECRET`, `CHRONOS_WEBHOOK_URL`, `ARB_WEBHOOK_URL` |
<!-- /GENERATED:components -->

## Call parameters

<!-- GENERATED:calls -->
| Component | Page (rows) | Batch | Range (blocks) | Cache | Gap | Timeout | Attempts |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **1inch** | 100 | 1 | — | 300000 ms | — | 15000 ms | 1 |
| **1RPC** | 1000 | 1 | 50 | — | 120 ms | 15000 ms | 1 |
| **Alchemy** | 1000 | 100 | 10000 | — | 250 ms | 15000 ms | 1 |
| **Ankr** | 1000 | 100 | 100 | — | — | 15000 ms | 1 |
| **Arbitrum One** | 1000 | 100 | 10000 | — | — | 15000 ms | 1 |
| **Base** | 1000 | 100 | — | — | — | 15000 ms | 1 |
| **Blockscout** | 50 | 1 | — | — | 220 ms | 10000 ms | 1 |
| **Bykaranteli** | 100 | 1 | — | 600000 ms | — | 15000 ms | 1 |
| **CarsXE** | 100 | 1 | — | 600000 ms | — | 15000 ms | 1 |
| **Chainstack** | 1000 | 100 | 100 | — | — | 15000 ms | 1 |
| **Data.gov** | 1000 | 1 | — | 600000 ms | — | 15000 ms | 1 |
| **dRPC** | 1000 | 3 | 100 | — | 50 ms | 15000 ms | 1 |
| **Etherscan V2** | 1000 | 1 | — | — | 350 ms | 15000 ms | 1 |
| **Firecrawl** | — | 1 | — | — | 1000 ms | 30000 ms | 1 |
| **GetBlock** | 1000 | 100 | 10000 | — | — | 15000 ms | 1 |
| **Google Drive** | 1000 | 1 | — | — | — | 30000 ms | 1 |
| **Helius** | 1000 | 1 | — | — | 125 ms | 10000 ms | 1 |
| **HeritageDeed** | 100 | 1 | — | 600000 ms | — | 15000 ms | 1 |
| **IDScan** | 100 | 1 | — | 600000 ms | — | 15000 ms | 1 |
| **Infura** | 1000 | 100 | 10000 | — | — | 15000 ms | 1 |
| **Jupiter** | 1 | 1 | — | — | 1100 ms | 15000 ms | 1 |
| **LlamaRPC** | 1000 | 1 | 0 | — | — | 15000 ms | 1 |
| **OKLink** | 1000 | 1 | — | — | 420 ms | 10000 ms | 1 |
| **OP Mainnet** | 1000 | 100 | 0 | — | — | 15000 ms | 1 |
| **OpenRouter** | — | 1 | — | — | 1000 ms | 60000 ms | 1 |
| **PublicNode** | 1000 | 1 | — | — | 120 ms | 15000 ms | 1 |
| **QuickNode** | 1000 | 100 | 10000 | — | — | 15000 ms | 1 |
| **RapidAPI** | 100 | 1 | — | 600000 ms | — | 15000 ms | 1 |
| **Routescan** | 1000 | 1 | — | — | 500 ms | 10000 ms | 1 |
| **Solana** | 1 | 1 | — | — | 250 ms | 15000 ms | 1 |
| **Supabase** | 1000 | 100 | — | — | 120 ms | 15000 ms | 1 |
| **SwiftNodes** | 1000 | 20 | 100 | — | — | 15000 ms | 1 |
| **Uniswap Trading API** | 50 | 1 | — | — | 250 ms | 20000 ms | 1 |
| **Veryfi** | 100 | 1 | — | 600000 ms | — | 15000 ms | 1 |
<!-- /GENERATED:calls -->

## Venues (protocols on Arbitrum One)

<!-- GENERATED:protocols -->
| Protocol | Kind | On-chain anchor | Where |
| --- | --- | --- | --- |
| **algebra_v1** | algebra venue | factory 0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B | `venues.json` |
| **camelot_v2** | v2 venue | factory 0x6EcCab422D763aC031210895C81787E87B43A652 | `venues.json` |
| **curve_stable** | curve venue | 4 listed pools | `venues.json` |
| **dromos_v3** | dromos venue | factory 0x88a60ee77392577c355C0acb2A8d476D5a4EC03a | `venues.json` |
| **pancake_v2** | v2 venue | factory 0x02a84c1b3BBD7401a5f7fa98a384EBC70bB5749E | `venues.json` |
| **pancake_v3** | v3 venue | factory 0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865 | `venues.json` |
| **ramses_v3** | ramses venue | factory 0xd0019e86edB35E1fedaaB03aED5c3c60f115d28b | `venues.json` |
| **sushi_v2** | v2 venue | factory 0xc35DADB65012eC5796536bD9864eD8773aBc74C4 | `venues.json` |
| **sushi_v3** | v3 venue | factory 0x1af415a1EbA07a4986a52B6f2e7dE7003D82231e | `venues.json` |
| **uniswap_v2** | v2 venue | factory 0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9 | `venues.json` |
| **uniswap_v3** | v3 venue | factory 0x1F98431c8aD98523631AE4a59f267346ea31F984 | `venues.json` |
| **uniswap_v4** | v4 venue | factory undefined | `venues.json` |
<!-- /GENERATED:protocols -->

## Database and storage

<!-- GENERATED:database -->
**Postgres (Supabase).** 20 tables, 8 owner-read views, 9 SECURITY DEFINER functions, 3 cron jobs, one private Storage bucket. Source: `server/schema.sql`, which recreates an empty project exactly; `test/server.test.cjs` proves every table and column the code uses is defined there.

| Object | Kind | What it holds |
| --- | --- | --- |
| `agent_events` | table | rows the engine writes; row-level security, owner-only read |
| `approvals` | table | rows the engine writes; row-level security, owner-only read |
| `balances_verified` | table | rows the engine writes; row-level security, owner-only read |
| `chain_trades` | table | rows the engine writes; row-level security, owner-only read |
| `devices` | table | rows the engine writes; row-level security, owner-only read |
| `email_log` | table | rows the engine writes; row-level security, owner-only read |
| `executions` | table | rows the engine writes; row-level security, owner-only read |
| `genie_messages` | table | rows the engine writes; row-level security, owner-only read |
| `genie_threads` | table | rows the engine writes; row-level security, owner-only read |
| `heartbeats` | table | rows the engine writes; row-level security, owner-only read |
| `mode_events` | table | rows the engine writes; row-level security, owner-only read |
| `opportunities` | table | rows the engine writes; row-level security, owner-only read |
| `payouts` | table | rows the engine writes; row-level security, owner-only read |
| `pool_moves` | table | rows the engine writes; row-level security, owner-only read |
| `releases` | table | rows the engine writes; row-level security, owner-only read |
| `reports` | table | rows the engine writes; row-level security, owner-only read |
| `revenue_entries` | table | rows the engine writes; row-level security, owner-only read |
| `route_stats` | table | rows the engine writes; row-level security, owner-only read |
| `shadow_runs` | table | rows the engine writes; row-level security, owner-only read |
| `watchdog_state` | table | rows the engine writes; row-level security, owner-only read |
| `chain_indicators` | view | computed for the portal from `chain_trades` and the tables above |
| `chain_numbers` | view | computed for the portal from `chain_trades` and the tables above |
| `chain_policies` | view | computed for the portal from `chain_trades` and the tables above |
| `competitors` | view | computed for the portal from `chain_trades` and the tables above |
| `mainnet_progress` | view | computed for the portal from `chain_trades` and the tables above |
| `profit_gap` | view | computed for the portal from `chain_trades` and the tables above |
| `route_insights` | view | computed for the portal from `chain_trades` and the tables above |
| `venue_usage` | view | computed for the portal from `chain_trades` and the tables above |
| `chronos_email()` | function | SECURITY DEFINER, revoked from every client role |
| `chronos_email_report()` | function | SECURITY DEFINER, revoked from every client role |
| `chronos_pool_moves_broadcast()` | function | SECURITY DEFINER, revoked from every client role |
| `chronos_prune_moves()` | function | SECURITY DEFINER, revoked from every client role |
| `chronos_retention()` | function | SECURITY DEFINER, revoked from every client role |
| `chronos_set_secret()` | function | SECURITY DEFINER, revoked from every client role |
| `chronos_watchdog()` | function | SECURITY DEFINER, revoked from every client role |
| `grant_owner_role()` | function | SECURITY DEFINER, revoked from every client role |
| `is_owner()` | function | SECURITY DEFINER, revoked from every client role |

**Cron.** chronos-watchdog (*/5 * * * *) · chronos-retention (17 11 * * *) · chronos-prune-moves (*/15 * * * *).

**Storage.** `releases` (private): release archives, read by the installer through a signed function, never public.

**Retention (so the database does not grow without a bound).** route_stats 14 days · agent_events 30 days · route_stats 14 days · agent_events 30 days · chain_trades 90 days · pool_moves 2 hours · pool_moves 2 hours.

**Call parameters.** PostgREST answers at most **1,000 rows** and the engine writes in batches of **100**, with a **120 ms** gap per host; a read asks for the columns it needs and pages with `limit`/`offset` rather than repeating a full scan.
<!-- /GENERATED:database -->

## What is live, and how it was checked

Measured on **2026-12-05** against the Chronos project (`cgahfflzotplqsanetbb`, Postgres 17.12, region us-west-2,
`ACTIVE_HEALTHY`):

| Object | Live | Recorded in `server/schema.sql` |
| --- | --- | --- |
| Tables (`public`) | 20 | 20 |
| Views (`public`) | 8 | 8 |
| Functions (`public`, SECURITY DEFINER) | 9 plus Supabase's own `rls_auto_enable` | 9 |
| Row-level-security policies | 28 | 28 |
| Cron jobs | 3 (`chronos-prune-moves` every 15 min, `chronos-watchdog` every 5 min, `chronos-retention` daily 11:17 UTC) | 3 |
| Storage buckets | 1 (`releases`, private) | 1 |
| Storage objects | 59 | — (data, not schema) |

Reproduce the schema audit with the Supabase integration (read-only):

```sql
select 'function' kind, routine_name name from information_schema.routines where routine_schema = 'public'
union all select 'policy', schemaname || '.' || tablename || ':' || policyname from pg_policies where schemaname = 'public';
select jobname, schedule, active from cron.job;
select id, name, public from storage.buckets;
```

**Nothing was missing, so nothing was invented.** The database and the bucket were already provisioned; adding an
object no code writes would be a second source of truth. The one gap this audit confirms is the one `POLICIES.md` §3.7
already names: `public.reports` has no durable event id, so a replayed webhook delivery can duplicate a report row. It
stays open with its route (the sender must carry an event id first) rather than shipping a column nothing fills.
