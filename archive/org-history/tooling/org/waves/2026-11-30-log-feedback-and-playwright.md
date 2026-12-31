# Honeycomb wave — log feedback and a real browser, 2026-11-30

**Direction:** make the log reader feed back into the product (not just print), and bring Playwright in properly: ingest
the docs that matter, integrate one loader, and run the two MetaMask tests in a real Chromium. Every number comes from a
command run in this session.

## Instrument check

| Check | Command | Result |
| --- | --- | --- |
| Playwright library present | `node -p "require.resolve('playwright')"` | resolves; `chromium` API present |
| Browser installed | `npx playwright install --only-shell chromium` | `chromium_headless_shell-1255` in `~/.cache/ms-playwright` |
| Can it start on this box | `chromium.launch()` | **failed**: `libglib-2.0.so.0: cannot open shared object file` (no sudo, no apt lists) |
| Rootless fix | 103 debs into `/tmp/pwroot`, `CHRONOS_PLAYWRIGHT_LIBS` | **launch ok 159.0.8154.6**, `about:blank` rendered |

## Playwright docs ingested

| Doc | What was taken |
| --- | --- |
| [Library](https://playwright.dev/docs/library) | library mode is `npm i playwright` (not `@playwright/test`); `browserType.launch()`; no second test runner — the suite stays `node --test` |
| [Browsers](https://playwright.dev/docs/browsers) | `npx playwright install --with-deps chromium`; `--only-shell` for headless-only; system requirements |
| [CLI](https://playwright.dev/docs/test-cli) | `install --dry-run` to see the exact binary and URL before downloading |
| [Docker](https://playwright.dev/docs/docker) | root disables the sandbox in containers; relevant to why `--no-sandbox` is sometimes needed |

## What changed

| File | INPUT | OUTPUT | OWNER | REVIEWER |
| --- | --- | --- | --- | --- |
| `lib/logs.cjs` | data dir, hours | `logPath()` (the only way a path is built), `recent()` (last-day error lines) | ops | auditor |
| 8 writers (`daemon`, `service`, `health`, `notify`, `autoupdate`, `keyagent`, `drivepull`) | — | all build paths through `logPath`; no `.log` literal anywhere else | ops | auditor |
| `lib/health.cjs` | `S.logIssues` | a recent log error becomes a dashboard problem (banner, bell, `errors.log`) | ops | auditor |
| `lib/daemon.cjs`, `tui/app.cjs` | the reader | feed `logIssues` into the problem list each tick | ops | auditor |
| `bin/chronos.cjs` | `chronos doctor` | new `LOGS` section: each log, its size, and recent errors | ops | auditor |
| `test/browser.cjs` | — | one optional loader: probe once, skip with the exact fix, honour `CHRONOS_PLAYWRIGHT_LIBS` | harness | auditor |
| `test/walletbridge.test.cjs` | the loader | browser tests skip via `t.skip(b.why)`, never silently pass | bridge | risk |
| `package.json`, lock | `npm i -D playwright` | `playwright 1.65.1` pinned | release | auditor |
| `docs/TESTING.md`, `lib/envkeys.cjs` | docs | setup + rootless path documented; the variable is a registered test setting | docs | auditor |
| `POLICIES.md`, `POLICY-MATRIX.md`, checker | the rule | `BROWSER` row + checks (loader used, explicit skip, docs URL, dev dependency) | policy | auditor |

## Proofs

| Probe | Result |
| --- | --- |
| browser tests with the libraries | **4/4 pass**, 2.8 s + 0.23 s (deploy through the page, owner is the MetaMask account, setup step on chain, rejection sends nothing) |
| browser tests without them | **2 skipped**, reason: "Chromium cannot start here … run npx playwright install --with-deps chromium, or point CHRONOS_PLAYWRIGHT_LIBS at the browser's shared libraries"; other 2 still pass |
| log feedback | `HEALTH.problems({ logIssues: [...] })` yields `log:crash`; `recent()` drops a 3-day-old crash and keeps a fresh one |
| writer discipline | static scan: no `lib/*.cjs` line builds a `.log` path outside `logPath()` |
| `chronos doctor` | prints the `LOGS` section from the reader |

## Verification

| Check | Command | Result |
| --- | --- | --- |
| Logs + strict | `node --test test/logs.test.cjs test/strict.test.cjs` | 12/12 pass |
| Walletbridge (browser) | `CHRONOS_PLAYWRIGHT_LIBS=… node --test test/walletbridge.test.cjs` | 4/4 pass |
| Policy | `node tooling/lib/policy-consistency.mjs` | green with the BROWSER and LOG sections |
| Docs | `chronos docs --check` | matches |
| Release gate | `release-check` with the browser libraries | 10/10, browser tests running inside the suite |

## Handover

- This VM has no root and no apt lists; the browser runs from `/tmp/pwroot` (ephemeral). A durable machine should run
  `npx playwright install --with-deps chromium`; the docs give both paths.
- Nothing pushed. Owner-side items unchanged (allowlist signatures, `MAX_DAILY_DRAWDOWN_USD`, Alchemy capacity, three
  stale wallet-key Secrets, push authorization).
