# Wave 2026-11-27 — honeycomb bottleneck hunt

Direction: each cell identify the single bottleneck in its mandate slice holding back
mainnet profit, with proof. 7 briefs: `tooling/org/queue/2026-11-27T22-24-14-22*-*.md`.
Base proofs: `org.mjs audit` (100 lib files syntax-ok, 0 live mocks, 9/9 venues
addressable, KMS-only key handling, README clean, 17 env names missing).

## Cell reports (elite bar)

- **scout**: bottleneck = the market at our venues is not paying. Proof: last_scan
  approved=0, optimised=5, best net −$0.078; measure gate MEASURING, 0 episodes / 2 scans.
  Smallest change: wire the 0x88a6 venue (proven winner flow). Next: owner verifies
  factory + quoter.
- **router**: bottleneck = thin edges + wrong shapes quoted late (now fixed).
  Proof: aave_v3-lender shapes 0 wins in 142 samples; 6-leg routes avoid-listed.
  Smallest change: routePrior seed from 582 old-block trades (winner shapes +7.43,
  quoted first). Next: confirm quote order on the next daemon start.
- **risk**: bottleneck = live-trading preconditions absent (effectively shadow-only).
  Proof: no executor/KMS addresses in env; key handling KMS-only, nothing to breach.
  Smallest change: owner sets executor + KMS (owner-only). Next: owner YES.
- **hunter**: bottleneck = winners trade where we cannot: factory `0x88a60e…`
  (29 wins, top of venues-to-add), algebra_v1 (24/66 won — quote-only for us).
  Proof: `tooling/chain-history/signals-merged.json`, unknown-venue table.
  Smallest change: verify 0x88a6 factory + quoter from a trustworthy source.
  Next: owner approves the venue addition.
- **auditor**: bottleneck = 0/17 env secrets, every mainnet gate fail-closed.
  Proof: `org.mjs audit` → env names present: 17 missing. Smallest change: owner
  adds secrets via Settings → Secrets. Next: re-run `chronos doctor`.
- **ops**: bottleneck = single keyless public RPC, no pool keys, no failover.
  Proof: connections 1 ok / 8 no-key; all scans on `arb1.arbitrum.io/rpc`.
  Smallest change: add ARB_RPC_URL pool key in Secrets. Next: owner adds.
- **stealth**: no bottleneck. Proof: audit row `no limits in public README: ok`.
  Watch maintained, nothing to change.

## Cross-cell read

Three cells (scout, hunter, router) point at the same bottleneck from three sides:
proven winner flow exists on venues we cannot execute (0x88a6, algebra).
One owner action — verify + wire the 0x88a6 venue — unblocks all three.
Two cells (auditor, ops) point at the same second bottleneck: 0/17 secrets.
Risk is green (nothing to breach while shadow-only); stealth is green.
