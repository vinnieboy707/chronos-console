# Venue wiring checklist — Dromos CL + Ramses V3 (Arbitrum One)

Keyless evidence throughout (public RPC + official docs/repos). No secrets, no sends.

## Dromos CL — status: QUOTE-ONLY WIRED (this change)

| # | Step | Evidence / address | Status | Owner |
|---|---|---|---|---|
| 1 | Identify factory from trustworthy source | Arbiscan label "Dromos: CL Factory", verified source, `CLFactory`; Dromos Labs `metadex-slipstream-public/deployment-addresses/cl-arbitrum.json` → `clFactory 0x88a60e…` | DONE 2026-11-27 | — |
| 2 | Prove pools belong to it | `getPool` round-trip + each pool's `factory()` returns `0x88a6`; `clPoolImplementation 0x1642634C…` matches on-chain EIP-1167 impl | DONE | — |
| 3 | Verify quoter | Official repo `metaquoter 0x1dDfeC50…`, 15,299 bytes on-chain; live quote $10 WETH→$9.9977 USDC + reverse $9.9936 through pool `0x30c83a…` | DONE | — |
| 4 | `venues.json` entry (`dromos_v3`, kind `dromos`, `executable: false`, factory/quoter/router + 3 verified pools with fee tiers) | this commit | DONE | engine |
| 5 | `lib/chain.cjs`: MetaQuoter ABI, `validateVenues` dromos branch (both order directions + pool `factory()` reverse check), `discoverMarkets` listed-pools branch (liquidity-gated), `makeQuoter` dromos branch | this commit | DONE | engine |
| 6 | `lib/live.cjs` states via slot0 word 0 (layout verified: implied WETH/USDT0 price within 2% of Aave) | this commit | DONE | engine |
| 7 | `lib/cycles.cjs`: dromos in rate(), feeAdj→0 (dynamic fees stay an upper bound), V2-depth-floor skip, spreads, pairPrices | this commit | DONE | engine |
| 8 | Mocks (`MockDromosFactory`, `MockDromosPool`, `MockMetaQuoter`) + `test/chain.test.cjs` (validate/discover/quote/e2e quote-only exclusion); full suite green; resealed | this commit | DONE | engine |
| 9 | Contract allowlisting: `setFactory(0x88a6…)` + `setRouter(0x9Ee35Bf1…)` on ChronosFlashArb, then verify | PENDING | **owner YES required** |
| 10 | Flip `executable: true`, rescan, confirm first executable Dromos quote clears decide | PENDING after 9 | engine |
| 11 | Full pool census DONE 2026-11-27: factory `allPoolsLength` = **78 pools** (`tooling/chain-history/dromos-census.json` + `dromos-census.cjs`, 0 read errors, all 78 `factory()`` = 0x88a6). 47 hold liquidity across 46 pairs (35 involve WETH/USDC/USDT0/LINK). Verified fee map: ts 1/10/50/100/150/200/250 -> 1/5/30/100/150/200/250 bps. Top adds queued for post-flip wiring: USDC/USDT0 0x412c (ts10), WBTC/WETH 0x6938 (ts10), ARB/USDC 0xb66B (ts100), WBTC/USDC 0x8e7D (ts50), GHO/USDC 0xAD33 (ts1), USDG/USDC 0x0932 (ts1), WETH/UNI 0xCc36 (ts50) | DONE | engine |

Live pool inventory (verified `factory()` + liquidity + `getPool` both-orders map, 2026-11-27):
- `0x30c83a…` WETH/USDC fee 100 (engine quote: 10 WETH → 16,071 USDC)
- `0x7Ce41882…` LINK/WETH fee 100 (engine quote: 10 LINK → 0.0083 WETH ≈ oracle-consistent)
- `0x951a73d7…` WETH/USDT0 fee 100 (thin pool: engine quote for 10 WETH returns dust — the quoter telling the truth about impact; the scanner's economics ignore it)

Engine-path proof (public RPC, keyless, this change): `validateVenues` → dromos_v3 ok **3 of 3**;
`discoverMarkets` → 3 markets fee=0 exec=false; `makeQuoter` → 3 calls, 0 failures (numbers above).

Checksum incident (same day): the entry first validated **1 of 3** — two pool/coin strings had wrong-case
hex (bad EIP-55 checksums). ethers v6 throws on bad-checksum encoding, and the engine fail-closes (drops the
pool) rather than guessing. Fix: all Dromos addresses canonicalized via `getAddress()`; audit showed every
other venue was already canonical. Lesson: checksum-case is consensus-critical data, not formatting.

## Ramses V3 — status: QUOTE-ONLY WIRED (this change)

| # | Step | Evidence / address | Status | Owner |
|---|---|---|---|---|
| 1 | Identify factory | Official Ramses docs (ramses.xyz Contract Addresses, Arbitrum V3 AMM): `RamsesV3Factory 0xd0019e86…` | DONE | — |
| 2 | On-chain proof | Code present (3,423 bytes, non-proxy); `getPool(address,address,int24)` — the key is a TICK SPACING, not a fee (uint24 ABI reverts); maps both token orders; 3 live WETH/USDC pools: ts 10 → `0xaF4CD1…`, 50 → `0x3111cb…`, 100 → `0xA9e604…`; each pool's `factory()` returns the factory | DONE | — |
| 3 | Verify quoter | DONE: `0x00d4FeA3…` — official docs listing + Blockscout identifies `QuoterV2.sol` (PARTIAL source match, disclosed); code 5,823 bytes; live quote test via staticCall returns values (ts100: 10 WETH → $8.99 — the pool is drained, the quoter is honest) | DONE | — |
| 4 | `venues.json` entry (`ramses_v3`, kind `ramses`, `executable: false`, factory+quoter, router null — no verified SwapRouter found; 3 pools with tickSpacing in `fee`) | DONE | engine |
| 5 | `lib/chain.cjs`: ramses ABI (int24 factory, tuple quoter), `validateVenues` ramses branch (both orders + `factory()` reverse check), `discoverMarkets` listed-pools branch (liquidity-gated, carries `tickSpacing`, fee 0), `makeQuoter` ramses branch (tuple encode, first return) | DONE | engine |
| 6 | `lib/live.cjs` states via slot0 word 0 (layout verified: ts100 implied $1646.23 vs ~$1667 oracle) | DONE | engine |
| 7 | `lib/cycles.cjs`: ramses in rate(), feeAdj→0, V2-depth-floor skip, spreads, pairPrices | DONE | engine |
| 8 | Mocks (`MockRamsesFactory` exact-order + `MockRamsesQuoter` NON-view tuple, stricter than real) + `test/chain.test.cjs` (validate/discover/quote/e2e exclusion); full suite green; resealed | DONE | engine |
| 9 | Contract allowlisting: `setFactory(0xd0019e…)` + SwapRouter (unverified — must be found first) on ChronosFlashArb, then verify | PENDING | **owner YES required** |
| 10 | Flip `executable: true`, rescan, confirm first executable Ramses quote clears decide | PENDING after 9 | engine |
| 11 | Pool census: today's 3 major pools are DEAD (ts10/ts50 zero liquidity → discovery drops them; ts100 dust → quotes dust, never clears economics). Re-census before the executable flip — if liquidity returns elsewhere (long-tail pairs), add those pools first | PENDING | engine |

Engine-path proof (public RPC, keyless, this change): `validateVenues` → ramses_v3 ok **3 of 3**;
`discoverMarkets` → 1 market (ts100; the two zero-liquidity pools correctly dropped); `makeQuoter` →
1 call, 0 failures, 8,993,653 (= $8.99 — bit-identical to the direct staticCall probe, so the tuple
encoding is proven). The QuoterV2 is NON-view (simulates the swap): it works through eth_call/Multicall3
`aggregate3` (regular CALL inside the simulation, `allowFailure` isolates a reverting quote) — the same path
as the already-proven Dromos quoter.

Quoter caveat, on the record: Blockscout marks the quoter source match PARTIAL. The address is corroborated
by the official docs listing + contract identity + live behavior, but it is not an exact bytecode match.
If the executable flip ever behaves unexpectedly, re-verify this address first.

Why Ramses matters: the old-block audit's single biggest median win ($669, 4-leg, 5/7 won) routes
`uniswap_v3 + 0xd0019e…` — proven winner flow on this factory.

## Standing rules for future venues

1. Never reuse another family's quoter ABI for a new kind — a wrong-ABI quoter misquotes silently. New kind, new branch, new test.
2. Validation must prove pool→factory→pool round-trip on-chain, not just code presence.
3. Canonicalize every address via `getAddress()` before it enters config: a wrong-case checksum makes the engine silently drop the pool (fail-closed), which looks exactly like a dead venue.
3. Quote-only first (`executable: false`): rescan, measure the spread it sees, then spend the owner's YES on allowlisting.
4. Discovery pins `fee: 0` for dynamic-fee pools so marginals stay upper bounds (never prune real routes).
