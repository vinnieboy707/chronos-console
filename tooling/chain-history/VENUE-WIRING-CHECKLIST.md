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
| 11 | Full pool census via `PoolCreated` events (only 3/66 major pairs found so far — the venue is young; events give the complete list incl. long-tail pairs winners use) | PENDING | engine |

Live pool inventory (verified `factory()` + liquidity, 2026-11-27):
- `0x30c83aaE…` WETH/USDC feeTier 100 (liq 2.5e17, CHANGED between reads — live)
- `0x7Ce41882Fa…` LINK/WETH feeTier 100 (liq 8.9e17)
- `0x951a73d70A…` WETH/USDT0 feeTier 100 (liq 5.9e11)

## Ramses V3 — status: FACTORY VERIFIED, QUOTER BLOCKED

| # | Step | Evidence / address | Status | Owner |
|---|---|---|---|---|
| 1 | Identify factory | Official Ramses docs (ramses.xyz Contract Addresses, Arbitrum V3 AMM): `RamsesV3Factory 0xd0019e86…` | DONE | — |
| 2 | On-chain proof | Code present (3,423 bytes, non-proxy); `getPool` works both token orders; 3 live WETH/USDC pools: tickSpacing 10 → `0xaF4C…`, 50 → `0x3111…`, 100 → `0xA9e6…`; no `owner()` (AccessHub governance — matches Ramses docs) | DONE | — |
| 3 | Verify quoter | BLOCKED: both doc pages list malformed (odd-length) QuoterV2 addresses; cannot verify, no live quote test possible | BLOCKED | docs fix or repo lookup |
| 4 | Wire (same 11-step pattern as Dromos once quoter is verified) | PENDING after 3 | engine |

Why Ramses matters: the old-block audit's single biggest median win ($669, 4-leg, 5/7 won) routes
`uniswap_v3 + 0xd0019e…` — proven winner flow on this factory.

## Standing rules for future venues

1. Never reuse another family's quoter ABI for a new kind — a wrong-ABI quoter misquotes silently. New kind, new branch, new test.
2. Validation must prove pool→factory→pool round-trip on-chain, not just code presence.
3. Quote-only first (`executable: false`): rescan, measure the spread it sees, then spend the owner's YES on allowlisting.
4. Discovery pins `fee: 0` for dynamic-fee pools so marginals stay upper bounds (never prune real routes).
