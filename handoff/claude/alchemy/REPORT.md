# Alchemy plan support (accepted by VP 2026-11-28)

Patch against the 2.9.19 release (alchemy.patch). Port onto 2.9.21 before release as 2.9.22.

- ALCHEMY_PLAN = free | payg | enterprise (lib/catalog.cjs). Free refuses past its limit and is never billed,
  so it joins burst mode. payg and enterprise bill per CU, so they stay out. Unset stays out.
- Alchemy limits from the official docs (2026-11-27): free 30M CU/month, 300 CU/s. eth_call costs 26 CU,
  eth_getLogs 60 (10 blocks per request on free). Sources are in lib/providers.cjs and docs/PROVIDERS.md.
- Fix: a spent month (HTTP 403, code -32600) now rests the node for a day (ethers hid the response body).
- verify-real names node keys that are set but unused, with the reason (http:// url or a duplicate url).
  On the owner's phone ALCHEMY_RPC_URL, ARBITRUM_RPC_URL and RPC_URL never reach the node list.
- Tests: fan +2, providers +3, keys updated. 12 planted bugs (alchemy-mutants.md), all caught.
- Follow-up: with ALCHEMY_PLAN unset, a node that does reach the list can still scan unpaced. Pace it as free.
Owner: chronos set ALCHEMY_PLAN free  →  chronos verify-real  →  re-set any key reported unused.
