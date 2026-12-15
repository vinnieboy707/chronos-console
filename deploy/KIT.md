# Deploy kit — the files a device needs, gathered once

**INPUT** `site/`, `deploy/worker.js`, `sites.json`, `ingest/chronos-console/{vendor/deps.tgz,SEAL.json,package.json,package-lock.json}`
**OUTPUT** `chronos-deploy-kit-<sha256:12>.tgz` (default `/tmp`)
**OWNER** ops · **REVIEWER** risk

`./deploy/pack.sh` stages exactly the paths above and writes one archive. It exists so a device can be brought up
without a rebuild and without a download: the website is already static, and the console's runtime library is already
unpacked into `vendor/deps.tgz`.

The kit is **read-only material**. It contains no key, no `.env`, no console archive, and nothing in it signs, sends or
changes chain state. Verifying it reads hashes only.

## What is inside

| Path | Why a device needs it |
|---|---|
| `kit/site/` | the whole static front end (HTML, CSS, any shipped JS) — served as assets |
| `kit/deploy/worker.js` | the Worker that answers every request from those assets |
| `kit/sites.json` | the deploy manifest: entrypoint, compatibility date, module list, `assetsDirectory` |
| `kit/ingest/chronos-console/vendor/deps.tgz` | the 7 runtime libraries, offline; no `npm install` needed |
| `kit/ingest/chronos-console/SEAL.json` | 187 code hashes + the library set `verify` compares against |
| `kit/ingest/chronos-console/package.json` | version and scripts, so `chronos` reports the same version |
| `kit/ingest/chronos-console/package-lock.json` | the exact dependency graph, if a device ever does use npm |

## What a device does, in order

1. **Check the digest before opening it.** Compare the archive's `sha256` with the value the packer printed.
   `sha256sum chronos-deploy-kit-<digest>.tgz` must match exactly; a mismatch means the file was altered in transit and
   must not be extracted.
2. **Website lane.** Extract, then deploy `kit/site/` as assets with `kit/deploy/worker.js` as the entrypoint, using
   `kit/sites.json` as the manifest. There is no build step and no dependency install: the pages are static and the
   Worker only calls `env.ASSETS.fetch(request)` (or the routes it ships).
3. **Console lane.** Put `vendor/deps.tgz`, `SEAL.json`, `package.json` and `package-lock.json` beside the console
   (`ingest/chronos-console/`). Then either run `sh install.sh`, which unpacks the library offline, or unpack it yourself:
   `tar xzf vendor/deps.tgz -C node_modules`, then `node bin/chronos.cjs verify`.
   The only acceptable result is `✓ integrity: 187 code files + 7 libraries match the seal`.
4. **Stop there.** A kit install is not a send and not a publish. Anything that signs, deploys a contract, allowlists a
   factory or pays out is a separate action with its own trigger and the owner's typed `YES`.

## What it refuses to pack

`pack.sh` exits non-zero and writes no archive when the staged tree holds any of:

- a `.env` variant (`.env`, `.env.local`, `.env.production`, …), except a `*.example` template
- the name of a raw signing key: `GAS_WALLET_PRIVATE_KEY`, `TAX_RESERVE_WALLET_PRIVATE_KEY`, `PAYOUT_WALLET_PRIVATE_KEY`
- a `chronos-console-*.tgz` archive — those carry `.env` by design and are credential carriers

A refusal is the correct outcome, not a bug: it means the input tree is not safe to hand to a device.

## No scheduled handler in the Worker, on purpose

`deploy/worker.js` has a `fetch` handler only. Do not add a `scheduled()` (cron) heartbeat check to it: that job
already runs inside the database, where it costs no API call and needs no key in the Worker.

- **What watches heartbeats:** `public.chronos_watchdog()`, scheduled by pg_cron as `chronos-watchdog` every 5 minutes
  (`ingest/chronos-console/server/schema.sql`, the "watchdog (pg_cron, every 5 minutes)" block). An engine whose
  newest heartbeat is older than 15 minutes gets ONE critical `reports` row; `public.watchdog_state` keeps it to one
  for the whole outage, and one "Engine back" row is written at recovery.
- **Deployed:** the schema that holds it is recorded as applied in `ingest/chronos-console/server/DEPLOYED.json`
  (the `schema` fingerprint), and `chronos release-check` fails if the file and that record ever differ.
- **What still stops the alert reaching you:** a critical `reports` row is emailed by the `chronos_email_report`
  trigger through Resend, and that send is refused until the Resend key is in Supabase Vault. That is the open
  ledger item `integrations-three-push-paths-are-stopped-email-`; finishing it is the whole fix, not a second watchdog.
- **The devices do not poll each other for this.** A standby's takeover (`lib/roles.cjs`) reads the `engines` list
  that comes back in the insights call the engine already makes for route insights and chain signals
  (`lib/daemon.cjs`, the nearMiss block); it adds no request of its own, and an alert cannot replace it, because a
  takeover is an action on the device, not a message.

## Not in the kit

`node_modules/`, `data/`, `.git/`, `.env` files, built `chronos-console-*.tgz` archives, logs and screenshots. The kit is
seven paths and nothing else; that list is the contract, and `pack.sh` copies it explicitly rather than globbing.
