# Live send plan — flash-loan attempts on the 6 cloud routes and 7 sizes

Date: 2026-12-28. Plan for the next step after the simulation burst matrix (`reports/BURST-MATRIX-2026-12-28.md`).

No key was read. No transaction was signed or sent. No gas was spent. No live send is approved in this plan:
the agent never sends. Only Chenzo sends, in Termux, with a typed YES, and only after the gates below pass.

## 1. Status now: no live send

| Item | Measured value | Source |
| --- | --- | --- |
| Flash-loan attempts (each simulated by eth_call) | 4,200 in 42 runs (6 routes × 7 sizes × 100) | `reports/BURST-MATRIX-2026-12-28.md`; raw JSON in `ingest/chronos-console/data/matrix/` |
| Hits | 0 · hit rate 0.00% | same report, `hits` 0 in 42/42 |
| Best cell | `uniswap_v3>pancake_v3` at $200, shortfall $0.356687 | same report, `shortfallUsd.median` |
| Read | 2026-12-28 10:28:45 to 10:43:29 PT | report `readAt` 2026-12-28T18:28:45Z to 18:43:29Z |
| Cost of one live miss | about $0.028 (900,000 gas × 0.02 gwei × ETH ~$1541) | report `gasUsdIfSentPerAttempt` $0.0277–$0.0282 |
| Cost if all 4,200 misses had been sent | $116.81 | sum of 100 × `gasUsdIfSentPerAttempt` over the 42 reports |

Every cell is short of profit. A live send today would revert with `Unprofitable` and burn gas. Do not send now.

## 2. Scan routes and sizes

The scan covers the 6 ordered pairs of the 3 cloud venues, at each rung of `SIZE_LADDER_USD`.
All 7 sizes are inside the on-chain limit `maxLoan(USDC)` = 30,003.600433 USDC.

| Route | First leg (USDC→WETH) router | Second leg (WETH→USDC) router | $200 shortfall | Best size in $ |
| --- | --- | --- | --- | --- |
| `uniswap_v3>pancake_v3` | Uniswap V3 `0xE592427A0AEce92De3Edee1F18E0157C05861564` | Pancake V3 `0x1b81D678ffb9C0263b24A97847620C99d213eB14` | $0.356687 | $200 |
| `uniswap_v3>sushi_v3` | Uniswap V3 `0xE592427A0AEce92De3Edee1F18E0157C05861564` | Sushi V3 `0x8A21F6768C1f8075791D08546Dadf6daA0bE820c` | $0.390205 | $200 |
| `pancake_v3>uniswap_v3` | Pancake V3 `0x1b81D678ffb9C0263b24A97847620C99d213eB14` | Uniswap V3 `0xE592427A0AEce92De3Edee1F18E0157C05861564` | $0.400899 | $200 |
| `sushi_v3>uniswap_v3` | Sushi V3 `0x8A21F6768C1f8075791D08546Dadf6daA0bE820c` | Uniswap V3 `0xE592427A0AEce92De3Edee1F18E0157C05861564` | $0.430439 | $200 |
| `pancake_v3>sushi_v3` | Pancake V3 `0x1b81D678ffb9C0263b24A97847620C99d213eB14` | Sushi V3 `0x8A21F6768C1f8075791D08546Dadf6daA0bE820c` | $0.432471 | $200 |
| `sushi_v3>pancake_v3` | Sushi V3 `0x8A21F6768C1f8075791D08546Dadf6daA0bE820c` | Pancake V3 `0x1b81D678ffb9C0263b24A97847620C99d213eB14` | $0.442769 | $200 |

Source for routers: `ingest/chronos-console/venues.json`. Every router passed the on-chain `allowedRouters`
check in the preflight of all 42 runs (all runs exit 0, `ok` true).
Fee on both legs is 500 (0.05%) for every route. Flash fee is 5 bps of the amount.

Sizes, low to high:

| Size (USDC) | Raw amount | Shortfall on the best route | Status |
| --- | --- | --- | --- |
| $200 | 200000000 | $0.356687 | best cell of the whole matrix |
| $500 | 500000000 | $0.915696 | 0 hits |
| $1,000 | 1000000000 | $2.116802 | 0 hits |
| $2,500 | 2500000000 | $7.684775 | 0 hits |
| $5,000 | 5000000000 | $23.484214 | 0 hits |
| $10,000 | 10000000000 | $79.477547 | 0 hits |
| $25,000 | 25000000000 | $451.481046 | 0 hits; below maxLoan 30,003.60 |

## 3. Watch order: routes and sizes for the first live send

A cell becomes a live-send candidate only when it gets hits in a fresh burst. Until then, watch the cells in
this order (smallest dollar gap first; source: the shortfall table in the matrix report):

1. `uniswap_v3>pancake_v3` at $200, gap $0.356687
2. `uniswap_v3>sushi_v3` at $200, gap $0.390205
3. `pancake_v3>uniswap_v3` at $200, gap $0.400899
4. `sushi_v3>uniswap_v3` at $200, gap $0.430439
5. `pancake_v3>sushi_v3` at $200, gap $0.432471
6. `sushi_v3>pancake_v3` at $200, gap $0.442769
7. then the $500 rung on `uniswap_v3>pancake_v3` (gap $0.915696), then the other $500 cells
8. larger sizes only after a hit on the same route: each size needs its own hit, because the gap grows with size
   (for example $451 at $25,000 on the best route).

## 4. Gates before any live send (all must pass, in this order)

| # | Gate | Check / command | State today |
| --- | --- | --- | --- |
| 1 | Cloud scan shows a positive route | newest `public.cloud_scans` row via Supabase REST | negative on all routes; last burst route `uniswap_v3>sushi_v3` net $-0.345146 at 10:16:11 PT |
| 2 | Burst confirms a hit | `node bin/chronos.cjs burst --route R --size S --attempts 100` | 0 hits in 42/42 cells (4,200 attempts) |
| 3 | Read-only preflight passes | chain id 42161, contract code, not paused, `operators(from)`, amount ≤ `maxLoan(USDC)`, `allowedRouters` for both legs | passes for all 6 routes and 7 sizes |
| 4 | Net after gas clears the floor | `hitNetAfterGasUsd` ≥ $0.05 (`MIN_NET_PROFIT_USD`, floor also ≥ 1.5 × gas) | no hits to check |
| 5 | Code seal matches | `node bin/chronos.cjs verify` exit 0; `encode --send` checks the seal and refuses if it differs | 283 files sealed, verify exit 0 |
| 6 | Chenzo's approval | typed `YES` in Termux for `chronos encode --send`, or engine LIVE promotion with `CHRONOS_MODE=auto` | not requested, not given |
| 7 | Spend caps respected | size ≤ `maxLoan(USDC)` 30,003.60; `EXEC_MAX_GAS_UNITS` 1,500,000; `MAX_DAILY_GAS_USD` $5; `MAX_CONSECUTIVE_REVERTS` 3; `MAX_DAILY_DRAWDOWN_USD` $25; `EXEC_MIN_GAS_ETH` 0.002 | no sends, so no spend |

## 5. The live send step, when a cell gets a hit

One-off path (one send, from the owner wallet, in Termux only):

1. Read the newest cloud scan and run `node bin/chronos.cjs burst --route R --size S --attempts 100`.
   Continue only if hits ≥ 1 and `hitNetAfterGasUsd` ≥ $0.05. If not, stop; do not send.
2. Build and simulate the call: `node bin/chronos.cjs encode --route <route file> --simulate`.
   Confirm the contract's own profit ≥ gas + floor (about $0.05 + $0.028 at $200).
   Set `--min-profit` to at least the gas cost plus the floor, so a send cannot pass on a profit below break-even.
3. `node bin/chronos.cjs encode --route <route file> --send` in Termux. The command needs a TTY, the owner key
   prompt and the typed `YES`. It estimates gas, shows the max fee and asks for `YES`. A non-TTY shell refuses.
4. Read the result: tx hash, block, gas used, profit, `routeHash` (must say it matches the call that was built).
   Then run `node bin/chronos.cjs journal` to record and check the receipt and profit.
5. Stop rules: 3 reverted sends in a row → back to shadow for 30 minutes; $5 gas lost to reverts in a day →
   shadow until the next UTC day; realized net ≤ −$25 in a day → stop for the day; kill switch stops all sends.

Engine path (many sends): the engine runs in SHADOW and promotes to LIVE only when all promote gates hold:
executor ready, ≥ 5 shadow wins in 24 h (`PROMOTE_MIN_WINS`), shadow win rate ≥ 60% (`PROMOTE_MIN_WIN_RATE_BPS` 6000),
simulated $/day ≥ `GO_MIN_USD_PER_DAY`, and `CHRONOS_MODE=auto`. Today the engine is in shadow and no promote gate
has a shadow win to count. A burst hit helps the shadow count; it is not a send.

## 6. Hard refusals

- The agent does not run `--send` and does not read a signing key. Chenzo runs the send in Termux.
- No live send on a cell with 0 simulated hits, or while the shortfall is above $0.
- No send with a size above `maxLoan(USDC)` (30,003.60) or outside the size ladder.
- No send if the seal check fails, the preflight fails, or the fresh estimate shows gas above the daily cap.
- No contract change and no cap change in this plan; any such change needs its own approval.

## 7. Repeat scan

Run the same 42-cell scan again (read only, no key):

```
cd ingest/chronos-console
node bin/chronos.cjs burst --route uniswap_v3>pancake_v3 --size 200 --attempts 100 --gap-ms 100
```

Change `--route` across the 6 routes and `--size` across 200, 500, 1000, 2500, 5000, 10000, 25000.
A hit is a contract success at or above `minProfit`; the output prints the hit rate and the shortfall.
