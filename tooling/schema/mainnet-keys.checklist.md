# Mainnet Keys — Establish Checklist (names only, no values)

No `.env` exists in workspace. No secrets are stored here.

## Minimum to scan (read-only, safe first)
- ARB_RPC_URL (https Arbitrum One, provider 1)
- ARB_RPC_URL_2 (different provider, for failover + balance verify)
- ARB_RPC_URL_3 (optional third)
- ARBITRUM_WSS_URL (block feed)
- ETHERSCAN_API_KEY (competitor trades, receipts, Blockscout witness fallback)
- ONEINCH_API_KEY (routing/prices)
- SUPABASE_URL + SUPABASE_SERVICE_KEY (portal DB, server functions use SERVICE_KEY only server-side)
- CHRONOS_SYNC_URL (ingest URL, portal)

## To deploy + trade (writes, needs YES)
- CHRONOS_FLASH_ARB_ADDRESS (after `chronos deploy`)
- CHRONOS_EXECUTOR_ADDRESS + CHRONOS_EXECUTOR_KMS_KEY (from `cloud/gcp-setup.sh`, HSM never leaves Google)
- TAX_RESERVE_VAULT + PAYOUT_WALLET_ADDRESS (checksummed 0x)
- Policy set: MIN_NET_PROFIT_USD, MAX_SLIPPAGE_BPS, GAS_CEILING_GWEI, GAS_UNITS_ASSUMED, SCREEN_SIZE_USD, SCAN_TOPK, etc. (`chronos setup` fills suggested values)

## AI / alerts (optional but needed for VP + autopilot)
- OPENROUTER_API_KEY (or ANTHROPIC_API_KEY)
- CHRONOS_ALERT_WEBHOOK_URL + CHRONOS_ALERT_WEBHOOK_SECRET
- CHRONOS_WEBHOOK_URL

## Where each key lives (do not paste values in chat)
1. Phone/Termux `.env` (mode 600): `chronos setup` → `chronos keys` → `chronos set KEY` (typed hidden, tested live, never echoed). This is the only place owner key ever typed.
2. Cloud KMS HSM: executor signing key — created by `cloud/gcp-setup.sh`, only key name in `.env` (`CHRONOS_EXECUTOR_KMS_KEY`).
3. This chat (Cloud commands): Settings → Project settings → Secrets — add same names there if you want me to run `audit`, `verify-real`, `deploy --plan` here. I read them as env, never print them.
4. Deployed preview (Sites): Sites → Secrets (Preview/Production) + `sites_set_secret` via private file — never in code, never in chat.

## Establish order (safe)
1. Add read-only keys to Secrets (ARBs, WSS, Etherscan, Supabase) → I run `doctor` + `verify-real` (no sends).
2. On your phone: `chronos setup`, approve device in portal, `cloud-pack` → GCP → `deploy --plan` → YES.
3. Fund executor gas (<0.05 ETH buffer), set vault/payout wallets, run `payout --plan` dry-run first.
4. Never commit `.env`, never put SERVICE_KEY in frontend, never share KMS private material (there is none to share — HSM).

Tell me which step you’ve done (e.g. “read-only Secrets saved”) and I’ll re-run the matching check without ever asking for the value.
