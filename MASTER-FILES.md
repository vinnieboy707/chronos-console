# MASTER FILES — one authoritative file per name

Written 2026-12-03 after a settings backup (`.env.bak-<timestamp>`) shipped **live credentials** inside 58 consecutive
release archives. The cause was not a typo: the same content existed under a second name, the packer knew three names
for a dotenv file and not the fourth, and nothing checked that the second copy was excluded. This file is the rule and
the map, so a name collision is a decision here rather than an accident in a directory.

## The rule

1. **A name exists once.** Where it exists twice, either a check compares the two copies (listed below), or they are
   per-package locals that never travel together (`package.json`, a directory's own `README.md`).
2. **Nothing that carries a credential lives in the console tree** except the `*.example` templates. `.env` and every
   `.env.<variant>` is excluded from the archive by `lib/build.cjs`, and `test/pack-exclusions.test.cjs` fails the
   suite if that ever stops being true.
3. **A new file is referenced in one registry, never two.** A test file goes in `test/manifest.cjs` only; `chronos test`,
   `npm test` and the docs tables all read it from there. Adding the file anywhere else is how 49 of 69 test files once
   went unrun.
4. **Generated text is never hand-written.** Tables in `README.md`, `docs/TESTING.md`, `TOOLING.md` and `docs/COMMANDS.md`
   come from `chronos docs`; `chronos docs --check` fails on drift and the suite fails with it.
5. **Three registers, three questions.** `MASTER-FILES.md` (this file) answers *which file is authoritative*;
   `ENV-LEDGER.md` answers *which variable is set*; `COMPONENTS.md` answers *what every outside service, endpoint,
   database object and venue is, where it is called, and with which call parameters*. `COMPONENTS.md` is generated from
   the code by `chronos docs`, and `test/components.test.cjs` fails when a catalog key, a provider, a measured endpoint
   or a venue has no entry — so the index cannot fall behind the code it describes.

## Definition of ready

A file, a change-set or a release is **ready** only when all seven hold at once, each proven by a command rather than by
someone's opinion. "Ready" is not "committed" and not "looks finished".

| Property | Proven by | Not ready when |
|---|---|---|
| **Prepared** | `chronos docs` reports nothing to regenerate; the name exists once (rule 1) | a generated table was hand-edited, or a name has two owners |
| **Tested** | `chronos test` — the full suite, counted from `test/manifest.cjs` | any failure, or a new test file that is not in the manifest |
| **Verified** | `chronos verify` — every code file and library matches the seal | a file was edited after sealing |
| **Proven** | `chronos release-check --fresh` — all 12 checks, nothing cached: version/changelog, default branch, syntax, docs, settings, contract hash, server vs deployed, real counterparts, planted-bug anchors, the archive installs, the suite, a stable tree | a check is skipped, cached, or its failure explained away |
| **Audited** | five runs, all re-run and none inherited: **tested** (`chronos test`) · **verified** (`chronos verify`) · **mainnet-strict verified** (`verify-real` with `CHRONOS_TRUTH_STRICT=on`, the default: unknown is said, never guessed) · **compared** (archive vs seal, contract source vs bytecode vs probe, shipped server vs deployed) · **no regression** (every earlier remote SHA still an ancestor, working tree equal to what was pushed) | any one of the five is skipped or cached, or the five ran on a different commit than the one pushed |
| **Recent** | the commit under test is the commit on `main`; zero commits reachable only from the branch | the tested tree and the pushed tree differ |
| **Without regressing** | every SHA the remote ever held is still an ancestor of `main`; the working tree equals what was pushed | a force-push, a lost commit, an uncommitted fix, or a deleted file that something still reads |

**Audited is those five runs and nothing more.** It does not mean a security firm read the contract: Chronos has never
had a third-party audit, `README.md` says so, and no number of green checks upgrades that. "Mainnet strict" is
`CHRONOS_TRUTH_STRICT=on` in `lib/foresight.cjs` — on is the default, and it means an unknown is said out loud
rather than filled in.

Measured at `4395a984` on 2026-12-03, after the merge into main:

- `verify` → 187 code files + 7 libraries match the seal
- `release-check --fresh` → **12/12**, including `contract v2 build 42fd1ca6e40d`, `archive 05b227cce213 installs`, `551 passed`, and `default branch upstream/main is at v2.9.79`
- ancestry: `f992a329`, `a9968d80`, `243f76fb`, `c4522628`, `38163623` all still ancestors; 307 commits on main; 0 branch-only
- working tree: 0 modified, 0 uncommitted, no merge in progress

**Not ready, and why** — the 59 `chronos-console-2.9.*.tgz` at the repo root are build artifacts that carry the pre-fix
credentials: untracked, unpushed, and not publishable; `verify-real` reports 17 pass · 3 fail · 7 not run, whose three
failures are owner actions (portal grants, a paid Etherscan tier), not regressions; and the 2.9.79 that this tree now
builds (`05b227cce213`) is clean but unpublished, because publishing before the credentials are rotated would ship the
leak again.

## Drive and Docs scan — 2026-12-03

Every Chronos-named item reachable through the Google accounts was listed, and the code-bearing ones compared against
this repository. **Nothing in Drive or Docs is more advanced than what is already here, so nothing was integrated.**

| Found | Date | Newest here | Verdict |
|---|---|---|---|
| `ChronosFlashArb.sol` (8,294 B) | 2026-10-22 | `contract/ChronosFlashArb.sol`, same size | **byte-identical** (md5 `004029f45c493475006cda27b2ed3222` on both) — the Drive copy is this file |
| `ChronosFlashArb.sol.old` (3,850 B) | 2026-10-22 | — | superseded ancestor, discarded |
| `chronos-console-2.9.19.tgz` / `.pdf` | 2026-11-27 | 2.9.79 | 60 versions older |
| `chronos-console-2.9.19.pdf`, `repo/` tree (`build.cjs`, `package.json`, lock, hardhat configs, `src/`, `contracts/`) | 2026-10-21…23 | 2.9.79 | a pre-1.0 prototype tree; every file older and smaller |
| `chronos_settlement_engine.py`, `chronos_readiness.js`, `chronos_payout_check.js`, `chronos-hud.js`, `execute_gasless_flash_arb.py`, `scan_and_execute_sponsored_arb.py`, `solana_capital_allocator.py`, `revenue_engine_247.js` | 2026-10-13 | `lib/*.cjs`, `tui/*.cjs` | Python/JS prototypes of behaviour the console now does in tested code |
| `Chronos Daily Reports` (Doc, 2026-11-28) | 2026-11-28 | — | a log, not code; its failures are read and listed below |
| Acquisition/valuation/whitepaper Docs, `ChronosBackups/*`, `chronos_workspace_backup_*.tar.gz` (193 MB) | Oct–Nov | — | business text and backups; no code to merge |

**Two things worth acting on, neither a code merge:**

1. A Drive folder named `repo` contains **`.env` (2,516 B) and `.env.production` (2,622 B)**, uploaded 2026-10-21 —
the same credential family as the archives, in a file-sharing service. This is the second leak vector after the archives
and it is not fixed by anything in this repository.
2. One Google account (`googledrive_hearse-clot`) answers **403 insufficient authentication scopes**, so its Drive could
not be scanned at all. The scan above covers `googledrive_sitch-puna`. A clean scan needs that account re-consented
with Drive read scope.

What the Nov 25–28 reports say, against code that is now 60 versions newer: engine start failing with **401**, `eth_subscribe`
rejected as `UNSUPPORTED_OPERATION` while in safe mode, Blockscout **403** on chain checks, `scans-stale` escalating
after being resolved, and a build-request blocker of "venue not executable". Those are runtime conditions on 2.9.0–2.9.19;
none is a file in this repository that can be merged.

## Dependency advisories — why 73 is not 73 fixable bumps

CI gates the tree that ships: `npm audit --omit=dev` reports **0 vulnerabilities**. Every advisory lives in the
development toolchain, and they cannot be bumped away:

- **36 advisories** in this tree (GitHub counts 73 across history; 7 critical, 33 high) — **34 transitive, 2 direct**.
- The two direct ones are `ganache@7.9.2` (high) and `solc@0.8.24` (low). **`ganache` 7.9.2 is the last version ever
  published** — there is no fixed release to upgrade to, because the package is end-of-life. It is also the local EVM the
  contract probe runs on; removing it means replacing the probe, not bumping a version.
- `solc` is pinned to **0.8.24 on purpose**: that is the compiler that reproduces the deployed bytecode. Moving to 0.8.39
  would recompile the contract to different bytes and break the gate's contract check — a regression, not a fix.
- The 34 transitive advisories arrive through those two packages and through `playwright`'s tooling.

So the honest resolution is: **0 in what ships; the rest need the test EVM replaced (anvil/hardhat) and the contract
re-verified against deployed bytecode** — a deliberate migration, not a `npm audit fix`. That work is not started.

## What was decided today

| Collision | Resolution |
|---|---|
| `.env.bak-*` × 5 in `ingest/chronos-console/` (live `ALCHEMY_API_KEY`, `ETHERSCAN_API_KEY`, `SUPABASE_SERVICE_KEY`, verified by hash against the running keys) | **deleted**; the packer's pattern widened to every `.env.<variant>` except `*.example`; regression test added |
| `contract/ChronosFlashArbV2.json` ≡ `contracts/v2/ChronosFlashArbV2.json` | **kept, deliberately.** `lib/releasegate.cjs` reads both and fails with `contract/ and contracts/v2/ builds differ`; both are in `SEAL.json`. `lib/shadow.cjs` reads the `contracts/v2` copy, `lib/deploy.cjs` the `contract/` copy. Deleting either breaks the gate — this is a cross-check, not a duplicate |
| `scratch_verify/{narrate,chainsignals,actions,mind,team}_try.cjs` ≡ `lib/{narrate,chainsignals,actions,mind,team}.cjs` | **deleted** (the directory had 10 entries). Referenced only by `tooling/org/waves/2026-11-30-autoseal.md`, which lists it as untracked debris |
| `index.html` at the repo root vs `site/index.html` | root copy **deleted**: different bytes (`3fe1ce48…` vs `b7eb26c1…`), stale, and never served — `sites.json` publishes `./site`. The served file is `site/index.html` |
| `test/fixtures/Mock{Token,Router,AavePool}.json` ≡ `test/fixtures/v2/…` | **kept.** Two probe suites, two fixture generations; neither is code and neither is packed |
| `chronos-console-2.9.*.tgz` × 59 | names are already unique (`<semver>`, one per version, 59 distinct sha256). The defect was their **contents**, not their names |

## The authoritative file for each question

| Question | Read this | Not this |
|---|---|---|
| What is on chain, and what is unregistered | `MAINNET-STATE.md` | `README.md` status line (a summary that points here) |
| What to do next, in order | `LAUNCH-PROMPT.md` (leads with the seven steps `chronos mainnet` lists) | `MAINNET-DEPLOY-PROMPTS.md` (the older P0–P12 gates, still cited where they apply) |
| Every environment name, set or unset | `ENV-LEDGER.md` | `docs/CONFIGURATION.md` (the generated reference it derives from) |
| Which file may exist twice | **this file** | any directory listing |
| What the code can do | `chronos help`, `docs/COMMANDS.md` (generated) | prose in `README.md` |

## The `.env` family, spelled out

| File | Role | In the archive |
|---|---|---|
| `ingest/chronos-console/.env` | the live settings and keys, mode 600 | **never** |
| `.env.bak-<timestamp>` | a backup `setup` writes before editing; holds live keys | **never** (was: always, the defect) |
| `.env.example` | the template the settings test reads | yes |
| `.env.scanner.example` | the scanner template | yes |
| `.env.local` (repo root) | this project's secret store, managed outside the repo | n/a — not in the console tree |

## Adding a file, correctly

- **A test** → `test/<name>.test.cjs`, and one line in `test/manifest.cjs`. Then `chronos docs` (the tables), `chronos test`, `chronos seal --yes`.
- **A release** → `chronos build` writes `chronos-console-<version>.tgz` at the repo root (the rehearsal reads archives there). Never rename an archive: `chronos publish` matches the rehearsal by sha256, and the version in the name must be the version inside it.
- **A document** → a new root `.md` only if no file above answers that question; otherwise edit the authoritative one, because two files answering the same question is this file's whole subject.
