# Skill: Competitor Hunter

## Job
Find out **why the winners win** and convert that into the smallest change that closes the gap. Mechanics, not mimicry.

## Evidence sources
1. `research.cjs` — flash-loan events, swap legs, venues, gas, kept USD per competitor tx.
2. Etherscan — receipts, source, creation metadata, event logs for a specific winner.
3. `chainsignals.cjs` — venue / venue-pair / lender / legs / contract indicators with verdicts.
4. `verify-real` + venue verify — which of our addresses are actually live.

## What the 2025–2026 Arbitrum data says (baseline)
- Express-lane access was concentrated: three entities won 99.74% of Timeboost auctions; Selini + Wintermute alone 77.41% (arXiv 2509.22143v3).
- Nine of the top ten timeboosted contracts were CEX–DEX bots, not DEX-only loops.
- Flash loans are a **minority** funding route for arbitrage on Arbitrum: Balancer ~6.5%, Aave ~0.21%. Liquidations are where Aave flash loans dominate (~39.8%) (arXiv 2405.00138v2).
- Median DEX–DEX winner ≈ $0.02, mean ≈ $0.78 (arXiv 2509.22143v3). Pros accept hundreds of cheap reverts as price probes.
- Winning venues span Uniswap v2/v3/v4 (hooks, flash accounting), Pancake v2/v3, Sushi, Fluid, Camelot (Algebra dynamic fees), plus long-tail pools.

## Gap taxonomy (report every gap under one of these)
`venue` · `token` · `lender` · `latency` · `cex-gap` · `fee-model` (dynamic/hook fees) · `sizing` · `capital`

## Change request format
```
{ gap, evidence (tx hashes / counts with their source: our research file or the named study), smallest fix, cost (code|contract|ops), risk, basis (measured-local|published-study), needsOwnerApproval }
```
Rank measured-local gaps first (they describe our chain), then by cheapest fix. Anything touching the contract is flagged `contract` and requires owner YES.

## Stealth boundary
Copy *mechanics* — lender choice, leg shape, venue coverage, probing. Never clone a competitor's deployed bytecode or lift a private repo. Publish research, keep live parameters private.
