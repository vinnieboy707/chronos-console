# Server API and database

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · **Server API** · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

Everything the engine and the portal talk to in your Supabase project. The source ships with every release:
`server/functions/` (six routes: ingest, insights, alerts, decisions, release, vault) and `server/schema.sql` (the
database). The tables below are generated from that
source by `chronos docs`, so they cannot drift from it.

## Who may call what

There is no shared secret anywhere. A device makes its own Ed25519 key (`~/.chronos/device.key`, never sent), asks to
join with `chronos device`, and you approve its pairing code in the portal. Every request after that is signed:
headers `x-device-pub`, `x-chronos-ts` (milliseconds, must be within 60 s of the server clock) and `x-chronos-sig`
(Ed25519 over `ts.body`). A device you have not approved, or have revoked, is refused.

The portal reads the database directly as you, signed in; row-level security lets only the owner (the account
signed in with your email, marked owner by `grant_owner_role()`) read anything, and lets the owner change only the
columns the portal changes.

## Routes

<!-- GENERATED:routes -->
| Route | Method | Who may call | Operations |
| --- | --- | --- | --- |
| `/functions/v1/release` | GET | anyone (no secrets) | `?f=go.sh`, `?f=device.cjs`: the installer and device helper of the newest release |
| `/functions/v1/release` | POST | `enroll`: anyone proving its key; others: an enrolled device, signed | `enroll`, `status`, `latest`, `executor_offer`, `executors`, `download`, `publish` |
| `/functions/v1/ingest` | POST | an approved device, signed | `{table, rows}` for the tables below; `pool_moves` rows are also broadcast on Realtime topic `chronos-pool-moves` (the price-move relay). `{loop: 'event', rows}` (1 to 100) writes each row through `loop_event_write` as the signing device's project (`devices.project`, `chronos` until the owner assigns another; never taken from the body) and answers one result per row |
| `/functions/v1/decisions` | POST | an approved device, signed | `list`, `ack`, `instructions`, `close`, `instructions`, `close` |
| `/functions/v1/insights` | POST | an approved device, signed | `{}` → the 24 h path to profit across your engines (closest routes, what stops them), the road to mainnet step by step, engines the watchdog reports silent, and `chain`: the policies, competitors, venues and chain signals (indicators with verdicts) from every engine's studied trades |
| `/functions/v1/alerts` | POST | an approved device, signed | one alert as JSON (the default for `CHRONOS_ALERT_WEBHOOK_URL` and `CHRONOS_WEBHOOK_URL`); escalations, errors, money made or lost and the verify-real test are kept in `reports` (kind `alert`), the rest answered `{kept:false}` |
| `/functions/v1/vault` | POST | an approved device, signed | `{name, secret}` for `resend_api_key` or `alert_email` only, written to Supabase Vault through `chronos_set_secret`; the value is never logged or returned |
<!-- /GENERATED:routes -->

Answers are JSON, except the two `GET ?f=` routes on `release`, which return the installer script and the device helper
as `text/plain` (and their 404 body too). Errors: `400` malformed request, `401` missing, stale or bad signature, `403` device not approved
(the message carries its pairing code), `404` unknown release, `405` wrong method, `409` release not newer than
what is published, `413` too large, `422` the database refused the rows (the engine sets those rows aside in
`data/sync-rejected.jsonl` and carries on), `429` too many pending devices.

### What the ingest route accepts

<!-- GENERATED:ingest -->
| Table | Columns accepted (anything else is dropped) | Write |
| --- | --- | --- |
| `opportunities` | `scanned_at`, `block`, `route_key`, `asset`, `amount_raw`, `legs`, `gross_usd`, `gas_usd`, `premium_usd`, `net_usd` | upsert on block,route_key |
| `shadow_runs` | `ts`, `block`, `route_key`, `stage`, `win`, `net_usd`, `profit_usd`, `gas_usd`, `failed`, `error` | upsert on block,route_key |
| `executions` | `tx_hash`, `sent_at`, `route_key`, `status`, `receipt_block`, `gas_used`, `gas_usd`, `profit_usd`, `net_usd`, `tax_reserve_usd`, `updated_at` | upsert on tx_hash |
| `mode_events` | `ts`, `mode`, `reason` | insert |
| `balances_verified` | `label`, `token`, `address`, `amount`, `verified`, `block`, `ts` | upsert on label,token |
| `heartbeats` | `service`, `ts`, `mode`, `version`, `detail` | upsert on service |
| `agent_events` | `ts`, `agent`, `severity`, `source`, `message`, `action`, `outcome`, `detail` | insert |
| `approvals` | `ref`, `agent`, `kind`, `title`, `detail` | upsert on ref |
| `payouts` | `ts`, `tx_hash`, `kind`, `token`, `amount_raw`, `amount_usd`, `to_address`, `block` | upsert on tx_hash |
| `reports` | `day`, `kind`, `title`, `body`, `critical` | insert |
| `route_stats` | `ts`, `block`, `route_key`, `path`, `legs`, `lender`, `size_usd`, `gross_usd`, `premium_usd`, `gas_usd`, `net_usd`, `floor_usd`, `killer`, `approved` | upsert on device,block,route_key |
| `chain_trades` | `tx_hash`, `block`, `contract`, `sender`, `lender`, `assets`, `success`, `legs`, `venues`, `gas_used`, `gas_price_gwei`, `gas_usd`, `kept_usd`, `net_usd`, `priced` | upsert on tx_hash |
| `pool_moves` | `block`, `pools` | insert |
<!-- /GENERATED:ingest -->

The words in the checked columns (outcomes, severities, modes, stages, statuses, kinds) are listed in
`lib/vocab.cjs`; the engine sends only those.

## Database

<!-- GENERATED:schema -->
| Table | Columns |
| --- | --- |
| `agent_events` | `id`, `ts`, `agent`, `severity`, `source`, `message`, `action`, `outcome`, `detail` |
| `approvals` | `id`, `created_at`, `agent`, `kind`, `title`, `detail`, `status`, `decided_at`, `expires_at`, `ref`, `applied_at`, `applied_result` |
| `balances_verified` | `label`, `token`, `address`, `amount`, `verified`, `block`, `ts` |
| `devices` | `id`, `name`, `pubkey`, `code`, `status`, `can_publish`, `created_at`, `decided_at`, `last_seen`, `version`, `executor_address`, `kms_key`, `executor_at` |
| `executions` | `tx_hash`, `sent_at`, `route_key`, `status`, `receipt_block`, `gas_used`, `gas_usd`, `profit_usd`, `net_usd`, `tax_reserve_usd`, `updated_at` |
| `heartbeats` | `service`, `ts`, `mode`, `version`, `detail` |
| `mode_events` | `id`, `ts`, `mode`, `reason` |
| `opportunities` | `id`, `scanned_at`, `block`, `route_key`, `asset`, `amount_raw`, `legs`, `gross_usd`, `gas_usd`, `premium_usd`, `net_usd` |
| `payouts` | `tx_hash`, `ts`, `kind`, `token`, `amount_raw`, `amount_usd`, `to_address`, `block` |
| `releases` | `version`, `sha256`, `size_bytes`, `path`, `notes`, `published_by`, `created_at` |
| `reports` | `id`, `ts`, `day`, `kind`, `title`, `body`, `critical` |
| `revenue_entries` | `id`, `received_on`, `business`, `description`, `amount`, `currency`, `method`, `evidence`, `tax_reserved`, `created_at` |
| `shadow_runs` | `id`, `ts`, `block`, `route_key`, `stage`, `win`, `net_usd`, `profit_usd`, `gas_usd`, `failed`, `error` |
| `route_stats` | `id`, `ts`, `block`, `device`, `route_key`, `path`, `legs`, `lender`, `size_usd`, `gross_usd`, `premium_usd`, `gas_usd`, `net_usd`, `floor_usd`, `killer`, `approved` |
| `watchdog_state` | `service`, `down`, `since` |
| `email_log` | `id`, `ts`, `subject`, `request_id`, `sent`, `why` |
| `chain_trades` | `tx_hash`, `block`, `seen_at`, `device`, `contract`, `sender`, `lender`, `assets`, `success`, `legs`, `venues`, `gas_used`, `gas_price_gwei`, `gas_usd`, `kept_usd`, `net_usd`, `priced` |
| `pool_moves` | `id`, `ts`, `block`, `pools`, `device` |
| `genie_threads` | `id`, `started_at`, `last_at`, `title`, `turns` |
| `genie_messages` | `id`, `thread_id`, `ts`, `role`, `text`, `intent`, `via`, `seq` |
<!-- /GENERATED:schema -->

To recreate the database in a new, empty Supabase project, run `server/schema.sql` in its SQL editor, then deploy the
six functions from `server/functions/` (ingest, insights, alerts, decisions, release, vault) (Supabase dashboard → Edge Functions, or `supabase functions deploy`), with
JWT verification off (they check device signatures themselves).

## The project loop

The loop is applied as tracked migrations, in filename order, after `server/schema.sql` (`chronos migrate --print`
prints them; `deploy/loop-deploy.sh` at the repository root applies them and deploys the functions that changed):

| File | What it adds |
| --- | --- |
| `server/migrations/2026-12-14-project-loop.sql` | `loop_projects`, `project_events`, `project_instructions`, the three doors (`loop_event_write`, `loop_instruction_write`, `loop_instruction_close`), the `loop_health` view and the daily prune |
| `server/migrations/2026-12-15-income-ledger.sql` | `income_ledger`, its one door `income_record_execution()`, the `income_on_execution` trigger on `executions`, and the views `income_totals` and `income_not_counted` |
| `server/migrations/2026-12-15-loop-devices.sql` | `devices.project` (default `chronos`, a foreign key to `loop_projects`) and `loop_device_assign(code, project, approve)` for the owner |
| `server/migrations/2026-12-15-loop-feedback.sql` | `loop_feedback()`, run by pg_cron every 5 minutes (job `chronos-loop-feedback`) |
| `server/migrations/2026-12-15-loop-join.sql` | `loop_project_join(project, purpose, kinds, expected_seconds, instruction_limit_hours)` and the `cascade` project (Cascade parcel leads; kinds `heartbeat`, `lead_batch`, `parcel_match`, `defect_found`, `alert`, `status`; not watched yet) |

`loop_feedback()` reads `loop_health` and opens at most one instruction per project and action, always through
`loop_instruction_write`: a quiet project that has reported before gets `restart` (for `chronos` the payload names the
standby that should act, the first by name of those heard in 24 hours, as `lib/roles.cjs` takes over); a project with
an error event in the last hour gets `investigate`; an instruction left open past its project's
`instruction_limit_hours` is escalated to `honeycomb` (one `escalate` naming every stuck project) and then expired.
Each new instruction files one alert in `reports`, which the existing `chronos_email_report` trigger emails through
`chronos_email` (Resend, key in Vault); a repeat of the same project and action inside 24 hours is filed but not
emailed. The same action is not opened again for a project while one the loop opened closed inside that project's
window. The engine answers `restart` only with handlers it already allowlists (`reinit`, then `restart-feed`;
`lib/agents.cjs` `LOOP_ALIASES`); nothing the loop does can send, sign or change a limit.

### Which project a device speaks for

Every approved device speaks for exactly one project: its `devices.project`. The ingest function's `{loop:'event'}`
path writes each row as that project, and the decisions function's `instructions` and `close` ops read and close that
project's instructions; neither ever takes a project from the request body. Every device enrolled before this column
existed, and every new one, is `chronos` until the owner moves it with
`select public.loop_device_assign('<pairing code>', '<project>', true);` (the last argument also approves it). Which
event kinds a project may write is checked by `loop_event_write` against `loop_projects.kinds`.

### A second program enrolls a device and signs a loop event

This is the whole contract another program (the Base keeper, `aave-keeper-base`) needs; `lib/device.cjs` and
`lib/sync.cjs` are the engine's own implementation of it.

1. **Key.** One Ed25519 key pair per device, made on the device and never sent (`lib/device.cjs:26-39`, Node
   `crypto.generateKeyPairSync('ed25519')`). The public key goes on the wire as the base64 of its DER SubjectPublicKeyInfo
   (`createPublicKey(sk).export({ type: 'spki', format: 'der' }).toString('base64')`, 60 characters; the server accepts
   `^[A-Za-z0-9+/=]{40,120}$`). A signature is `crypto.sign(null, Buffer.from(message), sk)` in base64 (64 bytes raw).
2. **Enroll** (once, unsigned headers): `POST https://<ref>.supabase.co/functions/v1/release` with body
   `{"op":"enroll","name":"<name>","pubkey":"<spki base64>","ts":"<ms>","sig":"<base64>"}`, where `ts` is
   `String(Date.now())` (13 digits, within 60 s of the server clock) and `sig` signs the string
   `enroll.<ts>.<pubkey>.<name>` (`server/functions/release/index.ts:56-68`, `lib/device.cjs:51-54`). Use a name of at most
   64 characters from `[A-Za-z0-9_ .@-]`: the server stores the name with other characters removed, but checks the
   signature over the name as sent. The answer is `{ok, id, status: 'pending', code}`; `code` is the pairing code.
3. **The owner approves it as the project**, in the SQL editor or the portal:
   `select public.loop_device_assign('<code>', 'keeper', true);`. Until then every signed call answers 403.
4. **Sign every call** (`lib/sync.cjs:17-20`): body = the exact JSON bytes sent; headers `content-type: application/json`,
   `x-device-pub: <spki base64>`, `x-chronos-ts: <String(Date.now())>`, `x-chronos-sig: <base64 Ed25519 over
   "<ts>.<body>">`. No `apikey` or `Authorization` header: the functions are deployed with JWT verification off and check
   this signature instead (`server/functions/ingest/auth.ts:11-26`: 13-digit ts within 60 s, signature, an approved
   device found by its public key). Bodies up to 1,000,000 characters for ingest, 10,000 for decisions.
5. **Write loop events**: `POST https://<ref>.supabase.co/functions/v1/ingest` with
   `{"loop":"event","rows":[...]}`, 1 to 100 rows (`server/functions/ingest/index.ts:109-127`). Each row:
   `kind` (`^[a-z][a-z0-9_]{1,47}$`, and one of the project's `loop_projects.kinds`), `mode` (`live`, `shadow` or
   `mock`; required), optional `severity` (`debug`, `info`, `warn`, `error`, `fatal`; default `info`), `subject` (text,
   at most 200), `payload` (an object, at most 8000 characters as JSON; the server adds `device`), `correlation_id`
   (a uuid) and `idempotency_key` (1 to 128 characters; the same key is stored once per project). The answer is
   `200 {ok: true, project, results: [...]}` with one result per row: `{ok: true, id, duplicate}` or
   `{ok: false, code, ...}` (`bad_row` with `why`, `kind_not_allowed` with `allowed`, `project_disabled`, `bad_mode`,
   `bad_field`). A heartbeat is kind `heartbeat`; the loop counts a project quiet after `expected_seconds` without one.
6. **Read and close instructions**: `POST https://<ref>.supabase.co/functions/v1/decisions` with `{"op":"instructions"}`
   (answers `{ok, project, instructions: [{id, action, reason, payload, created_at}]}`, oldest first, at most 20) and
   `{"op":"close","id":<id>,"status":"done"|"refused","result":{...}}` (`server/functions/decisions/index.ts:37-56`).
   An instruction is closed once; closing is the project's feedback.

### A new project joins the loop

One row and one device, both the owner's, in the Supabase SQL editor:

1. `select public.loop_project_join('<name>', '<purpose>', array['heartbeat', 'status', ...], <expected_seconds or null>);`
   The name is 2 to 32 lowercase letters, digits or `_`; every kind has the event kind's shape; a watched project
   (`expected_seconds` set) must be allowed `heartbeat`. A join never overwrites: the same row again answers
   `duplicate`, a different one `exists`.
2. The program enrolls a device and signs its calls exactly as in the section above, then
   `select public.loop_device_assign('<pairing code>', '<name>', true);`.

From then on its events land as that project, `loop_health` shows it, and `loop_feedback()` asks it to restart or
investigate. A project that runs on no schedule yet stays unwatched (`expected_seconds` null); when it does, set it:
`update public.loop_projects set expected_seconds = <seconds>, updated_at = now() where project = '<name>';`.

`cascade` (Cascade parcel leads) is the first project to join this way. Its IngestionWorker is not in this repository:
the only copy here is the frozen snapshot under `history/hydra-termux/versions/v2.0.0-2026-10-23-vault/`, which is a
record and is not run, so nothing publishes `lead_batch` yet. The program that runs it writes one event per batch:
`{"kind":"lead_batch","mode":"live","subject":"<n> leads, <county>","payload":{"county":"...","leads":<n>},
"idempotency_key":"lb:<batch id>"}`.

### Income

Every confirmed execution (status `success`, a receipt block and a `net_usd`, which only `lib/realized.cjs` writes from
the receipt and your contract's `Arbitrage` event) books one `income_ledger` row: business `chronos`, mode `live`,
currency `USD`, the amount, a tax reserve of 30 % of a positive amount rounded up to the sixth decimal (zero on a loss)
and what is kept. One row per transaction, ever: the first confirmed figure is kept. Each booking writes one
`income_recorded` event to the loop (project `chronos`, mode `live`, idempotency key `income:<tx hash>`).

The portal reads `income_totals` (owner only): one row per business, currency, source and tax-reserve rule with
`entries`, `amount`, `tax_reserve`, `keep`, `first_at` and `last_at`. Source `execution` is this ledger, mode `live`
only; source `manual` is your Other income ledger (`revenue_entries`), with the reserve you entered or, when you entered
none, the same 30 % rounded up to the cent. Shadow and mock rows are never income: `income_not_counted` shows them apart.

## Checking the live project

`portal/real_check.sql` (in the portal bundle) checks the live database is what the code needs: every table and column
exists, row-level security is on, signed-out visitors get nothing, no one may TRUNCATE, every write is covered by an
owner-only policy, and every word the engine sends is accepted. No rows back means it passes. `chronos verify-real`
checks the same from your phone: a signed-out visitor reads nothing. Its `portal-grants` check goes further and compares
the grants rather than the rows: it takes every table and view in `server/schema.sql` and asks the deployed database for
each one as a signed-out visitor, so a relation the schema revokes but the database still lets `anon` select is named
even while it is empty — the permission is the leak, the empty table is luck. Every revoke and grant it prints is copied
verbatim out of `server/schema.sql`, one terminated statement per line, in the schema's order (all the revokes, then the
grants back to `authenticated`), so the block can be pasted into the Supabase SQL editor and run as it stands. Every run
that prints it also writes it to `data/live/grants.sql`, one statement per line and nothing else, so the block can be
pasted from the file instead of copied out of a terminal; a run that finds nothing wrong deletes the file rather than
leave an old block to be pasted over a database that is already closed. It needs
the live project, so it runs in `chronos verify-real`, not in the release gate; the gate's suite checks the other half,
that `server/schema.sql` revokes `anon` on every table and view it creates, and takes `anon` out of the schema's default
privileges so a table created later starts closed too. The engine also asks on its own timer (start-up,
then hourly) and writes the answer to `data/live/grants.json`, which the console shows as `DATABASE GRANTS` on the
overview — `OPEN`, `CLOSED` or `NOT ASKED`, with how long ago it was asked (`asked just now` under a minute) — so the
state is visible without waiting for an alert.
