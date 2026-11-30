# Wave 2026-11-30 — one policy source, and the per-prompt audit

INPUT: `POLICIES.md`, the four retired policy documents, `tooling/chain-history/POLICIES.md`,
`tooling/lib/policy-consistency.mjs`, `lib/{execpolicy,config,apipace,envkeys,foresight,spend,policies,realized}.cjs`,
`test/{manifest,browser,walletbridge,envkeys}.test.cjs`-class files, and the Supabase project
`qpjbikkfkpzywyzanrgv` (read-only query).
OUTPUT: a single policy file (repo-root `POLICIES.md`), a rewritten `tooling/lib/policy-consistency.mjs`, four
documents deleted, one research document renamed, `HANDOFF.md` and `tooling/org/README.md` updated, this record.
No secret value was read, printed or stored.
OWNER: auditor. REVIEWER: ops.

## What changed

1. **Merged before deleting.** Unique content moved into `POLICIES.md`: provider quota budgets (§3.8), file I/O
   contracts, review routing and the instant error loop (§7.1–7.3), the progress-audit rule (§7.4), and the
   consolidation record with every retired claim's new home (§11).
2. **Retired four documents that restated the rules and had drifted:** `tooling/org/POLICY-MATRIX.md`,
   `ingest/chronos-console/docs/OPERATING-POLICIES.md`, `tooling/org/API-QUOTA-POLICY.md`,
   `tooling/org/FEEDBACK-POLICY.md`.
3. **Renamed the misnamed one:** `tooling/chain-history/POLICIES.md` → `FINDINGS-2026-11-27.md` with a pointer at
   the top. Exactly one tracked file is now named `POLICIES.md`.
4. **Rewrote the checker to read one file** (`tooling/lib/policy-consistency.mjs`): it keeps every earlier check
   (exec bounds, money keys, pacer, tuning, foresight, spend, T1, `POLICY_*` tokens, waits, logs, browser, version,
   conflict markers) and adds a consolidation guard — a retired path returning, a second `POLICIES.md`, or
   `tooling/org/README.md` losing its pointer fails the gate.
5. **`tooling/org/README.md`** now points at the root `POLICIES.md` instead of the deleted matrix.
6. **`HANDOFF.md`** gained the consolidation section; the older mentions of retired files stay as history.
7. **`CHRONOS_PLAYWRIGHT_LIBS`** confirmed already registered in `lib/envkeys.cjs` as `kind: 'test'` (line 51,
   landed in `7ae0685a`), and re-proved by `test/envkeys.test.cjs` in this run.

## Capability unlocked

- One command still proves policy/code agreement, but there is now one document to read and one to edit:
  `node tooling/lib/policy-consistency.mjs` — and it fails if the retired copies come back.
- Every prompt now ends with this audit: what changed, what it unlocked, what was measured, and the completeness
  delta. The rule is `POLICIES.md` §7.4, so it is a standing obligation rather than a habit.
- `chronos docs --check` and the suite are unchanged by the deletions: no generated page or test linked the retired
  files.

## Discovered (measured, not assumed)

- **Supabase live counts are unreadable from this session.** `select relname, n_live_tup from pg_stat_user_tables
  where schemaname='public' order by 1;` answered **HTTP 403** through `SUPABASE_RUN_READ_ONLY_QUERY`,
  `SUPABASE_BETA_RUN_SQL_QUERY` and `SUPABASE_LIST_TABLES` (Management API scope missing on the connected account).
  The offline proof that every table has a writer is green (`test/server.test.cjs`, 18 tables, `watchdog_state` by
  pg_cron); the live row counts need the owner's dashboard SQL editor.
- **`SEAL.json` shipped list was stale after the doc deletion** and `seal` short-circuits when code hashes match.
  Deleting and resealing dropped the retired path: 161 code files, 289 shipped paths (was 290), 326 libraries,
  seal `2026-11-30T03:16:23.419Z`, `verify` green.
- **The release gate hid its own failure.** Its `tests` step kept only the word "failed" and discarded the suite
  output, so a red gate could not be diagnosed after the fact. The step now writes the full output through
  `lib/logs.cjs` (`data/release-tests.log`), which also made it the **ninth** log — and the LOG guard immediately
  failed on the unregistered writer, which is the guard working as designed. Both fixed; gate re-run green.
- **Library redundancy measured:** 22 files repeat `^0x[0-9a-fA-F]{40}$` inline; six of them declare the same
  `const ADDR`, and `lib/relay.cjs` deliberately uses a lowercase-only variant. A shared `lib/addr.cjs` is a real
  consolidation but changes address acceptance in 22 sealed files and one intentional behaviour, so it is recorded
  as the next candidate instead of being rushed into this change-set.

## Completeness delta

| Check | Before this wave | After |
|---|---|---|
| Policy documents | 5 policy files (1 root + 4 copies) | **1** (`POLICIES.md`), guarded |
| Files named `POLICIES.md` | 2 | **1** |
| Policy checker inputs | 2 documents compared | 1 document + retired-path guard |
| `chronos test` | 384 tests / 383 pass / 1 skipped | same: 384 / 383 / 1 / **0 fail** (browser tests ran) |
| `chronos docs --check` | green | green |
| Seal | 161 files + 326 libraries | 161 files + 289 shipped + 326 libraries, `03:16:23.419Z` |
| `release-check` | 10/10 | **10/10** — version, syntax, docs, settings, contract, server, counterparts, planted-bugs, tests (381 passed), stable |

## Blocked / not done

- Live Supabase row counts — owner dashboard query above (403 from every connected tool).
- Unchanged owner actions: the three allowlist signatures, `MAX_DAILY_DRAWDOWN_USD`, Alchemy capacity, the three
  stale `*_WALLET_PRIVATE_KEY` Secrets, push authorization.
- Shared address validator: **done in the next wave** — `lib/addr.cjs` is now the only copy (33 checks in 24 files
  collapsed; `ADDR_LOWER` keeps relay and research lowercase-only). See `2026-11-30-address-helper.md`.
- Nothing is pushed.
