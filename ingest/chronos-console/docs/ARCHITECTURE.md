# Architecture

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · **Architecture** · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.17.0**.
<!-- /GENERATED:version -->

## Purpose and limits

Chronos borrows a token with a flash loan, swaps it through a loop of pools, and repays the loan in the same
transaction, keeping any surplus. It runs on **Arbitrum One only (chain 42161)**. It never uses stand-in data in
production: every price, amount, fee and balance it acts on is read from the chain or from your settings. The only
simulations are the ones that decide which route and direction pay, and the shadow test of your contract's exact call.

It is not a general trading platform. Income from your other businesses is recorded in the portal with evidence, not
through the engine.

## Components

```
                ┌──────────────────────── your device (phone / Cloud VM) ───────────────────────┐
  Arbitrum One  │  live.cjs ─ chain.cjs ─ batch.cjs        read-only: pools, quotes, Aave,      │
  RPC + wss ───►│      │                                    oracle prices, Balancer             │
                │      ▼                                                                         │
                │  cycles.cjs  (free price screen, 2-4 leg loops)                                │
                │      ▼                                                                         │
                │  scan.cjs ─ engine.cjs  (real quotes, sizing, guardrails, contract call)        │
                │      ▼                                                                         │
                │  daemon.cjs  (24/7 loop · fast lane · block feed · agents · sync · updates)     │
                │      ├─► shadow.cjs   your contract's exact call, simulated (nothing sent)      │
                │      ├─► mode.cjs     SHADOW ↔ LIVE by your rules                               │
                │      ├─► executor.cjs sends only in LIVE, signed by KMS or key agent           │
                │      ├─► livestate ─► tui/app.cjs (dashboard follows the engine)               │
                │      └─► sync.cjs ──── device-signed ────────────────┐                         │
                └──────────────────────────────────────────────────────┼─────────────────────────┘
                                                                       ▼
                Supabase: functions ingest · decisions · release  ─►  tables (RLS, owner only)
                Firebase: static portal (reads Supabase with your sign-in)
```

- **Discovery** (`lib/live.cjs`, `lib/chain.cjs`, `lib/tokens.cjs`): validates each venue on-chain at startup
  (factory, router and quoter must agree), finds pools with liquidity among Aave's reserves and discovered tokens,
  and caches the pool list. Every scan re-reads pool prices at one pinned block.
- **Cycle finder** (`lib/cycles.cjs`): turns pool prices into marginal rates (an upper bound on any trade through
  that pool) and walks every loop of 2 to `SCAN_MAX_LEGS` legs from each flash-loanable token (4 by default, 5 on a
  v2.1+ contract). Loops that cannot beat the flash fee
  at any size are dropped without a quote. Unreadable prices are never dropped.
- **Scan** (`lib/scan.cjs`, `lib/engine.cjs`): quotes surviving loops for real, flips the best ones (other
  direction, other borrow token), optimises size, measures price impact per leg, applies guardrails, and builds the
  contract call. Produces the profitability indicators.
- **Engine** (`lib/daemon.cjs`): full scan every interval; between scans the fast lane re-checks the closest loops
  and every loop through a pool that just moved. Every new block starts that fast lane at once (no `HOT_SCAN_MS`
  wait), wakes the 250 ms loop pause, and forces a full fresh read of every pool at that block; a timer tick keeps
  `HOT_SCAN_MS`. The block number comes from Arbitrum's free sequencer feed while it speaks; the websocket feeds'
  newHeads (billed per block) is off then and comes back on the moment the sequencer feed is silent for
  `CHRONOS_FEED_SILENT_SEC` or drops.
- **Shadow and live** (`lib/shadow.cjs`, `lib/mode.cjs`, `lib/executor.cjs`): every approved route is simulated as
  your contract's exact call at the scan's block. The engine switches to LIVE only when your promotion rules hold and
  drops back to SHADOW on losses. In LIVE, the executor re-simulates and sends, signed by the configured executor signer:
  an HSM-backed Cloud KMS key, or the encrypted keystore on your phone behind the key agent (`lib/keyagent.cjs`).
- **Company** (`lib/company.cjs`): the VP and seven departments assess real state every cycle; the VP runs verified
  experiments toward profit, delegates, and sends your daily report and the three immediate alerts. See
  [Company](COMPANY.md).
- **Self-healing** (`lib/resolver.cjs`, `lib/remedy.cjs`, `lib/webhook.cjs`, `lib/assist.cjs`): incidents from
  detected problems and error log lines; researched resolutions in order, each verified and never repeated; an AI
  agent limited to allowlisted actions; escalation with steps; crash-loop safe mode; alerts by phone, portal and
  webhook. `chronos assist` is the same knowledge on the command line.
- **Websocket stream** (`lib/blockfeed.cjs`): new blocks and the Swap events of every watched pool, from every
  configured `wss://` url at once; a swap triggers an immediate re-check of every cycle through that pool.
- **Block watcher and shared rate budget** (`lib/blockwatch.cjs`, `lib/ratebudget.cjs`, `config/rate-budget.json`):
  one fresh read at a time per new block, coalescing and FAILED-never-zero, over one shared per-host budget. See the
  section below.
- **Portal** (Supabase + Firebase): engines report heartbeats, opportunities, shadow runs, executions and verified
  balances; you approve agent proposals and devices; releases are distributed only to approved devices.
- **Contract** (`contract/ChronosFlashArb.sol`): your contract, unchanged from your Drive copy. Aave V3
  `flashLoanSimple`, up to 4 legs, owner-only withdraw, operator list, router allowlist, max-loan cap, pause. Not
  externally audited.

## Block trigger, watcher parity and the shared rate budget

Read 2026-12-27 PT against keeper `aave-keeper-base` at `99a6807` and Chronos at `41cebd2e`; refreshed 2026-12-27 19:05 PT against keeper `305b01c` (venue-matrix job).

### What the keeper does

- **Scout is a one-shot reader, not a block listener.** `scripts/liquidation-scout.mjs` reads `eth_blockNumber` once
  (lines 167-169), Multicall3s borrower account data at that pinned head (lines 240, 262-270) and hands rows to
  decisions; a rerun at the same block re-reads nothing (lines 22-25). No socket and no loop.
- **Radar is a one-shot runner too.** `scripts/opportunity-radar.ts` reads committed snapshots plus a small paced live
  host check (lines 1-14, 26); its own report marks "Continuous sub-minute refresh" PARTIAL because it needs a
  scheduled runner outside the chat (line 556). It uses `budgetedFetch` / `sharedRateBudget` from
  `src/rate-budget.ts` (line 26).
- **The keeper's real block watcher** is `scripts/arb-heartbeat.ts --watch-blocks` (around lines 511-563): per chain,
  `client.getBlockNumber()` is polled at that chain's nominal block delay (`nextPollDelayMs`,
  `src/block-heartbeat.ts` 142-146; per-chain profiles at 29-38). Each head goes to
  `BlockHeartbeatGate.acceptBlock` (`src/block-heartbeat.ts` 174-197): one sweep at a time, a duplicate block is
  ignored (185-187), heads that arrive during a sweep coalesce to the newest per chain (189-193), the next sweep
  starts when the running one finishes (216-248); off-chain compute budgets are 60-80 ms on Base/Arbitrum/Solana and
  1000 ms on Ethereum (60-68). `src/triggers.ts` opens `eth_subscribe newHeads` on a websocket (line 905), reconnects
  with backoff 1 s..60 s (872-885), does one Multicall3 `aggregate3` at the head block and records ms; a failed
  multicall reports FAILED, skips the head and is never zero (`docs/TRIGGERS-KEEPER.md` 22-40); crossings wake the
  keeper fast pass through `HotList` (109-120).
- **The keeper's shared rate budget** is `RateBudgetController` (`src/rate-budget.ts` 497): `tryLease` (720) and
  `acquire` (744) check what is left on a host before sending; `recordOutcome` (811) on the first 429 or limit error
  halves the host's rate (829) down to a floor of 0.125 and cools it for `limitErrorBackoffMs` (default 300000 ms,
  **no retry of that call**); a host with no usable documented limit is refused. The table is
  `config/rate-budget.json` (55 hosts, 26 jobs at `305b01c`; the `venue-matrix` job lists 14 host ids — the keeper
  CHANGELOG says 13 — read back 2026-12-27 19:05 PT); each row carries `limitStatus` OK / OPERATOR_BUDGET /
  NOT_CALLED / FAILED, `sourceUrl`, `sourceReadAt`, `headroomPct`, `budgetPerMinute`, `quota` and `callCost`.
  Keeper writes its live snapshot to `state/rate-budget.json` and `jobs/rate-budget/last.json` (`writeRateBudgetRecord`).

### What Chronos did before this change (at `41cebd2e`)

| Area | Keeper | Chronos before |
| --- | --- | --- |
| Block trigger | `newHeads` per head (`src/triggers.ts` 905) plus the heartbeat gate (`src/block-heartbeat.ts` 174-197) | `BlockFeed` `newHeads` (`lib/blockfeed.cjs` 42, 84) and `SeqFeed` blocks/swaps (`lib/seqfeed.cjs`); but the sequencer block only set `blockKick` when `newHeads` was off (`lib/daemon.cjs` old line 541), so a sequencer block with `newHeads` on did not trigger the fast lane |
| Trigger delay | immediate on a head | `FG.due` only checked `now >= nextHot` (`lib/fastgate.cjs` old line 32), so a block waited up to `HOT_SCAN_MS` (3000 ms) after the last fast start, plus the 250 ms loop pause (`lib/daemon.cjs` `nap.sleep(250)`) |
| Price freshness on a block | one Multicall3 at the head block; all read prices are at that block | oracle prices were read at the scan block (`lib/live.cjs` 147-169), but the fast lane called `fastScan(null)` (`lib/daemon.cjs` old line 886) and kept old pool states (`lib/poolstate.cjs` 13-20, 106-124); only a route it would approve forced a full re-read (`freshIfApproved`, `lib/poolstate.cjs` 175) |
| Retry and backoff | failed head = FAILED, skipped; socket reconnects 1 s..60 s; first rate limit backs the host off 300 s, halves its rate, no retry | `apipace` cooled a host on 429 (`lib/apipace.cjs` 9-10, 101); `fan` sent the same request to the next node (`lib/fan.cjs` 3-4); `multichain` cooled a host for Retry-After 1 s..60 s (`lib/multichain.cjs` 9-10); no remaining-quota tracking per host and no shared budget across watchers; blockfeed/seqfeed reconnect 1 s..30 s |

### What Chronos does now

- **`lib/blockwatch.cjs`** (`BlockWatch`): `onBlock` (line 85) starts the fresh read in the same tick (line 103), never
  through a timer; duplicate or older blocks are ignored (90-94); a head during a read is kept as the newest pending
  block (96-100); the result must be for that exact block with prices or it is FAILED and never handed on
  (133-149); fresh prices go to `onFresh` (157-161), the next stage; the first limit error calls
  `budget.recordLimitError` (169-170) and the pass is not retried; the poll fallback (`pollTick`) does nothing while a
  socket is speaking and only reads when none is (`startPolling`, `setSocketUp`).
- **`lib/multiwatch.cjs` (2026-12-30)**: the running watcher layer. One `BlockWatch` per registered EVM chain (`arbitrum`, `base`, `optimism`, `ethereum` in `lib/networks.cjs`) shares one `RateBudget` (`shared: true, autoRenew: true`, shared state file `rate-budget-live/v1`). Each chain's Aave oracle is read from its pool (`ADDRESSES_PROVIDER` → `getPriceOracle`, verified live on all four chains on 2026-12-30); each new block starts one Multicall3 `eth_call` for the WETH and USDC oracle prices at that exact block in the same tick, on the host the budget picks and consumes. Arbitrum blocks are pushed by the engine's websocket and sequencer feeds (`blockWatch.onBlock('arbitrum', n)`); all chains also have `BlockWatch`'s poll fallback (`eth_blockNumber` leased from the same budget). Hosts per chain are table rows in `config/rate-budget.json`; `flashbots-eth` is not used because its public endpoint answers `eth_call` with HTTP 403 (live probe 2026-12-30). The engine state (`watch`) and heartbeat detail (`priceWatchers`) carry per-chain fresh prices, latency, counts, and per-host limit, used, remaining calls, last reset and window reset time. `lib/ratebudget.cjs` `autoRenew` (default false) rolls a host row idle beyond its window in a shared state file; a send path still refuses a stale row loudly. Before this change the daemon only used `BlockWatch.summarize()` on the fast lane's own samples; the earlier bullet below about the `BlockWatch` engine was tested but not wired until `lib/multiwatch.cjs`.
- **`lib/fastgate.cjs`** `due()` (30-34): `blockKick` is due at once; a timer tick still waits `HOT_SCAN_MS`; a swap
  keeps `CHRONOS_FAST_MIN_GAP_MS`.
- **`lib/daemon.cjs`**: `blockTick`/`blockTickAt` (471-472); the websocket feed (524) and the sequencer feed (545)
  both set a block tick on every new block and end the loop pause at once (`nap.wakeIn(0)`); `FG.due` gets `blockKick`
  (869); a block-triggered fast lane reads every pool fresh at that block with `fastScan(blockTriggered ? 'block' : null)`
  (893) — `'block'` is a full-read reason in `lib/poolstate.cjs:108` — then the existing `freshIfApproved` → `act`
  handoff (shadow test, in LIVE the executor); `S.blockLatency` and the log line `block → fresh prices` record the
  block → fresh price sample, and `S.blockLatencyStats = summarize(S.blockLatency)` from `lib/blockwatch.cjs` gives
  its n/p50/p95 summary (895-902).
- **`lib/ratebudget.cjs`** (`RateBudget`) uses the keeper's host table shape; `config/rate-budget.json` is a byte copy
  of the keeper's table at `305b01c` (55 hosts, 26 jobs incl `venue-matrix` with 14 host ids), `CHRONOS_RATE_BUDGET_FILE`
  (lib/envkeys.cjs) can point at the keeper's own table, and `CHRONOS_RATE_BUDGET_STATE_FILE` at the keeper's
  `state/rate-budget.json` so both read and write one budget. The shared live state (default
  `data/rate-budget-state.json`, schema `rate-budget-live/v1`) has one row per host with `limit`, `windowSeconds`,
  `used`, `remaining`, `lastResetAt`, `windowStartedAt`, `windowResetAt`, `rateMultiplier`, `backoffMs`, `blockedUntil`,
  `state` and the keeper snapshot columns (`callsInWindow`, `callsLeftWindow`, `timeToResetSeconds`, `generatedAtUtc/Pt`).
  A lock file and atomic rename write every lease and outcome before the request is sent; the next writer reloads the
  file and sees the consumed quota. `hostIdFor()` parses any URL scheme with an authority (`https`, `http`, `wss`, `ws`),
  so a websocket RPC URL maps to the same host row as its https form and cannot miss the table. `remaining()` reports what is left per host before a send; `_order()` picks the host
  with the most remaining quota (least recently used breaks ties) so load spreads across hosts; `tryLease()` consumes
  the window/unit/minute/quota counters before the request is sent and refuses with no send when none is available;
  `waitForLease()` waits out a finite headroom wait inside `maxWaitMs` (never on a guard refusal), and `BlockWatch`
  waits the same way when the budget allows it. Guard: `tryLease` returns `{ ok: false, guard }` with a `guard` event
  and `assertCanSend` throws `RateBudgetGuardError` for `NO_BUDGET_ROW` (unknown host or missing state row) or
  `STALE_BUDGET` (state `updatedAt` older than the host's `windowSeconds`); `renew()` opens a fresh window explicitly.
  `recordOutcome()` on the first 429 or limit error halves the rate (floor 0.125), cools the host for
  `limitErrorBackoffMs` (default 300000 ms) and doubles the wait on the next limit error on the same host up to
  `maxBackoffMs` (default 3600000 ms), logs `RATE LIMIT` and the next host, and allows no retry; FAILED or limit-less
  rows are refused, never guessed.
- **Coverage:** Arbitrum One, from the websocket `newHeads` feed and/or the Arbitrum sequencer feed. The other chains
  in `lib/networks.cjs` (Ethereum, Base, OP Mainnet, Solana reads) have no block watcher; enabling them needs chain
  hosts and budget rows (listed as remaining).

### Measured latency, block → fresh price

Source: Arbitrum `newHeads` over `wss://arbitrum-one-rpc.publicnode.com` for block arrival; one Multicall3
`aggregate3` to the Aave oracle `0xb56c2F0B653B2e0b10C9b928C8580Ac5Df02C7C7` `getAssetPrice(WETH, USDC)` at that exact
block over the four Arbitrum RPC hosts in the shared rate table (`arbitrum-drpc`, `official-arbitrum`,
`publicnode-arbitrum-one`, `publicnode-arbitrum`; 20% headroom, spread per `lib/ratebudget.cjs`). Measured by
`tools/watch-latency.mjs`, read at **2026-12-27 6:19 PM PT**; no key, no send.

| Phase | Rule | n | Window | p50 | p95 | min | max | mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Before | old `HOT_SCAN_MS` 3000 ms gate + 250 ms loop pause after the first block that set the pending kick, then fresh read at the newest block | 13 | 40 s | 2913 ms | 3025 ms | 142 ms | 3025 ms | 2662 ms |
| After | new block starts the fresh read in the same tick (`lib/blockwatch.cjs`), prices at that block handed to `onFresh` | 104 | 30 s | 25 ms | 71 ms | 17 ms | 958 ms | 41 ms |

In the after window: 111 heads, 108 passes, 107+ handoffs (104 latency samples, 5 heads coalesced during a read), 1
FAILED read (`official-arbitrum` refused a block with `unsupported block number`, marked DOWN for 5 minutes, later
blocks moved to the other hosts), 0 refused, 0 limit errors; budget after the window: `arbitrum-drpc` 3 minute calls
left, `publicnode-arbitrum-one` and `publicnode-arbitrum` 0 left (their 9/minute operator budget spent), so the
table's headroom and remaining-quota checks are live on real hosts. Before window: 1 FAILED read on the same
`official-arbitrum` host, 0 refused. The before number is the wall-clock time old code spends from the block that set
`blockKick` to the fresh read it eventually makes (blocks in between coalesce into that one pass); the old path also
kept pool states, which is not added to that number.

### Proof that a timer fallback fails

- `node --test test/blockwatch.test.cjs`: 16 tests pass, exit 0 (also `test/fastgate.test.cjs` and
  `test/seqheads.test.cjs`).
- Red proof: copy `lib/blockwatch.cjs` and wrap `this._begin(block, at, transport)` in
  `setTimer(() => this._begin(block, at, transport), this.pollEveryMs)` (the watcher falls back to the poll timer instead
  of the block trigger); run `CHRONOS_BLOCKWATCH_FILE=<abs copy> node --test test/blockwatch.test.cjs` → 6 of the 9
  tests present at that commit fail (the file now has 16 tests), first `a new block starts the fresh read in the same
  tick, with no timer` (freshRead not called in the tick), exit 1. The real file exits 0.

### Shared rate budget proof (2026-12-27 19:05 PT)

- `node --test test/blockwatch.test.cjs`: 16 tests pass, exit 0; the shared-state tests write two writers' usage to one
  `rate-budget-live/v1` file, read a keeper snapshot back, prove the no-row/stale guard refuses loudly with no send,
  prove a request past headroom is refused, prove a 429 cools the host, halves its rate and doubles the next wait, and
  prove `waitForLease`/`BlockWatch` wait inside `maxWaitMs` before sending.
- Red headroom proof: copy `lib/ratebudget.cjs` with `allowedCalls` ignoring headroom;
  `CHRONOS_RATEBUDGET_FILE=<copy> node --test --test-name-pattern "past the headroom" test/blockwatch.test.cjs` exits 1
  (`limit 10 with 20% headroom sends 8 calls; a request past the headroom is never sent`); real file exits 0.
- Red backoff proof: copy `lib/ratebudget.cjs` with the 429 branch clearing `blockedUntil`/`rateMultiplier`;
  `CHRONOS_RATEBUDGET_FILE=<copy> node --test --test-name-pattern "after a 429" test/blockwatch.test.cjs` exits 1
  (`no retry while the host is cooling`); real file exits 0.
- Live headroom: `node tools/rate-headroom.mjs` read **2026-12-27 19:04:56 PT** sent one read-only `eth_blockNumber`
  per venue-matrix host through one lease each (14/14 OK, no key, no send, no contract change): headroom kept on every
  host (`eth-drpc`/`base-drpc`/`arbitrum-drpc` 19 of 20 per second left; `tenderly-eth`/`tenderly-base` 3 of 4;
  `flashbots-eth` 159 of 160 per 5 minutes; `blockmachine-base` 47 of 48 request units per minute; `blockreq-base` 7 of
  8 per second; each `publicnode-*`/`official-*` operator-budget host 8 of 9 per minute), rate 1x, state OK, 55 rows in
  the shared state file.

## Venues

<!-- GENERATED:venues -->
| Venue | Kind | Your contract can trade it | Router | Factory |
| --- | --- | --- | --- | --- |
| `uniswap_v4` | v4 | quote only | — | `undefined` |
| `uniswap_v3` | v3 | yes | `0xE592427A0AEce92De3Edee1F18E0157C05861564` | `0x1F98431c8aD98523631AE4a59f267346ea31F984` |
| `pancake_v3` | v3 | yes | `0x1b81D678ffb9C0263b24A97847620C99d213eB14` | `0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865` |
| `sushi_v3` | v3 | yes | `0x8A21F6768C1f8075791D08546Dadf6daA0bE820c` | `0x1af415a1EbA07a4986a52B6f2e7dE7003D82231e` |
| `sushi_v2` | v2 | yes | `0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506` | `0xc35DADB65012eC5796536bD9864eD8773aBc74C4` |
| `camelot_v2` | v2 | yes | `0xc873fEcbd354f5A56E00E710B90EF4201db2448d` | `0x6EcCab422D763aC031210895C81787E87B43A652` |
| `algebra_v1` | algebra | quote only | — | `0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B` |
| `dromos_v3` | dromos | yes | `0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418` | `0x88a60ee77392577c355C0acb2A8d476D5a4EC03a` |
| `ramses_v3` | ramses | quote only | `0x4730e03EB4a58A5e20244062D5f9A99bCf5770a6` | `0xd0019e86edB35E1fedaaB03aED5c3c60f115d28b` |
| `uniswap_v2` | v2 | yes | `0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24` | `0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9` |
| `pancake_v2` | v2 | yes | `0x8cFe327CEc66d1C090Dd72bd0FF11d690C33a2Eb` | `0x02a84c1b3BBD7401a5f7fa98a384EBC70bB5749E` |
| `curve_stable` | curve | yes, through contract v2.3+ (each pool allowlisted) | — (direct pool swaps) | 4 listed pools |

Every venue is checked on-chain at engine start (factory, router and quoter must agree; for Curve, each pool must hold the coins listed for it); one that fails is not used.
<!-- /GENERATED:venues -->

## Trust boundaries

| Boundary | What crosses it | Protection |
| --- | --- | --- |
| Device ↔ RPC / websocket | read calls, signed transactions (LIVE only) | urls are secrets, never logged; chain id 42161 checked on every connection |
| Engine ↔ Cloud KMS | digests to sign | the key never leaves the HSM; the engine holds only its resource name |
| Device ↔ Supabase | allowlisted rows, device-signed | Ed25519 key per device, owner approval, 60 s signature window, allowlisted tables and columns |
| Portal ↔ you | approvals, device decisions, income entries | Supabase sign-in; row-level security makes every table owner-only |
| Release channel ↔ devices | versioned archives | approved devices only; sha256 verified before install; publishing needs a device you allowed to publish |

## Module index

<!-- GENERATED:modules -->
| File | Purpose |
| --- | --- |
| `bin/chronos.cjs` | PURPOSE: Chronos module or file in chronos-console. |
| `lib/accuracy.cjs` | PURPOSE: Accuracy module or file in chronos-console. |
| `lib/actions.cjs` | PURPOSE: Actions module or file in chronos-console. |
| `lib/activate.cjs` | PURPOSE: Activate module or file in chronos-console. |
| `lib/addr.cjs` | PURPOSE: Addr module or file in chronos-console. |
| `lib/agentllm.cjs` | PURPOSE: Agentllm module or file in chronos-console. |
| `lib/agentmodel.cjs` | PURPOSE: Agentmodel module or file in chronos-console. |
| `lib/agents.cjs` | PURPOSE: Agents module or file in chronos-console. |
| `lib/allowwatch.cjs` | PURPOSE: Allowwatch module or file in chronos-console. |
| `lib/apipace.cjs` | PURPOSE: Apipace module or file in chronos-console. |
| `lib/artifactsrc.cjs` | PURPOSE: Artifactsrc module or file in chronos-console. |
| `lib/assist.cjs` | PURPOSE: Assist module or file in chronos-console. |
| `lib/attach.cjs` | PURPOSE: Attach module or file in chronos-console. |
| `lib/audit.cjs` | PURPOSE: Audit module or file in chronos-console. |
| `lib/autopilot.cjs` | PURPOSE: Autopilot module or file in chronos-console. |
| `lib/autoseal.cjs` | PURPOSE: Autoseal module or file in chronos-console. |
| `lib/autoupdate.cjs` | PURPOSE: Autoupdate module or file in chronos-console. |
| `lib/backoff.cjs` | PURPOSE: Backoff module or file in chronos-console. |
| `lib/balances.cjs` | PURPOSE: Balances module or file in chronos-console. |
| `lib/basis.cjs` | PURPOSE: Basis module or file in chronos-console. |
| `lib/batch.cjs` | PURPOSE: Batch module or file in chronos-console. |
| `lib/beat.cjs` | PURPOSE: Beat module or file in chronos-console. |
| `lib/blockfeed.cjs` | PURPOSE: Blockfeed module or file in chronos-console. |
| `lib/blockscout.cjs` | PURPOSE: Blockscout module or file in chronos-console. |
| `lib/blockwatch.cjs` | PURPOSE: Blockwatch module or file in chronos-console. |
| `lib/build.cjs` | PURPOSE: Build module or file in chronos-console. |
| `lib/burst.cjs` | PURPOSE: Burst module or file in chronos-console. |
| `lib/cadence.cjs` | PURPOSE: Cadence module or file in chronos-console. |
| `lib/callmeter.cjs` | PURPOSE: Callmeter module or file in chronos-console. |
| `lib/capabilities.cjs` | PURPOSE: Capabilities module or file in chronos-console. |
| `lib/capability.cjs` | PURPOSE: Capability module or file in chronos-console. |
| `lib/catalog.cjs` | PURPOSE: Catalog module or file in chronos-console. |
| `lib/center.cjs` | PURPOSE: Center module or file in chronos-console. |
| `lib/centerlive.cjs` | PURPOSE: Centerlive module or file in chronos-console. |
| `lib/centerserver.cjs` | PURPOSE: Centerserver module or file in chronos-console. |
| `lib/chain.cjs` | PURPOSE: Chain module or file in chronos-console. |
| `lib/chainsignals.cjs` | PURPOSE: Chainsignals module or file in chronos-console. |
| `lib/cloudpack.cjs` | PURPOSE: Cloudpack module or file in chronos-console. |
| `lib/company.cjs` | PURPOSE: Company module or file in chronos-console. |
| `lib/components.cjs` | PURPOSE: Components module or file in chronos-console. |
| `lib/config.cjs` | PURPOSE: Config module or file in chronos-console. |
| `lib/contractinfo.cjs` | PURPOSE: Contractinfo module or file in chronos-console. |
| `lib/costbreak.cjs` | PURPOSE: Costbreak module or file in chronos-console. |
| `lib/cubudget.cjs` | PURPOSE: Cubudget module or file in chronos-console. |
| `lib/cycles.cjs` | PURPOSE: Cycles module or file in chronos-console. |
| `lib/daemon.cjs` | PURPOSE: Daemon module or file in chronos-console. |
| `lib/daycap.cjs` | PURPOSE: Daycap module or file in chronos-console. |
| `lib/deploy.cjs` | PURPOSE: Deploy module or file in chronos-console. |
| `lib/device.cjs` | PURPOSE: Device module or file in chronos-console. |
| `lib/direction.cjs` | PURPOSE: Direction module or file in chronos-console. |
| `lib/docs.cjs` | PURPOSE: Docs module or file in chronos-console. |
| `lib/drivepull.cjs` | PURPOSE: Drivepull module or file in chronos-console. |
| `lib/dydx.cjs` | PURPOSE: Dydx module or file in chronos-console. |
| `lib/emailreport.cjs` | PURPOSE: Emailreport module or file in chronos-console. |
| `lib/encode.cjs` | PURPOSE: Encode module or file in chronos-console. |
| `lib/engine.cjs` | PURPOSE: Engine module or file in chronos-console. |
| `lib/envfile.cjs` | PURPOSE: Envfile module or file in chronos-console. |
| `lib/envkeys.cjs` | PURPOSE: Envkeys module or file in chronos-console. |
| `lib/envprofile.cjs` | PURPOSE: Envprofile module or file in chronos-console. |
| `lib/etherscan.cjs` | PURPOSE: Etherscan module or file in chronos-console. |
| `lib/execpolicy.cjs` | PURPOSE: Execpolicy module or file in chronos-console. |
| `lib/executor.cjs` | PURPOSE: Executor module or file in chronos-console. |
| `lib/executoraddr.cjs` | PURPOSE: Executoraddr module or file in chronos-console. |
| `lib/explorers.cjs` | PURPOSE: Explorers module or file in chronos-console. |
| `lib/fan.cjs` | PURPOSE: Fan module or file in chronos-console. |
| `lib/fastgate.cjs` | PURPOSE: Fastgate module or file in chronos-console. |
| `lib/fixers.cjs` | PURPOSE: Fixers module or file in chronos-console. |
| `lib/foresight.cjs` | PURPOSE: Foresight module or file in chronos-console. |
| `lib/frontier.cjs` | PURPOSE: Frontier module or file in chronos-console. |
| `lib/gas.cjs` | PURPOSE: Gas module or file in chronos-console. |
| `lib/gatecache.cjs` | PURPOSE: Gatecache module or file in chronos-console. |
| `lib/gates.cjs` | PURPOSE: Gates module or file in chronos-console. |
| `lib/genie.cjs` | PURPOSE: Genie module or file in chronos-console. |
| `lib/geniechat.cjs` | PURPOSE: Geniechat module or file in chronos-console. |
| `lib/genieemail.cjs` | PURPOSE: Genieemail module or file in chronos-console. |
| `lib/geniehistory.cjs` | PURPOSE: Geniehistory module or file in chronos-console. |
| `lib/genievoice.cjs` | PURPOSE: Genievoice module or file in chronos-console. |
| `lib/grants.cjs` | PURPOSE: Grants module or file in chronos-console. |
| `lib/guide.cjs` | PURPOSE: Guide module or file in chronos-console. |
| `lib/handoff.cjs` | PURPOSE: Handoff module or file in chronos-console. |
| `lib/handoffreport.cjs` | PURPOSE: Handoffreport module or file in chronos-console. |
| `lib/health.cjs` | PURPOSE: Health module or file in chronos-console. |
| `lib/history.cjs` | PURPOSE: History module or file in chronos-console. |
| `lib/hive.cjs` | PURPOSE: Hive module or file in chronos-console. |
| `lib/hookurl.cjs` | PURPOSE: Hookurl module or file in chronos-console. |
| `lib/importer.cjs` | PURPOSE: Importer module or file in chronos-console. |
| `lib/inbox.cjs` | PURPOSE: Inbox module or file in chronos-console. |
| `lib/indicators.cjs` | PURPOSE: Indicators module or file in chronos-console. |
| `lib/insights.cjs` | PURPOSE: Insights module or file in chronos-console. |
| `lib/installcheck.cjs` | PURPOSE: Installcheck module or file in chronos-console. |
| `lib/integrity.cjs` | PURPOSE: Integrity module or file in chronos-console. |
| `lib/journal.cjs` | PURPOSE: Journal module or file in chronos-console. |
| `lib/keyagent.cjs` | PURPOSE: Keyagent module or file in chronos-console. |
| `lib/keystore.cjs` | PURPOSE: Keystore module or file in chronos-console. |
| `lib/kms.cjs` | PURPOSE: Kms module or file in chronos-console. |
| `lib/knowledge.cjs` | PURPOSE: Knowledge module or file in chronos-console. |
| `lib/latency.cjs` | PURPOSE: Latency module or file in chronos-console. |
| `lib/lenders.cjs` | PURPOSE: Lenders module or file in chronos-console. |
| `lib/liqpolicy.cjs` | PURPOSE: Liqpolicy module or file in chronos-console. |
| `lib/liquidations.cjs` | PURPOSE: Liquidations module or file in chronos-console. |
| `lib/live.cjs` | PURPOSE: Live module or file in chronos-console. |
| `lib/livePriceGate.cjs` | PURPOSE: Live price gate module or file in chronos-console. |
| `lib/livereport.cjs` | PURPOSE: Livereport module or file in chronos-console. |
| `lib/livestate.cjs` | PURPOSE: Livestate module or file in chronos-console. |
| `lib/llm.cjs` | PURPOSE: Llm module or file in chronos-console. |
| `lib/loginpolicy.cjs` | PURPOSE: Loginpolicy module or file in chronos-console. |
| `lib/logs.cjs` | PURPOSE: Logs module or file in chronos-console. |
| `lib/logwatch.cjs` | PURPOSE: Logwatch module or file in chronos-console. |
| `lib/loop.cjs` | PURPOSE: Loop module or file in chronos-console. |
| `lib/loops.cjs` | PURPOSE: Loops module or file in chronos-console. |
| `lib/milestones.cjs` | PURPOSE: Milestones module or file in chronos-console. |
| `lib/mind.cjs` | PURPOSE: Mind module or file in chronos-console. |
| `lib/mirror.cjs` | PURPOSE: Mirror module or file in chronos-console. |
| `lib/mode.cjs` | PURPOSE: Mode module or file in chronos-console. |
| `lib/money.cjs` | PURPOSE: Money module or file in chronos-console. |
| `lib/moneypolicy.cjs` | PURPOSE: Moneypolicy module or file in chronos-console. |
| `lib/monitor.cjs` | PURPOSE: Monitor module or file in chronos-console. |
| `lib/multichain.cjs` | PURPOSE: Multichain module or file in chronos-console. |
| `lib/multiwatch.cjs` | PURPOSE: Multiwatch module or file in chronos-console. |
| `lib/narrate.cjs` | PURPOSE: Narrate module or file in chronos-console. |
| `lib/networks.cjs` | PURPOSE: Networks module or file in chronos-console. |
| `lib/nodepool.cjs` | PURPOSE: Nodepool module or file in chronos-console. |
| `lib/notify.cjs` | PURPOSE: Notify module or file in chronos-console. |
| `lib/oldblocks.cjs` | PURPOSE: Oldblocks module or file in chronos-console. |
| `lib/oneinch.cjs` | PURPOSE: Oneinch module or file in chronos-console. |
| `lib/pages.cjs` | PURPOSE: Pages module or file in chronos-console. |
| `lib/payout.cjs` | PURPOSE: Payout module or file in chronos-console. |
| `lib/pdfdoc.cjs` | PURPOSE: Pdfdoc module or file in chronos-console. |
| `lib/pgabid.cjs` | PURPOSE: Pgabid module or file in chronos-console. |
| `lib/phone.cjs` | PURPOSE: Phone module or file in chronos-console. |
| `lib/policies.cjs` | PURPOSE: Policies module or file in chronos-console. |
| `lib/poolstate.cjs` | PURPOSE: Poolstate module or file in chronos-console. |
| `lib/profit.cjs` | PURPOSE: Profit module or file in chronos-console. |
| `lib/provenance.cjs` | PURPOSE: Provenance module or file in chronos-console. |
| `lib/providers.cjs` | PURPOSE: Providers module or file in chronos-console. |
| `lib/racetel.cjs` | PURPOSE: Racetel module or file in chronos-console. |
| `lib/ratebudget.cjs` | PURPOSE: Ratebudget module or file in chronos-console. |
| `lib/rawtx.cjs` | PURPOSE: Rawtx module or file in chronos-console. |
| `lib/realcheck.cjs` | PURPOSE: Realcheck module or file in chronos-console. |
| `lib/realized.cjs` | PURPOSE: Realized module or file in chronos-console. |
| `lib/recall.cjs` | PURPOSE: Recall module or file in chronos-console. |
| `lib/record.cjs` | PURPOSE: Record module or file in chronos-console. |
| `lib/registryfix.cjs` | PURPOSE: Registryfix module or file in chronos-console. |
| `lib/rehearse.cjs` | PURPOSE: Rehearse module or file in chronos-console. |
| `lib/relay.cjs` | PURPOSE: Relay module or file in chronos-console. |
| `lib/releasebranch.cjs` | PURPOSE: Releasebranch module or file in chronos-console. |
| `lib/releasegate.cjs` | PURPOSE: Releasegate module or file in chronos-console. |
| `lib/remedy.cjs` | PURPOSE: Remedy module or file in chronos-console. |
| `lib/reporttiers.cjs` | PURPOSE: Reporttiers module or file in chronos-console. |
| `lib/research.cjs` | PURPOSE: Research module or file in chronos-console. |
| `lib/resolver.cjs` | PURPOSE: Resolver module or file in chronos-console. |
| `lib/roles.cjs` | PURPOSE: Roles module or file in chronos-console. |
| `lib/roster.cjs` | PURPOSE: Roster module or file in chronos-console. |
| `lib/safety.cjs` | PURPOSE: Safety module or file in chronos-console. |
| `lib/scan-hardcoded-prices.cjs` | PURPOSE: Scan hardcoded prices module or file in chronos-console. |
| `lib/scan.cjs` | PURPOSE: Scan module or file in chronos-console. |
| `lib/scancost.cjs` | PURPOSE: Scancost module or file in chronos-console. |
| `lib/screen.cjs` | PURPOSE: Screen module or file in chronos-console. |
| `lib/sentinel.cjs` | PURPOSE: Sentinel module or file in chronos-console. |
| `lib/seqfeed.cjs` | PURPOSE: Seqfeed module or file in chronos-console. |
| `lib/seqsubmit.cjs` | PURPOSE: Seqsubmit module or file in chronos-console. |
| `lib/service.cjs` | PURPOSE: Service module or file in chronos-console. |
| `lib/session.cjs` | PURPOSE: Session module or file in chronos-console. |
| `lib/sessioncmd.cjs` | PURPOSE: Sessioncmd module or file in chronos-console. |
| `lib/settingswatch.cjs` | PURPOSE: Settingswatch module or file in chronos-console. |
| `lib/shadow.cjs` | PURPOSE: Shadow module or file in chronos-console. |
| `lib/shipready.cjs` | PURPOSE: Shipready module or file in chronos-console. |
| `lib/sizes.cjs` | PURPOSE: Sizes module or file in chronos-console. |
| `lib/socketPath.cjs` | PURPOSE: Socket path module or file in chronos-console. |
| `lib/solana.cjs` | PURPOSE: Solana module or file in chronos-console. |
| `lib/solpolicy.cjs` | PURPOSE: Solpolicy module or file in chronos-console. |
| `lib/sources.cjs` | PURPOSE: Sources module or file in chronos-console. |
| `lib/spend.cjs` | PURPOSE: Spend module or file in chronos-console. |
| `lib/startup.cjs` | PURPOSE: Startup module or file in chronos-console. |
| `lib/statusreport.cjs` | PURPOSE: Statusreport module or file in chronos-console. |
| `lib/strict.cjs` | PURPOSE: Strict module or file in chronos-console. |
| `lib/study.cjs` | PURPOSE: Study module or file in chronos-console. |
| `lib/success.cjs` | PURPOSE: Success module or file in chronos-console. |
| `lib/sync.cjs` | PURPOSE: Sync module or file in chronos-console. |
| `lib/syntax.cjs` | PURPOSE: Syntax module or file in chronos-console. |
| `lib/system.cjs` | PURPOSE: System module or file in chronos-console. |
| `lib/t0proof.cjs` | PURPOSE: T0proof module or file in chronos-console. |
| `lib/team.cjs` | PURPOSE: Team module or file in chronos-console. |
| `lib/telemetry.cjs` | PURPOSE: Telemetry module or file in chronos-console. |
| `lib/tempo.cjs` | PURPOSE: Tempo module or file in chronos-console. |
| `lib/termuxcheck-real.cjs` | PURPOSE: Termuxcheck real module or file in chronos-console. |
| `lib/termuxcheck.cjs` | PURPOSE: Termuxcheck module or file in chronos-console. |
| `lib/thresholds.cjs` | PURPOSE: Thresholds module or file in chronos-console. |
| `lib/timeline.cjs` | PURPOSE: Timeline module or file in chronos-console. |
| `lib/tokens.cjs` | PURPOSE: Tokens module or file in chronos-console. |
| `lib/uniswapx.cjs` | PURPOSE: Uniswapx module or file in chronos-console. |
| `lib/upgradenotes.cjs` | PURPOSE: Upgradenotes module or file in chronos-console. |
| `lib/v2probe.cjs` | PURPOSE: V2probe module or file in chronos-console. |
| `lib/v3real.cjs` | PURPOSE: V3real module or file in chronos-console. |
| `lib/v4.cjs` | PURPOSE: V4 module or file in chronos-console. |
| `lib/venues.cjs` | PURPOSE: Venues module or file in chronos-console. |
| `lib/vocab.cjs` | PURPOSE: Vocab module or file in chronos-console. |
| `lib/voice.cjs` | PURPOSE: Voice module or file in chronos-console. |
| `lib/vpagent.cjs` | PURPOSE: Vpagent module or file in chronos-console. |
| `lib/vpaudit.cjs` | PURPOSE: Vpaudit module or file in chronos-console. |
| `lib/walletbalances.cjs` | PURPOSE: Walletbalances module or file in chronos-console. |
| `lib/walletbridge.cjs` | PURPOSE: Walletbridge module or file in chronos-console. |
| `lib/watchdog.cjs` | PURPOSE: Watchdog module or file in chronos-console. |
| `lib/webhook.cjs` | PURPOSE: Webhook module or file in chronos-console. |
| `tui/ansi.cjs` | PURPOSE: Ansi module or file in chronos-console. |
| `tui/app.cjs` | PURPOSE: App module or file in chronos-console. |
| `tui/assist.cjs` | PURPOSE: Assist module or file in chronos-console. |
| `tui/deploy.cjs` | PURPOSE: Deploy module or file in chronos-console. |
| `tui/executorkey.cjs` | PURPOSE: Executorkey module or file in chronos-console. |
| `tui/hd.cjs` | PURPOSE: Hd module or file in chronos-console. |
| `tui/keys.cjs` | PURPOSE: Keys module or file in chronos-console. |
| `tui/liquidations.cjs` | PURPOSE: Liquidations module or file in chronos-console. |
| `tui/mainnet.cjs` | PURPOSE: Mainnet module or file in chronos-console. |
| `tui/narrate.cjs` | PURPOSE: Narrate module or file in chronos-console. |
| `tui/owner.cjs` | PURPOSE: Owner module or file in chronos-console. |
| `tui/payout.cjs` | PURPOSE: Payout module or file in chronos-console. |
| `tui/prompt.cjs` | PURPOSE: Prompt module or file in chronos-console. |
| `tui/research.cjs` | PURPOSE: Research module or file in chronos-console. |
| `tui/setup.cjs` | PURPOSE: Setup module or file in chronos-console. |
| `tui/study.cjs` | PURPOSE: Study module or file in chronos-console. |
| `tui/tune.cjs` | PURPOSE: Tune module or file in chronos-console. |
| `tui/uniswapx.cjs` | PURPOSE: Uniswapx module or file in chronos-console. |
| `tui/widgets.cjs` | PURPOSE: Widgets module or file in chronos-console. |
| `go.sh` | PURPOSE: Chronos in one command, on any device you approve. |
| `install.sh` | PURPOSE: Chronos console installer for Termux (also works on Linux/macOS). Offline: the one runtime library (ethers and. |
| `cloud/gcp-setup.sh` | PURPOSE: Chronos on Google Cloud in one script. Run it in Google Cloud Shell (shell.cloud.google.com), which is already. |
| `scan.cjs` | PURPOSE: Scan module or file in chronos-console. |
| `measure.cjs` | PURPOSE: Measure module or file in chronos-console. |
| `registry_audit.cjs` | PURPOSE: Registry audit module or file in chronos-console. |
| `calibrate_gas.cjs` | PURPOSE: Calibrate gas module or file in chronos-console. |
<!-- /GENERATED:modules -->

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · **Architecture** · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
