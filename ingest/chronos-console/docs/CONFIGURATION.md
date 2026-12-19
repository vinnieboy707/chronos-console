# Configuration

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · **Configuration** · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.17.0**.
<!-- /GENERATED:version -->

## Where settings live

- **`.env`** in your workspace (`~/workspaces/chronos-master-workspace/.env`), mode 600. Chronos reads it; it is
  never printed, synced or packaged.
- **Change one value:** `chronos set KEY VALUE` (checked against the ranges below). For a secret, run
  `chronos set KEY` with no value: it asks at a hidden prompt so the secret stays out of your shell history. In a
  script, pipe it: `printf '%s\n' "$VALUE" | chronos set KEY` (still not in argv or history). Chronos never writes a
  signing key in plaintext. `chronos deploy` and `chronos payout` resolve the owner key in this order: MetaMask (if you
  chose it), your encrypted keystore (`data/keystore/owner.json`, passphrase), a key you keep in `.env`, otherwise they
  ask for it hidden for that run. After a typed key they offer to keep it encrypted on the device (`chronos owner save`).
- **Cloud engine:** `chronos cloud-pack` writes `chronos-settings.env` with settings and public addresses only, never
  secrets, signing keys or the executor's identity.
- **Precedence:** a process environment variable overrides the same key in `.env`. `chronos set` rejects values
  outside a setting's range; `chronos doctor` reports settings that are missing or invalid.

## Scanner, measurement and connection settings

<!-- GENERATED:settings -->
### Scanner

| Setting | Range | Suggested | What it controls |
| --- | --- | --- | --- |
| `MIN_NET_PROFIT_USD` | 0.01 – 10000 | 0.10 | absolute minimum net profit per trade, USD (the floor is this or FLOOR_GAS_MULT × the route's gas, whichever is larger) |
| `FLOOR_GAS_MULT` | 0 – 20 | 1.5 | a trade must keep at least this many times its own gas cost (default 1.5; 0 = fixed floor only) |
| `MAX_SLIPPAGE_BPS` | 1 – 500 | 35 | max price impact per leg, basis points |
| `GAS_CEILING_GWEI` | 0.001 – 10 | 0.05 | gas gate: no trade above this gas price |
| `GAS_UNITS_ASSUMED` | 100000 – 5000000 | 900000 | gas units for flash loan + 2 swaps (calibrate it) |
| `SIZE_LADDER_USD` | 1 – 1000000 | 200,500,1000,2500,5000,10000,25000 | borrow sizes to try; smallest and largest are your limits |
| `SCREEN_SIZE_USD` | 1 – 1000000 | 1000 | size used to screen every route |
| `SOL_SCAN_SIZE_USD` | 1 – 1000000 | 100 | size chronos sol scan tests each Solana route at (USD); the scan converts it to SOL at the price its own probe quote returned |
| `SCAN_TOPK` | 1 – 100 (whole) | 12 | routes that get the full size search |
| `OPT_REFINE_ITERS` | 0 – 64 (whole) | 16 | refinement steps after the ladder |
| `MIN_PROFIT_CAPTURE_BPS` | 0 – 10000 (whole) | 5000 | on-chain minProfit as share of quoted profit |
| `SLIPPAGE_PROBE_USD` | 0.01 – 10000 | 10 | small probe used to measure price impact |
| `DEADLINE_SECONDS` | 2 – 3600 (whole) | 3 | deadline in prepared contract calls (seconds after the latest block; a late landing wastes gas on a stale price) |
| `SCAN_MAX_LEGS` | 2 – 5 (whole) | 4 | longest route tried (2 to 5; never more than your deployed contract accepts: v2.1+ takes 5, older 4; 5 costs many more quotes per scan) |
| `CHRONOS_DISCOVER_TOKENS` | 0 – 200 (whole) | 40 | tokens beyond Aave's reserves to look for pools between (nominated by the public token list, checked on-chain; 0 = off) |
| `HOT_SCAN_MS` | 0 – 60000 (whole) | 3000 | fast re-check of the closest routes between full scans, in ms (0 = off) |
| `CHRONOS_FAST_MIN_GAP_MS` | 100 – 60000 (whole) | 250 | shortest gap between two fast re-checks started by a swap the sequencer feed saw in one of your pools, in ms (default 250; below 100 counts as 100). Paid from the fast lane's share of the month's CU (CHRONOS_FAST_BUDGET_PCT): when that share is spent the fast lane pauses. Blocks and the timer keep HOT_SCAN_MS |
| `DEPTH_MIN_FILL` | 0.05 – 0.99 | 0.5 | depth check: a pool whose small probe trade gets less than this share of its own quoted price is benched (it has a price but almost nothing behind it) |
| `DEPTH_MIN_USD` | 0 – 10000000 | 1000 | depth floor: a V2 pair holding less than this many USD on a priced side is left out of routing (unset: the larger of $1,000 and 5× your smallest trade size) |
| `DEAD_LOSS_PCT` | 1 – 50 | 5 | a route losing more than this % of its size at screening is a dead pool (benched, never shortlisted), not a missing price gap |
| `DEPTH_BENCH_HOURS` | 0.25 – 72 | 6 | hours a pool that failed the depth check stays out of routing before it is tried again |
| `RESEARCH_EVERY_MIN` | 10 – 1440 | 60 | minutes between competitor research runs on your primary device (flash loans and own-capital arbitrage from the chain, pooled in chain_trades) |
| `ONEINCH_EVERY_MIN` | 60 – 10080 (whole) | 720 | minutes between 1inch slow-loop runs on your primary device (routable sources against venues.json, and the fee-on-transfer list); 60 is the floor, because 1inch REST is a slow helper and never a per-block or per-scan call |
| `RESEARCH_SWAP_BLOCKS` | 0 – 20000 | 600 | how many of the newest blocks research reads every swap from to find own-capital arbitrage (600 ≈ 2.5 min; 0 = flash loans only). Larger reads more logs from your node |
| `SCAN_QUOTE_CYCLES` | 10 – 5000 (whole) | 400 | cycles that pass the price screen and get real quotes each scan |

### Measurement

| Setting | Range | Suggested | What it controls |
| --- | --- | --- | --- |
| `MEASURE_MINUTES` | 1 – 10080 (whole) | 60 | length of a measurement run |
| `MEASURE_INTERVAL_SEC` | 5 – 3600 (whole) | 20 | seconds between scans |
| `GO_MIN_EPISODES` | 1 – 100000 (whole) | 5 | GO needs at least this many opportunity episodes |
| `GO_MIN_DISTINCT_BLOCKS` | 1 – 100000 (whole) | 5 | GO needs opportunities in this many blocks |
| `GO_MIN_USD_PER_DAY` | 0 – 1000000000 | 5 | GO needs this projected $/day (upper bound) |

### Policies

| Setting | Range | Suggested | What it controls |
| --- | --- | --- | --- |
| `POLICY_T1_TAX_BPS` | 0 – 10000 (whole) | 3000 | T1: share of verified profit net of gas reserved for tax (3000 = 30%) |
| `MAX_DAILY_DRAWDOWN_USD` | 0 – 1000000000 | 25 | a realized loss this large in a UTC day switches live trading back to shadow |
<!-- /GENERATED:settings -->

## Execution policy

These limits govern the shadow ↔ live switch and every live send. Agents can propose changes only within them, and
only through an approval you grant in the portal.

<!-- GENERATED:policy -->
| Policy | Default | Allowed | What it does |
| --- | --- | --- | --- |
| `CHRONOS_MODE` | auto | auto / shadow | auto: switch to live by the rules below; shadow: never send |
| `EXEC_TIP_SHARE_BPS` | 1000 | 0 – 9000 | share of the trade's gross profit bid as priority fee (Arbitrum orders each 125 ms round by priority fee). 2026-12-14 block study: winners bid a median 1.8% of gross and up to 20% on their largest hits, and a larger bid barely moved them up the block |
| `EXEC_TIP_MIN_GWEI` | 0.0002 | 0 – 1 | smallest priority fee per gas a send bids, so it never ties at zero against a rival that tips (winners bid +0.0001 to +0.015 gwei over the base fee) |
| `EXEC_MAX_GAS_UNITS` | 1500000 | 200000 – 5000000 | gas limit cap per transaction |
| `MAX_DAILY_GAS_USD` | 5 | 0.1 – 1000 | gas you may lose to reverted transactions per UTC day; every send is sized so even a revert stays inside it, and reaching it switches back to shadow |
| `MAX_CONSECUTIVE_REVERTS` | 3 | 1 – 20 | reverted transactions in a row that switch back to shadow |
| `EXEC_MIN_GAS_ETH` | 0.002 | 0.0001 – 1 | executor ETH below this switches back to shadow (it cannot pay gas) |
| `EXEC_ROUTE_COOLDOWN_SEC` | 3 | 0 – 3600 | wait before sending the same route again (openings on one pool recur within seconds; 3 s is twelve 250 ms blocks) |
| `PROMOTE_MIN_WINS` | 5 | 1 – 1000 | shadow wins in the last 24 h needed before live |
| `PROMOTE_MIN_WIN_RATE_BPS` | 6000 | 1000 – 10000 | share of shadow runs that must win before live |
| `GUARD_MIN_SENDS` | 5 | 1 – 100 | profit guard: after this many live sends in a UTC day, a realized net ≤ $0 switches back to shadow until the next day |
| `EXEC_SHADOW_TOPK` | 3 | 1 – 20 | best approved routes simulated each scan |
<!-- /GENERATED:policy -->

## Deploy policy

Limits `chronos deploy` applies when it sets up your contract.

<!-- GENERATED:deploypolicy -->
| Setting | Default | Allowed | What it does |
| --- | --- | --- | --- |
| `MAX_LOAN_HEADROOM_PCT` | 20 | 0 – 200 | per-asset loan cap above your largest ladder size, so a price move does not block the largest trade |
| `EXEC_GAS_TOPUP_ETH` | 0.005 | 0.001 – 0.1 | ETH the executor should hold for gas; only the shortfall is sent |
<!-- /GENERATED:deploypolicy -->

## Keys and secrets

Secrets are entered in `chronos setup` (hidden input), tested where the service allows a safe live test, and written
to `.env` with mode 600. They never appear in logs, the dashboard or the portal.

<!-- GENERATED:secrets -->
| Key | Group | Purpose | Check when entered |
| --- | --- | --- | --- |
| `ARB_RPC_URL` | Connection | Arbitrum One RPC url the console scans with (contains your provider key) | tested (live where the service allows) |
| `RPC_URL` | Connection | generic RPC url some of your scripts read | tested (live where the service allows) |
| `ARBITRUM_RPC_URL` | Connection | backup Arbitrum RPC url | tested (live where the service allows) |
| `ALCHEMY_RPC_URL` | Connection | Alchemy Arbitrum url | tested (live where the service allows) |
| `SOL_RPC_URL` | Connection | Solana RPC url for chronos sol scan (default: the public api.mainnet-beta.solana.com, no key). Any Solana node works | tested (live where the service allows) |
| `ARB_PRIVATE_RPC` | Connection | private / protected RPC url | tested (live where the service allows) |
| `BASE_RPC_URL` | Connection | your Base node: Base reads (Aave liquidations, chain checks) use it before the keyless base.org endpoint. Tested against Base (chain 8453) | tested (live where the service allows) |
| `OP_RPC_URL` | Connection | your OP Mainnet node: the registry checks read it. Tested against OP Mainnet (chain 10) | tested (live where the service allows) |
| `OPTIMISM_RPC_URL` | Connection | a backup OP Mainnet node (read after OP_RPC_URL). Tested against OP Mainnet (chain 10) | tested (live where the service allows) |
| `ALCHEMY_API_KEY` | Connection | Alchemy API key (tested against its Arbitrum endpoint) | tested (live where the service allows) |
| `ARBITRUM_WSS_URL` | Connection | websocket url: the engine reacts to every new block | tested (live where the service allows) |
| `ARB_WSS_URL` | Connection | second websocket url (another provider) for a redundant block feed | tested (live where the service allows) |
| `ALCHEMY_WSS_URL` | Connection | Alchemy websocket url for a redundant block feed | tested (live where the service allows) |
| `ARBITRUM_WSS_URL_2` | Connection | another websocket url for a redundant block feed | tested (live where the service allows) |
| `OPENROUTER_API_KEY` | AI | OpenRouter key for AI agents (the only setting the AI agent needs: the model is chosen for you) | tested (live where the service allows) |
| `OPENROUTER_API_KEY_2` | AI | another OpenRouter key: used in turn with the others, each the fallback of the rest | tested (live where the service allows) |
| `OPENROUTER_API_KEY_3` | AI | another OpenRouter key (fallback in the rotation) | tested (live where the service allows) |
| `OPENROUTER_API_KEY_4` | AI | another OpenRouter key (fallback in the rotation) | tested (live where the service allows) |
| `OPENROUTER_API_KEY_5` | AI | another OpenRouter key (fallback in the rotation) | tested (live where the service allows) |
| `ANTHROPIC_API_KEY` | AI | Anthropic API key: Claude directly, in the same rotation as your OpenRouter keys | tested (live where the service allows) |
| `OPENAI_API_KEY` | AI | OpenAI key: GPT models in the same rotation as your other AI keys | tested (live where the service allows) |
| `GEMINI_API_KEY` | AI | Google AI key (AI Studio): Gemini models, in the same rotation as your other AI keys | tested (live where the service allows) |
| `GOOGLE_API_KEY` | AI | Google AI key used only when GEMINI_API_KEY is not set (same rotation) | tested (live where the service allows) |
| `BYKARANTELI_API_KEY` | Derivatives | Bybit API key: derivatives context (funding, open interest, liquidations) | tested (live where the service allows) |
| `CHRONOS_ANTHROPIC_MODEL` | AI | Claude model for ANTHROPIC_API_KEY (default claude-sonnet-5-5) | tested (live where the service allows) |
| `CHRONOS_OPENAI_MODEL` | AI | OpenAI model for OPENAI_API_KEY (default gpt-4.1-mini) | tested (live where the service allows) |
| `CHRONOS_GEMINI_MODEL` | AI | Gemini model for GEMINI_API_KEY / GOOGLE_API_KEY (default gemini-2.5-flash) | tested (live where the service allows) |
| `CHRONOS_GENIE_VOICE_SEX` | Voice | the speaker Genie narrates with (chronos genie voice --sex …); Android picks it from the language tag, macOS from the named voice) | tested (live where the service allows) |
| `CHRONOS_GENIE_ACCENT` | Voice | the accent Genie narrates with (chronos genie voice --accent …); it also sets the language tag the speech engine uses | tested (live where the service allows) |
| `CHRONOS_OWNER_SIGNER` | Safety | how owner actions (deploy, setup, payouts) are signed: metamask (you approve each one in MetaMask on a local page; the key never leaves MetaMask) or keystore (default: your encrypted keystore passphrase). One run: add --metamask | tested (live where the service allows) |
| `CHRONOS_STOP_GRACE_MS` | Safety | how long a stop (SIGTERM) may wait for an in-flight call before the engine exits anyway, in ms (default 5000) | tested (live where the service allows) |
| `CHRONOS_DAILY_SPEND_CAP_USD` | Safety | most a day (UTC) may cost in things no profit pays back: reverted trades' gas, AI calls (default 5). Anything that could go over it waits until the next day; trades that fit keep running | tested (live where the service allows) |
| `CHRONOS_WATCHDOG_STALL_SEC` | Safety | seconds the engine's loop may go without a sign of life before the watchdog restarts it (default 300, at least 60; off to turn it off) | tested (live where the service allows) |
| `CHRONOS_AI_CALL_USD` | AI | what one AI call is counted as against the daily spending cap (default 0.02 dollars) | tested (live where the service allows) |
| `CHRONOS_VP_AI_MAX_PER_DAY` | AI | most AI analyses the VP may run a day (default 12; 0 turns the analyst off) | tested (live where the service allows) |
| `CHRONOS_VP_AI_MIN_GAP_MIN` | AI | minutes between two AI analyses (default 60) | tested (live where the service allows) |
| `CHRONOS_MIND_MAX_CELLS` | AI | most cells the honeycomb mind may hold (default 120; it grows by 15 per open task up to this) | tested (live where the service allows) |
| `CHRONOS_RELAY` | Connection | price-move relay through your Supabase: share the pools your node sees move and re-quote the ones other engines saw move (default on; off to stop) | tested (live where the service allows) |
| `CHRONOS_MORPHO` | Connection | Morpho Blue address that research reads for fee-free flash loans (default: Arbitrum One's 0x6c247b1F…8F5e; off to skip) | tested (live where the service allows) |
| `CHRONOS_UNI_V4` | Connection | Uniswap V4 PoolManager the engine borrows from with no fee when your contract is v2.3+ (default: Arbitrum One's 0x360E68fa…FB32; off to skip) | tested (live where the service allows) |
| `CHRONOS_TEMPO_MAX` | Connection | how far the engine may speed up when scans find real gaps: 0 (never) to 3 (scans 3× as often, 2.5× routes quoted; default 3), always inside each node's plan | tested (live where the service allows) |
| `CHRONOS_ARCHIVE_FROM` | AI | extra folders (comma-separated) the VP's documentation archive indexes, secrets skipped | tested (live where the service allows) |
| `CHRONOS_VP_NUDGE_HOURS` | Company | hours between the VP's reminders about a road-to-cash step that is yours (default 3) | tested (live where the service allows) |
| `CHRONOS_VP_AUDIT_MIN` | Company | minutes between the VP's audits after its tasks (your checks + Blockscout + next step; default 30) | tested (live where the service allows) |
| `CHRONOS_VP_QUIET` | Company | quiet hours for those reminders, local time HH-HH (default 21-08; milestone results and money alerts still come) | tested (live where the service allows) |
| `CHRONOS_INDICATOR_RETIRE_DAYS` | Company | days an indicator may run without firing once before it is retired (default 7; it comes back the first time it would fire) | tested (live where the service allows) |
| `CHRONOS_REPORT_TIME` | Company | local time the VP writes your daily report (HH:MM, 24 h; default 07:30) | tested (live where the service allows) |
| `CHRONOS_AUTO_UPDATE` | Company | install newer releases by itself (on, the default; off: only notify). Only releases your publishing device signed, sha256-verified; your .env and data are kept; contract changes still need chronos deploy | tested (live where the service allows) |
| `CHRONOS_TZ` | Company | your time zone for the daily report (IANA name; default America/Los_Angeles) | tested (live where the service allows) |
| `CHRONOS_ALERT_WEBHOOK_URL` | Alerts | where incidents, resolution attempts and escalations go as signed JSON. Empty: your portal (your project's alerts function, device-signed). Your own https url, or off | tested (live where the service allows) |
| `CHRONOS_ALERT_WEBHOOK_SECRET` | Alerts | shared secret for the webhook signature (x-chronos-signature: HMAC-SHA256 over timestamp.body) | tested (live where the service allows) |
| `CHRONOS_AGENT_MODEL` | AI | OpenRouter model id for the AI agent (provider/model). Empty: the newest Claude Sonnet OpenRouter lists | tested (live where the service allows) |
| `SUPABASE_URL` | Data services | Supabase project url: dashboard → Project Settings → Data API → Project URL | tested (live where the service allows) |
| `SUPABASE_SECRET_KEY` | Data services | Supabase secret key (starts sb_secret_): dashboard → Project Settings → API Keys → Secret keys. The engine writes its heartbeat with it, on the apikey header (full database access: keep private) | tested (live where the service allows) |
| `SUPABASE_SERVICE_KEY` | Data services | Supabase legacy service-role JWT (full database access: keep private): dashboard → Project Settings → API Keys → Legacy API keys. The engine and chronos beat ask for SUPABASE_SECRET_KEY first and still read this name; the legacy key is being deprecated | tested (live where the service allows) |
| `SOL_QUOTE_URL` | Data services | Jupiter quote API url for chronos sol scan (default: the free lite-api endpoint, no key). Every quote is pinned to one venue with its dexes parameter | tested (live where the service allows) |
| `SOL_SCAN_VENUES` | Data services | venues chronos sol scan pins each quote to, comma separated (default: Raydium, Raydium CLMM, Whirlpool, Meteora DLMM, Orca V2; each name is one Jupiter venue label, and the plain Orca, Meteora, Lifinity and Phoenix labels answered no route for these pairs on 2026-12-13) | tested (live where the service allows) |
| `DATA_GOV_API_KEY` | Data services | api.data.gov key (GovInfo, federal data) | tested (live where the service allows) |
| `RAPIDAPI_KEY` | Data services | RapidAPI key | tested (live where the service allows) |
| `FIRECRAWL_API_KEY` | Data services | Firecrawl key (fc-…): vendor-docs research and pool/venue verification scrapes (paced 1/s, robots.txt honored, cached; see tooling/lib/firecrawl.mjs) | tested (live where the service allows) |
| `CARSXE_API_KEY` | Data services | CarsXE vehicle data key | tested (live where the service allows) |
| `VERYFI_CLIENT_ID` | Data services | Veryfi client id | tested (live where the service allows) |
| `VERYFI_USERNAME` | Data services | Veryfi username | tested (live where the service allows) |
| `VERYFI_API_KEY` | Data services | Veryfi API key | tested (live where the service allows) |
| `IDSCAN_API_KEY` | Data services | IDScan key | tested (live where the service allows) |
| `IDSCAN_BEARER_TOKEN` | Data services | IDScan bearer token | tested (live where the service allows) |
| `HERITAGEDEED_API_KEY` | Data services | HeritageDeed key | tested (live where the service allows) |
| `GOOGLE_DRIVE_FOLDER_ID` | Google | Drive folder id used by sync scripts | tested (live where the service allows) |
| `GOOGLE_APPLICATION_CREDENTIALS` | Google | path to your service-account JSON file (the path, not the contents) | tested (live where the service allows) |
| `CHRONOS_RELEASE_BASE` | Cloud | where releases come from (default: the built-in project) | tested (live where the service allows) |
| `CHRONOS_SYNC_URL` | Cloud | Supabase ingest URL (portal data) | tested (live where the service allows) |
| `CHRONOS_WEBHOOK_URL` | Alerts | where phone-style alerts also go. Empty: your portal (money made or lost, errors). Your own https url (Discord/Slack style), or off | tested (live where the service allows) |
| `ARB_WEBHOOK_URL` | Alerts | webhook for Arbitrum events | tested (live where the service allows) |
| `ARB_RPC_URL_2` | Connection | a second Arbitrum node from ANOTHER provider: verifies balances at the same block and broadcasts your trades twice | tested (live where the service allows) |
| `ARB_RPC_URL_4` | Connection | another Arbitrum node (any provider): scans in turn with the others, inside its plan | tested (live where the service allows) |
| `ARB_RPC_URL_5` | Connection | another Arbitrum node (any provider): scans in turn with the others, inside its plan | tested (live where the service allows) |
| `INFURA_API_KEY` | Connection | Infura API key alone (its Arbitrum url and websocket are built from it) | tested (live where the service allows) |
| `SWIFTNODES_API_KEY` | Connection | SwiftNodes API key alone (its Arbitrum url and websocket are built from it) | tested (live where the service allows) |
| `INFURA_PLAN` | Connection | your Infura plan: free, developer, team or custom (Chronos keeps inside its credits) | tested (live where the service allows) |
| `SWIFTNODES_PLAN` | Connection | your SwiftNodes plan: free, starter, growth, scale, pro or custom | tested (live where the service allows) |
| `DRPC_ARB_URL` | Connection | your dRPC Arbitrum endpoint, copied from your dRPC dashboard (paced inside DRPC_PLAN) | tested (live where the service allows) |
| `DRPC_PLAN` | Connection | your dRPC plan: free (25 req/s, batches of 3), payg (100), pro (300) or scale (600) | tested (live where the service allows) |
| `ANKR_ARB_URL` | Connection | your Ankr Arbitrum endpoint (https://rpc.ankr.com/arbitrum/… from your Ankr dashboard) | tested (live where the service allows) |
| `ANKR_PLAN` | Connection | your Ankr plan: public, freemium (1M calls a month) or premium (websocket, 1.5k req/s) | tested (live where the service allows) |
| `CHAINSTACK_ARB_URL` | Connection | your Chainstack Arbitrum node url (https://….core.chainstack.com/…) | tested (live where the service allows) |
| `ONEINCH_API_KEY` | Data services | your 1inch Business API key (business.1inch.com/portal; one key covers every 1inch API): routing, prices and liquidity sources on Arbitrum. Tested with a read-only call on Arbitrum One | tested (live where the service allows) |
| `ETHERSCAN_API_KEY` | Data services | your Etherscan API key (etherscan.io/myapikey; API V2 covers Arbitrum One with chainid=42161): competitor trades, contract and pool lookups, receipts. Tested with a read-only call on Arbitrum One | tested (live where the service allows) |
| `UNISWAP_API_KEY` | Data services | your Uniswap Trading API key (developers.uniswap.org/dashboard): chronos uniswapx reads open UniswapX orders with it, in the x-api-key header only. Tested with one read-only GET of open orders | tested (live where the service allows) |
| `BLOCKSCOUT_API_KEY` | Data services | your Blockscout API key (starts proapi_, from dev.blockscout.com; free: 5 req/s, 100k credits a day, every chain but Base): the first explorer lib/explorers.cjs asks on Arbitrum One, Ethereum and OP. Tested with a read-only call on Arbitrum One | tested (live where the service allows) |
| `OKLINK_API_KEY` | Data services | your OKLink Explorer API key (oklink.com, free: 1,000,000 calls at 3 calls/s): a third explorer on Ethereum, Arbitrum One and Base, and the only free keyed reader on Base. Sent in the Ok-Access-Key header only. Unset: OKLink is off and chronos endpoints says so. Tested with a read-only call (Arbitrum One chain info) | tested (live where the service allows) |
| `HELIUS_API_KEY` | Data services | your Helius API key (helius.dev, free: 1M credits a month, 10 req/s): Solana reads and address history (getSignaturesForAddress) before the public node. Sent as api-key in the request only. Unset: Helius is off and Solana falls back to SOL_RPC_URL and the public node. Tested with a read-only getSlot | tested (live where the service allows) |
| `ROUTESCAN_API_KEY` | Data services | optional Routescan API key (routescan.io; free): raises Routescan from the keyless 2 req/s and 10,000 calls a day to 5 req/s and 100k. Sent in the apikey header. Tested with a read-only call on Ethereum | tested (live where the service allows) |
| `ETH_RPC_URL` | Data services | an Ethereum mainnet node (https://…, any provider) for chronos balances. Unset: the public https://ethereum-rpc.publicnode.com (rate limited, best effort). Tested: it must answer as Ethereum (1) | tested (live where the service allows) |
| `GETBLOCK_API_KEY` | Connection | your GetBlock API key: the access token of an Arbitrum One endpoint in your GetBlock dashboard (create the endpoint for Arbitrum mainnet; the key is the long string after the host). Tested against Arbitrum One at GETBLOCK_REGION | tested (live where the service allows) |
| `GETBLOCK_REGION` | Connection | where your GetBlock endpoint was created: us-east-1 (New York, default), eu-central-1 (Frankfurt) or ap-southeast-1 (Singapore) | tested (live where the service allows) |
| `GETBLOCK_ARB_URL` | Connection | your GetBlock Arbitrum One endpoint (https://shared.<region>.getblock.io/<access token>/, from your GetBlock dashboard; paced inside GETBLOCK_PLAN) | tested (live where the service allows) |
| `GETBLOCK_PLAN` | Connection | your GetBlock plan: free (50,000 CU a day, 20 req/s: about 2,500 Arbitrum calls a day), starter (90M CU a month, 250 req/s), growth, advanced, scale, pro, premium or dedicated | tested (live where the service allows) |
| `CHAINSTACK_PLAN` | Connection | your Chainstack plan: developer (25 req/s, logs 100 blocks), growth (250) or business (600) | tested (live where the service allows) |
| `CHRONOS_PUBLIC_NODES` | Connection | on: also use the keyless public endpoints measured on 2026-12-05 (arb1.arbitrum.io, Arbitrum PublicNode, Arbitrum dRPC, Arbitrum LlamaRPC) as paced failover; Ankr needs a key, so it is used only when ANKR_ARB_URL is set | tested (live where the service allows) |
| `CHRONOS_PRIMARY_NODE` | Connection | node key that scans (unset: chosen by plan) | tested (live where the service allows) |
| `ARB_RPC_URL_3` | Connection | a third Arbitrum node from yet another provider (e.g. SwiftNodes): another failover and balance check | tested (live where the service allows) |
| `CHRONOS_FLASH_ARB_ADDRESS` | Execution | your deployed ChronosFlashArb contract | tested (live where the service allows) |
| `CONTRACT_ADDRESS` | Execution | an older contract name other tools also use: Chronos uses it only after checking on-chain that it is a Chronos contract, then saves it as CHRONOS_FLASH_ARB_ADDRESS | tested (live where the service allows) |
| `CHRONOS_EXECUTOR_KMS_KEY` | Execution | Cloud KMS HSM key version that signs trades (printed by cloud/gcp-setup.sh); the key itself never leaves Google | tested (live where the service allows) |
| `CHRONOS_EXECUTOR_ADDRESS` | Execution | your executor (an operator on your contract): signs trades through the Cloud KMS key, or on this phone through the key agent (chronos executor import); without either, the shadow test runs from it | tested (live where the service allows) |
| `CHRONOS_DRIVE_ENV_FOLDER` | Cloud | the Google Drive folder that holds your env files: the key pull on update reads only that folder (fast) instead of listing your whole Drive | tested (live where the service allows) |
| `CHRONOS_VOICE_ENGINE` | Voice | the Android voice engine chronos narrate speaks with (chronos narrate --voices lists them; empty = your phone default) | tested (live where the service allows) |
| `CHRONOS_VOICE_LANG` | Voice | voice language for chronos narrate, e.g. en | tested (live where the service allows) |
| `CHRONOS_VOICE_REGION` | Voice | voice region for chronos narrate, e.g. US or GB | tested (live where the service allows) |
| `CHRONOS_VOICE_VARIANT` | Voice | a specific voice of your Android engine (the variant name your engine lists) | tested (live where the service allows) |
| `CHRONOS_VOICE` | Voice | Mac only: the voice name for chronos narrate (say -v ? lists them) | tested (live where the service allows) |
| `CHRONOS_VOICE_RATE` | Voice | speaking speed for chronos narrate (1.0 normal, 1.2 a bit faster) | tested (live where the service allows) |
| `CHRONOS_VOICE_PITCH` | Voice | voice pitch for chronos narrate (1.0 normal) | tested (live where the service allows) |
| `CHRONOS_NARRATE_SCAN_SEC` | Voice | seconds between routine scan reports in the commentary (anything notable is said at once) | tested (live where the service allows) |
| `CHRONOS_PORTAL_URL` | Alerts | your portal page (https://…): the buttons in the daily report email open it | tested (live where the service allows) |
| `CHRONOS_PORTAL_PUBLISHABLE_KEY` | Alerts | your portal project's publishable key: the real checks (portal-backend, relay-realtime) ask the portal with it; unset, the key built into the console is used | tested (live where the service allows) |
| `CHRONOS_SCAN_MODE` | Connection | burst (default): every scan read spread over all your nodes at once, a rate limit fails over at once; fallback: your order, one node at a time — the next is used only when the one before it fails; paced: one node per scan inside each plan's pace | tested (live where the service allows) |
| `CHRONOS_BURST_NODES` | Connection | free (default): burst only nodes whose plan refuses past its limit (no bill); all: every node, even ones that may bill per request | tested (live where the service allows) |
| `CHRONOS_RPC_TIMEOUT_MS` | Connection | burst mode: a node slower than this (ms) is skipped for the request and cools down (default 2500) | tested (live where the service allows) |
| `CHRONOS_BURST_GAP_MS` | Connection | burst mode: pause between scans in ms (default 0: the next scan starts when one ends) | tested (live where the service allows) |
| `CHRONOS_SEQUENCER_BROADCAST` | Connection | on (default): trades are also sent through Arbitrum's public endpoint, so they get out when your nodes are rate-limited; off to stop | tested (live where the service allows) |
| `CHRONOS_SCAN_TRIGGER` | Connection | feed (default): Arbitrum's sequencer feed starts a full scan the moment a swap hits one of your pools; poll: the timer decides and the feed only drives the fast lane | tested (live where the service allows) |
| `CHRONOS_SEQUENCER_FEED` | Connection | on (default): Arbitrum's free sequencer feed is the scan trigger and a block source (no key, no quota); off to stop using it | tested (live where the service allows) |
| `CHRONOS_FEED_URL` | Connection | the sequencer feed url (default: Arbitrum One's official feed) | tested (live where the service allows) |
| `CHRONOS_FEED_MIN_GAP_MS` | Connection | feed trigger: the shortest gap between two feed-started scans in ms (default 2000; 6000000 = 100 min is a free-tier month) | tested (live where the service allows) |
| `CHRONOS_FEED_WATCHDOG_SEC` | Connection | feed trigger: a full scan runs anyway after this many quiet seconds (default 180; 6000 with the 100-minute gap fits 30M CU a month) | tested (live where the service allows) |
| `CHRONOS_FEED_SILENT_SEC` | Connection | feed trigger: after this many silent seconds the log says the RPC poll has taken over (default 30) | tested (live where the service allows) |
| `CHRONOS_FAST_BUDGET_PCT` | Connection | the share of the month's CU the fast lane may spend (default 30): the watchdog interval is stretched so full scans fit the rest, so pacing and the lane always add up to the same month | tested (live where the service allows) |
| `CHRONOS_CU_BUDGET_MONTH` | Connection | the month's provider capacity in CU (default 30000000 = Alchemy free tier); full scans and fast re-checks stop when it is spent, and the log shows the spend | tested (live where the service allows) |
| `CHRONOS_AGENT_MAX_TX_ETH` | Execution | the most worst-case gas (gas limit × max fee) the phone key agent signs for one trade (default 0.05 ETH; read at chronos executor unlock) | tested (live where the service allows) |
| `EXEC_SEQUENCER_SUBMIT` | Execution | off (default); on: every trade is also sent straight to Arbitrum One's sequencer endpoint (arb1-sequencer.arbitrum.io, from docs.arbitrum.io), beside your nodes and the public RPC. It forwards only the bytes the executor recorded after every check, once; it never signs (lib/seqsubmit.cjs) | tested (live where the service allows) |
| `EXEC_PGA_BID` | Execution | off (default); on: the priority-fee bid rises toward what rivals paid in the last 8 blocks (one eth_feeHistory per send), never above the fresh surplus over your floor. Arbitrum One orders each 125 ms round by priority fee (PGA). A fee history that cannot be read refuses the send (lib/pgabid.cjs) | tested (live where the service allows) |
| `EXEC_PGA_PERCENTILE` | Execution | with EXEC_PGA_BID=on: which percentile of each block's priority fees counts as the rivals' rate (default 90; 50 to 99) | tested (live where the service allows) |
| `PAYOUT_WALLET_ADDRESS` | Wallet addresses (public) | where profit is paid | tested (live where the service allows) |
| `TAX_RESERVE_VAULT` | Wallet addresses (public) | Policy T1 tax reserve address | tested (live where the service allows) |
| `GAS_WALLET_ADDRESS` | Wallet addresses (public) | wallet that pays gas | tested (live where the service allows) |
| `OPERATING_TREASURY` | Wallet addresses (public) | operating treasury address | tested (live where the service allows) |
<!-- /GENERATED:secrets -->

## Advanced and platform variables

Everything else the code reads from the environment. Your settings are above; these are tuning knobs, locations,
values Termux or the system set, and hooks the tests use. `test/envkeys.test.cjs` fails if the code reads a variable
that is not documented on this page. The example `.env` (`.env.scanner.example`) lists every setting you can set and is
generated from the same lists.

<!-- GENERATED:envkeys -->
### Advanced tuning (leave unset unless you have a reason)

| Variable | Default | What it does |
| --- | --- | --- |
| `CHRONOS_API_JITTER_MS` | 75 | deterministic jitter added to every pacer gap (ms, 0-2000) |
| `CHRONOS_ETHERSCAN_DAY_CAP` | 80000 | calls a UTC day to api.etherscan.io before every further call is refused until 00:00 UTC (80% of the free tier's 100,000; 0 refuses every call) |
| `CHRONOS_BLOCKSCOUT_DAY_CAP` | 80000 | calls a UTC day to api.blockscout.com before every further call is refused until 00:00 UTC (80% of 100,000 credits, one credit a call assumed) |
| `CHRONOS_OKLINK_DAY_CAP` | 25806 | calls a UTC day to www.oklink.com before every further call is refused until 00:00 UTC (80% of the free 1,000,000 calls spread over 31 days) |
| `CHRONOS_HELIUS_DAY_CAP` | 25806 | calls a UTC day to mainnet.helius-rpc.com before every further call is refused until 00:00 UTC (80% of the free 1M credits a month spread over 31 days, 1 credit a call) |
| `CHRONOS_1RPC_DAY_CAP` | 160 | calls a UTC day to 1rpc.io (Ethereum, keyless) before every further call is refused until 00:00 UTC (80% of its public 200 a day) |
| `CHRONOS_ROUTESCAN_DAY_CAP` | 8000 | calls a UTC day to api.routescan.io before every further call is refused until 00:00 UTC (80% of the keyless 10,000 a day per IP) |
| `CHRONOS_BLOCKSCOUT_INSTANCE_DAY_CAP` | 10000 | calls a UTC day to each Blockscout instance host (arbitrum., base., optimism.blockscout.com); no daily figure is published, so the default is a conservative choice |
| `CHRONOS_API_GAP_MULT` | 1 | multiplier on every pacer gap (1-5; raise it when a provider throttles you) |
| `SCAN_CONCURRENCY` | 6 | parallel chain reads during market discovery |
| `SCAN_PARALLEL` | 64 | parallel quote calls during a scan (the resolver halves it under load) |
| `GITHUB_TOKEN` | unset | fine-grained token with contents:write on this repository, read only by chronos autoseal to push after a green commit; never printed and never written into .env by the console |
| `CHRONOS_AUTOSEAL_IDLE_SEC` | 60 | seconds the newest tracked change must sit untouched before chronos autoseal seals it (0 = do not wait) |
| `CHRONOS_AUTOPUSH` | off | on: chronos autoseal pushes after a green commit (still needs GITHUB_TOKEN; off by default) |
| `CHRONOS_GATE_CACHE` | on | on: a gate step whose inputs are byte-identical to its last passing run reuses that verdict (shown as cached); off or --fresh: every step runs |
| `CHRONOS_TEST_CONCURRENCY` | the machine's cores (2-4) | test files node runs at once; the suite is isolated per file, so higher is faster (2 cores: ~134 s instead of ~253 s) |
| `INCAP_SEARCH_TOP` | 3 | refused routes per scan (by net after gas, 0-5) that the in-cap measure searches for the largest size inside the price impact cap; 0 turns it off. A measure only: nothing is approved or sent from it |
| `INCAP_SEARCH_ROUNDS` | 6 | bisection rounds of the in-cap measure (0-6); each round quotes the route once more |
| `QUOTE_BATCH` | 100 | calls per Multicall3 batch to start with (it grows per node while the node accepts full batches) |
| `SCAN_MAX_POOL_DEVIATION_BPS` | 2000 | a pool priced more than this far from the Aave oracle (or its pair's other pools) is broken (drained or abandoned) and left out of routing |
| `QUOTE_BATCH_MAX` | 500 | most quote calls packed into one Multicall3 eth_call (fewer billed calls; a node that refuses gets smaller batches) |
| `MARKET_CACHE_MIN` | 360 | minutes a discovered market list is reused before rediscovery |
| `SCAN_EXTRA_TOKENS` | — | extra token addresses to scan (comma separated), beyond Aave reserves and discovered tokens |
| `CHRONOS_BALANCER_VAULT` | the Balancer V2 vault | "off" ignores Balancer flash loans; an address overrides the vault |
| `CHRONOS_PROBE_DUMP_WETH` | 300 | WETH the contract v2 probe sells inside its eth_call to make its own price gap |
| `CHRONOS_PROBE_GAS` | 300000000 | gas limit of the contract v2 probe eth_call (lower it if your RPC caps eth_call gas) |
| `CHRONOS_PORTAL_SUPABASE_URL` | your Supabase project | portal database the portal-backend real check asks |
| `CHRONOS_BLOCKSCOUT_URL` | https://arbitrum.blockscout.com | second, independent source that confirms wallet balances before they are shown ("off": only a second RPC confirms) |
| `CHRONOS_SET_LABEL` | — | internal: the prompt chronos keys shows for chronos set |
| `CHRONOS_NO_RESTART` | — | any value: chronos set saves without restarting the engine (chronos keys sets it, then restarts once) |
| `CHRONOS_IMPORT_FROM` | — | extra folders or files (comma-separated) chronos keys and chronos setup search for your keys, e.g. a workspace you copied from another machine |
| `CHRONOS_NO_AUTO_IMPORT` | — | any value: chronos setup does not look for keys in other files |
| `CHRONOS_INIT_BACKOFF_SEC` | 15 | start-up: seconds before the first retry on your next node when the engine cannot connect; each failed try doubles it (with 20% jitter) up to CHRONOS_INIT_BACKOFF_MAX_SEC, and a success resets it (a judgment value) |
| `CHRONOS_INIT_BACKOFF_MAX_SEC` | 900 | start-up: the longest wait between two connection tries (15 min; a judgment value) |
| `CHRONOS_BEAT_BACKOFF_SEC` | 5 | heartbeat: seconds before the next write after a failed one; doubles per failure up to CHRONOS_BEAT_BACKOFF_MAX_SEC, the passes in between report the failure without calling |
| `CHRONOS_BEAT_BACKOFF_MAX_SEC` | 120 | heartbeat: the longest wait between two failed writes (2 min, inside the 3 min a standby waits and the 5 min stale limit) |
| `CHRONOS_SYNC_BATCH_SEC` | 10 | portal sync: rows wait this many seconds and leave as one signed request with every table in it (was one request per table every pass); 0 sends every pass, one request per table, as before (a judgment value; 300 at the most) |
| `CHRONOS_SYNC_BACKOFF_SEC` | 5 | portal sync: seconds before the next try after a failed request; the batch is kept and sent again unchanged, the wait doubles per failure (with 20% jitter) up to CHRONOS_SYNC_BACKOFF_MAX_SEC |
| `CHRONOS_SYNC_BACKOFF_MAX_SEC` | 300 | portal sync: the longest wait between two failed requests (5 min; a judgment value) |
| `CHRONOS_BEAT_MIN_SEC` | 60 | heartbeat: an unchanged engine writes its row at most once per this many seconds (1-120); a change of mode, status, version, paused flag or block bucket writes at once |
| `CHRONOS_BEAT_BLOCK_BUCKET` | 1200 | heartbeat: blocks per bucket; a new bucket counts as a change (1200 blocks are about 5 minutes on Arbitrum One) |
| `CHRONOS_REINIT_MAX_EVERY` | 48 | failed scans in a row re-initialise the chain connection at 3, 6, 12, 24 …: the gap doubles up to this many failed scans (a judgment value) |
| `CHRONOS_BATCH_SPLIT_MAX` | 32 | extra requests one refused Multicall3 batch may spend on its halves and single calls; calls left after that are failed (never a number) and the next batch is smaller |
| `CHRONOS_POOLSTATE` | on | on: the fast lane re-reads only the pools whose Swap/Sync logs (or sequencer-feed and relay hints) moved and keeps the last-read state of the rest, while the websocket log stream is up and speaking; off: every tick reads every pool |
| `CHRONOS_POOLSTATE_FULL_BLOCKS` | 120 | pool states: every pool is read again at least once per this many blocks (120 blocks are about 30 s on Arbitrum One; a judgment value) |
| `CHRONOS_POOLSTATE_FULL_SEC` | 30 | pool states: every pool is read again at least once per this many seconds, whatever the block count (a judgment value) |
| `CHRONOS_POOLSTATE_SILENT_SEC` | 20 | pool states: with no Swap/Sync log for this many seconds the log stream counts as silent and every tick reads every pool until it speaks again (a judgment value) |
| `CHRONOS_DECISIONS_POLL_SEC` | 300 | your decisions reach the engine by a push on Supabase Realtime (topic chronos-decisions) that makes it read them at once; while a proposal waits, it also reads them on its own every this many seconds, for a missed push or a socket that is down (a judgment value; 30 at the least) |
| `SCREEN_SIZES_USD` | smallest rung, a middle rung, SCREEN_SIZE_USD | the sizes every route is screened at (lib/screen.cjs): each route is quoted at each one, ranked by its best netExpected, and dead only when dead at every one. At most 4 (each costs a quote per leg for every route that is not shortlisted), each inside SIZE_LADDER_USD; a bad value stops the engine with the fix |

### Where things are

| Variable | Default | What it does |
| --- | --- | --- |
| `ENV_FILE` | found automatically | path of your .env (the service sets it for the engine) |
| `CHRONOS_WORKSPACE` | the folder holding your .env | workspace folder |
| `CHRONOS_DATA_DIR` | <console>/data | runtime data folder (history, state, logs) |
| `CHRONOS_VENUES_FILE` | <console>/venues.json | venue list file |
| `CHRONOS_DEVICE_KEY` | ~/.chronos/device.key | this device's Ed25519 key file |
| `CHRONOS_WS` | ~/workspaces/chronos-master-workspace | workspace folder the installer (go.sh) installs into |
| `CHRONOS_DEVICE_NAME` | the phone's host name | name this device enrolls under (installer) |
| `CHRONOS_TGZ` | newest ~/chronos-console*.tgz | archive the cloud setup installs (Cloud Shell) |
| `CHRONOS_SETTINGS` | ~/chronos-settings.env | settings pack the cloud setup reads (Cloud Shell) |

### Set by Termux, the system or Chronos

| Variable | Default | What it does |
| --- | --- | --- |
| `CHRONOS_FROM_VERSION` | unset | the version installed before this one; go.sh passes it to install.sh so chronos upgrade-notes can tell a setting made under an older meaning |
| `TERMUX_VERSION` | set by Termux | marks a phone (automatic updates, phone checks) |
| `PREFIX` | set by Termux | Termux install prefix (where the chronos command goes) |
| `HOME` | set by the system | home folder |
| `PATH` | set by the system | command search path |
| `TMPDIR` | set by the system | temporary folder (installer) |
| `LD_LIBRARY_PATH` | set by the system | system library search path; CHRONOS_PLAYWRIGHT_LIBS is prepended to it for the browser process only |

### Test hooks (never set on a real device)

| Variable | Default | What it does |
| --- | --- | --- |
| `CHRONOS_AAVE_POOL` | Aave V3 Pool on Arbitrum One | Aave pool address override (local test chain) |
| `CHRONOS_AAVE_PROVIDER` | Aave V3 PoolAddressesProvider on Arbitrum One | Aave provider override: the Pool is resolved via getPool() unless CHRONOS_AAVE_POOL pins one (local test chain) |
| `CHRONOS_ROLE_FILE` | ~/.chronos/role | where this device keeps its role (primary / standby); tests point it at a temporary file |
| `CHRONOS_WETH` | WETH on Arbitrum One | WETH address override (local test chain) |
| `CHRONOS_MULTICALL` | Multicall3 | Multicall3 address override (local test chain) |
| `CHRONOS_PLAYWRIGHT_LIBS` | unset (system libraries are used) | folder holding the Playwright browser shared libraries, for a machine with no root to install them (the browser tests in test/browser.cjs) |
| `CHRONOS_KMS_ENDPOINT` | Cloud KMS | KMS API address override (KMS stand-in) |
| `CHRONOS_METADATA_TOKEN_URL` | the VM metadata server | token address override (KMS stand-in) |
<!-- /GENERATED:envkeys -->

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · **Configuration** · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
