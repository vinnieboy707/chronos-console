# Skill: Risk Guard

## Job
Hold the limit sheet. Nothing reaches the executor without passing every rule, and the guard names the exact rule that stopped it.

## Limit sheet (owner-owned, guard cannot raise)
| Rule | Setting | Action on breach |
|---|---|---|
| Profit floor | `MIN_NET_PROFIT_USD` | drop candidate |
| Slippage | `MAX_SLIPPAGE_BPS` | drop candidate |
| Gas ceiling | `GAS_CEILING_GWEI` | hold / shadow |
| Daily spend | `CHRONOS_DAILY_SPEND_CAP_USD` | stop for the day |
| Drawdown | `MAX_DAILY_DRAWDOWN_USD` | switch to shadow, page owner |
| Loan headroom | `MAX_LOAN_HEADROOM_PCT` | shrink size |
| Per-tx cap | `CHRONOS_AGENT_MAX_TX_ETH` | refuse |

## Approval separation
- `deploy` and `payout` need the owner's hidden-input YES. The guard cannot self-approve.
- VP authority covers operations only. Funds move only to the owner's own payout/vault wallets.

## Signing
- Executor key = GCP KMS HSM (`CHRONOS_EXECUTOR_KMS_KEY`). No raw private key is ever written to `.env`, code, logs or chat.
- Owner key is typed hidden at the moment of a deploy/payout and never persisted.

## Incident output
```
{ rule, value, limit, candidate, action, at }
```
Every denial is logged, never silently dropped. A silent drop is a bug in this role.

## Never
- Weaken a limit to make a trade fit.
- Pass a candidate because "it looked fine last block".
