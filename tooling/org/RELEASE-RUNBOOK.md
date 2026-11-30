# Release runbook — every new version, in this order

The release gate (`chronos release-check`, 9 gates) REFUSES to package a version
that skips any of this. This file is the human sequence behind it.

## 0. Version bump (gate: version)

- `package.json` version + a `## X.Y.Z — <date>` entry at the top of `CHANGELOG.md`.
- No entry, no package. The entry states the profit path (what route it unlocks,
  what cost it cuts, or what measurement it enables) — a version with no
  profit-path note does not ship. Garbage rule: if it can't make money, it doesn't go out.

## 1. Core files (gates: syntax, tests)

- `chronos unlock` → change → `npm test` (104 pass, 0 fail, 1 skipped is the bar).
- New venue kind ⇒ new quoter branch + mocks + tests (never reuse another family's ABI).

## 2. Schema (gates: server, docs/schema)

- Edit `server/schema.sql` (tables, views, policies, functions, cron).
- Apply to the Chronos project SQL editor (`LIVE-LINKS.md` → SQL), then verify:
  table count, `reports_kind_check`, `route_stats` killer list, `SELECT * FROM cron.job;`
  (watchdog, retention, prune-moves).
- `docs/API.md` schema table block regenerates via `chronos docs` — never hand-edit it.

## 3. Endpoints / edge functions (gate: server)

- Changed `server/functions/<name>/index.ts` or `auth.ts`?
  Deploy via dashboard → Edge Functions, or `supabase functions deploy <name>`
  (needs an access token; JWT verification stays OFF — routes check device signatures).
- Record fingerprints (`DEPLOYED.json`) the same way the gate checks them.

## 4. Webhooks (no gate — checklist)

- `CHRONOS_ALERT_WEBHOOK_URL` / `CHRONOS_WEBHOOK_URL` point at the `alerts` function;
  unchanged across versions unless the route changes. Test with a `verify` event.

## 5. Workflows / cron (live in schema)

- Watchdog (5 min), retention (daily), pool-move prune (15 min) ship inside
  `schema.sql`. After applying: `SELECT jobname, schedule FROM cron.job;` must show all three.

## 6. User journey (gate: counterparts; portal bundle)

- Portal `real_check.sql` green against the live DB (tables, RLS, no anon access,
  no TRUNCATE, every engine word accepted). Portal ships separately — its URL goes in
  `LIVE-LINKS.md` when known.

## 7. API routes / docs (gate: docs, settings)

- `chronos docs` regenerates README, ARCHITECTURE, API, settings, example env.
  `docs --check` must pass. New setting ⇒ documented once in `lib/catalog.cjs`.

## 8. Supabase push + seal

- Schema applied (step 2) + functions deployed (step 3) + `DEPLOYED.json` current.
- `npm test` → `docs --check` → `seal --yes` → `verify` → commit with the proof.

## 9. Money check (the only metric that matters)

- First keyed rescan after the release: venues passing checks, quotes flowing,
  Dromos/Ramses spreads visible. Record the verdict in `HANDOFF.md`.
- Shadow episodes > 0 before any executable flip. No episodes, no live — any version.
