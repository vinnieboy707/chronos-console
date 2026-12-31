# Honeycomb wave — test validity (false negatives and false positives), 2026-11-29

**Direction:** prove every test can fail, find every test that cannot, and close the holes. Read-only audit, one
sealed change-set after it. Numbers below come from commands run in this session; nothing is estimated.

## Instrument check (before trusting any result)

| Check | Command | Result |
| --- | --- | --- |
| Every mutation anchor still exists | `MUTANT_CHECK=1 node test/mutate.cjs $PWD` | **281/281 anchors present** |
| A "KILLED" is a real assertion failure, not a crash | apply the duplicate-id mutant by hand, run `test/venues.test.cjs` | `AssertionError: Missing expected exception` — real kill |
| Mutation copies start green | `node --test test/venues.test.cjs test/strict.test.cjs` in a pristine copy | **13/13 pass** |

## What was found

### False negative 1 — 49 of 69 test files never ran in the default workflow
`chronos test` ran 69 files; `npm test` ran 20. Anyone using `npm test` — the normal developer/CI entry point — got a
green light while two thirds of the suite never executed.

**Fixed:** `test/manifest.cjs` is the one ordered list; `bin/chronos.cjs` spreads it, `npm test` calls
`chronos test`. A new strict test fails if any file on disk is missing from the list, listed twice, or if either entry
point stops reading the manifest. `lib/docs.cjs` reads the manifest too, so docs can no longer disagree with reality.

### False negative 2 — the Curve quoter branch had no test at all
`test/chain.test.cjs` never mentioned `curve`. A mutant returning `0n` instead of `null` for an impossible coin index,
a reverted `get_dy` or a throwing batcher was **not caught**: downstream, `0` is a quote of zero, which reads as a
~100% edge on a money path.

**Fixed:** a Curve fail-closed test pins the coin index order, the null-on-impossible-index rule (with no `eth_call`
made), the null-on-revert rule, the null-on-zero rule and the null-on-transport-error rule. Two new mutants cover this
branch and are killed.

### False negative 3 — Autopilot reported a mismatched registry pool as `ok`
The fixture registry does carry a mismatch (asserted now), but the test only checked that `registry_audit.json`
existed, never how the step was reported. The mutant that swaps `warn` for `ok` survived.

**Fixed:** the test now asserts the fixture has a mismatch and that the step renders as `! Registry audit`. Mutant killed.

### False positive 4 — a dead mutant (audit artefact, not a test gap)
"The per-host gap is never enforced" mutated the `nextAt` write *after* a call, but `pace()` sets the same value before
returning, so the mutant was behaviourally identical to the original. It "survived" a correct test suite.

**Fixed:** the mutant now removes the write inside `pace()`, which is the enforcement point. `apipace.test.cjs` kills it.

### False negative 5 — a Ramses quoter returning undecodable bytes returned `0n`
The first survivor of the per-file run was this catch block, not the Curve index guard. A quoter serving another
factory's pool can answer bytes that do not decode.

**Fixed:** the Curve/Ramses fail-closed test covers it; mutant killed.

## Coverage of the instrument itself

- 281 mutants, 281 anchors valid; per-file hitting set chose **65 mutants covering 65 of 69 test files**.
- Result: **62 killed first pass, 3 survivors — all three now killed** (table above). No survivor remains unexplained.
- **4 files are not targeted by a source mutation, by design:** `wiring`, `releasegate`, `session`, `envkeys` are
  meta-tests over the repository (file hygiene, gate steps, seal state, hermetic env). They were observed failing for
  real reasons in this session: `wiring` failed on `.env` backup debris earlier, `releasegate`'s `stable` step is what
  caught the mid-run edit, and the docs test failed whenever docs were stale (twice today).
- **Static completeness:** `tooling/lib/test-validity.mjs` — 69 files, 376 tests, 2,300 assertions, zero tests without
  an assertion (local assert helpers resolved), no duplicate test names, no orphan files. Exit 1 on any violation.
- **3 skips, all environmental and explicit:** PM2 not installed (engine-service), Playwright not installed (2 MetaMask
  tests). Each carries its reason string in the test definition; none is a hidden skip.

## Gates after the change-set

- `chronos test`: **376 tests · 373 pass · 0 fail · 3 skipped · 202 s**.
- Release gate: **10/10**, including `tests` and `stable` (no file changed while the gate ran).
- `chronos docs --check`: current. Seal: **160 code files + 7 libraries**, `2026-11-29T22:32:07.844Z`.
- Nothing pushed; branch `freebuff/eecd6abad102a9b3bac8e85d`.

## What this means for the profit path

A quoter that answers zero is a fake edge, and a suite that runs two thirds of its files is a green light that means
nothing. Both are now closed, and the one-list rule makes the next test file impossible to forget.
