## 2026-12-26T04:47:45Z · agent: freebuff · device: freebuff-cloud · item: update-chronos-to-the-canonical-agents-md-root-r · branch: freebuff/eecd6abad102a9b3bac8e85d

- did: Tidy the root: HANDOFF notes to history/handoff, 60 old chronos-console-*.tgz to history/releases, ignore that folder and the other chat's chronos-arb-contracts clone; eslint ignores the two untracked folders; tiers drops the dead HANDOFF-git rule
- next: push main to upstream and fresh, then verify-remote
- docs: README.md, AGENTS.md, .gitignore
- verify: triggers commit 0 (vocab docs rule-tests openwork audit policy tiers handoff)
- workspace: v2.17.0 · kit 1.2.1 · node v24.22.1 · python 3.12.3 · linux · hooks on · env ALCHEMY_API_KEY,ARBITRUM_RPC_URL,ARB_RPC_URL,CHRONOS_DISCOVER_TOKENS,CHRONOS_FEED_MIN_GAP_MS,CHRONOS_FEED_WATCHDOG_SEC,CHRONOS_FLASH_ARB_ADDRESS,CHRONOS_PORTAL_PUBLISHABLE_KEY,CHRONOS_SCAN_MODE,DEADLINE_SECONDS,ETHERSCAN_API_KEY,GAS_CEILING_GWEI,GAS_UNITS_ASSUMED,GAS_WALLET_ADDRESS,MAX_SLIPPAGE_BPS,MIN_NET_PROFIT_USD,MIN_PROFIT_CAPTURE_BPS,ONEINCH_API_KEY,OPT_REFINE_ITERS,PAYOUT_WALLET_ADDRESS,SCAN_TOPK,SCREEN_SIZE_USD,SIZE_LADDER_USD,SLIPPAGE_PROBE_USD,SUPABASE_SERVICE_KEY,SUPABASE_URL,TAX_RESERVE_VAULT
