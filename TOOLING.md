# TOOLING — what this workspace has, what it needs, what it costs

Written 2026-11-30. Two audiences: this repository's CI, and the machine that runs the engine.

## Installed and working

| tool | present | used for |
|---|---|---|
| Node 24.22.1 | yes | every console command; the phone runs 24.17.0 |
| npm | yes | `npm ci` in `ingest/chronos-console` |
| ganache | yes (devDependency) | the test suite, including contract probes |
| solc 0.8.24 (solcjs) | yes | the V2 artifact and its hash gate |
| GitHub Actions | yes (`.github/workflows/gate.yml`) | production audit → seal verify → release gate on every push; `contents: read`, one run per ref, manual dispatch |
| GitHub Dependabot | yes (`.github/dependabot.yml`) | weekly grouped version updates for both npm trees and the workflow actions |
| Supabase (Project "Chronos") | yes (edge functions + D1-style Postgres + storage + Realtime) | releases, ingest, insights, alerts, decisions, vault |
| GCP Cloud KMS + Secret Manager | designed in (`cloud/gcp-setup.sh`) | HSM executor key for the cloud engine |
| Etherscan API | yes, free tier | witness blocks, liquidations read |
| 1inch API | yes | liquidity checks |
| OpenRouter | yes | VP narration (key is status-checked, never billed by checks) |

## Missing, and what each one buys

Ordered by what it unblocks. Free tools first: none of the first four costs money.

| tool | install | buys you | cost |
|---|---|---|---|
| **Foundry** (`forge`, `cast`) | `curl -L https://foundry.paradigm.xyz \| bash && foundryup` | real EVM tests for `ChronosFlashArbV2.sol`: fuzz the fee maths, invariant "never negative net", `forge script` for reproducible deploys. The current contract tests are JS probes against ganache — good, but no fuzzing. | free |
| **Slither** | `pipx install slither-analyzer` + `solc-select install 0.8.24` | static analysis the 10.0 audit will ask for: reentrancy, unchecked calls, access control. Run in CI so a regression can't land. | free |
| **Echidna** or `forge test --invariant` | `pipx install echidna` or Foundry only | property tests: "the owner can never be drained", "a failing leg always reverts". This is the machinery behind an audit you can trust. | free |
| **c8** | `npm i -D c8` | coverage %, and a floor so a new file cannot ship untested. | free |
| **Tenderly** (simulation + alerts) | tenderly.co, free tier then ~$50/mo | simulate a live route before sending; alert when a tx reverts in the wild. Replaces "watch the logs and hope". | free → $50/mo |
| **Paid RPC** (Alchemy or QuickNode) | their dashboard, ~$0-49/mo | your `ARB_RPC_URL_2` is **429ing right now** and the scanner is paced to one scan per 3,161 s on it. A paid tier at ~2,000 CU/s ends the pacing. | $0-49/mo |
| **Etherscan API Pro** | etherscan.io/apis, ~$199/mo | **required for Base**: your own `verify-real` says "Free API access is not supported for this chain". Also lifts the 5/s limit on Arbitrum. | $199/mo |
| **Independent audit** | 2-3 firms, quote | the only thing that turns "not externally audited" into 10.0. Budget 2-6 weeks and $15k-60k for a contract this size, or a competitive audit program (~$5k). | $5k-60k |
| **Secret storage for the owner key** | already have GCP KMS, or 1Password CLI / `age` | the owner keystore is passphrase-encrypted on the phone, which is right; the *passphrase* should live somewhere with a recovery path. | $0-10/mo |
| **Uptime + log sink** (Better Stack / Grafana Cloud) | free tier → ~$25/mo | the persistent engine logs currently live only on the device; a reboot loses the tail. Free tiers cover one service. | $0-25/mo |

## Keeper-parity gates (standards)

Seven gates mirror the `aave-keeper-base` standards that apply to Chronos. They live in `tooling/lib/`, run offline,
print no key, and are wired into `node tooling/triggers.mjs run commit`, `npm run standards` and `npm run verify`.
Each has a test in `tooling/test/standards-gates.test.cjs` that breaks its guarded thing (`--root` fixture) and proves
the gate exits 1, then restores it and proves exit 0.

| Gate | Command | Guards | Data / doc |
|---|---|---|---|
| Stats and version | `npm run gate:stats` | stored figures keep value + n + window + source + bound and match the tree; README counts match; package.json version matches every console doc, README, `site/index.html` and the POLICIES.md title | `tooling/lib/stats-baseline.json` |
| Known errors | `npm run gate:known-errors` | every past fault names a hex fix commit, a guarding test that exists and a source file that exists | `docs/KNOWN-ERRORS.md` |
| Money plan | `npm run gate:money-plan` | every blocker has state, resolving source, PT read time and owner; the four required blockers are present | `docs/MONEY-PLAN.md` |
| Webhook routing | `npm run gate:webhook-routing` | every code event kind has a route row, receivers exist, money/failure events go to Chenzo | `tooling/lib/webhook-routing.json`, `docs/WEBHOOK-ROUTING.md` |
| Rate budget | `npm run gate:rate-budget` | every pacer host has a row with the matching `components.cjs` gap; documented limits carry a source and a budget below them; no guessed limit | `tooling/lib/rate-budget.json`, `docs/RATE-BUDGET.md` |
| Proof register | `npm run gate:proof-register` | every source line still says its quote and every guarding test title exists | `tooling/lib/proof-register.json`, `docs/PROOF-REGISTER.md` |
| Self-maintain | `npm run gate:self-maintain` | every running job has its files, a doc home and an existing gate script | `tooling/lib/self-maintain.mjs` |

The existing standards already in the repo: strict lint with zero warnings (`npm run lint`, eslint `--max-warnings 0` with the
aave-keeper-style no-empty-catch / no-swallowed-promise / no-floating-promise rules), strict typecheck (`npm run
typecheck`), strict mode (`chronos strict` + `tooling/audit.mjs --strict` + handoff audit), docs check (`chronos docs
--check`), vocabulary check (`test/vocabulary.test.cjs`), rule tests (`scripts/check-rule-tests.mjs`).

## Counted from the code

`chronos docs` writes this table and `docs --check` fails when it disagrees with the code, so a total here cannot drift
the way the hand-typed ones did — two of them had already gone stale before anyone noticed.

<!-- GENERATED:counts -->
| Count | Value | Where it comes from |
| --- | --- | --- |
| Tests | 1515 in 212 files | `test/manifest.cjs` |
| Planted bugs | 635 | `test/mutate.cjs` |
| Verify-real checks | 45 | `lib/realcheck.cjs` |
| Operational logs | 9 | `lib/logs.cjs` |
| Environment names | 74 | `lib/envkeys.cjs` |
| Required numbers | 10 | `lib/config.cjs` |
| Venues | 12 | `venues.json` |
| Sealed code files | 283 | `lib/integrity.cjs` |
| Sealed libraries | 7 | the lockfile's runtime closure |
<!-- /GENERATED:counts -->

## What "10.0 grade" actually requires, mechanically

1. **Fuzzing and invariants on the contract** — Foundry + Echidna. This is what an auditor looks at first.
2. **Static analysis in CI** — Slither, failing the build on high severity.
3. **Coverage floor** — c8, so no untested branch ships.
4. **A second pair of eyes on the money path** — a paid audit; there is no substitute and no shortcut.
5. **Redundancy in the data path** — two paid RPCs, one websocket, so a 429 cannot silently stop the scanner.
6. **A record that survives the device** — off-device log sink and daily report already in Supabase; add an uptime check that pages you.
7. **Thirty days of documented net-positive results** — no tool replaces this; it is the evidence.

## Current gaps this workspace can close today (free)

- `npm audit` reports **36 vulnerabilities (2 low, 6 moderate, 22 high, 6 critical)** — all of them in the test/build toolchain (ganache and the ws it bundles, webpack, mocha, api-extractor, solc's tmp and their neighbours), none installed on a device. The runtime path is clean: `npm audit --omit=dev` reports **0**. Two causes were behind the numbers here that said otherwise: ethers 6.17.0 pinned ws 8.21.0, which an advisory covers (now forced to 8.23.0 through an `overrides` entry), and the lockfile left ganache's 364 nested build packages unflagged as dev, so npm counted them as production even though the root closure is nine packages of ethers. With both fixed, a clean `npm ci` installs all 356 packages and the production view audits at 0. The production audit now runs in CI (`.github/workflows/gate.yml`, right after `npm ci`), so the runtime tree cannot regress quietly; the full audit stays a local judgement call, since its findings are all in tools a device never installs.
- CI does not run `release-check`, so the gate's extra checks (contract hash, server/client match, planted bugs) only run by hand. One line in the workflow fixes that.
- No fuzz test exists for `v2FeeBps`, the exact area that produced the silent-donation bug.
