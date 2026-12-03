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
