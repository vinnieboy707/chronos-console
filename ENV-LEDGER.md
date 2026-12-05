# ENV ledger — every environment name, accounted for

Snapshot 2026-12-03, computed from the code's own registries (not from the docs) against
`ingest/chronos-console/.env` and this shell's environment. Names only: **no value is reproduced here**, and nothing
below was read out of a value.

Reproduce it:

```sh
# the registry union
node -e "const R='./lib/';const C=require(R+'catalog.cjs'),E=require(R+'envkeys.cjs'),X=require(R+'execpolicy.cjs'),D=require(R+'deploy.cjs'),K=require(R+'config.cjs'),P=require(R+'providers.cjs');const s=new Set();for(const x of (C.SECRETS||[]))s.add(x.key);for(const x of (C.SIGNING_KEYS||[]))s.add(x.key);for(const x of (C.SETTINGS||[]))s.add(x.key);for(const x of X.POLICY)s.add(x.key);for(const x of D.DEPLOY_POLICY)s.add(x.key);for(const x of E.ENV_KEYS)s.add(x.key);for(const k of K.RPC_KEYS)s.add(k);for(const k of Object.keys(K.REQUIRED_NUMBERS))s.add(k);for(const k of Object.keys(K.REQUIRED_LISTS))s.add(k);for(const k of Object.keys(P.KEY_URLS||{}))s.add(k);console.log(s.size)"
# what is actually set (names only)
cut -d= -f1 ingest/chronos-console/.env | grep -v '^#' | grep -v '^$'
chronos session        # the console's own env-name hygiene check
chronos connections    # live probe of every integration, values never printed
```

## Totals

| Measure | Value |
|---|---|
| Names the code reads (registry union) | **212** |
| Set in `.env` or this shell | **29** |
| Not set | **183** |
| Set in `.env` but in no registry (drift) | **0** |
| Required scanner numbers missing | **0** — `doctor` reports `G1 ENFORCED · all required settings present` |
| Secret-shaped names exported by this shell | **3** — the exit-78 blocker, see Gap 1 |

The 212 break down as: 124 secrets/integration keys (three added 2026-12-05: `BASE_RPC_URL`, `OP_RPC_URL`,
`OPTIMISM_RPC_URL`, which the chain registry read but `chronos set` could not accept), 29 settings, 11 execution-policy
values, 2 deploy-policy values, and 46 advanced/location/platform/test knobs. 183 unset is not 183 problems: most are optional provider routes and
product keys. The gap register below is what actually matters.

## Set (29)

| Name | Class | Note |
|---|---|---|
| `ARB_RPC_URL`, `ARBITRUM_RPC_URL` | RPC | both answer as chain 42161 (`doctor`, 62 ms / 50 ms) |
| `ALCHEMY_API_KEY`, `ETHERSCAN_API_KEY` | provider key | both verified live (`connections`, `verify-real`) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | service | project answers, reports table present |
| `CHRONOS_PORTAL_PUBLISHABLE_KEY` | service | browser-side portal key |
| `GITHUB_TOKEN` | tooling | shell only; used by `chronos autoseal` to push after a green commit |
| `GAS_WALLET_ADDRESS`, `PAYOUT_WALLET_ADDRESS`, `TAX_RESERVE_VAULT` | public address | none of the three is the contract owner |
| `CHRONOS_FLASH_ARB_ADDRESS` | public address | resolves to live bytecode — see `MAINNET-STATE.md` |
| `MIN_NET_PROFIT_USD` 0.05 | setting | below the 0.75 suggestion; 2× gas floor still applies |
| `MAX_SLIPPAGE_BPS` 35 | setting | at suggestion |
| `GAS_CEILING_GWEI` 0.05 | setting | at suggestion |
| `GAS_UNITS_ASSUMED` 900000 | setting | **not calibrated** — see Gap 8 |
| `SCREEN_SIZE_USD` 1000 | setting | at suggestion |
| `SCAN_TOPK` 12 | setting | at suggestion |
| `OPT_REFINE_ITERS` 16 | setting | at suggestion |
| `MIN_PROFIT_CAPTURE_BPS` 5000 | setting | at suggestion |
| `SLIPPAGE_PROBE_USD` 10 | setting | at suggestion |
| `DEADLINE_SECONDS` 120 | setting | at suggestion |
| `SIZE_LADDER_USD` 200…25000 | setting | largest size $25,000 drives the loan caps |
| `CHRONOS_DISCOVER_TOKENS` 40 | setting | at suggestion |
| `CHRONOS_SCAN_MODE` | advanced | engine scan mode |
| `CHRONOS_FEED_MIN_GAP_MS`, `CHRONOS_FEED_WATCHDOG_SEC` | advanced | feed pacing |
| `HOME`, `PATH` | platform | set by the system |

## Required and missing: none

All twelve required values (`REQUIRED_NUMBERS` ×11, `REQUIRED_LISTS` ×1) are present and numeric, and there is at least
one RPC. `loadConfig()` would otherwise push them into `problems` and the scanner would fail closed. It does not.

## Gap register — unset, material, and who closes it

| # | Name(s) | Why it matters | Resolution | Owner |
|---|---|---|---|---|
| 1 | `GAS_WALLET_PRIVATE_KEY`, `PAYOUT_WALLET_PRIVATE_KEY`, `TAX_RESERVE_WALLET_PRIVATE_KEY` (**set in shell, not in `.env`**) | `deploy`, `payout`, `executor`, `owner` refuse with **exit 78**. Proven: `chronos deploy --v2 --plan` → exit 78. The console will not sign while raw keys exist in the environment, by design. | Delete all three from Settings → Project settings → Secrets. Keep the three *addresses* only. | owner |
| 2 | `CHRONOS_EXECUTOR_ADDRESS`, `CHRONOS_EXECUTOR_KMS_KEY` | An operator **is** on chain (`0xf98C…6362`, `operators()=true`, 0.005 ETH), but neither name is registered and there is no keystore, so the engine has no key that can sign as it ⇒ it cannot trade yet. Both values are public. | P3: `cloud/gcp-setup.sh` creates the HSM key and prints both, then `chronos set` registers them. | owner + agent |
| 3 | `ONEINCH_API_KEY` | **Resolved 2026-12-05.** The project secret was named `ONE_INCH_KEY`, which the code never reads (`lib/capabilities.cjs`, `lib/realcheck.cjs`, `lib/foresight.cjs`), so the key was held and unused. `chronos keys inject` tested it live and saved it under the name the code reads, into the `.env` (0600). | Nothing left to set. The old `ONE_INCH_KEY` secret may be deleted from project settings; nothing reads it. | owner (delete the old name) |
| 4 | `BYKARANTELI_API_KEY` | `connections` reports **refused**: the service needs a paid/own account key. | Leave unset, or add the account's key. Optional data source. | owner |
| 5 | `POLICY_T1_TAX_BPS`, `MAX_DAILY_DRAWDOWN_USD` | Unset ⇒ defaults 3000 bps and $25 silently apply. `doctor` shows `T1 MISSING`, `DD MISSING`. A money policy on a default nobody chose is the kind of thing that is only noticed after a payout. | Decide both explicitly before the first live send. | owner |
| 6 | `CHRONOS_DAILY_SPEND_CAP_USD` | Unset ⇒ default $5/day. P9 requires a deliberate first-week number cross-checked against the capital ceiling. | Set it with the P0 ceiling. | owner |
| 7 | `ARBITRUM_WSS_URL` (also `ARB_WSS_URL`, `ALCHEMY_WSS_URL`, `ARBITRUM_WSS_URL_2`) | No websocket ⇒ scans are triggered by the free sequencer feed instead. `verify-real` shows that feed decoding 3 frames / 13 transactions, so this is an upgrade, not a blocker. | Add a WSS url when a provider tier includes one. | owner |
| 8 | `GAS_UNITS_ASSUMED` (**set**, 900000) | The value is a guess, not a measurement; every gas-based floor and cap is derived from it. | `chronos gas 0xTX…` on the first real transaction, then reconcile. | agent, after first send |
| 9 | `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY` | VP narration and `genie ask` only. `verify-real` skips the OpenRouter line as "not run". | Optional. Leave unset and narration stays off. | owner |
| 10 | `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_DRIVE_FOLDER_ID`, `CHRONOS_DRIVE_ENV_FOLDER` | Drive backup/`archive` only. `verify-real` records "Drive not linked". | Optional. | owner |
| 11 | `CHRONOS_PORTAL_URL`, `CHRONOS_PORTAL_SUPABASE_URL` | The publishable key is set but no portal URL is, so anything that links to the portal has no target. | Set the portal URL if the portal is in use. | owner |
| 12 | `CHRONOS_ALERT_WEBHOOK_URL`, `CHRONOS_WEBHOOK_URL`, `CHRONOS_ALERT_WEBHOOK_SECRET` | **Not** a gap: `verify-real` shows both webhooks accepting a signed event (HTTP 200), so they arrive from the shell rather than `.env`. | Keep them in project secrets; do not duplicate into `.env`. | — |

## Everything else that is unset

Grouped by area, so the count is accounted for rather than waved at. None of these blocks a launch; each is either a
default the code supplies, a platform value, a test hook, or an optional integration.

**Scanner tuning with a code default (16).**
`FLOOR_GAS_MULT`, `SCAN_MAX_LEGS`, `SCAN_QUOTE_CYCLES`, `HOT_SCAN_MS`, `DEPTH_MIN_FILL`, `DEPTH_MIN_USD`,
`DEAD_LOSS_PCT`, `DEPTH_BENCH_HOURS`, `RESEARCH_EVERY_MIN`, `RESEARCH_SWAP_BLOCKS`, `MEASURE_MINUTES`,
`MEASURE_INTERVAL_SEC`, `GO_MIN_EPISODES`, `GO_MIN_DISTINCT_BLOCKS`, `GO_MIN_USD_PER_DAY`.

**Execution policy on defaults (11).**
`CHRONOS_MODE` (auto), `EXEC_TIP_SHARE_BPS` (5000), `EXEC_MAX_GAS_UNITS` (1500000), `MAX_DAILY_GAS_USD` (5),
`MAX_CONSECUTIVE_REVERTS` (3), `EXEC_MIN_GAS_ETH` (0.002), `EXEC_ROUTE_COOLDOWN_SEC` (30), `PROMOTE_MIN_WINS` (5),
`PROMOTE_MIN_WIN_RATE_BPS` (6000), `GUARD_MIN_SENDS` (5), `EXEC_SHADOW_TOPK` (3).
`CHRONOS_MODE=auto` means "switch by the rules", not "send now" — promotion still needs 5 wins at 60%.

**Deploy policy on defaults (2).** `MAX_LOAN_HEADROOM_PCT` (20), `EXEC_GAS_TOPUP_ETH` (0.005).

**Additional RPC / provider routes (17).**
`ALCHEMY_RPC_URL`, `ALCHEMY_WSS_URL`, `ANKR_ARB_URL`, `ANKR_PLAN`, `ARB_PRIVATE_RPC`, `ARB_RPC_URL_2`…`_5`,
`ARB_WSS_URL`, `ARBITRUM_WSS_URL_2`, `CHAINSTACK_ARB_URL`, `CHAINSTACK_PLAN`, `DRPC_ARB_URL`, `DRPC_PLAN`,
`GETBLOCK_API_KEY`, `GETBLOCK_ARB_URL`, `GETBLOCK_PLAN`, `GETBLOCK_REGION`, `INFURA_API_KEY`, `INFURA_PLAN`,
`RPC_URL`, `SWIFTNODES_API_KEY`, `SWIFTNODES_PLAN`. Both configured nodes answer in under 70 ms; extra routes buy
rate-limit headroom, nothing else.

**Optional product integrations (14).**
`CARSXE_API_KEY`, `DATA_GOV_API_KEY`, `FIRECRAWL_API_KEY`, `GOOGLE_API_KEY`, `HERITAGEDEED_API_KEY`, `IDSCAN_API_KEY`,
`IDSCAN_BEARER_TOKEN`, `RAPIDAPI_KEY`, `VERYFI_API_KEY`, `VERYFI_CLIENT_ID`, `VERYFI_USERNAME`, `OPENROUTER_API_KEY_2`
…`_5`, `CONTRACT_ADDRESS`, `OPERATING_TREASURY`.

**Alert/relay/release plumbing (18).** `ARB_WEBHOOK_URL`, `CHRONOS_RELAY`, `CHRONOS_SYNC_URL`, `CHRONOS_RELEASE_BASE`,
`CHRONOS_PUBLIC_NODES`, `CHRONOS_BURST_NODES`, `CHRONOS_BURST_GAP_MS`, `CHRONOS_SEQUENCER_FEED`,
`CHRONOS_SEQUENCER_BROADCAST`, `CHRONOS_FEED_URL`, `CHRONOS_FEED_SILENT_SEC`, `CHRONOS_PRIMARY_NODE`,
`CHRONOS_RPC_TIMEOUT_MS`, `CHRONOS_WATCHDOG_STALL_SEC`, `CHRONOS_STOP_GRACE_MS`, `CHRONOS_CU_BUDGET_MONTH`,
`CHRONOS_FAST_BUDGET_PCT`, `CHRONOS_SCAN_TRIGGER`.

**Voice / narration / VP (17).** `CHRONOS_VOICE`, `CHRONOS_VOICE_ENGINE`, `CHRONOS_VOICE_LANG`, `CHRONOS_VOICE_PITCH`,
`CHRONOS_VOICE_RATE`, `CHRONOS_VOICE_REGION`, `CHRONOS_VOICE_VARIANT`, `CHRONOS_GENIE_VOICE_SEX`, `CHRONOS_GENIE_ACCENT`,
`CHRONOS_NARRATE_SCAN_SEC`, `CHRONOS_VP_QUIET`, `CHRONOS_VP_AI_MAX_PER_DAY`, `CHRONOS_VP_AI_MIN_GAP_MIN`,
`CHRONOS_VP_AUDIT_MIN`, `CHRONOS_VP_NUDGE_HOURS`, `CHRONOS_AI_CALL_USD`, `CHRONOS_AGENT_MODEL` (+
`CHRONOS_ANTHROPIC_MODEL`, `CHRONOS_OPENAI_MODEL`, `CHRONOS_GEMINI_MODEL`).

**Model/memory/tempo (6).** `CHRONOS_MIND_MAX_CELLS`, `CHRONOS_TEMPO_MAX`, `CHRONOS_INDICATOR_RETIRE_DAYS`,
`CHRONOS_ARCHIVE_FROM`, `CHRONOS_AGENT_MAX_TX_ETH`, `CHRONOS_OWNER_SIGNER`.

**Advanced engine knobs (12).** `CHRONOS_API_JITTER_MS`, `CHRONOS_API_GAP_MULT`, `SCAN_CONCURRENCY`, `SCAN_PARALLEL`,
`QUOTE_BATCH`, `QUOTE_BATCH_MAX`, `MARKET_CACHE_MIN`, `SCAN_EXTRA_TOKENS`, `SCAN_MAX_POOL_DEVIATION_BPS`,
`CHRONOS_BALANCER_VAULT`, `CHRONOS_PROBE_DUMP_WETH`, `CHRONOS_PROBE_GAS`.

**Address overrides, test hooks and platform values (18).** `CHRONOS_AAVE_POOL`, `CHRONOS_AAVE_PROVIDER`,
`CHRONOS_WETH`, `CHRONOS_MULTICALL`, `CHRONOS_MORPHO`, `CHRONOS_UNI_V4`, `CHRONOS_KMS_ENDPOINT`,
`CHRONOS_METADATA_TOKEN_URL`, `CHRONOS_PLAYWRIGHT_LIBS`, `CHRONOS_ROLE_FILE`, `CHRONOS_TEST_CONCURRENCY`,
`CHRONOS_GATE_CACHE`, `CHRONOS_AUTOSEAL_IDLE_SEC`, `CHRONOS_AUTOPUSH`, `CHRONOS_IMPORT_FROM`,
`CHRONOS_NO_AUTO_IMPORT`, `CHRONOS_NO_RESTART`, `CHRONOS_SET_LABEL`.

**Locations (9).** `ENV_FILE`, `CHRONOS_WORKSPACE`, `CHRONOS_DATA_DIR`, `CHRONOS_VENUES_FILE`, `CHRONOS_DEVICE_KEY`,
`CHRONOS_WS`, `CHRONOS_DEVICE_NAME`, `CHRONOS_TGZ`, `CHRONOS_SETTINGS`.
**Platform (4).** `TERMUX_VERSION`, `PREFIX`, `TMPDIR`, `LD_LIBRARY_PATH`.

## Integration probe (live, values never printed)

`chronos connections` on 2026-12-05: **4 ok · 4 no key · 1 unreachable · 1 refused · 2 not probeable**.

| Result | Services |
|---|---|
| ok, verified live | etherscan, supabase, github, oneinch |
| unreachable this run (the key is set; the probe timed out at 8007 ms and `verify-real` reported the node past its retry limit — the other nodes carry the scan) | alchemy |
| not probeable (OAuth only, never reaches the engine) | gmail, uniswap |
| no key | googledrive, anthropic, openrouter, gemini |
| refused | bykaranteli (needs its own account key) |

## The one thing this ledger cannot fix

Gap 1 is not a configuration preference: it is the console refusing to sign while key material sits in the environment.
The only correct resolution is the owner deleting those three names from project secrets. An agent that worked around
it — exporting a scrubbed environment, copying a key into `.env`, piping a value — would defeat the exact control that
exists to keep a mainnet key off a shared filesystem.
