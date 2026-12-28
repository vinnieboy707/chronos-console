# Simulation burst matrix — hit rate on 6 cloud routes × 7 sizes

Command (42 runs, one per route and size): `node bin/chronos.cjs burst --route R --size S --attempts 100 --gap-ms 100 --out data/matrix/<route>__<size>.json` in `ingest/chronos-console` (`chronos burst`).
Routes: the 6 ordered pairs of the 3 cloud venues (`uniswap_v3`, `pancake_v3`, `sushi_v3`). Sizes: the 7 rungs of `SIZE_LADDER_USD` ($200, $500, $1,000, $2,500, $5,000, $10,000, $25,000).
Read 2026-12-28 10:28:45 to 10:43:29 PT (2026-12-28T18:28:45.381Z to 2026-12-28T18:43:29.541Z UTC). Raw JSON reports: `ingest/chronos-console/data/matrix/` (42 files, local data folder, not committed).

No key was read. No transaction was signed or sent. No gas was spent.

## Result

| Item | Value | Source |
| --- | --- | --- |
| Flash-loan attempts (each simulated by eth_call) | 4200 of 4200 (42 runs × 100), all complete | sum of `attemptsRun`; `complete` true in 42/42 reports |
| Hits | 0 | `hits` 0 in 42/42 reports |
| Misses | 4200, all `Unprofitable` | `missReasons.Unprofitable` 100 in 42/42 reports |
| Hit rate | 0.00% (0/4200) | `hitRate` 0 in 42/42 reports |
| Best cell (lowest shortfall) | `uniswap_v3>pancake_v3` $200, shortfall $0.356687 | report `uniswap_v3_pancake_v3__200.json`, `shortfallUsd.median` |
| Worst cell | `sushi_v3>pancake_v3` $25,000, shortfall $1106.745333 | report `sushi_v3_pancake_v3__25000.json` |
| Read failures | 0 | `readFailures` [] in 42/42 reports |
| Signed / sent | no / no | `signed` false, `sent` false in 42/42 reports |
| Gas spent | $0 | `gasSpentUsd` 0 in 42/42 reports |
| Hypothetical gas if all 4200 misses had been sent | $116.81 | sum of 100 × `gasUsdIfSentPerAttempt` over the 42 reports |
| Blocks | 537517505 → 537520703 (Arbitrum One, chain id 42161) | min `blockBefore`, max `blockAfter` |
| Gas price | 0.020000–0.020464 gwei | `gasPriceGwei` across the 42 reports |
| ETH price | $1539.72–$1543.33 | `ethUsd` (Aave oracle) across the 42 reports |
| Contract | `0x31837899Aa8e17a5EF802A17e86149216545D076` | `CHRONOS_FLASH_ARB_ADDRESS`; preflight passed in every run (code, not paused, operator, `allowedRouters`, amount ≤ `maxLoan(USDC)` 30,003.600433) |
| eth_call sender | `0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362` | `GAS_WALLET_ADDRESS`; an address only, no key |
| Flash fee / floor / minProfit | 5 bps / $0.05 / 50000 raw | `premiumBps`, `floorUsd`, `minProfitRaw` |

## Hit-rate table (hits / attempts)

| Route | $200 | $500 | $1,000 | $2,500 | $5,000 | $10,000 | $25,000 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `uniswap_v3>pancake_v3` | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) |
| `pancake_v3>uniswap_v3` | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) |
| `uniswap_v3>sushi_v3` | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) |
| `sushi_v3>uniswap_v3` | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) |
| `pancake_v3>sushi_v3` | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) |
| `sushi_v3>pancake_v3` | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) | 0/100 (0.00%) |

Every cell is 0 hits in 100 flash-loan attempts: hit rate 0.00%.

## Shortfall table (median USDC short to clear the floor)

| Route | $200 | $500 | $1,000 | $2,500 | $5,000 | $10,000 | $25,000 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `uniswap_v3>pancake_v3` | $0.356687 | $0.915696 | $2.116802 | $7.684775 | $23.484214 | $79.477547 | $451.481046 |
| `pancake_v3>uniswap_v3` | $0.400899 | $0.950546 | $2.180658 | $7.846456 | $23.816791 | $79.725856 | $440.293185 |
| `uniswap_v3>sushi_v3` | $0.390205 | $1.073892 | $2.663083 | $10.904415 | $35.700257 | $128.677778 | $742.015596 |
| `sushi_v3>uniswap_v3` | $0.430439 | $1.174648 | $2.871640 | $11.326959 | $36.471067 | $130.182534 | $743.167105 |
| `pancake_v3>sushi_v3` | $0.432471 | $1.291777 | $3.196730 | $14.483646 | $50.655405 | $186.736896 | $1090.336738 |
| `sushi_v3>pancake_v3` | $0.442769 | $1.295844 | $3.420186 | $15.049826 | $51.851098 | $188.686333 | $1106.745333 |

The shortfall is the USDC amount missing to reach amount + flash fee + floor (source: `Unprofitable(end, required)` decoded as `shortfallUsd`). 22 of 42 cells show small changes between attempts (the market moved within the 100-attempt run); the min, median and max for each cell are in the detail table.

## What the matrix shows

- No route and no size got a hit: 0 hits in 4200 flash-loan attempts, all 42 cells at 0.00%.
- The shortfall in dollars rises with size: on every route the $200 rung has the smallest dollar shortfall. In percent of size the lowest rung is: $200 on `uniswap_v3>pancake_v3` (0.178%); $500 on `pancake_v3>uniswap_v3` (0.190%); $200 on `uniswap_v3>sushi_v3` (0.195%); $200 on `sushi_v3>uniswap_v3` (0.215%); $200 on `pancake_v3>sushi_v3` (0.216%); $200 on `sushi_v3>pancake_v3` (0.221%). On the best route `uniswap_v3>pancake_v3` the shortfall goes from $0.356687 at $200 (0.178%) to $451.481046 at $25,000 (1.81%).
- The lowest shortfall at each size: $200 `uniswap_v3>pancake_v3` $0.356687; $500 `uniswap_v3>pancake_v3` $0.915696; $1,000 `uniswap_v3>pancake_v3` $2.116802; $2,500 `uniswap_v3>pancake_v3` $7.684775; $5,000 `uniswap_v3>pancake_v3` $23.484214; $10,000 `uniswap_v3>pancake_v3` $79.477547; $25,000 `pancake_v3>uniswap_v3` $440.293185.
- The smallest dollar shortfall in the whole matrix is $0.356687 at `uniswap_v3>pancake_v3` $200. The swap gap stays negative on all 3 venues and all 6 ordered pairs; a larger size adds fee and price impact and moves the call farther from profit.
- All sizes are inside the contract limit: `maxLoan(USDC)` is 30,003.600433 USDC and the largest rung is $25,000.

## Per-cell detail (42 runs)

| Route | Size | Attempts | Hits | Misses | Shortfall min / median / max (USDC) | Blocks | Gas gwei | ETH $ | Read (PT) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `uniswap_v3>pancake_v3` | $200 | 100 | 0 | 100 | $0.356687 | 537517505 → 537517575 | 0.020012 | $1542.40 | 10:28:45 |
| `uniswap_v3>pancake_v3` | $500 | 100 | 0 | 100 | $0.915696 | 537517699 → 537517766 | 0.020000 | $1542.40 | 10:29:39 |
| `uniswap_v3>pancake_v3` | $1,000 | 100 | 0 | 100 | $2.110864 / $2.116802 / $2.116802 | 537517771 → 537517845 | 0.020000 | $1542.40 | 10:30:00 |
| `uniswap_v3>pancake_v3` | $2,500 | 100 | 0 | 100 | $7.660017 / $7.684775 / $7.684775 | 537517850 → 537517926 | 0.020046 | $1542.40 | 10:30:20 |
| `uniswap_v3>pancake_v3` | $5,000 | 100 | 0 | 100 | $23.380877 / $23.484214 / $23.484214 | 537517932 → 537518000 | 0.020000 | $1543.33 | 10:30:42 |
| `uniswap_v3>pancake_v3` | $10,000 | 100 | 0 | 100 | $79.477547 | 537518007 → 537518082 | 0.020048 | $1543.33 | 10:31:02 |
| `uniswap_v3>pancake_v3` | $25,000 | 100 | 0 | 100 | $451.481046 | 537518087 → 537518159 | 0.020042 | $1543.33 | 10:31:23 |
| `pancake_v3>uniswap_v3` | $200 | 100 | 0 | 100 | $0.370649 / $0.400899 / $0.400899 | 537518164 → 537518236 | 0.020000 | $1543.33 | 10:31:44 |
| `pancake_v3>uniswap_v3` | $500 | 100 | 0 | 100 | $0.950546 | 537518241 → 537518312 | 0.020048 | $1543.33 | 10:32:05 |
| `pancake_v3>uniswap_v3` | $1,000 | 100 | 0 | 100 | $2.180658 | 537518317 → 537518387 | 0.020002 | $1543.33 | 10:32:26 |
| `pancake_v3>uniswap_v3` | $2,500 | 100 | 0 | 100 | $7.845825 / $7.846456 / $7.846456 | 537518393 → 537518461 | 0.020084 | $1543.33 | 10:32:47 |
| `pancake_v3>uniswap_v3` | $5,000 | 100 | 0 | 100 | $23.816791 | 537518467 → 537518540 | 0.020004 | $1543.33 | 10:33:08 |
| `pancake_v3>uniswap_v3` | $10,000 | 100 | 0 | 100 | $79.725856 | 537518544 → 537518614 | 0.020010 | $1543.33 | 10:33:29 |
| `pancake_v3>uniswap_v3` | $25,000 | 100 | 0 | 100 | $440.293185 | 537518621 → 537518693 | 0.020022 | $1543.33 | 10:33:50 |
| `uniswap_v3>sushi_v3` | $200 | 100 | 0 | 100 | $0.390205 / $0.390205 / $0.392577 | 537518698 → 537518762 | 0.020074 | $1542.47 | 10:34:11 |
| `uniswap_v3>sushi_v3` | $500 | 100 | 0 | 100 | $0.967327 / $1.073892 / $1.073892 | 537518769 → 537518835 | 0.020030 | $1542.47 | 10:34:32 |
| `uniswap_v3>sushi_v3` | $1,000 | 100 | 0 | 100 | $2.528420 / $2.663083 / $2.663083 | 537518842 → 537518915 | 0.020464 | $1542.47 | 10:34:53 |
| `uniswap_v3>sushi_v3` | $2,500 | 100 | 0 | 100 | $10.704195 / $10.904415 / $10.904415 | 537518920 → 537518989 | 0.020232 | $1542.47 | 10:35:14 |
| `uniswap_v3>sushi_v3` | $5,000 | 100 | 0 | 100 | $35.489750 / $35.700257 / $36.320131 | 537518993 → 537519058 | 0.020000 | $1542.47 | 10:35:36 |
| `uniswap_v3>sushi_v3` | $10,000 | 100 | 0 | 100 | $128.677778 / $128.677778 / $129.084977 | 537519064 → 537519136 | 0.020000 | $1541.67 | 10:35:57 |
| `uniswap_v3>sushi_v3` | $25,000 | 100 | 0 | 100 | $740.083639 / $742.015596 / $742.176651 | 537519143 → 537519217 | 0.020000 | $1541.67 | 10:36:18 |
| `sushi_v3>uniswap_v3` | $200 | 100 | 0 | 100 | $0.430439 | 537519223 → 537519287 | 0.020022 | $1541.67 | 10:36:39 |
| `sushi_v3>uniswap_v3` | $500 | 100 | 0 | 100 | $1.171842 / $1.174648 / $1.174648 | 537519293 → 537519365 | 0.020010 | $1540.75 | 10:37:00 |
| `sushi_v3>uniswap_v3` | $1,000 | 100 | 0 | 100 | $2.871640 / $2.871640 / $2.871651 | 537519370 → 537519436 | 0.020000 | $1540.75 | 10:37:21 |
| `sushi_v3>uniswap_v3` | $2,500 | 100 | 0 | 100 | $11.326959 / $11.326959 / $11.437397 | 537519441 → 537519508 | 0.020000 | $1540.75 | 10:37:42 |
| `sushi_v3>uniswap_v3` | $5,000 | 100 | 0 | 100 | $36.471067 / $36.471067 / $37.000700 | 537519514 → 537519583 | 0.020000 | $1540.75 | 10:38:03 |
| `sushi_v3>uniswap_v3` | $10,000 | 100 | 0 | 100 | $130.182534 / $130.182534 / $130.592151 | 537519588 → 537519653 | 0.020000 | $1540.75 | 10:38:24 |
| `sushi_v3>uniswap_v3` | $25,000 | 100 | 0 | 100 | $743.167105 / $743.167105 / $747.229733 | 537519656 → 537519726 | 0.020002 | $1540.75 | 10:38:44 |
| `pancake_v3>sushi_v3` | $200 | 100 | 0 | 100 | $0.407426 / $0.432471 / $0.441173 | 537519732 → 537519800 | 0.020020 | $1540.75 | 10:39:06 |
| `pancake_v3>sushi_v3` | $500 | 100 | 0 | 100 | $1.184034 / $1.291777 / $1.291777 | 537519805 → 537519869 | 0.020000 | $1540.75 | 10:39:28 |
| `pancake_v3>sushi_v3` | $1,000 | 100 | 0 | 100 | $3.196730 | 537519874 → 537519943 | 0.020032 | $1540.75 | 10:39:48 |
| `pancake_v3>sushi_v3` | $2,500 | 100 | 0 | 100 | $14.483646 | 537519947 → 537520010 | 0.020366 | $1540.75 | 10:40:09 |
| `pancake_v3>sushi_v3` | $5,000 | 100 | 0 | 100 | $50.655405 | 537520012 → 537520078 | 0.020004 | $1539.72 | 10:40:29 |
| `pancake_v3>sushi_v3` | $10,000 | 100 | 0 | 100 | $186.736896 | 537520085 → 537520154 | 0.020004 | $1539.72 | 10:40:50 |
| `pancake_v3>sushi_v3` | $25,000 | 100 | 0 | 100 | $1090.336738 | 537520158 → 537520220 | 0.020176 | $1539.72 | 10:41:10 |
| `sushi_v3>pancake_v3` | $200 | 100 | 0 | 100 | $0.442769 | 537520223 → 537520291 | 0.020034 | $1539.72 | 10:41:30 |
| `sushi_v3>pancake_v3` | $500 | 100 | 0 | 100 | $1.295844 | 537520294 → 537520358 | 0.020026 | $1539.72 | 10:41:50 |
| `sushi_v3>pancake_v3` | $1,000 | 100 | 0 | 100 | $3.420186 | 537520362 → 537520428 | 0.020000 | $1539.72 | 10:42:10 |
| `sushi_v3>pancake_v3` | $2,500 | 100 | 0 | 100 | $15.049826 | 537520431 → 537520495 | 0.020066 | $1539.72 | 10:42:29 |
| `sushi_v3>pancake_v3` | $5,000 | 100 | 0 | 100 | $51.157347 / $51.851098 / $51.851098 | 537520500 → 537520566 | 0.020024 | $1539.72 | 10:42:49 |
| `sushi_v3>pancake_v3` | $10,000 | 100 | 0 | 100 | $188.443126 / $188.686333 / $188.686333 | 537520571 → 537520636 | 0.020016 | $1539.72 | 10:43:09 |
| `sushi_v3>pancake_v3` | $25,000 | 100 | 0 | 100 | $1106.745333 | 537520639 → 537520703 | 0.020000 | $1540.83 | 10:43:29 |

Source for every row: `ingest/chronos-console/data/matrix/` file `<route with > as _>__<size>.json`, fields `shortfallUsd`, `blockBefore`, `blockAfter`, `gasPriceGwei`, `ethUsd`, `readAtPt`.

Verdict: no route and no size gets a hit. A live send today would revert and lose gas. The live send plan is in `reports/LIVE-SEND-PLAN-2026-12-28.md`.
