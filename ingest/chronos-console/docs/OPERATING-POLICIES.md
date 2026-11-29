# Chronos operating policies (enforced, not advisory)

These are the rules that prevent future errors. Each one names the code that
enforces it, so an audit can verify it instead of trusting this file.

## 1. Secrets: names only, never values

- Every secret lives in `.env` (mode `0600`) or Settings → Project settings →
  Secrets. `lib/policies.cjs` S0 fails the run when `.env` is group/world-readable.
- No secret is ever printed, logged, emailed, or synced. `lib/safety.cjs`
  `redact()` scrubs values before any log, journal, webhook, or email line.
- `lib/catalog.cjs` validates key formats (e.g. Etherscan 34 chars) with a
  read-only probe; `tooling/lib/check-env.mjs` reports `set`/`missing` by NAME
  only. Nothing in this repo can echo a value.

## 2. Rate limits: compress, batch, offset (all providers)

- RPC: `lib/batch.cjs` packs hundreds of `eth_call`s into one Multicall3
  `aggregate3` per block; `lib/nodepool.cjs` staggers scans across every node you
  set and paces each metered plan inside its own budget (`lib/providers.cjs`
  `minScanInterval`). A `429`/`402`/limit error cools that node and the same scan
  retries at once on the next node — never a failed scan.
- REST: `lib/apipace.cjs` is the single pacer for Etherscan (350 ms ≈ 3/s),
  Blockscout (220 ms ≈ 5/s), OpenRouter (1 s, advisory only) and Supabase
  ingest. Identical in-flight requests share one response (compress); rows queue
  and flush together (batch); per-host gaps plus jitter stagger parallel callers
  (offset); HTTP 429 / Retry-After cools that host for all callers.
- Costs that are not published are never invented: Alchemy/QuickNode have no
  pacing row (`planOf` stays null) so burst mode excludes them as billing-unknown
  unless `CHRONOS_BURST_NODES=all`.

## 3. Fail-closed money rules

- `lib/config.cjs` refuses to start when any of `MIN_NET_PROFIT_USD`,
  `MAX_SLIPPAGE_BPS`, `GAS_CEILING_GWEI`, `GAS_UNITS_ASSUMED`, `SCREEN_SIZE_USD`,
  `SCAN_TOPK`, `OPT_REFINE_ITERS`, `MIN_PROFIT_CAPTURE_BPS`,
  `SLIPPAGE_PROBE_USD`, `DEADLINE_SECONDS`, `SIZE_LADDER_USD` is missing or
  non-numeric. No hidden defaults for money or risk.
- `lib/execpolicy.cjs` bounds every live-send knob (`EXEC_TIP_SHARE_BPS`,
  `EXEC_MAX_GAS_UNITS`, `MAX_DAILY_GAS_USD`, `MAX_CONSECUTIVE_REVERTS`,
  `EXEC_MIN_SENDS`, promotion thresholds). Out-of-range values fall back to the
  default and are reported as problems.
- `CHRONOS_MODE=shadow` never sends. `auto` sends only after the promotion rules
  (shadow wins, win rate) are met, and every send is re-simulated against the
  floor first. `contracts/v2/ChronosFlashArbV2.sol` reverts unless
  `endBalance >= startBalance + fee + minProfit`.

## 4. No mock data, no invented numbers

- Policy P0 (`lib/policies.cjs`): every figure comes from the chain; a failed
  quote is dropped, never guessed. Research files distinguish `measured-local`
  (our own block window) from `published-study` (cited paper/docs) —
  `tooling/schema/competitor-gaps.json`.

## 5. Provenance for every venue and contract

- `venues.json` records the source of every factory/router/quoter; the scanner
  re-checks `factory()` / `feeAmountTickSpacing` on-chain at startup and disables
  any venue that fails. Quote-only venues (Algebra, Camelot V2, Curve) are priced
  for indicators but never approved, because the contract has no adapter.
- The V2 contract (`contract/ChronosFlashArbV2.sol`) accepts a pool only when
  its factory is allowlisted AND that factory confirms the exact pool for the
  token pair (and fee / tick spacing / coin indexes). Callbacks are accepted only
  from the pool being swapped, for at most the amount in.

## 7. Foresight: 10 steps ahead, truthful, easiest, pre-resolved, fastest-safe

- Enforced by `lib/foresight.cjs` + `lib/policies.cjs` F1–F5 (shown in `chronos doctor`, evaluated every daemon loop; `FAIL`/`BLOCKING` surfaces in health).
- F1 ten-ahead: `plan10()` expands every prompt to 10 ordered steps (restate, unknowns, truth-check, preflight, compress/batch/offset, read-only step, verify, one-command ease pass, file receipt, next bottleneck).
- F2 never lie: unknowns are said, never guessed (P0 + truth gate); secrets redacted via `lib/safety.cjs`; params `CHRONOS_TRUTH_STRICT=on`.
- F3 easiest: every answer ends with one copy-paste command + short only-you list (`CHRONOS_EASE_ONE_CMD=on`).
- F4 pre-resolve: `preflight()` checks integrity, `.env` 0600, RPC presence, money settings, `lib/apipace.cjs` pacing before work (`CHRONOS_PREFLIGHT=on`).
- F5 fastest-safe: parallel read-only first, bounded waits, fail-closed; sends only via LIVE rules. Fixed `CHRONOS_FORESIGHT_STEPS=10`.
- F6 connection sweep: `probeConnections()` makes one real read-only request per connection (bounded 6 s, paced by `lib/apipace.cjs`) instead of trusting a list, and `sweep()` merges that snapshot with the `set`/`missing` NAME check. Results are `ok · unverified · invalid · refused · no-key · unreachable · timeout · not-probeable`; a value never enters a result or the cache (`data/connections.json`, mode 0600). Run it with `chronos connections`; F6 reads the snapshot and stays `CHECK` until a probe is under 24 h old.
- Two kinds, never conflated: **engine-env** (alchemy, etherscan, supabase, googledrive, anthropic, openrouter, gemini, oneinch, bykaranteli) is what the engine reads from `.env`/Secrets — a healthy assistant OAuth connection to the same vendor does not satisfy it. **tool** (github, gmail, uniswap) belongs to the assistant only and never reaches the engine.
- F7 specialist delegation: `delegate(prompt)` routes large asks to one of the 7 org roles (`tooling/org/org.json`: scout, router, risk, hunter, auditor, ops, stealth). Every specialist gets terminal + web and the same five rules as the VP: read-only unless the owner typed YES, never print or store a secret, names-only env checks, chain/docs or unknown, one copy-paste command.
- No parallel implementations: the key probes (Alchemy, Etherscan, 1inch, Anthropic, OpenRouter) call the catalog's own `SECRETS` tests — the exact function `chronos set` uses to accept a key and the one verify-real `data-apis` (Etherscan/1inch) and `ai-agent` (OpenRouter) exercise. One implementation, three callers: a key proven here is proven there (a format-level pass that never reaches the network reports `unverified`, never `ok`). The owner's own Supabase check mirrors realcheck `portal-backend`'s table logic, asked of your own project (`reports` present vs missing — `server/schema.sql`).
- Tests: `test/foresight.test.cjs` (10-step shape, defaults, secret-safe preflight, sweep leaks no value, delegation carries terminal+web+rules, catalog-shared probes with ok/refused/no-key/unverified/invalid cases, probe cache round-trip, F1–F7 present).

## 6. What Chronos never does with your crypto

- Chronos never custodies funds and never rotates your wallet into "top gainers".
  Idle-capital rotation requires holding inventory and signing transfers — that
  is a manual treasury decision, not something the scanner can or should do.
  The read-only counterpart is the gainers watchlist the portal builds from the
  same token-discovery feed (top movers by quoted depth, never an instruction to
  move money).
