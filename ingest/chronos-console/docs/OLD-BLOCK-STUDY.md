# Old blocks: what the winning contracts do, and what limits them

Read-only study. Every number below comes from a command run on 2026-12-13 in `ingest/chronos-console`; the commands
are listed at the end.

This page is tracked in the repository, so the numbers in it are held to the same check as the code. `test/oldblocks.test.cjs`
recomputes 582 studied rows, 104 paper rows (17.9%), 27 unnamed factories and 35 unique `venuesYouLack` addresses from
`tooling/chain-history/report-A.json` and `report-B.json` (both tracked), and then asserts that this page quotes each of
those numbers. Change a report, or change this page, and the test fails until they agree again. The machine output of the
commands is `data/oldblock-winners.json`, which is not tracked; this page is the readable copy that is.

## The sample

- 2 mined windows: `tooling/chain-history/report-A.json` and `report-B.json`, both written 2026-11-27T22:21Z.
- Window A: 383 studied rows, blocks 528,024,892–528,064,574.
- Window B: 199 studied rows, blocks 528,064,855–528,103,678.
- Total: **582 studied trades, 227 won (39.0%)**.
- The rows are Arbitrum One transactions with at least one flash-loan event or two or more swap logs.

## What the winners look like

- Median winner kept **$0.05** against **$0.02** of gas: **gas is 51% of the take**.
- Lender: **own capital won 179 of 230 (77.8%)**. Aave: 0 of 69. Morpho: 23 of 132. Balancer: 11 of 23.
  Flash-loan borrowers in this sample mostly did not win; the winners funded themselves.
- Venue by swap count: uniswap_v3 339 swaps (141 in a winning tx), pancake_v3 105 (48), algebra_v1 66 (31),
  unknown factory `0x88a60e…C03a` 43 (32), sushi_v3 35 (6), curve_stable 35 (13).
- Shape: **2 legs on uniswap_v3 won 32 of 66 (48.5%)**; 1 leg on uniswap_v3 won 25 of 110 (22.7%);
  2 legs pancake_v3+uniswap_v3 won 14 of 19 (73.7%); 2 legs algebra_v1 alone won 0 of 17.
- The single biggest shape by median kept: **4 legs, pancake_v3 + uniswap_v3 + unknown factory `0xd0019e…d28b`,
  median kept $390.45 over 2 trades**.

## The winners' contracts

`chronos history contracts --top=15` reads each winner's runtime code with `eth_getCode`. Size is bytes of runtime code.
"Capabilities" are 4-byte selectors found in that code (`executeOperation`, `receiveFlashLoan`, the V3/Pancake/Algebra
swap callbacks, `multicall(bytes[])`).

| # | Contract | Kept USD | Gas USD/tx | Legs | Venues | Runtime | Capabilities | Bottleneck the tool names |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 0x74e6afef5705beb126c6d3bf46f8fad8f3e07825 | 931.31 | 0.05 | 4 | uniswap_v3 + algebra_v1 + unknown 0xd0019e…d28b | 24,499 B | multicall(bytes[]) | at the 24 KB limit: no room for another venue |
| 2 | 0x9dda6ef3d919c9bc8885d5560999a3640431e8e6 | 689.34 | 0.02 | 2, 4 | uniswap_v3 + pancake_v3 + 3 unknown factories | 7,707 B | none found | no V3 callback: each leg pays an extra token transfer |
| 3 | 0x0000000000001ff3684f28c67538d4d072c22734 | 278.51 | 0.02 | 3, 2 | pancake_v3 + curve_stable + 2 unknown factories | 1,009 B | none found | no V3 callback: each leg pays an extra token transfer |
| 4 | 0x2d01411773c8c24805306e89a41f7855c3c4fe65 | 238.92 | 0.02 | 2 | uniswap_v3 only | 24,380 B | uniswapV3SwapCallback | at the 24 KB limit: no room for another venue |
| 5 | 0xc36442b4a4522e871399cd717abdd847ab11fe88 | 111.44 | 0.06 | 3, 4 | uniswap_v3 + pancake_v3 + unknown 0xd0019e…d28b | 24,384 B | multicall(bytes[]) | at the 24 KB limit: no room for another venue |
| 6 | 0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae | 52.99 | 0.03 | 2 | uniswap_v3 + pancake_v3 | 5,176 B | none found | no V3 callback |
| 7 | 0xa7c75188e445773596d54fae72ec5099eecfafc4 | 35.90 | 0.01 | 1 | algebra_v1 | 23,883 B | all three swap callbacks | no multicall: one external call per leg |
| 8 | 0xdc14d41bfcd386e035bd1ba3072d2f8c5e21eb9a | 10.06 | 0.03 | 3 | Curve + Balancer + unknown 0x9C2ABD…8544 | 5,372 B | none found | no V3 callback |
| 9 | 0xf68bf16aa0d86b3cd2f2da17f027e32d5d320de3 | 8.71 | 0.02 | 1 | uniswap_v3 | 24,470 B | executeOperation + all three callbacks | at the 24 KB limit |
| 10 | 0xf471ffd9560a0cbeedb69fff8b5edc6f92f05548 | 8.65 | 1.35 | 1 | uniswap_v3 | 12,338 B | uniswapV3SwapCallback | no multicall |

The 24 KB group (4 of the top 5) is at the EIP-170 code limit: none of them can add another venue without a proxy.
The 1,009-byte contract (0x0000…1ff3) holds $278.51 with almost no code of its own: a thin proxy that delegates the
work, which is how it dodges the size limit.

More than 40 addresses in the same table have **0 bytes of code** today (for example 0x953c1ba7…, 0xd151bbd1…,
0xede356e2…, 0x3f3f4a27…, 0x32a4e638…). Those rows won, but no contract is there now: an EOA recipient, or code that
was removed after the trade. The doubled swap logs they produced cannot be attributed to code by this reader.

## What the data says makes them win

1. **They own the capital.** 179 of 230 winners paid no flash premium at all: own capital, repaid in the same
   transaction, so the only cost is gas. Aave-funded transactions won 0 of 69 in this sample.
2. **They use venues this install does not have.** 104 of 582 trades (17.9%) touched one of 27 factories the console
   cannot name. The largest single win ($931.31, 4 legs) routed through unknown factory `0xd0019e…d28b`.
   The reports' own `venuesYouLack` lists 35 unique addresses across both windows: it also sees pools in transactions
   the row filter dropped, so the studied rows name 27 of them.
3. **Two legs, not one.** 2-leg uniswap_v3 won 48.5% against 22.7% for one leg. The 1-leg rows are fee capture, not
   a cross-venue spread: 222 of 582 rows (38.1%) moved funds through one pool only.
4. **They keep gas small.** Median winner gas is $0.02 and 538,458 gas units. 29 of 582 transactions sit above the 95th
   percentile (1,760,593 gas), median 2,262,433 units there: the extra legs are what make a trade expensive.
5. **They are fast and small.** Median kept is $0.05. 160 of 227 winners kept under $0.10, with median $0.03 against
   $0.02 gas. The edge is a stream of small, cheap, repeated trades, not one big gap.

## Bottlenecks

- **Gas (51% of the median take).** At a $0.05 median win, a doubled gas cost removes the profit. A route must clear
  about 3× its gas before it is worth sending.
- **The 24 KB code limit.** Four of the top five winners are at it. A new venue cannot be added without a proxy or a
  second contract.
- **Venue coverage.** 27 factories are unnamed here and carry 17.9% of the studied flow. A route the console cannot
  quote is a route it cannot take.
- **Capital.** The winning model is own capital; the console's model is a flash loan. A flash premium plus gas must fit
  inside a median $0.05 gap.
- **Lender choice.** Morpho won 23 of 132; Aave 0 of 69. A lender chosen by APR alone is not the lender the winners use.

## Anomalies (from `chronos history anomalies`)

- dust: 160 of 227 winners kept under $0.10 (median $0.03, median gas $0.02).
- gas outliers: 29 of 582 above 1,760,593 gas, median 2,262,433 there.
- paper-only: 104 of 582 on 27 unknown factories.
- single-pool: 222 of 582 (38.1%) were one pool, not a cross-venue spread.

## What this study could not measure

- `chronos research 2` exited 2 with `No .env found. Run: chronos setup`, so no fresh live window was read. Only the two
  mined reports were available.
- Block timestamps: the reports give block numbers and the time the report was written (2026-11-27T22:21Z), not the
  time of each trade. No per-trade date is claimed.
- Which venue each unknown factory is: the reader names them by address only. The reports list 35 unnamed addresses in
  `venuesYouLack`; 27 of them appear in the 582 studied rows.
- Whether the 0-byte addresses ran code at the time of the trade.
- Kept USD is priced from token deltas with the report's own price source; tokens it could not price are excluded from
  the total (`keptUsd` is null for those rows and they are not counted as winners).

## Commands run (all read-only)

    node bin/chronos.cjs history study            # exit 0
    node bin/chronos.cjs history anomalies        # exit 0
    node bin/chronos.cjs history lessons          # exit 0
    node bin/chronos.cjs history contracts --top=15   # exit 0, eth_getCode on https://arb1.arbitrum.io/rpc
    node bin/chronos.cjs research 2               # exit 2: No .env found. Run: chronos setup

Nothing was signed or sent, and no source file was changed.
