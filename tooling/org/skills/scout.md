# Skill: Arbitrage Scout

## Job
Each block, answer one question: **is there a cycle whose net USD after gas, pool fees and loan premium clears `MIN_NET_PROFIT_USD`?**

## Inputs
- `venues.json` (uniswap_v3, uniswap_v2, sushi_v3, sushi_v2, pancake_v3/v2, curve_stable) — all addresses verified on-chain 2026-11-27.
- Aave V3 oracle prices (8 decimals) as the only USD source. A token Aave cannot price is excluded, not guessed.
- Gas desk measurements per `lender|legs` route type.
- `chain signals`: which venues/leg pairs recently won for competitors.

## Procedure
1. Build pairs from Aave reserves + `CHRONOS_DISCOVER_TOKENS` nominations (checked on-chain).
2. For each pair, quote every fee tier on every V3 venue and every V2 pair; drop a quote that reverts or is >20% off the oracle (broken pool rule).
3. Enumerate 2–3 leg cycles across venues; do not stop at WETH/USDC.
4. Shadow-test the top N with `eth_call` against the deployed contract at the current block.
5. net = gross − pool fees − loan premium − measured gas (USD) − slippage buffer.
6. Promote only if net ≥ floor and impact ≤ `MAX_SLIPPAGE_BPS`.

## Output
```
{ routeKey, lender, legs:[{venue,kind,pool}], asset, size, grossUsd, gasUsd, premiumUsd, netUsd, block, evidence }
```
Plus a drop histogram: the reason each rejected route failed. That histogram is the improvement backlog.

## Never
- Send a transaction. This role is read-only.
- Reuse a stale quote across blocks.
- Invent a price when a quoter fails. Drop it and say what failed.

## Why we might miss trades (carry into every report)
- Arbitrum's mempool is private: you cannot backrun a pending swap. You react to **materialised** state.
- Since 23 Sep 2026 ordering is a **PGA in 125 ms rounds** with a paid **Fast Feed** (Arbitrum PGA/Fast Feed docs). Latency is a first-class input.
- Most top Arbitrum volume is **CEX–DEX**, invisible to a DEX-only scanner. Report a `cex-gap` gap item instead of pretending it does not exist.
- Median DEX–DEX winner makes ~$0.02; mean ~$0.78 (arXiv 2509.22143v3). Floor discipline beats volume.
