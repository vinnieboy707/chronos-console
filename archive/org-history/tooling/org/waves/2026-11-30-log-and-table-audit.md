# Honeycomb wave — logs read, tables filled, empty files, remaining hangs, 2026-11-30

**Direction:** verify four claims end to end — every Supabase table is filled by something, every log the console writes
is read and acted on, no tracked file is empty, and no wait in the product can hang — then close what is not true and
pin it. Every number below comes from a command run in this session.

## Instrument check

| Check | Command | Result |
| --- | --- | --- |
| Empty tracked files | `git ls-files` + `git cat-file -s` per path | **0 empty** (before the guard existed) |
| Log writers vs readers | grep every `.log` literal in `lib/`, then who opens it | **8 written, 2 read** (only engine.out/err, by `chronos ask`) |
| A real unread failure | `chronos logs 5` after the reader was built | found `data/crash.log`: uncaught `EPIPE` at `2026-11-29T23:36`, never read by anything |
| Table writers | parse schema, ingest allowlist, server functions, SQL functions, grants | **18/18 have a writer** |
| Live database confirmation | `SUPABASE_LIST_TABLES` on `qpjbikkfkpzywyzanrgv` | **HTTP 403** — the connected integration has no management scope; not used as evidence |

## What was found

1. **Six of eight logs were write-only.** `crash.log`, `errors.log`, `notifications.log`, `update.log`,
   `keystore/agent.log` and `~/.chronos/logs/rclone.log` were appended to and never opened. A failure could sit there
   forever — and one had: an uncaught `EPIPE` in `data/crash.log`.
2. **Tables were already filled, but nothing proved it.** All 18 have a writer: 13 through the ingest allowlist,
   `devices`/`releases` through the release function, `reports` through ingest + alerts, `email_log` through
   `chronos_email()`, `revenue_entries` through the owner grant, and `watchdog_state` through `chronos_watchdog()` —
   a pg_cron job every five minutes that reads `heartbeats` and raises a critical `reports` row after 15 minutes of
   silence. That last one was invisible to a naive scan (its only `insert` is inside plpgsql).
3. **No tracked file is empty** (0 of them), but nothing would have caught the first one.
4. **One hang remained in the product:** `speak()` resolved on the TTS child's `exit` only. A TTS service that never
   exits wedges `chronos narrate` on one line forever (the narrator awaits each line).

## Changes

| File | INPUT | OUTPUT | OWNER | REVIEWER |
| --- | --- | --- | --- | --- |
| `lib/logs.cjs` | data dir, tail length | all 8 logs read, labelled, redacted; `problems` per file | ops | auditor |
| `bin/chronos.cjs` | `chronos logs [n]` | every log printed; exit 1 when a tail holds an error; `ask` tails the same list | ops | auditor |
| `lib/voice.cjs` | TTS child | `done` bounded at 60 s (SIGKILL, `failed`) | tui | risk |
| `test/logs.test.cjs` | lib sources + fixtures | fails on a written log nobody reads; proves labels, redaction, error detection | harness | auditor |
| `test/server.test.cjs` | schema + routes + SQL + grants | fails if any table has no writer; pins the pg_cron schedule | server | auditor |
| `test/strict.test.cjs` | git index | fails if any tracked file is empty | harness | auditor |
| `POLICIES.md`, `POLICY-MATRIX.md`, `tooling/lib/policy-consistency.mjs` | the rule | `LOG` row + checker (reader, command, manifest entry, both rows, all 8 names) | policy | auditor |

## Proofs (each planted, observed, reverted)

| Probe | Result |
| --- | --- |
| rename `crash.log` out of `FILES` | `test/logs.test.cjs` fails: "written but lib/logs.cjs does not read it"; policy checker fails on the missing name |
| `git add` a 0-byte `ingest/chronos-console/empty-probe.txt` | `test/strict.test.cjs` fails: "tracked but empty (or missing on disk): empty-probe.txt" (a copy outside the package is not shipped by it, so it is not scanned) |
| TTS child that never emits `exit` | `speak(..., 50).done === 'failed'`, child killed, resolved in ~50 ms |
| `chronos logs 5` on this tree | exit **1**, prints the crash lines from `data/crash.log` |
| `choros logs` with clean logs | exit 0, "no error in the last N lines of every log" |

## Verification

| Check | Command | Result |
| --- | --- | --- |
| Affected suites | `node --test logs strict server narrate waits` | **24 tests, 24 pass, 0 fail** |
| Documentation | `chronos docs --check` | matches (COMMANDS/README gained `chronos logs`) |
| Seal | `chronos seal --yes` | updated: +`lib/logs.cjs`, `bin`, `lib/voice.cjs` |
| Release gate | `chronos release-check` | 10/10 including the full suite |

## Handover

- The live Supabase project could not be read from this session (403, no management scope), so table population is
  proven from the schema/routes/cron in code, not from row counts. To confirm production: run
  `select relname, n_live_tup from pg_stat_user_tables where schemaname = 'public' order by 1;` in the dashboard.
- Nothing pushed. Owner-side items unchanged: three allowlist signatures, `MAX_DAILY_DRAWDOWN_USD`, Alchemy capacity,
  three stale wallet-key Secrets, push authorization.
