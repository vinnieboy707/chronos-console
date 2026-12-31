# Honeycomb wave — deep strict-mode audit (2026-11-29)

**Direction (one, fanned to every cell):** audit every gate, log, silent failure and preflight path, leave nothing out;
fix what is code; name what only the owner can do; keep the mainnet profit path moving.

**Wave type:** code wave (read-only audit, one sealed change-set). Cells ran their own slice and reported with the
command output that proves each claim. Elite bar: measured counts name their source; blocked is never called green.

---

## Cell reports

### scout — Arbitrage Scout
**Did:** baseline full suite before any edit, then re-ran after the change-set.
**Proof:** `node bin/chronos.cjs test` → `tests 368 · pass 365 · fail 0 · skipped 3 · 215 s` (baseline, seal
`4e8b15c1…`). Skips are environmental: PM2 not installed, Playwright not installed (2 MetaMask tests).
**Bottleneck:** approvals, not candidates — the scanner still approves 0 routes; last recorded best gross was negative
(≈ −$0.0045). Nothing in the audit changes that, because it is market state, not code.
**Next action:** after the owner signs, `chronos scan` and compare the top route's gross against the $0.05 floor.

### router — Profit Router
**Did:** re-read the leg-selection path end to end (`engine.buildRunParams` → `scan` → `shadow` preflight) for
ordering, fee encoding and allowlist reads; confirmed Camelot is pair-direct (`routerUsable:false`) and Dromos CL is
pool-direct with the tick spacing in the leg fee.
**Proof:** focused suites `v2engine` 11/11 and `engine` 15/15 inside the 47/47 heavy run (autopilot, realcheck,
console, deploy, v2engine).
**Bottleneck:** 3 owner allowlist items unset on chain — `factory:camelot_v2 0x6EcCab…A652 (have: false)`,
`factory:dromos_v3 0x88a60e…C03a (have: false)`, `lookup:dromos_v3 (have: 0)`; `watch-allow` exits 1.
**Next action:** hand `tooling/org/queue/camelot-dromos-allowlist-signing-sheet.md` to the phone (keystore/MetaMask,
3 calls), then `chronos watch-allow` must exit 0.

### risk — Risk Guard
**Did:** re-read the policy gate (`lib/policies.cjs`) against `chronos doctor`.
**Proof:** PROFIT floor $0.05 / 2× gas, SLIP 35 bps, GAS ceiling 0.05 gwei, LIVE auto — all ENFORCED.
**Bottleneck:** `DD` MISSING — `MAX_DAILY_DRAWDOWN_USD` has no value, so live trading has no daily-loss switch.
**Next action (owner only):** `chronos set MAX_DAILY_DRAWDOWN_USD` (catalog suggests 25). This is a money limit; the
assistant does not invent it.

### hunter — Competitor Hunter
**Did:** verified the three protocol mechanics the venue registry depends on against public sources.
**Proof / findings:**
- Camelot V2 fees are **pair- and direction-specific**, not a fixed 30 bps rule
  ([dynamic fees](https://docs.camelot.exchange/protocol/amm-v2/dynamic-directional-fees/)). The scanner measures the
  fee from the pair's own `getAmountOut`, which is exactly why measuring beats a constant — keep it.
- Camelot's router takes a `referrer` argument ([CamelotRouter.sol](https://github.com/CamelotLabs/periphery/blob/main/contracts/CamelotRouter.sol)),
  consistent with staying pair-direct; whether the deployed router accepts a zero referrer is UNCONFIRMED, and the
  pair-direct path means it does not matter.
- Dromos/Ramses CL tick spacing for a pool-direct swap is carried by the pool itself; router paths pack it as
  `tokenIn | int24 spacing | tokenOut` ([ISwapRouter](https://tech.ramses.xyz/contracts/reference/periphery/interfaces/ISwapRouter)).
  Default spacing→fee map: 1→100 ppm, 5→250, 10→500, 50→3000, 100→10000, 200→20000
  ([Ramses fees](https://tech.ramses.xyz/concepts/protocol/fees)).
- Curve coin order confirmed against the two pools in play: `0x49b7…2A8F` = index 0 USDC (native) / index 1 USDT,
  `0x7f90…F353` = index 0 USDC.e / index 1 USDT
  ([factory-stable-ng](https://api.curve.finance/v1/getPools/arbitrum/factory-stable-ng),
  [big pool list](https://api.curve.finance/api/getPools/big/arbitrum)). Fees per pool UNCONFIRMED publicly.
**Bottleneck:** Curve pool fees are state-dependent on StableSwap-NG and are read at quote time, so no code change is
warranted; the coin order in `venues.json` matches the sources exactly.
**Next action:** none; the preflight coin-index check fails closed if a listing drifts.

### auditor — Mainnet Auditor
**Did:** ran every gate that does not need owner keys.
**Proof:**
- `chronos verify` → `✓ integrity: 159 code files + 7 libraries match the seal from 2026-11-29T19:32:32.780Z`
- `chronos docs --check` → `✓ documentation matches the code`
- `chronos session` → seal ok, docs current, 3 secret names set, no secret values shown
- `chronos doctor` → `✓ ready: run chronos` (12/12 parameters; DD missing as above)
**Bottleneck:** release gate has never been re-run since the Curve work; it is the only ungreen gate that this change
touches.
**Next action:** `chronos release-check` after the seal (10/10 required), then `chronos seal`.

### ops — Platform Ops
**Did:** swept runtime logs, services and connections.
**Proof:** no `*.log` exists under the console (engine log is written by the service manager, not in the tree); PM2 is
not installed here so `chronos service` is `skip`, not fail. `chronos connections` (fresh probe):
etherscan `ok` 177 ms, supabase `ok` 1.9 s, github `ok` 64 ms, gmail/uniswap `not-probeable` (OAuth only), alchemy
`unreachable` after 8.0 s (the key's monthly capacity is used up — the probe is honest, the key is the limit).
**Bottleneck:** Alchemy quota, not latency — the engine already fails over to a public node (`ARB_RPC_URL` answers in
56 ms, block 528662983).
**Next action (owner only):** raise the Alchemy plan or add `ARB_RPC_URL_2` from another provider.

### stealth — Strategy OPSEC
**Did:** re-ran the secret boundaries: raw-key refusal, redaction in every helper the new code touches, env names only.
**Proof:** `test/strict.test.cjs` 7/7 (includes `findRawKeys`/`assertNoRawKeys` and the use-strict sweep over
`lib/ bin/ tui/`); `chronos session` prints 3 secret **names**, never values; nothing new writes a value to disk,
a log or a result — `lib/venues.cjs` carries addresses and ids only.
**Bottleneck:** the three `*_WALLET_PRIVATE_KEY` Secrets recorded on 2026-11-28 are still present in the shell
environment; code never reads them and the bin refuses to deploy while they exist, but they should be deleted and the
wallets rotated if they ever left the keystore.
**Next action (owner only):** delete those three Secrets; keep signing in the keystore.

---

## Change-set (one, sealed)

- `lib/venues.cjs` (new): single fail-closed loader for the hand-edited `venues.json` — `mustParseJson` with file name
  and 200-char preview, `{ venues: [...] }` shape enforced, every entry needs an `id`, duplicate ids refused.
- Seven bare `JSON.parse(fs.readFileSync(…venues.json…))` call sites replaced: `tui/research.cjs`, `tui/deploy.cjs`,
  `tui/app.cjs`, `lib/daemon.cjs`, `lib/autopilot.cjs`, `lib/realcheck.cjs` (2), `bin/chronos.cjs`.
- Four remaining promise swallows counted via `noteSuppressed` instead of discarded: mirror webhook, success delegate,
  console service-status refresh, payout sync flush.
- `test/venues.test.cjs` (new, 6 tests): valid load (explicit path and `CHRONOS_VENUES_FILE`), corrupt file named with
  preview, missing file / wrong shape / bad entry / blank id each named, duplicate id refused, no code file may parse
  `venues.json` itself, and the shipped file loads with unique ids.

**Profit-path note:** the engine's own config file can no longer crash the scanner mid-session with a nameless
`SyntaxError`, and a venue entry that silently fails to load is a route the scanner never sees — both are lost-profit
modes, not cosmetic ones.
