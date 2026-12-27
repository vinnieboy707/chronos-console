# Known errors ledger — Chronos

Every past fault that changed code keeps one row here: what broke, the commit that fixed it, the test that now guards
it, and the source file that carries the fix. `node tooling/lib/known-errors.mjs` (also `npm run gate:known-errors`)
fails when a row has no fault, no hex fix commit, a guarding test file or test title that does not exist, or a source
file that does not exist. Read 2026-12-27 12:25 PT.

| ID | Fault | Fix commit | Guarding test | Source |
| --- | --- | --- | --- | --- |
| KE-1 | Two journal writers at once (daemon trade writer and one-off scan writer) interleaved tail read and append, so rows were lost and the hash chain reported `sequence jumps` | c7166bd0 | `ingest/chronos-console/test/journallock.test.cjs :: two writers at once (daemon trade writer + one-off scan writer): no row lost, no duplicate sequence, chain intact` | `ingest/chronos-console/lib/journal.cjs` |
| KE-2 | `chronos journal` printed a failure but always exited 0 because the CLI return value was ignored | c7166bd0 | `ingest/chronos-console/test/journal.test.cjs :: chronos journal import and chronos journal exit 0 and list the old trades through the CLI` | `ingest/chronos-console/bin/chronos.cjs` |
| KE-3 | Importing `executions.jsonl` could drop or merge rows, or accept a bad line, key or URL | c7166bd0 | `ingest/chronos-console/test/journal.test.cjs :: importExecutions reads executions.jsonl in full: every field kept, every row kept, duplicate tx hashes not merged` | `ingest/chronos-console/lib/journal.cjs` |
| KE-4 | The cloud loop pass could write a heartbeat or opportunity on a failed chain read or on a losing route | 6f4e91e0 | `ingest/chronos-console/test/cloudloop.test.cjs :: cloud pass writes no heartbeat when the chain read fails and no opportunity when every route loses` | `ingest/chronos-console/server/functions/cloud-engine/engine.mjs` |
| KE-5 | A cloud-engine route with no caller in the server test list could sit untested; the pg_cron tick now proves the route is called | 93b47d8d | `ingest/chronos-console/test/server.test.cjs :: every server function is called by the engine (no dead routes), and the insights route reads only views and tables that exist` | `ingest/chronos-console/test/server.test.cjs` |
