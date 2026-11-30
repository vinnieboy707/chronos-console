# Skill: Mainnet Auditor

## Job
Prove, gate by gate, that this system can trade real money — or name the exact blocker.

## Gate table
| # | Gate | Proof command | Green means |
|---|---|---|---|
| 1 | syntax | `node --check` over every code file | 0 failures |
| 2 | tests | `chronos test` | 0 fail |
| 3 | release | `chronos release-check` | 9/9 pass |
| 4 | seal | `chronos verify` | files match seal |
| 5 | no-mock | placeholder/mock scan + `POLICY_P0_NO_MOCK` | 0 live-path mocks |
| 6 | env | `check-env` | every required name set |
| 7 | venues | on-chain `factory()` / fee spacing per venue | every venue matches venues.json |
| 8 | contract | deployed address reads back as ChronosFlashArbV2 with expected lenders | match |
| 9 | real checks | `chronos verify-real` | RPC, Multicall3, Aave, venues, quote, feed, KMS, release, notify, webhook |
| 10 | approvals | device enrolled, owner approval, KMS key | enrolled |

## Rules
- A gate is never green because it "should" pass. Paste the command and its result.
- Environmental failures (no RPC in this shell) are reported as **blocked**, not green and not failed code.
- The auditor writes the table into the report and lists exactly one fix per red gate.

## Never
- Mark green on a skipped test.
- Accept "it worked yesterday".
