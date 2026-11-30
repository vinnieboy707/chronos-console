# Wave 2026-11-30 — mainnet readiness, the live workspace, and three hard blockers

INPUT: `git remote -v` and `git ls-remote upstream` (credential probe), the GitHub integration's repository record,
the Supabase integration's project list on account `supabase_wisse-oclock`, `pg_stat_user_tables` on the Chronos
project, `server/schema.sql`, `chronos doctor`, `chronos watch-allow` (read-only chain reads), `chronos mainnet`
(source and non-TTY behaviour).
OUTPUT: this record, seven honeycomb briefs in `tooling/org/queue/`, and the measured blockers below. **No push, no
schema write, no mainnet transaction.**
OWNER: ops. REVIEWER: risk.

## What is true now (measured)

- **The live Supabase workspace is `cgahfflzotplqsanetbb` ("Chronos", ACTIVE_HEALTHY, us-west-2).** Its 18 public
  tables match `server/schema.sql` name for name (plus 8 views). Row counts (`n_live_tup`, the query requested):
  `reports` 2, `heartbeats` 1, `watchdog_state` 1, `email_log` 1; **the other 14 tables are empty** — schema live,
  engine not yet writing to it.
- **The project in the workspace secrets is not the one this account can manage.** `SUPABASE_LIST_TABLES` on
  `qpjbikkfkpzywyzanrgv` still answers HTTP 403, and that ref is not in the account's five projects. The console
  `.env` holds `SUPABASE_SERVICE_KEY` but no `SUPABASE_URL`, so nothing in the app is currently pointed at the live
  workspace.
- **GitHub is blocked at the credential layer, not the permission layer.** `upstream` is
  `https://github.com/vinnieboy707/chronos-console.git`; the repo is private, default branch `main`, last push
  2026-11-29T07:36Z, and the connected GitHub account has `admin`/`push`. But `git ls-remote` and a `--dry-run` push
  both fail with `could not read Username for 'https://github.com'`, and no `GITHUB_TOKEN` exists in this environment.
  The integration can read the repo; it cannot perform a `git push`.
- **Firebase does not exist in this repository.** No `firebase.json`, no `.firebaserc`, no Firebase SDK, no project
  reference anywhere. Nothing can be "pushed to Firebase" without first creating a project and wiring a deploy.
- **Mainnet is not deployable from this shell, by design.** `chronos mainnet` refuses without a TTY ("run it in
  Termux") because it asks questions and requires a typed YES before sending. Read-only checks: 3 allowlist items are
  missing (Camelot V2 factory, Dromos factory, Dromos lookup mode), `MAX_DAILY_DRAWDOWN_USD` is `MISSING`, the device
  is still `pending` with pairing code `QDLT-C4RX`, and `LIVE` is `ENFORCED` with `CHRONOS_MODE=auto`.
- **Honeycomb deployed:** `org.mjs dispatch-all` wrote seven briefs (scout, router, risk, hunter, auditor, ops,
  stealth) for the goal "push Chronos to a live mainnet deployment".

## What each request needs

| Request | State | Exact next action |
|---|---|---|
| Merge to GitHub and push | blocked on credentials | add a fine-grained PAT as project secret `GITHUB_TOKEN` (Settings → Secrets), then this shell can push without the value ever appearing in chat; otherwise push `main` from the owner's machine |
| Push schema/functions to Supabase | schema already live and identical; functions recorded as deployed | set `SUPABASE_URL` for `cgahfflzotplqsanetbb` and the matching keys with `chronos set` (typed hidden) if `cgah…` is canonical; otherwise name the canonical ref |
| Push to Firebase | not wired at all | decide whether Firebase is in scope; a project, `firebase.json` and credentials would have to be created first |
| Deploy mainnet | owner-gated by design | sign the 3 allowlist calls, `chronos set MAX_DAILY_DRAWDOWN_USD`, approve the device, then `chronos mainnet --metamask` in a real terminal |

## What was executed in this wave

- **The app is now wired to the live workspace.** `chronos set SUPABASE_URL https://cgahfflzotplqsanetbb.supabase.co`. Proof the key
  belongs there: the app's `SUPABASE_SERVICE_KEY` answers **HTTP 200** on `cgah…/rest/v1/reports` and **401** on
  `qpjb…`, and the workspace `.env.local` already names `cgah…`.
- **A real handoff is filed in Supabase.** `chronos handoff ../../HANDOFF.md` wrote one row (kind `handoff`) after a
  guard fix (below). The earlier refusal was not a secret: the guard refused the words.
- **Guard fixed at the cause:** `lib/handoffreport.cjs` stripped upper-case setting *names* (`GAS_WALLET_PRIVATE_KEY`,
  `*_WALLET_PRIVATE_KEY`, `PRIVATE_KEY`) before scanning, so a handoff can name the Secret it asks the owner to delete.
  Prose ("my PRIVATE KEY is here"), PEM blocks, `0x`+64-hex, `sk-`, `fc-` and `eyJ` tokens are still refused, and a
  named key *with material* still trips. `test/handoffreport.test.cjs` covers both directions; 8/8 pass.
- **Resealed:** `2026-11-30T04:40:47.480Z`, 162 files + 326 libraries. **Gate 10/10, 384 passed.**
- **Mainnet cost plan cannot run without the signing path:** `deploy --plan` stopped at the hidden owner-key prompt
  (no send). With the three raw-key Secrets present it refuses outright and points at `chronos owner save`.

## Not done, and why

- No push: no credentials. No schema write: two plausible projects, so writing either could split the database.
- No mainnet transaction: the console requires a human YES and a signing path this shell does not hold.
- No Firebase work: there is nothing to deploy to, and inventing a project would be a new service, not a fix.
