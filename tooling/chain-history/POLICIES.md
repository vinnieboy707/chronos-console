# Old-block audit → scanner policies (2026-11-27)

Keyless throughout: public Arbitrum One RPC only, no keys loaded or read
(`tooling/chain-history/audit.cjs` refuses to run if any engine key variable is set).

## What was scanned

- Windows: blocks 528024580–528064580 (~7–4.2 h ago) and 528064580–528104580 (~4.2–1.4 h ago):
  ~5.6 h of old blocks, 100% swap-log coverage, 440 flash-loan events (352 txs),
  6,344 own-capital candidates → 952 receipts → **582 studied arbitrage trades, 206 won (35.4%)**.
- Method: the engine's own `lib/research.cjs` (`flashEvents`, `swapCycles`, `analyze`) plus
  `lib/chainsignals.cjs` (`compute`/`prior`) — the same functions the test suite covers.
- Reports: `events-A/B.json` (raw), `report-A/B.json` (per-window), `signals-merged.json` (combined).

## Most profitable contracts (merged, by kept USD)

| contract | wins/samples | median kept | note |
|---|---|---|---|
| `0xc36442b4…` | 2/3 | $111.34 | biggest single winner shape: 4 legs, uniswap_v3 + `0xd0019e…` |
| `0x32a4e638…` | 33/38 | $0.03–0.04 | most consistent winner across both windows — the one to mimic |
| `0x09f94b5f…` | 2/3 | $6.68 | |
| `0x4a55e339…` | 3/3 | $0.09 | perfect small sample (window A) |
| `0xe200007f…` | 32/68 | $0.01 | high-frequency dust winner |

Median winner keeps $0.03 after gas (gas ~536k units @ ~0.022 gwei). Nobody is getting rich per
trade — the money is in shape, not size: 2-leg uniswap_v3↔pancake_v3 routes win 134/245 (55%).

## Quote-only gap (quantified)

- **135 of 417 markets (32%) cannot execute** — `executable: false`, no contract path:
  sushi_v2 45, uniswap_v2 37, camelot_v2 28, pancake_v2 22, curve_stable 2, algebra_v1 1.
  They are enumerated (460 routes) and V2-family ones consume real quotes, then die at the
  `venue not executable` guardrail. Nothing approved can come from them.
- **2 of the 10 top spreads are paper-only**: USD₮0/USDC 1663 bps and USDC/USDC 572 bps both
  need a camelot_v2 leg that cannot execute. The biggest number on the board is uncatchable.
- **Execution blind spot with teeth**: winners routed 165 swaps through `algebra_v1` and
  155 through factory `0x88a60e…` (the unverified Algebra CL factory — 29 wins). Both are
  quote-only or absent for us. That is the gap that matters: proven winner flow we can see
  but cannot touch until the venue is verified + wired.

## Policies implicated (wired, not just proposed)

`ingest/chronos-console/data/research.json` is seeded (mode 600, engine's own shape, 582 rows).
On next daemon start `refreshSignals` loads it → `routePrior` scores every route by it.
Verified live: winner shape (2 legs, uni+pancake) scores **+7.43** (quoted first),
avoid shape (6 legs, sushi+uni) scores **−0.23** (quoted last). No sealed code touched;
the engine's 60-minute research cycle overwrites the seed with fresh data on its own.

Determined deltas now steering quote order:

1. **Legs**: 2-leg (134/245 won) and 3-leg (29/70) routes first; 4-leg kept (`SCAN_MAX_LEGS=4`)
   because the single biggest median win ($111–$669) is a 4-leg shape; 6-leg deprioritised (avoid).
2. **Lenders**: own-capital (158/230) and balancer_v2 (11/23, plus 13/31 combo) shapes first;
   aave_v3-lender shapes last (0 wins both windows) — this ranks competitors' shapes, it does
   not change our lender choice (zero-fee Balancer/Morpho/v4 first, Aave 5 bps fallback stands).
3. **Venues**: uniswap_v3 (130/339) and pancake_v3 (42/105, consistent both windows) first;
   sushi_v3+uniswap_v3 pair last.
4. **Tokens**: wstETH and USD₮0 winner shapes to the front (both already in the universe —
   no `SCAN_EXTRA_TOKENS` change needed).
5. **Venue to add**: `0x88a60e…` — VERIFIED 2026-11-27 as the **Dromos CL Factory**
   (Arbiscan label + verified source; Dromos Labs official repo
   `metadex-slipstream-public/deployment-addresses/cl-arbitrum.json` lists it as
   `clFactory`, and its `clPoolImplementation 0x1642634C…` matches the EIP-1167
   implementation extracted on-chain from live pool `0x30c83a…`). Quoter:
   `metaquoter 0x1dDfeC50…` (repo deployment file, 15,299 bytes on-chain) — live
   quote test passed: $10 WETH → $9.9977 USDC and $10 USDC → $9.9936 WETH through
   pool `0x30c83a…` (fee 355, tickSpacing 100) at latest block. Router:
   `swapRouter 0x9Ee35Bf1…`. Until wired it stays quote-only but feeds discovery.
   Same pattern second: `0xd0019e…` is the **Ramses V3 Factory** (official Ramses
   docs; QuoterV2 `0x00d4FeA3…`, UniversalRouter `0x23B6EC50…`) — 12 swaps,
   $669-median shape.

Deliberately NOT changed: `DEPTH_MIN_FILL`, `DEAD_LOSS_PCT`, bench hours (yesterday's backtest:
80/80 benches correct), `SCAN_MAX_LEGS`, lender order, floor/gas gates. Nothing in the old
blocks contradicts them.

## Measurement gate (run 2026-11-27, documented defaults + public RPC)

2 scans, 0 errors, 0 episodes → verdict **MEASURING** (needs 5 episodes / 5 blocks / $5/day
for GO). Consistent with the last production scan (0 approved): no actionable gap right now,
gate stays open, no shadow test warranted yet. Re-run after the 0x88a6 venue is wired.
