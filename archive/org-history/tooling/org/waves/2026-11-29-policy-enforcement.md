# Honeycomb wave — policy enforcement, API/env audit, full mutation proof (2026-11-29)

**Direction given to every cell (verbatim):** enforce the Chronos operating policies 100% of the time and prove the
profit path end to end; guidance from the owner's Google Docs (Chronos Daily Reports 2026-11-28, Chronos OS Ultimate
Exhaustive Whitepaper V2, Chronos OS v12.0 Upgrades & Expansions Ledger) plus `tooling/org/POLICY-MATRIX.md`;
deliverables: a root `POLICIES.md`, full test validity with zero survivors, an API/env contract audit, TypeScript/auth
correctness in `server/functions`, and honest profitability with the three owner allowlist signatures named.
Grading: elite bar, every claim backed by a command anyone can rerun, nothing pushed without the owner's YES.

**Dispatch:** `node tooling/org/org.mjs dispatch-all "<direction>" --json` → briefs
`tooling/org/queue/2026-11-29T23-26-10-567Z-{scout,router,risk,hunter,auditor,ops,stealth}.md`.

## What the Google docs actually contributed

- **Daily Reports (2026-11-28):** engine offline 9 h, contract-v2 check failing, 1 failed audit check, 0 executions,
  net $0.00. Confirms the standing priority order: reliability before profit, and the owner actions already open.
- **Whitepaper V2 / v12.0 Ledger:** describe a *different* product (Python/PM2, Plaid/Experian credit brokerage,
  Solana/Aerodrome legs, IP collateral). None of those components exist in this repository and none were added.
  Only their applicable invariants were carried into `POLICIES.md`: fail-closed settings, 30% tax reserve segregation,
  simulate-before-sign, $200–$250 sizing with a $0.35 net hurdle, 0600 secret files, one signing authority.

## Findings and fixes

| # | Finding | Class | Fix / proof |
|---|---|---|---|
| 1 | Mutation harness exited 0 with survivors | false green | exits 1 on any survivor or missing anchor; `strict.test.cjs` runs a blinded mutant and asserts SURVIVED + non-zero |
| 2 | Harness crashed `EACCES` on every sealed 0444 code file | unusable on shipped tree | borrows the mode and restores it; same test runs it on a 0444 file and asserts the mode is back |
| 3 | Nested `node --test` inherited `NODE_TEST_CONTEXT` → a failing test exits 0 | false survivor | harness strips it; reproduced before and after |
| 4 | `map(redact)` on the engine log tail untested (pre-existing survivor) | **secret leak to AI provider** | `agents.test.cjs` drives the daemon's `chat` path with a node URL and asserts `[rpc-url]` |
| 5 | Benched (dead) pool still routed — survivor from the old 269-mutant log | gas spent on a dead pool | `cycles.test.cjs` asserts a benched pool costs **no quote at all** |
| 6 | Depth-probe bench write unobserved — survivor from the same old log | thin pool never benched at probe size | new test: price holds at size, collapses under the probe → benched by the probe |
| 7 | `an account switch mid-run is ignored` hung `walletbridge.test.cjs` until the 10-min per-test timeout | test hygiene | **fixed:** the account-switch assertion bounds its wait at 2 s; the mutant fails with a real assertion in 2.07 s (whole run 3.5 s) |
| 8 | Four env names read in code, documented nowhere (`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `OUT_JSON`, `OUT_MD`) | doc gap | documented in `POLICIES.md` §5 with the server-only rule for the service-role key |
| 9 | `vault` function deployed but called by no engine code | review item | intentional owner-only endpoint (stores Resend key / alert email into Supabase Vault, shape-checked, never returned); documented in the API table |
| 10 | No `deno`/`tsc` in this shell, so `deno check` cannot run | verification limit | stated as a limitation; structural audit done instead (imports, `Deno.serve`, env names, shared helpers) |

## Mutation ledger (all 281, no sampling)

- First full pass: 201 mutants, **3 survivors** (#4, #5, #6) — all now killed individually (3/3).
- Tail pass: **79/79 killed**.
- Walletbridge: **6/6 killed** (one with a 150 s bound; it hangs after reporting KILLED — #7).
- Union check against `test/mutate.cjs`: **281 covered, 0 uncovered** (script compares every planted-bug name with the
  KILLED/SURVIVED lines of `mutants-full.log`, `mutants-rest2.log` and the walletbridge runs).

## Gates

- `chronos docs` → updated `README.md`, `docs/TESTING.md`; `release-check` **10/10** (`version`, `syntax`, `docs`,
  `settings`, `contract`, `server`, `counterparts`, `planted-bugs`, `tests`, `stable`).
- `chronos seal --yes` → already sealed and unchanged; `chronos verify` → 160 code files + 7 libraries match
  `2026-11-29T22:32:07.844Z`.
- Nothing pushed. `shared-chronos-2.9.21` remains a local fast-forward.

## Cell outcomes

- **scout:** no route reaches the floor while the three allowlist calls are unsigned; bench filter and probe bench now
  provable.
- **router:** lender/size ladder untouched; no parameter moved to make a number look better.
- **risk:** DD still `MISSING` — the owner knob is named, not defaulted.
- **hunter:** Curve/Ramses/Camelot/Dromos legs stay quote-only until allowlisted; no new venue added.
- **auditor:** the ledger above; zero survivors, and the two instrument defects are reproducible by test.
- **ops:** API/env contract audited; `vault` documented as owner-only; the four undocumented names documented.
- **stealth:** `POLICIES.md` and this report carry names only — no secret, no key, no node URL.
