# Dead-pool bench backtest

Read-only audit of the engine's depth bench (`DEPTH_MIN_FILL` / `DEPTH_BENCH_HOURS`, `lib/scan.cjs`).
No code in `ingest/chronos-console` was touched; the seal is unaffected.

## How it runs

`node backtest.cjs` — keyless by construction:

- The only endpoint is the keyless public Arbitrum One RPC (`https://arb1.arbitrum.io/rpc`).
- It refuses to run if any engine key variable is set in the environment.
- It never imports the engine's config/catalog/env modules — only chain math
  (`lib/chain.cjs` `makeQuoter` + `readAave`, `lib/batch.cjs` `Batcher`, `lib/engine.cjs` `usdToAsset`)
  plus ethers for ABI coding. `eth_call` / `eth_chainId` / `eth_blockNumber` only; nothing can sign or send.

## What it checks

For each of the 80 pools in `data/live/deadpools.json` it re-runs the engine's own depth
probe through a block-pinned `Batcher` at four blocks — the bench block (528119392, the scan
that benched them), head−2000, head−200, latest — in both directions, with a $1 dust probe
(marginal rate `er`) and the engine's $10 depth probe: `fill = (probeOut/probeIn)/er`, the exact
formula `lib/scan.cjs` uses to bench. All 80 entries came from the screen stage (`at: 'screen'`).

## Result (2026-11-27, head 528123252) — `report-head-528123252.json`

- **59 TRUE_POSITIVE** — dead at every size, bench block through latest. Fill 3–50% at $10,
  identical across ~3,860 blocks (nothing trades them, so state never changes).
- **21 THIN_AT_SIZE** — first looked like false positives (50–100% fill at the $10 audit probe),
  then re-probed at the engine's real sizes at the bench block: **5–35% at $100, 3–47% at $200**,
  matching the recorded fills almost exactly. Thin concentrated-liquidity ticks, not dead pools —
  but correctly benched at every size the engine can trade (screen $100, ladder from ~$200,
  gas alone is a few dollars per route, so a $10 fill is never actionable).
- **0 recovered, 0 drained-since, 0 no-quote.** No bench entry is stale; nothing tradeable was excluded.

Side validation: the engine's recorded screen fills reproduce to within a few points by an
independent re-quote at the bench block — the quote path measures what it claims to measure.

## Known coarseness (accepted, ~zero cost)

The bench is per-pool, not per-direction: a pool benched for its weak leg (e.g. `0x03a3bE`,
weak side fills 30% at $100) is also skipped in its strong direction (95% at $100, 93% at $200).
At those fills the strong side still needs a ~12% price gap to clear slippage + premium + gas,
which does not occur, so nothing profitable is lost. Per-direction benching would add bookkeeping
for no measurable gain.

Cost of the audit: 300 RPC requests on the public endpoint, paced 6-wide with 300 ms between blocks.
