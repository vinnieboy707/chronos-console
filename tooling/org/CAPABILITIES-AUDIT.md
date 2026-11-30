# Capabilities audit — Chronos 2.9.21 (2026-11-28)

One direction, seven cells. Every capability names its code, its key, its state, and its profit path.
Secrets appear as NAMES only, never values. Garbage rule: a version ships only with a profit-path note (§5).

## 1. Complete set (102 lib modules · 67 test files · 6 edge functions · 2 contracts · 11 venues)

Engine core (profit-critical): `live, chain, batch, nodepool, fan, cycles, scan, engine,
shadow, mode, executor, daemon, blockfeed, gas, profit, insights, indicators, chainsignals,
direction, mirror, tempo, session, research, liquidations, v2probe, contractinfo, tokens, relay, sync`.
Money/safety: `config, execpolicy, policies, spend, payout, safety, balances, realized, record,
mode, kms, keyagent, keystore, allowwatch, v2probe, audit, realcheck, mainnet(live)`.
Platform/ops: `service, phone, cloudpack, device, roles, handoff(+report), hookurl, notify,
webhook, emailreport, autoupdate, settingswatch, drivepull, importer, envfile, fixers, remedy,
resolver, autopilot, assist, health, history, thresholds, company, team, mind, milestones,
success, knowledge, vpaudit, vpagent, agentllm, agentmodel, agents, llm, narrate, voice,
apipace, providers, catalog, capabilities, envkeys, docs, integrity, releasegate, session(cmd),
deploy, system, live(state), company-view, tune, walletbridge, watchdog`.
TUI: `app, ansi, hd, widgets, keys, setup, prompt, deploy, payout, owner, executorkey,
research, liquidations, mainnet, narrate, tune`.
Contracts: `ChronosFlashArb.sol` (v1: Aave + UniV2-router legs) ·
`ChronosFlashArbV2.sol` (v2: +Balancer/Morpho/UniV4 fee-free loans, pool-direct CL legs, 5 legs).
Edge functions (all deployed 2026-11-27/28): `ingest, decisions, insights, alerts, release, vault`.
Tooling: `check-env, supabase, firecrawl, competitor-intel, scan-run, observability,
settings-drift, tune-history, webhooks, agent-bridge, apex-compliance, honeycomb-export`.
Chain-history: `venue-hunt, venue-deep, dromos-census, signals-merged, events-A/B, report-A/B`.

## 2. Integrated and live-proven (this repo, commands that prove them)

| # | Capability | Code | Key / proof |
|---|---|---|---|
| 1 | Live scanner + dashboard (421 pools, 2154 quotes, 0 approved, nothing sent) | `scan.cjs, lib/scan, lib/engine, lib/cycles, tui/app` | `ARB_RPC_URL` et al · proof scan block 528149860 |
| 2 | Paced API layer (compress+batch+offset; Alchemy 250ms, Etherscan 350ms, Blockscout 220ms, OpenRouter/Firecrawl 1s, Supabase 120ms + jitter + 429 cooldown + dedupe) | `lib/apipace, lib/chain meter, lib/etherscan, lib/blockscout, tooling/lib/firecrawl` | `test/apipace.test.cjs` 3/3 · proof scans |
| 3 | Burst/fan node pool with failover + per-plan limits | `lib/fan, lib/nodepool, lib/providers` | `chronos nodes` · `CHRONOS_SCAN_MODE=burst/paced` |
| 4 | Etherscan V2 witness (receipts, contract/pool verify, research, liquidations-Base needs paid tier) | `lib/etherscan` | `ETHERSCAN_API_KEY` · live 136ms probe |
| 5 | Blockscout second witness (independent balances/receipts; 403 fallback open, cosmetic) | `lib/blockscout` | paced 220ms · proof scans |
| 6 | Alchemy primary Arbitrum RPC | `lib/chain, lib/providers` | `ALCHEMY_API_KEY` · live 97–102ms |
| 7 | Multi-RPC failover (Infura, SwiftNodes, dRPC incl. keyless `CHRONOS_PUBLIC_NODES=on`, Ankr, GetBlock, Chainstack) | `lib/providers, lib/catalog, lib/nodepool` | keys Tier-3 · `providers.test` |
| 8 | Websocket block feed + pool-swap re-quote lane | `lib/blockfeed` | `ARBITRUM_WSS_URL` (+2/3/4 redundancy) |
| 9 | 11-venue router (5 executable V2/V3/Curve + 6 quote-only incl. Dromos/Ramses pool-direct CL) | `venues.json, lib/live, lib/chain` | `chronos scan` venue report · on-chain validate |
| 10 | Pool-direct CL execution (tickSpacing legs, v3Lookup mode 1, no contract change) | `lib/engine legMode, lib/contractinfo, lib/deploy` | 3 Dromos pools added census-verified |
| 11 | Shadow simulation of exact contract call (nothing sent) | `lib/shadow` | every approved route |
| 12 | Shadow↔LIVE promotion + drawdown fallback | `lib/mode, lib/execpolicy, lib/spend` | `chronos doctor` LIVE/DD rows |
| 13 | HSM signing paths (Cloud KMS + phone key-agent; MetaMask owner wallet; keystore; never raw keys) | `lib/kms, lib/keyagent, lib/keystore, lib/walletbridge, tui/owner, tui/executorkey` | `chronos executor` · KMS key name only |
| 14 | Deploy + allowlist flip (setRouter/setFactory/setV3Lookup, YES-gated, signing sheet) | `lib/deploy, lib/allowwatch, lib/contractinfo` | `chronos deploy` · `chronos watch-allow` exit 0 |
| 15 | Payout with T1 tax reserve (3000 bps) | `lib/payout, tui/payout` | `PAYOUT_WALLET_ADDRESS, TAX_RESERVE_VAULT` |
| 16 | Realized P&L from receipts only | `lib/realized, lib/record, lib/calibrate_gas` | `chronos gas 0xTX` |
| 17 | Supabase sync (13 tables, device-signed, RLS owner-only, Realtime pool-moves relay) | `lib/sync, server/functions/ingest, server/schema.sql` | `SUPABASE_URL + SERVICE_KEY` · 6/6 functions deployed |
| 18 | Insights/decisions/alerts/release/vault functions | `server/functions/{insights,decisions,alerts,release,vault}` | device-signed · vault name/shape-guarded |
| 19 | Competitor research (flash loans + own-capital arb from receipts) | `lib/research, lib/chainsignals, tooling/chain-history/*` | `chronos research [h]` |
| 20 | Liquidations measurement (Aave V3 Arbitrum+Base) | `lib/liquidations, tui/liquidations` | `chronos liquidations` · Etherscan key |
| 21 | Foresight (10-step, truth-strict, preflight, connection sweep, delegation) | `lib/foresight` | `chronos connections` |
| 22 | AI layer (OpenRouter rotation +1..5, Anthropic direct, Gemini accepted/probe) | `lib/llm, lib/agentllm, lib/agentmodel, lib/vpagent` | `OPENROUTER_API_KEY*, ANTHROPIC_API_KEY, GEMINI_API_KEY` |
| 23 | Company/VP loop (8 specialists, milestones, daily report, email, narrate/voice) | `lib/company, lib/team, lib/milestones, lib/emailreport, lib/narrate, lib/voice` | `CHRONOS_REPORT_TIME, CHRONOS_VP_*` |
| 24 | Self-healing (resolver/remedy/assist/autopilot, watchdog, crash-loop safe mode) | `lib/resolver, lib/remedy, lib/assist, lib/autopilot, lib/watchdog` | `chronos assist [--fix]` |
| 25 | 24/7 service (PM2 + Termux boot/wake-lock/battery) | `lib/service, lib/phone` | `chronos service …, chronos phone` |
| 26 | Release channel (signed tgz, sha256, approved-devices-only, auto-update) | `lib/device, lib/autoupdate, server/functions/release, lib/releasegate` | `chronos update/publish` · gate 10/10 |
| 27 | Keys/setup hygiene (inject from Secrets, hidden entry, 0600, backup pruning, session close) | `tui/keys, tui/setup, lib/sessioncmd, lib/envfile, lib/importer` | `chronos keys inject` live-proven · `chronos session [close]` |
| 28 | Compliant Firecrawl research (robots.txt, 1.1s serial, 7-day cache, 429/402 policy) | `tooling/lib/firecrawl.mjs, lib/apipace` | `FIRECRAWL_API_KEY` (missing → D1 blocked) |
| 29 | 1inch breadth (gas-price + routing/liquidity sources) | `lib/catalog ONEINCH_API_KEY` | keyed, read-only call |
| 30 | Webhooks + portal alerts (signed JSON, device-signed default) | `lib/webhook, lib/hookurl, lib/notify` | `CHRONOS_ALERT_WEBHOOK_URL/_SECRET, CHRONOS_WEBHOOK_URL` |
| 31 | Drive sync + Drive env pull (service-account file, never contents) | `lib/drivepull, lib/settingswatch` | `GOOGLE_APPLICATION_CREDENTIALS + GOOGLE_DRIVE_FOLDER_ID` |
| 32 | Measurement gate + never-again guards (stable fingerprint, hermetic suite, reverse-coverage docs, pruneBackups tested) | `lib/releasegate, test/envkeys, lib/docs, tui/keys` | `chronos release-check` 10/10 · `chronos test` 349/346/0/3 |

## 3. Possible but NOT integrated (ranked by profit leverage)

| # | Integration | What it unlocks | Needs | Profit link |
|---|---|---|---|---|
| P1 | V2-router hunt (19 V2-style winners: DeltaSwap 16, DXswap 71, SugarSwap 11, OreoSwap 216, Elk 15…) | executable legs on proven-winner factories | `FIRECRAWL_API_KEY` → official docs → `router.factory()` on-chain → quote-only → allowlist | HIGH — winners already trade there; engine v2 quotes + validation need ROUTER (GAP D1) |
| P2 | 0xaa2c / 0x9c2a / 0x70fe / 0x582e / 0xc7a5 / 0x824e unknown-interface IDs | 6 more winner factories (6/7, 5/7 wins) | Etherscan labels + selector probes, same quoter-first bar (GAP D4) | HIGH — same as P1 |
| P3 | Dromos executable flip | pool-direct CL legs go live | owner YES ×3 (signing sheet; `watch-allow` exit 0 already) | HIGHEST — census-verified pools, zero liquidity gap |
| P4 | KMS executor enrollment / phone key-agent unlock | LIVE sends | `CHRONOS_EXECUTOR_KMS_KEY` or `chronos executor unlock` | HIGHEST — no sends without it |
| P5 | Tier-3 RPC/WSS depth (`ARB_RPC_URL_2..5`, `ARBITRUM_WSS_URL*`, Infura/SwiftNodes plans) | same-block reaction, balance dual-verify, burst headroom | keys in Secrets; plans in `*_PLAN` | MEDIUM — latency→win-rate |
| P6 | 1inch routing breadth in engine (beyond key check) | more paths per cycle, better sizing | wire · same key | MEDIUM |
| P7 | Supabase Realtime fan-out to all engines (pool-moves already broadcast) | every engine re-quotes a moved pool at once | already deployed; just run ≥2 engines | MEDIUM — fleet edge |
| P8 | Curve v2.3 pool allowlisting per pool | stable-coin legs executable | owner allowlist per pool | MEDIUM — stable-stable spreads observed −$0.26 (thin today) |
| P9 | Ramses liquidity return (ts10/ts50 at zero today) | 3 Ramses pools become tradeable | none — watch only | LOW today → HIGH if liquidity returns |
| P10 | GovInfo / DATA.GOV pipeline, RapidAPI, CarsXE, Veryfi, IDScan, HeritageDeed | non-DEX data businesses | keys catalogued, code outside console (`capabilities.cjs` `where`) | LOW for arb; separate P&L via `revenue_entries` |
| P11 | Firebase portal publish + footer snippet + portal project audit | owner approvals UI, income entries with evidence | portal repo snippet; `qp3445` access | OPS — no direct arb profit |
| P12 | Base liquidations paid tier | Base auction share measurement | paid Etherscan tier or out-of-scope call (B5) | LOW — research only |

Out of scope by design (custody boundary): auto-rotation of idle capital into gainers
(`risk` denies, owner approves; absence of code path is the control).

## 4. What can be made profitable (profit-path per item)

- **Flash-loan arb (core):** scan → shadow win ×`PROMOTE_MIN_WINS` at ≥`PROMOTE_MIN_WIN_RATE_BPS` → LIVE resim → send → receipt → `realized` → T1 reserve → payout. Levers: P3+P4 (go-live), P1+P2 (more winners' venues), P5 (same-block), P7 (fleet). Floor: `MIN_NET_PROFIT_USD` ≥ max(floor, `FLOOR_GAS_MULT`×gas).
- **Competitor-copy arb:** `research` names winning contracts/venues/legs/lenders → smallest engine change → shadow → promote. Already closed Algebra/Dromos/Ramses gaps; P1/P2 are the next wins.
- **Liquidation auctions:** `liquidations` measures kept-share on Arbitrum (+Base with tier); build only if kept > gas + premium. Research-only today.
- **Fee-free lenders:** Aave → Balancer (fee read live) → Morpho Blue → UniV4 (v2.3 contract) shave premium leg; already default-on, no key.
- **Depth/bracket discipline:** `DEPTH_MIN_FILL / DEPTH_MIN_USD / DEAD_LOSS_PCT / DEPTH_BENCH_HOURS` keep thin CL ticks benched (THIN_AT_SIZE accepted) — prevents unprofitable sends.
- **Spend caps:** `CHRONOS_DAILY_SPEND_CAP_USD` + `MAX_DAILY_GAS_USD` + `MAX_DAILY_DRAWDOWN_USD`→shadow bound the downside while P3/P4 unblock the upside.

## 5. Profit-path note for THIS version (garbage rule)

v2.9.21 + watch-allow V2 fix: no new executable venue ships until P3 (owner YES ×3) flips
Dromos to executable AND P4 enrolls a signer; then keyed rescan → shadow wins at phone floor
($0.05, ladder from $25) → `release-check` 10/10 → package for phone (`chronos update`).
Next highest-leverage research: P1 router hunt the moment `FIRECRAWL_API_KEY` lands.
