# Rate budget — Chronos

One row per paced host and documented provider. A documented plan limit carries its source and a per-minute budget
below the limit after headroom. A host with no published limit in `ingest/chronos-console/docs/PROVIDERS.md` is marked
FAILED, never guessed: the pacer's own per-host gap from `lib/components.cjs` GAPS is the only bound. The gate
`node tooling/lib/rate-budget.mjs` (also `npm run gate:rate-budget`) fails when a pacer host has no row, a gap differs
from the code, a budget exceeds its limit, or a FAILED row carries a guessed limit. Data:
`tooling/lib/rate-budget.json`. Read 2026-12-27 12:25 PT; public chain RPC rows added 2026-12-27 12:55 PT for the multichain read/quote.

| Host | Kind | Limit status | Limit / budget | Pacer gap | Source |
| --- | --- | --- | --- | --- | --- |
| `alchemy.com` | RPC | FAILED | no published limit | 250 ms | `ingest/chronos-console/docs/PROVIDERS.md` |
| `api.etherscan.io` | explorer | FAILED | no published limit | 350 ms | `ingest/chronos-console/lib/components.cjs` |
| `api.blockscout.com` | explorer | FAILED | no published limit | 220 ms | `ingest/chronos-console/lib/components.cjs` |
| `arbitrum.blockscout.com` | explorer | FAILED | no published limit | 220 ms | `ingest/chronos-console/lib/components.cjs` |
| `eth.blockscout.com` | explorer | FAILED | no published limit | 220 ms | `ingest/chronos-console/lib/components.cjs` |
| `base.blockscout.com` | explorer | FAILED | no published limit | 220 ms | `ingest/chronos-console/lib/components.cjs` |
| `optimism.blockscout.com` | explorer | FAILED | no published limit | 220 ms | `ingest/chronos-console/lib/components.cjs` |
| `api.routescan.io` | explorer | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `openrouter.ai` | AI | FAILED | no published limit | 1000 ms | `ingest/chronos-console/lib/components.cjs` |
| `lite-api.jup.ag` | DEX API | FAILED | no published limit | 1100 ms | `ingest/chronos-console/lib/components.cjs` |
| `api.mainnet-beta.solana.com` | RPC | FAILED | no published limit | 250 ms | `ingest/chronos-console/lib/components.cjs` |
| `api.firecrawl.dev` | research API | FAILED | no published limit | 1000 ms | `ingest/chronos-console/lib/components.cjs` |
| `supabase.co` | portal | FAILED | no published limit | 120 ms | `ingest/chronos-console/lib/components.cjs` |
| `arb1.arbitrum.io` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `arbitrum-one.publicnode.com` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `arbitrum.drpc.org` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `arbitrum.llamarpc.com` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `rpc.ankr.com` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `mainnet.base.org` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `base-rpc.publicnode.com` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `mainnet.optimism.io` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `ethereum-rpc.publicnode.com` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `eth.drpc.org` | RPC | FAILED | no published limit | 500 ms | `ingest/chronos-console/lib/components.cjs` |
| `infura` | RPC provider | OK | 3,000,000 credits per day, 1,666 per minute | n/a (pool meter) | `ingest/chronos-console/docs/PROVIDERS.md` and https://docs.infura.io/get-started/pricing.md |
| `swiftnodes` | RPC provider | OK | 250,000 requests per month, 4 per minute | n/a (pool meter) | `ingest/chronos-console/docs/PROVIDERS.md` and https://swiftnodes.io/docs/rate-limits |

The provider numbers were checked in `docs/PROVIDERS.md` on 2026-11-25 (its own read date). This gate read the file on
2026-12-27 12:25 PT. A FAILED row is a gap to close with a vendor source, not permission to invent a number.

## Venue-matrix rate-budget table read back (2026-12-27 19:05 PT)

Read from the keeper table `aave-keeper-base` `config/rate-budget.json` at commit `305b01c` (byte copy at
`ingest/chronos-console/config/rate-budget.json`, 55 hosts, 26 jobs). The table object has keys `schema`,
`readAt`, `readAtPt`, `what`, `defaults`, `hosts`, `jobs`, `radarBefore`, `tiers`. Row columns (18):
`id`, `host`, `calledFor`, `kind`, `limit`, `unit`, `windowSeconds`, `limitStatus`, `limitNote`, `sourceUrl`,
`sourceReadAt`, `headroomPct`, `budgetPerMinute`, `callCost`, `costUnit`, `liveState`, `fallbacks`, `quota`.
The table's own source read time is `readAtPt`: 2026-12-26 16:12 PST (`readAt`: 2026-12-26). The keeper
CHANGELOG calls the `venue-matrix` job "13 hosts"; the job's `hosts` array lists 14 host ids. All 14 are below,
with limit, window, status, budget per minute and the allowed calls/units after 20% headroom.

| Host id | Host | Limit | Window | Status | Budget/min | Allowed (20% kept) |
| --- | --- | --- | --- | --- | --- | --- |
| `eth-drpc` | eth.drpc.org | 25 calls per second | 1 s | OK | 92 | 20 calls |
| `tenderly-eth` | mainnet.gateway.tenderly.co | 5 calls per second (eth_call) | 1 s | OK | 240 | 4 calls |
| `flashbots-eth` | rpc.flashbots.net | 200 eth_call calls per 5 minutes | 300 s | OK | 32 | 160 calls |
| `publicnode-eth` | ethereum-rpc.publicnode.com | 12 calls per minute (operator budget, not a vendor limit) | 60 s | OPERATOR_BUDGET | 9 | 9 calls |
| `base-drpc` | base.drpc.org | 25 calls per second | 1 s | OK | 92 | 20 calls |
| `tenderly-base` | gateway.tenderly.co | 5 calls per second (eth_call) | 1 s | OK | 240 | 4 calls |
| `blockmachine-base` | rpc-base.blockmachine.io | 60 request units per minute | 60 s | OK | 48 | 48 units |
| `publicnode-base` | base-rpc.publicnode.com | 12 calls per minute (operator budget, not a vendor limit) | 60 s | OPERATOR_BUDGET | 9 | 9 calls |
| `arbitrum-drpc` | arbitrum.drpc.org | 25 calls per second | 1 s | OK | 92 | 20 calls |
| `publicnode-arbitrum-one` | arbitrum-one-rpc.publicnode.com | 12 calls per minute (operator budget, not a vendor limit) | 60 s | OPERATOR_BUDGET | 9 | 9 calls |
| `publicnode-arbitrum` | arbitrum-rpc.publicnode.com | 12 calls per minute (operator budget, not a vendor limit) | 60 s | OPERATOR_BUDGET | 9 | 9 calls |
| `official-arbitrum` | arb1.arbitrum.io | 12 calls per minute (operator budget, not a vendor limit) | 60 s | OPERATOR_BUDGET | 9 | 9 calls |
| `blockreq-base` | base-rpc.blockreq.com | 10 calls per second | 1 s | OK | 480 | 8 calls |
| `official-base` | mainnet.base.org | 12 calls per minute (operator budget, not a vendor limit) | 60 s | OPERATOR_BUDGET | 9 | 9 calls |

## Chronos watcher budget (shared with the keeper, 2026-12-27)

`ingest/chronos-console/lib/ratebudget.cjs` is the Chronos watcher's copy of the keeper's shared budget
(`aave-keeper-base` `src/rate-budget.ts` `RateBudgetController`): the host table `ingest/chronos-console/config/rate-budget.json`
is a byte copy of the keeper's `config/rate-budget.json` (55 hosts, 26 jobs — including the `venue-matrix` job — same
schema and same source/read dates). `CHRONOS_RATE_BUDGET_FILE` can point at the keeper's own table and
`CHRONOS_RATE_BUDGET_STATE_FILE` at the keeper's `state/rate-budget.json`, so keeper and Chronos read and write one
budget. The shared live state file (default `ingest/chronos-console/data/rate-budget-state.json`, schema
`rate-budget-live/v1` in the keeper's state/rate-budget.json shape) holds one row per host with `limit`,
`windowSeconds`, `used`, `remaining`, `lastResetAt`, `windowStartedAt`, `windowResetAt`, `updatedAt`, `rateMultiplier`,
`limitErrors`, `backoffMs`, `blockedUntil`, `state` plus the keeper snapshot columns (`callsInWindow`,
`callsLeftWindow`, `callsInMinute`, `timeToResetSeconds`, `generatedAtUtc/Pt`). A lock file plus temporary-file
rename means a lease or outcome is written before the request is sent, and another writer sees the consumed quota.

Before every watcher read it checks the remaining calls, units, minute budget and quota per host (20% headroom where
the row sets it), takes the host with the most remaining quota (least recently used breaks ties) so load spreads
across hosts, consumes the quota before the request is sent and refuses with no request when no host is available. A
caller with no headroom waits (bounded by `maxWaitMs`; `waitForLease`, and `BlockWatch` when the budget allows a wait)
or moves to another host. The guard fails loudly with `rate budget GUARD:` and a `guard` event / `RateBudgetGuardError`
when a caller has no budget row (unknown host or a listed host missing from the shared state) or when the budget is
stale beyond its window (`updatedAt` older than `windowSeconds`); a stale row is never auto-refreshed on the send path.
`renew()` explicitly opens a fresh window. The first rate limit error (HTTP 429 or a rate-limit message) halves that
host's rate (floor 0.125), cools it for `limitErrorBackoffMs` (default 300000 ms), and the wait grows ×2 on the next
limit error on the same host up to `maxBackoffMs` (default 3600000 ms); it emits `RATE LIMIT` with the next host, and
the pass is not retried. A row with limitStatus `FAILED` or no documented limit is refused, never guessed.

Proof: `ingest/chronos-console/test/blockwatch.test.cjs` (17 tests pass, exit 0) covers shared state read/write by two
writers, keeper snapshot compatibility, the no-row/stale guard, headroom, growing 429 backoff, waiting, URL-to-host
row lookup for every scheme and the block-trigger rules. `hostIdFor` parses any scheme with an authority (https,
http, wss, ws), so a websocket RPC URL (`wss://eth.drpc.org/`) maps to the same host row as its https form instead of
missing the row and refusing the host. Red proofs (mutant copy of `lib/ratebudget.cjs` selected by
`CHRONOS_RATEBUDGET_FILE`):

- http(s)-only URL parse in `hostIdFor`: `CHRONOS_RATEBUDGET_FILE=/tmp/ratebudget-mutant-http-only.cjs node --test --test-name-pattern "hostIdFor maps" test/blockwatch.test.cjs` fails with exit 1 (`wss URL without a path maps to the same host row`); real file passes with exit 0.

- Headroom ignored in `allowedCalls`: `CHRONOS_RATEBUDGET_FILE=/tmp/ratebudget-mutant-headroom.cjs node --test --test-name-pattern "past the headroom" test/blockwatch.test.cjs` fails with exit 1 (`limit 10 with 20% headroom sends 8 calls; a request past the headroom is never sent`); real file passes with exit 0.
- 429 backoff skipped in `recordOutcome`: `CHRONOS_RATEBUDGET_FILE=/tmp/ratebudget-mutant-backoff.cjs node --test --test-name-pattern "after a 429" test/blockwatch.test.cjs` fails with exit 1 (`no retry while the host is cooling`); real file passes with exit 0.

Live headroom: `node ingest/chronos-console/tools/rate-headroom.mjs` sends one read-only `eth_blockNumber` per
venue-matrix host through one lease each (no key, no transaction). Read 2026-12-27 19:04:56 PT: all 14 hosts OK,
`eth-drpc`/`base-drpc`/`arbitrum-drpc` used 1, remaining 19 of 20 per second; `tenderly-eth`/`tenderly-base` used 1,
remaining 3 of 4; `flashbots-eth` used 1, remaining 159 of 160 per 5 minutes; `blockmachine-base` used 1 request unit,
remaining 47 of 48 per minute; `blockreq-base` used 1, remaining 7 of 8 per second; each `publicnode-*` and
`official-*` operator-budget host used 1, remaining 8 of 9 per minute; all 1x rate, state OK; shared state file has
one row per host (55 rows). The live block → fresh price run at 2026-12-27 6:19 PM PT over `arbitrum-drpc`,
`official-arbitrum`, `publicnode-arbitrum-one`, `publicnode-arbitrum` is in `tools/watch-latency.mjs`.
