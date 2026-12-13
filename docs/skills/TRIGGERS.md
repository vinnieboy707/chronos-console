# TRIGGERS — what you are about to do, and the rule to read

Find your action in the first column. Read the rule file in the last column before you edit anything.
The rule files are the long form. The folder `AGENTS.md` files hold the same rules in short form, next to the code.

| Trigger | Where it lives | Rule file |
| --- | --- | --- |
| Touching `sign`, `send`, `sendTransaction`, `signer`, `wallet`, `allowance` or `approve`, or reading a private key or a KMS blob | `ingest/chronos-console/lib/executor.cjs`, `ingest/chronos-console/lib/kms.cjs`, `ingest/chronos-console/lib/keystore.cjs`, `ingest/chronos-console/lib/walletbridge.cjs`, `ingest/chronos-console/tui/keys.cjs`, `ingest/chronos-console/bin/chronos.cjs` | `docs/skills/R1-money-safe-coding.md` |
| Editing a contract, a deploy script or a deploy argument | `ingest/chronos-console/contracts/`, `ingest/chronos-console/lib/deploy.cjs`, `deploy/` | `docs/skills/R1-money-safe-coding.md` |
| Changing an amount, a gas ceiling, a nonce, a balance check or a refusal path | `ingest/chronos-console/lib/executor.cjs`, `ingest/chronos-console/lib/payout.cjs`, `ingest/chronos-console/lib/policies.cjs` | `docs/skills/R1-money-safe-coding.md` |
| Reading or writing `chain_trade_intents`, `council_proposals`, `council_votes`, `fee_ledger`, `trade_dispatch` or `chain_positions` | `supabase/`, `ingest/chronos-console/lib/record.cjs`, `ingest/chronos-console/server/` | `docs/skills/R2-honeycomb-ops.md` |
| Writing a decision record or changing the record schema | `ingest/chronos-console/lib/record.cjs`, `ingest/chronos-console/server/schema.sql`, `ingest/chronos-console/server/functions/decisions/` | `docs/skills/R2-honeycomb-ops.md` |
| Adding or changing a route, a venue, a pool, a probe size, a slippage value or a fee line | `ingest/chronos-console/venues.json`, `ingest/chronos-console/lib/catalog.cjs`, `tooling/lib/profit-paths.mjs`, `ingest/chronos-console/lib/executor.cjs` | `docs/skills/R4-measured-edge.md` |
| Stating that a route pays, or quoting a net number | `tooling/lib/profit-paths.mjs`, `ingest/chronos-console/lib/realized.cjs`, `org/reports/` | `docs/skills/R4-measured-edge.md` |
| Ingesting a vendor document, a provider page or a protocol spec | `ingest/chronos-console/docs/`, `tooling/chain-history/`, `docs/` | `docs/skills/R5-doc-to-policy.md` |
| Editing a claim, a limit or a count that came from a document | `ingest/chronos-console/docs/imported/`, `tooling/chain-history/edge-evidence/`, `docs/` | `docs/skills/R5-doc-to-policy.md` |
| Booking a profit, writing a PnL total, computing a break-even or closing a position | `ingest/chronos-console/lib/realized.cjs`, `ingest/chronos-console/lib/balances.cjs`, `org/reports/` | `docs/skills/R7-profit-and-positions.md` |
| Writing a status report or a 100-trade roll | `org/reports/`, `tooling/lib/observability.mjs` | `docs/skills/R7-profit-and-positions.md` |

Two ids that apply everywhere:

- R1 is always on. No send, no key read, no fund movement without the bank-level checks and a proven refusal.
- R2 is always on for this repo. The console records every decision in Supabase, and reads the Honeycomb ledger.

A chain or a contract address that is not in `ingest/chronos-console/lib/catalog.cjs` is not a fact. Check before you write one.
