# POLICIES.md — Chronos 2.9.80: every rule, its knob, its enforcer, its proof

**Authority:** the owner. **Enforcer of record:** this file plus the code it names.
**Precedence:** this file > role briefs > convenience. It is the only policy document: the policy matrix, the
provider quota budgets and the file/review contract were merged in on 2026-11-30 (§11), so there is one place to
read and one place the checker reads.
A claim without command output is not a fact. A rule with no enforcer is a wish; both are refused here.

**Guidance sources merged into this file (2026-11-29):** the owner's Google Docs — *Chronos Daily Reports*
(2026-11-28), *Chronos OS Ultimate Exhaustive Whitepaper V2*, *Chronos OS v12.0 Upgrades & Expansions Ledger* —
plus the repo's `lib/policies.cjs`, `lib/config.cjs`, `lib/execpolicy.cjs`,
`server/functions/*`, and the honeycomb wave briefed at `tooling/org/queue/2026-11-29T23-26-10-567Z-*.md`.

> Note on the Google docs: the Whitepaper and v12.0 Ledger describe an *earlier, different* product (Python/PM2,
> Plaid/Experian IP-collateral brokerage, Solana/Aerodrome legs). Those components are **not** in this repository and
> are **not** authorised here. Their operational invariants that *do* apply — fail-closed on missing settings, 30% tax
> reserve segregation, simulate-before-sign, $200–$250 sizing with a $0.35 net hurdle, 0600 secret files, single
> signing authority — are carried below as enforced rules. Anything else in those docs is out of scope.

---

## 1. Non-negotiables (P0 class — a breach stops the release, not just the trade)

| # | Rule | Enforced by | Prove it |
|---|---|---|---|
| N1 | **Zero mock data.** Every figure comes from the chain. A failed quote is dropped, never guessed. | `lib/scan.cjs`, `lib/batch.cjs`, `lib/chain.cjs` (fail-closed quoters return `null`, never `0n`) | `chronos test` (chain/batch/cycles) |
| N2 | **Fail-closed settings.** Missing or non-numeric money settings refuse to start. No hidden defaults for money. | `lib/config.cjs` (10 required numbers + `SIZE_LADDER_USD`, one list) | `chronos doctor` |
| N3 | **One signing authority.** Only the GCP KMS key signs. No raw private key in `.env`, code, logs, argv or chat. | `lib/kms.cjs` (`protectionLevel === 'HSM'`), `lib/strict.cjs` `assertNoRawKeys` | `chronos test` (strict/execution), `chronos doctor` |
| N4 | **Secrets shield.** `.env` is 0600 and owner-only; secrets are never printed, echoed, logged, emailed, synced or written to a report. | `lib/policies.cjs` (S0), `lib/safety.cjs` `redact`/`redactJson` | `chronos doctor` S0 row; `ls -l .env` |
| N5 | **Code integrity.** Console code must match `SEAL.json`; edits, extra files or missing files block start-up. | `lib/integrity.cjs` | `chronos verify` |
| N6 | **Shadow by default.** `CHRONOS_MODE=shadow` never sends; `auto` sends only after every promotion rule is met and each send is re-simulated against the floor. | `lib/mode.cjs`, `lib/execpolicy.cjs`, `lib/executor.cjs` | `chronos doctor` LIVE row |
| N7 | **No custody, no auto-rotation (CUST).** No code path moves funds to a new token or wallet; treasury is manual and owner-approved, and the portal's gainers watchlist is read-only information, never an instruction to move money. | absence of code path; `lib/payout.cjs` requires on-chain owner match | `chronos payout` plan (`--plan` sends nothing) |
| N8 | **Owner-only signatures.** Three on-chain allowlist calls belong to the owner alone; the console may only name them. | `lib/allowwatch.cjs`, `chronos watch-allow` | `chronos watch-allow` (exit 1 until signed) |

---

## 2. Operational policies (P1 class — enforced in code, proven in tests)

| ID | Rule | Knob(s) | Enforcer | Proof |
|---|---|---|---|---|
| G1 | Missing/invalid settings stop the system (superset of N2) | required numbers | `lib/config.cjs` | `chronos doctor` |
| T1 | 30% of verified profit **net of gas** → tax reserve vault, before retained profit | `POLICY_T1_TAX_BPS=3000`, `TAX_RESERVE_VAULT` | `lib/payout.cjs`, `lib/realized.cjs` (`Math.max(0, totalNetUsd) × bps`) | `chronos payout --plan` |
| INT | Seal match before start-up | `SEAL.json` | `lib/integrity.cjs` | `chronos verify` |
| S0 | `.env` mode 0600 | file mode | `lib/policies.cjs` | `chronos doctor` |
| GAS | No trade above the gas ceiling | `GAS_CEILING_GWEI` | `lib/policies.cjs`, `lib/gas.cjs` | `chronos scan` header |
| PROFIT | Net after flash premium + gas must clear the floor; floor is `max(MIN_NET_PROFIT_USD, FLOOR_GAS_MULT × route gas)` | `MIN_NET_PROFIT_USD`, `FLOOR_GAS_MULT` | `lib/engine.cjs` decide | rejected-route reasons in `chronos scan` |
| SLIP | Per-leg price impact cap | `MAX_SLIPPAGE_BPS` | `lib/engine.cjs` | rejected-route reasons |
| DD | Daily drawdown cap; a breach switches live back to shadow for the day | `MAX_DAILY_DRAWDOWN_USD` | `lib/mode.cjs` | `chronos doctor` DD row |
| LIVE | Mode switch and promotion rules | `CHRONOS_MODE`, `PROMOTE_*` | `lib/mode.cjs` | `chronos doctor` |
| F1–F5 | Foresight: 10 steps, truth-first, easiest path, pre-resolve, fastest-safe | `CHRONOS_FORESIGHT_STEPS`, `CHRONOS_TRUTH_STRICT`, `CHRONOS_EASE_ONE_CMD`, `CHRONOS_PREFLIGHT` | `lib/foresight.cjs` | `chronos doctor` F-rows |
| F6 | Connection sweep: one live read-only probe per connection, names only | — | `lib/foresight.cjs` `probeConnections()` | `chronos connections` |
| F7 | Delegation: a multi-action ask routes to the honeycomb, one cell per mandate | — | `tooling/org/org.json` rule 5, `org.mjs dispatch-all` | briefs in `tooling/org/queue/` |
| RATE | Compress + batch + offset every provider; a 429 cools that host only; a node whose plan may bill per request stays out of burst mode unless `CHRONOS_BURST_NODES=all` | `CHRONOS_API_*` | `lib/apipace.cjs`, `lib/batch.cjs`, `lib/nodepool.cjs`, `lib/fan.cjs` | `test/apipace.test.cjs` |
| PROV | Venue/contract provenance: on-chain factory check; quote-only venues are never approved | `venues.json`, `v2Fees` | `lib/chain.cjs`, `ChronosFlashArbV2.sol` | `chronos scan` venue report |
| BENCH | A pool with a price but no depth is benched for 6 h and never quoted while benched | `DEPTH_MIN_FILL`, `DEPTH_BENCH_HOURS`, `DEAD_LOSS_PCT` | `lib/scan.cjs` | `test/cycles.test.cjs` (screen + probe + restart) |
| TEST | Every test can fail; the mutation harness exits non-zero on a survivor | 313 planted bugs | `test/mutate.cjs`, `test/strict.test.cjs`, `test/manifest.cjs` | `node test/mutate.cjs "$PWD"` |
| BROWSER | The MetaMask signing tests run in a real Chromium when one can start, through one loader (`test/browser.cjs`); when Playwright or the browser is missing or cannot start, they skip with the exact fix in the reason — never silently pass, never red the suite | Playwright 1.65.1 (dev) · `npx playwright install --with-deps chromium` (or `--only-shell`) · `CHRONOS_PLAYWRIGHT_LIBS` for rootless libs | `test/browser.cjs`, `test/walletbridge.test.cjs`, `docs/TESTING.md` | `chronos test` (with the browser installed); `node --test test/walletbridge.test.cjs` |
| LOG | Every log the console writes is read: `lib/logs.cjs` lists all of them, `chronos logs` prints each with its file, redacts secrets, and exits 1 when a tail holds an error; `chronos ask` reads the same list (no write-only log may exist) | 9 logs · 40-line tail (100 for the analyst) | `lib/logs.cjs`, `bin/chronos.cjs`, `test/logs.test.cjs` | `node --test test/logs.test.cjs`; `chronos logs` |
| WAIT | Every test wait settles locally: a bridge step, a process exit or a UI quit is wrapped in `bounded(<expr>, ms, what)` — the awaited expression itself, never a bound elsewhere on the line — with a named bound ≤ 20 s; no test may wait 5 minutes or rely on the 15-minute bridge timer or the 10-minute per-test timeout | bridge/narrator 5000 ms · engine stop 15000 ms | `test/bounded.cjs`, `test/waits.test.cjs`, `test/manifest.cjs` | `node --test test/waits.test.cjs`; release gate `tests` step |
| API | Every served function is called, every called function is served; no orphan endpoint | 6 functions | `server/functions/*`, `lib/hookurl.cjs` | API audit (§5) |
| ENV | Every env name the code reads is documented and reachable; secrets never in argv | 51 names | `lib/config.cjs`, `lib/catalog.cjs` | `node tooling/lib/check-env.mjs` |
| HOOK | Outbound: HTTPS only, HMAC-SHA256 over `ts.body`, 8 s timeout, 1 min dedupe, redacted payload. Inbound: Ed25519 device signature over `ts.raw`, 60 s window, body cap, approved-device lookup | `CHRONOS_ALERT_WEBHOOK_URL`, `CHRONOS_ALERT_WEBHOOK_SECRET` | `lib/webhook.cjs`, `lib/hookurl.cjs`, `server/functions/*/auth.ts` | `test/` webhook + alerts suites |

### 2.1 Venue and contract invariants (carried over from the retired operating-policies file)

- A venue is executable only when the deployed contract accepts the exact call (`legMode`), never because a router
  exists; quote-only venues (Algebra, Camelot V2, Curve) are priced for indicators and never approved.
- `venues.json` records the source of every factory/router/quoter; the scanner re-checks `factory()` and
  `feeAmountTickSpacing` on-chain at startup and disables a venue that fails.
- `ChronosFlashArbV2` accepts a pool only when its factory is allowlisted **and** that factory confirms the exact pool
  for the pair (fee, tick spacing, coin indexes).
- Callbacks are accepted only from the pool being swapped, for at most the amount in.
- Dynamic-fee pools are priced at fee 0 as an upper bound (it never prunes a real route); a pool with no depth is
  dropped by discovery, never by hand-editing a venue; every address entering config is validated and normalised with
  `getAddress()` (`lib/catalog.cjs` at `chronos set`, `lib/deploy.cjs` for factory calls); a new venue kind gets a new
  quoter branch and its own test — no ABI reuse across families.

---

## 3. Parameters

### 3.1 Money — ten required numbers + the size ladder, no defaults (`lib/config.cjs`)
`MIN_NET_PROFIT_USD` · `MAX_SLIPPAGE_BPS` · `GAS_CEILING_GWEI` · `GAS_UNITS_ASSUMED` · `SCREEN_SIZE_USD` ·
`SCAN_TOPK` · `OPT_REFINE_ITERS` · `MIN_PROFIT_CAPTURE_BPS` · `SLIPPAGE_PROBE_USD` · `DEADLINE_SECONDS` (ten
numbers) plus `SIZE_LADDER_USD` (one list). Missing or non-numeric ⇒ refuse to start. **Current owner gap:
`MAX_DAILY_DRAWDOWN_USD` is unset (`DD MISSING`); catalog suggests 25.**

### 3.2 Execution bounds (`lib/execpolicy.cjs` — out-of-range falls back and reports)
| Key | Default | Bounds |
|---|---|---|
| `CHRONOS_MODE` | `auto` | `auto` \| `shadow` |
| `EXEC_TIP_SHARE_BPS` | 1000 | 0–9000 |
| `EXEC_TIP_MIN_GWEI` | 0.0002 | 0–1 |
| `EXEC_MAX_GAS_UNITS` | 1,500,000 | 200,000–5,000,000 |
| `MAX_DAILY_GAS_USD` | 5 | 0.1–1000 |
| `MAX_CONSECUTIVE_REVERTS` | 3 | 1–20 |
| `EXEC_MIN_GAS_ETH` | 0.002 | 0.0001–1 |
| `EXEC_ROUTE_COOLDOWN_SEC` | 3 | 0–3600 |
| `PROMOTE_MIN_WINS` | 5 | 1–1000 |
| `PROMOTE_MIN_WIN_RATE_BPS` | 6000 | 1000–10000 |
| `GUARD_MIN_SENDS` | 5 | 1–100 |
| `EXEC_SHADOW_TOPK` | 3 | 1–20 |

### 3.3 Spend (`lib/spend.cjs`)
`CHRONOS_DAILY_SPEND_CAP_USD` 5 · `CHRONOS_AI_CALL_USD` 0.02 · `POLICY_T1_TAX_BPS` **must be 3000**.

### 3.4 Scanning / bench (defaults in `lib/scan.cjs`)
`DEPTH_MIN_USD` = `max(1000, 5 × min(SIZE_LADDER_USD))` · `DEPTH_MIN_FILL` 0.5 · `DEPTH_BENCH_HOURS` 6 ·
`DEAD_LOSS_PCT` 5 · `SCAN_MAX_POOL_DEVIATION_BPS` 2000 · `SCAN_PER_PAIR` 2 · `SCAN_MAX_CYCLES` 5000 ·
`SCAN_CONCURRENCY` 6 · `SCAN_PARALLEL` 64 · `QUOTE_BATCH` 100 · `QUOTE_BATCH_MAX` 500 · `MARKET_CACHE_MIN` 360.

### 3.5 Pacer (`lib/apipace.cjs`)
`CHRONOS_API_JITTER_MS` 75 · `CHRONOS_API_GAP_MULT` 1 · per-host gaps live in `lib/components.cjs` (`GAPS`), which the
pacer imports, so the number it waits and the number `COMPONENTS.md` prints are one value: alchemy.com 250 ms ·
api.etherscan.io 350 ms · api.blockscout.com 220 ms · arbitrum.blockscout.com 220 ms · eth.blockscout.com 220 ms ·
base.blockscout.com 220 ms · optimism.blockscout.com 220 ms · api.routescan.io 500 ms · openrouter.ai 1000 ms ·
oklink.com 420 ms · helius-rpc.com 125 ms · drpc.org 50 ms · publicnode.com 120 ms · 1rpc.io 120 ms ·
lite-api.jup.ag 1100 ms · api.mainnet-beta.solana.com 250 ms · api.firecrawl.dev 1000 ms · supabase.co 120 ms ·
default 120 ms.

`lib/nodepool.cjs` staggers scans across every node you set and `lib/providers.cjs` `minScanInterval` paces each
metered plan inside its own budget; a 429/402 cools that node and the same scan retries at once on the next one —
never a failed scan. A cost that is not published is never invented: a node with no pacing row (`planOf` null) is
excluded from burst mode as billing-unknown unless `CHRONOS_BURST_NODES=all`.

### 3.6 Foresight (`lib/foresight.cjs`)
`CHRONOS_FORESIGHT_STEPS` 10 (fixed) · `CHRONOS_TRUTH_STRICT` on · `CHRONOS_EASE_ONE_CMD` on · `CHRONOS_PREFLIGHT` on.

F6 reports `ok · unverified · invalid · refused · no-key · unreachable · timeout · not-probeable`, and F6 stays
`CHECK` until a probe is under 24 h old; the cache (`data/connections.json`, 0600) never holds a value. Two kinds are
never conflated: **engine-env** (alchemy, etherscan, supabase, googledrive, anthropic, openrouter, gemini, oneinch,
bykaranteli) and **tool** (github, gmail, uniswap — assistant-only, never read by the engine). No parallel
implementations: every key probe calls the catalog's own `SECRETS` test — one implementation, three callers
(`chronos set`, `chronos keys import`, `chronos verify-real`); a format-level pass that never reached the network
reports `unverified`, never `ok`. F1's `plan10()` expands every prompt to ten ordered steps: restate, unknowns,
truth-check, preflight, compress/batch/offset, a read-only step, verify, the one-command ease pass, the file receipt
and the next bottleneck.

### 3.7 Webhook (`lib/webhook.cjs`)
HTTPS only · HMAC-SHA256 over `${unixSeconds}.${body}` · header `x-chronos-signature: t=<s>,v1=<hex>` · duplicate
suppression 60 s (last 500 keys) · abort at 8 s · payload passed through `redactJson` · device-signed (no shared
secret) when the URL is this project's own function. **Gap (documented, not silently accepted):** inbound handlers are
**reporting-only** (they write `reports` rows). There is no durable event-id idempotency, so a replayed delivery can
duplicate a report row. Keep these endpoints non-financial until an event-id unique index lands.

### 3.8 Provider quota budgets (researched 2026-11-27; enforced client-side by `lib/apipace.cjs`, `lib/fan.cjs`)
| Provider | Free allowance | Cost per call | Gap and rule |
|---|---|---|---|
| Alchemy (Arbitrum reads, preferred) | 300 CU/s, ~3,000 CU per 10 s window, 30M base CUs | `eth_call` 26 CU (~11/s), `eth_getLogs` 60 CU (~5/s), transfers 120 CU (~2/s) | 250 ms; keep batches small (a 1,000-call batch blows the window); 429 → 1–1.25 s jittered backoff, not Retry-After alone. Websockets: 100 connections free, `newHeads` and `logs` supported, pending-tx subscriptions are not; the Transfers API is not batchable |
| Etherscan V2 (verification and usage checks — never bulk Arbitrum reads) | 3 calls/s, 100K/day across keys | 1 call | 350 ms; Arbitrum free reads come from a chain-wide shared pool that can run dry; responses cap at 1,000 records, so narrow the range and paginate. Watch usage with the Get API Usage endpoint |
| Blockscout (free mirror) | ~5 req/s | 1 call | 220 ms; keyless fallback when the Etherscan pool is dry |
| Supabase (engine backend) | API unlimited; PostgREST 1,000 rows/response; Edge Functions 500K/mo, 150 s wall, 2 s CPU, 256 MB; Realtime 2M msgs/mo, 200 connections, 100 msgs/s, 256 KB | 1 request | 120 ms; batch rows and flush together. Pooler: 200 clients; Vault rows count against the 500 MB database |
| OpenRouter | plan-dependent | 1 completion | 1 s, advisory |

Rules: one chain-read path per question (Alchemy → Blockscout → Etherscan last); dedupe identical GETs (pacer `compress`); batch rows and stagger hosts (`offset`); a 429 cools the whole host for every caller; no polling loops — rescan per block on signal, cron only for watchdog and retention.

---

## 4. API contract

Base: `${SUPABASE_URL}/functions/v1/<name>`. Every function must be reachable from code or documented as owner-only.
All six authenticate with an **Ed25519 device signature** (`x-device-pub`, `x-chronos-ts`, `x-chronos-sig` over
`${ts}.${body}`, 60 s window, approved device required) — never a shared secret, never the anon key.

| Function | Method | Auth | Body cap | Purpose | Called from |
|---|---|---|---|---|---|
| `alerts` | POST | device | 20 KB | keep escalations / critical / profit / mirror-win alerts; others answered `{kept:false}` | `lib/hookurl.cjs` (default `CHRONOS_ALERT_WEBHOOK_URL`) |
| `ingest` | POST | device | 1 MB | sync engine tables (`reports`, `executions`, `heartbeats`, …) | `lib/sync.cjs` |
| `insights` | POST | device | 1 MB | VP insights / road-to-mainnet evidence | `lib/sync.cjs` |
| `decisions` | POST | device | 1 MB | VP decisions and agent activity | `lib/sync.cjs` |
| `release` | GET/POST | GET public artifact; POST device | 1 MB | release channel + device enrolment, Ed25519 verify | `lib/device.cjs`, `chronos publish` |
| `vault` | POST | device | 2 KB | owner-only: store `resend_api_key` / `alert_email` into Supabase Vault (shape-checked, never returned) | owner tooling (no engine caller — intentional) |

Rules: `verify_jwt = false` on these functions (the device signature is the credential); `SUPABASE_SERVICE_ROLE_KEY`
is used **server-side only** in `auth.ts`/`service()`/`db()` and must never reach a browser bundle or a log line; a
new function ships only with an entry in this table, a caller and a test.

---

## 5. Environment contract (names only — never values)

Code reads **46** names (`ENV_KEYS` in `lib/envkeys.cjs`; the full table is generated into `docs/CONFIGURATION.md`). Grouped:

- **Mode / safety:** `CHRONOS_MODE`, `POLICY_P0_NO_MOCK`, `POLICY_G1_FAIL_CLOSED`, `POLICY_T1_TAX_BPS`,
  `MAX_DAILY_DRAWDOWN_USD`, `CHRONOS_FORESIGHT_STEPS`, `CHRONOS_TRUTH_STRICT`, `CHRONOS_EASE_ONE_CMD`,
  `CHRONOS_PREFLIGHT`, `CHRONOS_DATA_DIR`, `CHRONOS_VENUES_FILE`.
- **Chain / quotes:** `ARB_RPC_URL`, `ARB_RPC_URL_2`, `ARBITRUM_WSS_URL`, `CHRONOS_DISCOVER_TOKENS`.
- **Trading:** the money + execution keys in §3.1–3.3.
- **Pacing / AI:** `CHRONOS_API_JITTER_MS`, `CHRONOS_API_GAP_MULT`, `CHRONOS_DAILY_SPEND_CAP_USD`,
  `CHRONOS_AI_CALL_USD`, `OPENROUTER_API_KEY`, `CHRONOS_AGENT_MODEL`, `ANTHROPIC_API_KEY`.
- **Cloud / sync:** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CHRONOS_ALERT_WEBHOOK_URL`,
  `CHRONOS_ALERT_WEBHOOK_SECRET`, `CHRONOS_WEBHOOK_URL`, `CHRONOS_SYNC_*`.
- **Release / device:** `CHRONOS_RELEASE_BASE`, `CHRONOS_DEVICE_KEY`, `CHRONOS_RELEASE_*`.
- **Tooling-only:** `OUT_JSON`, `OUT_MD` (`tooling/lib/apex-compliance.mjs`), `GITHUB_TOKEN`, `GDRIVE_*`.

`lib/catalog.cjs` validates key formats with a read-only probe (for example Etherscan's 34 characters), and
`tooling/lib/check-env.mjs` reports `set`/`missing` by NAME only — nothing in this repo can echo a value.

Rules: `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS ⇒ server-side only (Supabase's own guidance); `SUPABASE_ANON_KEY`
is safe for browser use **only** with RLS on, and no browser bundle in this repo reads it; `*_WALLET_PRIVATE_KEY`
must never appear in the environment (the test harness deletes it defensively) — three such Secrets still exist in the
owner's shell and must be deleted and rotated if they ever left the keystore.

---

## 6. TypeScript / Deno rules (`server/functions`, `tooling/api`)

1. Every function module default-exports nothing but `Deno.serve(handler)`; shared helpers live in that function's
   `auth.ts` (`authentic`, `out`, `service`), never copy-pasted.
2. Request bodies are `unknown` until validated. `any` is allowed only at the parse boundary and must be narrowed
   before use (`decisions/index.ts`, `alerts/index.ts`).
3. `Record<string, RegExp>` (or an explicit shape check) guards any accepted key set — see `vault/index.ts` `SHAPES`.
4. Responses use the shared `out(status, body)` with an explicit status; never a bare `new Response`.
5. Imports pin versions (`npm:@supabase/supabase-js@2.45.4`), no floating `latest`.
6. **Verification limitation, stated honestly:** this cloud shell has no `deno` and no `tsc`, so `deno check` cannot
   be run here. Types are validated structurally (import resolution, `Deno.serve` presence, env names, shared helper
   use) by the API audit; a real type check must run where Deno is installed (`deno check server/functions/*/index.ts`).

---

## 7. The 100% enforcement loop (how "always" is made mechanical)

```
write         →  node tooling/openwork.mjs check                       # no interrupted work was left behind (§18)
       →  node tooling/lib/policy-consistency.mjs              # this file and the code agree
       →  node bin/chronos.cjs test            # one run list: test/manifest.cjs (every file on disk)
       →  node test/mutate.cjs "$PWD"          # all 313 planted bugs; exits 1 on ANY survivor or missing anchor
       →  node tooling/lib/test-validity.mjs ingest/chronos-console   # every test has a real assertion
       →  node --test test/waits.test.cjs      # every wait is bounded (bridge, exit, narrator)
       →  node bin/chronos.cjs docs --check    # docs match the code
       →  node bin/chronos.cjs release-check   # 16-step gate (hardcoded prices, vocabulary, open-work and ship-ready included)
       →  node bin/chronos.cjs seal --yes && node bin/chronos.cjs verify
```

Rules that make the loop real:
- **One run list.** `test/manifest.cjs` feeds `chronos test` and `npm test`; a file on disk not in the list, or listed
  twice, fails `test/strict.test.cjs`. (This closed a hole where 49 of 69 files never ran.)
- **The harness cannot lie.** It restores file modes, runs on a sealed 0444 tree, strips node's `NODE_TEST_CONTEXT`
  (which made a failing nested `node --test` exit 0), and exits non-zero on a survivor or a missing anchor.
- **Four files are meta-tests** (`wiring`, `releasegate`, `session`, `envkeys`) and cannot be killed by a source
  mutation; they are accepted only because each has been observed failing for a real defect.
- **Documents cannot drift from code.** `tooling/lib/policy-consistency.mjs` reads this file (the only policy
  document) and compares it against
  `execpolicy.cjs`, `config.cjs`, `apipace.cjs`, `envkeys.cjs`, `foresight.cjs`, `spend.cjs`, `policies.cjs` and
  `realized.cjs` in both directions (documented-but-unread and read-but-undocumented both fail), checks the version
  headings, refuses any tracked file holding a git conflict marker, and fails if a retired policy document returns
  or a second `POLICIES.md` appears (§11). It exits 1 on the first disagreement.
- **Honeycomb first** for any task with more than one action (multi-file change, multi-venue work, multi-gate
audit); single-file work goes direct. The rule is machine-readable in `org.json` `delegation_rules` (rule 5).
- **A version ships only with a profit-path note** (a version number with no measured profit path is not a release).
- **One change-set, one cycle:** see §7.5 — batch the reads and edits, one unlock/test/seal, docs in the change-set,
  one commit carrying its proof.

### 7.1 File contracts (merged from the feedback policy)

Every file created or edited carries a header stating **INPUT** (what it reads: files, env names only, chain data,
commands), **OUTPUT** (what it writes or emits: files, reports, alerts, transactions), **OWNER** (one role cell:
scout, router, auditor, hunter, ops, risk, stealth) and **REVIEWER** (a different cell). Venue and config files record
their verification proof inline (`venues.json` `source`). A file without a contract is unfinished.

### 7.2 Review routing (every output, no exceptions)

| Output | Owner | Reviewer | Review means |
|---|---|---|---|
| Scan/quote/indicator numbers | scout | auditor | re-run the command, compare figures |
| Route/venue wiring, code edits | router/ops | auditor + risk | tests green, `verify` clean, limits respected |
| Profit/risk claims | hunter | risk | receipts or it did not happen |
| Docs, reports, handoffs | any | auditor | `docs --check` clean, no secrets in text |
| Transactions (deploy, allowlist, payout) | ops | risk + owner YES | simulation first, caps checked, explicit approval |

A reviewer that cannot verify blocks the change: the output goes back to OWNER with the failing command output
attached. No silent fixes, no skipped checks.

### 7.3 Instant error loop

An error is resolved in the turn it appears, never queued for later. It is pasted with the exact command and full
output, never paraphrased. Fix the cause (wrong address, ABI or param first, code second, config last). Re-run the
same command — only its green counts as resolved. If sealed code moved: unlock → fix → `chronos test` →
`docs --check` → `seal --yes` → `verify` → commit, one cycle per change-set.

### 7.4 Progress audit after every prompt

Every prompt that changes the tree ends with a wave record in `tooling/org/waves/` stating, in order: what changed
(files, one line each), which capability that unlocked (a command that did not work before), what was discovered
(a measured fact, with the command that produced it), and the completeness delta (tests, policy rows, gates).
No record, no done.

### 7.5 Change-set speed rules

Batch every independent read and edit in one pass; one unlock covers the whole change-set (one test run, one seal);
generated docs (`README`, the `CHANGELOG` entry, `docs/`) are part of the change-set, not a follow-up; and the
change-set commits once, with its proof in the message — never "wire up later".

**Strategy reference:** [`docs/reference/POWER-48.md`](ingest/chronos-console/docs/reference/POWER-48.md) is the
standing long-game doctrine (how power behaves, for defence). The fail-closed rules above outrank any law in it, and
nothing in it licenses deceiving the owner, a user or a counterparty.

---

## 8. Profitability rules (measured, never assumed)

- A route counts only when **net after flash premium and gas** clears `max(MIN_NET_PROFIT_USD, FLOOR_GAS_MULT × gas)`.
  Gross is reported alongside net; a negative gross is never described as an opportunity.
- A quote of `0` is a failed quote, not a 100% edge: Curve/Ramses/RPC failures return `null` and the route is dropped.
- A venue is executable only when the deployed contract accepts the exact call (`legMode`), not when a router exists.
  Three owner signatures currently gate Camelot/Dromos: `setFactory(0x6EcCab422D763aC031210895C81787E87B43A652, true, 31)`,
  `setFactory(0x88a60ee77392577c355C0acb2A8d476D5a4EC03a, true, 0)`, `setV3Lookup(0x88a60ee77392577c355C0acb2A8d476D5a4EC03a, 1)`.
- Pools with a price and no depth are benched (6 h) and never quoted while benched; the bench survives a restart.
- Live sends are re-simulated against the floor immediately before signing; a revert or a gas estimate above
  `EXEC_MAX_GAS_UNITS` drops the trade (gas-burn elimination), and `MAX_DAILY_GAS_USD` caps the day.
- The contract enforces the same floor on-chain: `ChronosFlashArbV2` reverts unless
  `endBalance >= startBalance + fee + minProfit`, so a simulation that passes and a send that does not cannot diverge.

---

## 9. Modern practices adopted (researched 2026-11-29)

Sources: OWASP Webhook Security Cheat Sheet; Deno "Verifying webhook signatures"; Supabase "Securing Edge Functions"
and "Environment variables"; Svix webhook-security checklist.

| Practice | Where it is now |
|---|---|
| Verify the signature over the **raw bytes** before parsing | `auth.ts` reads `req.text()` then verifies `${ts}.${raw}` |
| Sign a **timestamp** and reject outside a window (replay defence) | 60 s window, `authentic()` |
| **Timing-safe** comparison for HMAC | `tooling/lib/webhooks.mjs` `timingSafeEqual` |
| Cap body size, reject early (413) | `authentic(req, maxBody)` |
| Service-role key server-side only; anon key only with RLS | `service()` in `auth.ts`; no anon key in any bundle |
| `verify_jwt = false` only when the function authenticates itself | all six (device signature) |
| One secret per webhook, rotated without downtime | `CHRONOS_ALERT_WEBHOOK_SECRET` (HMAC) + device key (own hook) |
| Deduplicate by **event id** | **missing** — inbound endpoints are reporting-only until it lands (§3.7) |
| Pin dependency versions | `npm:@supabase/supabase-js@2.45.4` |
| Idempotent, non-financial webhook handlers | `alerts` answers `{kept:false}` for everything it does not need |

---

## 10. Open owner actions (blocking, in priority order)

1. Sign the three allowlist calls above; then `chronos watch-allow` must exit 0.
2. `chronos set MAX_DAILY_DRAWDOWN_USD` (25 suggested) — DD is currently `MISSING`.
3. Raise the Alchemy plan or add `ARB_RPC_URL_2` (probe answered nothing in 8 s; public RPC fine).
4. Delete the three `*_WALLET_PRIVATE_KEY` Secrets; rotate those wallets if the keys ever left the keystore.
5. Nothing is pushed. `shared-chronos-2.9.21` is a local fast-forward; a GitHub merge needs the owner's YES and the
   exact target branch.

---

## 11. Consolidation record — one source of truth (2026-11-30)

Four documents restated these rules and drifted from them. Their unique content was merged here and the files were
deleted:

| Retired file | What was unique in it | Where it lives now |
|---|---|---|
| `tooling/org/POLICY-MATRIX.md` | honeycomb standing rule, parameter tables, cell reports | §2 (F7, parameters §3.1–3.7), §7 and the wave records |
| `ingest/chronos-console/docs/OPERATING-POLICIES.md` | enforcer mechanics (node stagger, burst exclusions, contract revert) | §2 RATE, §3.5, §7.1–7.3, §8 |
| `tooling/org/API-QUOTA-POLICY.md` | provider quota numbers and the one-path rule | §3.8 |
| `tooling/org/FEEDBACK-POLICY.md` | file I/O contract, review routing, error loop | §7.1–7.3 |

`tooling/chain-history/POLICIES.md` was never a policy: it is the 2026-11-27 old-block research record, renamed
`tooling/chain-history/FINDINGS-2026-11-27.md`. `tooling/lib/policy-consistency.mjs` now reads **this file only** and
fails if a retired path returns, if a second `POLICIES.md` is tracked, or if `tooling/org/README.md` stops pointing
here.

**Correction, same day.** A fresh-eyes review of the merge found fifteen invariants the first pass had dropped: the
contract's `endBalance` floor, the callback rule, the EIP-55 / fee-0 / no-ABI-reuse venue rules, F6's status
vocabulary and the engine-env/tool split, the shared-probe rule, the quota details (websockets, Transfers API, Get API
Usage, pooler, Vault storage) and the change-set batching rules. All are restored above (§2.1, §3.6, §3.8, §7.5, §8),
and `tooling/lib/policy-consistency.mjs` now asserts each one by phrase so a later edit cannot drop it silently.
Stale cell reports from the retired matrix are history, not policy; every other retired claim is enforced in code and
cited above.

---

## 12. The 48 laws, bound to rules and parameters

`docs/reference/POWER-48.md` is the text (laws 1–48, indexed by `lib/knowledge.cjs`). This table is the binding: every
law either governs a named policy row and knob, or is **refused** with the reason. A law never outranks a policy, and
the laws that would need deception are refused rather than softened.

| Law | Bound to | Rule / knob |
|---|---|---|
| 1 | N8 | owner-only signatures; `chronos watch-allow` names the call |
| 2 | PROV, F6 | `venues.json` source; `chronos connections` |
| 3 | N1, LOG | edge stays out of logs and webhooks; redaction on the way out |
| 4 | N4 | names only; `chronos logs` redacts every line |
| 5 | TEST, INT | mutation harness; `SEAL.json` |
| 6 | PROFIT | `MIN_NET_PROFIT_USD`, `SCAN_TOPK` |
| 7 | PROV, RATE | Multicall3 batching; every source recorded |
| 8 | G1, LIVE | `CHRONOS_MODE=shadow` is the arena before any send |
| 9 | TEST | `node test/mutate.cjs` (313 mutants) |
| 10 | BENCH | `DEPTH_BENCH_HOURS`, `DEAD_LOSS_PCT` |
| 11 | PROFIT | `FLOOR_GAS_MULT`, `MIN_NET_PROFIT_USD` |
| 12 | DD, §10 | `MAX_DAILY_DRAWDOWN_USD`; gaps published, not smoothed |
| 13 | N8, F1 | owner actions carry the exact call and its payoff |
| 14 | F1 | `CHRONOS_FORESIGHT_STEPS` 10 |
| 15 | TEST | a guard test for every fixed defect |
| 16 | WAIT | bounded waits; no forced scan |
| 17 | RATE | node and venue rotation; the risk caps never move |
| 18 | F7 | `dispatch-all`; wave records |
| 19 | F6, PROV | per-connection kind; per-venue provenance |
| 20 | RATE, LIVE | multi-node, multi-lender, no single dependency |
| 21 | refused | making the owner feel small would break the honesty rule |
| 22 | DD | a drawdown breach returns to shadow for the day |
| 23 | PROFIT, SLIP | one strategy; `SCREEN_SIZE_USD`, `MAX_SLIPPAGE_BPS` |
| 24 | N8, §7.2 | review routing respects the owner's constraints |
| 25 | INT | versioned milestones behind `SEAL.json` |
| 26 | N7, CUST | treasury manual; the console never holds funds |
| 27 | refused | manufactured belief is not a metric |
| 28 | TEST, BROWSER | release gate; real-browser signing tests |
| 29 | F1 | ten steps; `DEADLINE_SECONDS` |
| 30 | ENV, §7.4 | one command; the proof stays in the wave record |
| 31 | N8, §7.2 | vetted options with trade-offs; the owner chooses |
| 32 | PROFIT | roadmap tied to measured milestones |
| 33 | F1, GAS | find the bottleneck; `GAS_CEILING_GWEI` |
| 34 | INT, LOG | sealed code; every log read |
| 35 | WAIT, DEADLINE_SECONDS | wait for the block; `DEADLINE_SECONDS` |
| 36 | BENCH | quote-only venues stay unapproved |
| 37 | LOG, §7.4 | dashboard, report, receipts |
| 38 | S0, N4 | venue rules and the law outrank cleverness |
| 39 | refused | provoking people; the engine stays deterministic |
| 40 | N1 | no unaudited yield, no free RPC that bills invisibly |
| 41 | INT, PROV | own contract and architecture |
| 42 | PROV | the factory allowlist is the root dependency |
| 43 | F1, §7.2 | reports explain the rejection, not just the verdict |
| 44 | TEST | reproduce the failure before fixing it |
| 45 | TEST, §7.5 | one change-set per unlock-test-seal cycle |
| 46 | N1, §10 | the gap list ships with the release |
| 47 | DD, PROFIT | stop at verified profit; no overreach |
| 48 | INT, §7.5 | small modules, one source of truth |

## 13. What this is, what every change must state, and the lanes parameter (2026-11-30)

**What we are building.** A flash-loan arbitrage console for Arbitrum One whose value is not any single trade but the
proof chain around one: a scan that quotes every executable pool at one block, a risk layer that blocks what cannot be
paid for, a contract that reverts rather than lose, a device-signed record of what happened, and a release gate that
refuses to ship a change it cannot prove. The trade is the output; the engineered certainty is the product.

**Why we are building it.** The visible streams are already at gas-cost equilibrium — measured 2026-11-30: median kept
$0.02 per landed arbitrage, $0.22 per liquidation. The durable advantage is seeing what oracle-gated scanners cannot
value (`chronos frontier`: 15 pools / $39.4M outside Aave's 20-token universe, sUSDai at −29 bps to NAV), and executing
it with a cost structure and risk rules competitors will not copy.

**GAIN — every change-set states what it gained.** Numbers where a number exists: time, money, coverage, or a failure it
can no longer hide. A change with no stated gain is not finished; `HANDOFF.md` and every `tooling/org/waves/*.md` carry
that statement. This is the rule that makes "do everything, every prompt" measurable instead of rhetorical.

**AUTOSEAL — the change-set closure runs staggered, not on a memory tick.** `chronos autoseal` seals, runs the gate
(cached when inputs are unchanged) and commits **tracked files only**; untracked archives, scratch dirs and probe output
are named and left out, a red gate commits nothing, a merge conflict blocks, a lock makes two runs impossible, and a
run waits `CHRONOS_AUTOSEAL_IDLE_SEC` so it never seals half an edit. Dry run unless `--commit`; pushing needs
`CHRONOS_AUTOPUSH=on` **and** `GITHUB_TOKEN`, and the missing one is reported as a reason rather than retried.

**LANES — work is split and run at once where the machine allows it.** `CHRONOS_TEST_CONCURRENCY` (1–4, default the
machine's cores) sets how many isolated test files run together. Wall-clock cannot fall below `work /
min(cores, 4)`; the console reports the measured number instead of claiming a multiple. Measured: 253 s serial → 129 s
at 2 lanes on a 2-core VM; the same switch gives four on a 4-core machine.

## 14. The standing progress report (every prompt, from 2026-11-30)

Every reply ends with the same four blocks, in this order, so progress is a running number rather than a feeling.

1. **PROGRESS** — roadmap weight met out of 10 (the version map's milestones, each proven by live data), plus the
   blocker count closed / open, and the delta since the previous prompt.
2. **NEXT BEST MOVES** — at most five, ranked by value ÷ time, each with the exact command or one action. This is the
   "max effective suggestion" list: no more than five, never a vague direction.
3. **EFFECTIVENESS** — three factors, each labelled measured or estimated, never mixed: detection (share of real swaps
   in the watched pools the trigger sees), executable (share of enumerated cycles the contract can actually trade),
   capture (share of executable opportunities acted on before a competitor). The product is the overall projection.
4. **EFFICIENCY** — the cost side: CU per scan and per month, scans the month buys, latency against the 250 ms block,
   and the resulting cost per opportunity. Only numbers that were measured, or arithmetic over measured numbers.

A projection is stated as a range with its basis, and it is never reported as a result. When a factor is unmeasured,
the line says so instead of guessing.

## 15. No digression, and what each milestone actually needs (2026-11-30)

**No digression.** Work is done only against the ten milestones in the version map. A request that does not move one of
them is answered, not built. A milestone is claimed only when its "proven by" evidence exists on chain or in receipts —
never because code exists. When a claim is found wrong (the V2 fee direction, 2026-11-30), the retraction ships in the
same turn as the correction, and the version that carried the wrong claim is named.

**The parameters each milestone needs, and who sets them.** Owner settings are set on the phone with `chronos set`
(never in chat); secrets only through the hidden prompt or the portal.

| milestone | parameters that gate it | set by |
| --- | --- | --- |
| 3.0 contract v2 live | `CHRONOS_FLASH_ARB_ADDRESS`; allowlists (factories, `v3Lookup`, routers) | owner signs |
| 7.0 shadow → LIVE | `MAX_DAILY_DRAWDOWN_USD` (25), `MIN_NET_PROFIT_USD`, `GAS_CEILING_GWEI`, `MIN_PROFIT_CAPTURE_BPS`, executor operator + gas | owner + executor |
| 8.0 first verified profit | `PAYOUT_WALLET_ADDRESS`, `TAX_RESERVE_VAULT` (30% reserve), receipts from `chronos verify-real` | owner |
| 9.0 30 days net positive | `CHRONOS_DAILY_SPEND_CAP_USD`, watchdog on, alerts webhook set | owner |
| 10.0 scale | independent audit report, then more venues/assets one allowlist at a time | owner buys audit |

Nothing in this table can be reached by code alone, and no parameter above is a substitute for the evidence column.

**Logs are read by an agent, not by hope.** Every 30 minutes the VP pass reads the engine's narration and incidents
(`data/live/narration.jsonl`, `incidents.json`), the daemon's ring log and the portal rows, and writes one finding per
run into `data/live/narration.jsonl` — including "nothing to report", so silence is evidence too. A finding that repeats
three runs is escalated to a permanent entry here. The portal (Supabase) is checked on the same cadence: engine
heartbeats, mode events and failed syncs; a queue that has not flushed in 10 minutes is an incident, not a statistic.

## 16 — Spend actions like money (standing, owner-set 2026-11-30T11:50Z)

Every action must earn its place. This is not a style preference; it is how the work gets finished.

- **One reply carries one unit of work.** Read, edit, verify and ship in the same turn wherever the results do not
  depend on each other. A round trip spent asking permission for a routine step is a round trip not spent shipping.
- **Batch by dependency, not by topic.** Every independent read, search and edit goes out together; only a result
  that genuinely changes the next call may force a second one.
- **A chain counts as one action.** `docs → test → seal → release-check → build → publish → push` is a single
  deliberate operation, not seven.
- **Never re-verify something unchanged.** A passing check on a file that has not moved since is spent budget.
- **Never guess to save a call.** A wrong edit costs more than the read that prevents it; the saving is in batching,
  not in skipping evidence.
- **Report only what the tools showed.** Hashes, exit codes, counts. "Probably fine" is not a result.
- **A failure is reported the moment it is seen**, with the real output, in the same turn — never summarised into a
  success that was not observed.

## 17 — The floor is arithmetic, not optimism (owner-set 2026-11-30T12:45Z; floor lowered 2026-12-14 on the owner's approval of the Dec 14 race study)

A route that clears `MIN_NET_PROFIT_USD` must also clear the money it spends before it earns anything:

- **Flash premium and gas are subtracted before the floor is compared.** The engine's net is gross − premium − gas
  (`lib/engine.cjs`): 5 bps of the borrowed size on Aave, read live, or 0 from Balancer, Morpho or Uniswap V4; gas at
  `GAS_UNITS_ASSUMED` (or the measured units) × the gas price the trade would pay, capped by `GAS_CEILING_GWEI`.
- **The floor itself still pays one whole send's gas at the ceiling.** 900k units at 0.05 gwei is about 0.075 USDC at
  1,660 USDC/ETH, so the setup wizard offers **0.10 USDC**, and `FLOOR_GAS_MULT` (default 1.5) raises the floor on a
  route whose own gas is higher.
- **Why 0.10 and not 0.75 (2026-12-14).** On Arbitrum blocks of 14 Dec, the median winning arbitrage grossed $0.04;
  56 of 136 traced wins cleared $0.10 and 5 cleared $0.75. A 0.75 floor skipped almost every trade that is being won.
- **The floor cannot be so high the engine never trades**: it stays under 5% of `SCREEN_SIZE_USD`.
- **Measured, not guessed.** `test/params_floor.test.cjs` asserts these properties against the values in
  `lib/catalog.cjs`, so changing a suggestion without doing the arithmetic fails the suite.
- **Sizes are chosen after the floor.** `SIZE_LADDER_USD` picks the size that maximises net *after* those two costs.

## 18 — Interrupted work is debt, not cancellation (owner-set 2026-12-03)

**The rule.** A prompt that stops work does not cancel it. Whatever was interrupted becomes an **open item** in
`OPEN-WORK.json`, and it **outranks** the next prompt. The next prompt is *input* to finishing the open item — a
constraint, a correction, a new detail — never a replacement for it.

**Words (VOCABULARY.md governs them).**

- **interrupted** — work in progress when a turn ends early, whether the owner stopped it, a command failed or a tool
  limit was hit.
- **accepted (a prompt)** — accepted only when all four have happened, in order: the ledger was read; every open item was
  advanced or closed; the new prompt was folded into the item's `next` where it changes it; the reply states what was
  closed and what stays open.
- **finished** — closed with `--proof`: the command output that shows it. Closing without proof is refused by the tool.

**Procedure — every prompt, no exceptions.**

1. **Read the ledger first:** `node tooling/openwork.mjs list`, before any new work.
2. **Reconcile:** for each open item, does this prompt change it, narrow it or complete it? Fold it in, then continue it.
3. **One new item per prompt.** If the prompt implies more, the surplus becomes the same item's next action — parallel
   open work is how items get lost.
4. **Interrupting again is allowed; forgetting is not.** A second interruption adds a progress note and keeps the item
   open; it never silently disappears.
5. **Finish, then close with proof:** `node tooling/openwork.mjs done <id> --proof "<command output>"`.
6. **The reply ends with the ledger state** — open items and their next action. A reply that does not say what stays
   open is not an accepted prompt.

**Enforcer.** `node tooling/openwork.mjs check` exits 1 on any of: an open item with no `next` (it cannot be resumed), a
closed item with no `proof` (closing is not finishing), or an open item older than 24 h with no progress note. It runs in
the enforcement loop above, before `chronos test`, so a release cannot ship over an abandoned change-set.

**Why this is a rule and not a preference.** Twice in this project a change-set was interrupted mid-flight — the
vocabulary test and the stage/step numbering fix — and the next prompt started something else, so both sat unfinished
while the tree kept moving. The ledger makes that state visible, and `check` makes it expensive.

## 19 — Triggers: every check has a moment (owner-set 2026-12-03)

A check that exists without a trigger is a check that never runs. `tooling/triggers.mjs` is the only moment table, and
`AGENTS.md` is the contract any agent reads at prompt start. There is no moment without a trigger, and no trigger that
names anything except a real command.

| Moment | Fires | Blocking checks, in order |
|---|---|---|
| `prompt` | the instant a prompt is accepted, before new work | ledger · open-work check · vocabulary · docs |
| `last-edit` | after the final edit of a change-set | syntax · vocabulary · docs |
| `seal` | before `chronos seal --yes` | syntax · vocabulary · docs · suite |
| `commit` | before every commit | vocabulary · docs · open-work |
| `push` | before every push | fresh gate (15 steps) |
| `publish` | before an archive a device can install | fresh gate · rehearse |
| `deploy` | before any on-chain action | fresh gate · contract probe · owner YES |
| `merge` | on every merge | syntax · vocabulary · docs · suite |
| `update` | on a device, after extraction | seal verify |

**How "100% of the time" is made mechanical, not rhetorical.**

1. **Two new blocking gate steps.** `vocabulary` and `openwork` are steps in `lib/releasegate.cjs`, so a release cannot
   be packaged while a defined word has drifted or an interrupted item is unclosed. Neither step is ever cached: a stale
   pass cannot ride between two gates.
2. **The trigger script refuses to lie.** `run` exits 1 if `CHRONOS_VOCAB_STRICT` is not `on`, and stops at the first
   failing check, naming it.
3. **`AGENTS.md`** carries the six-step per-prompt sequence, so the contract is read before work rather than remembered.

### 19.1 Parameters

| Name | Default | Meaning |
|---|---|---|
| `CHRONOS_VOCAB_STRICT` | `on` | `off` is permitted only for diagnosis and is itself reported as a violation |
| `OPENWORK_STALE_HOURS` | `24` | an open item with no progress note after this is stale |
| `HONEYCOMB_MIN_FILES` | `6` | a change-set touching more files than this must be split |
| `HONEYCOMB_MIN_PARTS` | `2` | two or more independent parts always means split |
| `CHRONOS_GATE_CACHE` | `on` | `off` forces every gate step to re-run |

### 19.2 Which test fires when

| Test file | Its moment |
|---|---|
| `test/vocabulary.test.cjs` | every gate, every suite run, and the `prompt`/`last-edit`/`seal`/`commit`/`merge` triggers |
| `test/pack-exclusions.test.cjs` | every suite run; it guards what may travel in an archive |
| `test/docs.test.cjs`, `docs --check` | every gate and every trigger that can change a document |
| `test/mutate.cjs` (planted bugs) | every gate: a survivor means a guard stopped guarding |
| `tooling/openwork.mjs check` | every prompt, every commit, every gate |
| `test/openwork.test.cjs` | every `chronos test` and `npm test`, so the ledger check is part of the suite and cannot be skipped by not calling the trigger. A **repository checkout** with no `OPEN-WORK.json` or no `tooling/openwork.mjs` **fails**: a deleted ledger is a deleted record of unfinished work. Only a genuine **installed copy** (no repository above the console folder) skips, naming the path it looked for. The gate's `openwork` step applies the same distinction. |

### 19.3 The honeycomb rule: when the work is too much

`node tooling/triggers.mjs escalate --files <n> --parts <n>` decides, not judgement. Above `HONEYCOMB_MIN_FILES` or at
`HONEYCOMB_MIN_PARTS` independent parts, the change-set is split: **one cell per independent part, no two cells on the
same file**, each cell returns a report, and the main agent reconciles, gates and pushes. At most six cells at once.
A single-file change is never split. Splitting is by dependency, never by topic: two parts that must touch the same file
are one part.

## 20 — Pinnacle money words and shipReady (owner-set 2026-12-04)

Six words were added to `VOCABULARY.md` (§21–§26) so that money handling has one meaning per word and no quiet default:
`settled`, `reconciled`, `drawdown`, `failLoud`, `unresolved`, `shipReady`. Each names the code that produces it and the
check that refuses a violation.

| Word | Produced by | Enforced by |
|---|---|---|
| settled | `lib/realized.cjs` — receipt status and block | `test/vocabulary.test.cjs` |
| reconciled | `lib/realized.cjs` — receipt event and gas; `lib/vpaudit.cjs` | `test/vocabulary.test.cjs` |
| drawdown | `lib/mode.cjs`, the DD row in `lib/policies.cjs` | mode demotion and the suite |
| failLoud | `lib/config.cjs`, `bin/chronos.cjs` exit 78, `lib/strict.cjs` | the `settings` gate step and the suite |
| unresolved | `lib/resolver.cjs`, `OPEN-WORK.json` | `openwork` and `ship-ready` gate steps |
| shipReady | `lib/shipready.cjs` | the `ship-ready` gate step |

**Rules.**

1. **A money path never substitutes a value.** It refuses, names the exact fix and exits non-zero (§24). A `catch` that
   returns `0`, `null` or a default on a money path is a defect, not resilience.
2. **A realized figure is printed only from a receipt** (§21–§22). A simulation is `netExpected`; it is never called
   realized, settled or reconciled.
3. **`ready` is a claim, not a mood.** `shipReady` is true only when the four proofs in §26 were re-run at this commit
   and none failed. The gate step `ship-ready` decides, and it is never cached: an inherited pass is not a proof.
4. **Known gaps stop the release.** An open ledger item marked `blocking`, or any item marked `unresolved`, makes
   `shipReady` false and also fails the `openwork` step. Marking work blocking is how a known gap blocks a release
   instead of riding along unmentioned.
5. **The suite owns the proof.** `test/shipready.test.cjs` fails for each way a tree can look finished and not be;
   `test/vocabulary.test.cjs` pins the words to their call sites. A reviewer's memory is not an input.

The thresholds are deliberately constants, not settings: zero unresolved items, zero blocking items, and the markers
`TODO`, `FIXME`, `XXX`, `HACK`. A configurable allowance would be a supported way to ship with unresolved work, which is
the thing §26 exists to refuse.

## 21 — Every prompt is planned in time (owner-set 2026-12-04)

Every prompt starts with a plan, and the plan has an order that is not a preference. `tooling/plan.mjs` reads the ledger
and prints it; the `prompt` trigger runs `plan check` before anything else, so an unplannable change-set is refused at
the moment it is accepted.

**The order.** Dependencies first — a task starts only after the tasks it depends on are closed. Among the tasks that
are ready, the **longest** starts first and the **shortest** finishes last. The tail of a change-set is small edits, not a
half-finished rewrite, and no long task is left to the end where it is most likely to be interrupted.

**The estimate.** Every open ledger item carries `estimateMin`: a positive whole number of minutes. An item without one
is refused by `plan check`, because a task with no time cannot be ordered against another. An estimate that turns out
wrong is corrected with a progress note; it is never quietly ignored.

**No doubling down.** Work already committed is not redone, and an item already in the ledger is not opened a second time
to work around its dependencies. If new evidence changes an item, the item is narrowed with a progress note and its new
`next` — it is not duplicated. Rework is allowed only when a check proves the earlier work wrong, and then the failed
check output is the proof attached to the correction.

**Chronological means dependency order, not arrival order.** A prompt that arrives while a longer item is open does not
outrank it: the ledger item outranks new work (§18), and the plan puts it in its dependency position.

**The tool is the only implementation.** `plan.mjs` owns ordering and refuses; `test/plan.test.cjs` pins the order and
each refusal; the `prompt` trigger names it. No second script may re-order the ledger.

**Enterprise requirements.** `ENTERPRISE.md` is the checklist of what this tool must be able to prove, with the evidence
for each row and the gaps stated. `test/enterprise.test.cjs` fails if an evidence path disappears or a release-gate step
is unclaimed, so the checklist cannot drift into aspiration.

---

## 22 — Tiers: every file has a blast radius, and work starts at the top (owner-set 2026-12-05)

A file's tier is decided by what a defect in it can do, not by how often it is edited.

**The map is code, not a list in this section.** `tooling/lib/tiers.mjs` holds the ordered rules, classifies every
tracked file, and is a step of the commit gate: an unclassified file, a rule that matches nothing, or an empty tier
stops the commit. `node tooling/lib/tiers.mjs --tier T0` prints the current members (32 T0 · 195 T1 · 195 T2 · 154 T3
on 2026-12-05). The table below is what each tier means, not the roster.

| Tier | What belongs here | The rule |
|---|---|---|
| **T0 — money and chain** | `contract/`, `contracts/`, `cloud/`, `deploy/`, the money libraries (`executor`, `kms`, `keystore`, `deploy`, `realized`, `policies`, `spend`, `payout`, `safety`, `balances`, `record`, `execpolicy`, `mode`), `tui/keys.cjs`, `bin/chronos.cjs`, `server/schema.sql`, the contract ABI | A defect can move money, sign something or change what the chain does. Never waived. A change needs a test that fails without it, and a live or local-chain proof. |
| **T1 — truth and gates** | `lib/milestones.cjs`, `lib/realcheck.cjs`, `lib/grants.cjs`, `lib/capabilities.cjs`, `tooling/openwork.mjs`, `tooling/plan.mjs`, `lib/docs.cjs`, `SEAL.json`, this file | A defect makes the console state a false fact (a pass, a done, a location). Never waived while a claim depends on it. |
| **T2 — data and integrations** | `lib/oneinch.cjs`, `lib/providers.cjs`, `lib/research.cjs`, `lib/sync.cjs`, `lib/catalog.cjs`, `web/`, `site/` | A defect loses data or a feature; the console keeps running truthfully. |
| **T3 — presentation** | documentation prose, styling, copy | A defect makes the truth harder to read. |

- **Order.** Work the highest tier that carries an open defect. A T0 or T1 defect outranks every T2 or T3 task even when
the prompt asked for the T2 or T3 one: the prompt is input, not an override (§18).
- **Naming.** Every ledger item and every wave record names the tier and the files it touches. A file that fits no tier
is a gap to record, not a default.
- **The tier cannot be argued down.** A change to a T3 file that could alter a T0 or T1 fact (a generated doc, a copied
figure, an example command) is a T1 change for review purposes.

## 23 — Evidence before words (owner-set 2026-12-05)

Never guess about this system. A guess that would change a file is researched first, and the research lands in the
change-set.

- **Destination first.** Every prompt names the road step it serves, from `lib/milestones.cjs` (eight milestones), and the
tier of each area it touches (§22). A prompt that serves no step and no ledger item is asked about, not invented into.
- **No memory as evidence.** A claim about the system's state comes from a command output, a chain read or a file read in
this turn; otherwise it is written as unknown. The stale "seven steps" in `LAUNCH-PROMPT.md` and `MAINNET-STATE.md` is the
worked example: the console prints six, and only re-reading the output showed it.
- **Vendor and API claims carry a source line** (`docs/vendor/…` with the URL and date) or a live probe result with its
timestamp, never an impression.
- **A plan names its falsifier:** the observation that would prove the plan wrong, stated before the work starts.
- **Unknown is a word.** "not run", "unmeasured" and "unknown" are reported as themselves (§7, VOCABULARY §25). They are
never smoothed into an estimate.

## 24 — Nothing is swallowed (owner-set 2026-12-05)

- **No empty catch, no silent continuation.** An error is either refused outward (`failLoud`, VOCABULARY §24) or recorded
with a reason (`noteSuppressed`). A money path never catches and continues (§7.3).
- **No blocker is removed by redefining it.** Every blocker carries an owner, an `estimateMin` and a `next` in
`OPEN-WORK.json`, and `tooling/plan.mjs` prints it on every prompt (§18, §21). "No blockers" is not a state this console
can report; "no unnamed blocker" is, and that is what the gate checks.
- **A check that could not run is "not run"**, never a pass, and it is printed beside the passes with its reason (§7).
- **Every failing check is resolved in the turn it appears**, with its exact output attached (§7.3) — or it becomes a
ledger item in the same turn, with its estimate. There is no third outcome.

## 25 — Route before you report (owner-set 2026-12-05)

A blocker is a claim about the world, and it is the last thing tried, never the first thing said. "It needs the owner" is
a conclusion that has to be paid for, in this order:

1. **Read the failing claim against its own source.** Quote the message, then check it against the vendor's words or the
code path. Two real checks failed on 2026-12-05 saying things the products do not do: Etherscan's free plan does not cover
Base, and Alchemy's 429 was a spent month, not a burst. Both were defects in the check, not in the owner.
2. **Try the second route in the same turn.** Another transport, another provider, another node, a derived value instead
of a typed one. Base is now measured over `BASE_RPC_URL`/`mainnet.base.org` with no key; the executor address is read
from this device's keystore instead of being typed into `.env` (`chronos executor address --save`).
3. **Record the route's output.** The commit, the ledger note and the reply carry the command and what it printed. A route
without its output is a plan, not a fact.
4. **Then, and only then, name what is left.** It must be the exact action no program on this machine can perform: a key
that must not exist here, a billing state, a physical device, another account's data. The ledger `route` field says so,
and `tooling/openwork.mjs check` refuses an open item that has none (§24).

Head shots, not grazes: a failing check is fixed in the same turn with its output attached, or it becomes an item with an
estimate **and** a route. There is no third outcome, and "blocked on you" is not a category until 1–3 are done.

## 26 — A change-set ends finished (owner-set 2026-12-05)

- **Nothing is left half.** Work is done when it is committed and pushed, or when the ledger item says what is missing
with its estimate and its route. A file edited and a suite unrun is a claim waiting to be false.
- **No weakening to pass.** A check is never made to pass by deleting an assertion, skipping a test or loosening a
sentence. When the claim itself was wrong, the claim changes and the proof follows it (§25.1).
- **Every turn answers "where are we now":** the milestone, the evidence, and the next action. A turn that cannot answer
did not look.
- **Speed is a parameter, not an excuse.** Order is dependency, then longest, then fastest to verify (§21). A gate is
never skipped for speed; a slow gate runs once, on the final tree.

## 27 — Every endpoint is measured, then listed (owner-set 2026-12-05)

A fallback is a fact about an endpoint, not a hope about one. Every entry in `lib/networks.cjs` (`PUBLIC_RPCS`) was called
from this repository's host on 2026-12-05, and what it answered is recorded beside it — including the endpoints that
refused, in their own words. `chronos verify-real` (`public-fallbacks`) re-asks each one later and fails if it stops
answering, starts refusing the range Chronos asks for, or answers another chain.

| chain | endpoint | head / eth_call | eth_getLogs (address-filtered) | what it said |
| --- | --- | --- | --- | --- |
| 42161 | `arb1.arbitrum.io/rpc` | answers | 10,000 blocks | caps an answer at 10,000 logs ("logs matched by query exceeds limit of 10000") |
| 42161 | `arbitrum-one.publicnode.com` | answers | 100 blocks | over ~100 blocks: -32602 "Archive requests require a personal token"; unfiltered: -32701 |
| 42161 | `arbitrum.drpc.org` | answers | 100 blocks | "ranges over 100 blocks are not supported on free plan" |
| 42161 | `arbitrum.llamarpc.com` | no | — | connection closed (TLS) from this host; kept as the last try, failure named |
| 42161 | `rpc.ankr.com/arbitrum` | no | — | -32000 "You must authenticate your request with an API key" |
| 8453 | `mainnet.base.org` | answers | 100 blocks | bursts: -32011 "request limit reached" |
| 8453 | `base-rpc.publicnode.com` | answers | 10,000 blocks | unfiltered logs: -32701 (an address is required) |
| 42161/8453 | `arbitrum.blockscout.com`, `base.blockscout.com` | index only, no `eth_call` | — | HTTP 403 Cloudflare "Just a moment..." on every `/api/v2` path, from curl and Node fetch |
| 42161/8453 | `api.blockscout.com/{chain_id}` | index only | — | HTTP 402 "Proceed with API key or make a X402 payment" without a key |

Rules that follow from the table:

1. **Alchemy (or whatever node you set) is primary.** The keyless list is only read after the endpoint before it refuses,
in table order — never in parallel, never as a replacement for what you pay for.
2. **The reader chunks to each endpoint's own width.** A 100-block endpoint is asked in 100-block ranges; it is not asked
for 10,000 and then called broken when it refuses.
3. **A refusal is carried, not converted.** The name, the status and the vendor's message go into the log line, the
report and the error; an endpoint that fails is named beside the one that answered.
4. **No endpoint is listed before it was measured.** OP Mainnet has no measured keyless fallback, so it lists none —
an untested url in a failover list is a guess wearing a table's clothes.
5. **Blockscout is an index, not a node.** It can witness a head, a contract and a balance (with a key, on a paid plan for
Base); it has no `eth_call`, so it never carries a read that needs one, and a 402 or a Cloudflare 403 is reported as such.
