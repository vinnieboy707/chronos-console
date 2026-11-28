# Gap registry — every open item between us and mainnet profit

One line per gap: state, proof command, who unblocks it. Code-side gaps are fixed
in the same change-set that lists them; owner-side gaps name the exact unblock.

## A. Code-side (fixed in change-set `venue hunt + compliance + session`)

- A1 Firecrawl unpaced, unkeyed, uncompliant → fixed: `api.firecrawl.dev` 1000 ms
  in `lib/apipace.cjs` (+ test), `FIRECRAWL_API_KEY` in `lib/catalog.cjs` +
  example (generated), `tooling/lib/firecrawl.mjs` rewritten (robots.txt honored,
  7-day cache, serial 1.1 s pacing, 429/Retry-After, 402 never retries).
- A2 No key auto-injection → fixed: `chronos keys inject` (tui/keys.cjs,
  help line, test). Reads this shell's env (Settings → Secrets), catalog-tests
  each, saves to .env 0600, prints names only.
- A3 No every-session command → fixed: `chronos session [close]` (lib/sessioncmd.cjs,
  help line, test, bin list). Read-only: seal, docs, env names, tree + checklist.
- A4 Unknown-venue research not acted on → fixed by hunt: `tooling/chain-history/venue-hunt.cjs`
  probes all 25 unregistered research-winning factories quoter-first; results in
  `venue-hunt.json`. Registrations below only where the pool round-trip verifies.
- A5 `test/session.test.cjs` wired into `chronos test` list (docs gate enforces it).

## B. Owner-side (only you unblock; exact commands)

- B1 Dromos flip: `setRouter(0x9Ee3…D418,true)` + `setFactory(0x88a6…c03a,true,0)` +
  `setV3Lookup(0x88a6…c03a,1)` on 0x31837899…076. Proof: `chronos watch-allow`
  (exit 0). Sheet: `tooling/org/queue/dromos-live-signing-sheet.md`.
- B2 Executor: phone `chronos executor unlock`, or cloud KMS path (`CHRONOS_EXECUTOR_KMS_KEY`).
- B3 Money addresses: `PAYOUT_WALLET_ADDRESS`, `TAX_RESERVE_VAULT`, `GAS_WALLET_ADDRESS`(if used).
- B4 Tier-3 keys: `ARB_RPC_URL_2`, `ARBITRUM_WSS_URL` (same-block reaction), `OPENROUTER_API_KEY`
  (VP/advisory), `ONEINCH_API_KEY` (routing breadth).
- B5 Base liquidations: paid Etherscan tier or out-of-scope decision.
- B6 Phone: Termux boot/battery, `chronos update` to 2.9.21+ (phone on 2.9.19).
- B7 Portal footer snippet → portal repo; portal project unaudited (not visible to this connection).
- B8 Blockscout 403 witness fallback (open, cosmetic — Blockscout is the second witness only).

## C. Accepted / cosmetic (no action)

- C1 Dead-pool bench THIN_AT_SIZE: thin CL ticks, correctly benched at tradeable sizes.
- C2 Enumerated-vs-quoted counter mismatch: cosmetic, prefilter vs quote counter.
- C3 Ramses ts10/ts50 pools at zero liquidity: evidence-only until liquidity returns.

## D. Forward (profit work after B1–B3)

- D1 Venue hunt COMPLETE (this change-set): 25 unregistered research-winning
  factories probed (`venue-hunt.json`); 19 are UniswapV2-style with live pairs.
  Deep-dive (`venue-deep.json`): Etherscan labels + majors-pair verification
  (getPair round-trip, reserves, factory() back-pointer) — e.g. DeltaSwap 16,
  DXswap 71, SugarSwap 11, OreoSwap 216, UniswapV2-forks 39+12, Elk 15.
  NOT registered yet: engine v2 quotes + startup validation both need the
  ROUTER, which is still unknown for each. Next: router hunt per protocol
  (official docs via Firecrawl — now compliant — then router.factory() check
  on-chain), then register quote-only → executable after allowlist.
- D2 Rescan → shadow wins → live with floor $0.05 ladder from $25 (phone tuning).
- D3 More pools on verified factories (Dromos/Ramses census rounds).
- D4 Unknown-interface factories (0xaa2c 6/7 wins, 0x9c2a 5/7, 0x70fe, 0x582e,
  0xc7a5, 0x824e): identify via Etherscan labels + selector probes, same bar.
