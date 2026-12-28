# Arbitrage variable sweep - Base, Arbitrum One, Ethereum mainnet

Read-only simulation run started 12/28/2026, 12:38:36 PT and ended 12/28/2026, 13:03:26 PT (UTC start 2026-12-28T20:38:36.624Z, end 2026-12-28T21:03:26.974Z). No key was read, no transaction was signed and no money moved.

**Source:** `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` (tool `tooling/chain-history/edge-evidence/multichain-sweep.cjs`). **Mode:** simulation-only (eth_call quotes through the own quoter/router/pool of each venue; nothing signed or sent; no key read).

## Answer

**No positive net cell was found.** 0 hits in 15221 tested cells (15721 cells built; 500 cells FAILED for lack of a lender balance; 66 quote failures recorded).

- Highest net: **-$0.0063** on WETH/AAVE AAVE->WETH->AAVE buy uniswap_v3:500 -> sell pancake_v3:500 $25 block 537545478 lender uniswap_v4 (arbitrum, block 537545478, read 12/28/2026, 12:41:47 PT).
- Highest gross before costs: **$0.0220** on WETH/AAVE AAVE->WETH->AAVE buy uniswap_v3:500 -> sell pancake_v3:500 $25 block 537545478 lender uniswap_v4 (arbitrum, block 537545478, read 12/28/2026, 12:41:47 PT).
- Highest gross after flash fee, before gas: **$0.0220** on WETH/AAVE AAVE->WETH->AAVE buy uniswap_v3:500 -> sell pancake_v3:500 $25 block 537545478 lender uniswap_v4 (arbitrum, block 537545478).
- Positive gross before any cost: 33 cells. Positive after flash fee: 33 cells. Positive after gas: 0 cells.
- Snapshots read per chain: base 3, arbitrum 1, ethereum 3. Arbitrum has one snapshot (public Arbitrum nodes prune pinned state; a second snapshot was stopped at the shared budget; see Method and Remaining items).
- Gas per attempt: base $0.0084; arbitrum $0.0283; ethereum $0.2676/$0.2415/$0.2151. Gas alone is the gap between positive gross and positive net.
- Every tested cell and its both-direction partner (where tested) is in the tables below. Source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`.

## Method and definitions

- **Quote path:** leg 1 is quoted with the venue's own quoter, router or pool view at a pinned block; leg 2 is quoted at the exact raw output of leg 1. All calls are `eth_call` through Multicall3, read-only.
- **Arbitrum state:** public Arbitrum nodes prune pinned state within about a minute (error: Unknown state). Arbitrum quote calls use the node's latest state at call time; the block number printed for an Arbitrum row is the head read at the start of that snapshot. Base and Ethereum calls use one pinned block per snapshot. A positive Arbitrum cell is not trusted until it is quoted again back-to-back.
- **grossUsd** = (leg2 output - amount in) in the borrowed token, valued at the chain USD price. **flashFeeUsd** = ceil(amountIn * feeBps / 10000) in the borrowed token at the same price. **gasUsd** = `eth_gasPrice` x 900,000 gas units x ETH/USD. **netUsd** = grossUsd - flashFeeUsd - gasUsd. A hit is netUsd > 0.
- **Lender chosen per cell:** the lender with the lowest real fee whose on-chain balance of the borrowed token is at least the size at that block. A failed balance read never counts as zero; it makes that lender unavailable for that token.
- **Prices:** Aave oracle `getAssetPrice` (8 decimals); when the oracle has no price for a token, a Uniswap V3 $100 probe quote against USDC (or 0.01 WETH) is used. The source is printed per token. A fallback probe is a quote after a $100 trade, so a shallow pool can distort it; see the fallback price warning below.
- **Fallback price warning (FAILED-quality price):** Arbitrum cbBTC price came from a Uniswap V3 uniswap_v3:500 quote 100 USDC -> token (Aave price missing) at $113433.99, while Ethereum Aave oracle cbBTC at the same run was $48620.05 (ratio 2.33x). The $100 probe trade moved the shallow Arbitrum pool. Gross and net USD for Arbitrum cbBTC pairs are therefore overstated by about that ratio; no Arbitrum cbBTC cell was positive even with the overstatement, so the direction of the result does not change.
- **Sizes:** the smallest rung $25 is quoted for every pair, both directions, and every ordered pair of quoted markets. The full ladder $10, $25, $50, $100, $200, $500, $1,000, $2,500, $5,000, $10,000, $25,000 is quoted for the top 2 routes of each pair and direction, plus any route already positive at $25.
- **Bound for cells not laddered:** each pool's execution rate is non-increasing as amount in grows (constant-product, concentrated-liquidity and stable pools), so a route that loses at $25 cannot become positive at a larger size on the same pools. That bound is why only the top routes are laddered; the count of routes not laddered is reported below.
- **Gas bound:** the L2 L1 data fee is not included, so Base and Arbitrum gas is a small lower bound and their true net is slightly lower than shown. Mainnet gas is the full L1 gas price x 900,000.
- **Snapshots read per chain:** base 3, arbitrum 1, ethereum 3. Arbitrum has one snapshot: one Arbitrum snapshot took 492 s at the shared budget because public Arbitrum nodes prune pinned state and the node gas cap split multi-call batches; a second snapshot was stopped. Base and Ethereum each have three pinned-block snapshots.
- **Lenders:** the repo has no `src/lender-rules.ts`; the live lender set is the lenders the repo reads (`ingest/chronos-console/lib/lenders.cjs`, `docs/reference/FLASH_LENDERS.md`) and the chain wiring read on the deployed Arbitrum contract. Fees are read live: Aave `FLASHLOAN_PREMIUM_TOTAL()`, Balancer V2 collector `getFlashLoanFeePercentage()`, Morpho Blue 0 bps, Uniswap V4 0 bps where a PoolManager exists.
- **Chains order:** cheapest gas chain first: Base, then Arbitrum One, then Ethereum mainnet.

## Tested cells, hits and read windows

Every row: n = tested cells (all venues, both directions, all sizes, all blocks) in that chain; window = blocks read; source = this JSON; read time PT = first read start to last read end. Hit rate = hits / n.

| Chain | Blocks read | Window | Block time PT | Read time PT | Cells built | Cells without a lender (FAILED) | Tested n | Hits | Hit rate | Best net USD | Best gross USD | Source |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| base | 76499747, 76499872, 76499995 | blocks 76499747 to 76499995 | 12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:34 PT | 12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:54 PT | 6597 | 468 | 6129 | 0 | 0.00% | -$0.0096 | -$0.0012 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| arbitrum | 537545478 | blocks 537545478 to 537545478 | 12/28/2026, 12:41:46 PT to 12/28/2026, 12:41:46 PT | 12/28/2026, 12:41:47 PT to 12/28/2026, 12:50:04 PT | 4840 | 2 | 4838 | 0 | 0.00% | -$0.0063 | $0.0220 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| ethereum | 26731374, 26731376, 26731379 | blocks 26731374 to 26731379 | 12/28/2026, 13:02:11 PT to 12/28/2026, 13:03:11 PT | 12/28/2026, 13:02:15 PT to 12/28/2026, 13:03:26 PT | 4284 | 30 | 4254 | 0 | 0.00% | -$0.2064 | $0.0087 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| **Total** | - | blocks 76499747 to 76499995; blocks 537545478 to 537545478; blocks 26731374 to 26731379 | - | 12/28/2026, 12:38:36 to 12/28/2026, 13:03:26 PT | 15721 | 500 | 15221 | 0 | 0.00% | -$0.0063 | $0.0220 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |

## Each block read: gas, prices and counts

Every number is from the snapshot in the JSON. Base and Ethereum use one pinned block per snapshot; Arbitrum uses latest state at call time and the block shown is the head read at snapshot start. Read time PT is the wall-clock time of the snapshot. Gas USD = eth_gasPrice x 900,000 x ETH/USD (Aave oracle).

| Chain | Block | Block time PT | Read time PT | Gas gwei | ETH/USD | Gas USD per attempt | Cells built | Tested n | Hits | Quote failures (FAILED) | Source |
| --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| base | 76499747 | 12/28/2026, 12:38:45 PT | 12/28/2026, 12:38:45 PT | 0.006000 | $1551.16 | $0.0084 | 2200 | 2044 | 0 | 8 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| base | 76499872 | 12/28/2026, 12:39:10 PT | 12/28/2026, 12:39:09 PT | 0.006000 | $1551.16 | $0.0084 | 2199 | 2043 | 0 | 9 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| base | 76499995 | 12/28/2026, 12:39:34 PT | 12/28/2026, 12:39:34 PT | 0.006000 | $1551.16 | $0.0084 | 2198 | 2042 | 0 | 10 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| arbitrum | 537545478 | 12/28/2026, 12:41:46 PT | 12/28/2026, 12:41:47 PT | 0.020272 | $1550.64 | $0.0283 | 4840 | 4838 | 0 | 39 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| ethereum | 26731374 | 12/28/2026, 13:02:11 PT | 12/28/2026, 13:02:15 PT | 0.191901 | $1549.53 | $0.2676 | 1428 | 1418 | 0 | 0 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| ethereum | 26731376 | 12/28/2026, 13:02:35 PT | 12/28/2026, 13:02:44 PT | 0.173171 | $1549.53 | $0.2415 | 1428 | 1418 | 0 | 0 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |
| ethereum | 26731379 | 12/28/2026, 13:03:11 PT | 12/28/2026, 13:03:13 PT | 0.154274 | $1549.53 | $0.2151 | 1428 | 1418 | 0 | 0 | `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json` |

## Hit rate by pair and direction - base

Window: blocks 76499747 to 76499995 (12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:34 PT); read time PT: 12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:54 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. n = tested cells across all venues, both directions as split below, all sizes and all blocks at this chain. Hit rate = hits / n.

| Pair | Direction (borrow -> quote -> borrow) | n at $25 | n all sizes | Hits | Hit rate | Best net USD (size, buy -> sell, block) | Best gross USD |
| --- | --- | ---: | ---: | ---: | ---: | --- | ---: |
| AERO/USDC | AERO->USDC->AERO | 270 | 330 | 0 | 0.00% | -$0.0298 ($10, aerodrome:volatile -> uniswap_v3:500, block 76499995) | -$0.0214 |
| AERO/USDC | USDC->AERO->USDC | 270 | 330 | 0 | 0.00% | -$0.0298 ($10, uniswap_v3:500 -> aerodrome:volatile, block 76499995) | -$0.0214 |
| EURC/USDC | EURC->USDC->EURC | 126 | 186 | 0 | 0.00% | -$0.0105 ($10, uniswap_v3:500 -> pancake_v3:100, block 76499747) | -$0.0022 |
| EURC/USDC | USDC->EURC->USDC | 126 | 186 | 0 | 0.00% | -$0.0105 ($10, pancake_v3:100 -> uniswap_v3:500, block 76499747) | -$0.0022 |
| USDC/DAI | DAI->USDC->DAI | 168 | 204 | 0 | 0.00% | -$0.0098 ($10, uniswap_v3:100 -> pancake_v3:100, block 76499747) | -$0.0014 |
| USDC/DAI | USDC->DAI->USDC | 168 | 228 | 0 | 0.00% | -$0.0098 ($10, pancake_v3:100 -> uniswap_v3:100, block 76499747) | -$0.0014 |
| USDC/USDT | USDC->USDT->USDC | 270 | 330 | 0 | 0.00% | -$0.0104 ($10, uniswap_v3:100 -> pancake_v3:100, block 76499747) | -$0.0020 |
| WETH/AERO | AERO->WETH->AERO | 214 | 274 | 0 | 0.00% | -$0.0151 ($10, aerodrome:volatile -> pancake_v3:500, block 76499995) | -$0.0068 |
| WETH/AERO | WETH->AERO->WETH | 216 | 276 | 0 | 0.00% | -$0.0151 ($10, pancake_v3:500 -> aerodrome:volatile, block 76499995) | -$0.0068 |
| WETH/DAI | DAI->WETH->DAI | 210 | 246 | 0 | 0.00% | -$0.3525 ($10, uniswap_v3:500 -> pancake_v3:500, block 76499747) | -$0.3441 |
| WETH/DAI | WETH->DAI->WETH | 216 | 276 | 0 | 0.00% | -$0.3528 ($10, pancake_v3:500 -> uniswap_v3:500, block 76499747) | -$0.3444 |
| WETH/DEGEN | DEGEN->WETH->DEGEN | 324 | 360 | 0 | 0.00% | -$0.0792 ($10, aerodrome:volatile -> uniswap_v3:3000, block 76499747) | -$0.0708 |
| WETH/DEGEN | WETH->DEGEN->WETH | 330 | 390 | 0 | 0.00% | -$0.0890 ($10, uniswap_v3:3000 -> aerodrome:volatile, block 76499747) | -$0.0806 |
| WETH/USDC | USDC->WETH->USDC | 329 | 389 | 0 | 0.00% | -$0.0096 ($10, uniswap_v3:100 -> pancake_v3:100, block 76499872) | -$0.0012 |
| WETH/USDC | WETH->USDC->WETH | 330 | 390 | 0 | 0.00% | -$0.0096 ($10, pancake_v3:100 -> uniswap_v3:100, block 76499872) | -$0.0012 |
| WETH/USDT | WETH->USDT->WETH | 117 | 177 | 0 | 0.00% | -$0.0388 ($10, uniswap_v3:3000 -> uniswap_v3:500, block 76499747) | -$0.0304 |
| WETH/cbBTC | WETH->cbBTC->WETH | 216 | 276 | 0 | 0.00% | -$0.0105 ($10, pancake_v3:100 -> uniswap_v3:500, block 76499995) | -$0.0021 |
| WETH/cbBTC | cbBTC->WETH->cbBTC | 216 | 276 | 0 | 0.00% | -$0.0103 ($10, uniswap_v3:500 -> pancake_v3:100, block 76499995) | -$0.0019 |
| WETH/wstETH | WETH->wstETH->WETH | 165 | 225 | 0 | 0.00% | -$0.0386 ($10, aerodrome:volatile -> uniswap_v3:100, block 76499747) | -$0.0303 |
| WETH/wstETH | wstETH->WETH->wstETH | 168 | 228 | 0 | 0.00% | -$0.0386 ($10, uniswap_v3:100 -> aerodrome:volatile, block 76499747) | -$0.0303 |
| cbBTC/USDC | USDC->cbBTC->USDC | 216 | 276 | 0 | 0.00% | -$0.0113 ($10, pancake_v3:100 -> uniswap_v3:500, block 76499995) | -$0.0029 |
| cbBTC/USDC | cbBTC->USDC->cbBTC | 216 | 276 | 0 | 0.00% | -$0.0113 ($10, pancake_v3:100 -> pancake_v3:500, block 76499747) | -$0.0029 |

### Full hit-rate matrix - base (tested cells / hits by pair, direction and size)

Window: blocks 76499747 to 76499995 (12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:34 PT); read time PT: 12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:54 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. Each cell is `n / hits` where n = tested cells at that pair, direction and size across all venues and all blocks at this chain; hits = cells with netUsd > 0. `-` = no tested cell at that size (not laddered or failed); `F` = cells exist but FAILED (no lender / quote failure).

| Pair | Direction | $10 | $25 | $50 | $100 | $200 | $500 | $1000 | $2500 | $5000 | $10000 | $25000 | Total n | Hits |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AERO/USDC | AERO->USDC->AERO | 6/0 | 270/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 330 | 0 |
| AERO/USDC | USDC->AERO->USDC | 6/0 | 270/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 330 | 0 |
| EURC/USDC | EURC->USDC->EURC | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| EURC/USDC | USDC->EURC->USDC | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| USDC/DAI | DAI->USDC->DAI | 6/0 | 168/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | F | F | F | F | 204 | 0 |
| USDC/DAI | USDC->DAI->USDC | 6/0 | 168/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 228 | 0 |
| USDC/USDT | USDC->USDT->USDC | 6/0 | 270/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 330 | 0 |
| WETH/AERO | AERO->WETH->AERO | 6/0 | 214/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 274 | 0 |
| WETH/AERO | WETH->AERO->WETH | 6/0 | 216/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 276 | 0 |
| WETH/DAI | DAI->WETH->DAI | 6/0 | 210/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | F | F | F | F | 246 | 0 |
| WETH/DAI | WETH->DAI->WETH | 6/0 | 216/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 276 | 0 |
| WETH/DEGEN | DEGEN->WETH->DEGEN | 6/0 | 324/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | F | F | F | F | 360 | 0 |
| WETH/DEGEN | WETH->DEGEN->WETH | 6/0 | 330/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 390 | 0 |
| WETH/USDC | USDC->WETH->USDC | 6/0 | 329/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 389 | 0 |
| WETH/USDC | WETH->USDC->WETH | 6/0 | 330/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 390 | 0 |
| WETH/USDT | WETH->USDT->WETH | 6/0 | 117/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 177 | 0 |
| WETH/cbBTC | WETH->cbBTC->WETH | 6/0 | 216/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 276 | 0 |
| WETH/cbBTC | cbBTC->WETH->cbBTC | 6/0 | 216/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 276 | 0 |
| WETH/wstETH | WETH->wstETH->WETH | 6/0 | 165/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 225 | 0 |
| WETH/wstETH | wstETH->WETH->wstETH | 6/0 | 168/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 228 | 0 |
| cbBTC/USDC | USDC->cbBTC->USDC | 6/0 | 216/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 276 | 0 |
| cbBTC/USDC | cbBTC->USDC->cbBTC | 6/0 | 216/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 276 | 0 |

### Hit rate by size - base

Window: blocks 76499747 to 76499995 (12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:34 PT); read time PT: 12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:54 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. n = tested cells at that size across all pairs, venues and blocks.

| Size USD | Tested n | Hits | Hit rate | Best net USD | Best gross USD | Cells FAILED (no lender) at this size |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 132 | 0 | 0.00% | -$0.0096 | -$0.0012 | 0 |
| 25 | 4881 | 0 | 0.00% | -$0.0117 | -$0.0033 | 396 |
| 50 | 132 | 0 | 0.00% | -$0.0158 | -$0.0075 | 0 |
| 100 | 132 | 0 | 0.00% | -$0.0249 | -$0.0165 | 0 |
| 200 | 132 | 0 | 0.00% | -$0.0414 | -$0.0330 | 0 |
| 500 | 132 | 0 | 0.00% | -$0.0949 | -$0.0865 | 0 |
| 1000 | 132 | 0 | 0.00% | -$0.1940 | -$0.1856 | 0 |
| 2500 | 114 | 0 | 0.00% | -$0.5750 | -$0.5666 | 18 |
| 5000 | 114 | 0 | 0.00% | -$1.4793 | -$1.4709 | 18 |
| 10000 | 114 | 0 | 0.00% | -$4.3015 | -$4.2932 | 18 |
| 25000 | 114 | 0 | 0.00% | -$20.8848 | -$20.8764 | 18 |

## Hit rate by pair and direction - arbitrum

Window: blocks 537545478 to 537545478 (12/28/2026, 12:41:46 PT to 12/28/2026, 12:41:46 PT); read time PT: 12/28/2026, 12:41:47 PT to 12/28/2026, 12:50:04 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. n = tested cells across all venues, both directions as split below, all sizes and all blocks at this chain. Hit rate = hits / n.

| Pair | Direction (borrow -> quote -> borrow) | n at $25 | n all sizes | Hits | Hit rate | Best net USD (size, buy -> sell, block) | Best gross USD |
| --- | --- | ---: | ---: | ---: | ---: | --- | ---: |
| USDC.e/USDT | USDC.e->USDT->USDC.e | 156 | 176 | 0 | 0.00% | -$0.0293 ($10, uniswap_v3:100 -> curve_stable:2pool USDC.e/USDT0, block 537545478) | -$0.0010 |
| USDC.e/USDT | USDT->USDC.e->USDT | 156 | 176 | 0 | 0.00% | -$0.0293 ($10, curve_stable:2pool USDC.e/USDT0 -> uniswap_v3:100, block 537545478) | -$0.0010 |
| USDC/DAI | DAI->USDC->DAI | 87 | 107 | 0 | 0.00% | -$0.0302 ($10, uniswap_v3:100 -> pancake_v3:100, block 537545478) | -$0.0019 |
| USDC/DAI | USDC->DAI->USDC | 80 | 100 | 0 | 0.00% | -$0.0302 ($10, pancake_v3:100 -> uniswap_v3:100, block 537545478) | -$0.0019 |
| USDC/USDT | USDC->USDT->USDC | 132 | 152 | 0 | 0.00% | -$0.0292 ($10, curve_stable:USDC/USDT0 (StableSwap-NG) -> uniswap_v3:100, block 537545478) | -$0.0009 |
| USDC/USDT | USDT->USDC->USDT | 132 | 152 | 0 | 0.00% | -$0.0292 ($10, uniswap_v3:100 -> curve_stable:USDC/USDT0 (StableSwap-NG), block 537545478) | -$0.0009 |
| WBTC/USDC | USDC->WBTC->USDC | 121 | 141 | 0 | 0.00% | -$0.0337 ($10, pancake_v3:500 -> uniswap_v3:500, block 537545478) | -$0.0054 |
| WBTC/USDC | WBTC->USDC->WBTC | 110 | 130 | 0 | 0.00% | -$0.0395 ($10, uniswap_v3:500 -> pancake_v3:500, block 537545478) | -$0.0112 |
| WETH/AAVE | AAVE->WETH->AAVE | 72 | 92 | 0 | 0.00% | -$0.0063 ($25, uniswap_v3:500 -> pancake_v3:500, block 537545478) | $0.0220 |
| WETH/AAVE | WETH->AAVE->WETH | 72 | 92 | 0 | 0.00% | -$0.0294 ($10, pancake_v3:500 -> uniswap_v3:500, block 537545478) | -$0.0011 |
| WETH/ARB | ARB->WETH->ARB | 210 | 230 | 0 | 0.00% | -$0.0298 ($10, uniswap_v3:500 -> dromos_v3:WETH/ARB (Dromos CL), block 537545478) | -$0.0015 |
| WETH/ARB | WETH->ARB->WETH | 210 | 230 | 0 | 0.00% | -$0.0372 ($10, dromos_v3:WETH/ARB (Dromos CL) -> uniswap_v3:500, block 537545478) | -$0.0089 |
| WETH/DAI | DAI->WETH->DAI | 110 | 130 | 0 | 0.00% | -$0.0746 ($10, uniswap_v3:500 -> uniswap_v3:3000, block 537545478) | -$0.0463 |
| WETH/DAI | WETH->DAI->WETH | 110 | 130 | 0 | 0.00% | -$0.0745 ($10, uniswap_v3:3000 -> uniswap_v3:500, block 537545478) | -$0.0463 |
| WETH/GMX | GMX->WETH->GMX | 100 | 118 | 0 | 0.00% | -$0.0926 ($10, uniswap_v3:10000 -> uniswap_v3:3000, block 537545478) | -$0.0643 |
| WETH/GMX | WETH->GMX->WETH | 100 | 120 | 0 | 0.00% | -$0.0979 ($10, uniswap_v3:3000 -> uniswap_v3:10000, block 537545478) | -$0.0697 |
| WETH/LINK | LINK->WETH->LINK | 132 | 152 | 0 | 0.00% | -$0.0374 ($10, uniswap_v3:500 -> pancake_v3:500, block 537545478) | -$0.0091 |
| WETH/LINK | WETH->LINK->WETH | 132 | 152 | 0 | 0.00% | -$0.0374 ($10, pancake_v3:500 -> uniswap_v3:500, block 537545478) | -$0.0092 |
| WETH/PENDLE | PENDLE->WETH->PENDLE | 132 | 152 | 0 | 0.00% | -$0.0699 ($25, uniswap_v3:3000 -> uniswap_v3:500, block 537545478) | -$0.0417 |
| WETH/PENDLE | WETH->PENDLE->WETH | 132 | 152 | 0 | 0.00% | -$0.0610 ($10, uniswap_v3:500 -> uniswap_v2, block 537545478) | -$0.0327 |
| WETH/UNI | UNI->WETH->UNI | 56 | 76 | 0 | 0.00% | -$0.0693 ($10, uniswap_v3:3000 -> pancake_v3:500, block 537545478) | -$0.0410 |
| WETH/UNI | WETH->UNI->WETH | 56 | 76 | 0 | 0.00% | -$0.0638 ($10, pancake_v3:500 -> uniswap_v3:3000, block 537545478) | -$0.0355 |
| WETH/USDC | USDC->WETH->USDC | 306 | 322 | 0 | 0.00% | -$0.0384 ($10, pancake_v3:100 -> uniswap_v3:500, block 537545478) | -$0.0101 |
| WETH/USDC | WETH->USDC->WETH | 306 | 324 | 0 | 0.00% | -$0.0314 ($10, dromos_v3:WETH/USDC (Dromos CL) -> pancake_v3:100, block 537545478) | -$0.0031 |
| WETH/USDT | USDT->WETH->USDT | 210 | 230 | 0 | 0.00% | -$0.0374 ($10, pancake_v3:500 -> uniswap_v3:500, block 537545478) | -$0.0091 |
| WETH/USDT | WETH->USDT->WETH | 210 | 230 | 0 | 0.00% | -$0.0374 ($10, uniswap_v3:500 -> pancake_v3:500, block 537545478) | -$0.0091 |
| WETH/WBTC | WBTC->WETH->WBTC | 156 | 176 | 0 | 0.00% | -$0.0331 ($10, uniswap_v3:500 -> pancake_v3:100, block 537545478) | -$0.0049 |
| WETH/WBTC | WETH->WBTC->WETH | 156 | 176 | 0 | 0.00% | -$0.0308 ($10, pancake_v3:100 -> uniswap_v3:500, block 537545478) | -$0.0025 |
| WETH/cbBTC | WETH->cbBTC->WETH | 6 | 26 | 0 | 0.00% | -$0.3250 ($10, uniswap_v3:3000 -> pancake_v3:100, block 537545478) | -$0.2967 |
| WETH/cbBTC | cbBTC->WETH->cbBTC | 6 | 26 | 0 | 0.00% | -$0.2881 ($10, pancake_v3:100 -> uniswap_v3:3000, block 537545478) | -$0.2598 |
| WETH/wstETH | WETH->wstETH->WETH | 90 | 110 | 0 | 0.00% | -$0.0326 ($10, camelot_v2 -> uniswap_v3:100, block 537545478) | -$0.0044 |
| WETH/wstETH | wstETH->WETH->wstETH | 88 | 108 | 0 | 0.00% | -$0.0326 ($10, uniswap_v3:100 -> camelot_v2, block 537545478) | -$0.0044 |
| cbBTC/USDC | USDC->cbBTC->USDC | 6 | 26 | 0 | 0.00% | -$9.7137 ($10, uniswap_v3:500 -> pancake_v3:100, block 537545478) | -$9.6854 |
| cbBTC/USDC | cbBTC->USDC->cbBTC | 6 | 26 | 0 | 0.00% | -$9.4184 ($10, pancake_v3:100 -> uniswap_v3:500, block 537545478) | -$9.3901 |
| crvUSD/USDC | USDC->crvUSD->USDC | 2 | 22 | 0 | 0.00% | -$9.9901 ($10, curve_stable:crvUSD/USDC (StableSwap-NG) -> pancake_v2, block 537545478) | -$9.9618 |

### Full hit-rate matrix - arbitrum (tested cells / hits by pair, direction and size)

Window: blocks 537545478 to 537545478 (12/28/2026, 12:41:46 PT to 12/28/2026, 12:41:46 PT); read time PT: 12/28/2026, 12:41:47 PT to 12/28/2026, 12:50:04 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. Each cell is `n / hits` where n = tested cells at that pair, direction and size across all venues and all blocks at this chain; hits = cells with netUsd > 0. `-` = no tested cell at that size (not laddered or failed); `F` = cells exist but FAILED (no lender / quote failure).

| Pair | Direction | $10 | $25 | $50 | $100 | $200 | $500 | $1000 | $2500 | $5000 | $10000 | $25000 | Total n | Hits |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USDC.e/USDT | USDC.e->USDT->USDC.e | 2/0 | 156/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 176 | 0 |
| USDC.e/USDT | USDT->USDC.e->USDT | 2/0 | 156/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 176 | 0 |
| USDC/DAI | DAI->USDC->DAI | 2/0 | 87/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 107 | 0 |
| USDC/DAI | USDC->DAI->USDC | 2/0 | 80/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 100 | 0 |
| USDC/USDT | USDC->USDT->USDC | 2/0 | 132/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 152 | 0 |
| USDC/USDT | USDT->USDC->USDT | 2/0 | 132/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 152 | 0 |
| WBTC/USDC | USDC->WBTC->USDC | 2/0 | 121/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 141 | 0 |
| WBTC/USDC | WBTC->USDC->WBTC | 2/0 | 110/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 130 | 0 |
| WETH/AAVE | AAVE->WETH->AAVE | 2/0 | 72/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 92 | 0 |
| WETH/AAVE | WETH->AAVE->WETH | 2/0 | 72/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 92 | 0 |
| WETH/ARB | ARB->WETH->ARB | 2/0 | 210/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 230 | 0 |
| WETH/ARB | WETH->ARB->WETH | 2/0 | 210/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 230 | 0 |
| WETH/DAI | DAI->WETH->DAI | 2/0 | 110/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 130 | 0 |
| WETH/DAI | WETH->DAI->WETH | 2/0 | 110/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 130 | 0 |
| WETH/GMX | GMX->WETH->GMX | 2/0 | 100/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | F | 118 | 0 |
| WETH/GMX | WETH->GMX->WETH | 2/0 | 100/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 120 | 0 |
| WETH/LINK | LINK->WETH->LINK | 2/0 | 132/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 152 | 0 |
| WETH/LINK | WETH->LINK->WETH | 2/0 | 132/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 152 | 0 |
| WETH/PENDLE | PENDLE->WETH->PENDLE | 2/0 | 132/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 152 | 0 |
| WETH/PENDLE | WETH->PENDLE->WETH | 2/0 | 132/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 152 | 0 |
| WETH/UNI | UNI->WETH->UNI | 2/0 | 56/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 76 | 0 |
| WETH/UNI | WETH->UNI->WETH | 2/0 | 56/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 76 | 0 |
| WETH/USDC | USDC->WETH->USDC | 2/0 | 306/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | - | - | 322 | 0 |
| WETH/USDC | WETH->USDC->WETH | 2/0 | 306/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 1/0 | 1/0 | 324 | 0 |
| WETH/USDT | USDT->WETH->USDT | 2/0 | 210/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 230 | 0 |
| WETH/USDT | WETH->USDT->WETH | 2/0 | 210/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 230 | 0 |
| WETH/WBTC | WBTC->WETH->WBTC | 2/0 | 156/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 176 | 0 |
| WETH/WBTC | WETH->WBTC->WETH | 2/0 | 156/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 176 | 0 |
| WETH/cbBTC | WETH->cbBTC->WETH | 2/0 | 6/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 26 | 0 |
| WETH/cbBTC | cbBTC->WETH->cbBTC | 2/0 | 6/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 26 | 0 |
| WETH/wstETH | WETH->wstETH->WETH | 2/0 | 90/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 110 | 0 |
| WETH/wstETH | wstETH->WETH->wstETH | 2/0 | 88/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 108 | 0 |
| cbBTC/USDC | USDC->cbBTC->USDC | 2/0 | 6/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 26 | 0 |
| cbBTC/USDC | cbBTC->USDC->cbBTC | 2/0 | 6/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 26 | 0 |
| crvUSD/USDC | USDC->crvUSD->USDC | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 2/0 | 22 | 0 |

### Hit rate by size - arbitrum

Window: blocks 537545478 to 537545478 (12/28/2026, 12:41:46 PT to 12/28/2026, 12:41:46 PT); read time PT: 12/28/2026, 12:41:47 PT to 12/28/2026, 12:50:04 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. n = tested cells at that size across all pairs, venues and blocks.

| Size USD | Tested n | Hits | Hit rate | Best net USD | Best gross USD | Cells FAILED (no lender) at this size |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 70 | 0 | 0.00% | -$0.0292 | -$0.0009 | 0 |
| 25 | 4146 | 0 | 0.00% | -$0.0063 | $0.0220 | 0 |
| 50 | 70 | 0 | 0.00% | -$0.0329 | -$0.0046 | 0 |
| 100 | 70 | 0 | 0.00% | -$0.0379 | -$0.0096 | 0 |
| 200 | 70 | 0 | 0.00% | -$0.0487 | -$0.0205 | 0 |
| 500 | 70 | 0 | 0.00% | -$0.0891 | -$0.0608 | 0 |
| 1000 | 70 | 0 | 0.00% | -$0.1770 | -$0.1487 | 0 |
| 2500 | 70 | 0 | 0.00% | -$0.4565 | -$0.4282 | 0 |
| 5000 | 70 | 0 | 0.00% | -$1.0723 | -$1.0441 | 0 |
| 10000 | 67 | 0 | 0.00% | -$2.8450 | -$2.8167 | 0 |
| 25000 | 65 | 0 | 0.00% | -$12.5599 | -$12.5316 | 2 |

## Hit rate by pair and direction - ethereum

Window: blocks 26731374 to 26731379 (12/28/2026, 13:02:11 PT to 12/28/2026, 13:03:11 PT); read time PT: 12/28/2026, 13:02:15 PT to 12/28/2026, 13:03:26 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. n = tested cells across all venues, both directions as split below, all sizes and all blocks at this chain. Hit rate = hits / n.

| Pair | Direction (borrow -> quote -> borrow) | n at $25 | n all sizes | Hits | Hit rate | Best net USD (size, buy -> sell, block) | Best gross USD |
| --- | --- | ---: | ---: | ---: | ---: | --- | ---: |
| DAI/USDT | DAI->USDT->DAI | 60 | 120 | 0 | 0.00% | -$0.2173 ($10, curve_3pool -> uniswap_v3:100, block 26731379) | -$0.0022 |
| DAI/USDT | USDT->DAI->USDT | 60 | 120 | 0 | 0.00% | -$0.2173 ($10, uniswap_v3:100 -> curve_3pool, block 26731379) | -$0.0022 |
| USDC/DAI | DAI->USDC->DAI | 126 | 186 | 0 | 0.00% | -$0.2169 ($10, curve_3pool -> uniswap_v3:100, block 26731379) | -$0.0018 |
| USDC/DAI | USDC->DAI->USDC | 126 | 186 | 0 | 0.00% | -$0.2169 ($10, uniswap_v3:100 -> curve_3pool, block 26731379) | -$0.0018 |
| USDC/USDT | USDC->USDT->USDC | 126 | 186 | 0 | 0.00% | -$0.2171 ($10, uniswap_v3:100 -> curve_3pool, block 26731379) | -$0.0019 |
| USDC/USDT | USDT->USDC->USDT | 126 | 186 | 0 | 0.00% | -$0.2171 ($10, curve_3pool -> uniswap_v3:100, block 26731379) | -$0.0019 |
| WBTC/USDC | USDC->WBTC->USDC | 126 | 186 | 0 | 0.00% | -$0.2517 ($10, uniswap_v2 -> uniswap_v3:500, block 26731379) | -$0.0366 |
| WBTC/USDC | WBTC->USDC->WBTC | 126 | 186 | 0 | 0.00% | -$0.2521 ($10, uniswap_v3:500 -> uniswap_v2, block 26731379) | -$0.0370 |
| WETH/AAVE | AAVE->WETH->AAVE | 36 | 96 | 0 | 0.00% | -$0.2474 ($10, uniswap_v3:500 -> uniswap_v3:3000, block 26731379) | -$0.0323 |
| WETH/AAVE | WETH->AAVE->WETH | 36 | 96 | 0 | 0.00% | -$0.2474 ($10, uniswap_v3:3000 -> uniswap_v3:500, block 26731379) | -$0.0323 |
| WETH/DAI | DAI->WETH->DAI | 60 | 120 | 0 | 0.00% | -$0.2352 ($10, uniswap_v3:3000 -> uniswap_v3:500, block 26731379) | -$0.0200 |
| WETH/DAI | WETH->DAI->WETH | 60 | 120 | 0 | 0.00% | -$0.2352 ($10, uniswap_v3:500 -> uniswap_v3:3000, block 26731379) | -$0.0200 |
| WETH/LINK | LINK->WETH->LINK | 60 | 120 | 0 | 0.00% | -$0.2064 ($10, pancake_v3:2500 -> uniswap_v3:500, block 26731379) | $0.0087 |
| WETH/LINK | WETH->LINK->WETH | 60 | 120 | 0 | 0.00% | -$0.2064 ($10, uniswap_v3:500 -> pancake_v3:2500, block 26731379) | $0.0087 |
| WETH/PEPE | PEPE->WETH->PEPE | 36 | 96 | 0 | 0.00% | -$0.2747 ($10, uniswap_v2 -> uniswap_v3:3000, block 26731379) | -$0.0571 |
| WETH/PEPE | WETH->PEPE->WETH | 36 | 96 | 0 | 0.00% | -$0.2747 ($10, uniswap_v3:3000 -> uniswap_v2, block 26731379) | -$0.0571 |
| WETH/SHIB | SHIB->WETH->SHIB | 36 | 66 | 0 | 0.00% | -$0.2754 ($10, uniswap_v2 -> uniswap_v3:3000, block 26731379) | -$0.0602 |
| WETH/SHIB | WETH->SHIB->WETH | 36 | 96 | 0 | 0.00% | -$0.2754 ($10, uniswap_v3:3000 -> uniswap_v2, block 26731379) | -$0.0603 |
| WETH/UNI | UNI->WETH->UNI | 36 | 96 | 0 | 0.00% | -$0.2445 ($10, uniswap_v3:3000 -> uniswap_v3:500, block 26731379) | -$0.0288 |
| WETH/UNI | WETH->UNI->WETH | 36 | 96 | 0 | 0.00% | -$0.2445 ($10, uniswap_v3:500 -> uniswap_v3:3000, block 26731379) | -$0.0288 |
| WETH/USDC | USDC->WETH->USDC | 216 | 276 | 0 | 0.00% | -$0.2156 ($10, uniswap_v3:100 -> pancake_v3:100, block 26731379) | $0.0060 |
| WETH/USDC | WETH->USDC->WETH | 216 | 276 | 0 | 0.00% | -$0.2156 ($10, pancake_v3:100 -> uniswap_v3:100, block 26731379) | $0.0060 |
| WETH/USDT | USDT->WETH->USDT | 126 | 186 | 0 | 0.00% | -$0.2145 ($10, uniswap_v3:100 -> pancake_v3:500, block 26731379) | $0.0010 |
| WETH/USDT | WETH->USDT->WETH | 126 | 186 | 0 | 0.00% | -$0.2145 ($10, pancake_v3:500 -> uniswap_v3:100, block 26731379) | $0.0010 |
| WETH/WBTC | WBTC->WETH->WBTC | 126 | 186 | 0 | 0.00% | -$0.2181 ($10, uniswap_v3:500 -> uniswap_v3:100, block 26731379) | $0.0058 |
| WETH/WBTC | WETH->WBTC->WETH | 126 | 186 | 0 | 0.00% | -$0.2177 ($10, uniswap_v3:100 -> uniswap_v3:500, block 26731379) | $0.0065 |
| WETH/cbBTC | WETH->cbBTC->WETH | 36 | 96 | 0 | 0.00% | -$0.2985 ($10, uniswap_v3:3000 -> uniswap_v3:500, block 26731379) | -$0.0834 |
| WETH/cbBTC | cbBTC->WETH->cbBTC | 36 | 96 | 0 | 0.00% | -$0.2988 ($10, uniswap_v3:500 -> uniswap_v3:3000, block 26731379) | -$0.0836 |
| cbBTC/USDC | USDC->cbBTC->USDC | 36 | 96 | 0 | 0.00% | -$0.2477 ($10, uniswap_v3:3000 -> uniswap_v3:500, block 26731379) | -$0.0325 |
| cbBTC/USDC | cbBTC->USDC->cbBTC | 36 | 96 | 0 | 0.00% | -$0.2477 ($10, uniswap_v3:500 -> uniswap_v3:3000, block 26731379) | -$0.0326 |

### Full hit-rate matrix - ethereum (tested cells / hits by pair, direction and size)

Window: blocks 26731374 to 26731379 (12/28/2026, 13:02:11 PT to 12/28/2026, 13:03:11 PT); read time PT: 12/28/2026, 13:02:15 PT to 12/28/2026, 13:03:26 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. Each cell is `n / hits` where n = tested cells at that pair, direction and size across all venues and all blocks at this chain; hits = cells with netUsd > 0. `-` = no tested cell at that size (not laddered or failed); `F` = cells exist but FAILED (no lender / quote failure).

| Pair | Direction | $10 | $25 | $50 | $100 | $200 | $500 | $1000 | $2500 | $5000 | $10000 | $25000 | Total n | Hits |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI/USDT | DAI->USDT->DAI | 6/0 | 60/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 120 | 0 |
| DAI/USDT | USDT->DAI->USDT | 6/0 | 60/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 120 | 0 |
| USDC/DAI | DAI->USDC->DAI | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| USDC/DAI | USDC->DAI->USDC | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| USDC/USDT | USDC->USDT->USDC | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| USDC/USDT | USDT->USDC->USDT | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| WBTC/USDC | USDC->WBTC->USDC | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| WBTC/USDC | WBTC->USDC->WBTC | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| WETH/AAVE | AAVE->WETH->AAVE | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| WETH/AAVE | WETH->AAVE->WETH | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| WETH/DAI | DAI->WETH->DAI | 6/0 | 60/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 120 | 0 |
| WETH/DAI | WETH->DAI->WETH | 6/0 | 60/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 120 | 0 |
| WETH/LINK | LINK->WETH->LINK | 6/0 | 60/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 120 | 0 |
| WETH/LINK | WETH->LINK->WETH | 6/0 | 60/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 120 | 0 |
| WETH/PEPE | PEPE->WETH->PEPE | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| WETH/PEPE | WETH->PEPE->WETH | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| WETH/SHIB | SHIB->WETH->SHIB | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | F | F | F | F | F | 66 | 0 |
| WETH/SHIB | WETH->SHIB->WETH | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| WETH/UNI | UNI->WETH->UNI | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| WETH/UNI | WETH->UNI->WETH | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| WETH/USDC | USDC->WETH->USDC | 6/0 | 216/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 276 | 0 |
| WETH/USDC | WETH->USDC->WETH | 6/0 | 216/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 276 | 0 |
| WETH/USDT | USDT->WETH->USDT | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| WETH/USDT | WETH->USDT->WETH | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| WETH/WBTC | WBTC->WETH->WBTC | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| WETH/WBTC | WETH->WBTC->WETH | 6/0 | 126/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 186 | 0 |
| WETH/cbBTC | WETH->cbBTC->WETH | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| WETH/cbBTC | cbBTC->WETH->cbBTC | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| cbBTC/USDC | USDC->cbBTC->USDC | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |
| cbBTC/USDC | cbBTC->USDC->cbBTC | 6/0 | 36/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 6/0 | 96 | 0 |

### Hit rate by size - ethereum

Window: blocks 26731374 to 26731379 (12/28/2026, 13:02:11 PT to 12/28/2026, 13:03:11 PT); read time PT: 12/28/2026, 13:02:15 PT to 12/28/2026, 13:03:26 PT; source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. n = tested cells at that size across all pairs, venues and blocks.

| Size USD | Tested n | Hits | Hit rate | Best net USD | Best gross USD | Cells FAILED (no lender) at this size |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 180 | 0 | 0.00% | -$0.2064 | $0.0087 | 0 |
| 25 | 2484 | 0 | 0.00% | -$0.2186 | $0.0060 | 0 |
| 50 | 180 | 0 | 0.00% | -$0.2240 | $0.0065 | 0 |
| 100 | 180 | 0 | 0.00% | -$0.2329 | -$0.0058 | 0 |
| 200 | 180 | 0 | 0.00% | -$0.2507 | -$0.0356 | 0 |
| 500 | 180 | 0 | 0.00% | -$0.3041 | -$0.0889 | 0 |
| 1000 | 174 | 0 | 0.00% | -$0.3931 | -$0.1780 | 6 |
| 2500 | 174 | 0 | 0.00% | -$0.6610 | -$0.4458 | 6 |
| 5000 | 174 | 0 | 0.00% | -$1.1098 | -$0.8946 | 6 |
| 10000 | 174 | 0 | 0.00% | -$2.0160 | -$1.8009 | 6 |
| 25000 | 174 | 0 | 0.00% | -$4.8049 | -$4.5898 | 6 |

## Top cells by net and by gross (near misses)

### base - window blocks 76499747 to 76499995 (12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:34 PT), read time PT 12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:54 PT, source `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`

Top 10 by net USD:

| Block | Pair | Direction | Buy | Sell | Size USD | Lender | Fee bps | Gross USD | Flash fee USD | Gas USD | Net USD |
| ---: | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 76499872 | WETH/USDC | USDC->WETH->USDC | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | 0 | -$0.0012 | $0.0000 | $0.0084 | -$0.0096 |
| 76499872 | WETH/USDC | WETH->USDC->WETH | pancake_v3:100 | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0012 | $0.0000 | $0.0084 | -$0.0096 |
| 76499995 | WETH/USDC | USDC->WETH->USDC | uniswap_v3:100 | uniswap_v3:500 | 10 | balancer_v2 | 0 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499995 | WETH/USDC | WETH->USDC->WETH | uniswap_v3:500 | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499995 | WETH/USDC | USDC->WETH->USDC | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | 0 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499995 | WETH/USDC | WETH->USDC->WETH | pancake_v3:100 | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499747 | USDC/DAI | DAI->USDC->DAI | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | 0 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499872 | USDC/DAI | DAI->USDC->DAI | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | 0 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499995 | USDC/DAI | DAI->USDC->DAI | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | 0 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499747 | USDC/DAI | USDC->DAI->USDC | pancake_v3:100 | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |

Top 5 by gross USD before any cost (same route may be laddered; one row per cell):

| Block | Pair | Direction | Buy | Sell | Size USD | Lender | Gross USD | Flash fee USD | Gas USD | Net USD |
| ---: | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| 76499872 | WETH/USDC | USDC->WETH->USDC | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | -$0.0012 | $0.0000 | $0.0084 | -$0.0096 |
| 76499872 | WETH/USDC | WETH->USDC->WETH | pancake_v3:100 | uniswap_v3:100 | 10 | balancer_v2 | -$0.0012 | $0.0000 | $0.0084 | -$0.0096 |
| 76499995 | WETH/USDC | USDC->WETH->USDC | uniswap_v3:100 | uniswap_v3:500 | 10 | balancer_v2 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499995 | WETH/USDC | WETH->USDC->WETH | uniswap_v3:500 | uniswap_v3:100 | 10 | balancer_v2 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |
| 76499995 | WETH/USDC | USDC->WETH->USDC | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | -$0.0014 | $0.0000 | $0.0084 | -$0.0098 |

Best gross route, both directions at block 76499872, size $10 (source `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`):

| Direction | Buy venue | Sell venue | Gross USD | Flash fee USD | Gas USD | Net USD |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| WETH->USDC->WETH | uniswap_v3:100 | pancake_v3:100 | -$0.0029 | $0.0000 | $0.0084 | -$0.0113 |
| WETH->USDC->WETH | pancake_v3:100 | uniswap_v3:100 | -$0.0012 | $0.0000 | $0.0084 | -$0.0096 |
| USDC->WETH->USDC | uniswap_v3:100 | pancake_v3:100 | -$0.0012 | $0.0000 | $0.0084 | -$0.0096 |
| USDC->WETH->USDC | pancake_v3:100 | uniswap_v3:100 | -$0.0029 | $0.0000 | $0.0084 | -$0.0113 |

### arbitrum - window blocks 537545478 to 537545478 (12/28/2026, 12:41:46 PT to 12/28/2026, 12:41:46 PT), read time PT 12/28/2026, 12:41:47 PT to 12/28/2026, 12:50:04 PT, source `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`

Top 10 by net USD:

| Block | Pair | Direction | Buy | Sell | Size USD | Lender | Fee bps | Gross USD | Flash fee USD | Gas USD | Net USD |
| ---: | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 537545478 | WETH/AAVE | AAVE->WETH->AAVE | uniswap_v3:500 | pancake_v3:500 | 25 | uniswap_v4 | 0 | $0.0220 | $0.0000 | $0.0283 | -$0.0063 |
| 537545478 | USDC/USDT | USDT->USDC->USDT | uniswap_v3:100 | curve_stable:USDC/USDT0 (StableSwap-NG) | 10 | balancer_v2 | 0 | -$0.0009 | $0.0000 | $0.0283 | -$0.0292 |
| 537545478 | USDC/USDT | USDC->USDT->USDC | curve_stable:USDC/USDT0 (StableSwap-NG) | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0009 | $0.0000 | $0.0283 | -$0.0292 |
| 537545478 | USDC.e/USDT | USDT->USDC.e->USDT | curve_stable:2pool USDC.e/USDT0 | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0010 | $0.0000 | $0.0283 | -$0.0293 |
| 537545478 | USDC.e/USDT | USDC.e->USDT->USDC.e | uniswap_v3:100 | curve_stable:2pool USDC.e/USDT0 | 10 | balancer_v2 | 0 | -$0.0010 | $0.0000 | $0.0283 | -$0.0293 |
| 537545478 | WETH/AAVE | AAVE->WETH->AAVE | uniswap_v3:500 | pancake_v3:500 | 10 | uniswap_v4 | 0 | -$0.0011 | $0.0000 | $0.0283 | -$0.0294 |
| 537545478 | WETH/AAVE | WETH->AAVE->WETH | pancake_v3:500 | uniswap_v3:500 | 10 | balancer_v2 | 0 | -$0.0011 | $0.0000 | $0.0283 | -$0.0294 |
| 537545478 | USDC.e/USDT | USDC.e->USDT->USDC.e | curve_stable:2pool USDC.e/USDT0 | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0012 | $0.0000 | $0.0283 | -$0.0295 |
| 537545478 | USDC.e/USDT | USDT->USDC.e->USDT | uniswap_v3:100 | curve_stable:2pool USDC.e/USDT0 | 10 | balancer_v2 | 0 | -$0.0012 | $0.0000 | $0.0283 | -$0.0295 |
| 537545478 | USDC/USDT | USDT->USDC->USDT | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | 0 | -$0.0013 | $0.0000 | $0.0283 | -$0.0296 |

Top 5 by gross USD before any cost (same route may be laddered; one row per cell):

| Block | Pair | Direction | Buy | Sell | Size USD | Lender | Gross USD | Flash fee USD | Gas USD | Net USD |
| ---: | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| 537545478 | WETH/AAVE | AAVE->WETH->AAVE | uniswap_v3:500 | pancake_v3:500 | 25 | uniswap_v4 | $0.0220 | $0.0000 | $0.0283 | -$0.0063 |
| 537545478 | USDC/USDT | USDT->USDC->USDT | uniswap_v3:100 | curve_stable:USDC/USDT0 (StableSwap-NG) | 10 | balancer_v2 | -$0.0009 | $0.0000 | $0.0283 | -$0.0292 |
| 537545478 | USDC/USDT | USDC->USDT->USDC | curve_stable:USDC/USDT0 (StableSwap-NG) | uniswap_v3:100 | 10 | balancer_v2 | -$0.0009 | $0.0000 | $0.0283 | -$0.0292 |
| 537545478 | USDC.e/USDT | USDT->USDC.e->USDT | curve_stable:2pool USDC.e/USDT0 | uniswap_v3:100 | 10 | balancer_v2 | -$0.0010 | $0.0000 | $0.0283 | -$0.0293 |
| 537545478 | USDC.e/USDT | USDC.e->USDT->USDC.e | uniswap_v3:100 | curve_stable:2pool USDC.e/USDT0 | 10 | balancer_v2 | -$0.0010 | $0.0000 | $0.0283 | -$0.0293 |

Best gross route, both directions at block 537545478, size $25 (source `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`):

| Direction | Buy venue | Sell venue | Gross USD | Flash fee USD | Gas USD | Net USD |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| WETH->AAVE->WETH | uniswap_v3:500 | pancake_v3:500 | -$0.0857 | $0.0000 | $0.0283 | -$0.1140 |
| WETH->AAVE->WETH | pancake_v3:500 | uniswap_v3:500 | -$0.0193 | $0.0000 | $0.0283 | -$0.0475 |
| AAVE->WETH->AAVE | uniswap_v3:500 | pancake_v3:500 | $0.0220 | $0.0000 | $0.0283 | -$0.0063 |
| AAVE->WETH->AAVE | pancake_v3:500 | uniswap_v3:500 | -$0.0446 | $0.0000 | $0.0283 | -$0.0729 |

### ethereum - window blocks 26731374 to 26731379 (12/28/2026, 13:02:11 PT to 12/28/2026, 13:03:11 PT), read time PT 12/28/2026, 13:02:15 PT to 12/28/2026, 13:03:26 PT, source `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`

Top 10 by net USD:

| Block | Pair | Direction | Buy | Sell | Size USD | Lender | Fee bps | Gross USD | Flash fee USD | Gas USD | Net USD |
| ---: | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 26731379 | WETH/LINK | LINK->WETH->LINK | pancake_v3:2500 | uniswap_v3:500 | 10 | balancer_v2 | 0 | $0.0087 | $0.0000 | $0.2151 | -$0.2064 |
| 26731379 | WETH/LINK | WETH->LINK->WETH | uniswap_v3:500 | pancake_v3:2500 | 10 | balancer_v2 | 0 | $0.0087 | $0.0000 | $0.2151 | -$0.2064 |
| 26731379 | WETH/USDT | USDT->WETH->USDT | uniswap_v3:100 | pancake_v3:500 | 10 | balancer_v2 | 0 | $0.0007 | $0.0000 | $0.2151 | -$0.2145 |
| 26731379 | WETH/USDT | WETH->USDT->WETH | pancake_v3:500 | uniswap_v3:100 | 10 | balancer_v2 | 0 | $0.0007 | $0.0000 | $0.2151 | -$0.2145 |
| 26731379 | WETH/USDC | USDC->WETH->USDC | uniswap_v3:100 | pancake_v3:100 | 10 | balancer_v2 | 0 | -$0.0005 | $0.0000 | $0.2151 | -$0.2156 |
| 26731379 | WETH/USDC | WETH->USDC->WETH | pancake_v3:100 | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0005 | $0.0000 | $0.2151 | -$0.2156 |
| 26731379 | USDC/DAI | DAI->USDC->DAI | curve_3pool | uniswap_v3:100 | 10 | balancer_v2 | 0 | -$0.0018 | $0.0000 | $0.2151 | -$0.2169 |
| 26731379 | USDC/DAI | USDC->DAI->USDC | uniswap_v3:100 | curve_3pool | 10 | balancer_v2 | 0 | -$0.0018 | $0.0000 | $0.2151 | -$0.2169 |
| 26731379 | USDC/DAI | USDC->DAI->USDC | pancake_v3:100 | curve_3pool | 10 | balancer_v2 | 0 | -$0.0018 | $0.0000 | $0.2151 | -$0.2170 |
| 26731379 | USDC/DAI | DAI->USDC->DAI | curve_3pool | pancake_v3:100 | 10 | balancer_v2 | 0 | -$0.0018 | $0.0000 | $0.2151 | -$0.2170 |

Top 5 by gross USD before any cost (same route may be laddered; one row per cell):

| Block | Pair | Direction | Buy | Sell | Size USD | Lender | Gross USD | Flash fee USD | Gas USD | Net USD |
| ---: | --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| 26731379 | WETH/LINK | LINK->WETH->LINK | pancake_v3:2500 | uniswap_v3:500 | 10 | balancer_v2 | $0.0087 | $0.0000 | $0.2151 | -$0.2064 |
| 26731379 | WETH/LINK | WETH->LINK->WETH | uniswap_v3:500 | pancake_v3:2500 | 10 | balancer_v2 | $0.0087 | $0.0000 | $0.2151 | -$0.2064 |
| 26731374 | WETH/LINK | LINK->WETH->LINK | pancake_v3:2500 | uniswap_v3:500 | 10 | balancer_v2 | $0.0081 | $0.0000 | $0.2676 | -$0.2595 |
| 26731376 | WETH/LINK | LINK->WETH->LINK | pancake_v3:2500 | uniswap_v3:500 | 10 | balancer_v2 | $0.0081 | $0.0000 | $0.2415 | -$0.2334 |
| 26731374 | WETH/LINK | WETH->LINK->WETH | uniswap_v3:500 | pancake_v3:2500 | 10 | balancer_v2 | $0.0081 | $0.0000 | $0.2676 | -$0.2596 |

Best gross route, both directions at block 26731379, size $10 (source `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`):

| Direction | Buy venue | Sell venue | Gross USD | Flash fee USD | Gas USD | Net USD |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| WETH->LINK->WETH | uniswap_v3:500 | pancake_v3:2500 | $0.0087 | $0.0000 | $0.2151 | -$0.2064 |
| LINK->WETH->LINK | pancake_v3:2500 | uniswap_v3:500 | $0.0087 | $0.0000 | $0.2151 | -$0.2064 |

## What was tested - coverage

### Tokens verified on chain, with price source

**base** - verified 9/9: WETH, USDC, USDT, cbBTC, DAI, AERO, wstETH, DEGEN, EURC. Source: on-chain symbol() and decimals() in `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`.
- Prices at block 76499747 (12/28/2026, 12:38:45 PT): WETH $1551.163840 [Aave oracle getAssetPrice]; USDC $0.999840 [Aave oracle getAssetPrice]; cbBTC $48592.700000 [Aave oracle getAssetPrice]; wstETH $1943.814976 [Aave oracle getAssetPrice]; EURC $1.067008 [Aave oracle getAssetPrice]; USDT $0.999425 [Uniswap V3 uniswap_v3:500 quote 100 USDC -> token (Aave price missing)]; DAI $1.000030 [Uniswap V3 uniswap_v3:500 quote 100 USDC -> token (Aave price missing)]; AERO $0.387683 [Uniswap V3 uniswap_v3:500 quote 100 USDC -> token (Aave price missing)]; DEGEN $0.000723 [Uniswap V3 uniswap_v3:500 quote 0.01 WETH -> token (Aave price missing)].

**arbitrum** - verified 15/15: WETH, USDC, USDC.e, USDT, WBTC, cbBTC, DAI, LINK, UNI, AAVE, ARB, wstETH, GMX, PENDLE, crvUSD. Source: on-chain symbol() and decimals() in `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`.
- Prices at block 537545478 (12/28/2026, 12:41:46 PT): WETH $1550.638910 [Aave oracle getAssetPrice]; USDC $0.999835 [Aave oracle getAssetPrice]; USDC.e $0.999835 [Aave oracle getAssetPrice]; USDT $0.999295 [Aave oracle getAssetPrice]; WBTC $48553.060121 [Aave oracle getAssetPrice]; DAI $0.999887 [Aave oracle getAssetPrice]; LINK $7.443260 [Aave oracle getAssetPrice]; AAVE $92.710850 [Aave oracle getAssetPrice]; ARB $0.096584 [Aave oracle getAssetPrice]; wstETH $1943.278868 [Aave oracle getAssetPrice]; cbBTC $113433.987091 [Uniswap V3 uniswap_v3:500 quote 100 USDC -> token (Aave price missing)]; UNI $4.970056 [Uniswap V3 uniswap_v3:500 quote 0.01 WETH -> token (Aave price missing)]; GMX $12.813827 [Uniswap V3 uniswap_v3:500 quote 0.01 WETH -> token (Aave price missing)]; PENDLE $0.940255 [Uniswap V3 uniswap_v3:500 quote 0.01 WETH -> token (Aave price missing)].
- FAILED prices: crvUSD: no Aave price and no Uniswap V3 WETH/USDC pool for a price probe

**ethereum** - verified 11/11: WETH, USDC, USDT, WBTC, cbBTC, DAI, LINK, UNI, AAVE, PEPE, SHIB. Source: on-chain symbol() and decimals() in `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`.
- Prices at block 26731374 (12/28/2026, 13:02:11 PT): WETH $1549.527815 [Aave oracle getAssetPrice]; USDC $0.999804 [Aave oracle getAssetPrice]; USDT $0.998900 [Aave oracle getAssetPrice]; WBTC $48621.779592 [Aave oracle getAssetPrice]; cbBTC $48620.050177 [Aave oracle getAssetPrice]; DAI $0.999945 [Aave oracle getAssetPrice]; LINK $7.438830 [Aave oracle getAssetPrice]; UNI $4.472586 [Aave oracle getAssetPrice]; AAVE $92.347344 [Aave oracle getAssetPrice]; PEPE $0.000004 [Uniswap V3 uniswap_v3:3000 quote 0.01 WETH -> token (Aave price missing)]; SHIB $0.000003 [Uniswap V3 uniswap_v3:500 quote 0.01 WETH -> token (Aave price missing)].

### Venues checked on chain

Each venue is only used when all checks pass. Failed checks are listed with their reason (FAILED, not zero).

**base**

| Venue / pool | Kind | Result | Checks and reason |
| --- | --- | --- | --- |
| uniswap_v3 | v3 | OK | factory code bytes 24535; feeAmountTickSpacing(500)=10; quoter code bytes 8273; quoter.factory()=0x33128a8f; getPool(WETH,USDC,500)=0xd0b53D92; quote 10 USDC -> WETH 6440853570592291 |
| pancake_v3 | v3 | OK | factory code bytes 5151; feeAmountTickSpacing(500)=10; quoter code bytes 8331; quoter.factory()=0x0bfbcf9f; getPool(WETH,USDC,500)=0xB775272E; quote 10 USDC -> WETH 6439828965636095 |
| uniswap_v2 | v2 | OK | factory code bytes 13859; router code bytes 17891; router.factory()=0x8909dc15; getPair(WETH,USDC)=0x88A43bbD; getAmountsOut(10 USDC) last=6420527792390643 |
| aerodrome | aerodrome | OK | factory code bytes 3516; router code bytes 23581; router.defaultFactory()=0x420dd381; getPool(WETH,USDC,false)=0xcDAC0d6c; getAmountsOut(10 USDC,false) last=6407157098321481; getPool(WETH,USDC,true)=0x35480296; getAmountsOut(10 USDC,true) last=6428176494891999 |
| sushi_v3 | - | NOT TESTED | candidate factory 0x1af4... has no code on Base |
| curve | - | NOT TESTED | no Curve pool addresses for Base in the repo |
| uniswap_v4 | - | NOT TESTED | no Uniswap V4 PoolManager address for Base in the repo |
| balancer_v2 | - | NOT TESTED | Balancer V2 is read by the repo as a flash lender, not as a quoted venue; no pool list in repo |

**arbitrum**

| Venue / pool | Kind | Result | Checks and reason |
| --- | --- | --- | --- |
| uniswap_v3 | v3 | OK | factory code bytes 24535; feeAmountTickSpacing(500)=10; quoter code bytes 8273; quoter.factory()=0x1f98431c; getPool(WETH,USDC,500)=0xC6962004; quote 10 USDC -> WETH 6439694439372918 |
| pancake_v3 | v3 | OK | factory code bytes 5151; feeAmountTickSpacing(500)=10; quoter code bytes 8331; quoter.factory()=0x0bfbcf9f; getPool(WETH,USDC,500)=0xd9e2a1a6; quote 10 USDC -> WETH 6439693980213407 |
| sushi_v3 | v3 | OK | factory code bytes 24535; feeAmountTickSpacing(500)=10; quoter code bytes 8273; quoter.factory()=0x1af415a1; getPool(WETH,USDC,500)=0xf3Eb87C1; quote 10 USDC -> WETH 6441476698414219 |
| uniswap_v2 | v2 | OK | factory code bytes 13859; router code bytes 17891; router.factory()=0xf1d7cc64; getPair(WETH,USDC)=0xF64Dfe17; getAmountsOut(10 USDC) last=6421367735370618 |
| sushi_v2 | v2 | OK | factory code bytes 11264; router code bytes 17762; router.factory()=0xc35dadb6; getPair(WETH,USDC)=0x57b85FEf; getAmountsOut(10 USDC) last=6417953943824804 |
| pancake_v2 | v2 | OK | factory code bytes 14075; router code bytes 17885; router.factory()=0x02a84c1b; getPair(WETH,USDC)=0xA59bd260; getAmountsOut(10 USDC) last=5459240289998768 |
| camelot_v2 | camelot_v2 | OK | factory code bytes 23646; getPair(WETH,USDC)=0x54B26fAf; pair.getAmountOut(2.5 USDC)=1598931054379727 |
| curve_stable:USDC/USDT0 (StableSwap-NG) | curve | OK | pool code bytes 24049; coins=0xaf88d0,0xfd086b; get_dy(0,1,1e6)=1000775 |
| curve_stable:2pool USDC.e/USDT0 | curve | OK | pool code bytes 16831; coins=0xff970a,0xfd086b; get_dy(0,1,1e6)=1000800 |
| curve_stable:crvUSD/USDC (StableSwap-NG) | curve | OK | pool code bytes 24049; coins=0x498bf2,0xaf88d0; get_dy(0,1,1e6)=0 |
| curve_stable:crvUSD/USDT0 (StableSwap-NG) | curve | OK | pool code bytes 24049; coins=0x498bf2,0xfd086b; get_dy(0,1,1e6)=0 |
| dromos_v3:WETH/USDC (Dromos CL) | dromos | OK | pool code bytes 45; metaquoter quote=1551140 |
| dromos_v3:LINK/WETH (Dromos CL) | dromos | OK | pool code bytes 45; metaquoter quote=451807297941 |
| dromos_v3:WETH/USDT0 (Dromos CL) | dromos | FAILED | pool code bytes 45 | REASON: execution reverted: ZL |
| dromos_v3:WETH/ARB (Dromos CL) | dromos | OK | pool code bytes 45; metaquoter quote=16058263940393028959 |
| dromos_v3:PENDLE/WETH (Dromos CL) | dromos | OK | pool code bytes 45; metaquoter quote=603196722699 |
| dromos_v3:wstETH/WETH (Dromos CL) | dromos | FAILED | pool code bytes 45 | REASON: execution reverted: ZL |
| ramses_v3:ts10 | ramses | FAILED | pool code bytes 21609; liquidity=0 | REASON: liquidity is zero |
| ramses_v3:ts50 | ramses | FAILED | pool code bytes 21609; liquidity=0 | REASON: liquidity is zero |
| ramses_v3:ts100 | ramses | OK | pool code bytes 21609; liquidity=221784561092; ramses quoter quote=1308119 |
| algebra_v1 | - | NOT TESTED | quote-only in venues.json: no verified Algebra quoter; not quotable at size |
| uniswap_v4 | - | NOT TESTED | quote-only pools in venues.json (non-executable, local slot0+liquidity math with margin); no exact-size quoter used |
| balancer_v2 | - | NOT TESTED | Balancer V2 is read by the repo as a flash lender, not as a quoted venue; no pool list in repo |

**ethereum**

| Venue / pool | Kind | Result | Checks and reason |
| --- | --- | --- | --- |
| uniswap_v3 | v3 | OK | factory code bytes 24535; feeAmountTickSpacing(500)=10; quoter code bytes 8273; quoter.factory()=0x1f98431c; getPool(WETH,USDC,500)=0x88e6A0c2; quote 10 USDC -> WETH 6427192410639282 |
| pancake_v3 | v3 | OK | factory code bytes 5151; feeAmountTickSpacing(500)=10; quoter code bytes 8331; quoter.factory()=0x0bfbcf9f; getPool(WETH,USDC,500)=0x1ac1A8FE; quote 10 USDC -> WETH 6429306692225907 |
| uniswap_v2 | v2 | OK | factory code bytes 13859; router code bytes 21943; router.factory()=0x5c69bee7; getPair(WETH,USDC)=0xB4e16d01; getAmountsOut(10 USDC) last=6420817271892121 |
| curve_3pool | curve | OK | pool code bytes 21199; coins=0x6b1754,0xa0b869,0xdac17f; get_dy(0,1,1e6)=0 |
| sushi_v3 | - | NOT TESTED | candidate factory/quoter pair did not answer feeAmountTickSpacing on Ethereum |
| uniswap_v4 | - | NOT TESTED | no Uniswap V4 PoolManager address for Ethereum in the repo |
| balancer_v2 | - | NOT TESTED | Balancer V2 is read by the repo as a flash lender, not as a quoted venue; no pool list in repo |
| camelot_v2 | - | NOT TESTED | Arbitrum venue only in venues.json |

### Markets quoted (non-zero reserves/liquidity)

**base** - 108 markets across 12 pairs. By venue family: uniswap_v3 43, pancake_v3 31, uniswap_v2 12, aerodrome 22.

Pairs with at least one quoted market: AERO/USDC, EURC/USDC, USDC/DAI, USDC/USDT, WETH/AERO, WETH/DAI, WETH/DEGEN, WETH/USDC, WETH/USDT, WETH/cbBTC, WETH/wstETH, cbBTC/USDC.

| Pair | Markets (venue ids) |
| --- | --- |
| AERO/USDC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| EURC/USDC | uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| USDC/DAI | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, pancake_v3:100, pancake_v3:500, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| USDC/USDT | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:10000, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| WETH/AERO | uniswap_v3:100, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| WETH/DAI | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| WETH/DEGEN | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, pancake_v3:10000, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| WETH/USDC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, pancake_v3:10000, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| WETH/USDT | uniswap_v3:500, uniswap_v3:3000, pancake_v3:100, pancake_v3:500, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| WETH/cbBTC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, uniswap_v2, aerodrome:volatile |
| WETH/wstETH | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, uniswap_v2, aerodrome:volatile, aerodrome:stable |
| cbBTC/USDC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, uniswap_v2, aerodrome:volatile |

**arbitrum** - 190 markets across 19 pairs. By venue family: uniswap_v3 60, pancake_v3 32, sushi_v3 30, uniswap_v2 17, sushi_v2 15, pancake_v2 14, camelot_v2 13, curve_stable 4, dromos_v3 4, ramses_v3 1.

Pairs with at least one quoted market: USDC.e/USDT, USDC/DAI, USDC/USDT, WBTC/USDC, WETH/AAVE, WETH/ARB, WETH/DAI, WETH/GMX, WETH/LINK, WETH/PENDLE, WETH/UNI, WETH/USDC, WETH/USDT, WETH/WBTC, WETH/cbBTC, WETH/wstETH, cbBTC/USDC, crvUSD/USDC, crvUSD/USDT.

| Pair | Markets (venue ids) |
| --- | --- |
| USDC.e/USDT | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, sushi_v3:100, sushi_v3:500, uniswap_v2, sushi_v2, pancake_v2, camelot_v2, curve_stable:2pool USDC.e/USDT0 |
| USDC/DAI | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, sushi_v3:100, uniswap_v2, sushi_v2, pancake_v2, camelot_v2 |
| USDC/USDT | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, sushi_v3:100, sushi_v3:500, uniswap_v2, sushi_v2, pancake_v2, camelot_v2, curve_stable:USDC/USDT0 (StableSwap-NG) |
| WBTC/USDC | uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, sushi_v3:100, sushi_v3:500, sushi_v3:3000, uniswap_v2, sushi_v2, pancake_v2, camelot_v2 |
| WETH/AAVE | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:500, sushi_v3:10000, uniswap_v2, sushi_v2, pancake_v2 |
| WETH/ARB | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, sushi_v3:100, sushi_v3:500, sushi_v3:3000, sushi_v3:10000, uniswap_v2, sushi_v2, pancake_v2, camelot_v2, dromos_v3:WETH/ARB (Dromos CL) |
| WETH/DAI | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:500, sushi_v3:100, sushi_v3:3000, uniswap_v2, sushi_v2, pancake_v2, camelot_v2 |
| WETH/GMX | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:500, pancake_v3:2500, sushi_v3:100, uniswap_v2, sushi_v2, pancake_v2, camelot_v2 |
| WETH/LINK | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:500, pancake_v3:2500, sushi_v3:500, sushi_v3:3000, uniswap_v2, sushi_v2, camelot_v2, dromos_v3:LINK/WETH (Dromos CL) |
| WETH/PENDLE | uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, sushi_v3:3000, uniswap_v2, sushi_v2, pancake_v2, camelot_v2, dromos_v3:PENDLE/WETH (Dromos CL) |
| WETH/UNI | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:500, sushi_v3:3000, uniswap_v2, sushi_v2 |
| WETH/USDC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, pancake_v3:10000, sushi_v3:100, sushi_v3:500, sushi_v3:3000, sushi_v3:10000, uniswap_v2, sushi_v2, pancake_v2, camelot_v2, dromos_v3:WETH/USDC (Dromos CL), ramses_v3:ts100 |
| WETH/USDT | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, sushi_v3:100, sushi_v3:500, sushi_v3:3000, sushi_v3:10000, uniswap_v2, sushi_v2, pancake_v2, camelot_v2 |
| WETH/WBTC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, pancake_v3:10000, sushi_v3:3000, uniswap_v2, sushi_v2, pancake_v2, camelot_v2 |
| WETH/cbBTC | uniswap_v3:3000, pancake_v3:100, uniswap_v2 |
| WETH/wstETH | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, sushi_v3:100, uniswap_v2, sushi_v2, pancake_v2, camelot_v2 |
| cbBTC/USDC | uniswap_v3:500, pancake_v3:100, uniswap_v2 |
| crvUSD/USDC | pancake_v2, curve_stable:crvUSD/USDC (StableSwap-NG) |
| crvUSD/USDT | curve_stable:crvUSD/USDT0 (StableSwap-NG) |

**ethereum** - 83 markets across 15 pairs. By venue family: uniswap_v3 49, pancake_v3 16, uniswap_v2 15, curve_3pool 3.

Pairs with at least one quoted market: DAI/USDT, USDC/DAI, USDC/USDT, WBTC/USDC, WETH/AAVE, WETH/DAI, WETH/LINK, WETH/PEPE, WETH/SHIB, WETH/UNI, WETH/USDC, WETH/USDT, WETH/WBTC, WETH/cbBTC, cbBTC/USDC.

| Pair | Markets (venue ids) |
| --- | --- |
| DAI/USDT | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v2, curve_3pool |
| USDC/DAI | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, uniswap_v2, curve_3pool |
| USDC/USDT | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, uniswap_v2, curve_3pool |
| WBTC/USDC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:500, pancake_v3:2500, uniswap_v2 |
| WETH/AAVE | uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, uniswap_v2 |
| WETH/DAI | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, uniswap_v2 |
| WETH/LINK | uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:2500, uniswap_v2 |
| WETH/PEPE | uniswap_v3:3000, uniswap_v3:10000, pancake_v3:10000, uniswap_v2 |
| WETH/SHIB | uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, uniswap_v2 |
| WETH/UNI | uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, uniswap_v2 |
| WETH/USDC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, pancake_v3:2500, pancake_v3:10000, uniswap_v2 |
| WETH/USDT | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:100, pancake_v3:500, uniswap_v2 |
| WETH/WBTC | uniswap_v3:100, uniswap_v3:500, uniswap_v3:3000, uniswap_v3:10000, pancake_v3:500, pancake_v3:2500, uniswap_v2 |
| WETH/cbBTC | uniswap_v3:500, uniswap_v3:3000, pancake_v3:500, uniswap_v2 |
| cbBTC/USDC | uniswap_v3:500, uniswap_v3:3000, pancake_v3:500, uniswap_v2 |

## Flash lenders, real fees and balances

### base

Setup reads: Aave premium 5 bps; Balancer collector fee 0 bps; Aave oracle 0x2cc0fc26ed4563a5ce5e8bdcfe1a2878676ae156; setup errors: none. Source: chain reads at the first block, `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`.

| Lender | Real fee (bps) | Fee source | On Arbitrum deployed contract | Tokens with balance at all blocks | Tokens with balance at some block | Tokens with FAILED balance read |
| --- | ---: | --- | --- | --- | --- | --- |
| aave_v3 | 5 | AavePool.FLASHLOAN_PREMIUM_TOTAL() on chain | no Chronos contract on this chain (quote-level only) | WETH, USDC, cbBTC, wstETH, EURC | none | USDT, DAI, AERO, DEGEN |
| balancer_v2 | 0 | Balancer V2 ProtocolFeesCollector.getFlashLoanFeePercentage() on chain | no Chronos contract on this chain (quote-level only) | WETH, USDC, cbBTC, wstETH, EURC, USDT, DAI, AERO, DEGEN | none | none |
| morpho_blue | 0 | Morpho Blue flashFee = 0 (repo reference) | no Chronos contract on this chain (quote-level only) | WETH, USDC, cbBTC, wstETH, EURC, DAI, AERO, DEGEN | none | none |

Raw balance reads at block 76499747 (12/28/2026, 12:38:45 PT, smallest 4 tokens; full data in the JSON): WETH: aave_v3 21263689572206346817509, balancer_v2 20858844380856858522, morpho_blue 93726513566896887173832; USDC: aave_v3 22191716079207, balancer_v2 52564015421, morpho_blue 173474822108659; USDT: balancer_v2 4423869, morpho_blue 0, aave_v3 FAILED; cbBTC: aave_v3 336494887927, balancer_v2 1560718, morpho_blue 3952135337987.
No Chronos contract read on base: no deployed Chronos contract is recorded there, so results are quote-level simulation only.

### arbitrum

Setup reads: Aave premium 5 bps; Balancer collector fee 0 bps; Aave oracle 0xb56c2f0b653b2e0b10c9b928c8580ac5df02c7c7; setup errors: none. Source: chain reads at the first block, `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`.

| Lender | Real fee (bps) | Fee source | On Arbitrum deployed contract | Tokens with balance at all blocks | Tokens with balance at some block | Tokens with FAILED balance read |
| --- | ---: | --- | --- | --- | --- | --- |
| aave_v3 | 5 | AavePool.FLASHLOAN_PREMIUM_TOTAL() on chain | yes (Aave pool wired into contract) | WETH, USDC, USDC.e, USDT, WBTC, DAI, LINK, AAVE, ARB, wstETH | none | cbBTC, UNI, GMX, PENDLE |
| balancer_v2 | 0 | Balancer V2 ProtocolFeesCollector.getFlashLoanFeePercentage() on chain | yes (VAULT matches) | WETH, USDC, USDC.e, USDT, WBTC, DAI, LINK, AAVE, ARB, wstETH, UNI, GMX, PENDLE | none | none |
| morpho_blue | 0 | Morpho Blue flashFee = 0 (repo reference) | yes (MORPHO matches) | WETH, USDC, USDT, WBTC, wstETH | none | none |
| uniswap_v4 | 0 | Uniswap V4 flash accounting fee = 0 where PoolManager exists (repo reference) | no (V4 mismatch) | WETH, USDC, USDC.e, USDT, WBTC, DAI, LINK, AAVE, ARB, wstETH, cbBTC, UNI, GMX, PENDLE | none | none |

Raw balance reads at block 537545478 (12/28/2026, 12:41:46 PT, smallest 4 tokens; full data in the JSON): WETH: aave_v3 14748625126891599957546, balancer_v2 106325634316764102846, morpho_blue 212623546404754492338, uniswap_v4 32220381742057193244; USDC: aave_v3 22324482562226, balancer_v2 7449912972, morpho_blue 303613304542, uniswap_v4 6188867982928; USDC.e: aave_v3 429542160104, balancer_v2 125777432395, morpho_blue 0, uniswap_v4 30117660570; USDT: aave_v3 8569661101670, balancer_v2 66115796779, morpho_blue 98009646166, uniswap_v4 1280324060622.
Arbitrum deployed contract `0x31837899Aa8e17a5EF802A17e86149216545D076` read at block 537545087: version FAILED; VAULT 0xba12222222228d8ba445958a75a0704d566bf2c8; MORPHO 0x6c247b1f6182318877311737bac0844baa518f5e; V4 0x360e68faccca8ca495c1b759fd9eee466db9fb32; paused false; maxLoan(USDC) 30003.60 USDC.

### ethereum

Setup reads: Aave premium 5 bps; Balancer collector fee 0 bps; Aave oracle 0x54586be62e3c3580375ae3723c145253060ca0c2; setup errors: none. Source: chain reads at the first block, `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`.

| Lender | Real fee (bps) | Fee source | On Arbitrum deployed contract | Tokens with balance at all blocks | Tokens with balance at some block | Tokens with FAILED balance read |
| --- | ---: | --- | --- | --- | --- | --- |
| aave_v3 | 5 | AavePool.FLASHLOAN_PREMIUM_TOTAL() on chain | no Chronos contract on this chain (quote-level only) | WETH, USDC, USDT, WBTC, cbBTC, DAI, LINK, UNI, AAVE | none | PEPE, SHIB |
| balancer_v2 | 0 | Balancer V2 ProtocolFeesCollector.getFlashLoanFeePercentage() on chain | no Chronos contract on this chain (quote-level only) | WETH, USDC, USDT, WBTC, cbBTC, DAI, LINK, UNI, AAVE, PEPE, SHIB | none | none |
| morpho_blue | 0 | Morpho Blue flashFee = 0 (repo reference) | no Chronos contract on this chain (quote-level only) | WETH, USDC, USDT, WBTC, cbBTC, DAI, LINK, UNI, PEPE, SHIB | none | none |

Raw balance reads at block 26731374 (12/28/2026, 13:02:11 PT, smallest 4 tokens; full data in the JSON): WETH: aave_v3 376697672045631703095816, balancer_v2 1221327126506250867919, morpho_blue 23013831189216993048624; USDC: aave_v3 380380263808163, balancer_v2 244344783191, morpho_blue 102401063741577; USDT: aave_v3 472955460992953, balancer_v2 74272043738, morpho_blue 44180760017715; WBTC: aave_v3 3665658661692, balancer_v2 1049326892, morpho_blue 647318104997.
No Chronos contract read on ethereum: no deployed Chronos contract is recorded there, so results are quote-level simulation only.

## What was not tested, and what FAILED

FAILED is never a zero. Every cell that could not be completed is listed here by reason.

### base - window blocks 76499747 to 76499995 (12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:34 PT); read time PT 12/28/2026, 12:38:45 PT to 12/28/2026, 12:39:54 PT (`ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`)

- **Cells FAILED - no lender could fund this size (468):** USDT at $25: 396; DAI at $2500: 12; DAI at $5000: 12; DAI at $10000: 12; DAI at $25000: 12; DEGEN at $2500: 6; DEGEN at $5000: 6; DEGEN at $10000: 6; DEGEN at $25000: 6.
  - Example: WETH/USDT USDT->WETH->USDT buy uniswap_v3:500 -> sell uniswap_v3:3000 $25 block 76499747 lender null - gross -$0.0849; no lender held enough USDT.
- **Quote failures (27):**
  - 9 x WETH/USDT \| WETH->USDT->WETH \| stage leg2 \| zero output
  - 6 x WETH/DAI \| DAI->WETH->DAI \| stage leg2 \| call reverted
  - 6 x WETH/DEGEN \| DEGEN->WETH->DEGEN \| stage leg2 \| call reverted
  - 3 x WETH/wstETH \| WETH->wstETH->WETH \| stage leg2 \| call reverted
  - 2 x WETH/AERO \| AERO->WETH->AERO \| stage leg2 \| call reverted
  - 1 x WETH/USDC \| USDC->WETH->USDC \| stage leg2 \| call reverted
  - First 10: WETH/USDT WETH->USDT->WETH buy pancake_v3:500 sell uniswap_v3:500 $25 block 76499747: zero output \| WETH/USDT WETH->USDT->WETH buy pancake_v3:500 sell uniswap_v3:3000 $25 block 76499747: zero output \| WETH/USDT WETH->USDT->WETH buy pancake_v3:500 sell pancake_v3:100 $25 block 76499747: zero output \| WETH/DAI DAI->WETH->DAI buy uniswap_v3:100 sell aerodrome:stable $25 block 76499747: call reverted \| WETH/DAI DAI->WETH->DAI buy uniswap_v3:500 sell aerodrome:stable $25 block 76499747: call reverted \| WETH/wstETH WETH->wstETH->WETH buy uniswap_v3:3000 sell aerodrome:stable $25 block 76499747: call reverted \| WETH/DEGEN DEGEN->WETH->DEGEN buy uniswap_v3:100 sell aerodrome:stable $25 block 76499747: call reverted \| WETH/DEGEN DEGEN->WETH->DEGEN buy pancake_v3:10000 sell aerodrome:stable $25 block 76499747: call reverted \| WETH/USDT WETH->USDT->WETH buy pancake_v3:500 sell uniswap_v3:500 $25 block 76499872: zero output \| WETH/USDT WETH->USDT->WETH buy pancake_v3:500 sell uniswap_v3:3000 $25 block 76499872: zero output
- **Routes not laddered beyond $25:** 1496 of 1628 tested $25 route-directions (screen tested cells at $25: 4881). Bound: pool execution rate is non-increasing with size, so a route with netUsd <= 0 at $25 cannot be positive at a larger size on the same pools. Expanded route count across blocks: 132; full ladder size set: $10, $25, $50, $100, $200, $500, $1000, $2500, $5000, $10000, $25000.

### arbitrum - window blocks 537545478 to 537545478 (12/28/2026, 12:41:46 PT to 12/28/2026, 12:41:46 PT); read time PT 12/28/2026, 12:41:47 PT to 12/28/2026, 12:50:04 PT (`ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`)

- **Cells FAILED - no lender could fund this size (2):** GMX at $25000: 2.
  - Example: WETH/GMX GMX->WETH->GMX buy uniswap_v3:10000 -> sell uniswap_v3:3000 $25000 block 537545478 lender null - gross -$18527.3398; no lender held enough GMX.
- **Quote failures (39):**
  - 11 x WBTC/USDC \| WBTC->USDC->WBTC \| stage leg2 \| zero output
  - 9 x WETH/GMX \| WETH->GMX->WETH \| stage leg2 \| zero output
  - 4 x WETH/USDC \| USDC->WETH->USDC \| stage leg1 \| call reverted
  - 3 x USDC/DAI \| DAI->USDC->DAI \| stage leg2 \| call reverted
  - 2 x WETH/wstETH \| wstETH->WETH->wstETH \| stage leg2 \| call reverted
  - 2 x WETH/USDC \| WETH->USDC->WETH \| stage leg2 \| call reverted
  - 1 x crvUSD/USDC \| crvUSD->USDC->crvUSD \| stage price \| no USD price for crvUSD: cannot size the loan
  - 1 x crvUSD/USDT \| crvUSD->USDT->crvUSD \| stage price \| no USD price for crvUSD: cannot size the loan
  - 1 x WETH/GMX \| GMX->WETH->GMX \| stage leg1 \| zero output
  - 1 x WBTC/USDC \| WBTC->USDC->WBTC \| stage leg1 \| call reverted
  - 1 x WBTC/USDC \| USDC->WBTC->USDC \| stage leg1 \| zero output
  - 1 x USDC/DAI \| USDC->DAI->USDC \| stage leg1 \| call reverted
  - 1 x WETH/GMX \| WETH->GMX->WETH \| stage leg2 \| call reverted
  - 1 x USDC/DAI \| USDC->DAI->USDC \| stage leg2 \| call reverted
  - First 10: crvUSD/USDC crvUSD->USDC->crvUSD buy - sell - $- block 537545478: no USD price for crvUSD: cannot size the loan \| crvUSD/USDT crvUSD->USDT->crvUSD buy - sell - $- block 537545478: no USD price for crvUSD: cannot size the loan \| WETH/GMX GMX->WETH->GMX buy sushi_v3:100 sell - $- block 537545478: zero output \| WBTC/USDC WBTC->USDC->WBTC buy sushi_v3:100 sell - $- block 537545478: call reverted \| WBTC/USDC USDC->WBTC->USDC buy sushi_v3:100 sell - $- block 537545478: zero output \| USDC/DAI USDC->DAI->USDC buy sushi_v3:100 sell - $- block 537545478: call reverted \| WETH/wstETH wstETH->WETH->wstETH buy uniswap_v3:500 sell sushi_v3:100 $25 block 537545478: call reverted \| WETH/wstETH wstETH->WETH->wstETH buy uniswap_v3:10000 sell sushi_v3:100 $25 block 537545478: call reverted \| WETH/GMX WETH->GMX->WETH buy uniswap_v3:100 sell sushi_v3:100 $25 block 537545478: zero output \| WETH/GMX WETH->GMX->WETH buy uniswap_v3:500 sell sushi_v3:100 $25 block 537545478: zero output
- **Price failures:** crvUSD: no Aave price and no Uniswap V3 WETH/USDC pool for a price probe
- **Routes not laddered beyond $25:** 4076 of 4146 tested $25 route-directions (screen tested cells at $25: 4146). Bound: pool execution rate is non-increasing with size, so a route with netUsd <= 0 at $25 cannot be positive at a larger size on the same pools. Expanded route count across blocks: 70; full ladder size set: $10, $25, $50, $100, $200, $500, $1000, $2500, $5000, $10000, $25000.

### ethereum - window blocks 26731374 to 26731379 (12/28/2026, 13:02:11 PT to 12/28/2026, 13:03:11 PT); read time PT 12/28/2026, 13:02:15 PT to 12/28/2026, 13:03:26 PT (`ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`)

- **Cells FAILED - no lender could fund this size (30):** SHIB at $1000: 6; SHIB at $2500: 6; SHIB at $5000: 6; SHIB at $10000: 6; SHIB at $25000: 6.
  - Example: WETH/SHIB SHIB->WETH->SHIB buy uniswap_v3:3000 -> sell uniswap_v2 $1000 block 26731374 lender null - gross -$21.7863; no lender held enough SHIB.
- **Quote failures:** 0.
- **Routes not laddered beyond $25:** 648 of 828 tested $25 route-directions (screen tested cells at $25: 2484). Bound: pool execution rate is non-increasing with size, so a route with netUsd <= 0 at $25 cannot be positive at a larger size on the same pools. Expanded route count across blocks: 180; full ladder size set: $10, $25, $50, $100, $200, $500, $1000, $2500, $5000, $10000, $25000.

## Rate budget and hosts

All JSON-RPC calls took a lease from the shared rate budget (`ingest/chronos-console/data/rate-budget-state.json`, table `ingest/chronos-console/config/rate-budget.json`). The tool also spaced its own requests per host at the configured minute rate x the host rate multiplier, with 10% margin. Source: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`.

**Note:** Base+Arbitrum ran in one process. It was stopped after one Arbitrum snapshot because a second Arbitrum snapshot ran past 11 minutes: public Arbitrum nodes prune pinned state, so Arbitrum quotes use latest state at call time, and the Arbitrum node gas cap (out of gas) plus shared-budget pacing made one Arbitrum snapshot take 492 s. The run was stopped before its end-of-run summary, so per-host call counts and multicall batch totals for Base+Arbitrum were not written; its log shows no host errors and 26 multicall splits on Arbitrum (out of gas, handled by halving the batch). Ethereum ran separately with the same tool and has full call counts.

| Host | Calls made (Ethereum run only) |
| --- | ---: |
| tenderly-eth | 160 |
| eth-drpc | 68 |
| blocktailor-eth | 1 |
| **Total (Ethereum run only)** | 229 |

Host errors seen (1); a cooled-down host was skipped for its backoff and never counted as zero:

| Host | Method | Error | Count | First seen UTC | Last seen UTC |
| --- | --- | --- | ---: | --- | --- |
| blocktailor-eth | eth_call | HTTP 503 {"jsonrpc":"2.0","id":1,"error":{"code":-32005,"message":"public endpoint busy,  | 1 | 2026-12-28T21:02:07.847Z | 2026-12-28T21:02:07.847Z |

Multicall batches (Ethereum run only): 189 multicalls carried 7003 sub-calls; 4 splits on node limits; 0 failed items.

Cumulative shared budget state after the Ethereum run (all runs today, not only this sweep):

| Host | State | Planned calls/min | Rate multiplier | Cumulative calls | Limit errors |
| --- | --- | ---: | ---: | ---: | ---: |
| base-drpc | OK | 92 | 1 | 380 | 0 |
| eth-drpc | OK | 92 | 1 | 139 | 0 |
| arbitrum-drpc | OK | 46 | 0.5 | 2927 | 1 |
| tenderly-eth | OK | 240 | 1 | 261 | 0 |
| tenderly-base | OK | 240 | 1 | 656 | 0 |
| flashbots-eth | OK | 16 | 0.5 | 3 | 1 |
| blocktailor-eth | DOWN | 48 | 1 | 3 | 0 |
| blockmachine-base | OK | 48 | 1 | 174 | 0 |
| blockreq-base | OK | 480 | 1 | 117 | 0 |
| publicnode-eth | OK | 9 | 1 | 9 | 0 |
| publicnode-base | OK | 9 | 1 | 3 | 0 |
| publicnode-arbitrum-one | OK | 2.25 | 0.25 | 69 | 2 |
| publicnode-arbitrum | OK | 2.25 | 0.25 | 68 | 2 |
| official-arbitrum | OK | 9 | 1 | 243 | 0 |
| official-base | OK | 9 | 1 | 3 | 0 |

## Live-send plan status

No positive net cell was found, so no live-send step is triggered. No send was made, no key was read and no contract call was changed.

- Base: no deployed Chronos contract recorded; results are quote-level simulation only.
- Ethereum: no deployed Chronos contract recorded; results are quote-level simulation only.
- Arbitrum: ChronosFlashArbV2 `0x31837899Aa8e17a5EF802A17e86149216545D076` exists; paused=false; maxLoan(USDC) at block 537545087 = 30003.60 USDC. This sweep did not call execute() and did not sign anything.

## Remaining items (each needs only Chenzo's key, money, signature, decision or a live fact)

- Execution on Base or Ethereum: those chains have no deployed Chronos contract. Deploying one needs Chenzo's deploy key, gas money, owner signature and a decision to deploy.
- Contract-level `execute()` proof on Arbitrum for any near miss: needs Chenzo's signature (owner/operator key) and money for gas; none was run here because the sweep is read-only.
- Real `executions.jsonl` ledger import: only on Chenzo's device (live local file outside this VM).
- Venues not quoted because no verified address exists in the repo (Uniswap V4 on Base and Ethereum, Sushi V3 on Base and Ethereum, Algebra V1 on Arbitrum, Balancer V2 as a quoted venue): needs Chenzo's decision to add/verify those venues and a live address check.
- L2 L1 data fee for Base and Arbitrum gas: not included in gasUsd. A live estimate of the calldata data fee needs a live fact (current L1 gas price and tx size); until then the Base/Arbitrum net shown is a small upper bound (true net is slightly lower).
- A second Arbitrum snapshot (and more blocks in general): public Arbitrum nodes prune pinned state and the shared public budget allowed one full Arbitrum snapshot (492 s); a full second snapshot or pinned-state Arbitrum quoting needs a paid or archive Arbitrum RPC key (Chenzo's key or money).
- Paid or extra RPC capacity (some public hosts returned 429/408/503 during the day): faster/larger sweeps need Chenzo's key or money for a paid RPC endpoint.

End of report. Source JSON: `ingest/chronos-console/data/multichain-sweep-2026-12-28-final.json`. Tool: `tooling/chain-history/edge-evidence/multichain-sweep.cjs`. Report builder: `tooling/chain-history/edge-evidence/multichain-report.cjs`.
