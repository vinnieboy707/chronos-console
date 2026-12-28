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

## Chronos watcher budget (shared with the keeper, 2026-12-27)

`ingest/chronos-console/lib/ratebudget.cjs` is the Chronos watcher's copy of the keeper's shared budget
(`aave-keeper-base` `src/rate-budget.ts` `RateBudgetController`): the host table `ingest/chronos-console/config/rate-budget.json`
is a byte copy of the keeper's `config/rate-budget.json` (55 hosts, 25 jobs, same schema and same source/read dates), and
`CHRONOS_RATE_BUDGET_FILE` can point at the keeper's own file so both processes read one table. Before every watcher
read it checks the remaining calls, units, minute budget and quota per host (20% headroom where the row sets it), takes
the host with the most remaining quota (least recently used breaks ties) so load spreads across hosts, consumes the
quota before the request is sent and refuses with no request when no host is available. The first rate limit error
(HTTP 429 or a rate-limit message) halves that host's rate (floor 0.125), cools it for `limitErrorBackoffMs` (default
300000 ms), emits `RATE LIMIT` with the next host, and the pass is not retried. A row with limitStatus `FAILED` or no
documented limit is refused, never guessed. Proof: `ingest/chronos-console/test/blockwatch.test.cjs` (shared-budget,
headroom/quota and first-429 tests) and `ingest/chronos-console/tools/watch-latency.mjs` (live block → fresh price run at
2026-12-27 6:19 PM PT over `arbitrum-drpc`, `official-arbitrum`, `publicnode-arbitrum-one`, `publicnode-arbitrum`).
