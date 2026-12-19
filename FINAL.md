# FINAL.md — chronos-console

**Charter set by Chenzo (owner) on 2026-12-18; drafted by Claude (VP).** This branch has one purpose: the official,
enterprise production-grade, finished Chronos. Everything in it serves one goal. Changing this charter is Chenzo's
decision (`RELEASING.md`, "The `final` branch").

## The one goal

**Make money, stay compliant, and keep the system manageable and realistic for one operator.**

Every file, setting and feature on this branch must serve that goal measurably. Anything that cannot show how it
does is not admitted, however clever it is.

## The four pillars (each one is a test, not a slogan)

### 1. Make money

- Profit means **realised net**: what our own contract received, minus gas actually paid, flash-loan premium, priority
  bids, infrastructure and AI costs. Profit is counted from receipts only, never from a simulation or a quote
  (`README.md`; `docs/skills/R7-profit-and-positions.md`).
- A strategy, venue, size range or chain is admitted only with a **measured edge** from real chain history: a GO
  from `chronos study` or an equivalent measurement (`docs/skills/R4-measured-edge.md`).
- **Kill rule:** a strategy that is net ≤ 0 over 7 consecutive live days goes back to shadow automatically. It stays
  there until a new measurement shows a GO.
- Chenzo decides the profit bar for "finished" (proposal: a positive realised net for 30 consecutive days after all
  costs, with the tax reserve funded).

### 2. Stay compliant

- **Tax:** 30% of realised profit is reserved before any payout. The reserve wallet signs no routine transaction. The
  income ledger records every trade with its time, chain, transaction hash, gross, costs and net, which is enough for
  a CPA to file from.
- **Market conduct:** Chronos only closes price gaps and fills public orders. It never front-runs or sandwiches users'
  transactions, never manipulates prices, and never trades against a user's pending order.
- **Counterparties:** Chronos refuses to send funds to, or receive funds from, any address on a sanctions list it can
  check (to build: list source and check). Off-ramps are regulated exchanges only.
- **Keys and custody:** keys never appear in chat, files, logs or commits. Owner and executor are separate keys; a
  stolen executor key can only waste gas (`docs/skills/R1-money-safe-coding.md`; `SECURITY.md`).
- **Records:** every money action is traceable to a commit, a release seal and the owner's typed YES (`RELEASING.md`).
- Not legal or tax advice: Chenzo's CPA and attorney confirm the entity, reporting and licensing position.

### 3. Manageable

- **One operator, one screen:** the dashboard shows mode, today's net, tax reserve, gas left and the next owner action.
- **One-line commands** for every owner action, each with its own fix text when it refuses.
- **At most three live strategies at a time,** so the operator can understand every one of them.
- **Alerts only when action is needed,** and each alert names the command that fixes it.
- **Shared handoff on every commit,** stamped with device ID and time, for every agent (Claude and Freebuff), so work
  never vanishes and two agents never take the same item (`docs/skills/R6-shared-handoff.md`).
- **One official line:** releases are cut from `main` and promoted to `final` only through the gates below.

### 4. Realistic

- **No hard-coded prices.** No mock stands in for a real system without a real counterpart and a real check.
  `verify-real` must pass on the live device.
- **Capital and gas are budgeted:** a daily gas-loss limit, `maxLoan` per asset and a minimum net per trade. Every
  limit refuses with its reason; none falls back to a silent default (`docs/skills/STRICT-MODE.md`).
- **Infrastructure fits the job:** live trading runs where latency lets it win (the cloud server near the
  sequencer). Phones are standby and monitoring.
- **What is out of scope until measured:** Solana trading (read-only today), new chains, and new contract deployments
  without an audit and a measured edge.

## Admission rule for this branch

A change reaches `final` only if all of these hold:
1. It serves a pillar, and its PR says which one.
2. The strict audit passes: no syntax, lint, build or silent errors, no gaps, no merge conflicts, everything pushed
   and CI green. CI means the self-hosted runner while GitHub Actions is billing-locked.
3. It is verified by a second, independent route.
4. Money paths have proven refusal tests (R1) and Chenzo's typed YES.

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
