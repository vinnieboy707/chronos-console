# Local pool math (accepted 2026-11-28, in dev for 2.9.24; not yet wired into the scan)
- lib/poolmath.cjs: exact BigInt ports of Uniswap V3 TickMath, SqrtPriceMath, SwapMath and the swap loop; V2/Pancake/Camelot V2 fees; Pancake V3 layout. Algebra returns null.
- 125 Uniswap published vectors match; 61 quotes equal the real QuoterV2 (real Uniswap bytecode on the test chain), 16 of them crossing ticks.
- Every unsure case returns null and falls back to eth_call. The final pre-send simulation is always a real eth_call.
- RPC: about 47 calls to load 416 pools once; then 0-2 calls per block with logs. 17 planted bugs, all caught.
- To do: poolmath-real verify-real check (wip file), then wiring per the plan in the cell report.
