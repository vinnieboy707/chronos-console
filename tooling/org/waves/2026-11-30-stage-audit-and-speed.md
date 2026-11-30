# Wave 2026-11-30 — every stage measured, the slow ones restructured

INPUT: `chronos scan`, `connections`, `session`, `docs`, `test`, `release-check`, `verify-real` run and timed on this
2-core VM; `lib/releasegate.cjs`, `bin/chronos.cjs` (test command), `lib/envkeys.cjs`, `lib/foresight.cjs`.
OUTPUT: two structural speed-ups (test files run in parallel; the gate compiles in-process), the stage table below,
and a list of what is slow for reasons that are not code (keys, plans, device approval).
OWNER: ops. REVIEWER: auditor.

## The stages, measured before and after

| Stage | Before | After | What changed |
|---|---|---|---|
| one scan | 8.1 s | 8.1 s | nothing: 460 routes, 963 quotes, 433 drained pools benched — the scan is not the bottleneck |
| `chronos connections` | 18.3 s | 18.3 s | probes already run in parallel; the time is real per-provider latency |
| `chronos session` | 0.6 s | 0.6 s | nothing |
| `chronos docs` / `docs --check` | 0.17 s | 0.17 s | nothing |
| `chronos test` (384 pass) | **253.4 s** | **128.8 s** | `--test-concurrency` 2 (node's default here was 1 because the VM has 2 cores); `CHRONOS_TEST_CONCURRENCY` overrides |
| gate `syntax` step | **5.07 s** | **0.121 s** | one `vm.Script` compile per file instead of ~180 `node --check` child processes |
| `chronos release-check` (10/10) | ~276 s | **127.0 s** | the two above |
| `chronos verify-real` | 5.3 s | 5.3 s | 12 pass · 5 fail · 8 not run (below) |

The suite is isolated per file (`test/isolate.cjs`), which is what makes parallel files safe: no shared `.env`, no
shared process state, temp folders per file.

## What the measurement says about effectiveness, not just speed

- **The scan is fast and empty at the same time:** 963 quotes in 8 s, 0 approved, 433 pools discarded as drained. Speed
  is not the constraint on profit; executable venues are (3 allowlist items still missing).
- **Five real checks fail, and four of the five are configuration, not code:** the node plan is not declared, the
  Etherscan liquidation read has no Base coverage, the Supabase release service does not know this device
  (pairing code `QDLT-C4RX` still pending), and neither webhook is set (`CHRONOS_WEBHOOK_URL` absent). Only the device
  and the plan can be fixed from here by the owner.
- **Eight checks do not run for want of keys:** Google Drive service account, Anthropic, OpenRouter, Gemini, 1inch,
  the KMS executor, the phone key agent, narration.
- **A naming mismatch silently darkens a provider:** Settings holds `ONEINCH_KEY`, the catalog and the code read
  `ONEINCH_API_KEY`, so `connections` reports "no key" while a key is in fact set. `chronos set ONEINCH_API_KEY`
  (hidden prompt) fixes it; a general alias table is the larger fix and is not done here.
- **Supabase is wired and writing:** `SUPABASE_URL` set, handoff filed, `reports` at 3 rows. 14 of 18 tables are still
  empty because the engine has not run on this VM.

## Not done (and why)

- Gate steps other than tests still run in order (~15 s of it is now syntax/docs/settings/contract/server/counterparts/
  planted-bugs). Making them overlap the suite would save ~15 s more and needs an async `check()` used by tests; not
  worth the churn at this size.
- `connections` at 18 s is provider latency; cutting it would mean shortening the pacer gaps, which protects quotas.
- No contract or engine behaviour changed in this wave.
