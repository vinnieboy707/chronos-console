# Open items (kept current by Claude; nothing is dropped)
Updated 2026-12-05 22:45 PT. Devices run 2.9.23 (published 11-30, auto-installed by both phones). Next: 2.10.0 (branch claude/2.10.0).

## Live state (Supabase qpjbikkfkpzywyzanrgv, read 12-06 ~06:00 UTC)
- No engine has sent a heartbeat since 12-01 16:07 UTC. The watchdog marks EJCZ and H8S8 as down since 12-01.
- Device f788… has sent "Chronos engine cannot start: timeout" 72 times (11-30 → 12-06 03:59 UTC). The process is alive, but start-up never completes.
  - Cause: ethers waits 5 minutes for each RPC request. On a phone whose network drops (Doze, flaky Wi-Fi), start-up times out forever.
  - Fixed in 2.10.0: a 45 s request timeout, batch split and retry, rotation to the next node, and an alert that names the step and the node.
- The other phone (6b41…) went silent on 12-01 16:07, after node timeouts and 25–70% quote failures. Most likely Android killed Termux, which the owner fixes on the phone.
- chain_trades holds 1111 rows, the last on 12-01.

## Main branch (Codebuff/Freebuff)
- origin/main is now at 2.9.80, 367 commits. Its 2.9.22–2.9.24 numbers collide with ours but have different contents. None of it is published to our releases table.
- main's sync points at Supabase project **cgahfflzotplqsanetbb**, not ours. Shipping main to the devices would move them to a portal we cannot see.
- So main is NOT merged into the device line. Our line jumps to 2.10.0 to avoid the number clash.
- Port selected main features (1inch slow loop, strict audit, vocabulary/ship-ready, V3 contract prep) once the owner answers which project is canonical.

| # | Item | Status |
|---|---|---|
| 1 | chronos study, UNISWAP_API_KEY, MetaMask, Base liquidations, price policy, poolmath (+ poolmath-real check), env backup | merged into 2.10.0 |
| 2 | 2.9.23 bundle-seal hotfix carried forward (gate now 11 steps: prices + bundle) | merged into 2.10.0 |
| 3 | 89 pending planted bugs merged, plus 2 for the start-up timeout; runner now refuses hollow catches | DONE: 437/437 caught |
| 4 | Stale tests found by un-skipping: PM2 boot-script regex, owner.cjs bounded calls, counterpart guard (inline contracts, fixtures/uniswap-v3) | fixed in 2.10.0 |
| 5 | Test chain: ganache → Hardhat EDR; fa3 mutate counts a compile failure as caught | queued |
| 6 | tui/research txIndex/tip; pace an unset ALCHEMY_PLAN as free | queued |
| 7 | Wire poolmath into chain/live/blockfeed/daemon behind the live check | gated on `chronos study` GO |
| 8 | Venue-gap feed (Sushi) + Balancer V3 events in research/study | queued |
| 9 | Decide the canonical Supabase project, then port main's features | waiting on owner |
| Owner | Publish 2.10.0; on each phone `chronos phone` (battery Unrestricted, Termux:Boot, wake lock); executor unlock; ALCHEMY_PLAN; owner wallet ETH top-up; answer #9 | waiting on owner |
