# Policy × Parameter Matrix — every rule, its knob, its enforcer, its proof

One direction, seven cells: this file is the honeycomb integration point. Every
policy names the code that enforces it and the command that proves it. A policy
without an enforcer is a wish; a parameter without bounds is a bug. Both are
refused here.

Conventions: secrets appear as NAMES only, never values. Money settings are
fail-closed (no hidden defaults). Live sends obey LIVE rules only.

## 1. Enforced policies (19)

| ID | Rule | Enforced by | Prove it |
|---|---|---|---|
| P0 | Zero mock data: every figure from chain; failed quotes dropped, never guessed | `ingest/chronos-console/lib/policies.cjs`, `scan.cjs`, `batch.cjs` | `npm test` (engine/scan suites) |
| G1 | Fail-closed: missing/invalid money settings stop the system | `lib/config.cjs` (11 required numbers + size ladder) | `node bin/chronos.cjs doctor` |
| T1 | Tax reserve: 3000 bps of verified profit net of gas → tax vault | `lib/policies.cjs`, `lib/payout.cjs` | `chronos payout` plan output |
| S0 | Secrets shield: `.env` mode 0600; S0 fails the run otherwise | `lib/policies.cjs` | `chronos doctor`, `ls -l .env` |
| INT | Code integrity: console matches its seal; edits block start-up | `lib/integrity.cjs`, `SEAL.json` | `node bin/chronos.cjs verify` |
| GAS | Gas gate: no trade above `GAS_CEILING_GWEI` | `lib/policies.cjs`, `lib/gas.cjs` | `chronos scan` header line |
| PROFIT | Profit floor: net after premium+gas clears `MIN_NET_PROFIT_USD` | `lib/policies.cjs`, `lib/scan.cjs` decide | scan `approved: N` + reasons |
| SLIP | Price-impact cap per leg: `MAX_SLIPPAGE_BPS` | `lib/policies.cjs`, quoter | rejected-route reasons |
| DD | Daily drawdown cap; breach → shadow for the day | `lib/policies.cjs` (`MAX_DAILY_DRAWDOWN_USD`) | `chronos doctor` DD row |
| LIVE | `CHRONOS_MODE=shadow` never sends; `auto` only via promotion rules + re-simulation | `lib/mode.cjs`, `lib/execpolicy.cjs`, `ChronosFlashArbV2.sol` | `chronos doctor` LIVE row |
| F1–F5 | Foresight: 10 steps, truth, easiest, pre-resolve, fastest-safe | `lib/foresight.cjs` + `lib/policies.cjs` | `chronos doctor` F-rows |
| F6 | Connection sweep: one live read-only probe per connection, names only | `lib/foresight.cjs` `probeConnections()` | `chronos connections` |
| F7 | Delegation: large asks route to one org role with terminal+web | `lib/foresight.cjs` `delegate()`, `tooling/org/org.json` | `org.mjs who "<area>"` |
| RATE | Compress+batch+offset all providers; 429 cools the host | `lib/apipace.cjs`, `lib/batch.cjs`, `lib/nodepool.cjs`, `lib/providers.cjs` | `test/apipace.test.cjs`, proof-scan time |
| PROV | Venue/contract provenance: on-chain factory check; quote-only never approved | `venues.json` sources, `lib/chain.cjs` validate, `ChronosFlashArbV2.sol` | `chronos scan` venue report |
| BROWSER | MetaMask signing tests run in a real Chromium through one loader; without Playwright/browser they skip with the exact fix, never silently pass | Playwright 1.65.1 dev · `npx playwright install --with-deps chromium` · `CHRONOS_PLAYWRIGHT_LIBS` | `node --test test/walletbridge.test.cjs` |
| LOG | Every log the console writes is read: `lib/logs.cjs` is the one list, `chronos logs` prints all with redaction and exits 1 on an error line, `chronos ask` reads the same list | `lib/logs.cjs` (8 logs, 40-line tail / 100 for the analyst) | `node --test test/logs.test.cjs`; `chronos logs` |
| WAIT | Every test wait settles locally: bridge/exit/UI waits wrapped in `bounded(<expr>, ms, what)` (≤ 20 s), never the 15-minute bridge timer or the 10-minute per-test timeout | `test/bounded.cjs` (5000 ms bridge + narrator, 15000 ms engine stop) | `node --test test/waits.test.cjs` |
| CUST | No custody, no auto-rotation into gainers; manual treasury only | org chart (`risk` denies, owner approves) | n/a — absence of code path |

Supporting doctrine: `OPERATING-POLICIES.md` (console), `FEEDBACK-POLICY.md`
(file I/O contracts + review routing), `API-QUOTA-POLICY.md` (budgets),
`RELEASE-RUNBOOK.md` + garbage rule (a version ships only with a profit-path note).

## 2. Parameters (fail-closed money → bounded exec → tuning)

### 2a. Money (ten required numbers + the size ladder, no defaults — `lib/config.cjs`)

`MIN_NET_PROFIT_USD`, `MAX_SLIPPAGE_BPS`, `GAS_CEILING_GWEI`,
`GAS_UNITS_ASSUMED`, `SCREEN_SIZE_USD`, `SCAN_TOPK`, `OPT_REFINE_ITERS`,
`MIN_PROFIT_CAPTURE_BPS`, `SLIPPAGE_PROBE_USD`, `DEADLINE_SECONDS`,
`SIZE_LADDER_USD` (list). Missing/non-numeric → refuse to start.

### 2b. Execution bounds (`lib/execpolicy.cjs` — out-of-range falls back + reports)

| Key | Default | Bounds |
|---|---|---|
| `CHRONOS_MODE` | `auto` | `auto` / `shadow` only |
| `EXEC_TIP_SHARE_BPS` | 5000 | 0–9000 |
| `EXEC_MAX_GAS_UNITS` | 1,500,000 | 200,000–5,000,000 |
| `MAX_DAILY_GAS_USD` | 5 | 0.1–1000 |
| `MAX_CONSECUTIVE_REVERTS` | 3 | 1–20 |
| `EXEC_MIN_GAS_ETH` | 0.002 | 0.0001–1 |
| `EXEC_ROUTE_COOLDOWN_SEC` | 30 | 0–3600 |
| `PROMOTE_MIN_WINS` | 5 | 1–1000 |
| `PROMOTE_MIN_WIN_RATE_BPS` | 6000 | 1000–10000 |
| `GUARD_MIN_SENDS` | 5 | 1–100 |
| `EXEC_SHADOW_TOPK` | 3 | 1–20 |

Spend (`lib/spend.cjs`): `CHRONOS_DAILY_SPEND_CAP_USD` default 5,
`CHRONOS_AI_CALL_USD` default 0.02. Custody: `POLICY_T1_TAX_BPS` must be 3000.

### 2c. Pacer gaps (`lib/apipace.cjs` — `CHRONOS_API_JITTER_MS` 75, `CHRONOS_API_GAP_MULT` 1)

alchemy.com 250ms · api.etherscan.io 350ms · blockscout 220ms ·
openrouter.ai 1000ms · supabase.co 120ms · default 120ms.
Tuning (`lib/envkeys.cjs` advanced): `SCAN_CONCURRENCY` 6, `SCAN_PARALLEL` 64,
`QUOTE_BATCH` 100, `QUOTE_BATCH_MAX` 500, `MARKET_CACHE_MIN` 360.

### 2d. Foresight (`lib/foresight.cjs`)

`CHRONOS_FORESIGHT_STEPS` 10 (fixed) · `CHRONOS_TRUTH_STRICT` on ·
`CHRONOS_EASE_ONE_CMD` on · `CHRONOS_PREFLIGHT` on.

## 3. Standing rule: honeycomb on multiple actions

Whenever a task holds **more than one action** (multi-file change, multi-venue
work, multi-gate audit), the VP deploys the honeycomb mindstate FIRST:

```bash
node tooling/org/org.mjs dispatch-all "<goal>"
```

One direction fans out to every matching cell (briefs in `tooling/org/queue/`,
one per role, same command); each cell owns its mandate slice only and reports
against the elite bar (`org.mjs elite`); every file touched carries an
INPUT/OUTPUT/OWNER/REVIEWER contract; one unlock-test-seal cycle per
change-set. Single-action work goes direct — no honeycomb overhead for one file.
This rule is machine-readable in `org.json` `delegation_rules` (rule 5).

## 4. Cell reports (this wave, elite bar)

- scout: scan path paced (scan.cjs + meter), proof scans green — command outputs in HANDOFF.
- router: lender/size ladder unchanged; gas-per-route learning intact.
- risk: no limit raised; DD/caps rows above; KMS-only signing preserved.
- hunter: venue gaps (Ramses router, Dromos census) queued behind owner YES.
- auditor: seal verifies 155 files; suite green in clean env (2 env-only failures documented).
- ops: 6 functions deployed; doctor green; symlinks committed.
- stealth: no strategy constants added; this file holds names only.
