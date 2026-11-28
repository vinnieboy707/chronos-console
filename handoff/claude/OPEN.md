# Open items (kept current by Claude; nothing is dropped)
Updated 2026-11-28 14:20 PT. Released: 2.9.22. In progress: 2.9.23 (dev tree = 2.9.22 + chronos study).

| # | Item | Status |
|---|---|---|
| 1 | chronos study (30-day study of older blocks, GO/NO-GO) | merged into 2.9.23 |
| 2 | UNISWAP_API_KEY catalog entry + re-tested by verify-real | merged into 2.9.23 (re-added after the wipe) |
| 3 | MetaMask integration end to end (phone + laptop) | helper rebuilding |
| 4 | Base liquidations without a paid Etherscan plan | DONE, in dev |
| 5 | Hard-coded price policy (fresh live feeds only, release gate) + tax reserve from POLICY_T1_TAX_BPS | helper redoing |
| 6 | Uniswap / Sushi / Balancer docs and a ranked integration plan | DONE (handoff/claude/vendor-docs) |
| 7 | Test chain: ganache → Hardhat EDR, 0 vulnerabilities; fa3 planted-bug check counts a mutant that fails to compile as caught | queued after #5 (shares the test mocks) |
| 8 | tui/research prints txIndex/tip; with ALCHEMY_PLAN unset, pace the node as free | VP, at integration |
| 9 | Build the top items of the integration plan in the ranked order (after #6) | after #6 |
| 10 | Port Freebuff's 2.9.21 changes onto 2.9.23 | waiting for its upload to main to finish |
| 11 | Local pool math / sequencer feed / V4 venue | gated on the `chronos study` verdict (GO) |
| Owner | Publish 2.9.22, unlock the executor, ALCHEMY_PLAN, doctor fixes, owner wallet ETH top-up, Cloud KMS (optional), which Supabase project Freebuff means | waiting on owner |
| 12 | 2.9.22 could not install on any device (seal recorded build-machine libraries) | hotfix 2.9.23 in final checks; dev tree becomes 2.9.24 and takes the fix |
| 13 | Venue-gap feed (Sushi providers list, keyless) + Balancer V3 events in research/study | next code items from the plans |
