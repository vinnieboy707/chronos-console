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
| `bin/chronos.cjs` | chronos — one command for the whole console. |
| `lib/accuracy.cjs` | accuracy.cjs — R8 accuracy and persistence, in one place. |
| `lib/actions.cjs` | Things only you can do, with exact steps. Where the console can see the result itself it checks automatically; |
| `lib/activate.cjs` | ACTIVATE — the domino ramp: the ordered activation of the code that already exists, one domino at a time. Each domino |
| `lib/addr.cjs` | The one 0x-address pattern. This module exists because 22 files each carried their own copy, which is how a rule |
| `lib/agentllm.cjs` | AI diagnosis of a new engine problem through OpenRouter. Read-only by design: it returns an explanation and a |
| `lib/agentmodel.cjs` | Which OpenRouter model the AI agent uses. CHRONOS_AGENT_MODEL if you set one; otherwise the newest Claude Sonnet |
| `lib/agents.cjs` | Agents that run inside the engine. What each may do on its own, and what waits for you: |
| `lib/allowwatch.cjs` | Allowlist watcher (read-only, never sends): what your deployed contract allows versus what your |
| `lib/apipace.cjs` | Central API pacer: compress + batch + offset all outbound third-party calls so no |
| `lib/artifactsrc.cjs` | Is a compiled contract artifact a build of the source file it names? A contract source can change on a machine that |
| `lib/assist.cjs` | chronos assist: a help agent you can run at any time. It checks this device and its engine, maps what it finds to |
| `lib/attach.cjs` | The attached arbitrage contract: read-only state from the chain, never a transaction and never a change. |
| `lib/audit.cjs` | Registry audit as a function: is each pool in src/registry.ts the exchange, pair and fee tier it claims? |
| `lib/autopilot.cjs` | chronos autopilot: does every step that does not need you, in order, checks each one, and ends with a report |
| `lib/autoseal.cjs` | Staggered change-set publisher: seal → gate (cached when inputs are unchanged) → commit TRACKED changes only. |
| `lib/autoupdate.cjs` | Automatic updates on the phone. When your release service has a newer release (published only by a device you |
| `lib/backoff.cjs` | Capped exponential backoff with jitter, for the engine's retry loops: the start-up connection, the heartbeat writer |
| `lib/balances.cjs` | Balances, shown only when they are verified by a second, independent source: |
| `lib/basis.cjs` | Cross-system basis: what a dYdX v4 perpetual is priced at against Arbitrum spot. |
| `lib/batch.cjs` | Read-only call batching. Many eth_calls are packed into one Multicall3.aggregate3 eth_call, so a scan costs a |
| `lib/beat.cjs` | The engine's heartbeat: one row in public.heartbeats at boot, before the seal check and the config load, and one at |
| `lib/blockfeed.cjs` | Live block feed over websockets. Every wss:// url you set is connected at once; whichever announces a new block |
| `lib/blockscout.cjs` | Blockscout: an index of Arbitrum One that Chronos does not run and your node providers do not feed, so it is the |
| `lib/blockwatch.cjs` | Block-triggered fresh price watcher: a new block starts a fresh read at that exact block at once and hands the |
| `lib/build.cjs` | chronos build: the archive a device installs, made from the sealed sources. |
| `lib/burst.cjs` | Simulation-only flash-loan burst: N flash-loan attempts (each simulated by eth_call) of execute(...) on one route. |
| `lib/cadence.cjs` | The real gap between scans and, when a gap is long, what the engine was waiting on or failing at in between — read-only from the log it wrote, never a send and never a guess. |
| `lib/callmeter.cjs` | CALL METER: how many external calls this process really makes, per provider host. RPC posts come from lib/chain.cjs |
| `lib/capabilities.cjs` | What each key unlocks. "built here" = the console uses it now. Otherwise the key makes your own services |
| `lib/capability.cjs` | Can this codebase use the contract it deploys? |
| `lib/catalog.cjs` | Every key and setting the setup screen knows about: what it is for, whether it is secret, how it is checked. |
| `lib/center.cjs` | Command center telemetry: ONE snapshot for four views — readiness (page 1), heartbeat (page 2), deploy plan (page 5) |
| `lib/centerlive.cjs` | Where the command center gets its numbers: the same files the CLI already writes, read-only. |
| `lib/centerserver.cjs` | The command center's only network surface: read-only HTTP, loopback by default and another address only when the |
| `lib/chain.cjs` | Read-only chain access. Nothing in this file can sign or send a transaction. |
| `lib/chainsignals.cjs` | Chain signals: what successful flash-loan arbitrage on Arbitrum One has in common, measured from real transactions |
| `lib/cloudpack.cjs` | chronos cloud-pack: the settings file for the Google Cloud engine. It carries your scanner settings, limits and |
| `lib/company.cjs` | The company: AI departments that report to a VP, who reports to you (the owner). |
| `lib/components.cjs` | COMPONENTS — one alphabetical index of everything Chronos talks to outside itself: chain nodes and public endpoints, |
| `lib/config.cjs` | Loads .env (read-only, never printed) and validates every number the scanner uses. |
| `lib/contractinfo.cjs` | Which contract is deployed at your address, read from the chain: v1 (ChronosFlashArb: Aave + routers) or v2 |
| `lib/costbreak.cjs` | Where a route's cost actually goes, in bps of the trade size. The scan used to print a flash-loan column that is |
| `lib/cubudget.cjs` | A month of provider capacity, spent on purpose. One full scan is roughly 69k Alchemy CU (2,662 calls at 26 CU), so a |
| `lib/cycles.cjs` | Cycle finder. Pure math on pool state read from the chain at the scan's block: no network, no clock, no randomness. |
| `lib/daemon.cjs` | chronos daemon: the 24/7 engine. Scans on a fixed interval, keeps the measurement session, verifies realized |
| `lib/daycap.cjs` | DAY CAP — a per-host limit on calls a UTC day to the data APIs that publish a daily allowance but are not chain nodes. |
| `lib/deploy.cjs` | chronos deploy: puts YOUR ChronosFlashArb on Arbitrum One and sets it up for the engine, from this phone. |
| `lib/device.cjs` | This device's identity and your private releases. Node built-ins only: it also runs on a brand-new device before |
| `lib/direction.cjs` | Which way prices are moving, measured. For every pair the scanner prices (the median across its pools, each block it |
| `lib/docs.cjs` | Documentation that cannot drift from the code. Reference sections of the docs are GENERATED from the code itself |
| `lib/drivepull.cjs` | Pulls ONLY env-style files from your Google Drive onto this phone, using the rclone "gdrive:" remote your own |
| `lib/dydx.cjs` | dYdX v4 market data, read-only, from the public indexer at indexer.dydx.trade. |
| `lib/emailreport.cjs` | The daily report as an email (2.9.12): a professional HTML page that reads well in Gmail, Outlook and phone mail |
| `lib/encode.cjs` | The leg encoder: a route and a lender become the one call ChronosFlashArbV3.execute(...) takes. |
| `lib/engine.cjs` | Pure math + decision logic. No network, no clock, no randomness: everything here is unit-tested. |
| `lib/envfile.cjs` | Safe .env editing. Keeps every line, comment and order you already have; changes only the keys you set. |
| `lib/envkeys.cjs` | Every environment variable the code reads that is NOT one of your settings (those are in lib/catalog.cjs, the |
| `lib/envprofile.cjs` | ENV PROFILE — every name `chronos set` accepts, sorted into what it buys for a mainnet run, in the order the money |
| `lib/etherscan.cjs` | Etherscan API V2 on Arbitrum One (chainid 42161), with your ETHERSCAN_API_KEY: a second independent witness of the |
| `lib/execpolicy.cjs` | Execution policy: every limit the live executor and the automatic shadow ↔ live switch obey. Values come from |
| `lib/executor.cjs` | Live executor. Sends ChronosFlashArb.execute(...) only when, at that moment: |
| `lib/executoraddr.cjs` | Which address signs a trade. It is the one in .env, or this device's executor keystore (its address is public: it is |
| `lib/explorers.cjs` | EXPLORERS: every block explorer Chronos can ask, per chain, behind one reader that falls back when one refuses. |
| `lib/fan.cjs` | Burst mode (2.9.13): every read a scan makes is spread over all your nodes at once, as fast as they answer. |
| `lib/fastgate.cjs` | The fast lane's start gate, out of the daemon loop so it can be tested on its own. |
| `lib/fixers.cjs` | Automatic fixes for the checklist. Every fix keeps a backup and checks its own result; if anything is uncertain |
| `lib/foresight.cjs` | Foresight: every prompt is handled 10 steps ahead, truthfully, easily, fast, with |
| `lib/frontier.cjs` | Frontier: the pools the scanner cannot value, priced from their own contracts. |
| `lib/gas.cjs` | The gas specialist. On Arbitrum gas is paid in ETH only (no other token can pay it), and a flash loan needs no |
| `lib/gatecache.cjs` | A gate step's passing verdict may be reused ONLY while every input it reads is byte-identical to the run that |
| `lib/gates.cjs` | Two gates and one signal, from the flash-loan study (docs/EDGE-EVIDENCE.md). |
| `lib/genie.cjs` | The brain's front door: every section of Chronos in one read-only briefing, with the next real actions — what the |
| `lib/geniechat.cjs` | Genie's voice: a conversation over the same facts as `chronos genie` — grounded, varied, and honest about what it cannot do. |
| `lib/genieemail.cjs` | The genie's letter to you: one enterprise-formatted email (inline styles only, tables, no scripts, no images, no |
| `lib/geniehistory.cjs` | Genie's memory: every exchange kept in a tamper-evident journal on this device (data/genie/memory.jsonl, one |
| `lib/genievoice.cjs` | Genie's speaking voice: a sex and an accent you choose once, saved in your .env, applied to the speech engine that |
| `lib/grants.cjs` | What server/schema.sql promises about privileges and what the deployed database actually does: every table and every |
| `lib/guide.cjs` | GUIDE — the step-by-step walkthrough. Every step is derived from the same state the gates read (the env profile, the |
| `lib/handoff.cjs` | The executor hand-off between your engines. The cloud engine holds the Cloud KMS HSM key; it derives its address |
| `lib/handoffreport.cjs` | Files a handoff note in the Supabase reports table (kind 'handoff'). Read-only-safe: it reads one markdown file, |
| `lib/health.cjs` | "Fail loudly until running smoothly": every problem the console can see, in one list. |
| `lib/history.cjs` | Scan history with a per-install HMAC on every line, so nothing typed or pasted into the file by hand can show up |
| `lib/hive.cjs` | The Honeycomb: Chronos as a mesh of hexagonal cells instead of one monolith. Every cell has one duty, one health |
| `lib/hookurl.cjs` | Where alerts go when you have not set a webhook of your own: your Supabase project's `alerts` function (the same |
| `lib/importer.cjs` | Finds API keys already sitting in env-style files on this device (your workspace, Drive-synced folders, |
| `lib/inbox.cjs` | INBOX — a notification email arrives; this turns it into one action card: what it is, why it matters, where each link |
| `lib/indicators.cjs` | The VP's indicators: 40 success and 32 failure (from 50 + 50, with every duplicate removed: see DUPLICATES), every one |
| `lib/insights.cjs` | Path to profit, measured: the routes that came closest in a scan, each with its whole cost breakdown and the one |
| `lib/installcheck.cjs` | One question, asked by the release gate and by anyone testing the install path: does the archive a device downloads |
| `lib/integrity.cjs` | Tamper / accident protection for the console's own code. |
| `lib/journal.cjs` | THE RECEIPTS JOURNAL — every scan, every quoted candidate and every trade, one append-only line at a time, each line |
| `lib/keyagent.cjs` | The key agent (2.9.11): signs trades on this phone with your executor key, so the engine can trade 24/7 without a |
| `lib/keystore.cjs` | Persistence without plaintext. Two encrypted files, both unlocked by a passphrase only you know: |
| `lib/kms.cjs` | Executor signer backed by Google Cloud KMS. The key is an HSM-protected secp256k1 key (Cloud KMS supports that |
| `lib/knowledge.cjs` | The VP's documentation archive: every Chronos document (README, CHANGELOG, docs/*.md, docs/reference/*.md: the |
| `lib/latency.cjs` | chronos latency — how fast this device reaches the chain, read-only (speed pack). It measures, from where it runs: |
| `lib/lenders.cjs` | The flash lenders ChronosFlashArbV4 4.2.0 can borrow from, as one table the scanner sizes against |
| `lib/liqpolicy.cjs` | LIQPOLICY — the contested-liquidation policy: every parameter and its bounds, the arithmetic of a bid, and the honest |
| `lib/liquidations.cjs` | chronos liquidations (2.9.18): a read-only measurement of Aave V3 liquidations on Arbitrum One and Base, before |
| `lib/live.cjs` | Glue between the chain and the engine. Read-only: nothing here can sign or send. |
| `lib/livePriceGate.cjs` | Live price gate (Arbitrum One): before a scan decides anything, are the prices it is about to use live, fresh and sane? |
| `lib/livereport.cjs` | THE LIVE REPORT — one read-only answer to "is it alive": heartbeat age (cloud engine row in public.heartbeats), |
| `lib/livestate.cjs` | The background engine publishes its state here; the dashboard follows it. Every write is HMAC-signed with the |
| `lib/llm.cjs` | The VP's AI brain: every AI key you set, used in turn, each one the fallback of the others. |
| `lib/loginpolicy.cjs` | LOGIN POLICY — who may sign in to this tool: exactly one owner email, and a device row in public.devices that says |
| `lib/logs.cjs` | Every log this device writes, in one place — and read. Before this, six of the eight were write-only: `chronos ask` |
| `lib/logwatch.cjs` | §15 of POLICIES.md, in code: every 30 minutes an agent reads the engine's narration, its incidents, the daemon's |
| `lib/loop.cjs` | PROJECT LOOP — the engine's side of server/migrations/2026-12-14-project-loop.sql. Every heartbeat the engine writes |
| `lib/loops.cjs` | LOOPS — the closed-loop registry: every artifact this repository produces, the consumer that reads it, the checker |
| `lib/milestones.cjs` | The road to cash, driven by the VP. Eight milestones in order (each is the version it unlocks in the version map, |
| `lib/mind.cjs` | The VP's honeycomb mind-state: what the company knows right now, one cell per topic (a blocker, a route, a pool, a |
| `lib/mirror.cjs` | Every failure, mirrored. When a route fails, the price gap that made it lose points the other way: the same pools in |
| `lib/mode.cjs` | Automatic shadow ↔ live switching. SHADOW simulates every approved opportunity with your contract's exact call. |
| `lib/money.cjs` | The money view: are we making money, what is stopping it right now, how to fix that, and how long it should take. |
| `lib/moneypolicy.cjs` | Real money, in writing: the handling rules this stack enforces, every way it can earn (with the maths and the |
| `lib/monitor.cjs` | MONITOR — the AI watch over every table the engine writes. It reads rows, turns them into findings, and applies an |
| `lib/multichain.cjs` | Multichain read and quote: every chain in lib/networks.cjs (Ethereum, Arbitrum One, Base, OP Mainnet) is read from |
| `lib/multiwatch.cjs` | Multi-chain price watcher: one BlockWatch (lib/blockwatch.cjs) per registered EVM chain in lib/networks.cjs, all |
| `lib/narrate.cjs` | Live commentary (2.9.17): the engine explains what it is doing, in plain words, as it happens, and `chronos narrate` |
| `lib/networks.cjs` | The chains this console knows, and what it can honestly say about each. |
| `lib/nodepool.cjs` | Every Arbitrum node you set works, staggered. Each scan goes to the node with the most room that is free right now: |
| `lib/notify.cjs` | Alerts that reach you without the dashboard open: an Android notification (Termux:API) and/or your webhook |
| `lib/oldblocks.cjs` | What old blocks teach, stated as things that can be implemented and checked. |
| `lib/oneinch.cjs` | 1inch as a slow-loop helper only: the routable-source diff against venues.json and the fee-on-transfer token list, |
| `lib/pages.cjs` | PAGES — every page and screen this product has, discovered from the files that define them, plus the enterprise page |
| `lib/payout.cjs` | chronos payout: moves the profit your contract holds to your wallets, Policy T1 applied. |
| `lib/pdfdoc.cjs` | PDFDOC — the report layout engine: A4 pages, real Helvetica metrics, a cover, a contents page with real page numbers, |
| `lib/pgabid.cjs` | PGA-aware priority-fee bid (speed pack). Off by default: EXEC_PGA_BID=on. |
| `lib/phone.cjs` | `chronos phone`: keeps the engine running on an Android phone, checked and fixed in one go. |
| `lib/policies.cjs` | Your policy baseline (POLICIES_AND_PROCEDURES_FLASHLOAN_ARB.md, POLICY_P0.md) as live checks. |
| `lib/poolstate.cjs` | POOL STATES: the fast lane re-reads only pools whose Swap/Sync logs moved, and keeps the last-read state of the rest. |
| `lib/profit.cjs` | "Running smoothly" means profiting. This is the path from where you are to verified on-chain profit. |
| `lib/provenance.cjs` | Where the deployed ChronosFlashArbV2 came from: compile the shipped artifact's own source with the pinned compiler |
| `lib/providers.cjs` | What each node provider can do for Chronos, from its own documentation (sources below, checked 2026-11-25), so the |
| `lib/racetel.cjs` | Race telemetry: one JSON line per sent trade, written when it settles, to data/race.jsonl. |
| `lib/ratebudget.cjs` | One shared rate budget for every Chronos watcher, same host table shape as the keeper's config/rate-budget.json |
| `lib/rawtx.cjs` | Read a signed transaction's bytes without a library: Keccak-256 (the hash Ethereum uses) and the RLP envelope of an |
| `lib/realcheck.cjs` | The real counterpart of every stand-in in the test suite. The tests use local stand-ins (a local chain, test |
| `lib/realized.cjs` | Realized profit, from receipts only. A transaction counts when it is confirmed (status 1) and YOUR ChronosFlashArb |
| `lib/recall.cjs` | Genie's photographic memory: every record this device already holds is ingested verbatim — field by field, chunked |
| `lib/record.cjs` | Reads your on-chain record (data/verified_mainnet_actions.json). Only entries with a real tx hash count as transactions. |
| `lib/registryfix.cjs` | chronos registry-fix: repair the entries the audit flags, using addresses the chain itself supplied, and refuse to |
| `lib/rehearse.cjs` | chronos rehearse — the install and the upgrade a device performs, run on this machine with no chain and no phone. |
| `lib/relay.cjs` | The price-move relay: one node's log stream serves every engine. |
| `lib/releasebranch.cjs` | The default branch must not fall behind the version being released. The gate reads the version in the default |
| `lib/releasegate.cjs` | The release gate: every version passes ALL of these before it can be packaged. `chronos release-check` is the gate |
| `lib/remedy.cjs` | Pre-coded resolutions for every known problem. Each one is either AUTOMATIC (safe and reversible: the engine does it |
| `lib/reporttiers.cjs` | REPORT TIERS — four documents from one set of measured facts, each written for a different reader and a different |
| `lib/research.cjs` | chronos research: what the arbitrage that actually lands on Arbitrum One looks like (flash loans and own-capital |
| `lib/resolver.cjs` | Incident resolver: every problem the engine detects, or an error line in its log, opens an INCIDENT. The resolver |
| `lib/roles.cjs` | Device roles: one primary (your laptop) does the heavy work, the others stand by. |
| `lib/roster.cjs` | The roster: every honeycomb cell and every standing agent, in one list, with what each is FOR, what it may do, the |
| `lib/safety.cjs` | Safety helpers used everywhere text from outside reaches the screen or a log. |
| `lib/scan-hardcoded-prices.cjs` | Lists hardcoded USD price constants in a source tree, so no release or trade decision quietly runs on one. |
| `lib/scan.cjs` | Orchestration: find every cycle the pools' own prices allow, flip the best ones (other direction, other borrow |
| `lib/scancost.cjs` | What one scan really costs the scanning node (RPC requests = `posts`, logical calls, quotes), measured by the last |
| `lib/screen.cjs` | Multi-size screening: the sizes every route is screened at, the rule that calls a route dead, and the tally the scan |
| `lib/sentinel.cjs` | SENTINEL — the review that runs when nothing else is happening. It is not a daemon and does not pretend to be one: |
| `lib/seqfeed.cjs` | Arbitrum's own sequencer feed: a free websocket that broadcasts every transaction the sequencer orders, before the |
| `lib/seqsubmit.cjs` | Direct submission to Arbitrum One's sequencer (speed pack). Off by default: EXEC_SEQUENCER_SUBMIT=on adds ONE more |
| `lib/service.cjs` | Runs the engine as a background service with PM2 (which you already use), starts it again at phone boot with |
| `lib/session.cjs` | Counts opportunity EPISODES across scans: a route that stays approved for several scans is one opportunity, not many. |
| `lib/sessioncmd.cjs` | `chronos session`: the every-session hygiene pass. Fully read-only: nothing is sent, signed, spent or |
| `lib/settingswatch.cjs` | One workspace on every device (sync/workspace-sync.sh): when your .env changes because you edited it on another |
| `lib/shadow.cjs` | Shadow test: your contract's exact call against real chain state, with nothing sent. |
| `lib/shipready.cjs` | SHIP READY — VOCABULARY.md §26. `ready` is a claim about a release, not a feeling about the tree: every shipped file |
| `lib/sizes.cjs` | chronos study --sizes: where the money sits by trade size, read offline from this device's own receipts journal |
| `lib/socketPath.cjs` | A short, owner-only Unix socket path for the key agent (the fix for "listen EINVAL" on agent.sock, first in 2.9.20). |
| `lib/solana.cjs` | Solana, read-only: the net of a SOL/USDC or SOL/USDT round trip across two venues, after the fees it can measure. |
| `lib/solpolicy.cjs` | The policy a Solana route must pass before anyone may act on it, and the measurement each number comes from. |
| `lib/sources.cjs` | SOURCES — the registry of outside material this console has actually read, and the audit that says what each claim |
| `lib/spend.cjs` | The daily spending cap you approved: one ledger for every cost that a profit does not pay back, per UTC day. |
| `lib/startup.cjs` | The engine's start-up connection loop (lib/daemon.cjs): a dead node or no network is retried, never fatal. Each |
| `lib/statusreport.cjs` | STATUS REPORT — the full-disclosure document: where the code is, what it achieved, how complete each part is, what it |
| `lib/strict.cjs` | Strict-mode safety net: every silent failure class gets one fail-closed helper. |
| `lib/study.cjs` | chronos study (2.9.19 cell K): a read-only historical study of the arbitrage that landed on Arbitrum One, through |
| `lib/success.cjs` | Building on success, with the same care as handling failure. Every cycle the VP spends one pass on problems |
| `lib/sync.cjs` | Engine -> Supabase sync. One-way, signed, and never in the way of trading: a failure here is logged and |
| `lib/syntax.cjs` | SYNTAX — one implementation of "every shipped file parses". The release gate, the trigger script and the shipReady |
| `lib/system.cjs` | Real system inventory: RPC nodes from your .env (names only, never URLs), PM2 services, capabilities. |
| `lib/t0proof.cjs` | T0 SWEEP — tooling/lib/tiers.mjs calls its T0 files "money and chain": a defect in one of them can move money, sign |
| `lib/team.cjs` | The VP's standing team: eight stationary specialists, one per angle, designed by the VP's charter. Every VP cycle |
| `lib/telemetry.cjs` | TELEMETRY — one append-only record of every credential the console uses, every report it writes and every activation |
| `lib/tempo.cjs` | Tempo: the engine works harder exactly when there is something to win, and eases off when there is not. |
| `lib/termuxcheck-real.cjs` | The real counterpart of test/termuxcheck.test.cjs: runs the real commands on a real Termux phone and prints what is missing for |
| `lib/termuxcheck.cjs` | The 24/7 phone check: reads (never changes) every condition the Chronos engine needs to stay up 24/7 on an Android |
| `lib/thresholds.cjs` | GO thresholds and scan interval from .env (interval: TUI_REFRESH_SEC, else MEASURE_INTERVAL_SEC, else 20 s). |
| `lib/timeline.cjs` | TIMELINE — the order of operations, written twice and proved once. |
| `lib/tokens.cjs` | Token discovery: which tokens to look for pools between, beyond Aave's own reserves. |
| `lib/uniswapx.cjs` | chronos uniswapx (unreleased): a READ-ONLY measurement of whether filling UniswapX orders on Arbitrum One would pay |
| `lib/upgradenotes.cjs` | Upgrade notes (2.15.0): one line each for a setting whose MEANING changed while your value stayed in your .env. |
| `lib/v2probe.cjs` | Contract v2's real-protocol probe (source: the contract project's test/ForkProbe.sol). Sent as ONE eth_call with no |
| `lib/v3real.cjs` | Real counterparts (chronos verify-real) of the contract v3 3.3.0 and FlashLiquidatorV2 stand-ins in |
| `lib/v4.cjs` | Uniswap V4 on Arbitrum One, read-only. A V4 pool is not an address: every pool lives inside one PoolManager |
| `lib/venues.cjs` | One fail-closed loader for venues.json, the file the owner edits by hand. |
| `lib/vocab.cjs` | The words your database accepts (its CHECK constraints). The engine only sends these: agents.event() maps a severity |
| `lib/voice.cjs` | The voice for chronos narrate (2.9.17): the text-to-speech already on your device, free and offline-capable. |
| `lib/vpagent.cjs` | The VP's analyst: an AI agent (lib/llm.cjs: every AI key in turn) that works a question to a decision with real |
| `lib/vpaudit.cjs` | The VP's audit after every task it completes (a setting applied or verified, a delegation done, a milestone gained or |
| `lib/walletbalances.cjs` | chronos balances: read-only. ETH and the main tokens held by your owner wallet, your executor, your contract (and |
| `lib/walletbridge.cjs` | MetaMask (or any browser wallet) as your owner wallet, without your private key ever leaving the wallet. |
| `lib/watchdog.cjs` | The hang watchdog. The engine's main loop calls beat() on every pass. A separate thread (worker_threads) watches |
| `lib/webhook.cjs` | Alert webhook: incidents, resolution attempts, verifications and escalations are POSTed as JSON to the https url you |
| `tui/ansi.cjs` | Minimal ANSI toolkit: colour (truecolor with 256-colour fallback), width-safe truncation and padding. |
| `tui/app.cjs` | Chronos console: a full-screen terminal dashboard over the read-only scanner. |
| `tui/assist.cjs` | `chronos assist ["question"]`: the help agent on the command line. Checks this device and its engine, lists every |
| `tui/deploy.cjs` | `chronos deploy` screen. All reads are live; every transaction is listed with its gas estimate and worst-case cost |
| `tui/executorkey.cjs` | `chronos executor import \| unlock \| lock \| status` (2.9.11): your own operator key signs trades on this phone. |
| `tui/hd.cjs` | High-resolution terminal graphics for the dashboard: braille charts (2×4 dots per character, so a 40×8 chart has |
| `tui/keys.cjs` | `chronos keys`: every wallet address and key Chronos uses, in one sitting, in order. Each is typed (secrets hidden), |
| `tui/liquidations.cjs` | chronos liquidations [days] [--arbitrum\|--base]: the read-only measurement in lib/liquidations.cjs, printed in |
| `tui/mainnet.cjs` | `chronos mainnet`: every remaining step to trade on Arbitrum One, in order, from this phone or computer. Safe to run again: it |
| `tui/narrate.cjs` | chronos narrate (2.9.17): reads the engine's live commentary aloud, as it happens. |
| `tui/owner.cjs` | The owner wallet for an action you start (deploy, venue settings, operator, payouts): MetaMask when you ask for it |
| `tui/payout.cjs` | `chronos payout`: profit in your contract → T1 reserve + payout wallet. See lib/payout.cjs for the rules. |
| `tui/prompt.cjs` | Small interactive prompts for the setup screens: arrow-key menus, masked secret entry, validated input. |
| `tui/research.cjs` | `chronos research [hours]`: the flash-loan arbitrage that actually landed on Arbitrum One recently, read through your |
| `tui/setup.cjs` | chronos setup — guided, interactive setup in the terminal. |
| `tui/study.cjs` | chronos study --winners [--days 30] [--windows 24] [--window-blocks 240] [--budget 20000] [--resume]: the read-only historical |
| `tui/tune.cjs` | chronos tune small-trades \| undo (2.9.19): research change #1 (2026-11-26), as one decision you approve. |
| `tui/uniswapx.cjs` | chronos uniswapx [--days 7] [--pages 5] [--history-only]: the read-only UniswapX fill measurement in |
| `tui/widgets.cjs` | Dashboard building blocks: boxes, tables, bars, money and status chips drawn with the shared ANSI theme. |
| `go.sh` | Chronos in one command, on any device you approve: |
| `install.sh` | Chronos console installer for Termux (also works on Linux/macOS). Offline: the one runtime library (ethers and |
| `cloud/gcp-setup.sh` | Chronos on Google Cloud in one script. Run it in Google Cloud Shell (shell.cloud.google.com), which is already |
| `scan.cjs` | One read-only scan: real on-chain quotes, real Aave premium, real oracle prices. Sends nothing. |
| `measure.cjs` | Measurement run: scan for a fixed window, count distinct opportunity episodes (one per cycle), print GO / NO-GO. |
| `registry_audit.cjs` | Checks every pool in your src/registry.ts against the chain: is it really the exchange, pair and fee tier it claims? |
| `calibrate_gas.cjs` | Turns your real confirmed transactions into measured gas numbers. Usage: node calibrate_gas.cjs 0xHASH [0xHASH ...] |
<!-- /GENERATED:modules -->

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · **Architecture** · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
