# Command center page — the console's read-only app on a public URL

**INPUT** `ingest/chronos-console/web/center/{index.html,app.js,style.css}` and a `chronos center --json` snapshot
**OUTPUT** `index.html`, `app.js`, `style.css`, `api/telemetry` — a static folder any static host can serve
**OWNER** ops · **REVIEWER** risk

The Chronos Console is a private CLI that keeps its keys and its state on the device. The one web app it ships is
`chronos center`: ten read-only views (readiness, heartbeat, market, route detail, deploy plan, receipt, money,
operations, research, audit). Locally it is a Node server on `127.0.0.1:8787` with `GET /api/telemetry`; this script
turns it into the same page on a static host, with the snapshot as `api/telemetry`. There is no key, no write route
and no signing in the page, and the script refuses a snapshot that looks like it holds a secret.

## Build

From the repository root:

```sh
cd ingest/chronos-console && node bin/chronos.cjs center --json > /tmp/chronos-telemetry.json; cd - >/dev/null
node deploy/centerapp/build.mjs --telemetry /tmp/chronos-telemetry.json --out <checkout-of-chronos-docs>/app
```

## Host: GitHub Pages on `chronos-docs` ($0)

`vinnieboy707/chronos-docs` publishes `main` at `https://vinnieboy707.github.io/chronos-docs/`. The built folder is
committed there as `app/`, so the live URL is `https://vinnieboy707.github.io/chronos-docs/app/`. Its paths are
relative (`style.css`, `app.js`, `api/telemetry`), so the page also works under any other sub-path or host.

The numbers are the snapshot written when the folder was built; the page header shows that time. To refresh, rebuild
on the device with the engine state you want shown and push the folder again.

## What it refuses

- A telemetry file that is not JSON or is not a `chronos center --json` document.
- A snapshot with a private key block, a 32-byte hex value, or a value under a secret setting name.
- A source page that no longer has the three paths this copy rewrites.
