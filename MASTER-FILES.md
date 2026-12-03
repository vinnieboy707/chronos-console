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

## Definition of ready

A file, a change-set or a release is **ready** only when all seven hold at once, each proven by a command rather than by
someone's opinion. "Ready" is not "committed" and not "looks finished".

| Property | Proven by | Not ready when |
|---|---|---|
| **Prepared** | `chronos docs` reports nothing to regenerate; the name exists once (rule 1) | a generated table was hand-edited, or a name has two owners |
| **Tested** | `chronos test` — the full suite, counted from `test/manifest.cjs` | any failure, or a new test file that is not in the manifest |
| **Verified** | `chronos verify` — every code file and library matches the seal | a file was edited after sealing |
| **Proven** | `chronos release-check --fresh` — all 12 checks, nothing cached: version/changelog, default branch, syntax, docs, settings, contract hash, server vs deployed, real counterparts, planted-bug anchors, the archive installs, the suite, a stable tree | a check is skipped, cached, or its failure explained away |
| **Audited** | `chronos verify-real` — the live counterparts (RPC, Aave, venues, KMS, portal, webhooks) re-run against the real services | a real check fails and is not written down as an owner action |
| **Recent** | the commit under test is the commit on `main`; zero commits reachable only from the branch | the tested tree and the pushed tree differ |
| **Without regressing** | every SHA the remote ever held is still an ancestor of `main`; the working tree equals what was pushed | a force-push, a lost commit, an uncommitted fix, or a deleted file that something still reads |

**Audited means the live counterparts were re-checked, not that a security firm read the code.** Chronos has had no
third-party audit; `README.md` says so and this definition does not upgrade it. A green `verify-real` proves the
services answer as described. It does not prove the contract is safe.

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
