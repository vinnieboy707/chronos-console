# F9 scorecard — chronos-console — 2026-12-18

| Field | Value |
| --- | --- |
| Repo | `vinnieboy707/chronos-console` |
| Commit audited | `7aeec7096e32d627a924932223277af4bc4e86b1` |
| Read time | 2026-12-18T10:00:36Z / 2026-12-18 02:00:36 PST |
| F9 score | **72/100** (honest; gaps below) |

## Checks run (read-only, nothing signed or sent)

| Check | Command | Exit | Result |
| --- | --- | ---: | --- |
| Audit gate | `node tooling/audit.mjs --strict` | 0 | `findings: none`; 179 test files, 1222 tests, 8346 assertions, 1222 unique titles; gate 16 steps, triggers 15 checks, 15 used |
| Release gate | `node ingest/chronos-console/bin/chronos.cjs release-check --fresh` | 1 | 7 checks failed of 16 (see gaps); pass: version, default-branch, syntax, hardcoded-prices (0 production hits), planted-bugs, vocabulary, openwork, ship-ready (200 files parse, 0 unresolved, 0 blocking), stable |

## What passed

- `audit.mjs --strict`: exit 0, no duplicate registrations, no unregistered test files, no unasserted tests, no unreachable gate steps.
- 200 files parse; 0 unresolved and 0 blocking items in the ship-ready check.
- No hardcoded USD price in production code (0).
- Planted-bug anchors all present; vocabulary one meaning per word.

## Gaps named (why the score is 72, not 100)

- `release-check --fresh` exits 1:
  - `docs` fails: `lib/catalog.cjs` module load error in this workspace.
  - `settings`: documented settings drift (`test/envkeys.test.cjs`).
  - `contract`: `Cannot find module 'ethers'` (dependencies not installed in this read-only audit workspace; `npm ci` was not run because it is outside this audit).
  - `server`: functions `alerts`, `decisions`, `ingest` reported as not deployed.
  - `counterparts`: stand-in counterpart check fails (`test/realcheck.test.cjs`).
  - `install`: installed library bundle differs from sealed copy (`chronos seal --yes` needed).
  - `tests`: full suite failed in the gate run (log at `ingest/chronos-console/data/release-tests.log`).
- Base and OP Mainnet are registered in `lib/networks.cjs` with `deployed: false`: view-only, no deployed Chronos contract.
- The audit was run once from a fresh clone without `node_modules`; dependency-dependent checks (release gate contract/tests) are reported FAILED, not zero and not pass.

## Second method / verification

- Scores are computed only from the two command outputs above, captured 2026-12-18T10:00:36Z.
- The audit command re-run after the release gate returned the same `findings: none`, exit 0; tree unchanged before scorecard commit.
