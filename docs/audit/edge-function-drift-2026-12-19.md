# Edge function drift audit — 2026-12-19

Read-only audit of the seven live Supabase edge functions in project `cgahfflzotplqsanetbb` against the repository code. No writes, no deploys, no key read or printed.

- Live read: `SUPABASE_LIST_FUNCTIONS` and `SUPABASE_GET_FUNCTION` at **2026-12-19T11:04Z (2026-12-19 03:04 PST)**.
- Repo read: `chronos-console` main at `330e675f47089cbb8bcbdbbcd00afff67ff8be8b` (read 2026-12-19 03:06 PST); `honeycomb-mcp-server` main at `c900a6c2fe95a2ca2c363978dd88b706762b579f` (read 2026-12-19 03:06 PST).
- Repo fingerprint method: `sha256(index.ts + auth.ts)` as in `ingest/chronos-console/lib/releasegate.cjs` (`serverFingerprint`), compared with `ingest/chronos-console/server/DEPLOYED.json` recorded `2026-12-18T11:07:21.214Z` (2026-12-18 03:07:21 PST).
- Limitation: `SUPABASE_GET_FUNCTION_BODY` returns a bundled ESZIP binary that is too large to read, so live source bytes were not compared directly. Match is decided from live version, `updated_at`, `entrypoint_path`, `ezbr_sha256`, the recorded fingerprint, and git history.

| Function | Repo path | Live version | Live updated | Live entry point | Matches | Exact action if not |
| --- | --- | --- | --- | --- | --- | --- |
| alerts | `chronos-console/supabase/functions/alerts/index.ts` → `ingest/chronos-console/server/functions/alerts/index.ts` | 6, ACTIVE, verify_jwt false | 2026-12-18T10:46:32Z (2026-12-18 02:46:32 PST) | `source/index.ts` | MATCH — repo fingerprint `91608c0787d3…` equals `DEPLOYED.json` | None. |
| decisions | `chronos-console/supabase/functions/decisions/index.ts` → `ingest/chronos-console/server/functions/decisions/index.ts` | 6, ACTIVE, verify_jwt false | 2026-12-18T10:46:55Z (2026-12-18 02:46:55 PST) | `source/index.ts` | MISMATCH — repo HEAD fingerprint `7981d14e31c0…` (`f643ec0`, project from signing device) does not equal live/recorded `1772e0ffb20b…` (`76fca07`, loop step 2) | Deploy `decisions` from `chronos-console` HEAD `330e675` with `npx -y supabase@3.6.0 functions deploy decisions --remote=cgahfflzotplqsanetbb --no-verify-jwt --use-api --yes`, then run `node bin/chronos.cjs release-check --record-deployed` in `ingest/chronos-console` and commit `server/DEPLOYED.json` and `SEAL.json`. |
| ingest | `chronos-console/supabase/functions/ingest/index.ts` → `ingest/chronos-console/server/functions/ingest/index.ts` | 7, ACTIVE, verify_jwt false | 2026-12-18T10:48:26Z (2026-12-18 02:48:26 PST) | `source/index.ts` | MISMATCH — repo HEAD fingerprint `8e83ca154792…` (`f643ec0`, project from signing device) does not equal live/recorded `8833c4ef8619…` (`a5770bb`, before `f643ec0`) | Deploy `ingest` from `chronos-console` HEAD `330e675` with `npx -y supabase@3.6.0 functions deploy ingest --remote=cgahfflzotplqsanetbb --no-verify-jwt --use-api --yes`, then run `node bin/chronos.cjs release-check --record-deployed` in `ingest/chronos-console` and commit `server/DEPLOYED.json` and `SEAL.json`. |
| insights | `chronos-console/supabase/functions/insights/index.ts` → `ingest/chronos-console/server/functions/insights/index.ts` | 5, ACTIVE, verify_jwt false | 2026-11-30T13:17:27Z (2026-11-30 05:17:27 PST) | `source/supabase/functions/insights/index.ts` | MATCH — repo fingerprint `c9fc7434d54a…` equals `DEPLOYED.json`; entry path is nested, unlike the other five `source/index.ts` functions | None. |
| release | `chronos-console/supabase/functions/release/index.ts` → `ingest/chronos-console/server/functions/release/index.ts` | 4, ACTIVE, verify_jwt false | 2026-11-30T12:57:01Z (2026-11-30 04:57:01 PST) | `source/supabase/functions/release/index.ts` | MATCH — repo fingerprint `e3f858c9f5bf…` equals `DEPLOYED.json`; entry path is nested | None. |
| vault | `chronos-console/supabase/functions/vault/index.ts` → `ingest/chronos-console/server/functions/vault/index.ts` | 7, ACTIVE, verify_jwt false | 2026-11-30T13:17:27Z (2026-11-30 05:17:27 PST) | `source/index.ts` | MATCH — repo fingerprint `5f1d199c598e…` equals `DEPLOYED.json` | None. |
| relay-agent | `honeycomb-mcp-server/relay-worker/supabase/functions/relay-agent/index.ts` (no file in `chronos-console/supabase/functions`) | 5, ACTIVE, verify_jwt false | 2026-12-18T09:20:08Z (2026-12-18 01:20:08 PST) | `source/index.ts` | MISMATCH — live deploy is 25 s after `105c1dd` (signed-device auth) and before merge `3cac83f` at 2026-12-18T12:11:07Z, which added the `{table:'project_events'}` loop path; repo HEAD file `efcd91267663…` has that path | Deploy from `honeycomb-mcp-server` HEAD `c900a6c` in `relay-worker/`: `npx supabase functions deploy relay-agent --project-ref cgahfflzotplqsanetbb --no-verify-jwt`, then confirm version 6 ACTIVE. |

## Findings

1. **Two chronos-console functions are stale on live: `decisions` and `ingest`.** The live `updated_at` is 2026-12-18T10:46:55Z and 10:48:26Z, before the project-loop step 5 source (`f643ec0`, 2026-12-15 06:50:38Z, merged to main in `1de5c12` at 2026-12-18T12:03:56Z) was recorded as deployed. The live/recorded fingerprints match the earlier commits (`76fca07` and `a5770bb`). The live functions do not have the `devices.project` read (`loopProjectOf`) that repo HEAD has.
2. **`relay-agent` is stale on live.** Live version 5 was deployed 2026-12-18T09:20:08Z, after the signed-auth commit `105c1dd` (09:19:43Z) but before the merge `3cac83f` (12:11:07Z) that added the `project_events` path through `loop_event_write`. The 104-line diff between `105c1dd` and `3cac83f` is absent from the live deployment.
3. **Repo layout gap.** `chronos-console/supabase/functions/` has six symlinks and no `relay-agent`; the live project has seven functions. `relay-agent` source is in `honeycomb-mcp-server/relay-worker/supabase/functions/relay-agent/index.ts`, which is not covered by `chronos-console/ingest/chronos-console/server/DEPLOYED.json`.
4. **Entry point drift (informational).** `insights` and `release` are deployed with entry `source/supabase/functions/<name>/index.ts`; `alerts`, `decisions`, `ingest`, `vault` and `relay-agent` use `source/index.ts`. The code fingerprints for `insights` and `release` match; no action is needed unless one uniform entry path is wanted.
5. **Version baseline moved.** Prior audit note in `buffy-workspace/plans/queue-restructure.md` line 228 read at 2026-12-18 02:42 UTC: alerts 5, decisions 5, ingest 5, relay-agent 4. Live now (2026-12-19 03:04 PST): alerts 6, decisions 6, ingest 7, relay-agent 5.

## What I did not verify

- Live ESZIP bundle bytes were not decompressed or compared to repo text (the read-only body tool returns binary and truncates). The `insights`, `release`, `vault`, and `alerts` matches rest on the recorded `DEPLOYED.json` fingerprint and live `updated_at`; `decisions`, `ingest`, and `relay-agent` mismatches rest on the same record plus git timestamps.
- No function was invoked; no write or deploy was made.

## Addendum — 2026-12-19T17:20Z (after the owner-approved deploy)

This audit predates the deploy of the same day. With the owner's YES, `decisions` and `ingest` were deployed from
`ingest/chronos-console/server/functions` and read back byte-identical to the repository source; their fingerprints are
recorded in `ingest/chronos-console/server/DEPLOYED.json` (`at` 2026-12-19T02:26:23.192Z): `decisions`
`7981d14e31c0…` and `ingest` `8e83ca154792…`, the repo HEAD fingerprints this audit named. Finding 1 is closed for
both functions.

`relay-agent` (finding 2) is **not reconciled and not deployed**. Its source lives in `honeycomb-mcp-server`, not here.
A read-only recheck from the 2.17.0 merge session could not read the live function (the Supabase read was refused for
that session's account and the project host is not reachable from its network), so its live state is unverified since
2026-12-19T11:04Z, when it was stale. Owner action, one line, on a machine with the Supabase CLI logged in:
`supabase functions list --project-ref cgahfflzotplqsanetbb` — compare relay-agent's version and updated time with
`3cac83f` in `honeycomb-mcp-server`; a deploy waits for the owner's YES.
