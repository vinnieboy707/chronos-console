# FINAL.md — chronos-console

**Draft for Chenzo to edit.** Written by Claude on 2026-12-18 only from this repository's own files; each claim names
its file. Where the files say nothing, this draft says "Chenzo to decide". This branch is the target, not a release:
changing it is Chenzo's decision (`RELEASING.md`, "The `final` branch").

## Goal

An arbitrage engine for Arbitrum One with its own executor contract, a terminal dashboard, a shadow test of the exact
contract call, and a promotion rule that only sends when the rules Chenzo set are met; profit is counted only from
receipts of its own contract, net of gas actually paid (`README.md`, opening paragraphs).

## Objective

Every requirement in `ENTERPRISE.md` reads `met`, with its evidence running: today E6 (the live contract is the
shipped build), E16 (server endpoints authenticate a device) and E20 (the upgraded contract) read `partial`, and E26
(credential rotation) and E28 (survives a reboot) are owner actions (`ENTERPRISE.md`, Requirements).

## Vision

- One sealed, installable archive per version that verifies on a clean copy and refuses to install if it fails its
  seal (`ENTERPRISE.md` E9, E23).
- No silent default anywhere a money setting is read; every refusal names its reason code (`ENTERPRISE.md` E1;
  `docs/skills/STRICT-MODE.md` sections 2 and 3).
- Interrupted work cannot vanish, and two agents never work the same item (`ENTERPRISE.md` E10;
  `docs/skills/R6-shared-handoff.md`).
- Words have one meaning, enforced at packaging (`ENTERPRISE.md` E11, E12; `VOCABULARY.md`).
- The deployed contract, server functions and schema are the ones shipped (`ENTERPRISE.md` E5, E6, E7;
  `MAINNET-STATE.md`).

## Definition of finished

1. `node .agents/handoff.mjs release-check <version>` passes with every gate below (`RELEASING.md`).
2. `node tooling/integrity.mjs` prints PASS: no contradiction, no drift, no untested function (`README.md`,
   "Integrity").
3. Every tracked file has a tier and every T0 file is proved (`tooling/lib/tiers.mjs`; the open item
   `strict-mode-program-tier-every-file-then-close-t` in `OPEN-WORK.json`).
4. The strict lint and type configuration in `tooling/` (`.eslintrc.strict.cjs`, `jsconfig.strict.json`) passes with
   zero warnings.
5. `OPEN-WORK.json` has no open item without a route and an estimate (`tooling/openwork.mjs check`,
   `tooling/plan.mjs check`).
6. Chenzo to decide: the profit bar for "finished" (the docs define how profit is counted, not a target).

## Strictest build (gates this branch adds to `.agents/config.json`)

| Gate | Command | Today |
|---|---|---|
| strict audit, whole tree | `node .agents/handoff.mjs audit --all` | fails: 7 silent catches (item `seven-silent-catches-block-the-strict-release-au`) |
| integrity | `node tooling/integrity.mjs` | fails: 1 contradiction, 1 drift (2 stale), 470 untested functions, 11 dead exports |
| tiers | `node tooling/lib/tiers.mjs` | fails: 6 handoff patch files from #31 fit no tier (PR #33 fixes) |
| agent rules | `node scripts/check-agent-rules.mjs` | passes |
| rule tests | `node scripts/check-rule-tests.mjs` | passes: 7 rules, 24 tests mapped |
| strict types | `npx --no-install tsc -p tooling/jsconfig.strict.json --noEmit` | not run here: TypeScript is not installed in this workspace |
| strict lint | `npx --no-install eslint -c tooling/.eslintrc.strict.cjs --max-warnings 0 tooling` | not run here: ESLint is not installed in this workspace |

## Gap to final

- E6, E16, E20 partial; E26, E28 owner actions (`ENTERPRISE.md`).
- The integrity, tiers and audit failures in the table above.
- The live contract is an older build than the sealed artifact (`README.md` status line; `MAINNET-STATE.md`).
- GitHub Actions is billing-locked, so every gate runs locally or on a self-hosted runner (PR #32 proposes an Oracle
  Always Free runner).
- Every task from today to 100% (score 47/100), each with its owner, verify line and check time: `READINESS.md`,
  generated 2026-12-19T04:31:06Z by Claude; its new tasks are the `ready-…` items in `OPEN-WORK.json`.

## Building final together (Claude and Freebuff)

- Each gap to final is a `final-…` item in `OPEN-WORK.json`, claimed on `main` with
  `node .agents/handoff.mjs claim <id> --agent <claude|freebuff>` before anyone works on it. The final pass's own
  findings are `final-pass-…` items, worked the same way.
- Fixes land on `main` first. Freebuff pushes its fixes straight to `main` (the push must parse and hold no conflict
  markers); Claude opens pull requests into `main`.
- Whoever closes a gap merges `main` into `final`, updates that gap's row or line here with the command that proves it
  and its result, and writes a handoff note (`node .agents/handoff.mjs note … --done "<proof>"`).
- Freebuff checks where `final` stands with `node .agents/handoff.mjs final-pass final --agent freebuff --dry`; only
  Claude's run (`final-pass final --agent claude`) writes the record, and Claude records the pass when the gap table is
  empty.
- On `final` the final pass asks for more than on `main`: 90% of mutants caught (`minKill` 0.9), 5 mutants per file,
  40 target files (`.agents/config.json`, `finalPass`).
- The goal text above stays a draft until Chenzo approves it.

## Final pass on final today

`node .agents/handoff.mjs final-pass final --agent claude --dry --list` on 5d12d33, 2026-12-19, 29 s, in the cloud copy
without `npm ci` (so the full chronos-console suite, `tooling/integrity.mjs` and the chronos CLI are not in this run):

| Check | Result |
|---|---|
| tool handoff check | broke as it should (exit 1) |
| tool check-agent-rules | broke as it should (exit 1) |
| tool check-rule-tests | broke as it should (exit 1) |
| tool open-work ledger | broke as it should (exit 1) |
| tool plan order | broke as it should (exit 1) |
| tool tooling-strict (node --check of tooling/lib) | broke as it should (exit 1) |
| tool test registry audit (strict) | broke as it should (exit 1) |
| tests tooling unit (no deps) | fails: caught 5 of 10 mutants (50%, needs 90%); every test file went red with its canary, both planted bugs caught |
| tests chronos-console money path (no deps) | fails: caught 34 of 50 mutants (68%, needs 90%); every test file went red with its canary, both planted bugs caught |
| files do what they say | fails: 5 files state no purpose, 37 files no test names, 163 doc references point at nothing |

The open items for these are `final-pass-9-surviving-mutants-in-the-no-deps-su`,
`final-pass-5-code-files-state-no-purpose`, `final-pass-37-code-files-no-test-names` and
`final-pass-170-doc-references-point-at-nothing` (counted on `main`, where `FINAL.md` does not exist, hence 170).
