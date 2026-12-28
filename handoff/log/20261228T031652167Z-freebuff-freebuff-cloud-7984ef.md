## 2026-12-28T03:16:52Z · agent: freebuff · device: freebuff-cloud · item: chronos-tracks-host-rate-limits-and-shares-one-b · branch: freebuff/eecd6abad102a9b3bac8e85d

- did: shared rate budget state file in keeper rate-budget-live/v1 schema, venue-matrix table readback, no-row/stale guard, waiting/host move, growing 429 backoff, live headroom tool
- next: none
- docs: CHANGELOG, README, ARCHITECTURE, OPERATIONS, CONFIGURATION, TESTING, docs/RATE-BUDGET.md, stats baseline
- verify: blockwatch 16/16 exit 0; full chronos test 1497 tests 1477 pass 0 fail 20 skipped exit 0; docs --check 0; seal verify 0; live headroom 14/14 OK 2026-12-27 19:04:56 PT
- done: red/green exit codes headroom 1 then 0 and backoff 1 then 0; shared budget state read/write and guard tested; live headroom table printed
- workspace: v2.17.0 · kit 1.2.1 · node v24.22.1 · python 3.12.3 · linux · hooks on · env ALCHEMY_API_KEY,ARBITRUM_RPC_URL,ARB_RPC_URL,CHRONOS_DISCOVER_TOKENS,CHRONOS_FEED_MIN_GAP_MS,CHRONOS_FEED_WATCHDOG_SEC,CHRONOS_FLASH_ARB_ADDRESS,CHRONOS_PORTAL_PUBLISHABLE_KEY,CHRONOS_SCAN_MODE,DEADLINE_SECONDS,ETHERSCAN_API_KEY,GAS_CEILING_GWEI,GAS_UNITS_ASSUMED,GAS_WALLET_ADDRESS,MAX_SLIPPAGE_BPS,MIN_NET_PROFIT_USD,MIN_PROFIT_CAPTURE_BPS,ONEINCH_API_KEY,OPT_REFINE_ITERS,PAYOUT_WALLET_ADDRESS,SCAN_TOPK,SCREEN_SIZE_USD,SIZE_LADDER_USD,SLIPPAGE_PROBE_USD,SUPABASE_SERVICE_KEY,SUPABASE_URL,TAX_RESERVE_VAULT
