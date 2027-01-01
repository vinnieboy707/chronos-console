# Chronos — Arbitrum One flash-loan arbitrage console

> **Purpose (plain words):** The Chronos console finds flash-loan arbitrage loops on Arbitrum One across twelve trading venues, tests the exact contract call in a shadow run, and sends a trade only when the rules Chenzo set are met. This repo also holds the one-page site and the deployment manifests.
>
> **Status, verified 2026-12-31:** **PARTIAL.** The console's own gate `node bin/chronos.cjs verify` exits 1 in a fresh clone here ("installed libraries (node_modules) differ from the sealed copy"); `node bin/chronos.cjs test` exits 2 until the test tools are installed (`npm ci`). This repo is the older copy; `chronos-console-v2` is the newer one (same version, 2.17.0). The one-page site is live; the contract at `0x31837899Aa8e17a5EF802A17e86149216545D076` is deployed but inert and unaudited.
> **Needs:** a clean `sh install.sh`, the sealed library check to pass, the full 1521-test suite, a contract audit, and an operator key decision. See `MAINNET-STATE.md`.
> **USB page:** https://vinnieboy707.github.io/chronos-docs/usb/out/INDEX.html

This repository holds the Chronos console, its one-page site, the deployment manifests for that site, and the working
documents around a single unaudited executor contract. Current console version: **2.17.0**.

Chronos is one thing: an arbitrage engine for Arbitrum One with its own executor contract, a terminal dashboard, a
shadow test of the exact contract call, and a promotion rule that only sends when the rules you set are met. The
engine finds loops across twelve Arbitrum venues, quotes survivors through each venue's own quoter, sizes them against
measured per-leg price impact, and counts profit only from receipts of its own contract, net of gas actually paid.

**Status in one line:** the contract is **deployed on Arbitrum One but inert** — an older build than the sealed
artifact, with an operator on chain (`0xf98C…6362`, `operators()=true`, 0.005 ETH) that the console holds no key for,
no receipts on disk and no source on Arbiscan; the site is live; two grant applications are drafted but **not
submitted**. Exact state, including the bytecode mismatch: [MAINNET-STATE.md](MAINNET-STATE.md).
One paste-ready prompt to finish the launch: [LAUNCH-PROMPT.md](LAUNCH-PROMPT.md).

## How to use (beginner)

1. Read the live one-page site: https://chronos-arbitrum-flash-loan-arbitrage-oet5ct.freebuff.site
2. On a computer with Node 18 or later, run the full check from this folder: `(cd tooling && npm ci)`, `(cd ingest/chronos-console && npm ci)`, then `npm run verify`. It must exit 0.
3. Do not deploy or send a trade from this repo without Chenzo's key and approval. The checkout contract is deployed but inert; see `MAINNET-STATE.md`.

## Layout

| Path | What it is |
|---|---|
| `ingest/chronos-console/` | The console package: `bin/chronos.cjs`, `lib/`, `tui/`, `server/`, `contract/`, `test/`, `docs/`, `vendor/deps.tgz`. Sealed — see [docs/RELEASING.md](ingest/chronos-console/docs/RELEASING.md). |
| `ingest/chronos-console/contract/ChronosFlashArbV2.sol` | The audit target and the deployment target: 496 lines, 385 SLOC, Solidity 0.8.24, OpenZeppelin 5.4.0, four lender callbacks, five swap callbacks, three factory lookup conventions. |
| `site/index.html` | The deployed one-page site (30,400 bytes, checked 2026-12-26). No build step. |
| `deploy/worker.js`, `sites.json` | Static Worker (`env.ASSETS.fetch`) and the Sites deployment manifest for `./site`. |
| `supabase/` | Edge functions and project config for the portal side (ingest, insights, alerts, decisions, vault, release). |
| `tooling/` | Research and verification scripts that are not part of the sealed release (chain history, venue checks, strict lint config). |
| `POLICIES.md` | The policy text packed into every release archive alongside the console. |
| `TOOLING.md` | What this workspace has installed, what is missing, and what each missing tool buys. |
| `history/handoff/HANDOFF.md`, `history/handoff/HANDOFF-git.txt` | Historical handoff from the 2.9.21 work. Kept for the record; they are not current state. |
| `MAINNET-DEPLOY-PROMPTS.md` | Thirteen ready-to-paste prompts that walk a mainnet deployment in order, with acceptance checks, stop conditions and rollback. |

## Integrity

One command checks the console against itself, from a map generated out of its own code:

```sh
node tooling/integrity.mjs             # check; exit 1 on any failure
node tooling/integrity.mjs --write     # regenerate MAP.json and MAP.md, then check
node tooling/integrity.mjs --self-test # the five fixture trees, then this tree
```

Two artefacts, both generated and never hand-edited: [MAP.json](MAP.json) (every module, every exported function, its
inputs, returns, writes, refusals and callers, with a sha256 per file) and [MAP.md](MAP.md) (the same, rendered). A plain
run fails when either is stale.

The four parts, and each failure names both sides and the file and line:

- **Contradictions.** A caller reads a field its producer never returns; a table or column the code names is not in
  `server/schema.sql`; a refusal code that nothing handles; a documented default or bound that no longer matches
  `lib/catalog.cjs`, `lib/execpolicy.cjs` or `lib/deploy.cjs`.
- **Integrity.** The tree against `SEAL.json` (the seal's own verifier is the authority), the schema against the code,
  and the three settings catalogs against `.env.scanner.example`. The live catalog leg is read-only and prints
  `not run: …` with the reason when no credentials are set; it is never silently green.
- **Coverage.** A test must CALL a function it imports. An import, or a name in a comment, counts as untested.
- **The ratchet.** `tooling/integrity-budget.json` records the dead-export and untested counts. They may fall, never
  rise: one new dead export or untested function fails the check. Today (`--write`, 12 December 2026): 184 modules,
  1,263 exported functions, 4,793 calls mapped, 0 contradictions, 0 drift, 133 dead exports, 619 untested; the names
  are in `MAP.md`, and lowering a budget number is a deliberate edit, never part of making a check pass.

## Keeper-parity gates

Chronos now runs the keeper standards that apply to it. The seven missing gates are added in `tooling/lib/` and wired
into `npm run standards`, `npm run verify` and the commit trigger; each has a fixture test in
`tooling/test/standards-gates.test.cjs` that proves it fails when its guarded thing breaks. The gate table and data
files are in [TOOLING.md](TOOLING.md). The real console version stays **2.17.0**: the 2.9.80 claim is refuted (2.9.80 was
released 2026-12-04; the tree has moved through 2.10 to 2.17.0), and the stale 2.9.80 labels in `POLICIES.md` and
`site/index.html` were corrected. Supabase project `cgahfflzotplqsanetbb` holds release archives only through 2.9.78
(`releases` table 57 rows, storage bucket `releases` 59 objects); it does not hold the 2.17.0 tree.

## Current facts

Checked 26 December 2026 against this tree, not from memory:

- **Release:** `ingest/chronos-console` package 2.17.0 (`package.json`); the release process is
  [docs/RELEASING.md](ingest/chronos-console/docs/RELEASING.md). The newest Git tag is `v2.9.78`; later packages have
  no tag.
- **What the tree holds right now**, counted from the code by `chronos docs`; run `chronos test` for the pass and skip
  counts on your machine:

<!-- GENERATED:counts -->
| Count | Value | Where it comes from |
| --- | --- | --- |
| Tests | 1524 in 214 files | `test/manifest.cjs` |
| Planted bugs | 635 | `test/mutate.cjs` |
| Verify-real checks | 45 | `lib/realcheck.cjs` |
| Operational logs | 9 | `lib/logs.cjs` |
| Environment names | 74 | `lib/envkeys.cjs` |
| Required numbers | 10 | `lib/config.cjs` |
| Venues | 12 | `venues.json` |
| Sealed code files | 284 | `lib/integrity.cjs` |
| Sealed libraries | 7 | the lockfile's runtime closure |
<!-- /GENERATED:counts -->
- **Site:** `https://chronos-arbitrum-flash-loan-arbitrage-oet5ct.freebuff.site` answered HTTP 200 on 2026-12-26 with
  the "Chronos · control plane" page (6,901 bytes), not `site/index.html` (30,400 bytes, sha256 `2ab3b204…`); that
  deployment does not serve this file.
- **Command center page:** live at `https://vinnieboy707.github.io/chronos-docs/app/`, HTTP 200, ten read-only views
  built from a `chronos center --json` snapshot by `deploy/centerapp/build.mjs`; the page shows the cloud loop
  heartbeat card and readiness check from the newest snapshot.
- **Cloud engine loop:** a Supabase Edge Function `cloud-engine` called by pg_cron top `chronos-cloud-engine` every
  minute (watchdog `chronos-cloud-watch` every 5 minutes, ntfy topic `chenzo-keeper-7f3a91bd`). Live read 2026-12-27
  11:14 PT: pass 1, block 537227285, six V3 routes quoted, heartbeat row `chronos-engine@supabase-cloud` in
  `public.heartbeats`. Cost $0; no device on. It holds no key, signs nothing and sends nothing (mode SHADOW).
- **Contract:** deployed 2026-11-26 at `0x31837899aa8e17a5ef802a17e86149216545d076` (tx `0x393f3a92…ef67`, block
  527701563), owned by `0xbdf5cc5f…407a`, unpaused, 0 ETH, WETH cap set to 17.655, 6 of 9 routers allowed, and **one
  operator** on chain (`0xf98C…6362`, `operators()=true`, 0.005 ETH) that the console holds no signing key for, so it
  cannot trade yet. Its bytecode is 14,020 bytes against the sealed artifact's 14,089 — a different
  compilation — and `data/deployments.jsonl` was never written, so the console holds no receipt of the deployment.
  Never audited; source not verified on Arbiscan. Every earlier "never deployed" statement in this repository was
  wrong and is corrected in [MAINNET-STATE.md](MAINNET-STATE.md). That mismatch is why the grant applications describe
  the contract as pre-launch, and why deploying the sealed artifact would mean a new address.
- **Engine:** last recorded scan at block 528,862,023 — 423 markets, 197 usable, 448–460 routes enumerated and quoted,
  12 sized, 0 cleared the profit floor. Independent real check at block 529,217,163 on chain 42161.
- **Grants:** the Arbitrum Security Program application (Tally, `?program=asp`) is first; the Uniswap Foundation Open
  Grants application (HubSpot) is second and gated on evidence of use by independent teams. Neither is submitted. The
  form text lives in two Freebuff documents — *ASP submission pre-flight* and *UF Open Grants — paste sheet* — and the
  strategy in *Chronos grant pack*; nothing in this repository duplicates it.

## Quick start on Linux

Node.js 18 or newer is the only prerequisite. From the repository root:

```sh
cd ingest/chronos-console
sh install.sh --no-auto --no-service   # offline: unpacks vendor/deps.tgz and installs ~/.local/bin/chronos
node bin/chronos.cjs verify            # 228 code files + 7 libraries must match the shipped seal
node bin/chronos.cjs doctor            # settings, policies, nodes, services (read-only)
```

Without `--no-auto --no-service`, `install.sh` also starts the background engine and runs `chronos autopilot`. Settings
live in `ingest/chronos-console/.env` (mode 600; git-ignored, and not in this repository): `chronos setup` fills them one
tested value at a time and `doctor` names what is still missing. Nothing above signs or sends a transaction.

`npm ci` alone is not this install: the seal covers the runtime libraries too, so `verify` fails until `install.sh` has
unpacked the sealed bundle.

## Strict lint, TypeScript and verify

Run from the repository root:

```sh
npm run verify
```

Install the tooling dev dependencies once with `(cd tooling && npm ci)`, then run `npm run verify`. `npm run verify` runs, in order, ESLint with `--max-warnings 0` (`tooling/.eslintrc.strict.cjs`), strict TypeScript (`tooling/jsconfig.strict.json`), the strict checks and the full console test suite, and stops on the first failure. The ESLint preset includes `chronos/no-empty-catch`, `chronos/no-swallowed-promise` and `chronos/no-floating-promise`. It covers every active `.js`, `.mjs` and `.cjs` file; the retired `history/` archive and `tooling/integrity-fixtures/` are excluded. The TypeScript settings enable `strict`, `noImplicitAny`, `strictNullChecks`, `noUncheckedIndexedAccess`, `noUnusedLocals` and `noUnusedParameters` over the edge functions and the scrape route. The repository has no Java or Gradle files.

## Commands

Run from `ingest/chronos-console` (the installed `chronos` command points at the same entry point):

```sh
node bin/chronos.cjs doctor                 # settings, policies, nodes, services
node bin/chronos.cjs verify                 # code against its integrity seal
node bin/chronos.cjs test                   # the full suite
node bin/chronos.cjs release-check --fresh  # the release gate: every check, none skipped
node bin/chronos.cjs deploy --v2 --plan     # every deployment transaction and its worst-case cost, nothing sent
node bin/chronos.cjs watch-allow            # what the contract allows vs what venues need (read-only)
node bin/chronos.cjs verify-real            # every stand-in's real counterpart, sends nothing
```

A release follows [docs/RELEASING.md](ingest/chronos-console/docs/RELEASING.md) in full: change, test, bump, document,
`seal --yes`, `build`, `release-check --fresh`, `rehearse`, publish, and `main` tagged at the released tree.

## Rules this repository works under

- **No secret is ever printed, committed, or pasted into a chat.** Settings live in `.env` (mode 600) or the owner's
  keystore; the executor key lives in Google Cloud KMS and is never exported.
- **Every send is approved by the owner.** `chronos deploy` and `chronos payout` show each transaction's cost and wait
  for a typed `YES`; the engine sends only inside its promotion rules.
- **A failing check is fixed, not skipped.** The gate exists because a green run of a weakened check has shipped a
  broken archive before.
- **No deployment while the Arbitrum Security Program application is pending.** "Pre-launch and unaudited" is the
  application's operative claim; deploying mid-review makes it false. See
  [MAINNET-DEPLOY-PROMPTS.md](MAINNET-DEPLOY-PROMPTS.md), prompt P0.

## Deploying the site

The site is static: edit `site/index.html`, then deploy `sites.json` (entrypoint `worker.js`, `assetsDirectory ./site`,
`spa: true`) through the Sites tooling. Preview and production are separate environments; publishing production is the
owner's call.

## The command center app page

`chronos center` is the console's read-only web app. `node deploy/centerapp/build.mjs --telemetry <snapshot> --out
<folder>` turns `ingest/chronos-console/web/center/` plus a `chronos center --json` snapshot into a static folder
(`index.html`, `app.js`, `style.css`, `api/telemetry`). It is published on GitHub Pages from `vinnieboy707/chronos-docs`
as `app/`: `https://vinnieboy707.github.io/chronos-docs/app/`. Its paths are relative, so it works under any sub-path.
The numbers are the snapshot written at build time and the page header shows that time. See `deploy/centerapp/README.md`.

## The cloud engine loop (runs with every device off)

Chronos now keeps a cloud loop alive on Supabase project `cgahfflzotplqsanetbb` at $0 on the free tier, with no
GitHub Action and no device on:

- **`cloud-engine` Edge Function** (`ingest/chronos-console/server/functions/cloud-engine/`): one bounded pass per
  call. It reads Arbitrum One at one pinned block (chain id, block, gas price, contract owner and paused, Aave V3
  flash premium and ETH price), quotes real USDC -> WETH -> USDC cycles across the three V3 venues with a working
  QuoterV2 (`uniswap_v3`, `pancake_v3`, `sushi_v3`), prices every route after flash premium and gas, then writes
  `public.heartbeats` (`chronos-engine@supabase-cloud`, mode `SHADOW`, `sends: false`), `public.cloud_scans` (one row
  per pass with every measured route) and every route with net above zero to `public.opportunities`. It also writes
  the project-loop heartbeat event. A failed chain read or a tick where no quote answers writes no heartbeat.
- **Schedule** (`server/migrations/2026-12-27-cloud-engine.sql`): pg_cron `chronos-cloud-engine` calls
  `public.chronos_cloud_tick()` every minute; that reads the scheduler key from Supabase Vault (`chronos_cloud_key`)
  and POSTs the function through pg_net with the `x-chronos-cloud-key` header.
- **Watchdog** `chronos-cloud-watch` every 5 minutes (`public.chronos_cloud_watch()`): fails when the cron job is
  missing or inactive, when the heartbeat is older than 300 s or a BOOT row, or when the newest cloud scan is older
  than 300 s. It writes a critical `public.reports` row, posts to ntfy (`chenzo-keeper-7f3a91bd`), repeats every
  15 minutes while down, and sends one "back" alert on recovery. `public.cloud_watch_state` keeps it to one alert
  per outage.
- **Check it:** `cd ingest/chronos-console && node tools/cloudloop-live.mjs` exits 0 only when the schedules exist
  and the heartbeat and scan are fresh (exit 1 otherwise, naming each failed check). `--write-snapshot
  data/cloud_heartbeat.json` writes the read for `chronos center --json` and the live page.
- **Set the scheduler key once:** `node ingest/chronos-console/tools/cloudloop-setup.mjs` (needs
  `SUPABASE_ACCESS_TOKEN`; writes the same random key to Vault and to the cloud-engine function secret; prints
  names only).
- **What it cannot do:** run the full Node engine (the engine service under PM2). That needs a long-lived process, ethers and a
  local `data/` folder (and websocket feeds), which a Supabase Edge Function does not provide. The full 24/7 engine
  still needs a host. The $0 option already written up in `ci/oracle/README.md` is an Oracle Cloud Always Free VM
  (needs Chenzo's Oracle account); the paid option is `cloud/gcp-setup.sh` (needs his Google Cloud account and
  billing, do not start without his yes). Until one of those runs, the cloud loop keeps the heartbeat and real scan
  records alive and the full engine runs whenever his phone does.

## Credits and acknowledgments

Chronos is a thin layer of policy and verification over protocols, data services and infrastructure built by other
people. Credit for those belongs to their authors and maintainers; nothing here implies affiliation with or endorsement
by any of them, and every name and mark remains its owner's. Services this device holds no key for are marked **not yet
enabled** — the code path exists, the switch does not.

### Chains and execution

- **Arbitrum One and Offchain Labs** — the chain the engine trades on, and the free sequencer feed that triggers its scans.
- **OP Mainnet and the Optimism collective**, and **Base and Coinbase** — known to `chronos chains`; view-only until a
  chain registry replaces the hardcoded chain id.
- **Ethereum and the EVM client teams**, and **Multicall3** for batched reads.

### Lending and liquidity protocols

- **Aave V3** — flash loans, reserves and the price oracle.
- **Balancer V2** — zero-fee flash loans and the Vault.
- **Morpho Blue**, **Uniswap V2, V3 and V4** (PoolManager, QuoterV2), **Sushi**, **PancakeSwap**, **Camelot and
  Algebra**, **Ramses**, **Dromos** and **Curve StableSwap-NG**.

### On-chain data and APIs

- **Alchemy** — primary RPC (enabled).
- **Etherscan V2** — receipts, competitor trades and liquidation reads (enabled for Arbitrum One; its Free tier does
  not serve Base).
- **Blockscout** — independent witness and fallback (enabled).
- **dYdX v4 public indexer** — perpetuals, basis and funding (enabled, no key).
- **1inch** — routing, prices and liquidity sources (enabled: `ONEINCH_API_KEY` in `.env`, set by `chronos keys inject` and accepted live on Arbitrum One by `verify-real`).
- **bykaranteli** — liquidation feed (**not yet enabled**: its free account key is not set).
- **Infura**, **Chainstack**, **GetBlock**, **dRPC**, **Ankr** and **SwiftNodes** — alternate nodes the console can fail
  over to (**not yet enabled**: no key for any of them).

### Services and cloud

- **Supabase** — Postgres, Edge Functions, Realtime, Vault, pg_cron and pg_net for releases, the portal, alerts, the
  price-move relay and the cloud engine loop (enabled; the loop runs every minute at $0).
- **Resend** — alert email through the reports trigger, server-side in the Supabase project.
- **GitHub and GitHub Actions** — source and the release gate. CI has never executed a step: the job is created and no
  runner takes it ([releasing](ingest/chronos-console/docs/RELEASING.md#ci-has-never-run-a-step)). Both repositories are
  public, with secret scanning and push protection on.
- **Google Cloud KMS** — HSM executor signing (**not yet enabled**: `CHRONOS_EXECUTOR_KMS_KEY` is unset).
- **Google Drive and rclone** — the key pull on update (**not yet enabled**: Drive is not linked).
- **Google Gemini** (**not yet enabled**: `GEMINI_API_KEY` is unset), and **OpenRouter** and **Anthropic** — the VP and
  the analyst (**not yet enabled**: no key on this device, so that leg is off).

### Programming software

- **Node.js** and its standard library; **ethers v6**, the only runtime dependency; **OpenZeppelin Contracts**;
  **solc**; the **Ethereum Development Runtime** test chain; **Playwright** and **ws** in development and tests.
- **Termux:API** for Android notifications and speech (**not yet enabled** on this device: `termux-api` is not
  installed), and the `tar`, `sha256` and shell tooling that carry installs and releases.
