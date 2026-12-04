# Mainnet Keys — Establish Checklist (names only, no values)

`ingest/chronos-console/.env` exists in this workspace and is gitignored; no secret value is stored in this file or in
the repository. Which names are set is answered by `node tooling/lib/check-env.mjs` and `chronos doctor`, by name only.

## Verified 2026-12-04 (names only)

- `chronos verify` ✓ — 205 code files + 7 libraries match the seal.
- `node tooling/triggers.mjs run deploy` ✓ — gate-fresh (full release gate) → contract (artifact == compiled source).
- `chronos verify-real` 19 pass · 1 fail · 7 not run. Passing: alert webhook HTTP 200, notify webhook HTTP 200, release
  service, portal tables, grants, Realtime relay, deployed contract + 18 real-protocol calls. Failing: Base liquidations
  (Etherscan Free does not serve Base; Arbitrum answers). Not run, because this device holds no key for them: Cloud KMS,
  executor keystore, OpenRouter (AI agent off), Termux notification, Drive, speech.
- `check-env` T1 4/6 · T2 3/5 · T3 0/3 — no second provider, no dedicated websocket, no executor, no AI key.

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

## Rotation (owner: defer until profitable — one hard rule)

Known exposed: the Alchemy key pasted into chat on 2026-11-27 (also the Google `AQ.` key and one
unidentified 40-char string). They are in the transcript; nothing here stores them.

**The rule: safe to defer ONLY while the Alchemy account stays on the Free plan.**
- Free = 30M CU/month, 300–500 CU/s, and **no overage billing**: past the cap Alchemy answers 429s until the
  month resets. A leaked Free key costs you quota, not money. ([free tier](https://www.alchemy.com/support/free-tier-details))
- Pay As You Go = **$0.45–0.52 per 1M CU, no included CU**, billed in arrears, and the 30M free CUs disappear the
  moment you upgrade. A leaked PAYG key is a real invoice. ([PAYG FAQ](https://docs.alchemy.com/reference/pay-as-you-go-pricing-faq) · [billing](https://support.alchemy.com/articles/2300474614-understanding-alchemy-s-pay-as-you-go-billing-model))
- So: **rotate Alchemy BEFORE the first PAYG upgrade, not after the first profit.** Whichever comes first.

Order when you do rotate (each step is one minute):
1. Alchemy dashboard → regenerate key → `ALCHEMY_API_KEY` in Settings → Project settings → Secrets.
2. Etherscan → regenerate → `ETHERSCAN_API_KEY` (only if it was ever shared; the connected one is OAuth).
3. Google `AQ.` key → regenerate in AI Studio → `GEMINI_API_KEY`.
4. OpenRouter/Anthropic → regenerate → `OPENROUTER_API_KEY` / `ANTHROPIC_API_KEY`.
5. Supabase service key → rotate in Settings → API → `SUPABASE_SERVICE_KEY`.
6. After each: `node tooling/lib/check-env.mjs` shows `set` by name; `chronos doctor` proves the engine still starts.

Not covered by rotation: signing keys. Those are KMS/HSM (never in a file) and the owner keystore (passphrase-only).
