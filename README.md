# chronos-console (private)

Chronos 2.9.21 flash-loan arbitrage console for Arbitrum One.
Read-only scanner, shadow tests, sealed releases. Sends nothing except deploy/payout after owner YES.

- Engine: `ingest/chronos-console` (158 sealed code files, gate 10/10, suite 357 tests / 354 pass / 0 fail / 3 skipped pre-existing).
- CI: `.github/workflows/ci.yml` runs seal verify + docs check + full suite on every push/PR.
- Supabase: `Chronos` project (`cgahfflzotplqsanetbb`) — reports, heartbeats, releases, devices. Engine syncs one-way; portal (Firebase-hosted, separate package) reads with user sign-in.
- Firebase: portal hosting/auth only — this repo holds no Firebase keys.
- Secrets: never committed. Set via Settings → Secrets and `chronos keys inject` / `chronos set`. Raw private keys are refused (exit 78 on deploy/payout/executor/owner).

Full tree follows in staged commits.
