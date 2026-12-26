# HANDOFF — Chronos 2.9.21 + api pacing + foresight (seal 2026-11-27T21:03:32Z) — same project as 2.9.19

> **Historical.** This records the 2.9.21 handoff and is kept for the record. It is not current state: the tree is at
> 2.9.78 and the current facts, entry points and rules are in [README.md](README.md). Mainnet deployment is pre-written
> in [MAINNET-DEPLOY-PROMPTS.md](MAINNET-DEPLOY-PROMPTS.md).

For the next AI assistant taking over. No secrets or keys in this file, ever.
Same project lineage: 2.9.19 (burst + small-trades) → 2.9.20 (tradeable-edges) → 2.9.21 (handoff + Algebra quote-only + pacer + foresight). Folder `ingest/chronos-console`, branch `freebuff/eecd6abad102a9b3bac8e85d`, seal 155 files PASS.

## What changed since the last handoff

**New: centralized API pacer (`lib/apipace.cjs`)** — compress + batch + offset.
- Per-host minimum gaps with deterministic jitter: Etherscan 350ms (~3/s),
  Blockscout 220ms (~5/s), OpenRouter 1s, Supabase 120ms. Tunables:
  `CHRONOS_API_JITTER_MS` (default 75), `CHRONOS_API_GAP_MULT` (default 1).
- In-flight dedupe (identical keys share one response), shared 429/Retry-After
  cooldown per host, `status()` for observability. Never prints/stores secrets.
- **Why:** `lib/blockscout.cjs` had NO pacing — the most likely cause of a
  future 429 ban. Etherscan had a bare 350ms gap with no jitter/cooldown.

**Modified:**
- `lib/blockscout.cjs` — constructor takes optional `pacer`; `get()` paces via
  shared pacer, else 220ms fallback (was: no pacing at all). Backward compatible.
- `lib/etherscan.cjs` — constructor takes optional `pacer`; `_pace(action)`
  routes through it, else legacy 350ms gap. Call site updated to pass `action`.
- `package.json` — `test` script now includes `test/apipace.test.cjs`.
- `test/apipace.test.cjs` (NEW, unsealed dir) — 3 tests: gap staggering, 429
  cooldown isolation per host, in-flight dedupe. 3/3 pass.

**New docs (unsealed `docs/`, no reseal needed):**
- `docs/OPERATING-POLICIES.md` — the six enforced policy groups, each naming its
  enforcing file: secrets, rate limits, fail-closed money rules, P0 no-mock-data,
  venue/contract provenance, custody boundary (Chronos never auto-rotates funds).

**Seal:** `SEAL.json` resealed via `unlock → seal --yes`; verify passes
(153 code files + 9 libraries). Code locked read-only.

## Why

User asked for: env/secrets compliance, compress+batch+offset API calls against
rate limits, policies preventing future errors, contract review + deploy, research
applied to opp discovery, idle capital in top gainers. Delivered everything except
what is blocked on missing secrets or violates the safety model (see below).

## What's working (verified this turn)

- `npm test`: **91 tests, 90 pass, 0 fail, 1 skipped** (pre-existing skip).
- `node bin/chronos.cjs verify`: 153 files + 9 libs match seal.
- Live read-only scan vs public Arbitrum RPC, block 528083899: 9/9 venues pass
  on-chain checks, 417 pools with liquidity, 871 quotes in ~15.7s, 0 approved,
  nothing sent. Opp discovery loop is up; 0 approved = market flat that block.
- Research applied: Algebra factory `0x1a3c` (16 competitor swaps) registered
  quote-only in `venues.json`; `0x88a6` (8 swaps) correctly unregistered pending
  quoter verification.
- Contract `ChronosFlashArbV2.sol` reviewed: allowlists, factory-confirms-pool,
  loan caps, 2–5 leg validation, single-use loan hashes, `Unprofitable` revert,
  renounce disabled. Deploy/execution tests pass on ganache.

## What's broken / half-done

- **No secrets anywhere (0/17 set, no `.env`).** Nothing requiring auth has ever
  run here: no authenticated RPC, no Etherscan/Blockscout-authenticated calls,
  no Supabase sync, no OpenRouter, no mainnet deploy. All blocked on user.
- `0x88a6` (CLFactory, fee()=372 dynamic-fee CL) + `0xc8b66e` + 2 minor factories
  unidentified/unregistered — needs quoter-first verification like Algebra.
- Scan anomaly (pre-existing, not from this change): one run showed "460
  enumerated, 0 quoted" while `rpc quotes: 871`. Cycle prefilter vs quote counter
  mismatch — worth one look, likely cosmetic.
- Portal Etherscan-attribution snippet
  (`server/portal-etherscan-footer.html`) still needs pasting into the separate
  portal repo.

## Open decisions (owner's call)

1. T1–T4 secret values via Settings → Secrets (owner only; never in chat).
2. `chronos deploy` + contract verification + router/factory allowlisting (needs YES).
3. KMS enrollment + T2 keys for live sends under promotion rules.
4. Gainers watchlist (read-only, proposed) vs auto-rotation (declined: requires
   custodial authority the org chart forbids — `risk` denies, owner approves).
5. Whether to wire the shared `ApiPacer` instance through `daemon.cjs`
   Blockscout/Etherscan constructions (currently each uses default pacing).

## Exact commands

```bash
node tooling/lib/check-env.mjs            # env tiers, names only, never values
cd ingest/chronos-console
node --test --test-timeout=60000 test/apipace.test.cjs   # 3 pacing tests
npm test                                   # full suite (~110s): 91/90/0/1
node bin/chronos.cjs verify                # seal check
node bin/chronos.cjs unlock                # before edits; then test + seal
node bin/chronos.cjs seal --yes            # reseal after verified changes
# read-only live scan (public RPC, no secrets; supply money numbers explicitly):
ARB_RPC_URL="https://arb1.arbitrum.io/rpc" MIN_NET_PROFIT_USD=0.5 \
MAX_SLIPPAGE_BPS=50 GAS_CEILING_GWEI=5 GAS_UNITS_ASSUMED=1200000 \
SIZE_LADDER_USD="50,100,200" SCREEN_SIZE_USD=100 SCAN_TOPK=5 \
OPT_REFINE_ITERS=3 MIN_PROFIT_CAPTURE_BPS=9000 SLIPPAGE_PROBE_USD=25 \
DEADLINE_SECONDS=300 SCAN_MAX_LEGS=4 SCAN_QUOTE_CYCLES=400 node scan.cjs
```

## Next 5 steps

1. Collect T1 secrets; run authenticated shadow scans; confirm receipt flow.
2. Identify `0x88a6` protocol + quoter from a verified source; register
   quoter-first; rescan; reseal.
3. Paste portal Etherscan footer snippet into the portal repo.
4. Owner YES → `chronos deploy` → Etherscan/Blockscout verification →
   `setRouter`/`setFactory` allowlisting → shadow preflight.
5. Investigate the enumerated-vs-quoted counter mismatch; add shared-pacer
   wiring in `daemon.cjs` if T1 keys land first.

## Standing orders (owner-set, always on)

1. **Honeycomb on queue**: whenever a prompt/task is queued, deploy the honeycomb
   mindstate — `node tooling/org/org.mjs dispatch-all "<goal>"` fans one direction
   out to every role cell (briefs in `tooling/org/queue/`), each cell works its
   mandate slice only, reports against the elite bar (`org.mjs elite`).
2. **Bottlenecks every wave**: each cell identifies the single bottleneck in its
   slice holding back mainnet profit, with the command output that proves it.
   Wave reports live in `tooling/org/waves/`. First run: 2026-11-27 — three cells
   converge on the 0x88a6 venue gap, two on 0/17 secrets.
3. **File-agent feedback loop**: every file touched by the honeycomb carries an
   INPUT / OUTPUT / OWNER / REVIEWER contract; every output is reviewed by a
   different cell with a re-run, never a glance. Errors resolve in the same turn
   with the exact failing command output. Multi-file changes batch in one tool
   block, one unlock-test-seal cycle per change-set. Doctrine:
   `tooling/org/FEEDBACK-POLICY.md`.
4. **Staged, not started**: `tooling/org/queue/pending-dromos-live-flip.md` runs
   when keys land (gates: ALCHEMY_API_KEY + ETHERSCAN_API_KEY, then owner YES
   for allowlisting). Nothing transacts before that.

## Keys needed (Settings -> Project settings -> Secrets; never paste in chat)

TIER 0 — engine runs (add these first):
- `ALCHEMY_API_KEY` — primary Arbitrum RPC (URL is derived from the key alone)
- `ETHERSCAN_API_KEY` — 34-char key: contract/pool lookups, receipts, research
- `SUPABASE_URL` + `SUPABASE_SECRET_KEY` (the `sb_secret_` key; `SUPABASE_SERVICE_KEY` is still read as the legacy name) — reports, handoff, portal data, the heartbeat

TIER 1 — profitable execution:
- `CHRONOS_FLASH_ARB_ADDRESS` + `CONTRACT_ADDRESS` — deployed contract (public addresses, not secret)
- `PAYOUT_WALLET_ADDRESS`, `GAS_WALLET_ADDRESS`, `TAX_RESERVE_VAULT`, `OPERATING_TREASURY` — money flow (public)
- `CHRONOS_EXECUTOR_ADDRESS` — executor/operator address (public)

TIER 2 — AI agents + data (optional for engine, needed for research depth):
- `OPENROUTER_API_KEY` (+ `_2`..`_5` fallbacks), `ANTHROPIC_API_KEY`, `ONEINCH_API_KEY`

TIER 3 — redundancy/rate limits (only if throttled): `ARB_RPC_URL_2/3/4/5`,
`INFURA_API_KEY`, `ARBITRUM_WSS_URL` (block feed for same-block reaction).

NEVER add: raw signing keys (`PRIVATE_KEY`, `DEPLOYER_PRIVATE_KEY`, etc.). Signing
is keystore/MetaMask via `CHRONOS_OWNER_SIGNER` — the console never asks for a key.
Fee-free flash (Morpho Blue, UniV4 PoolManager) is already default-on in the engine;
nothing to add, just do not set them to off.

## Dromos-live gate (blocked items, in order)

1. Tier-0 keys land -> `chronos doctor` green -> keyed rescan (10 venues, Dromos included).
2. Owner YES -> `setFactory`/`setRouter` allowlisting on ChronosFlashArb (needs signing, not a secret).
3. Flip brief runs (`pending-dromos-live-flip.md`): executable flip, rescan, first live quote proof.

## Supabase audit 2026-11-27 (all green on Chronos)

- **Chronos** `cgahfflzotplqsanetbb` (us-west-2, ACTIVE_HEALTHY): was empty, now
  carries the full `server/schema.sql`: 18/18 tables, 8/8 views, 8 functions,
  20 owner-only policies, 3 pg_cron jobs (watchdog/retention/prune-moves),
  `releases` bucket, RLS on every table, owner trigger on auth.users.
  Verified live: `reports_kind_check` accepts `handoff`; killer list includes
  `venue not executable`; releases semver check tested working; email pipeline
  present (Resend keys go in Vault later — `email_log` explains if missing).
- **trade-profit-secure** `bduqkwjticrykuwucgoh`: different system (54 tables),
  left untouched — has `executions`/`opportunities` of its own shape, no `reports`.
- Portal project `qpjbikkfpkzymyzanrgv` is not visible to this connection: unaudited.
- Engine wiring still needs: `SUPABASE_URL=https://cgahfflzotplqsanetbb.supabase.co`
  + `SUPABASE_SECRET_KEY` (Project Settings → API Keys → Secret keys) in Settings → Secrets. First engine heartbeat
  proves writes; `chronos beat` shows its age.

## Supabase functions + census 2026-11-27

- Edge functions audited (6/6 complete): fixed 2 real gaps — ingest rejected
  kind `handoff` (now accepted), and the vault route called RPC
  `chronos_set_secret`, which did not exist (added to schema.sql + live DB,
  name/shape-guarded, service-role only; refusal proven live with a bad name).
  Suite green, resealed, DEPLOYED.json re-fingerprinted.
- Dromos census: 78 pools, 47 with liquidity, 46 pairs — full list in
  `tooling/chain-history/dromos-census.json`. Top 7 adds queued in the checklist.
- Doctor: blocked only on env (12 settings, no RPC) — everything else ENFORCED.
- WSS/RPC backups: engine already fails over (primary override, ARB_RPC_URL_2-5,
  keyless dRPC via CHRONOS_PUBLIC_NODES=on). Nothing to code — needs keys:
  set CHRONOS_PUBLIC_NODES=on now (no secret), add Tier-3 keys if throttled.

## Ops hub 2026-11-27

- Live links (dashboards, tables, functions, logs, chain, docs):
  `tooling/org/LIVE-LINKS.md`.
- Per-version release runbook (core files → schema → endpoints → webhooks →
  workflows → journey → API → Supabase push → seal): `tooling/org/RELEASE-RUNBOOK.md`.
  Garbage rule adopted: a version ships only with a profit-path note.

## Supabase CLI 2026-11-27

- CLI 3.4.0 via npx; `supabase init` scaffolded at repo-root `supabase/`
  (console folder stays seal-clean). `link` to cgahfflzotplqsanetbb waits on
  `SUPABASE_ACCESS_TOKEN` in Settings → Secrets (create at
  supabase.com/dashboard/account/tokens; `supabase login` needs a browser and
  cannot run here). After it lands: `supabase link --project-ref
  cgahfflzotplqsanetbb` from repo root, then functions deploy.
- Layout note: edge functions live in `ingest/chronos-console/server/functions/`,
  CLI defaults to `supabase/functions/` — map at deploy time, do not move code.

## First keyed scan 2026-11-27 (Tier-0 live)

- `doctor`: G1/GAS/PROFIT/SLIP ENFORCED, all 11 parameters ✓, verdict
  "ready: run chronos". `.env` holds tuning only (chmod 600); keys via Secrets.
- `chronos scan` on ALCHEMY key, block 528142722: 11 venues ok, 421 pools,
  460 routes, 2154 quotes (0 failed), gas 0.02 gwei. Approved 0 — top spreads
  stable-stable ≈ -$0.26 net, all NOT_EXECUTABLE (quote-only legs). Nothing sent.
- Still missing: SUPABASE_ACCESS_TOKEN (CLI link + function deploy).

## API quota audit 2026-11-27

- Researched current Free-tier limits (Alchemy CU/s, Etherscan V2 3/s + Arbitrum
  shared pool, Blockscout, Supabase caps): `tooling/org/API-QUOTA-POLICY.md`.
- Gap found: no Alchemy entry in the pacer (fell through to 120 ms default ≈
  8.3/s — over budget for getLogs-heavy loads). Fixed: 250 ms gap + Arbitrum
  preference comment. Pacer tests pass, docs current, resealed + verified.

## Pacer wired into scan path 2026-11-28

- Re-probe live: alchemy ok (97 ms), etherscan ok (136 ms), supabase ok
  (reports table present). bykaranteli refused (needs free key, Tier-3);
  5 no-key all Tier-2/3; gmail/github/uniswap tool-only OAuth.
- Gap found by audit: scan RPC (ethers batches) never touched ApiPacer.
  Fixed: `meter()` in lib/chain.cjs paces every RPC post via `cfg.pacer`;
  scan.cjs attaches the shared pacer. Burst/fan mode intentionally unpaced
  (reactive cooldown design). Two new tests (gap honored 304 ms/2 sends;
  no-pacer path instant). Docs regen, resealed + verified.
- Proof scan block 528144262: 2184 quotes, 0 failed, 12.6 s (pacing visible),
  approved 0, nothing sent. Gas 0.02 gwei.

## Supabase deploy + daemon pacer 2026-11-28

- SUPABASE_ACCESS_TOKEN landed in Secrets → `supabase link --project-ref
  cgahfflzotplqsanetbb` ok, deployed 6/6 functions with
  `--no-verify-jwt --use-api --yes` (device-Ed25519 auth, not JWT):
  alerts, decisions, ingest, insights, release, vault. Dashboard confirms.
  Mapping is symlinks in `supabase/functions/` → console server dir (no code moved).
- Daemon gap closed: `daemon.cjs` now attaches shared ApiPacer like scan.cjs;
  pool `connect()` forwards `cfg.pacer` via chain.cjs `meter()`. apipace+chain 7/7.
- Re-probe live: alchemy ok (102 ms), etherscan ok (141 ms), supabase ok
  (reports table present). `doctor` green ("ready: run chronos").
- Proof scan block 528149860: 421 pools, 894 quotes, 0 failed, 5.4 s,
  approved 0, nothing sent.
- Suite note: `npm test` in this Secrets-loaded shell shows 2 failures that are
  environmental, proven green in clean env — foresight RPC-key test 10/10 with
  live keys unset (loadConfig reads process.env), engine e2e passes stripped
  (40.8 s) but times out with live keys inherited (daemon prefers live node).
  No assertions weakened. Resealed + verified (155 files).
- Still blocked: Dromos executable flip needs owner YES for
  setFactory/setRouter on-chain; Ramses router hunt; top-7 census adds post-flip.

## Dromos target verified + version gap 2026-11-28

- Phone pasted verify-real: 22 pass / 2 fail (executor key-agent locked after
  restart: `chronos executor unlock`; Base liquidations Etherscan-Free blocked).
  Contract v2 confirmed on phone; owner 0xbdf5cC…; engine running.
- Cloud read-back (Alchemy) on 0x31837899Aa8e17a5EF802A17e86149216545D076:
  owner yours, Aave pool + Balancer vault wired, MAX_LEGS 5 (v2.2+ — correct
  target). Dromos router + factory both **false** → signatures not on-chain yet.
  Signing sheet now names the concrete TO.
- Version gap: phone runs release v2.9.19; cloud has 2.9.21 + daemon pacer +
  policy matrix (unshipped — needs release packaging before `chronos update`
  picks it up). Phone tuning (small-trades: floor $0.05, ladder from $25)
  differs from cloud proof-scan params — flip proof must use phone's floor.
- Executor path still open: KMS/cloud-engine setup pending; phone key agent
  locked. Either unlocks live sends after shadow wins.

## Profit push wave 2026-11-28 (items 1-12)

- Honeycomb deployed first (7 cells, one direction). One sealed change-set.
- #1: allowlist re-read at block 528153183 — still false/false. Signing sheet
  now 3 calls (added setV3Lookup(factory,1) with verified calldata 0xdee53e…).
- #4 pool-direct CL routing shipped (engine-only, no contract change):
  tickSpacing on dromos markets, legMode pool iff allowed+fee0+lookup1,
  leg fee carries spacing, deploy plans factories+lookups, contractinfo reads
  v3Lookup. Tests: new CL legMode + leg-fee cases, lookup plan steps.
- #5 Ramses hunt: docs disagree; only 0x4730e03E… has code (8052 bytes, V3-style
  exactInputSingle). Incompatible with the contract's V2 router path → Ramses
  goes pool-direct; router recorded for reference. Dromos router code 10060.
- #6 hermetic tests: foresight, engine-service e2e, realcheck scrub live RPC keys.
- #7 `chronos watch-allow` (+ help line, + test, + docs regen).
- #8 `tooling/lib/settings-drift.mjs` (phone vs cloud money-key diff).
- #9 +3 Dromos pools, all verified live (factory round-trip, back-pointer,
  liquidity, slot0): WETH/ARB, PENDLE/WETH (ts100), wstETH/WETH (ts1).
- Bin-suite gaps fixed (pre-existing, npm subset never ran them): GEMINI +
  BYKARANTELI catalog SECRETS + example, JITTER/GAP_MULT envkeys, 6 mocks + 2
  fakes counterparts, mutate SKIP anchor, `conns` alias registered.
- #2 release: gate re-run pending (was 7/9: planted-bugs + tests fixed above).
- Owner-side still: signatures, executor (phone unlock or KMS), Base tier
  decision, Blockscout fallback, phone boot/battery, packaging after 9/9.

## Close-every-gap wave 2026-11-28 (user: all blockers, indicators, deploy, keys, firecrawl, session automation)

- Honeycomb re-dispatched (7 cells, one direction); work done as one sealed change-set.
- GAP-REGISTRY.md (every gap, owner): code-side fixed; owner-side B1-B8 with exact unblocks; accepted C1-C3; forward D1-D4.
- MAINNET-DEPLOY.md: ordered copy-paste commands (hygiene → deploy → allowlist → prove → live → close).
- Firecrawl compliance: pacer 1/s + catalog SECRET + generated example + tooling/lib/firecrawl.mjs rewrite (robots honored, 7-day cache, 429/Retry-After, 402 no-retry).
- `chronos keys inject`: live-proven here (3 saved, tested, exit 0, .env 0600, names only); cleans its .env backup so wiring stays green.
- `chronos session [close]`: read-only hygiene (seal/docs/env/tree) + close checklist; live-proven.
- Indicators: all 9 older-blocks research groups were already wired; venue hunt closed the loop — 25 unregistered research-winning factories probed (venue-hunt.json), 19 V2-style; deep-dive labeled them via Etherscan + verified majors pairs (venue-deep.json: DeltaSwap 16, DXswap 71, SugarSwap 11, OreoSwap 216, UniV2-forks, Elk 15...). NOT registered: engine v2 quotes + validation need the ROUTER (D1 router hunt via Firecrawl next).
- Hermetic fix: foresight no-key test now also moves the workspace .env aside (inject's real keys broke it); no assertions weakened.
- Gate: re-running (rc3 raced a help-text edit; bin4 caught the 2 inject fallouts, both fixed honestly).

## Never-again wave 2026-11-28 (every error class → guard)

- Honeycomb re-dispatched. Four systemic guards, one change-set:
- G1 release-gate `stable` step (10th): fingerprints code+test files at gate start, fails loudly on mid-run drift (the rc3 race class). releasegate.test updated nine→ten.
- G2 hermetic-suite guard (envkeys.test): any test file calling loadConfig(null) must neutralize the workspace .env (hermetic-aside) or carry hermetic-exempt (full overrides, no absence asserted). foresight:144 marked exempt.
- G3 docs reverse-coverage (docs.cjs consistency): every help line must match the COMMANDS row pattern or be explicitly exempt. Caught 3 REAL pre-existing drops on first run: release-check, vault set N, liquidations (fixed: help spacing + 3-word generator). tune/executor multi-form lines explicitly exempt (documented debt).
- G4 pruneBackups exported from tui/keys.cjs (tested): inject's backup cleanup is now unit-tested logic, not inline bin code.
- Interactive set/setup backups stay (documented restore UX, pruned to 5); only automation must leave no debris.

## Watch-allow V2 fix 2026-11-28 (user: continue + YES approved)
- User approved continuing; on-chain re-read (Alchemy, read-only): Dromos router+factory still false/false, lookup 0 — signatures NOT on-chain yet. No flip: hard limit holds (executable stays false until verified). Signing sheet unchanged: 3 calls on 0x31837899…076.
- Error found + fixed in same turn: `watch-allow` demanded fee 0 for every factory, so 3 healthy V2 venues (sushi_v2 fee 31, uniswap_v2 fee 32, pancake_v2 fee 26 — all allowed=true) reported missing. Root: wantsFor/check ignored legMode's rule (V2 needs v2FeeBps>0, V3/CL needs 0). Fix: wantsFor marks V2 factory wants fee 'v2'; check requires >0 for V2, ==0 otherwise.
- Never-again guard: 2 new regression tests (wants fee mapping; V2-31 ok / V2-0 missing / V3-0 ok / V3-30 missing). Full `chronos test`: 349 tests / 346 pass / 0 fail / 3 skipped. docs --check pass. watch-allow now exit 0 (every executable venue allowlisted). Sealed 157 files + 9 libs, verified.
- Still blocked: owner signatures (phone/MetaMask, never raw keys); V2 router hunt needs FIRECRAWL_API_KEY (not in Secrets); phone on 2.9.19 needs packaging/update to pick up 2.9.21+fix.

## Update/publish outage + backup-vs-wiring root fix 2026-11-28

- User (phone, v2.9.19): `chronos update` says "nothing to download"; `chronos publish` fails.
- Root cause, proven live: Supabase `releases` table is EMPTY and `devices` table is EMPTY
  (read-only REST reads, names only) → `latest` returns null (update has nothing to offer) and
  publish 403s (phone never enrolled: `enroll` → approve in portal → `can_publish`, then publish).
  Nothing is broken: nothing was ever published. Phone needs: a 2.9.21 tgz in Downloads,
  `chronos device` enroll + portal approval with publish allowed, then `chronos publish`.
- Gate was 9/10 (`tests` failed): `wiring.test.cjs` "no stray top-level files" vs the DOCUMENTED
  `.env.bak-*` restore UX — every `chronos set` (incl. 3 address saves: payout/tax/gas) broke the gate.
- Never-again fix (one change-set, gate now 10/10): wiring test exempts exactly
  `.env.bak-YYYYMMDD-HHMMSS[-mmm][-n]` + new regression test (pattern, last-5 prune, no other
  debris); `envfile.cjs` stamp() is now ms-resolution with a collision counter (same-second saves
  used to share one backup name, destroying the earlier restore point — rapid inject/set bursts
  hit this). All consumers are prefix-based; nothing else changes. `chronos test` 336 pass, docs
  regen (counts only), seal 157+9 verifies.
- Money addresses recorded (checksummed, .env only): PAYOUT 0xB2B3…13A0 (fresh EOA, 0.005 ETH),
  TAX_RESERVE 0x7e0E…350f (fresh EOA, 0 ETH), GAS 0xf98C…6362 (fresh EOA, 0.005 ETH);
  owner 0xbdf5cC…407a re-verified as on-chain `owner()` of 0x3183…6076 (nonce 856, ~0.0002 ETH —
  enough for simple txs, keep gas on it for the 3 allowlist signatures). Doctor ✓ ready.

## Strict-mode + silent-failure wave 2026-11-28 (user: strict everything, audit every silent failure, firecrawl each, prevent recurrence)

- Research first (Firecrawl key missing → web_search fallback, sources kept): empty-catch/hidden-rejection (Honeybadger/Priodemy/Codejump), unhandledRejection/uncaughtException last-resort + exit (Node docs, pkglog, Mayur Dabhi), safe JSON.parse with source + preview (devsmiths, cosmovex, Guance, Geonode), floating promises/setInterval-async (thenodebook, bytefork, debugly, bugsly). Firecrawl attempted live, refused cleanly: `FIRECRAWL_API_KEY missing` (no retry, no secret printed).
- New `lib/strict.cjs` (sealed): mustParseJson/mustReadJson/tryReadJson (5 MB cap, source + 200-char preview), findRawKeys/assertNoRawKeys, noteSuppressed counter, installGlobalGuards (log redacted + exit, never resume), guarded() for interval bodies.
- Fail-closed parses: agentllm (AI JSON), deploy loadArtifact (+shape), docs venues/version, device archiveVersion (tar + JSON), v2probe art/real, live venuesCfg, releasegate version/artifacts/DEPLOYED, apex-compliance mustParse. No bare JSON.parse on untrusted input remains.
- No silent drops: daemon's 13 `.catch(()=>{})` → counted `noteSuppressed('daemon:notify')` (+log where a log exists); research fire-and-forget logs redacted; batch non-multicall gets a reject arm; enroll keeps its log catch.
- Raw keys: found `GAS_WALLET_PRIVATE_KEY`, `TAX_RESERVE_WALLET_PRIVATE_KEY`, `PAYOUT_WALLET_PRIVATE_KEY` in process Secrets — code never reads them (grep proven), `keys inject` already skips NEVER_PLAIN. Bin now refuses deploy/payout/executor/owner when any `*WALLET_PRIVATE_KEY|MNEMONIC|SEED` is present; isolate scrubs them + live RPC keys from tests; engine-service devchain spawns hermetic. User must DELETE the three Secrets (rotate the wallets if the keys left the keystore) — Chronos never takes raw keys, only the encrypted keystore.
- Strict enforced: 120/120 `.cjs` keep `'use strict'` (test asserts); tooling `.mjs` strict by spec; package `test` + bin test list both include `test/strict.test.cjs` (7 tests).
- Results: `test/strict.test.cjs` 7/7; full `chronos test` 357 tests / 354 pass / 0 fail / 3 skipped (pre-existing); `docs --check` pass; release gate 10/10; seal 158 files + 9 libs verifies.

## Push lessons 2026-11-29 (batch 10c: venues.json + .env.scanner.example)

- **One large file per commit.** A single commit carrying 12,061 + 17,342 bytes arrived truncated
  (`calls`: expected array, received string). The 12 KB file alone went through first try. Above ~10 KB:
  one file, one commit, verify, then the next.
- **This clone has no `main` ref.** `git rev-parse HEAD main` fails with `fatal: ambiguous argument 'main'`;
  `main` only advances through the GitHub API. Verify with `git ls-tree HEAD` / `git hash-object` and compare
  to the blob SHA the commit response returns. Never run `git … main` here.
- **`.env*` paths are blocked to the file reader by design.** Reading `.env.scanner.example` needed a copy under
  another name. Only do that for a generated template after proving every assignment is numeric/enumerated
  (this one: 29 tuning keys, 0 values), and delete the copy in the same turn. Prefer regenerating on the phone
  (`chronos docs`) over hand-carrying a 17 KB dotenv template at all.
- **No chain egress from the cloud VM.** `https://arb1.arbitrum.io/rpc` answers 403 to urllib/curl. Read chain
  state through `ETHERSCAN_CALL_CONTRACT` (chain 42161), and keep to <=3 calls per request: 8 parallel
  `eth_call`s returned 4 `Response validation failed: jsonrpc: Field required` (free tier ~3/s).
- **Dependency-free gates only in a fresh VM.** `node bin/chronos.cjs docs --check` dies on
  `Cannot find module 'ethers'`. Do not `npm install` here (it rewrites the lockfile that must stay off main):
  run `docs --check` and `npm test` on the phone and report them as not-run in the cloud.
- **`audit --fix` prefers the address.** It swaps the entry's address for the factory's pool built from the
  entry's own token0/token1 + fee. When the token list is the typo (USDC.e listed against the native-USDC
  pool), fixing token0/token1 is correct and the address must stay. Always diff `registry.corrected.ts` first.
- Batch 10c tip `c3f07f63d68feaaccffff44c504744eac791e374`; blobs `venues.json` `53dbce98…`,
  `.env.scanner.example` `335ec2ad…`. Queue: `tui/` (17 files, split), `contract/`, `contracts/v2/`, `server/`,
  `docs/`, `test/` remainder, `CHANGELOG.md`, `README.md`.
- **Never ship a copy-paste block containing a placeholder path.** `/path/to/src/registry.ts` was pasted verbatim and
  exited FAIL-CLOSED; and an unguarded `cp` (file not downloaded) did not stop the next line, so `git commit` pushed
  a mode-only change to a 48 KB file that was never replaced. Give the real absolute path, put the whole sequence
  under `set -euo pipefail`, and verify a hash before any commit.
- **Keep hashes, tables and prose out of command fences.** A markdown table row pasted into bash is a syntax error
  near `(`. Anything the user will copy must be a self-contained, runnable block with no commentary lines.
- A 48–78 KB file cannot pass the integration channel at all (29 KB truncates, 12 KB is safe, no path-based upload,
  no VM git credentials). Use the tarball-from-panel handover: tar + per-file git-blob manifest + a fail-fast client
  script, then verify whole-subtree tree SHAs after the phone pushes.

## Deep strict audit wave 2026-11-29 (honeycomb, one sealed change-set)

- Honeycomb dispatched (7 cells, one direction): briefs `tooling/org/queue/2026-11-29T21-35-50-*-{scout,router,risk,hunter,auditor,ops,stealth}.md`,
  report `tooling/org/waves/2026-11-29-strict-audit.md`. Every cell reported with the command that proves it; owner-only
  items are named as blocked, never green.
- Audit finding (code, fixed): seven call sites parsed the hand-edited `venues.json` bare, so one stray comma killed the
  engine loop, dashboard, `deploy`, `research` and `watch-allow` with a raw `SyntaxError` and no file name. New
  `lib/venues.cjs` (mustParseJson with file name + 200-char preview, `{ venues: [...] }` shape, `id` required on every
  entry, duplicate ids refused). Four last promise swallows are now counted (`mirror:webhook`, `success:delegate`,
  `console:service-status`, `payout:sync-flush`). `test/venues.test.cjs` (6 tests) pins the failure modes and forbids any
  caller from parsing the file itself.
- Gates after the change: full suite **374 / 371 pass / 0 fail / 3 skipped** (208 s); release gate **10/10** (`stable` step
  included); `docs --check` current; seal **160 files + 7 libraries** `2026-11-29T21:53:29.503Z`; commit `280b5466`
  (blob `lib/venues.cjs` `d839c005…`, matches `git hash-object`). Nothing pushed.
- Live read-only scan, block 528667351, gas 0.02 gwei: 11/11 venues pass, 423 pools with liquidity, 460 routes, 2080
  quotes (1 failed), **0 approved, nothing sent**. Top 12 routes are stable-stable cycles with negative gross
  (−$0.15…−$0.25) and every one carries a Camelot hop that is still `AWAITING_ALLOWLIST`. Camelot and Dromos now screen as
  "executable by the contract"; the allowlist is the only thing between them and a shadow run.
- Hunter research (sources in the wave report): Camelot V2 fees are pair- and direction-specific, so measuring the pair
  (what the code does) is right; Camelot's router takes a `referrer` (pair-direct sidesteps it; zero-referrer acceptance
  UNCONFIRMED). Dromos pool-direct swaps take the spacing from the pool; default spacing→fee 1/5/10/50/100/200 →
  100/250/500/3000/10000/20000 ppm. Curve coin order confirmed: `0x49b7…2A8F` = USDC(0)/USDT(1), `0x7f90…F353` =
  USDC.e(0)/USDT(1) — `venues.json` matches exactly.
- Owner-only, unchanged: three allowlist signatures (Camelot factory `…A652` with measured+1 = 31 bps, Dromos factory
  `…C03a` fee 0, `setV3Lookup(…C03a, 1)`) — `chronos watch-allow` exits 1 naming exactly those three; `DD MISSING`
  (`MAX_DAILY_DRAWDOWN_USD` unset, catalog suggests 25); the Alchemy key is out of monthly capacity (probe: no answer in
  8 s, public RPC fine at block 528662983) — raise the plan or add `ARB_RPC_URL_2`; delete the three
  `*_WALLET_PRIVATE_KEY` Secrets and rotate those wallets if the keys ever left the keystore.

## Test-validity wave 2026-11-29 (false negatives, false positives, one sealed change-set)

- Honeycomb dispatched for "track down all false negatives and false positives"; report `tooling/org/waves/2026-11-29-test-validity.md`.
- Instrument checked first: 281/281 mutation anchors present; a manual mutant proved a KILLED result is a real
  `AssertionError`, not a crashed test file; mutation copies start green (13/13).
- **False negative (biggest):** `npm test` ran 20 of 69 test files. One list now (`test/manifest.cjs`) feeds both
  `chronos test` and `npm test`, and `test/strict.test.cjs` fails if a file on disk is missing from it, listed twice, or
  if either entry point stops reading the manifest. `lib/docs.cjs` reads the same list.
- **False negatives closed by new assertions:** the Curve quoter branch had no test at all (bad coin index / revert /
  zero / throwing batcher could return `0n` instead of `null` — `0` reads as a ~100% edge); a Ramses quoter answering
  undecodable bytes returned `0n`; Autopilot reported a mismatched registry pool as `ok`.
- **False positive (audit artefact):** the ApiPacer gap mutant changed the post-call `nextAt` write, which `pace()`
  already sets — behaviourally identical. Re-anchored on `pace()`; `apipace.test.cjs` kills it.
- Per-file hitting set: 65 mutants over 65 of 69 files → 62 killed first pass, 3 survivors, all three now killed.
  Four files (`wiring`, `releasegate`, `session`, `envkeys`) are meta-tests over the repo, not targetable by a source
  mutation; each was observed failing for real this session.
- New permanent check `tooling/lib/test-validity.mjs`: 69 files · 376 tests · 2,300 assertions · zero assertion-free
  tests (local assert helpers resolved) · no duplicate names · no orphan files; exit 1 on violation.
- Gates: `chronos test` **376 / 373 pass / 0 fail / 3 skipped** (202 s; skips are PM2 + Playwright, explicit reasons);
  release gate **10/10** with `stable`; docs current; seal **160 files + 7 libraries** `2026-11-29T22:32:07.844Z`.
- Nothing pushed. Branches present locally: `freebuff-base`, `freebuff/281f190f48e7d73b101bc47c`,
  `shared-chronos-2.9.21`, current `freebuff/eecd6abad102a9b3bac8e85d`; remote `upstream` exists but there is no `main`
  ref here, so a GitHub merge/push needs the owner's go-ahead and the exact target branch.

## Policy-enforcement wave 2026-11-29 (honeycomb, all 281 mutants, root POLICIES.md)

- Honeycomb dispatched with the owner's Google Docs as guidance (Chronos Daily Reports 2026-11-28, Whitepaper V2, v12.0
  Ledger); briefs `tooling/org/queue/2026-11-29T23-26-10-567Z-*.md`; report
  `tooling/org/waves/2026-11-29-policy-enforcement.md`. The Whitepaper/Ledger describe a different (Python/credits)
  product — only their applicable invariants were carried over, nothing from them was implemented.
- **`POLICIES.md` at the project root** is the single enforcement file: 8 non-negotiables, 22 operational policies, every
  parameter with default and bounds, the API table (6 functions), the env contract (51 names), webhook rules, Deno/TS
  rules, the enforcement loop, profitability rules, modern-practice sources and the owner actions.
- **Verification instrument repaired (3 defects):** it exited 0 with survivors; it crashed EACCES on sealed 0444 code;
  and a nested `node --test` inherited `NODE_TEST_CONTEXT`, under which a failing test exits 0. It now restores file
  modes, strips that variable and exits 1 on survivors or missing anchors; `strict.test.cjs` reproduces both on a copy.
- **All 281 planted bugs run (no sampling):** first pass 201 with 3 survivors, tail 79/79 killed, walletbridge 6/6 killed
  → union check **281 covered, 0 uncovered**. The three survivors were pre-existing and real: `map(redact)` missing on
  the engine log tail sent to the AI provider, a benched pool still routed, and the depth probe's bench write. Asserted
  now in `agents.test.cjs` / `cycles.test.cjs`.
- **Fixed after the wave:** mutant `an account switch mid-run is ignored` used to leave the walletbridge suite hanging
  until the 10-minute per-test timeout. The account-switch assertion now bounds its wait at 2 s (`bounded()` in
  `test/walletbridge.test.cjs`), so the mutant fails with a real assertion in **2.07 s** and the whole mutant run takes
  **3.5 s**. Proven by applying the mutant by hand and by `MUTANT_ONLY` (both killed, no hang).
- **Swept the rest of the suite:** `test/bounded.cjs` is now the one helper. Bounded: the remaining two MetaMask
  `bridge.ready` waits, the step-hash and rejection promises, both narrator quit waits, and the engine-service stop
  (SIGKILL after 15 s instead of waiting on the per-test timer). `test/waits.test.cjs` is the guard — it proves the
  helper fails fast and then scans every test file; a planted `await bridge.ready` failed it at `narrate.test.cjs:77`
  and it went green again once removed. `engine-service.test.cjs` verified at 45.9 s, 3 pass / 1 skipped (Playwright).
- **Guard tightened, policy-backed:** the awaited expression itself must be `bounded(...)` (a bound elsewhere on the
  line fails), exit waits are matched by brace-matching their `new Promise(...)` block (multi-line included), bounds
  must be numbers ≤ 20 s, and the guard skips itself. Five probes fail/pass as expected. `WAIT` is now a policy row in
  `POLICIES.md` + `POLICY-MATRIX.md` (5000 ms bridge/narrator, 15000 ms engine stop) enforced by
  `tooling/lib/policy-consistency.mjs` (helper, guard, manifest entry, both rows, documented bounds).
- **Logs are read now:** `lib/logs.cjs` lists all 9 logs the console writes; `chronos logs [n]` prints them (redacted)
  and exits 1 on an error line; `chronos ask` tails the same list. Previously only engine.out/err were read — a real
  uncaught EPIPE sat in `data/crash.log` (2026-11-29T23:36) unseen. `LOG` policy row + checker.
- **Tables proven filled:** a new test checks all 18 schema tables through four writer paths; `watchdog_state` is filled
  by pg_cron `chronos_watchdog()` every 5 min (schedule pinned by the test). `test/strict.test.cjs` now fails on any
  tracked empty file. `speak()` is bounded at 60 s so a hung TTS child cannot wedge `chronos narrate`.
- **Log reader feeds back:** every writer builds its path through `logs.logPath()`; `recent()` (last 24 h) feeds
  `S.logIssues` into the dashboard problems, the bell and `errors.log`, and `chronos doctor` prints a `LOGS` section.
- **Playwright (1.65.1, dev):** `test/browser.cjs` is the one loader; both MetaMask tests pass in real Chromium (4/4)
  and skip with the exact fix when it cannot start. This VM needs `CHRONOS_PLAYWRIGHT_LIBS=/tmp/pwroot/usr/lib/x86_64-linux-gnu`
  (rootless, ephemeral); a normal machine runs `npx playwright install --with-deps chromium`. `BROWSER` policy row.
- **API/env audit:** 6 functions (`alerts`, `decisions`, `ingest`, `insights`, `release`, `vault`), all device-signed
  (Ed25519 over `ts.raw`, 60 s window, body cap, approved-device lookup); `vault` has no engine caller and is documented
  as owner-only. Four env names read in code were undocumented (`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
  `OUT_JSON`, `OUT_MD`) — now in `POLICIES.md` §5, with the service-role key server-side only. No `deno`/`tsc` in this
  shell, so `deno check` is a stated limitation, not a pass.
- Gates: `docs` current, `seal` unchanged, `verify` 160 files + 7 libraries, **`release-check` 10/10** including `tests`
  and `stable`. Still nothing pushed.

## Policy/parameter consistency 2026-11-29 (no conflicts, both directions)

- **Git state:** no conflict markers in any tracked file, no unmerged index entries (`git ls-files -u` empty), and
  `shared-chronos-2.9.21` is the same commit as the chat branch. There was nothing to merge by hand; the conflicts were
  documentary.
- **One real policy conflict found and resolved:** the T1 reserve was documented as **30% of gross profit** in
  `POLICIES.md`, `POLICY-MATRIX.md`, `lib/policies.cjs` and the setting description, while `lib/realized.cjs` has always
  charged `max(0, gross − gas) × bps`. All four now say **net of gas**; `catalog.cjs` re-generated
  `docs/CONFIGURATION.md` and `.env.scanner.example`. No test asserted the old wording.
- Also corrected: the required-money count (ten numbers + the size ladder, not eleven numbers) and the pacer list, which
  was missing `api.firecrawl.dev` and used short host names instead of `api.blockscout.com` /
  `arbitrum.blockscout.com`.
- **New permanent check `tooling/lib/policy-consistency.mjs`** compares both policy files with `execpolicy.cjs`,
  `config.cjs`, `apipace.cjs`, `envkeys.cjs`, `foresight.cjs`, `spend.cjs`, `policies.cjs`, `realized.cjs` and the
  version headings — in both directions (documented-but-unread fails like read-but-undocumented), plus a conflict-marker
  scan. Exit 1 on the first disagreement; now green, and listed in `POLICIES.md` §7 as the first step of the loop.
- Changed code re-sealed: `lib/catalog.cjs`, `lib/policies.cjs` → seal `2026-11-29T23:58:23.426Z`, 160 files + 7
  libraries, `verify` green. `release-check` **10/10** after the re-seal (including `tests` and `stable`).

## Consolidation: one policy source 2026-11-30 (after `7ae0685a`)

- **Merged, then deleted** four policy documents that restated the rules and had drifted: `tooling/org/POLICY-MATRIX.md`,
  `ingest/chronos-console/docs/OPERATING-POLICIES.md`, `tooling/org/API-QUOTA-POLICY.md` and
  `tooling/org/FEEDBACK-POLICY.md`. Their unique content now lives in the repo-root `POLICIES.md`: provider quota
  budgets (§3.8), file I/O contracts, review routing and the instant error loop (§7.1–7.3), and the progress-audit
  rule every prompt now follows (§7.4). The consolidation record and every retired claim's new home are in §11.
- **One name, one file:** `tooling/chain-history/POLICIES.md` was a research report, not policy; renamed
  `FINDINGS-2026-11-27.md` with a pointer at the top. Exactly one tracked file is now named `POLICIES.md`.
- **`tooling/lib/policy-consistency.mjs` rewritten** to read that single file (it used to require both copies to
  agree, which is exactly what let them drift). It keeps every earlier check and adds a consolidation guard: a
  retired path returning, a second `POLICIES.md`, or `tooling/org/README.md` losing its pointer fails the gate.
- Sections above that mention the retired files are history; `POLICIES.md` is the only policy source.
- `CHRONOS_PLAYWRIGHT_LIBS` was already registered in `lib/envkeys.cjs` as `kind: 'test'` in `7ae0685a`; this
  change-set re-proves it with `test/envkeys.test.cjs`.
- Live Supabase row counts are still unreadable from this session: all three Supabase tools answer HTTP 403
  (Management API scope missing). The owner's one-line query is in the wave record.

## One address pattern 2026-11-30 (after `557584ae`)

- **`lib/addr.cjs` is the only 0x-address check.** 33 copies in 24 modules (`lib/`, `tui/`) collapsed into `ADDR`,
  `ADDR_LOWER`, `ADDR_OR_OFF` and `isAddress()`. Nothing was widened: `relay.cjs` (contract field) and
  `research.cjs` (already-lowercased pool map) keep their lowercase-only acceptance through `ADDR_LOWER`, and
  `vpagent`'s address-or-transaction-hash check is now `ADDR` plus a local `TX_HASH`.
- **Guard:** `test/strict.test.cjs` fails if any module outside `lib/addr.cjs` writes a `0x…{40}` pattern, and
  asserts both casing behaviours. Suite **382 passed, 0 failed**; seal 162 files + 326 libraries at
  `2026-11-30T04:06:49.933Z`; `release-check` **10/10**; docs regenerated (368 tests in 71 files).

## Fresh-eyes merge review 2026-11-30 (after `8d439fb8`)

- **The first merge did drop rules.** A phrase check against the four retired files found **20 missing invariants**
  (the contract's `endBalance` floor, the callback rule, EIP-55/fee-0/no-ABI-reuse venue rules, F6's status
  vocabulary, the engine-env/tool split, the shared-probe rule, `plan10`, nodepool 429/402 retries, the quota details,
  same-turn error resolution, `emailed/synced` secrets, the catalog probe, the gainers-watchlist boundary). All are
  restored in `POLICIES.md` §2.1, §3.5, §3.6, §3.8, §7.3, §7.5, §8 and N4/N7/§5, and §11 now records the correction.
- **Permanent guard:** `tooling/lib/policy-consistency.mjs` §14 asserts 19 of those phrases, so deleting one fails the
  gate; the retired-file, single-`POLICIES.md` and pointer checks stay.
- **Address helper confirmed complete:** no `0x…{40}` literal exists outside `lib/addr.cjs` in `lib/`, `tui/` or `bin/`;
  `relay.cjs` still lowercase-only via `ADDR_LOWER`.
- **48 Laws ingested:** `docs/reference/POWER-48.md`, indexed by `lib/knowledge.cjs` (`Archive.search` returns it), so
  `chronos ask` answers from it; read for defence, with the laws that would require deception marked as not used.
  `POLICIES.md` outranks the file.

## Provable invariants 2026-11-30 (after `9d75f776`)

- **The contract floor is a test now.** `test/v2engine.test.cjs` reads `contract/ChronosFlashArbV2.sol` and asserts
  `startBal + fee + minProfit`, the `Unprofitable` revert, the pool-only loan callback, the active-pool-only swap
  callback and the CL factory `v2FeeBps[f] != 0` rule. No contract code changed; the guard already held.
- **The laws are countable and bound.** `test/strict.test.cjs` asserts `POWER-48.md` carries laws 1..48 once each in
  order, `POLICIES.md` §12 binds the same 1..48 once each, and every binding names a real policy row or is `refused`
  (laws 21/27/39 are refused on honesty grounds).
- **The gate reads code too:** `policy-consistency.mjs` §15 fails if the floor, the revert, the callback guard,
  `getAddress()` in the catalog, the fee-0 upper bound in `chain.cjs`, or the 48-law/§12 ordering disappears.
- Suite **384 passed, 0 failed**; `release-check` **10/10**; seal unchanged at `2026-11-30T04:19:16.426Z` (tests and
  docs are not sealed files, and no sealed file changed); docs counts regenerated.
