## Unreleased — factory discovery guard

**Rate-budget host lookup and alert-channel names cover every scheme and channel the engine uses (2026-12-30).** `lib/ratebudget.cjs` `hostIdFor()` parsed only `http(s)://` URLs, so a websocket RPC URL (`wss://eth.drpc.org/`, `ws://host`) or a URL with another scheme missed the host table, returned no row and made `assertCanSend`/`remaining`/`tryLease` refuse a configured host. The check now accepts any scheme with an authority (`^[a-z][a-z0-9+.-]*://`) and parses the host from it, so `https://host`, `wss://host`, `wss://host/` and `ws://host` all map to the same host row. `test/blockwatch.test.cjs` adds a regression test (red against an http(s)-only copy exit 1, green exit 0). `lib/reporttiers.cjs` report delivery now resolves the same channels the engine uses: an explicit `opts.webhook`, else `CHRONOS_WEBHOOK_URL`, else `CHRONOS_ALERT_WEBHOOK_URL`, else the default project alerts function through `lib/hookurl.cjs` (`opts.webhook: null` still means no webhook), and its message names both URL settings; `test/reporttiers.test.cjs` proves delivery uses `CHRONOS_ALERT_WEBHOOK_URL` when `CHRONOS_WEBHOOK_URL` is empty (red before the fix, green after). `tooling/lib/check-env.mjs` advisory tier now lists `CHRONOS_WEBHOOK_URL` beside `CHRONOS_ALERT_WEBHOOK_URL` and its secret, and `tooling/test/standards-gates.test.cjs` guards that row. Other URL parsers in the repo (`lib/callmeter.cjs`, `lib/daycap.cjs`, `lib/apipace.cjs`, `lib/multichain.cjs`, `lib/multiwatch.cjs`, `lib/providers.cjs`) already use `new URL` or explicitly handle `wss`/`ws`; `lib/system.cjs` HTTP node probes, `lib/burst.cjs` HTTP burst transport and `lib/config.cjs` HTTP scan node selection correctly refuse websocket URLs because they make HTTP calls. No money moved and no key was read.

**No hardcoded USDC price in `chronos burst` (2026-12-30).** `lib/burst.cjs` carried `USDC_PRICE8 = 100000000n`, a hardcoded $1 price that failed the release gate's hardcoded-prices scan (0 required in production code). The burst now reads the USDC USD price from the same Aave oracle as WETH (`getAssetPrice(USDC)`) and passes that `usdcPrice8` into the amount, minimum-profit floor and profit conversion; a missing price is refused, never guessed. The CLI test's mock oracle returns $1 for USDC and the WETH price for WETH. Test stand-ins for `burst` and `multiwatch` are registered with real counterparts in `test/counterparts.json`, and the fastgate wiring test follows the Arbitrum block number passed to the watcher. Lint, typecheck, focused tests (39 pass), the price scan (0 production hits) and the plan check exit 0.

**Multi-chain price watchers on one shared rate budget (2026-12-30).** The tested `BlockWatch` and `RateBudget` modules were not wired into the running engine: `lib/daemon.cjs` only called `BlockWatch.summarize()` on the fast lane's own samples. New `lib/multiwatch.cjs` now starts one `BlockWatch` per registered EVM chain (`arbitrum`, `base`, `optimism`, `ethereum` from `lib/networks.cjs`) over one shared `RateBudget` (shared state file, `autoRenew: true`). Each chain's oracle is read from its Aave pool (`ADDRESSES_PROVIDER` → `getPriceOracle`), never guessed; every new block starts one Multicall3 `eth_call` at that exact block for the WETH and USDC prices, in the same tick, using the host chosen by the shared budget. Arbitrum blocks are pushed from the existing websocket and sequencer feeds; every chain also has the poll fallback (`eth_blockNumber` through the same budget). Every host's documented limit, remaining calls, reset time, cooldown and rate multiplier are tracked in that one budget and published in the engine state (`watch`) and heartbeat detail (`priceWatchers`); a 429/limit error cools the host once and the pass is not retried, and a host with no headroom is skipped or waited for within `maxWaitMs`. `lib/ratebudget.cjs` gains `autoRenew` (default false): with a shared live state file a watcher host idle beyond its own window is rolled as an expired window instead of staying `STALE_BUDGET`; a send path still refuses stale state loudly. `lib/daemon.cjs` creates the watchers when the engine is running, stops them on a clean exit, and hands a fresh Arbitrum read with no feed kick to the fast lane. Tests `test/multiwatch.test.cjs` (4 tests): red proofs exit 1 — old `lib/daemon.cjs` fails the wiring test, old `lib/ratebudget.cjs` fails the `autoRenew` test, a copy limited to one chain fails the coverage test — and the real files pass exit 0. Live read 2026-12-30 00:46:09 PT through the new module and a temporary shared budget: all four chains fresh, Arbitrum block 538001181 in 103 ms (host `arbitrum-drpc`), Base block 77149985 in 91 ms (`base-drpc`), Optimism block 161510797 in 117 ms (`publicnode-optimism`), Ethereum block 26742009 in 103 ms (`eth-drpc`), zero limit errors, zero failed reads, no host blocked; the shared budget showed used and remaining calls and reset times per host with headroom kept (e.g. `arbitrum-drpc` 25 calls/s limit, 19 left with 20% headroom). `flashbots-eth` is left out of the watcher host list because a live probe showed its public endpoint answers `eth_call` with HTTP 403. Lint errors in `lib/blockwatch.cjs`, `tools/watch-latency.mjs` and two chain-history evidence scripts are cleared; lint and typecheck exit 0.

**Start-up self-repair: the watchdog covers start-up, and a recovered crash names its cause (2026-12-30).** The hang watchdog used to start only just before the main loop, so a start-up that hung while connecting or discovering pools was never ended and restarted. `lib/daemon.cjs` now starts the watchdog once, before `startWithBackoff`: each start-up `init` attempt gets the bounded `INIT_GRACE_SEC` grace and clears it with a beat in `finally`, every wait tick during a retry beats the watchdog, and the later duplicate `watchdog.start()` is gone (the main loop still beats each pass). On a clean start after 1–3 unclean starts in 10 minutes, the engine logs `recovered after a crash restart` with the recorded cause, and its start notice says `Chronos engine running after a crash` with up to 120 characters of the cause; at 4 unclean starts in 10 minutes the existing SHADOW-held alert still fires. Tests `test/selfrepair.test.cjs` (2 tests): red against the old `lib/daemon.cjs` exit 1 (both fail), green exit 0 after the fix; a single `watchdog.start()` before start-up, start-up grace and wait-tick beats, and the recovery log and notice are pinned.

**Engine crash guard: one owner, closed connections ignored, crash cause recorded (2026-12-30).** The engine process installed three global error guards: a generic one at the top of `bin/chronos.cjs`, one in `lib/daemon.cjs`, and the daemon's own guard that filters benign closed websocket connections (`lib/safety.cjs` `benignNetworkError`) and records the crash cause (`lib/remedy.cjs` `onCrash`). Node runs listeners in order and the first guard called `process.exit(1)`, so the later two never ran: a connection closed during a feed reconnect crashed the engine at once, and `data/live/starts.json` never got the cause. Live proof from Supabase, read 2026-12-30 00:11 PT: `chronos-engine@localhost-H8S8` v2.15.0 sat at mode BOOT, pass 0, phase boot from 2026-12-30 01:32:45 UTC with the database watchdog `down` since 01:50 UTC; cloud engine `chronos-engine@supabase-cloud` v2.17.0 was fresh (52 s, pass 3658, block 537992791). `lib/strict.cjs` `installGlobalGuards` now keeps one guard per process (a second call replaces the first) and accepts `benign(err)` and `onFatal(err, origin)`: an ignored closed-connection error is logged and the engine keeps running; any other uncaught error or unhandled rejection records its cause through `onFatal` and exits 1 for PM2 to restart. `lib/daemon.cjs` no longer installs its own guard; the daemon case in `bin/chronos.cjs` installs the one guard before requiring the daemon. Tests `test/crashguard.test.cjs` (3 tests): red against the old guard exit 1 (all 3 fail), green exit 0 after the fix; a benign rejection leaves the process alive and never calls `onFatal`, a real rejection records its message and exits 1, and the wiring test guards against a second guard or a duplicate `uncaughtException` listener.

**Simulation-only flash-loan burst (`chronos burst`, 2026-12-28).** `lib/burst.cjs` runs N flash-loan attempts (default and cap 100), each simulated by one `eth_call` of `ChronosFlashArbV2.execute(...)` on the best route in the newest `public.cloud_scans` row (or `--route from>to`), and prints the hit rate. The output, report and docs call each one a flash-loan attempt (simulated by `eth_call`), not an `eth_call` attempt. Each attempt is one `eth_call` whose call object carries only `from`, `to` and `data`; the sender is the public on-chain operator address as the `eth_call` `from` field, so no key is read, no transaction is built and no gas is spent. The module refuses any signer, key, wallet or send option, and refuses attempts above 100. A call the contract lets pass its own `minProfit` floor check is a hit; a decoded revert is a miss, with `Unprofitable(endBalance, required)` giving the exact shortfall; a transport failure climbs the retry ladder (1 s, 3 s) and, still failing, stops the burst as a FAILED read, never counted as a miss or a zero. Before any attempt a read-only preflight checks chain id 42161, contract code, not paused, `operators(from)`, `maxLoan` and `allowedRouters` for both leg routers. Live read 2026-12-28 10:16:11 PT (18:16:11 UTC): newest cloud scan 18:16:00 UTC block 537514847, best route `uniswap_v3>sushi_v3`, $200 USDC, blocks 537514891 → 537514974, gas 0.020072 gwei, ETH $1540.97, floor $0.05; 100 of 100 flash-loan attempts ran, 0 hits, 100 misses (`Unprofitable(199783008, 200150000)` on every attempt: shortfall $0.366992), hit rate 0.00%, 0 read failures, $0 spent (hypothetical gas for the 100 misses $2.7837). Report: `reports/BURST-2026-12-28.md`. Tests `test/burst.test.cjs` (13 tests, green, including a CLI end-to-end run over a mock JSON-RPC node that counts 3 execute eth_calls and 0 send methods). Read-only: no key read, no send, no contract change.

**Shared rate budget state with the keeper, stale/no-row guard and growing 429 backoff (2026-12-27).** `lib/ratebudget.cjs` now reads and writes one shared live budget file (default `data/rate-budget-state.json`; `CHRONOS_RATE_BUDGET_STATE_FILE` can point at the keeper repo `state/rate-budget.json`) in the keeper's `rate-budget-live/v1` shape, with one row per host carrying `limit`, `windowSeconds`, `used`, `remaining`, `lastResetAt`, `windowStartedAt`, `windowResetAt`, `rateMultiplier`, `backoffMs`, `blockedUntil` and state, plus the keeper snapshot columns; a lock file and atomic rename write each lease and outcome before the request is sent, so another writer reads the consumed quota. The host table `config/rate-budget.json` is recopied byte-for-byte from keeper `305b01c` (55 hosts, 26 jobs; the new `venue-matrix` job lists 14 host ids while the keeper CHANGELOG calls it 13), read back 2026-12-27 19:05 PT (table source read 2026-12-26 16:12 PST). The guard refuses loudly with `rate budget GUARD:` (event kind `guard`; `assertCanSend` throws `RateBudgetGuardError`) when a caller has no budget row or when the shared state is stale beyond its host window; `renew()` opens a fresh window explicitly and the send path never silently refreshes stale state. A caller with no headroom waits within `maxWaitMs` (`waitForLease`, and `BlockWatch` when the budget allows) or moves to another host. On a 429/limit error the host's rate is halved (floor 0.125), it cools for `limitErrorBackoffMs`, and the wait doubles on the next limit error on the same host up to `maxBackoffMs` (default 3600000 ms); no retry of that pass. `tools/rate-headroom.mjs` prints live headroom per host with PT read time: read 2026-12-27 19:04:56 PT, 14/14 venue-matrix hosts OK, one read-only `eth_blockNumber` each, headroom kept (e.g. `eth-drpc` 19 of 20 left, `flashbots-eth` 159 of 160, operator-budget hosts 8 of 9, `tenderly-*` 3 of 4), 55 state rows. Tests `test/blockwatch.test.cjs` (16 tests, exit 0) include two red proofs: headroom ignored in a `lib/ratebudget.cjs` copy fails "past the headroom" exit 1 then real file exit 0; 429 backoff skipped fails "after a 429" exit 1 then real file exit 0. Read-only: no key, no send, no contract change.

**Watcher parity with the keeper and one shared rate budget (2026-12-27).** A new block on Arbitrum One now starts the fast lane at once and reads fresh prices at that block, with no `HOT_SCAN_MS` delay on top of the block: `lib/fastgate.cjs` `due()` returns true on `blockKick` (timer ticks still wait `HOT_SCAN_MS`, swaps keep `CHRONOS_FAST_MIN_GAP_MS`); `lib/daemon.cjs` marks a block tick on every new block from the websocket `newHeads` feed and from the Arbitrum sequencer feed (sequencer blocks now count even when `newHeads` is on), wakes the 250 ms loop pause with `nap.wakeIn(0)`, forces a full fresh pool read (`full: 'block'`, `lib/poolstate.cjs` re-reads every pool) on a   block trigger, hands the result to the existing `freshIfApproved` → `act` (shadow/executor) stage, and records
  `S.blockLatency` with the log line `block → fresh prices` plus `S.blockLatencyStats` from `lib/blockwatch.cjs`
  `summarize`. New `lib/blockwatch.cjs` is the tested watcher engine: a new block calls the fresh read in the same tick, a duplicate or older block is ignored, heads during a read coalesce to the newest block, a price for another block or no prices is FAILED and never handed on or reused, and the poll timer only reads while no socket is speaking. New `lib/ratebudget.cjs` is one shared budget in the keeper's `config/rate-budget.json` shape (byte copy at `ingest/chronos-console/config/rate-budget.json`; `CHRONOS_RATE_BUDGET_FILE` can point at the keeper's file): remaining calls/units/quota per host are checked and consumed before a request is sent, the host with most remaining quota takes each call (least recently used breaks ties), a FAILED or limit-less row is refused, and the first rate limit error (429 or limit message) cools that host for `limitErrorBackoffMs` (default 300000 ms), halves its rate (floor 0.125), logs `RATE LIMIT`, and does not retry the pass. `tools/watch-latency.mjs` measures block → fresh Aave oracle prices (WETH and USDC through Multicall3 at the block) over Arbitrum `newHeads`: before (old `HOT_SCAN_MS` gate) n=13 in 40 s, p50 2913 ms, p95 3025 ms, mean 2662 ms; after n=104 in 30 s, p50 25 ms, p95 71 ms, mean 41 ms, 104 handoffs, 0 refused (read at 2026-12-27 6:19 PM PT; before/after loose windows 40 s and 30 s). Tests `test/blockwatch.test.cjs` (9 tests, green exit 0) and the red proof: a copy of `lib/blockwatch.cjs` whose block trigger is wrapped in `setTimer(..., pollEveryMs)` fails 6 of 9 tests (the same-tick block-trigger test first), exit 1; `test/fastgate.test.cjs` and `test/seqheads.test.cjs` updated and green. Read-only: no key read, no send, no contract change.

**One-shot live report (`chronos report --json`).** `lib/livereport.cjs` answers "is it alive" in one read-only shot: heartbeat age from the cloud engine row `chronos-engine@supabase-cloud` in `public.heartbeats`, open positions from `public.chain_positions`, gas (Arbitrum One `eth_gasPrice` and the gas-wallet ETH balance), the release mirror tag from the newest `public.releases` version, and the live send gate (mode, sends flag, paused, gas ceiling, executor, policy). Every field names its source and read time; a failed read is `FAILED` (null plus the reason), never zero, and the command exits 1 when the engine is not alive or any read failed. The Supabase key is sent only in request headers and never printed. `chronos verify-real live-report` is its real counterpart.

**Open to every chain, attached arbitrage contract (2026-12-27).** `lib/networks.cjs` now registers four chains — Ethereum mainnet (new: Aave V3, Balancer V2, Uniswap V3, Morpho Blue, WETH, USDC and QuoterV2, with PublicNode and dRPC public fallbacks), Arbitrum One, Base and OP Mainnet — and every chain carries its own USDC and Uniswap V3 QuoterV2 address plus its quote size. OP Mainnet gets its measured public endpoint. `lib/multichain.cjs` reads every chain from that registry: chain id, code at every registered contract, and a real 0.01 WETH → USDC (0.05%) quote through the chain's own QuoterV2 (`eth_call`, never sent). Public hosts are paced at 500 ms per host (headroom) from `lib/components.cjs` GAPS, and the first HTTP 429 (or JSON-RPC limit error) backs that host off for Retry-After or 1 s (up to 60 s) while the read moves to the next endpoint; later reads skip a cooled host. A failed read or quote returns `FAILED` with the reason and null values, never zero. `chronos chains --verify` reads, verifies and quotes all four chains and reads the attached contract (exit 1 on any FAILED); `chronos chains --json` prints the same. `lib/attach.cjs` attaches the arbitrage executor only — `ChronosFlashArbV2` (RouteExecutor) `0x31837899Aa8e17a5EF802A17e86149216545D076` on Arbitrum One — and `chronos attach` reads its code size, owner, paused, pendingOwner, MAX_LEGS, lenders, maxLoan and allowlist live and read-only. The Base address `0xb157626af1AFC4438222895540Fad665D97C807d` answers `oracle()`, `pool()`, `router()` and `minProfitBps()`: it is the FlashLiquidator, so it is recorded as refused and not attached; `readOne` also refuses any liquidator-shaped address even if listed. `site/index.html` shows the four chain quotes and the attached contract state read at block 537,247,220. Tests `test/multichain.test.cjs` and `test/attach.test.cjs` cover every chain, the 429 backoff, the FAILED-never-zero rule, the liquidator refusal and failed contract reads. No key, no transaction, no contract change.

**Receipts journal: one writer at a time, and old executions imported.** Every journal write (the daemon executor's sent/settled trade rows and a one-off scan's scan/quote rows) takes an exclusive lock file `data/journal.lock` around the tail read and the append. A lock older than 30 s is removed with a loud stderr line; a fresh lock that cannot be taken within 15 s is a loud error that names the lock file, the holder pid and its start time, and no row is written. `test/journallock.test.cjs` starts the daemon trade writer and the one-off scan writer as two Node processes on one journal: on the unlocked code it fails with `hash chain broken: sequence jumps`, and with the lock every row lands once, numbered 1..N, with the chain intact. `chronos journal import [file]` reads `data/executions.jsonl` in full: every non-empty line becomes one `trade` / `sent` row in file order, duplicate tx hashes stay separate rows, and every original field is kept verbatim under `imported.fields` while the known fields are also mapped to the journal columns. A missing file, an unreadable line, a key or URL in a field, an empty file or a second import fails loudly and writes nothing.

**Cloud engine loop (24/7 with every device off).** `server/functions/cloud-engine/` is a Supabase Edge Function that runs one bounded, read-only pass on Arbitrum One: chain head at one pinned block, contract owner and paused, Aave V3 flash premium and ETH price, real QuoterV2 quotes for USDC -> WETH -> USDC across `uniswap_v3`, `pancake_v3` and `sushi_v3`, each route priced after premium and gas, then writes `public.heartbeats` (`chronos-engine@supabase-cloud`, mode `SHADOW`, `sends: false`), `public.cloud_scans` and every positive-net route to `public.opportunities` (plus the project-loop heartbeat event). A failed chain read or a tick with no quote writes no heartbeat. `server/migrations/2026-12-27-cloud-engine.sql` schedules `chronos-cloud-engine` every minute through pg_net with the scheduler key read from Supabase Vault (`chronos_cloud_key`), and schedules `chronos-cloud-watch` every 5 minutes: the watchdog fails when the schedule is missing, the heartbeat is older than 300 s or a BOOT row, or the newest scan is older than 300 s, writes a critical `reports` row and posts to ntfy `chenzo-keeper-7f3a91bd` (repeat every 15 minutes, one recovery alert). `tools/cloudloop-setup.mjs` stores the key in Vault and as the cloud-engine function secret; `tools/cloudloop-live.mjs` is the live check (exit 0 pass, 1 fail) and writes `data/cloud_heartbeat.json` for `chronos center`. `chronos center` shows a Cloud loop card and a cloud heartbeat readiness check that fails when the row is stale or BOOT and is not run when no read exists. No key is held on the chain, nothing is signed and no transaction is sent. `test/cloudloop.test.cjs` covers the pass, the migration guards and the center page read.

**Command center page.** `deploy/centerapp/build.mjs` copies the read-only `chronos center` page (`web/center/`) plus a `chronos center --json` snapshot into a static folder (`index.html`, `app.js`, `style.css`, `api/telemetry`) with relative paths, and refuses a snapshot that looks like it holds a secret. It is published on GitHub Pages from `vinnieboy707/chronos-docs` as `app/`: `https://vinnieboy707.github.io/chronos-docs/app/`. Read-only: no key, no POST route, no signing; the numbers are the snapshot written at build time. No transaction is sent.

`lib/chain.cjs` `discoverMarkets` now sends pair lookups only to V2 and V3 factories. Algebra, Dromos and Ramses pools come from their listed pools; Curve and V4 have no factory here. A factory-less Algebra venue no longer sends `undefined` as the multicall target and crashes discovery with `invalid address`. The seal matches the change. No transaction is sent.

**Test harness fixes.** `test/goapi.test.cjs` starts bash with `--norc --noprofile`, so a machine shell banner cannot change the captured output. `test/highrisk3.test.cjs` uses an empty temporary PATH for the no-PM2 check, so a globally installed PM2 in Node's own bin folder cannot defeat it. `test/mutatecheck.test.cjs` makes a copied sealed file writable before mutating the copy.

**Keeper-parity gates.** Seven gates from the `aave-keeper-base` standard are added to the repo tooling, offline and key-free: stats and version consistency (`tooling/lib/stats-gate.mjs`, baseline `tooling/lib/stats-baseline.json`), known-errors ledger (`tooling/lib/known-errors.mjs`, `docs/KNOWN-ERRORS.md`), money plan (`tooling/lib/money-plan.mjs`, `docs/MONEY-PLAN.md`), webhook routing (`tooling/lib/webhook-routing.mjs`, `tooling/lib/webhook-routing.json`, `docs/WEBHOOK-ROUTING.md`), rate budget (`tooling/lib/rate-budget.mjs`, `tooling/lib/rate-budget.json`, `docs/RATE-BUDGET.md`), proof register (`tooling/lib/proof-register.mjs`, `tooling/lib/proof-register.json`, `docs/PROOF-REGISTER.md`) and self-maintain (`tooling/lib/self-maintain.mjs`). Each has a fixture test in `tooling/test/standards-gates.test.cjs` that breaks its guarded thing and proves exit 1, then restores it and proves exit 0. They run at `node tooling/triggers.mjs run commit`, in `npm run standards` and in `npm run verify`. The stats gate caught two stale `2.9.80` labels (`POLICIES.md` title and `site/index.html`) against the real `package.json` version `2.17.0`; both are corrected. No transaction is sent and no key is read.

## 2.17.0 — 2026-12-19T17:15:00Z (2.16.0 plus the 2.15.0 work: race speed, the 2.10 line's commands, the oracle retry, 2.10.1 compatibility)
2.17.0 is 2.16.0 with the work of the 2.15.0 pull request added on top. The 2.15.0 pull request was never merged; main moved on to 2.16.0 (loan sizing) in the meantime, so the same work arrives now as 2.17.0. Loan sizing is exactly 2.16.0's (see 2.16.0 below). The sections below marked Unreleased were already in 2.16.0's code and ship with this version. From now on there is one Chronos line: the separate 2.10 line is no longer published. Nothing here sends a transaction, deploys a contract or changes your keys or your .env.

**What you must do.** Nothing before installing. After the install on your phone:
1. If you unlocked the executor key under 2.10.1, run `chronos executor unlock` once. 2.17.0 keeps its key agent in a different place, so it does not use the agent 2.10.1 started; until you unlock, the engine holds trading (it never signs through the old agent). Unlock stops the old agent first (it still holds the key in memory) and starts the new one. `chronos executor status` tells you if an old one is still running.
2. If the installer prints a note about `EXEC_TIP_SHARE_BPS`, read it: see *Bid share* below.

**Faster reaction.** A swap the Arbitrum sequencer feed sees in one of your pools may start a fast re-check `CHRONOS_FAST_MIN_GAP_MS` (default 250, 100 to 60000) after the last one started, instead of waiting for `HOT_SCAN_MS` (3000). The fast re-check uses the in-memory pool states and re-reads only the pools that moved (`lib/poolstate.cjs`), and a route it would approve is still decided on a full read at one new block. A block tick and the timer keep `HOT_SCAN_MS`. Full scans keep their 2000 ms feed gap. The gate lives in `lib/fastgate.cjs`. Every fast re-check is still paid from the fast lane's own share of the month's CU budget (`CHRONOS_FAST_BUDGET_PCT`): swap-started re-checks spend that share sooner, never more of the month, and when it is spent the fast lane pauses as before. No budget or cap was raised.

**Faster send.** The executor reads the latest block, the pending nonce and (once) the chain id at the same time, runs the preflight and the fresh simulation at the same time, and keeps its own address after the first read. It returns as soon as one node accepts the signed bytes, so a scan is no longer held for up to 120 s waiting for a receipt. The one-trade-at-a-time hold stays until the receipt work ends, the bytes are broadcast once and never again, and every guard, the bid, the floor and the raised on-chain minimum are unchanged. The final outcome, its single notification and its portal row now come from the executor's `onSettled`. On a stop, a trade already broadcast gets up to 10 s to settle; it is recorded either way and checked on the next start. A preflight that fails now also costs the one simulation call that ran beside it.

**Race telemetry.** Each sent trade writes one line to `data/race.jsonl` (`lib/racetel.cjs`): time from seeing the swap to sending, the block it was sent at and the block and position it landed in, its bid and its outcome. On a revert, one block read lists up to three earlier transactions in that block as possible rivals; the engine cannot prove which one took the route, and a failed read is recorded as unknown, not as none. Status and the portal show a 24 h summary (medians, landed, reverted, lost to a possible rival). The log adds a `swap → fast re-check N ms` line beside `feed → scan`. Calls before and after were not measured: that needs `chronos calls --json` on the device that runs the engine.

**Oracle read retried (from 2.10.2).** On your phone a WETH scan sometimes failed with "no oracle price" when one read of the Aave oracle failed for a moment. The read is now tried once more at the same block; if it fails twice, the scan stops with "the Aave oracle could not be read" and the fix (check your node), not "no price". A price is never reused from an earlier scan. The live price gate is unchanged and still fails closed.

**New read-only commands (from the 2.10 line).**
- `chronos study --winners`: what share of the arbitrage that wins on Arbitrum One our own pools could reach, read through your Etherscan key, GO / NO-GO. It stops cleanly with a fix when Etherscan briefly throttles your address after invalid-key attempts, when Etherscan says the chain id is missing or unsupported (a Chronos bug: send `chronos assist`), and at this device's Etherscan day cap, which it shares with every other Etherscan caller. Etherscan's limits: https://docs.etherscan.io/rate-limits and https://docs.etherscan.io/common-error-messages.
- `chronos balances`: ETH and main tokens of your owner, executor and contract on Arbitrum One, Base and Ethereum. New optional setting `ETH_RPC_URL` (your Ethereum node; a public one is used without it).
- `chronos research` now reads Uniswap V4 swaps, counts a WETH unwrap as profit kept, and never counts a trade with unknown gas as profitable.

**Phone install (from the 2.10 line).** `go.sh` on Termux installs PM2 and termux-api when they are missing, warns about the Google Play build of Termux, and asks the Termux:API app for the battery state (8 s at most) before saying the app is missing.

**Bid share (`EXEC_TIP_SHARE_BPS`).** Since 2.11.1 this is the share of the trade's gross profit bid as priority fee (default 1000 = 10%), not the share of the surplus above your floor (2.10.x, default 5000). The bid is still cut to the surplus above your floor and to today's gas-loss room. An old value asks for more than before: 5000 asks for half of gross, 8000 for 80%. Where that is more than the surplus above your floor, the bid is cut to the surplus and the trade is then not sent, because it can no longer cover its worst-case gas on-chain (tested with 8000 in `test/execution.test.cjs`). So an old value never loses money, but it stops most trades with a thin surplus. Your value is kept as you set it; after an install from a version before 2.11.1, the installer prints a one-line note (`chronos upgrade-notes`). To use the new default: `chronos set EXEC_TIP_SHARE_BPS 1000`.

**Your 2.10.1 setup keeps working.** Contract v2 (version 2.x) is still read as v2 and gets the v2 call format; the executor keystore 2.10.1 wrote opens unchanged; `MIN_NET_PROFIT_USD`, `PROMOTE_MIN_WINS`, `GO_MIN_USD_PER_DAY`, `SIZE_LADDER_USD` and `SCREEN_SIZE_USD` are read as you set them (`test/compat2101.test.cjs`).

**Tests that can fail.** The planted-bug check now fails on an escaped planted bug (its anchor gone and the bug left in the code), on an anchor that occurs more than once, on a planted bug whose tests already fail without it, and on one that does not parse; the release gate's planted-bugs step fails with it. Four anchors that occurred more than once were made unique. Planted bugs are counted whichever quote style they use. `test/mutate.cjs` holds 2.16.0's planted bugs and 2.15.0's together (no duplicates; every anchor still found once).

**Server functions.** `decisions` and `ingest` in `server/functions` were deployed to your Supabase project on 2026-12-19 with your YES and read back byte-identical; `server/DEPLOYED.json` records them, so the gate's server step passes. The edge-function drift audit of 2026-12-19 (`docs/audit/edge-function-drift-2026-12-19.md`) predates that deploy; its addendum says what is current now. `relay-agent` lives in another repository and was not deployed or changed here.

**Not ported, and why.** `chronos uniswapx`: main already has its own (Unreleased section below), so the 2.10 line's copy was dropped. Contract v3 3.2.0 and its audit fixes R1–R6: contract v3 is 3.3.0, which already carries R1–R6 (and its own C1–C5), so nothing of the 2.10 line's contract or `chronos deploy --v3` was taken. The 2.10 line's docs-vs-code claims test and its rule that every test file has a planted bug were written for the 2.10 docs and test list; many test files here have no planted bug, which is its own piece of work.

**Strict quality gate.** The repository root now has `npm run verify`: ESLint 8 with `--max-warnings 0` and local `chronos/no-empty-catch`, `chronos/no-swallowed-promise` and `chronos/no-floating-promise` rules over active `.js`/`.mjs`/`.cjs`; strict TypeScript (`strict`, `noImplicitAny`, `strictNullChecks`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`) over the edge functions and scrape route; the strict repository checks; and the full console test suite. `tooling/test/verify-gate.test.cjs` proves one lint warning fails `verify`. Config alias resolution no longer injects duplicate keys into file scans or mutates `process.env`; `SOL_RPC` is documented; stale ledger entries carry review notes. No send, no key printed, no live Supabase write.


## 2.16.0 — 2026-12-19T04:04:00Z
**Size bound and in-cap size, measured only.** Every optimised route now says which limit its chosen size sat on (`sizeBound`: ladder-top, ladder-bottom, contract-cap, lender-liquidity, or null inside the ladder). A route refused only by the price impact cap is searched once more for the largest size inside `MAX_SLIPPAGE_BPS`: `inCapSizeUsd`, `inCapNetUsd` (netExpected after gas) and `inCapImpactBps` (worst leg) on the candidate, the journal quote row and the `chronos scan` report. The route stays refused; decide(), the reasons and the run parameters are unchanged (`test/sizebound.test.cjs`). The search uses the scan's own quotes at its block, the top 3 such routes by net after gas, 6 bisection rounds: at most 3 × 7 × legs extra leg quotes a scan (42 for 2-leg routes); never in the fast lane or while an approved route waits. `test/mutate.cjs` gains 15 planted bugs.

A quote that fails during the in-cap measure ends only that measurement: it is recorded on the route (`inCapError`, node addresses removed) and counted (`inCap.failed`), and the scan and every verdict go on unchanged.

## Unreleased — speed pack: sequencer submit, sequencer feed, fee bid, chronos latency
The rest of the speed pack (OPEN-WORK `speed-pack-remaining`). Everything new is off by default. Nothing here signs a new kind of transaction, changes a deployed contract, raises a cap or lowers a floor. Facts are from docs.arbitrum.io, read 2026-12-18: PGA is active on Arbitrum One (Timeboost's express lane is retired); each 250 ms block has two 125 ms rounds ordered by priority fee, ties by first arrival at the sequencer.

**Direct sequencer submit (`EXEC_SEQUENCER_SUBMIT=on`).** Adds one more lane to the executor's broadcast list: the documented endpoint `https://arb1-sequencer.arbitrum.io/rpc`, beside your nodes and the public RPC. The lane is in `lib/seqsubmit.cjs`. It never signs. It forwards only bytes whose Keccak-256 is the newest hash the executor wrote to `data/executions.jsonl`. The executor writes that hash after every check and before any broadcast. The lane checks the bytes again: type 2, chain 42161, destination = your contract, value 0. It sends each transaction once, so a failed post is never resent. A refusal names the check, the expected value and the value it saw, and posts nothing. The url is a constant and cannot be set from .env. `lib/rawtx.cjs` reads the bytes without a library: Keccak-256 is proven against Node's SHA3-256 and the published vectors, and the RLP reader is checked against ethers where ethers is installed.

**PGA-aware bid (`EXEC_PGA_BID=on`, `EXEC_PGA_PERCENTILE` 50 to 99, default 90).** Before signing, one `eth_feeHistory` over the last 8 blocks gives the highest per-block priority fee at your percentile. The bid is the larger of your profit-share bid (`EXEC_TIP_SHARE_BPS`) and that rate plus one wei per gas. It is never more than the fresh surplus above your floor, so a trade that lands keeps at least the floor. The executor's caps (today's gas-loss cap, the spending room) and the raised on-chain minProfit apply on top, as before. A fee history that fails, is malformed or is more than 3 blocks stale refuses the send. The bid is in `lib/pgabid.cjs`. The executor change is one line.

**Sequencer feed.** Main already listens to `wss://arb1-feed.arbitrum.io/feed` (`lib/seqfeed.cjs`). Nothing new was needed beyond `chronos latency` measuring it.

**`chronos latency`.** Read-only. It measures round trips to each node you set, to Arbitrum's public RPC and to the sequencer endpoint (eth_chainId only). For the feed it measures the open time, the first frame, the gap between frames and each frame's age. It also shows the engine's own feed → scan delay when the engine runs on that device. It prints a setting name and domain, never a url. It sends nothing. The command is in `lib/latency.cjs`.

Real counterparts: `chronos verify-real` adds `sequencer-endpoint` (eth_chainId only, no transaction) and `pga-fee-history`. 17 planted bugs were added to `test/mutate.cjs`, and all 17 were killed. Not measured yet: latency from the device that runs the engine (run `chronos latency` there), and calls before and after (`chronos calls --json`). Generated docs need `chronos docs` after merge.
## Unreleased — shared handoff for Claude and Freebuff (kit 1.0.4)
Shared handoff between Claude sessions and Freebuff (kit 1.0.4): `.agents/handoff.mjs` with claims that expire in `OPEN-WORK.json`, one handoff entry per commit under `handoff/log/` stamped with agent, device, item and workspace, git hooks in `.githooks/` (refuse a commit with no entry, an entry on another agent's item, a non-Conventional header, a push of a commit made with `--no-verify`), `wrapup` for the end of a session, and `release-check`/`release-finish` for versions with a strict audit (syntax, conflict markers, silent catches, secrets) and the rule that a version must pass every gate the last release passed. `CONTRIBUTING.md`, `RELEASING.md`, `SECURITY.md`, `docs/skills/R6-shared-handoff.md`; the commit moment gains `handoff`.

### Added
- Handoff kit 1.1.0: Claude's final pass (tools can break, tests can fail, files do what they say) gates every release; Freebuff pushes straight to main and the push must parse.
- Handoff kit 1.1.1: the Python canary lands after a module docstring (it was inside it, so those test files looked unable to fail), mutants are planted only in code (never in comments, strings or docstrings), the mutant sample stays the same while the code is unchanged, long runs print progress, and docs may name `FINAL.md` and release-time files.
- Handoff kit 1.2.0: the final pass also checks every public function: it says what it does (comment, docstring or NatSpec), a test calls it, and every function the docs name exists (`final-pass <version> --only functions`).
- Handoff kit 1.2.1: the function check treats a script with no exports (a browser page, a CLI) as all public, and counts Solidity errors, events and modifiers, interface functions and SQL functions as defined when the docs name them.

## Unreleased — contract v3.3.0 and FlashLiquidator v2 (not deployed)
Open-work item `contracts-v33-and-liquidator-v2`, ported onto main from the cK (3.2.0) and cC2 (3.3.0) handoff patches. Nothing here deploys or sends. Both JSON artifacts are rebuilt with solc 0.8.24 from the sources on disk (see "Rebuild" below) and sealed.

**Contract v3 3.3.0** (`contracts/v3/ChronosFlashArbV3.sol`, was 3.1.0 on main). From 3.2.0: R1 token allowlist (`setToken`, `TokenNotAllowed` for the loan asset and every leg output), R2 the Aave callback accepts only the loan `execute()` opened, once (and a pool that never calls back is refused), R3 a V3-style pool is paid in the token recorded when its swap started, R4 token calls need code at the token address, R6 no zero operator. From 3.3.0: C1 Curve crypto pools (Twocrypto-NG / Tricrypto-NG, `uint256` indexes) as their own leg, C2 a V4 hooks allowlist (`setHook`, none by default; the dynamic-fee flag only with an allowed hook; the leg's hook is part of the pool key), C3 Aave V3 stays Source 0 and the constructor still refuses a zero Aave pool. Reconciled with ChronosFlashArbV4 4.1.0: Dex 6 is `UniV3RouterLegacy` on both contracts (the console's preflight already treats 6 as a router leg), so the crypto leg is 7; empty V3 callback data; the ownership log before the writes. The cC2 patch had dropped the `coins(i) == tokenIn` check on Curve legs; it is back (C7).

**FlashLiquidator v2** (`contracts/liquidator/FlashLiquidatorV2.sol`, new, never deployed by this console): Aave V3 `flashLoanSimple` is the lender and its callback is bound to the loan (pool, initiator, hash); Balancer only if a vault was wired and the owner enabled it; two-step ownership; owner and operator are two keys; `rescueToken` pays the owner only; the collateral swap's minimum is at least the Aave oracle value less the owner's deviation, and the measured output is held to that bound too (`SwapBelowBound`); the swap path must run from the collateral to the debt asset (`BadRoute`); a zero debt or user is refused before any loan.

**Deploy guard.** `chronos deploy` refuses an artifact that is not a build of the source file it names (`lib/artifactsrc.cjs`), naming the rebuild command.

**Real counterparts.** Nine stand-ins in `test/mocks/V33Mocks.sol`, paired in `test/counterparts.json`; `chronos verify-real` gains `curve-crypto-real`, `v4-pools-real`, `legacy-router-real` and `liquidator-v2-real` (`lib/v3real.cjs`, reads only).

**Rebuild (needs npm ci).** `node contracts/v3/build.cjs`, then `node contracts/liquidator/build.cjs`; both are done here (v3 bytecode sha256 `86cf7b76…`, liquidator `c1c03181…`). The tests now also hold each build script to the settings the tests compile with, and the liquidator JSON to this compile byte for byte.

**Deploy plan allows tokens (R1).** On a build with `setToken`, `chronos deploy` plans `setToken(token, true)` for every capped asset and every token an executable market trades, only where it is not allowed yet; a contract at the address that cannot answer `allowedTokens` is refused by name (nothing sent). `SETUP_GAS` is re-measured on the 3.3.0 artifact (all seven setters, `setToken` 47,898 gas).

**Sealed and tiered.** The liquidator source, artifact and build script and the v3 build script are in the seal (`lib/integrity.cjs`) and in the T0 manifest (`lib/t0proof.cjs`), each with a cut its named test kills. `lib/v3real.cjs` computes the EIP-1967 slot from its definition instead of a 32-byte hex literal (R1 key-shaped-string scan). A test-only stand-in (`MockLyingAave`) no longer mixes storage and calldata in one expression, which had stopped `test/contractv3.test.cjs` and `test/liquidatorv2.test.cjs` from compiling (16 tests, 14 of them never reported).

`test/mutate.cjs` gains 62 planted bugs.
## Unreleased — chronos uniswapx (read-only)
- `chronos uniswapx` (new, read-only, ported from handoff/claude-2026-12-18/cX.patch onto the 2.13 line): measures whether filling UniswapX Dutch_V3 orders on Arbitrum One would pay. Open orders come from Uniswap's Trading API (your `UNISWAP_API_KEY`, `x-api-key` header only; it refuses without it and names `chronos set UNISWAP_API_KEY`). Each signed order is decoded and resolved as the V3DutchOrderReactor `0xB274d5F4b833b61B340b654d600A864fB604a87c` does (cosigner amounts, base-fee adjustment, block decay, exclusivity), then priced on our executable pools at one block after the live price gate passes: expected net after gas, Aave's flash premium and any protocol fee (a calculation, never a fill). Exclusive, unpriced, unrouted and expired orders are reported apart. The reactor's Fill logs over N days (your `ETHERSCAN_API_KEY`, through chronos liquidations' Etherscan reader and the shared day cap) give fills, distinct fillers and the top fillers' share. GO / NO-GO. Nothing is signed or sent.
- `UNISWAP_API_KEY` is in the settings catalog as a secret (name only in `.env.scanner.example`).
- New real checks `uniswapx-orders` and `uniswapx-fills`; 21 tests and 21 planted bugs. The orders fixture is a stand-in built from the documented schema and stays unverified until `chronos verify-real --only uniswapx-orders` passes on the phone.
## Unreleased — size assessment and multi-size screening
Ported from the 2.10 line (handoff cZ) onto main. No version bump and no seal here: Claude (VP) reviews before merge.

### What you must do
1. Nothing to set: with `SCREEN_SIZES_USD` unset the screen derives its sizes from your ladder (smallest rung, the rung
   nearest the geometric middle, `SCREEN_SIZE_USD` clamped into the ladder). With the suggested ladder that is
   $200, $500, $1,000; after `chronos tune small-trades` it is $25, $50, $100.
2. `chronos study --sizes` (offline) shows where netExpected and netRealized sit by trade size on this device.

### Multi-size screening (lib/screen.cjs, lib/scan.cjs)
- The scan screened every route at one size (`SCREEN_SIZE_USD`), ranked by that netExpected, shortlisted `SCAN_TOPK`,
  and called a route dead when it lost more than `DEAD_LOSS_PCT` of that size. A gap that pays only small was dead at
  the screen size and never reached the optimiser. Now every route is quoted at up to 4 sizes, ranked by its best
  netExpected across them, and dead only when dead at every size; the leg benched is judged at the smallest size.
  The optimiser is unchanged: it searches only inside `SIZE_LADDER_USD`.
- No screen size passes the deployed contract's `maxLoan` for the asset (2.11.1): a size above it is replaced by the
  cap, and an asset with `maxLoan` 0 spends no screen quote.
- Optional advanced setting `SCREEN_SIZES_USD` (lib/envkeys.cjs; at most 4, each inside the ladder; a bad value stops
  the engine with the fix). Indicators carry `raw.screenSizesUsd`, `raw.bySize` (best here / dead here per size),
  `raw.rescued` (dead at the largest size, alive smaller), `raw.smallOnly` and `raw.legQuotes` (screen / after).
- Calls per scan, synthetic pools of `test/screen.test.cjs` (6 pools, 60 routes, test ladder $10…$2,500), one size →
  three sizes, emulating the quoter cache and Multicall3 packing (n 1 scan each, source: this branch, bound: synthetic
  pools only): screen leg quotes 168 → 504, unique inner quotes 1,071 → 1,131, cache hits 189 → 387, Multicall3
  eth_calls 21 → 21. On the suggested ladder $200…$25,000: unique inner quotes 1,127 → 1,271, eth_calls 21 → 21.
  The same test measures it through the real quote path (makeQuoter → Batcher → Multicall3) once packages are
  installed. Plans that bill per eth_call (Alchemy, Infura) are unchanged; GetBlock bills every inner call, and its
  interval is reported by the test.
- New real check `screen-sizes` (chronos verify-real): one USDC → WETH leg quoted at your screen sizes in one batch at
  one block; every size answers, more in gives more out, out per unit falls with size.

### chronos study --sizes (lib/sizes.cjs)
- From `data/journal.jsonl` and `data/last_scan.json`, offline: netExpected (quote lines) and netRealized (settled
  trades with a receipt, realizedUsd − gasUsd) by size bucket, never mixed; n, total, median and share of the positive
  total; a what-if for a ladder and screen (inside / below / above, nearest screen size); the last scan's screen tally.
  Saved as `data/study/sizes-<date>.json`. The 2.10 Etherscan study (`chronos study` without `--sizes`) is not on this
  line; `chronos history study` reads the old-block reports, whose rows carry no trade size.

### Camelot V3 (algebra_v1) stays quote-only
- Not made executable: main has no algebra-math realcheck, no Algebra quoter path and no contract support. A test pins
  `executable: false` in venues.json and that the quoter never asks the node for an Algebra market.
## Unreleased — Uniswap V4 quote-only venue
Every hookless, static-fee Uniswap V4 pool between scan tokens is now found, priced and quoted, and never sent. The pools listed in venues.json keep their path (sendable on ChronosFlashArbV3 with this PoolManager); the others are quote-only.

Discovery (`lib/v4.cjs` `discoverQuoteOnly`, called from `lib/chain.cjs` discoverMarkets): the PoolManager's `Initialize` logs with both currencies among the scan tokens, read from its creation block (297842872) in windows that narrow when a node refuses one, a few windows per discovery, with the cursor kept in `data/v4_init_logs.json`. Hooked, dynamic-fee, native-ETH and malformed keys, and logs whose id is not the hash of their key, are refused with the reason. A kept pool becomes a market only with a price, liquidity and a live lpFee equal to its key's fee, read through StateView at one block. The PoolManager, StateView and V4Quoter addresses (Uniswap's v4 deployments page) are checked on chain before every discovery: code at all three, and both `poolManager()` back-pointers.

Quote-only markets are `executable: false` and `quoteOnly: true`: `contractinfo.legMode` answers `none`, `blocked()` offers no owner call, and `engine.buildRunParams` and `encode.build` refuse to encode one. They are quoted by `V4Quoter.quoteExactInputSingle` through eth_call at the scan's block, never sent. Each scan reports `indicators.v4QuoteOnly` (routes that needed one, how many would count, the best), and `lib/session.cjs` counts those as their own episodes in `summary().v4QuoteOnly`, outside the verdict.

Fix: `quoteWithQuoter` sent the pre-release 4-argument calldata, which the released V4Quoter does not have, so every quote reverted with `0x`; that, not an empty account, is why the quoter looked unusable on 2026-12-07. It now sends `QuoteExactSingleParams { poolKey, zeroForOne, exactAmount, hookData }` (measured 2026-12-18 through Blockscout: the struct call answers, the old call reverts). docs/V4-VENUES.md is corrected.

`chronos verify-real` gains `v4-quote`: the three addresses, then at one block a real V4Quoter quote on WETH/USDC 0.05% both ways against the StateView estimate with the full swap fee (lp plus protocol fee). New `test/v4quote.test.cjs` (11 tests, stand-in `fakeV4Chain` and the recorded fixture `test/fixtures/v4-arb-weth-usdc-500.json`, both paired with `v4-quote` in `test/counterparts.json`). `test/mutate.cjs` gains 34 planted bugs.

Not measured yet: the eth_getLogs cost of the first backfill on the engine's own node (`chronos calls` before and after).
## 2.15.0 — 2026-12-18T21:00:00Z (candidate)
A candidate: it stays one until it passes the stability checks. 2.14.0 is left to the open race PR.

The scanner sizes every route against every flash lender ChronosFlashArbV4 4.2.0 can borrow from (`lib/lenders.cjs`): Aave V3 (source 0, 5 bps), Balancer V2 (1, its collector fee, tried last because it is winding down), Morpho Blue (2), Uniswap V4 (3), and the three that `executeFrom` names per call: Balancer V3 (4, the vault the owner set with `setBalancerV3Vault`), a V3-style pool (5: Uniswap, Sushi and Pancake V3, and Camelot/Algebra once its fee is known; repaid at its fee tier, rounded up) and a V2 pair (6: Uniswap, Sushi and Pancake V2; repaid `ceil(amount × 10000 / (10000 − f)) − amount` with the contract's own `v2FeeBps`). At each size the lender that repays least and holds enough is chosen; Aave wins a tie. The size ladder stops at the most any lender can lend and tries that amount itself. A pool or pair that is a leg of the route never lends to it, and a Uniswap V4 loan is never chosen under a V4 swap leg (the contract refuses it with `NestedV4`; before, the scan could pick it and only the preflight refused).

Each candidate records its lender in `flash` (`provider`, `source`, `lender`, `call`, `premium`, `available`), and its `runParams` carry `source`, `lender` and `call` (`executeFrom` for 4–6, `execute` with `lender` address(0) for 0–3). A per-call source with no lender address is never built. The screen no longer drops a route because Aave alone cannot lend the screen size when another lender can.

Reads: `contractinfo.read` reads `balancerV3Vault()` from a 4.2+ contract only; the scan reads `balanceOf` for the Balancer V3 vault (once per flash-loanable asset) and for at most `SCAN_LENDER_POOLS` (default 6) V3-style pools per shortlisted borrow asset, through the scan-block Multicall3 batcher. A V2 pair needs no read: its reserves come with the prices. None of these reads run against a contract older than 4.2.

`test/lenders.test.cjs` (stubbed chain reads, `fakeLenderReads`); its real counterpart is `chronos verify-real flash-lenders`.

The trade encoder follows the lender. `lib/shadow.cjs` (the calldata the shadow run simulates and the executor signs) sends sources 0–3 through `execute(source, asset, amount, minProfit, deadline, legs)` (selector `0x5bd1cb5a`, unchanged) and sources 4–6 through `executeFrom(source, lender, asset, amount, minProfit, deadline, legs)` (`0x04fcbb5a`) with the lender the scan recorded; both signatures are ChronosFlashArbV4 4.2.0's own (chronos-arb-contracts `ce59339`). It refuses, before any call: a per-call source with no lender address, a fixed source with one (the contract reverts `BadSource`), a source past 6, and a recorded `call` that disagrees with the source. Preflight checks a per-call loan against its own lender (the one the scan chose; for Balancer V3 the contract's `balancerV3Vault()`; a pool or pair is not a leg of the route; it holds the amount) instead of Aave. The key agent now signs the V3/V4 `execute` and V4 `executeFrom` to your contract (before, only v1 and v2 `execute`), and still nothing else.

`test/v4call.test.cjs`: both selectors from keccak256 of the exact strings and from solc on the real Solidity (when chronos-arb-contracts is beside this repo), full calldata for each group decoded field by field and rebuilt a second way, every refusal, and preflight/simulate on a stand-in node (`fakeV4Node`; real counterpart `contract-deployed`, `contract-v2-probe`). 7 more planted bugs, all caught.

Release preparation found two faults in the gate itself, both fixed here. `chronos release-check` given a name that is no check (`--help`, a typo) ran nothing and printed "✓ release gate passed"; it now names the unknown check, lists the real ones and fails (`test/releasegate.test.cjs`, 1 more planted bug). And the seal taken since the explorers change hashed the full npm libraries of the build machine instead of the trimmed set `vendor/deps.tgz` ships, so the archive a device gets failed its own `verify` (the gate's `install` check); the seal is taken again over the bundled libraries, the way `install.sh` lays them out.

## 2.13.0 — 2026-12-15T03:50:00Z
The last two fixes from the 2.9.20 branch are ported onto this line: the block feed retry and stale-feed watchdog, and the live price gate.

Block feed: a refused subscribe or unsubscribe goes to the retry path instead of leaving a dead connection or an unhandled rejection; a connection carrying newHeads that stays connected but silent for `staleMs` (15 s) reconnects, never while newHeads is off for the sequencer feed, and waits twice as long per silent reconnect up to 15 min (lib/backoff.cjs), so a quiet node does not spend node calls every 15 s.

Live price gate: every scan checks, at its own block, that Chainlink ETH/USD and USDC/USD are fresh, the Arbitrum sequencer is up past its grace period, and the Uniswap V3 TWAP and the Aave oracle's WETH price agree with Chainlink within 1%; otherwise it throws PRICE_GATE and no decision is made. Its 8 reads ride in the oracle's Multicall3 eth_call. `chronos verify-real` gains `live-price-gate`; the release gate gains `hardcoded-prices`.

The release gate gains a step, `hardcoded-prices`: no USD price may be written into production code. It found one, the $3000 ETH default in `lib/liqpolicy.cjs` bid(), which is removed. `chronos liq` now shows the worked bid only with `--eth-usd <price>`. The live half of the price gate runs in every scan and in `chronos verify-real live-price-gate`, not in the release gate, because the gate runs where no node is set.

`test/mutate.cjs` gains 32 planted bugs.

## 2.11.1 — 2026-12-14T19:55:00Z
The console now speaks ChronosFlashArbV4's call format, and its bid, sizes and route cooldown follow what winning Arbitrum bots do.

**V4 match.** `lib/contractinfo.cjs` read V4's `version()` "4.0.0" as an old v2 contract, so the console built the 5-field leg and no call could match V4's 7-field `Leg`. `kindFor` now maps 3.x and 4.x to the V3 tuple, and `routerSplit` marks a 4.x contract, where `Dex.UniV3Router` (0) is SwapRouter02's 7-field call and the 8-field call with a deadline is `Dex.UniV3RouterLegacy` (6). On V4, a Uniswap V3 router leg goes to SwapRouter02 (`router02` in `venues.json`), and Pancake V3 and Sushi V3 router legs go as Dex 6; the shadow preflight checks a Dex 6 router like any other. The scanner and `realcheck` treat a V3/V4 contract like V2 for its zero-fee lenders, its leg limit and V2-pair maths, instead of falling back to Aave's fee. `test/v4match.test.cjs` pins the encoding against the real `venues.json` and reads the `Dex` enum and `Leg` struct from `chronos-arb-contracts/src/ChronosFlashArbV4.sol`.

**Sizes stop at the contract's own cap.** `contractinfo.read` now reads `maxLoan` for WETH, USDC, USDC.e, USDT0, WBTC, DAI and ARB. The scan's size ladder stops at that cap and tries the cap itself, and an asset with a cap of 0 is never borrowed. Before, the ladder ran to $25,000 against V4's 5,000 USDC and 2 WETH, and every size above the cap was quoted and then refused by the preflight. `test/sizecap.test.cjs`.

**Bid.** `EXEC_TIP_SHARE_BPS` is now a share of the trade's gross profit (default 1000, 10%), not of the surplus above the floor (was 5000), and `EXEC_TIP_MIN_GWEI` (0.0002) keeps a send from bidding zero. The bid is still capped at the surplus above your floor and at today's gas-loss room. Measured on Arbitrum blocks of 14 Dec: winners bid a median 1.8% of gross, up to 20% on their largest hits, over a flat 0.020 gwei base fee, and a larger bid barely moved them up the block. `test/execution.test.cjs` checks the bid on the local chain.

**Route cooldown** 30 s → 3 s (`EXEC_ROUTE_COOLDOWN_SEC`): openings on one pool recur within seconds.

**Floor and deadline.** The suggested floor is $0.10 (was $0.75) and `FLOOR_GAS_MULT` defaults to 1.5 (was 2). Of 136 winning trades traced on 14 Dec, 56 cleared $0.10 and 5 cleared $0.75. The floor is still a minimum of the trade's net after the flash premium and gas, and it still pays at least one whole send's gas at the gas ceiling (`test/params_floor.test.cjs`). The suggested `DEADLINE_SECONDS` is 3 (was 120; the lower bound is now 2): a send that lands later than three seconds after the block it was priced on trades a stale price.

Two tests that arrived with 2.11.0 follow along: `test/allowcache.test.cjs` counts the seven `maxLoan` reads in each contract read (once per TTL, so seven calls an hour; its REAL run on the V2 bytecode measures 23 calls per read), and `test/decisionpush.test.cjs` starts from the `.env` value it writes rather than the shipped tip default.

The study behind these numbers is the Dec 14 race study. Nothing here sends a transaction or changes a deployed contract; your own `.env` values still win over these defaults.

## 2.11.0 — 2026-12-14T19:00:00Z
Four fixes from the 2.9.20 branch are ported onto this line. Each one was checked against 2.9.99 first, and only what 2.9.99 lacked is added.

The key agent socket fits the Unix limit on a deep data folder. `listen EINVAL` on agent.sock (Termux, Node 24+) is fixed: when `data/keystore/agent.sock` is over 107 bytes (103 on macOS) or on shared storage, the agent and the engine both use `$TMPDIR/chronos-<uid>/ka-<hash>.sock` (`lib/socketPath.cjs`). The socket is still 0600 in a 0700 folder of yours. A live agent socket, another user socket or a file of yours at that path is refused, never unlinked. `test/socketPath.test.cjs`.

chronos phone now reads, without changing anything, what keeps the engine up 24/7: the Termux:Boot app itself, the boot script content and order (wake lock before PM2), the PM2 saved list, crash loops, the battery setting read back from the Android Doze allowlist, the Android 12+ phantom process killer, the phone maker background killer and a Play Store build mixed with F-Droid plugins (`lib/termuxcheck.cjs`, real counterpart `lib/termuxcheck-real.cjs`). The wake lock counts only when termux-wake-lock exits 0. Anything Android does not let Termux read is listed as check by hand, never as met. `test/termuxcheck.test.cjs`.

MetaMask signing: what MetaMask sent is checked against what Chronos prepared, now including the ETH value, and the data on plain transfers (sender, destination, data and value checks, each named in its refusal). A mismatch also ends the MetaMask page, so no later step can be sent. chronos payout labels each step on the MetaMask page. `test/walletbridge.test.cjs`.

The DEX quote path gets recorded Arbitrum One replies: `test/dexquotes.test.cjs` proves the engine quoter sends calldata byte-identical to real QuoterV2 and Router02 calls, reads the recorded outputs, gives no quote on a revert or a zero output, and keeps one reverting quote from failing a whole Multicall3 batch. `test/dexquotes.real.test.cjs` sends the same calldata live and skips without ARB_RPC_URL. The 2.9.20 `lib/dexQuotes.cjs` module is not added: `lib/chain.cjs` already quotes from the same contracts, and a second quoter would be unused.

`test/mutate.cjs` gains 33 planted bugs.

## 2.9.99 — 2026-12-13T11:20:00Z
The old-block study now lives in the repository, beside the test that pins its numbers.

The study was written to `data/oldblock-winners.md`, which `data/` ignores, so the prose existed on one machine only. It is now `docs/OLD-BLOCK-STUDY.md`, with the same sample, the same winners' table, the same five findings and the same limits. `docs/README.md` links to it.

`test/oldblocks.test.cjs` recomputes 582 studied rows, 104 paper rows (17.9%), 27 unnamed factories and 35 unique `venuesYouLack` addresses from `tooling/chain-history/report-A.json` and `report-B.json`, and then searches the page for each of those figures. A replaced report, a moved paper-venue rule, or an edited number in the page fails the test until all three agree. The machine output `data/oldblock-winners.json` stays local, and the test skips by name when the reports are not in the tree.

`data/oldblock-winners.md` is deleted: one copy, and it is the tracked one.

## 2.9.98 — 2026-12-13T10:55:00Z
The study's factory numbers now have a gate in the repo, because the study itself does not.

`data/` is gitignored, so `data/oldblock-winners.md` and its JSON live on one machine only. The claim they carry — 582 studied rows, 104 of them (17.9%) through a factory this install cannot name, 27 such factories in those rows, 35 unique `venuesYouLack` addresses across both windows — is now recomputed in `test/oldblocks.test.cjs` from `tooling/chain-history/report-A.json` and `report-B.json`, which are tracked. If a report is replaced or the paper-venue rule moves, the test fails and the study has to be corrected with it.

The test also shows the two counts cannot swap: every factory a row names is one of the 35 listed addresses, and the list is longer because it also holds pools from transactions the row filter dropped. On a tree without the mined reports it skips with a named reason, so an install that never had them does not fail a test about a study it cannot see.

## 2.9.97 — 2026-12-13T10:15:00Z
`chronos seal --yes` can no longer say "already sealed and unchanged" over a folder that gained a file.

The verify result is `ok` when the files the seal knows still match, and a file the release never shipped is reported apart, as `foreign`. The seal command tested `ok` alone. A new file in the folder therefore left the whole tree foreign while the command locked the code and said nothing had changed: the file could never join the release. The command now asks `lib/integrity.cjs` → `sealedAndClean`, which also requires an empty foreign list. `seal --yes` re-seals and takes the new file in; without `--yes` it asks first, as it does for any other change.

`test/deploy.test.cjs` proves it in a sealed copy: an untouched tree still prints the old line, one added file does not, the command exits 0 and the added file is not foreign afterwards.

The study's factory count is corrected. The two reports hold 582 studied rows and 104 of them (17.9%) touch a factory this install cannot name. Those rows name **27** factories, not 28. The reports' own `venuesYouLack` lists **35** unique addresses across both windows, because it also sees pools in transactions the row filter dropped. Both numbers are now in the study text and in the 2.9.92 entry below.

## 2.9.96 — 2026-12-13T09:40:00Z
The factories this install cannot name are now watched, and the pause between two reads has a test it could not have before.

`chronos watch-allow --paper [seconds]` adds the unnamed factories of the old-block reports to the allowlist diff. Each factory becomes one `allowedFactories` read. The watch asks for that bit alone: the install does not know whether the factory is V2 (fee above zero) or V3 (fee zero), so a fee expectation would be invented. `v2FeeBps` is never read for these entries. A factory that appears in both windows is one factory, and the busiest one is listed first.

The two reports hold 52 `venuesYouLack` entries and **35 unique factories**. The study text says 28. The watch covers the measured set, and the study's count is out of date.

The `--loop` pause was `Math.max(30, loop)` buried in `bin/chronos.cjs`, where no test could reach it. It is now `lib/allowwatch.cjs` → `loopDelaySec`, with a floor of 30 s: `--loop 100` is obeyed, `--loop 5` is held at 30 s. A loop under the floor is a busy wait against your node, so the guard holds rather than obeying the number it was given.

`test/allowwatch.test.cjs` proves the floor, the 100 s pause, 28 addresses plus a repeated one becoming 28 wants, and that an unnamed factory reads only its allowlist bit while a dead node stays unreadable and never becomes a false miss. The file is 10 tests.

## 2.9.95 — 2026-12-14T08:10:00Z
A shorter suite number was a lost test, and now it is a failure. The run before this one reported 1006 tests while the tree declared 1010, and nothing said a word about the four.

The cause is in the runner, not the list: a test file that hangs is cancelled at the 600 s per-test timeout, and every test after the one that hung in that file never reports. Nothing is missing from `test/manifest.cjs`, and no file is missing from the list; the run itself comes up short. It was caught by running the suite with TAP as a second report and reading the runner's own summary: `tests 1006`, `cancelled 1`, while `test/execution.test.cjs` declares 8 tests and reported 3 — the five after the hung test were lost with it.

`chronos test` now writes that TAP report to a temporary file beside the report you read, and holds it against the count the docs generate from the tree (`lib/docs.cjs` → `testRunCheck`). A run that reports fewer tests than are declared, a run with a cancelled test, and a run that prints no summary at all each print a named failure with the declared, reported, failed, cancelled and skipped counts, and exit 1. A short run can no longer pass as a smaller number.

The Solana watch gained the test its loop was missing: a round that took 400 ms is not started when 320 ms of the budget remain, so the watch ends with one round instead of running past its window; the same stub under 3,000 ms of budget does start the second round, so the stop is the budget and not the stub. `test/solana.test.cjs` is 13 tests.

One test was timing-dependent and is fixed rather than left to the hour: `test/timeline.test.cjs` read a daily pair scheduled at 07:30 and 08:00 against the real clock, and between those two times the reader's next run is tomorrow and the producer's is today, so the pair looked correctly ordered and the test failed on its own schedule. It now passes a fixed clock, so the same answer holds at every hour.

## 2.9.94 — 2026-12-13T16:30:00Z
Solana grows from three venues to five, gains a repeat mode, and gains a policy it cannot pass by accident. The scan still measures; the policy decides what may be acted on, and the two answers are printed apart.

The venues were probed live before they were added: at 1,000 USD, Raydium, Raydium CLMM, Whirlpool, Meteora DLMM and Orca V2 each answer a quote for SOL/USDC and SOL/USDT, so those five are the default and the setting text lists them. Rejected for a measured reason, not a preference: the plain Meteora label quoted 4% below the rest at that size (a thin pool, a price no one should treat as a gap), Aldrin answered USDC only, and the plain Orca, Lifinity, Phoenix, Openbook, Saber, Crema, GooseFX, SolFi, Obric, Humidifi and Tessaract labels answered no route at all.

`chronos sol watch --minutes 10` runs the same scan, same venues, same pairs and same USD size, until the budget is spent. Each round is kept, a round that fails is kept as failed, and the report names every moment a route's net was above zero with the time, the round and the block slot it was seen. A route's best moment is re-judged with the number of rounds that showed it, so a single sighting can never be actionable.

`chronos sol policy` prints the thresholds and the run behind each, and `lib/solpolicy.cjs` enforces them on every row. A measured route is actionable only when: net is at least 100 bps (each quote already allows 50 bps of slippage and a route has two legs); net is at least 3 times its fees (the old-block sample's median winner kept $0.05 against $0.02 of gas, 51% of the take); one leg's quoted price impact is at most 100 bps (the 10,000 USD runs reached 254–291 bps there and lost 234–274 bps); the size is at most 1,000 USD (the size the measurements support); and two rounds agree. A route that fails any rule keeps its measured numbers and is labelled with the rule that blocked it, never silently dropped and never shown as a profit to act on.

The old-block sample behind the gas and leg rules, read from the two mined reports already in the repository: 582 trades, 227 winners (39.0%), median winner kept $0.05 against $0.02 of gas, own capital 179 of 230 (77.8%), Aave 0 of 69, Morpho 23 of 132, 222 of 582 single-pool (38.1%, fee capture and not a spread), 104 of 582 (17.9%) through 27 factories this install cannot quote. Four of the five biggest winners sit at the 24 KB code limit; the fifth has no V3 callback and pays an extra transfer per leg.

Tested with the same fake quote source and fake RPC as before: the floor rule, the size and impact rules, the gas-share rule, the two-round rule, a scan that marks every blocked row with its rule, a watch that names its moments and marks the route actionable after two rounds, and a watch whose every round failed (FAILED, no number, one failed round recorded). 12 tests in the file, 6 of them new.

## 2.9.93 — 2026-12-13T15:00:00Z
Solana is active, read-only, and measured before anything else. `chronos sol scan` prices a SOL/USDC or SOL/USDT round trip across two venues at one size, subtracts the fees it can measure, and ranks the routes best first. It is a measurement, not a trade: it has no key, builds no transaction, sends nothing, and reads no wallet.

There was no Solana code in this tree before it: the only mentions were a note that Jupiter's flash loans are on Solana and cannot be combined with the Arbitrum contract, and two tests proving an unknown chain and an unmapped SOL ticker are refused rather than guessed. So this is one new module beside the EVM path, `lib/solana.cjs`, reached from the existing CLI. It reuses what was already here: the settings catalog (so the URLs and the size live in `.env`, never in the logic), the component index (Jupiter and Solana are indexed with their pace), the docs generator and the test manifest.

The quotes come from Jupiter's free lite API, checked live before it was relied on: `https://lite-api.jup.ag/swap/v1/quote` answers without a key, and `dexes=Raydium`, `Meteora`, `Raydium CLMM` and `Whirlpool` each pin a quote to one venue. a quote pinned to Orca answers NO_ROUTES_FOUND, so Orca pools are reached as `Whirlpool`, which is named in the setting. The priority fee comes from `https://api.mainnet-beta.solana.com` (`getRecentPrioritizationFees`), also keyless.

The numbers are separated by where they come from. The net is the chained quote result at the tested size, minus the network fee (the chain's 5,000 lamports a signature, twice, plus the median priority fee the RPC reported at 200,000 CU a swap). The fee line is each venue's own round trip at a 0.01 SOL probe, halved because a round trip is two legs, plus the network fee. The price gap is net plus fees, so the three columns always add up. A call that fails is a row that says FAILED and why, with nulls where the numbers would be; when no venue prices SOL, the run says FAILED and prints no number at all. Every run writes `data/solana-scan.json` and `data/solana-scan.md`, and both name the window, the block slots and the source.

Tested with a fake quote source and a fake RPC: a cross-venue gap that clears its fees (profit, ranked first, one route cleared), the same shape under a 60 bps fee (loss, the fee line carries it), one failed call (that row FAILED with its reason, the other still measured, an unmeasured fee stays null), nothing answering (FAILED, no verdict printed), no way to sign or send, and the two report files.

Suite: 1004 tests, 1001 pass, 0 fail, 3 skipped (a browser and a terminal are not present here).

## 2.9.92 — 2026-12-13T00:30:00Z
A boot row is not a live engine, and every reader now says so. The boot row added in 2.9.91 is fresh by design, so a reader that judged only the age called a blocked engine healthy. Four readers did that, and each is fixed with a test that failed before the change.

`lib/beat.cjs` has `isLive(row)`: a row from a pass is live, a `mode: 'BOOT'` row is a start that has not reached a pass. `judge()` returns `live: false` and `stale: true` for a BOOT row, and its line says `NOT RUNNING (a boot row is not a pass: the engine started and stopped)` with the phase and the reason. `readNewest()` now carries `phase` and `blocked` from the row's detail, so the line can name them. `chronos beat` prints that line and exits 1.

`chronos phone` reads the engine's own state, and a blocked start publishes a fresh heartbeat and an accepted boot row before it exits. Check 7 now fails on `phase: 'blocked'` and names the reason, instead of printing "last accepted 1 s ago".

The log review (`lib/logwatch.cjs`) treated a fresh portal row as a quiet engine; a `mode: 'BOOT'` portal row is now an error finding that says the engine started and stopped, and the age check is skipped for it.

The device roles (`lib/roles.cjs`) counted any fresh row as a report, so a primary that only wrote a boot row kept a standby from taking over. A BOOT row is not a report now, for the primary check and for the live-standby list.

The hang watchdog (`lib/watchdog.cjs`) never reads the portal row: it watches the main loop through shared memory, and a blocked start never reaches the loop, so it has nothing to misread. That is stated here because it was checked, not changed.

Suite: 998 tests, 995 pass, 0 fail, 3 skipped (PM2 and a terminal are not present here).

## 2.9.91 — 2026-12-12T23:50:00Z
Two defects on the phone are found, fixed and proved. The engine wrote no heartbeat when it was blocked, and PM2 kept restarting a copy of the engine from another folder.

The heartbeat had one writer, and it sat inside the pass loop, after `S.integrity = integrity.verify()` and after the `return finish(EXIT_SETUP)` that follows it, and after `loadConfig`. So an engine whose code did not match its seal, or whose settings failed, exited without a single row, and the phone showed an engine that was never there. That is the opposite of what the file promised. The first row is now written before every gate, as pass 0 with `mode: 'BOOT'`, and the blocked branch writes a second row with `detail.phase: 'blocked'` and the reason before it exits. A failed write is logged and never stops the engine, and the per-pass row is unchanged. test/engine-service.test.cjs proves it end to end: a sealed copy is tampered with, started against a recording Supabase URL, and it posts `BOOT`/`boot` and then `BOOT`/`blocked` with "code differs from its seal" before it exits 78. test/beat.test.cjs checks the order in the source: the boot write sits before `integrity.verify()` and before the exit.

PM2's status matched an entry by name alone: `list.find(a => a.name === NAME)`, with no look at `pm2_env.pm_exec_path` or `pm_cwd`. An entry saved from an older folder kept the name `chronos-engine`, so the console read it as `online`, `restartIfRunning` and `restartSoon` restarted that foreign copy, and nothing replaced it: only `service install` would, and nobody ran it. `lib/service.cjs` now has `identify()`, which compares the running script with this tree's `bin/chronos.cjs` and returns `same` or `foreign` with the script and the folder; `status` and `statusAsync` carry `script`, `cwd`, `same`, `foreign` and a `why` line. A foreign entry is replaced, not restarted: `restartIfRunning` installs this tree's copy, and `restartSoon` runs `service install` in the background and reports `repairing`. `chronos doctor` prints the line, and `chronos phone` no longer counts a foreign copy as the engine: it runs the install, then says the other folder was replaced. test/engine-service.test.cjs proves the identity with a fake PM2 list: this tree is `same`, an old folder is `foreign` with its own path, and the printed line names the path and the command that fixes it.

Suite: 986 tests, 982 pass, 3 skipped where PM2 and the terminal are absent, and one failure under the run's own load — `test/keyagent.test.cjs` waited 180 s for its MockToken to deploy. That file alone passes 7 of 7 in under a second (778 ms), and the failing case is not touched by this change; it is the flake the suite notes.

## 2.9.90 — 2026-12-12T23:35:00Z
The coverage program is closed, and the constants have the two groups the numbers need. The 345 exported constants are split by what they carry: 113 have a source outside themselves and are proved against it — 33 addresses by EIP-55 checksum, a selector by four bytes, a rate in basis points by the 0..10000 range, a health factor by sitting just above one, a gas estimate by the 21000 floor and the cost of a whole scan, the close factor and the full close factor by the defaults the liquidation policy states, and each artifact by the built file whose bytecode sha256 matches its own record. The other 232 are a flag, a label, a regular expression or a table of strings (94 arrays, 58 objects, 78 strings, one function, one boolean): they have no source to compare a value with, so test/constants-shape.test.cjs asserts their type, their length and that no entry is undefined, and nothing else. They sit in their own group, "shape only, no source of truth", counted and printed on every run, and they are not called tested behaviour. Both lists live in tooling/coverage-program.json and the tests fail if either moves.

tooling/COVERAGE-PROGRAM.md is the closing report in the tree: what the checker got wrong (the mask that blanked comments before strings, coverage that counted only `alias.name(`, and a property use reported dead) and how each was fixed, the seven fixtures that guard it, every group with its meaning and count, what is proved by kind, what is shape only, what is excluded and why, and how to read the number so a fall only counts when the entry moved to "proved". The untested number is 396: 345 constants, 49 named with a reason, one excluded, and one proved but invisible to the counter. No name was faked and no seal was weakened.

## 2.9.89 — 2026-12-12T23:05:00Z
The money readers are proved against fixed input. An oracle that answers 3000e8 for WETH and 75000000 for ARB gives $3000 and $0.75, exactly; the oracle is the one the pool names, not an address written down; a zero answer is named as a zero answer and is not a price; an unmapped ticker is named as unmapped; a refused oracle gives no price and says why. The pool reader returns the address the chain names and falls back to the known pool when the answer is the zero address or the node fails. The multicall reader says what the chain holds at the address, and a failed read is not available. The journal's sent record carries the expectation and null for realized and gas; its settled record gives realized 12.5 and gas 0.75 for a net of 11.75, a duplicate receipt does not double the payout, a reverted trade makes the net 11.35, and the command prints the same figures as JSON and reports the chain it read. The component table prints a dash for an absent cache and always a whole number of milliseconds for a timeout. The basis and the carry are exact: (3030 − 3000) / 3000 is 100 bps, 0.0001 a funding period is 3 bps a day, and a missing spot leaves the basis null instead of zero.

Six names left the "not testable here" list: basis.spot, chain.resolveAavePool, batch.multicallAvailable, journal.recordTrade, journal.cli and components.callMarkdown. Untested fell from 401 to 396; the live groups are 11, 20, 3 and 15. One name stays in the reports group although it is proved: lib/journal.cjs#recordTrade is an object of two writers, and the call rule counts a call to a name while the test calls its members. That limit is written in tooling/README.md and printed by the program, so the number is read the right way.

## 2.9.88 — 2026-12-12T22:40:00Z
The remaining report names are proved against fixed input, in four files. A database row becomes the exact net, gas, gwei and UTC hour; a jump of 20 over a spread of 10 scores the exact z; a node URL and a key-shaped token are masked while a public address stays readable and the JSON still parses; a cell word is a target and the rest of the message stays the message; the ladder of profit keys is built from path, lender and legs; an address is shortened to six and four; 90 minutes is 1.5 hours and nothing measured is 0 percent; a revert decodes to BadCaller() and a long message is cut at 200 characters; the route hash is the keccak of the event's own encoding, checked against ethers rather than against itself; a corrupt JSON file gives the fallback object back; the keyed Blockscout endpoint is always last and your own instance comes first; the 401 line names the key and prints no value; a full block fills both lines of a column and a zero stays blank; a wide route is one line, a narrow one a hop per line; the selector, the 452 calldata bytes and every leg field are the ones in the call; ENV_FILE is the file a run uses and CHRONOS_WORKSPACE overrides the folder; a guarded failure returns null and is counted; twenty cells and twenty-eight agents, each id its own; the mutant count equals the cases in the file; three questions for a state, the same three next time, and the missing RPC url is named as missing; the executor log gives two hashes from four lines; a mark writes a date and unmarking removes it; a runtime with WebSocket reports the feed available.

The rest cannot be proved by a test, and none of it is faked. 55 names need something a test cannot give: `live` 14 (a chain, a key, the network), `terminal` 20 (a host or a terminal session), `sealed` 3 (it would change the sealed tree), `engine` 18 (the running engine and its data). Each has its reason in tooling/coverage-program.json and the program prints all 55 with the reason on every run. They are counted apart and never called done. Reports group: 0 left. Untested fell from 435 to 401. `lib/releasegate.cjs#recordDeployed` stays excluded with its reason printed.

## 2.9.87 — 2026-12-12T22:05:00Z
The report names are proved against fixed input, not called and forgotten. test/reports.test.cjs reads a node that answers 5000000000000000000 wei and 1234567 base units and checks those exact figures come back for ETH and for each token; it reads a blockscout answer of 2500000 and one with no coin_balance, and requires the missing value to stay null while the token map stays empty — a missing balance must not print as zero. Shadow mode is proved over four fixed runs and a fixed clock: 4 runs, 3 simulations, 2 wins, a win rate of two thirds, $3 net, 60 observed minutes and $72 a day; with no runs the rate is 0 and the per-day figure is null, never a rate built from nothing. Milestones prove 1500 ms taken, 3000 ms running and null for a step with neither. The formatters are proved by their output: hd.short gives 1.2k, $1.2k, -$1.2k, 42.50, 0.000 and a dash for NaN and undefined; sparkline draws one cell per value and dots, not digits, for an empty series; box frames exactly four lines of exactly 20 cells and hjoin lines two blocks up; ansi strip removes every escape and withBg changes no text.

The 345 exported constants are asserted against what they claim, in test/constants.test.cjs. A constant cannot be covered by a call, so each is compared with its source: ethers.getAddress refuses a wrong EIP-55 checksum on all 33 addresses found in the tables, a selector must be four bytes, a number must not be NaN, a basis point must be an integer in 0..10000, a health factor must sit just above one, every entry in SETUP_GAS must be a real estimate above the 21000-gas floor and below the cost of a whole scan, each artifact path must point at a built file holding hex bytecode and an ABI, and the setup ABI must name every setter in the gas table. Two checks found what an assertion without a source of truth would have missed: providers' plan caps use Infinity as a real value, and CLOSE_FACTOR_FULL_BELOW_HF is a health factor, not basis points. Of the 345, 113 carry an address, a selector or a number and are asserted this way; the other 232 are a flag, a label or an empty table with nothing outside themselves to compare with, and they are counted in a third group — constant, no source of truth — in tooling/coverage-program.json and printed on every run. They are not called done. `lib/releasegate.cjs#recordDeployed` stays excluded with its reason printed: it writes the tracked server/DEPLOYED.json and the tree is read-only under the seal. Untested fell from 446 to 435 (11 report names); acts 0, decides 0, reports 89, data 345.

## 2.9.86 — 2026-12-12T21:25:31Z
The hang is bounded. test/keyagent.test.cjs had waits with no deadline: a child that never answered held the whole suite for ten minutes with nothing in the log. Every wait in that file now has one — the local chain (60 s, per deployment and per transfer), the agent child (60 s), the executor send and the read-back — so a silent child fails a named test in seconds. The file also proves itself under load: a test starts two copies of itself at once, each with its own data directory and socket path, and requires both to finish and report all seven tests. That proof first passed while running nothing: a child that inherits NODE_TEST_CONTEXT exits at once and reports no tests, so the copies now run with that variable removed and their summary line is checked, not just their exit code.

The second hang had a different cause and the same shape. test/devchain.cjs listened on a fixed port 8545, so two test files that each start a local chain fought over one port, and the loser talked to a chain that was not its own until its test was cancelled at 600 s. It binds port 0 now, so the OS gives each run its own port. The keyagent deadline is what made this visible: the failing test named the wait instead of going quiet.

Coverage counting was lying in the other direction: coverageOf counted only `alias.name(`, so a name imported by destructuring and then called or constructed — `parseDer(buf)`, `new Executor(...)` — was counted untested although a test exercised it. Those forms are counted now. Untested fell from 561 to 446: 21 names by the tests added here (keystore unlock, the executor's settle refusal, verified holdings with and without a second source, the report's refused POST, publish and enroll refusals, the four service-control refusals, doctor and the release gate, both probe entry points, version compare and archive version, the executor offer, and the three budgets), and the rest because the rule can now see calls it was blind to. Acts: 0 left in the list, with `lib/releasegate.cjs#recordDeployed` counted apart and not done: it writes the tracked server/DEPLOYED.json and the tree is read-only under the seal, so a test would have to unseal the tree it is checking. Decides: 0 left.

## 2.9.85 — 2026-12-12T20:56:15Z
The dead-export check was lying, and the lie was in the mask. `MASK` blanked comments before strings, so a string holding `//` (any URL) blanked the rest of its line and a string holding `/*` opened a comment that ran to the end of the file. That is how `DV.publish(...)` at bin/chronos.cjs:968 was reported dead while it ran on every publish. Strings are now masked first — templates, single quotes, double quotes, then block comments, then line comments. `tooling/integrity-fixtures/masked-use` proves both directions: the name after those two strings is not reported, and an orphan is. With the mask fixed the count fell from 6 to 1, and the last one was real: `lib/statusreport.cjs` exported `document` as a second name for `statusSections` and nothing read it; `lib/cadence.cjs#threshold` and `lib/rehearse.cjs#versionOf` are gone too, after a runtime probe (a Proxy on both modules' exports, stacks recorded) showed no reader at all. Dead exports: 0. `tooling/README.md` now states what the check can and cannot see, so 0 means none the rule can see.

The untested program is countable now: `tooling/coverage-program.mjs` groups the untested names as acts, decides, reports and data, writes the counts to `tooling/coverage-program.json`, and fails when the file and the tree disagree. This turn covered 18 names in the first group with test/highrisk.test.cjs and test/highrisk2.test.cjs: the deploy version guard and batch price, the payout transaction list and gas accounting, DER signature parsing and the KMS key-name rules, the gas desk, the engine name, the release-service refusals, the threshold reader, the gas bill, and the archive unpacker. Untested: 561 to 538, of which 346 are exported constants a call-based rule can never cover.

## 2.9.84 — 2026-12-12T20:37:11Z
The 58 names that nothing outside their own file reaches are no longer exported, in four batches of 14–16, each with a seal, a verify and the full suite (912 tests, 909 pass, 0 fail, 0 cancelled after every one). The six the tool still lists are live and were kept: `lib/cadence.cjs#threshold` reached from bin/chronos.cjs; `lib/device.cjs#publish` reached from bin/chronos.cjs; `lib/encode.cjs#decodeError` reached from lib/executor.cjs; `lib/frontier.cjs#discover` reached from lib/live.cjs; `lib/rehearse.cjs#versionOf` reached from test/deploy.test.cjs; `lib/releasegate.cjs#recordDeployed` reached from bin/chronos.cjs. The tool cannot see those uses, so its dead count is now six false positives, not six dead names; the gate passes on them and the next job is the rule, not the code. A fifth batch of two (`lib/cadence.cjs#threshold`, `lib/rehearse.cjs#versionOf`) was reverted: the suite stalled at 417 of 912 tests for more than six minutes with no failing test, so both are reached and stay exported. The call site is not known yet.

## 2.9.83 — 2026-12-12T19:53:38Z
The suite is green, and each of the four failures that had been accepted as chronic is fixed at its cause. (1) `test/cycles.test.cjs` and (2) `test/providers.test.cjs` failed at load, not in a test: `lib/daemon.cjs` refuses a raw `PRIVATE_KEY` in the environment (fail closed), and this machine exports one, so every file that loads the daemon died before its first test. `test/isolate.cjs` now deletes `PRIVATE_KEY` as it already deleted `*_WALLET_PRIVATE_KEY`; a test that needs a key writes its own into its own keystore, and the guard still refuses a real run. 48 of 48 pass in those two files. (3) The lessons ordering test read `data/lessons.json`, which is in the gitignored runtime folder, so a fresh clone had no study. `test/fixtures/lessons/lessons.json` is a committed sample carrying the two shapes and the two win rates the study measured, and the test points `CHRONOS_DATA_DIR` at it. (4) The engine end-to-end test did not run slowly: the engine it starts exited at once on the same `PRIVATE_KEY` guard, so its helper waited 120 s for a scan that could never start and reported a timeout. With the guard satisfied it passes in 40 s. A timeout here was a stopped child, not a slow test.

## 2.9.82 — 2026-12-12T19:44:00Z
The dead-export rule now sees a name reached without being called by name, in the code and in the tests. It counts property access (`BS.baseUrl()`), destructuring from a require, a re-export, a whole-module barrel, a spread into a default object, and the same shapes inside `test/`. The fixture `tooling/integrity-fixtures/namespace-access` proves both directions: under the old rule it reports `baseUrl` (used only as `BS.baseUrl()`) and `orphan`; under the new rule it reports `orphan` alone, and it fails if `baseUrl`, the destructured name, the re-exported name, the spread name or the test-only name is ever reported again. The self-test gained `expect.not` for that assertion.

Under the fixed rule this tree has **64** dead exports, not 133.

**The first batch was reverted, and this is the record of it.** Twenty names were made internal together (`activate loadState/saveState`, `apipace hostOf`, `autoseal newestMtime`, `autoupdate runnableCopy`, `basis spot`, `batch retryNetwork`, `beat rowFor`, `blockscout endpoints/norm`, `cadence threshold`, `cubudget monthOf`, `daemon portalDetail`, `device download/publish/waitApproved`, `drivepull pullArchive/filters`, `dydx normalise`, `encode dexFor`). The full suite then failed three tests the baseline passed: `device download: written only when the sha256 matches`, `chronos publish refuses an archive no rehearsal approved`, and `the month rolls over on the 1st`. The cause was the rule, not the names: it read test files for `name()` only, so `D.download()`, `D.publish()` and `B.monthOf()` were invisible. The batch was reverted in full, every name is exported again, and the rule now reads `test/` with the same shapes. The next batch is taken from the 64, one small group at a time, with a full suite after each. The seal moved for the revert, the regenerated docs and this entry; `chronos verify` passes against it. `chronos docs` refreshed the generated sections the baseline reported stale.

## 2.9.81 — 2026-12-12T19:26:52Z
VOCABULARY.md now indexes every word that carries money, state or evidence in this console, not only the ones that were already contested. Ten words the liquidation bid and the executor had been using without a definition are defined: `slippage`, `price impact`, `gas ceiling`, `priority fee`, `health factor`, `close factor`, `liquidation bonus`, `collateral`, `kill switch` and `fail closed` (§28–§37), each with its scope, its anchor and the words it may not be used for. Those ten are shared with the aave-keeper-base repository and the file now says so, so a change to one is a two-repository change. The keeper's own vocabulary index (`docs/VOCABULARY.md`) carries the same ten meanings, plus the words Chronos owns (`gap`, `candidate`, `blocker`, `scan`, `mode`, `stage`/`step`, `shipReady`) and the words the console must not borrow. `test/vocabulary.test.cjs` now enforces the index itself: every row must have a `## N. word` section with a Definition, a Scope and an Anchor, and the ten shared words must be present by name. The seal moved because `test/vocabulary.test.cjs` is sealed code; `chronos verify` passes against the new seal.

## 2.9.81 — 2026-12-12T19:23:30Z
The dead-export rule over-reports, and that is now known. The integrity check reports an export as dead when no entry point, module or test reaches it, but it does not see an export reached through a namespace object: `stallSec` is called by the watchdog test as `watchdog.stallSec`, and `baseUrl` is called by `lib/realcheck.cjs` as `BS.baseUrl`. A change that made the 133 reported names internal therefore broke `test/watchdog.test.cjs` and `test/witness.test.cjs`, and the full suite caught it. The change is reverted: the tree and the seal are as they were at 18:15Z, `chronos verify` passes, and those two test files pass. Until the rule reads property access on a required module, a dead export from this check is a candidate, not a fact.

## 2.9.80 — 2026-12-04T01:20Z
The docs now state what was measured today. The heartbeat page says one pass writes one row, replaced on `service`, and
that the line prints the age and the pass number. A new section, "Restarting the engine that runs under PM2", gives the
only restart that replaces the running copy — `pm2 delete all`, then `chronos service install` in the folder that holds
`bin/chronos.cjs` — and names the symptom it explains: PM2 says `online`, the heartbeat never moves. Two troubleshooting
rows carry the same fix. Security says both repositories are public with secret scanning and push protection on, and
releasing says CI has never run a step and the workflow takes its runner from the GitHub variable CI_RUNNER, defaulting
to the hosted label (`ubuntu-latest`). The workflow now uses that expression.
Supabase's new key system: the heartbeat writer and `chronos beat` now read `SUPABASE_SECRET_KEY` first, then
`SUPABASE_SERVICE_KEY`, then `SUPABASE_SERVICE_ROLE_KEY`, and send the key on the `apikey` header (the same value also
goes on `Authorization: Bearer`, so a legacy JWT still works). The new keys are not JWTs, which is why the old code got
`HTTP 401`. A 401 now prints one line that names the key name it used, says which header carried it and says the key
must be the `sb_secret_` one; the value is never printed. `SUPABASE_SECRET_KEY` is a setting, so `chronos set` accepts
it and the docs list it with the dashboard path. `test/beat.test.cjs` proves the header is always present, the name
order, and the 401 line.
The heartbeat moved to the top of every engine pass. `lib/beat.cjs` writes one row to `public.heartbeats` before
the scan and before any chain call — service, mode, pass number, last block and time — so a crash, a hung scan or a
killed process still leaves evidence of the pass it reached, and a failed write is logged without stopping the loop.
The old write sat at the end of the pass, behind a 30-second timer and the sync queue, so the pass that died was the
one with no row. `chronos beat` reads the newest row and exits 1 when it is older than `--stale-min` minutes (5 by
default), printing the age in minutes. `test/beat.test.cjs` proves all four claims.
The vocabulary now reaches money handling and the release claim itself. Six words were added as §21–§26 of
`VOCABULARY.md`: `settled` (a receipt with a successful status, never a broadcast), `reconciled` (profit from the receipt
event and gas from the receipt, or it is not realized), `drawdown` (realized loss per UTC day), `failLoud` (a money path
refuses and names the fix instead of substituting a value), `unresolved` (an incident, an open ledger item, or a check
that did not run) and `shipReady` (four proofs, re-run: files parse, the audit is fresh, nothing unresolved or blocking,
the seal names the shipped version).

The gate gained its fifteenth step, `ship-ready`, and `lib/shipready.cjs` decides it; the step is never cached, so an
inherited pass cannot carry. `test/shipready.test.cjs` fails for each way a tree can look finished and not be. The ledger
understands `blocking` and `unresolved` flags: an open blocking item makes `shipReady` false and fails `openwork` too.

The remaining bare `ready` fields were named for their subjects rather than the docs being loosened: executor readiness is
`executorReady` at every call site (executor, mode, genie, hive, milestones, money, indicators, the TUI, daemon and their
tests), the key agent waits on `keyReady`, an idle roster cell is `available` (with `reportReady`), foresight publishes
`connectionsReady`, and the grants watch asks `connected`. `mock` became `stand-in` in shipped prose (§17), the daily
report separates problem, alert and incident (§13), and one wrong deploy label was corrected (§15).

Prepared, not deployed: `contracts/v3/ChronosFlashArbV3.sol` (V2's four lenders and six routers plus Uniswap V4 as a
swap venue, a guardian that can pause but not unpause, owner multicall, rescue, custom errors) with a deterministic
solc 0.8.24 artifact, `contract/V3-COMPARISON.md`, and `test/contractv3.test.cjs` proving it on the local chain. The live
address is still V2; V3 is consolidated, tested and **not** deployed, and `lib/engine.cjs` cannot encode its new leg yet.
The site gained a read-only `/api/state` route on a public Arbitrum RPC, a seven-step guided walkthrough whose only
chain-verifiable step is the executor/operator one, and `deploy/pack.sh` builds a checksummed offline deploy kit that
refuses `.env` files, raw signing-key names and archives.

1inch is wired as the slow loop the ingested assessment said it must be, and only that. `lib/oneinch.cjs` asks for
`/swap/v6.1/42161/liquidity-sources` and the Arbitrum token list twice a day on the primary device, diffs the protocol
families against `venues.json` (punctuation-blind, so 1inch's `UNISWAP_V3` answers venue `uniswap_v3`) and keeps the
tokens 1inch marks `isFoT` as a blacklist, because a flash-loan leg through a fee-on-transfer token repays less than it
borrowed. `chronos oneinch` runs one pass on demand and prints which families answer a venue here and which do not; the
engine never calls it from a scan, a quote or a send, and `ONEINCH_EVERY_MIN` has a 60-minute floor inside the module so
no setting can turn it into a fast loop. Only a family that was not flagged on the previous run raises a notification.
(The site walkthrough this section describes as seven steps now lists six: the anonymous-read step was removed once the
live ACLs and `verify-real` showed those reads are already revoked.)

Strict mode is audited now, not assumed. `lib/strict.cjs` gained `resolve()`, `audit()` and `chronos strict`: every one of
the 325 CommonJS files under `lib/`, `bin/`, `tui/`, `test/` and the console root is scrutinised for the directive being
the first statement, every relative `require` naming one exact file with its extension inside the console, every bare
`catch`, `.catch(() => {})` and empty `'error'` listener, and every use of generated code. One finding exits 1 and names
its resolution; a stated reason (`/* gone */`) or a counted failure (`noteSuppressed`) is a decision, while a blank
comment is not. The seven embedded `-e` scripts in the tests waive one rule in writing (`// strict-allow: unresolved —`
with the reason the script runs in a sealed copy), each waiver is printed with the report, and a waiver with nothing
left to waive is itself a finding. Ten silent catches became counted ones, and the key agent now refuses to serve a
socket it cannot narrow to 0600 rather than leaving a signer readable by another account.

`VOCABULARY.md` §27 defines what the command measures. Strict mode is the standard a file, a module or the tree is
scrutinised against and it is the strictest one this repository can state: no errors, no syntax errors, nothing
unresolved, prepared to the most rigorous requirements it can name — the directive first, every file parses, every
relative require an exact file inside the console, no failure swallowed. The audit now parses every file as CommonJS
will before it claims anything about it, so a syntax error is the first finding rather than a crash discovered later.

`chronos t0` is the T0 sweep, and it is the money tier's own proof. The 32 files `tooling/lib/tiers.mjs` files as money
and chain each carry either a cut — a source rewrite that removes the decisive behaviour — and the name of the test that
must fail when the cut is applied, or a written gap saying what cannot be proven here and what would close it. The sweep
copies the console, applies the cut, runs that test and requires that test, by name, to be the one that fails: a test
that passes with the file removed proves nothing and is refused. 25 of the 32 are cut-proven (packer refusals, the V2
and V3 compile checks, the T1 split, the daily cap, the HSM low-s rule, the mode holds, the schema's row-level security,
the key bundle's refusal to carry a private key); the 7 gaps are the two Google Cloud scripts, the V1 history pair, the
V3 comparison note, the fork-probe and real-run records — each printed with its reason, none waived.

The GitHub setup and the Firebase ingestion are checked rather than assumed. `.github/workflows/gate.yml` gained the
three settings GitHub documents for a gate that must be safe and must not queue behind itself: `permissions:
contents: read`, so the token cannot write; `concurrency` per workflow and ref with `cancel-in-progress`; and
`workflow_dispatch`, so the run can be asked for by hand while an account-level startup block stops pushes from
starting it. The checkout no longer persists its credential. `.github/dependabot.yml` registers weekly, grouped version
updates for both npm trees and for the workflow actions. `docs/providers/INGESTED.md` now carries the Firebase Hosting
facts that decide what a Firebase notice means: a project-level 10 GB storage and 10 GB/month transfer allowance, the
2 GB per-file ceiling, releases counting against storage, deploys stopping or sites disabling on the free plan, Blaze
billing at $0.026/GB and $0.15/GB, and budget alerts that do not cap the charge. The same section records the web SDK
setup the portal follows: `initializeApp` over a `firebaseConfig` that is written into client code and ships to the
browser, the modular API and its bundler requirement, and `FirebaseServerApp` for server rendering. `test/github.test.cjs`
pins all of it in both directions, and against the inbox recipe that already says this repository holds no Firebase
config.

## 2.9.79 — 2026-12-02T10:05Z
The operations runbook's first-time setup table said step 7 was done when `chronos doctor` shows the executor. It never
was: doctor prints the device, the seal, the policies, the parameters it knows (scan and measurement settings), the
nodes and the services, and the executor is not among them, so the table named a check that does not exist and a
reader could believe the HSM key was wired when it was not. The table now names what proves it — both values present in
`.env`, and `verify-real`'s KMS line passing — and says plainly that doctor does not print the executor. Documentation
only; no code changed and the suite is unchanged.

The rest of the documentation was then audited against the code and corrected where it described behaviour the console
does not have. The routes table now lists all six server functions (vault was missing from the generated table). Fixed:
the exit-code table omitted 78, which the engine and deploy/payout/executor/owner return to stop a service manager
restarting; the owner key was described as never written and `.env`-first, when the resolver is MetaMask → encrypted
keystore → `.env` → typed and `chronos owner save` writes it; LIVE sends were attributed to Cloud KMS only, though the
phone key agent signs when no KMS key is set; `verify-real` was quoted as 12/12, it has 27 checks; the v2 contract's
MAX_LEGS is 5, not 4; the round-trip signature is Ed25519, not HMAC; the dashboard has six tabs; automatic updates run
hourly and install themselves on the phone; the profit guard counts total live sends at a net ≤ $0, not losing sends;
the fourth flash lender is Uniswap V4, not Balancer V3; the seal covers 187 code files plus 7 libraries, not every
shipped file, and packaging refuses logs, `.env`, `data/` and `node_modules` but not stray screenshots or archives; the
`ai-agent` caller, the `pages/` citations and the Google Doc delivery channel named things that do not exist. Stale
counts corrected: 313 planted bugs, 551 tests, 9 logs, 22 operational policies, 10 required numbers, 46 environment
names, 11 venues. Documentation and the routes generator only; no runtime behaviour changed.

The runtime tree was then audited for what it actually installs: `npm audit --omit=dev` reported two high advisories,
both `ws` — ethers 6.17.0 pins ws 8.21.0 exactly, and memory exhaustion from unbounded automatic pong responses is
fixed only in 8.23.0, the first release past every open `ws` advisory. No ethers release carries a newer pin (6.17.0
is the latest), so the version cannot come from a dependency bump: `package.json` now carries an `overrides` entry
pinning `ws` 8.23.0, the lockfile records it, and `vendor/deps.tgz` was rebuilt from that lockfile so the libraries a
device unpacks are the ones the audit passed. `npm audit --omit=dev` now reports 0 vulnerabilities. Advisories remain
in the test-only tree — ganache's bundled `@trufflesuite/uws-js-unofficial` carries its own ws 8.13.0, plus ganache,
solc's tmp and their neighbours — none of which is installed on a device.

That last number was 28 for a while, and not because the runtime tree held 28 problems: the lockfile flagged ganache
itself as a devDependency but left its 364 nested build packages unflagged, so `npm audit --omit=dev` counted webpack,
mocha and api-extractor as production. The lockfile now marks every package outside the nine-package ethers closure as
dev — the same closure the seal and `vendor/deps.tgz` already use — so a clean `npm ci` still installs all 356
packages for the suite and the production view audits at 0. The dev tree keeps its 36 advisories; the console installs
seven libraries on a device, none of them affected.

The totals a reader is told — tests, planted bugs, verify-real checks, logs, environment names, required numbers,
venues, sealed code files and sealed libraries — are now written into the pages by `chronos docs` from the file that
decides each one, and `docs --check` fails when one of them disagrees, so a count cannot go stale again. The generator
itself was wrong: it counted only `test(` lines and printed 534 tests while the suite ran 551, because several files
call the `t(` alias. The same rewrite covers the repository's own README and TOOLING.md, which sit above the console
folder and are skipped where no repository exists. CI now fetches the full history, so the gate's default-branch check
compares this version against main instead of reporting that it cannot see one.
## 2.9.78 — 2026-12-02T01:10Z
The cloud settings guard read names, so a key pasted into an innocuous setting — a count, a model name, a list of public
addresses — passed it: the wrong-file guard never saw the right file with the wrong contents. The value is checked now,
for the shapes a credential takes: a JWT, a 32-byte hex key, a seed phrase, a vendor key prefix (`sk-`, `AIza`, `ghp_`,
`github_pat_`, `xoxb-`, `sk_live_`, `AKIA`), a PEM header, or a password inside a url. 40 hex is an address and stays
allowed; 64 hex is a key and does not, wherever it sits on the line. The three exempt names are exempt from the name
pattern only: a key in `SCAN_EXTRA_TOKENS` is refused like anywhere else. 2 new tests (one per direction), 2 planted bugs.

## 2.9.77 — 2026-12-02T00:35Z
The cloud settings guard read names for credential *words* — PRIVATE, SECRET, API_KEY, RPC_URL, WSS_URL, WEBHOOK, TOKEN,
PASSWORD, MNEMONIC — and a credential does not always say so: `SUPABASE_SERVICE_KEY`, `VERYFI_CLIENT_ID`, `DRPC_ARB_URL`,
`ANKR_ARB_URL`, `CHAINSTACK_ARB_URL`, `GETBLOCK_ARB_URL` and `CHRONOS_FEED_URL` hold one and match none of them, so a
hand-made settings file carrying one of those lines would have been accepted. They are now named in the pattern beside
the words, and `test/gcpguard.test.cjs` holds both directions: every one of the catalog's 48 secret settings is refused,
and the names the script spells out are exactly the catalog secrets the words miss — add a secret whose name holds no
credential word and the suite fails until the script names it too. 2 new tests, 1 planted bug.

## 2.9.76 — 2026-12-01T23:55Z
`chronos cloud-pack` writes a settings file with no secret in it, and `cloud/gcp-setup.sh` refuses any settings file
that carries one — the right instinct, applied by looking for credential-shaped names. Two settings the pack writes on
purpose contain the word TOKEN and hold nothing secret: `CHRONOS_DISCOVER_TOKENS` (a count) and `SCAN_EXTRA_TOKENS`
(public token addresses). So the script that installs the cloud engine refused the file its own phone had just produced,
before creating anything, with a message saying that file held a secret. Both names are now exempt by exact name, beside
the `CHRONOS_SYNC_URL` exemption that was already there; every other credential-shaped name is still refused. The guard
also stopped asking with `grep -q`, which quits at the first hit and — under this script's `pipefail` — closes the pipe
on the writers, so a match early in the file could look like a clean one: it counts instead, and a test pins a secret on
the second line of four hundred. `sh cloud/gcp-setup.sh --check-settings [file]` runs that guard alone, needing no
project, no archive and no network, so the file can be checked where it is written. 6 new tests (the pack is built by
`chronos cloud-pack` itself and must pass; nine real credential lines must not) and 2 planted bugs.

## 2.9.75 — 2026-12-01T23:10Z
Two things 2.9.74 got in the way of. The overview's grants header read `asked now ago` for the first minute after a
check — exactly when you look after running `chronos verify-real` — and now reads `asked just now`, with `asked 45s ago`
and `asked 4m 12s ago` after that. And the block itself lived only in the terminal, so the console could tell you the
database was open without anywhere to copy the fix from: `portal-grants` now writes the same verbatim statements to
`data/live/grants.sql`, next to the last-answer record, one terminated statement per line with nothing else in the file,
so it can be pasted into the Supabase SQL editor as it stands. A run that finds nothing wrong deletes that file instead
of leaving an old block to be pasted over a database that is already closed. `docs/OPERATIONS.md` gains "What turns a
deployment into profit": the ten levers, in the order they matter, for going from a deployed contract to money the chain
can prove — grants closed, Balancer borrowing and direct swaps, gas per trade, the in-block route, the promotion rules,
reading "blocked by" before lowering a limit, a floor above the bill, a funded executor and a cold key, payouts on a
schedule, and receipts rather than quotes. 2 existing tests now guard the new wording and the new file, 3 planted bugs (and two older planted-bug entries that passed
their test list as a single string, so `node --test` was given one argument per character and every run looked caught;
they name their test files properly now and still die).

## 2.9.74 — 2026-12-01T21:05Z
A leak report that names 26 relations still leaves the fix to be typed out. `portal-grants` now prints the statements
themselves — every `revoke` and every `grant … to authenticated` copied verbatim out of `server/schema.sql`, one
terminated statement per line, all the revokes first so a grant is never wiped by a revoke that follows it — under one
line saying where to paste it. The engine's hourly answer (and every `chronos verify-real`) is written to
`data/live/grants.json`, and the console's overview shows it as `DATABASE GRANTS · OPEN / CLOSED / NOT ASKED · asked
4m ago`, so the state is visible without waiting for an alert; a check that could not run is never shown as closed. The
phone alert keeps the one-line summary and points at `chronos verify-real` for the SQL instead of pushing 30 statements
into a notification. 2 new tests, 2 planted bugs.

## 2.9.73 — 2026-12-01T20:10Z
The grants comparison shipped in 2.9.72 still only ran when someone — or the VP's daily pass — ran the real checks.
The engine now asks on its own timer: `portal-grants` runs at start-up and then hourly, on the device that syncs and is
acting primary, and raises one alert while a relation `server/schema.sql` revokes is still selectable by a signed-out
visitor (the notifier keeps it to one alert every 6 h while the answer is unchanged). A pass is silent; a check that
could not run is logged and never reported as a leak; a warm backup or an unpaired engine does not ask at all. The
deployed database can no longer wear a stale grant for a day, waiting for someone to look. 1 new test, 1 planted bug.

## 2.9.72 — 2026-12-01T19:05Z
The portal leak 2.9.71 reported was found by a person running `chronos verify-real`, not by a release: `chain_policies`
and `mainnet_progress` answered a signed-out visitor because the revokes in `server/schema.sql` never took effect on the
deployed database, and nothing compared the two. There is a real check for that now — `portal-grants`: it reads every
table and view out of `server/schema.sql`, asks the deployed database for each one as a signed-out visitor, and names the
relations the schema revokes but the database still lets `anon` select, how many of those return rows, and the command
that fixes it. A grant that answers with no rows still counts: the permission is the leak, the empty table is luck. It is
not in the release gate, because it needs the live project and a network. The half that needs neither is in the gate:
`chronos test` fails when `server/schema.sql` creates a table or view and never revokes `anon` on it, so the next view
added without its revoke is caught before it ships. Run against today's project, the check reports what a person found by
hand, and more: 26 of the 28 relations may still be selected by `anon` (23 answer with no rows, so nothing had leaked
from them yet) and 3 return rows now — `mainnet_progress`, `chain_policies`, `chain_numbers`. 2 new tests, 2 planted
bugs.

## 2.9.71 — 2026-12-01T17:40Z
The fix 2.9.69 printed could not be run. `chronos set CHRONOS_PORTAL_PUBLISHABLE_KEY` answered **unknown key**, because
the key was never in the setup catalog — the checks told you to set a key the setup screen had never heard of. It is a
setting now, format-checked and documented, so the command both checks name works. Two consequences followed from
using a real key. The publishable key built into the console was refused by the project (`HTTP 401: Invalid API key`),
so every device reported the portal as **not run** until someone set a key by hand; the built-in one is now this
project's live publishable key, and `relay-realtime` passes against it (joined `chronos-pool-moves`, so engines receive
pool moves). And the check the dead key had silenced now reports what it was built to find: `chain_policies` and
`mainnet_progress` are readable by a signed-out visitor — the deployed database still grants `anon` on both views,
although `server/chain.sql` revokes it. New guardrail: every "chronos set KEY" the console prints must name a key
`chronos set` accepts. 2 new tests, 1 planted bug.

## 2.9.70 — 2026-12-01T16:05Z
The price-move relay had the same dishonest report 2.9.69 fixed for the portal tables, and one worse bug beside it.
`relay-realtime` built its Realtime url from the built-in publishable key and this shell only, so a key set in `.env`
was never used, and a key the portal refuses never joined the topic — the check sat silent for 15 s and reported **fail:
no join within 15 s**, which reads as a dead relay when the relay was never really asked. It now asks the portal once
with the key it is about to use (`.env` first, then this shell, then the built-in key, the same order as
`portal-backend`), and a refused key makes it say **not run** once, name `CHRONOS_PORTAL_PUBLISHABLE_KEY`, give the HTTP
status and the portal's own message, and print the command that sets it. A key the portal accepts but the relay will not
join is still a failure, and so is a join that times out. `portal-backend` and `relay-realtime` now share the one
key-first probe (`lib/realcheck.cjs`), so the two cannot drift apart again. 1 new test, 2 planted bugs.

## 2.9.69 — 2026-12-01T15:25Z
Two honest-reporting fixes. The portal-backend real check answered a stale or missing publishable key with a list of 21
tables at HTTP 401, which reads as a broken database when nothing was really asked: a key the portal refuses now makes
the check say **not run** once, name `CHRONOS_PORTAL_PUBLISHABLE_KEY` (whether it was unset and the built-in key
refused, or the key you set was), give the HTTP status and the portal's own message, and print the command that sets
it. A valid key refused per table with `42501` still passes as before, and a readable table is still a failure. The
release checklist now says in steps 7 and 8 that the rehearsal sign-off is **per machine**: `chronos publish` reads
only the record on the machine it runs on, so publishing from another device needs `~/.chronos/rehearsals.json` copied
across or a rehearsal run there. 2 new tests, 1 planted bug.

## 2.9.68 — 2026-12-01T14:47Z
Step 7 of the release checklist was optional in practice: `chronos rehearse` existed, but nothing stopped a release
being published without it. A green rehearse now **signs the archive off** — its sha256 goes into
`~/.chronos/rehearsals.json` on the machine that ran it — and `chronos publish` refuses any archive whose bytes are not
in that record. The record is keyed by sha256, never by version or file name: the same version packed again is a
different archive that no rehearsal has approved, and the refusal names both digests and prints the command that fixes
it. A rehearsal that fails signs nothing off, and one that cannot write its sign-off reports itself red instead of
passing quietly. 2 new tests, 3 planted bugs.

## 2.9.67 — 2026-12-01T13:20Z
Release checklist step 7 — “simulate: fresh install, upgrade and the one-command path against a local chain” — was the
part we never ran, because a chain was the price. `chronos rehearse` does the device's side on the archives
themselves: each `chronos-console-*.tgz` is extracted where `go.sh` puts it, checked before `install.sh` can launder a
difference (`verify --install`, then the libraries from `vendor/deps.tgz`, then a plain `verify`), installed with the
real `install.sh`, and then `doctor`, `verify` and the whole gate run on that installed copy; the previous release is
then upgraded in place by extracting this one over it, and the run proves your `.env` and `data/` came through
untouched. Only the release in preparation is gated: an older archive's tests are not this release's to pass. Running it
found two things: a release test that only held in the release tree (2.9.66's own suite failed inside its archive) and a
gate that named a failure log it had never written on a fresh install; both are fixed. It also refuses an archive carrying a `.env`, `data/`, `node_modules/` or a log, and one whose file name
disagrees with the version inside; a release that does not install on its own is never upgraded into. No chain and no
phone: the gate's `install` check only proves the archive verifies, this proves a device can install it, run it and
upgrade it. 6 new tests, 3 planted bugs.

## 2.9.66 — 2026-12-01T12:48Z
The path to profit ranked the wrong route. Candidates were ordered by absolute net at the smallest trade size, and at
$25 the fixed costs dominate: a dead stablecoin triangle (gross −$0.004, gas $0.046) sat on top while a volatile route
whose gap was a fraction of a basis point from clearing sat below it. Distance is now measured in **bps of the trade
size against your floor** — `(floor − net) / size` — which cancels the size and states what the market must actually
do: the $25 triangle needs 40 bps, a $5,000 route with $0.20 to close needs 0.4. `lib/costbreak.cjs` owns the
comparison (`needBps`, `rankClosest`); the console's closest route and the path-to-profit rows uploaded for the portal
both use it; every candidate now carries the floor `decide()` applied (gas-based, not only `MIN_NET_PROFIT_USD`); and
the closest line says how many bps are left. The net ordering is untouched, so “best net” in the indicators, the daily
report and the playbook still means the biggest dollar net. 4 new tests, 2 planted bugs.

## 2.9.65 — 2026-12-01T12:35Z
The console named the wrong blocker. On a phone it reported the closest route — USDC→DAI→USDC at $25, gross −$0.004,
gas $0.046, floor $0.05 — as a venue gap (“the best spreads are on venues your contract has no adapter for (e.g.
Camelot)”), which invites the single most expensive action available: a contract change and a new review. Two faults.
The label came from `reasons[0]`, which is code order — `decide()` checks the adapter before the floor — not severity,
so a route that was simply below its floor was counted and explained as unexecutable. The fix text was worse: a
hardcoded example naming Camelot, the one venue that has an adapter (`venues.json` `camelot_v2`, pair-direct, 30 bps
measured on chain; `algebra_v1` quote-only; `v2probe.cjs` wires `CAMELOT_V3_FACTORY` mode 2). The blocker is now chosen
by **shortfall** — the reason with the fewest dollars still to close, the wall the market would clear first — and the
fix names the **actual** venue ids taken from the rejection itself, so a supported venue that is only not allowlisted
gets its owner call instead of a contract change. And a route whose **gross is already negative** is no longer offered
a venue fix at all: it says plainly that the pools' fees cost more than the gap is worth, in dollars and basis points,
and that it stays negative at every size and on every venue. 3 new tests, 3 planted bugs.

## 2.9.64 — 2026-12-01T10:09Z
A device could not verify the release it had just installed — and `install.sh` resealed over the difference, so the
install re-established trust instead of checking it. Both causes were in the seal the archive carried, and installing
2.9.63 the way a phone does found them. **Libraries:** the sealed set was every lockfile entry not marked dev, which is
326 packages on the release machine, because ganache is a devDependency whose 364 nested entries are mostly *not*
marked dev; `vendor/deps.tgz` ships 7. The seal now records the production closure — this package's own dependencies
and what they load, resolved the way npm resolves them, without the type definitions the bundle trims — so the set is
the 7 the bundle unpacks and a clean device matches its own seal. **Files:** `chronos build` copies the repo-root
`POLICIES.md` into the archive, but the seal's shipped list is computed inside the console folder, where that file does
not exist on the machine that seals, so every install reported the release's own policy file as foreign and told the
owner to move it to `~/quarantine`. The seal now lists it. Packaging could not see either, because its proof ran
`verify --install` before any library was unpacked and only read the last line; the gate has a twelfth check, `install`
(step 10), that builds the archive that would ship, unpacks it with `vendor/deps.tgz` exactly as a device does and
requires a plain `verify` to exit 0, while an installed copy says **not checked** rather than guessing. The checklist
now seals and packages (step 5) before the gate (step 6), because that check builds from the sealed tree. 3 new tests,
3 planted bugs.

## 2.9.63 — 2026-12-01T05:10Z
The release gate now refuses to ship a version the default branch has never seen. `main` had been left at **2.9.50**
while 2.9.51–2.9.62 went out, because nothing in the release path ever looked at it; it is at 2.9.62 now, tagged
`v2.9.62`, and a new gate check (`default-branch`, the second one) reads this repository's record of `main`, compares
its `package.json` version with the one being released in CHANGELOG order, and fails when `main` is more than the
release in preparation behind — the fix names the exact pushes, and `docs/RELEASING.md` step 9 is the procedure. It
reads git only, so an installed copy says **not checked** rather than guessing, and so does a copy with no `main`
recorded. The checklist itself was corrected: step 6 named `sh package.sh`, a file that has not existed since packaging
became `chronos build`, and step 5 left out the gate it now names (`chronos release-check --fresh`, which runs the suite
and the planted bugs itself). The gate's header lists all eleven checks it runs; it had listed nine and named
`package.sh` too. 3 new tests, 1 planted bug.

## 2.9.62 — 2026-12-01T03:45Z
A cell can submit a report that opens with a cell id. `chronos genie cells submit HEX-17-CODE-AUDIT "HEX-17-CODE-AUDIT gate
report …"` used to hand an empty body to the submit step, because the target filter (`isTarget`) ran over every word and
threw away each one shaped like a cell or an agent — the body was emptied, `selfCheck` failed on "too short to review",
and the cell was told its own quality check had not passed. The split now counts exactly **one** target: the first cell-
or agent-shaped word after the action, wherever it sits, and only that word is removed from the body, so a report that
begins with `HEX-…` and a body that names `genie` or `team:sre` mid-sentence both survive intact. It lives in
`lib/roster.cjs` as `parseCellsArgs()` instead of inline in `bin/chronos.cjs`, so the rule is testable; `--from` and
`--source` values still never become text. Nothing about the lifecycle changed — Genie alone assigns, wakes, accepts or
rejects, and a cell still cannot submit before it is active. 1 new test, 1 planted bug.

## 2.9.61 — 2026-12-01T02:35Z
The reason line now tells the truth when the release base is stale but the build is already current. A device whose
`CHRONOS_RELEASE_BASE` (or `SUPABASE_URL`-derived address) points at an older project asks that project for the newest
release, so it cannot learn whether a newer one exists anywhere else — and `behindReason()` used to call that "behind",
which accused a build that may be the newest of the lot. It now says **`not checked`**, names the build it is, names the
address it asks and the canonical service it should ask, and says plainly that a current build looks stuck exactly the
same way; the fix is still `chronos set CHRONOS_RELEASE_BASE …`, then `chronos update`. `behind` is now reserved for the
case the device can actually establish: the canonical service answering with a newer version. `chronos update` prints
the line with this build's version before it refuses the stale base. 2 new assertions, 1 updated test.

## 2.9.60 — 2026-12-01T01:20Z
A device on an old build can now say **why** it is behind instead of only "nothing to download". `behindReason()` in
`lib/device.cjs` returns one read-only line — it never downloads, installs or writes anything — naming the case that
kept this device back: a release base that is not the canonical service (a stale `CHRONOS_RELEASE_BASE`, with the
`chronos set CHRONOS_RELEASE_BASE …` command that fixes it), a device your portal has not approved (worded `not
checked`, never claiming the build is current), automatic updates switched off (`CHRONOS_AUTO_UPDATE=off`), or simply
that the published release is newer, in which case it says `chronos update` verifies the sha256, keeps your `.env` and
`data/` and reseals the code. `chronos device` prints it under the newest-release line; `chronos update` prints it
before it refuses a stale base, so the command a stuck phone runs is the one that answers. 5 new tests.

## 2.9.59 — 2026-12-01T00:05Z
One word, one meaning: `assign()` now reports the target's kind exactly as `kindOf()` names it — `cell` or `agent` — instead
of the internal display class (`engine`, `specialty`, `agent`) that made the same HEX cell a different thing depending on
which call returned it. `delegate()` inherits the fix. Every other lifecycle call still returns its own state and hash.
1 new test covers all seven id shapes (engine cell, specialty cell, overseer, engine, team, specialist and department
agent) and asserts `kind === kindOf(id)`. Nothing about the roster's states, delegation rules or the shared store changed.

## 2.9.58 — 2026-11-30T23:20Z
The roster is now one live mesh, not one list of cells beside a list of agents copied by hand. **Every agent has a real
state**: all 28 carry their own record beside the cells in `data/genie/roster.json` — `ready` (idle at its standard
state) · `active` (Genie gave it an objective) · `submitted` (a self-checked report waits, with its sha256) ·
`dormant` (Genie accepted it) — and `assign`, `submit`, `accept`, `reject` and `wake` work on an agent id exactly as on
a `HEX-…` cell (`team:sre`, `dept:risk`, `specialist:auditor`, `engine:watchdog`), still through Genie alone (any other
caller throws). `lockAll` parks the agents at their idle as well as the cells, and `summary()` reports both sets of
counts. **The team, department and specialist lists are derived, never copied**: `lib/roster.cjs` reads the eight team
agents (mandate, triggers, skills) from `lib/team.cjs`, the seven departments (title, mandate, logs) from
`lib/company.cjs`, and the seven specialists from `lib/foresight.cjs`, so a new trigger, department or specialist
appears in the roster with no second edit. **Shared learning reaches Genie's answers**: `answer()` and the
deterministic path take the one hash-chained store every cell reads, quote a matching fact with the cell that learned
it and its source, and stay silent when nothing matches — the AI is handed the same `<shared>` block, and the persona
names it. `chronos genie cells`, `genie ask` and `genie chat` print and pass the agents' states alongside the cells'.
4 new tests.

## 2.9.57 — 2026-11-30T21:10Z
The roster exists as one list. `lib/roster.cjs` composes the fifteen engine cells from `lib/hive.cjs` with five
**specialty cells** taken from the owner's own Drive taxonomy — error resolution (Drive CELL XII / XVII, wired through
`lib/resolver.cjs`), code audit (CELL MU / LAMBDA, wired through the gate and the planted bugs), capital & credit
(CELL NU), governance (CELL XV, wired through `lib/policies.cjs`) and the property-deed/title-defect scan
(HERITAGEDEED + the CA distressed-properties dossier) — each with its purpose, its capabilities, the cell it serves
and an honest `built: wired | planned` flag; the two unbuilt cells name exactly what they need and say **not built**
rather than pretending. It also lists all 28 agents (5 engine agents, 8 team agents, 7 specialists, 7 departments)
with what each serves, and **Genie is the only delegator**: `assign`, `delegate`, `wake`, `accept` and `reject` throw
for any other caller. Every cell's lifecycle is explicit — `ready` (idle) · `report-ready` (a standing report is
prepared) · `active` (Genie gave it an objective) · `submitted` (a self-checked report waits) · `dormant` (Genie
accepted it, the accepted report kept with its sha256). `chronos genie cells` prints the whole roster and its state;
`--prepare` builds each standing report from the console's own facts and locks the standard idle state without waking
work in flight; `--json` emits it for another tool. Learning is shared: `learn` appends one hash-chained fact to
`data/genie/learned.jsonl` and every cell reads the same store, so one cell learning something is every cell knowing
it, with `verify` naming a tampered link. `chronos genie ask`/`chat` now receive the roster, so Genie names the cell he
would wake. 6 new tests.


Genie now has a photographic memory. `lib/recall.cjs` ingests every record this device holds — the signed engine state
key by key, every journal turn, the on-chain record with its transaction hashes, the research and market caches, the
venue registry, the shipped documentation section by section and the JSON under `data/` — verbatim, in
4,000-character chunks so nothing is truncated, each entry carrying its exact location and a sha256. It adds the
public indexes the console already speaks to (Blockscout without a key, Etherscan with yours) and reports every other
source as a gap with the reason: no key, off, unreachable or not probed. `chronos genie recall` prints the coverage
ledger and writes the index (`data/genie/recall.json`, mode 0600, sealed); `chronos genie recall "…"` answers with
the matching records quoted and cited, and when nothing matches it says **not in memory** and names the read that
would measure it — it never paraphrases a record it does not hold. `chronos genie ask` and `chat` pass those hits to
the brain (and quote the first one verbatim when no key is set), and the honeycomb's memory cell counts the records.

## 2.9.55 — 2026-11-30T19:30Z
The Honeycomb now reads the console it is drawn from. `lib/hive.cjs` gains `collect()`, which fills every cell's facts
from what this device already holds — the HMAC-signed engine state (nodes, the 423-pool market count, the last quote
round, the executor), the `.env` keys, the portal configuration, the journal, the documentation archive and the money
models — so a healthy install shows fifteen measured cells instead of a wall of "unknown". Counts are split into
**ok · degraded · failing · unmeasured**; "unmeasured" is never counted or worded as a failure, and each such cell
names the command that would measure it. The guard cell now fails only on a real integrity, policy or crash-loop
breach (not on a missing executor), a fresh journal is a fresh journal rather than a fault, and an empty live node
probe no longer hides the last signed one. `chronos genie hive` and `chronos genie email` both end on **one ask** for
the owner — the first real fault, failing before degraded — with the other routes listed above it. The letter gains
separate Failing and Unmeasured KPI cells, an "unmeasured" pill instead of "unknown", and the same single ask before
its signature. `GENIE.md` and the imported honeycomb notes describe the new counts.

## 2.9.54 — 2026-11-30T18:20Z
Genie now has a memory, a honeycomb and a money policy. Every exchange is appended to a sha256-linked journal
(`data/genie/memory.jsonl`), recalled when the next turn touches the same subject, and opened in the letter with
"since we last spoke"; `chronos genie memory` shows it, `--new` starts a thread, and `chronos genie push` copies it to
two new tables (`genie_threads`, `genie_messages`, RLS owner-only) whose SQL ships inside `server/schema.sql`
(printed alone by `chronos genie tables`). The Honeycomb
is deployed as fifteen cells (`lib/hive.cjs`): each subsystem has one duty, one health signal, the command that fixes it
and what it needs from you, and **HEX-08-PICKLE-RICK** is the resolver cell that refuses to report a problem without a
route out. `chronos genie hive` prints it. `chronos genie money` reads `lib/moneypolicy.cjs` and
`docs/MONEY-POLICY.md`: fourteen real-money rules (each naming the code that enforces it), nine profitability models
with their arithmetic and what each still needs, and untapped leads that are either measured or say which read would
measure them. `GENIE.md` is the root file Genie answers from and is indexed with the docs. The voice is yours:
`chronos genie voice --sex female|male|neutral --accent en-GB` persists to `.env` and drives `chronos narrate`
(macOS named voices, Android language tag). `chronos genie learn <file|folder>` indexes your own documents — secrets
skipped by name, every text scrubbed. The letter gains a preheader, a reference line, a four-cell KPI strip, the memory
paragraph and a signature block. Nothing here signs, deploys, lends or sends funds.

## 2.9.53 — 2026-11-30T17:05Z
Genie can be talked to. `chronos genie ask "…"` answers one question and `chronos genie chat` keeps the conversation
going; both read the same six sections as the briefing, the troubleshooting guide's current findings and the shipped
documentation. Every answer is grounded: a dollar amount only from a verified receipt, an exact command for the next
step, and an honest "I do not know" when the facts do not settle it. With any AI key set it asks the brain and varies
its wording; with none set, or every key resting, it answers from those facts itself and says so. The brain now rotates
five OpenRouter keys, **OPENAI_API_KEY** and **GEMINI_API_KEY/GOOGLE_API_KEY** (OpenAI-compatible) alongside
ANTHROPIC_API_KEY, each the fallback of the others. `chronos genie email` writes an enterprise-formatted letter —
header, six sections, what is left, the next command, and a plain statement about money — and files it as one signed
report row, so Supabase's existing trigger sends it through Resend with the key in Vault. `--dry` prints it without
sending. Nothing in this release signs, deploys or moves funds; the conversation writes no files and stores no URL.

## 2.9.52 — 2026-11-30T16:20Z
The commands are now sections of one brain, and there is one front door to them. `chronos genie` reads the signed engine
state, the company's own decisions and the engine log in one pass and prints six sections — **engine** (`chronos phone`),
**trading** (`chronos scan`), **cash** (`chronos progress`/`payout`), **risk** (`chronos doctor`), **build**
(`chronos release-check`/`update`) and **company** (`chronos assist`) — each with its state, its evidence and the command
that owns it. Below them: the next real actions, in the order that unblocks the most, each with the exact command. It
writes that plan as `data/genie/brief.json` and `data/genie/next.md`, so the next login starts from the same steps, and
`--open` opens your portal (https only) without ever storing the URL, a key or a signature. The dashboard's Overview now
starts with the same briefing, so it is the first thing on screen. It makes one promise in code: a made number only ever
comes from a verified receipt (`test/genie.test.cjs` asserts it), and an action is only offered when the fact behind it
is present. Read-only: it scans nothing, signs nothing and sends nothing.

## 2.9.51 — 2026-11-30T15:55Z
`chronos cadence` no longer only reports a long gap; it names what filled it. Every timestamped line between two scans
is read from the same engine log and the ones that are a wait or an error are classified: **plan pace** (`plan pacing: …
allows one scan every N s at most`, and the new `plan pace: every node is at its plan pace` line the daemon used to take
silently), **rate limit** (`… is at its plan limit`, a 429, every node cooling down), **scan error** (`scan error …`, a
node failure, the backoff that follows) and **restart** (`running: … pools`, `start-up:`, `init error`, safe mode, a forced
stop, the watchdog's restart, a settings change). A gap over three times the median (never under a minute) shows its two
scan times, a count per reason and the first lines verbatim (redacted); a gap with nothing in it says so instead of
guessing, and a stall still open when you run it is reported as open. Read-only; `--min SECONDS` moves the threshold.

## 2.9.50 — 2026-11-30T16:40Z
The quote-budget setting shipped in 2.9.49 is gone. It existed on the theory that quoting fewer routes would buy cadence; the
measurement says otherwise — a budget of 120 cut quotes by a third but RPC requests only from 88 to 78 (the cost is
spread across discovery, pool states and balances), while survivors fell from 135 to 46. Trading detection for 11% fewer
requests is a bad trade, so the setting, its three tests and every claim about it are removed; a route is quoted again,
exactly as before.

What replaces guesswork is a reading, not a knob: the engine now logs one line per successful scan
(`scan ok · block N · ms · quotes · node KEY`) and `chronos cadence` (alias `gaps`) prints the median, mean, min and
max gap between those timestamps, plus scans/hour, from the log the engine actually wrote. Read-only, and it says
"no scan lines yet" rather than inventing a zero.

## 2.9.49 — 2026-11-30T16:05Z
Scan cadence was reported from an invented constant: `chronos nodes` printed "one scan every 3161 s at most (236
requests a scan)", so a quota looked like a measurement. Every scan now records what it really spent
(`data/live/scan-cost.json`: RPC requests, calls, quotes), and that measured figure is what `chronos nodes` and the
per-provider pace line use; with nothing measured the line says "estimate" instead of pretending. Measured on 460
routes: **2,103 quotes in 88 RPC requests, 8.2 s** — which is what makes the SwiftNodes free plan's pace 1179 s a scan,
not 3161 s. Nothing else changed: every route is still quoted.

## 2.9.48 — 2026-11-30T15:10Z
All six edge functions are now the repo bundles, deployed through the Management API and read back byte-identical:
alerts/decisions/ingest/insights v3, vault v5, release v2, every one `verify_jwt false`. Each answers an unsigned POST
with 401 "stale or missing device signature", so the signature check survived the redeploy. DEPLOYED.json records the
hashes, and the suite already fails if any bundle drifts from what is deployed.

## 2.9.47 — 2026-11-30T14:05Z
The `release` function went from v1 to v2 without a Supabase CLI: the bundle produced by `chronos bundle-functions` was
sent as the function body through the Management API and came back `version 2, verify_jwt false`; `DEPLOYED.json`
records it. Its env is the platform-injected set, so it reads the project that actually holds 2.9.46.

## 2.9.46 — 2026-11-30T13:40Z
`chronos bundle-functions` turns each edge function into one deployable file with its `auth.ts` inlined, hashes it, and
refuses if any relative import is left — the step whose absence made it tempting to retype signing code by hand. It
also lets `CHRONOS_RELEASE_BASE` be set with `chronos set` (the key existed only as an environment variable, which is
why that command answered "unknown key"). A test asserts the `release` bundle is byte-identical to what is deployed,
so a drifting function fails the suite instead of the phone.

## 2.9.45 — 2026-11-30T13:10Z
`chronos update` now prints the release base it is about to use and refuses to run unless that base is the canonical
release project, so a stale `SUPABASE_URL` can no longer turn "the wrong project has no newer release" into the
silent message "nothing to download". Self-hosted release services still work through an explicit `--force-base`.
Four tests spawn the command with a stale base (exit 2, base printed, nothing installed), with a stale
`SUPABASE_URL` (base unchanged), with the canonical base, and with `--force-base` (not refused).

## 2.9.44 — 2026-11-30T12:50Z
Two corrections. The help guard now knows `--version` is `version`, so the gate stops failing on the command the runbook
names; and the suggested `MIN_NET_PROFIT_USD` moves from 0.05 to 0.75 — the flash premium plus gas at the screening
size — with POLICIES 17 and three tests that fail if a suggestion ever drops below the money a trade spends before it
earns. 2.9.43 was published with a red gate because a shell pipeline hid the exit status; this one is gated with the
status checked.

## 2.9.43 — 2026-11-30T12:35Z
`chronos version` (and `--version`) exists: the runbook and every support step told people to run it, and it was not a
command. One test spawns the CLI both ways and checks it prints the version in package.json, so a doc can never again
name a command the binary does not have without the suite failing.

## 2.9.42 — 2026-11-30T12:20Z
Why devices stopped seeing updates past 2.9.23: `lib/device.cjs` derived its release address from `SUPABASE_URL`, so
a phone whose .env named an older project asked that project for `latest` and was correctly told nothing newer
existed. Sync and releases are separate addresses now — `CHRONOS_RELEASE_BASE` or the built-in project the
installer is served from, never the database URL. Three tests pin it, including the exact `SUPABASE_URL` that
caused this.

## 2.9.41 — 2026-11-30T12:05Z
The default cloud is now `cgahfflzotplqsanetbb`, the project that actually holds the releases (2.9.40 at
2026-11-30T11:53:59Z), the 18-table schema and the approved device — the old default served a stale installer from a
project this account cannot reach. `go.sh`, the installer one-liner in the README, the portal URL used by real
checks and the operations notes all move with it; `CHRONOS_RELEASE_BASE` and `CHRONOS_PORTAL_SUPABASE_URL` still
override, so nothing is pinned.

## 2.9.40 — 2026-11-30T12:05Z
`registry-fix` is now tested end to end, not just at its helpers: on a real file in a temp directory the test asserts the
backup exists and holds the original bytes, that the relabel and the address pass both land, that an entry already
carrying a correct label keeps it byte-identical, that a re-audit which stays dirty reports remaining/stuck and a
non-zero exit, and that a missing registry is exit 2. The relabel now runs before the address pass, because the lines
still carry the old addresses when it looks for them; `exitCode()` is shared by the test and the command.

## 2.9.39 — 2026-11-30T11:40Z
`chronos registry-fix` now repairs a mislabelled venue too: it reads `factory()` from the pool, matches it against
`venues.json`, and rewrites the exchange literal on that entry to the proven id — so a pool sitting in your registry
as SushiSwapV3 while belonging to the UniV3 factory comes back as uniswap_v3 instead of staying red forever.
Address substitution still happens first, the backup still precedes any write, and the re-audit still decides the
exit code. Every line it prints is ISO-8601 stamped.

## 2.9.38 — 2026-11-30
`chronos registry-fix`: repairs what `chronos audit` flags using addresses the chain supplies, copies `src/registry.ts` to a
timestamped backup first, re-audits after writing, and exits non-zero unless the registry is genuinely clean. Dry run by
default; `--yes` writes. `registry_fix.cjs` joins the sealed code list, which the wiring guard had been flagging.

## Version map
Each version is a milestone your live data proves (your portal's "Road to mainnet" shows which are met), not a
feature list. A version number is used only once its milestone is real.

| Version | Milestone | Proven by |
| --- | --- | --- |
| 2.9 | Foundations: one contract rule, alerts to your portal, executor hand-off, path-to-profit data, insights, watchdog, road to mainnet | this release |
| 3.0 | Contract v2 live on Arbitrum One; every real check passes against your own address | Road to mainnet steps 2 and 3 |
| 4.0 | Cloud HSM engine live: VM running, KMS executor an operator with gas, both engines reporting | steps 4 and 5 |
| 5.0 | Profit gap closed in the model: measured gas per leg, sizes that fit each pool, the cheaper lender per route | the Path to profit panel shows routes at or above your floor |
| 6.0 | Speed: act on the block feed before a full scan, prepared calls, two nodes racing | shadow runs reach simulation within the same block |
| 7.0 | Shadow wins on mainnet and LIVE by your promotion rules | steps 6 and 7 |
| 8.0 | First profit verified from receipts, 30% to the tax reserve | step 8 |
| 9.0 | 30 days net positive, risk limits holding, payouts running | 30 days of executions |
| 10.0 | Scale: contract v2 independently audited before more capital; more strategies and assets | the audit report |

## 2.9.37 — 2026-11-30
`chronos watch-logs`: the 30-minute review §15 requires, as a command. It reads unresolved incidents, the portal rows
(heartbeat older than 15 min, a queue with no flush for 10), the last 200 daemon log lines and the narration, writes
ONE finding per pass (including "nothing to report"), and escalates an id once it appears three runs in a row.

## 2.9.36 — 2026-11-30
The V2 leg now asks the pair for its own output: `getAmountOut` is called by staticcall (optional in V2) and the
per-factory constant is only the fallback for pairs without it, so a fee set 1 bps high can no longer under-ask and
leave the difference in the pool. Compiled with the shipped settings (solc 0.8.24, paris, viaIR, 200 runs): 13,633
bytes, mirrored to `contracts/v2/` so the gate compares one build in both places.

## 2.9.35 — 2026-11-30
An audit of the V2 leg found the contract computes a pair's output itself from the factory fee (`ChronosFlashArbV2.sol`
line 368: `inWithFee = amountIn * (10_000 - feeBps)`, then `pair.swap(0, amountOut, …)`), so a factory fee set **above**
the pair's real fee asks for less output than the pair owes and leaves the difference in the pool — a silent donation,
not a refusal. A fee below the real one asks for more than the pair pays and reverts (gas only). Two consequences are
encoded now: the unblock notes say what the code does instead of the opposite, and Camelot legs go through Camelot's
router (which uses the pair's own maths) rather than pool-direct with a guessed constant fee. Also: the stop grace
 timer is cleared on a clean shutdown so it cannot exit a restarting process, and the headless plan now lists every step
it only named instead of reporting it as done.

## 2.9.34 — 2026-11-30
The headless plan is now pinned by tests: injected deps prove that with `plan: true` the only command that runs is the
read-only `verify-real`, every step that would ask or send appears as `would run: chronos …`, and the leftover list
names each one. The `--yes` flag is in the help line.

## 2.9.33 — 2026-11-30
`chronos mainnet` works without a terminal. In cron, a service or an ssh session with no pty it used to refuse outright
("run it in Termux"); now it runs as a headless plan: the read-only checks (`verify-real`, device status, what .env
holds) run for real, and every step that would ask a question or send a transaction is printed as the command to run
(`would run: chronos deploy --v2`) and counted in the "left" list. `--yes` asks for the same plan in an interactive
shell. Nothing headless can sign: the plan has no path to a send.

## 2.9.32 — 2026-11-30
The fast lane now has a real share of the month instead of none. 30M CU a month is 433 full scans at 69,212 CU each,
so at the 100-minute pace there was nothing left for a re-check. `CHRONOS_FAST_BUDGET_PCT` (default 30) reserves that
share: 9M CU for the lane, 21M for full scans, and the watchdog is stretched to whatever the full-scan share affords
(303 scans = 142.6 min). Pacing and reservation therefore always add up to the same month, and each kind of scan is
weighed against its own share, so neither can eat the other's. At 30% the lane buys 4,500 re-checks a month (one every
9.6 min) if a re-check costs 2,000 CU, 1,800 if it costs 5,000, and 450 if it costs 20,000 - the daemon now measures and
logs what a fast re-check actually costs, which is the number that decides whether the lane is worth its share.

## 2.9.31 — 2026-11-30
Route screening charged every cycle Aave's 5 bps even when a zero-fee lender the deployed contract is wired to could
fund it, so a 3 bps gap that Balancer, Morpho or Uniswap V4 would have made profitable was dropped before it was
quoted. The screening threshold now uses the cheapest lender the contract can actually call for that asset (and no
lender at all when it cannot call one), matching the lender the optimiser then picks. The fee audit against each
provider's documents: Aave V3 charges 5 bps on `flashLoanSimple` (read live from `FLASHLOAN_PREMIUM_TOTAL`, applied to
the borrowed amount and rounded up as the pool does), Balancer V2 reads 0 bps on Arbitrum today, Morpho Blue and
Uniswap V4 flash accounting charge none — the model now uses those real fees from the first quote instead of Aave's.

## 2.9.30 — 2026-11-30
A stop is now prompt whatever the engine is doing. `SIGTERM` used to set the flag and wait: if a scan was inside a
provider's retries (the `eth_getLogs` 403 on OverWallet retried for minutes), or the watchdog was 100 minutes away, the
process stayed up until it was killed. Now the handler sets the flag, destroys the providers so in-flight calls reject at
once, and arms a 5 s grace timer that exits anyway (`CHRONOS_STOP_GRACE_MS`). Verified on this device: exit 2 ms after
`SIGTERM`. The month's provider capacity is now a budget the scanner spends against (`lib/cubudget.cjs`): every scan's
CU is its call count x 26 and is kept in `data/live/cu.json`, rolled over on the 1st, and a full scan or a fast re-check
that the month cannot pay for is skipped with a log line instead of overrunning the plan. `CHRONOS_CU_BUDGET_MONTH`
defaults to 30,000,000 (Alchemy free), so the fast lane can no longer quietly spend the month: at 100-minute pacing the
watchdog scans already use it, and the lane says so when it is asked for more.

## 2.9.29 — 2026-11-30
The trigger tally counts itself under the right key: a watchdog scan incremented `poll` but the line printed `watchdog`,
so the first scan of a run said `feed 0 · watchdog 0`, and it measured "quiet" from a feed that had not connected yet
(printing 1,796,025,992 s). A watchdog scan now says either `the feed was not up yet` or the real quiet time, with the
running `feed N · watchdog M` and how many swaps the feed saw (pool vs router). Nothing else changed.

## 2.9.28 — 2026-11-30
The sequencer feed now catches real swaps, not just transactions sent straight to a pool. A transaction that names two
of the scanner's tokens in its calldata is a swap, whichever router carried it: the addresses are read out of the
arguments (every offset, so nested payloads such as Universal Router's inputs and 1inch's data are covered), the token
pair is looked up in an index built from the pool list, and the pools for that pair are the ones the fast lane
re-checks. Measured on the live feed with this device's 423 pools and 20 tokens: 522 transactions decoded in 45 s, **38
swaps matched, 0 of them pool-direct and 38 through routers** (about 51 a minute). Transfers and approvals still do not
match, because one token in calldata is a transfer and two is a swap. The daemon logs what the trigger earns: each feed
started scan says whether it was a router or a pool swap and carries the running `feed N vs watchdog M` tally, and a
watchdog scan says how long the pools have been quiet and how many swaps the feed saw. Because kicks are now frequent,
the fast lane keeps its own floor of one re-check per `HOT_SCAN_MS`. `verify-real`'s `sequencer-feed` check still
covers the decode.

## 2.9.27 — 2026-11-30
The feed pacing settings accept a whole free-tier month: `CHRONOS_FEED_MIN_GAP_MS` now takes up to 9 digits (so
6,000,000 ms = 100 minutes is a valid value) and `CHRONOS_FEED_WATCHDOG_SEC` up to 7. One full scan is about 69k CU, so
30M CU a month is ~432 scans: a 100-minute gap and a 100-minute watchdog hold that ceiling while the feed still decides
which minutes are spent. Nothing else changed.

## 2.9.26 — 2026-11-30
The scan starts when the market moves, not on a timer. Arbitrum's own sequencer feed (`wss://arb1-feed.arbitrum.io/feed`,
free, no key, no quota) is read in-process: its frames are decoded down to the transactions (kind 3 batch, 8-byte length,
kind 4/5 entries) and a swap in one of your pools starts a full scan at once, at most one every
`CHRONOS_FEED_MIN_GAP_MS` (2 s). The RPC block poll stays behind it as the watchdog: a full scan runs anyway after
`CHRONOS_FEED_WATCHDOG_SEC` (180 s) of quiet, and if the feed goes silent for `CHRONOS_FEED_SILENT_SEC` (30 s) the log
says the poll has taken over. The feed also drives the fast lane, so no `wss://` node is needed for block-triggered
scans. Every feed-started scan logs `feed → scan N ms · sequencer block X → scan block Y · scan Z ms`, and the last 240
samples are kept (p50/p95 in the portal's block-feed status). `CHRONOS_SCAN_TRIGGER=poll` keeps the timer in charge;
`CHRONOS_SEQUENCER_FEED=off` stops using the feed. `verify-real` gains `sequencer-feed` (opens, decodes real
transactions, names its block). Measured here: feed open 283 ms, 28 frames and 72 transactions in 9 s.

## 2.9.25 — 2026-11-30
Your nodes can be a fallback chain instead of a burst pool: `CHRONOS_SCAN_MODE=fallback` walks your order one node at a
time — the first live node carries every read, the next is used only when the one before it fails or cools, and the
first is preferred again the moment it recovers. Quotas are spent one node at a time, so the free fallbacks last and no
request is split across nodes. Free plans come before plans nobody declared, and a plan that bills past its allowance is
never in the chain. `burst` (the default) and `paced` are unchanged; the daemon log names the chain it built and why a
node was left out, and `verify-real` checks the same set.

## 2.9.24 — 2026-11-30
The scan now says where a route's cost actually is, in bps of its size: pool fee, price impact, the loan fee that will
actually be charged (0 when a fee-free lender is picked) and gas — plus the price gap the pools offered before any of
that. "What has to fall" is answered with a number and a name instead of a single impact figure next to a flash-loan
column that is almost always zero. The per-leg pool fee comes from the same model the cycle graph prices with (the V3
tier, or the measured V2/Curve fee for that venue), and an implausible probe is reported as an unknown fee rather than
a free leg. The header no longer calls the Aave fallback "the premium": it lists every lender's fee available at that
block.

First live run: the stable routes need 44.5 bps at $200 (pool fee 33–35, impact 8, gas 1.5, loan 0) against a 36 bps
gap on offer — short by 8.5 bps. The 30 bps Camelot fee is the wall, not the loan.

## 2.9.23 — 2026-11-30
One folder can now be both sealed and testable. The seal records the package list it was taken with and verifies exactly
those bytes, so the dev tools the suite needs (`npm ci`) no longer make `chronos verify` report a difference for
packages installed after the seal. `install.sh` replaces only the runtime packages `vendor/deps.tgz` ships and keeps
everything else, and its first step — the seal check — accepts a library difference only with `--replace-deps`, i.e.
only when the next step overwrites those packages from the sealed bundle. That difference is printed, never hidden,
and plain `verify` still refuses a changed library. The install-time test pins all three behaviours explicitly.

## 2.9.22 — 2026-11-30
A release can be built here and proven before it is sent. `chronos build` packs the sealed console into
`chronos-console-<version>.tgz`, refuses when any code differs from its seal, carries `POLICIES.md` inside the archive
(the 48-law test reads it two folders up, so an archive built without it failed that test while the repo passed), and
extracts the result to run the same `verify --install` a device runs before installing. Nothing installed, generated or
private travels: no `node_modules`, no `data`, no dotenv values — the `*.example` template is packed because the
settings test reads it.

The example env is tracked in git now: `.env.*` used to swallow `.env.scanner.example`, so a fresh clone failed the
settings check for a file that had never been in history. The ignore rule exempts `*.example` templates.

The library seal is taken over the package list recorded at seal time, so installing the dev tools the suite needs
(`npm ci`) no longer makes `chronos verify` report a difference for packages added afterwards.

## 2.9.21 — 2026-11-27
The shadow preflight now checks the two owner settings a pair/pool-direct route depends on: a Camelot-style V2 pair
factory must store the scanner's measured fee (the measured value or measured + 1, the rounding `deploy` uses), and a
Dromos/Ramses CL factory must carry fee 0 with `v3Lookup` mode 1 so the contract resolves the pool by tick spacing. An
approved route is still simulated against the contract's own output, but a factory that is allowlisted with the wrong
fee or lookup now fails before the simulation with the exact `setFactory`/`setV3Lookup` call instead of an opaque
`PoolNotAllowed` revert. The leg carries the measured fee for this check (never encoded for a V2 pair, whose swap uses
the factory's stored fee). Curve legs (`v2dex` 4) are read against `allowedCurvePools(pool)` instead of a factory, so
they no longer throw during preflight; a missing allowance reports `owner: setCurvePool(<pool>, true)`. Each Curve
leg's packed coin indexes are also checked against its own tokenIn/tokenOut, so a wrong index fails with the exact
`leg fee = (i << 8) | j` before simulation.

Camelot v2 and Dromos CL are now real trading venues instead of quote-only names: Camelot pairs are swapped directly
(`Dex.V2Pair`, fee measured at 30 bps from the pair's own `getAmountOut`, which matches the contract's formula — its
router resolves a different pool and is never used), and Dromos CL pools are swapped directly like Uniswap V3
(`Dex.V3Pool` with the tick spacing in the leg's fee) because their implementation carries the
`uniswapV3SwapCallback` this contract implements. Both are pair/pool-direct only, so no `setRouter` is sent for them.

Screening no longer discards every candidate as untradeable: one-shot scans never read the deployed contract's allowlists,
so every Curve pool looked unusable and a supported venue looked like "no adapter". `live.snapshot` now reads the
contract (factories + Curve pools) once per block, a leg is `ready` only when `legMode` finds a call the contract will
accept, and a new reason separates the two cases — `AWAITING_ALLOWLIST: camelot_v2 (setFactory(0x6eccab…, true, 30 bps))`
versus `NOT_EXECUTABLE` for a venue with no call path at all. `watch-allow` stops asking for a router the contract cannot
call, and the markets cache key now includes the venue flags, so a venue cannot stay stale-executable for the cache window.

Secrets can be piped, so a scripted setup works: `printf '%s\n' "$VALUE" | chronos set KEY` reads one line from
stdin, keeps the value out of argv and your shell history, and runs the same test before saving. Before this, a secret
such as `ARB_RPC_URL` could only be typed at a prompt, so the documented one-command sequence failed on its first line.

Fresh installs can pass their own seal again, and the npm fallback installs the same library set: `verify --install`
treats libraries that are not unpacked yet as absent, not different (the deadlock: step 1 of install.sh checks the
seal before vendor/deps.tgz is unpacked, so a pristine archive could never install), while a library set that is
present but changed is still refused. `vendor/trim-deps.sh` is now the one trim that both `vendor/build-deps.sh` and
the npm fallback in install.sh run, so `npm ci --omit=dev` plus the trim verifies against the same seal (256 files,
7 packages). A regression test plus two planted bugs cover both ways it can rot. Profit path: an archive nobody can
install is a release nobody can run, and a fallback install that fails the seal cannot reach a live engine.

Allowlist reads fail honestly: `chronos watch-allow` normalises every address before reading, so a pasted address
with a wrong EIP-55 checksum no longer throws on each call and reports the whole allowlist as missing (one pasted
address with a single wrong character made all 12 reads fail and exit 1), and a node that did not answer is reported as
"could not be read" with exit 2 instead of a false `have: false`. `verify-real` reads the contract address lowercased
for the same reason. Profit path: `watch-allow` is the gate before the three owner setRouter/setFactory/setV3Lookup
signatures, so a false gap blocked the Dromos flip and a false pass would have unblocked it unsafely.

One fail-closed loader now owns `venues.json`, the file you edit by hand. Seven call sites parsed it bare, so one stray
comma killed the engine loop, the dashboard, `deploy`, `research` and `watch-allow` with a raw `SyntaxError` and no file
name. `lib/venues.cjs` reads it through `mustParseJson` (file name and a 200-char preview), refuses a document without
a `venues` array, an entry with no `id`, and two venues sharing one `id` (they would silently merge into one engine row).
The remaining promise swallows in the mirror webhook, the success delegate, the console's service-status refresh and the
payout sync flush are counted by `noteSuppressed` instead of vanishing. `test/venues.test.cjs` pins the four failure
modes and forbids any caller from parsing the file itself. Profit path: the engine's own config file can no longer take
the scanner down mid-session, and a venue that never loads is a route the scanner never sees.

Every test can now fail. The suite had two run lists — `chronos test` ran 69 files, `npm test` ran 20 — so 49 test files
never ran in the default workflow; both read one list now (`test/manifest.cjs`), and a strict test fails if a file on disk
is missing from it or listed twice. All 281 planted bugs have since been run against the whole suite and every one is
killed; the three survivors of the first sample were real holes, and they are closed. The Curve quoter branch had no test at all: a bad coin index, a reverted
`get_dy` or a batcher that threw could return `0` instead of `null`, and downstream `0` reads as a ~100% edge. The
ApiPacer gap mutant survived only because its anchor mutated dead code (the gap is set inside `pace()`), and Autopilot
reported a mismatched registry pool as `ok` because the fixture's mismatch was never asserted. `tooling/lib/test-validity.mjs`
is the permanent check: every test has a real assertion, no duplicate names, no test file outside the run list. Profit
path: a quoter that answers zero is a fake edge, and a suite that silently runs two thirds of its files is a green light
that means nothing.

Three defects in the verification instrument itself are closed, found by running all 281 planted bugs instead of one per
file. The harness exited 0 with survivors, so a run that proved nothing looked green; it crashed with `EACCES` on every
file `chronos seal` had made read-only (`lib/integrity.cjs` chmods code to 0444), so it could not run on the tree you
ship; and a nested `node --test` inherited node's own test-context marker, under which a failing test exits 0 — turning
a real kill into a survivor. The harness now borrows the file mode and puts it back, strips that variable for the mutant run, and
exits 1 on any survivor or missing anchor (the release gate's `planted-bugs` step still reads it with `MUTANT_CHECK=1`).
The full run also found three survivors the per-file sample had missed, all pre-existing: the production `map(redact)` on
the engine log tail (a node URL with its key would reach the AI provider), a benched pool that was still routed, and the
depth probe's bench write. `agents.test.cjs` and `cycles.test.cjs` now assert all three; `strict.test.cjs` reproduces both
harness defects on a throwaway copy (a blind test must report SURVIVED and exit non-zero, and the same mutant must be
killed on a 0444 file with the mode restored). One mutant (`an account switch mid-run is ignored`) used to hang the
walletbridge suite until the 10-minute per-test timeout; the account-switch assertion now bounds its wait at 2 s, so the
mutant fails with a real assertion in 2.07 s and the whole mutant run takes 3.5 s. Profit path: a test that hangs
instead of failing hides the same defect the mutation was written to expose, and it stalls every later check.

The rest of the suite got the same treatment. `test/bounded.cjs` is one helper (`bounded(promise, ms, what)`) and every
wait that could only settle on a long production timer or on node's per-test timeout now goes through it: the two
remaining MetaMask browser connections, the step-hash and rejection promises, the narrator's two quit waits, and the
engine-service stop (which now SIGKILLs and fails in 15 s if the engine ignores SIGTERM). `test/waits.test.cjs` is the
guard: it proves the helper rejects a never-settling promise in ~50 ms and passes a real rejection through, then scans
every test file - a bridge promise awaited without `bounded()`, a promise stored from `bridge.request()` and awaited
raw, a single-line exit wait with no timer, or any `setTimeout` of five minutes or more fails the build, as does using
the bridge without requiring the helper. Proven by planting `await bridge.ready` in a test file: the guard failed at
`narrate.test.cjs:77` and passed again once removed.

The guard is tightened twice over. The awaited expression itself must be the `bounded()` call — a bound sitting
elsewhere on the line no longer counts — and every promise a process exit resolves is found by brace-matching its
`new Promise(...)` block, so a wait split across several lines is covered too. It also rejects a bound that is not a
number or is above 20 s, and it refuses to scan itself. Five planted probes confirm it: a bound elsewhere on the line,
a multi-line exit wait with no timer, a 600 000 ms raw wait and a 900 000 ms bound all fail; the same multi-line exit
wait with its timer passes. The rule is now a policy, not a habit: `WAIT` is a row in `POLICIES.md` and
`POLICY-MATRIX.md` (bridge/narrator 5000 ms, engine stop 15000 ms) and `tooling/lib/policy-consistency.mjs` fails when
the helper, the guard, its `test/manifest.cjs` entry, either policy row or a documented bound goes missing — proven by
deleting the row and reading the conflict back.

Six of the eight logs this console writes were never read. `chronos ask` opened `engine.out.log` and `engine.err.log`
and nothing in the product ever opened `crash.log`, `errors.log`, `notifications.log`, `update.log`,
`keystore/agent.log` or the Drive `rclone.log` — a failure could sit in a file forever. Evidence in this very tree: an
uncaught `EPIPE` was recorded in `data/crash.log` at 2026-11-29T23:36 and no command would ever have shown it.
`lib/logs.cjs` is now the one list of all eight (id, path, what it holds); `chronos logs [n]` prints each with its
file, redacts secrets on the way out, and exits 1 when a tail holds an error; `chronos ask` tails the same list, so the
analyst sees everything. A `LOG` policy row and the policy checker keep a new write-only log from appearing.

Every one of the 18 tables in `server/schema.sql` now provably has a writer, checked by a new test through four paths:
the ingest allowlist, an insert/upsert in a server function, a SQL function in the schema, or the owner portal's insert
grant. `watchdog_state` looked dead until the check found `chronos_watchdog()`: pg_cron runs it every five minutes,
reads `heartbeats`, writes `watchdog_state` and raises a critical `reports` row when an engine has been silent for 15
minutes — so the test also pins that schedule, because a writer nobody schedules fills nothing. `email_log` is written
by `chronos_email()`; `revenue_entries` is the owner's portal. No tracked file is empty (checked across the index),
and the empty-file rule is now a test: an empty file is a missing file that still ships.

One real hang was left in the product: `speak()` waits for the text-to-speech child's exit, and a hung TTS service
never exits, which would wedge `chronos narrate` on one line. The wait is now bounded at 60 s (the child is SIGKILLed
and the line counts as failed), and a test drives a child that never exits to prove it.

The log reader now closes the loop. Every writer builds its path through `lib/logs.cjs` (`logPath`), so a log cannot
exist outside the one list; `recent()` returns the error lines of the last day, and those become real problems: the
dashboard banner, `errors.log`, the bell and the daemon's state all see them, and `chronos doctor` gained a `LOGS`
section. An old crash stays history; a fresh one is a problem within a second.

The MetaMask tests finally run in a real browser. Playwright 1.65.1 is a dev dependency, `test/browser.cjs` is the one
loader (library mode: `npm i playwright`, browser from `npx playwright install --with-deps chromium`, docs in
`docs/TESTING.md`), and both tests now pass in Chromium: deploy through the page, MetaMask owns the contract, the setup
step lands on chain, a rejection sends nothing. Where Playwright or the browser cannot start, they skip with the exact
fix — and `CHRONOS_PLAYWRIGHT_LIBS` lets a machine without root (this one) run them from user-space libraries. Profit path: an unbounded wait turns a caught bug into a stalled
run, and a stalled run is indistinguishable from a hung engine in the dark hours before a trade.
Profit path: a gate that passes with survivors can green-light a change nothing tests, and a leaked node URL is a paid
key in someone else's log. `POLICIES.md` at the project root is now the one enforcement file: every policy, knob, API
route, env name, webhook contract and proof command, with the owner actions that are still open.

The T1 reserve is now described the way it has always been charged: 30% of verified profit net of gas, in the policy row,
the setting description and the console, matching `realized.cjs` (`max(0, gross − gas) × bps`). The earlier wording said
"gross profit" while the code deducted gas: the one place where two documents disagreed with each other and with the
code. `tooling/lib/policy-consistency.mjs` now compares `POLICIES.md` and the policy matrix with the code in both
directions - execution bounds and defaults, the ten required money settings, pacer gaps and hosts, tuning defaults,
foresight, spend, T1, every `POLICY_*` name and the version heading - and refuses any tracked file holding a git conflict
marker, so a documented knob the code does not read fails exactly like an undocumented one. Profit path: a reserve rule
described as gross would over-reserve on every trade, and a parameter table that drifts from the code is a promise the
engine does not keep.

F6 deduplicated against realcheck: alchemy/etherscan/1inch/anthropic/openrouter probes now call the catalog
`SECRETS` tests — the exact functions `chronos set` uses to accept a key and verify-real `data-apis`/`ai-agent`
exercise — instead of keeping parallel fetch code. One implementation, three callers: a key proven here is proven
there. The owner's own Supabase probe mirrors realcheck `portal-backend`'s table logic (`reports` present vs missing).
Statuses gain `unverified` (format right, not verified live) and `invalid` (not shaped like a key for that service).

F6 probes instead of trusting a list: `probeConnections()` makes one real read-only request per connection (6 s bound,
shared pacer) and reports `ok · unverified · invalid · refused · no-key · unreachable · timeout · not-probeable`;
`chronos connections` prints the table and caches it in `data/connections.json` (0600, names and status words only).
The sweep now separates **engine-env** keys (what the engine reads from `.env`/Secrets) from **tool** connections
(assistant OAuth, never reaches the engine), so an OAuth connection can never be mistaken for a working engine key.
3 new tests.

Every prompt now sweeps first: `lib/foresight.cjs` `sweep()` reports every connection, integration and skill as
`set`/`missing` by NAME only (a value never enters the result), and `delegate(prompt)` routes large asks to one of
the seven org roles with terminal + web under the VP's same five rules. Policies F6 (connection sweep) and F7
(specialist delegation, `CHRONOS_DELEGATE`) show in `chronos doctor` and every daemon loop. 2 new tests.

`chronos handoff [file]` files the handoff note in Supabase `reports` (kind `handoff`, day in America/Los_Angeles,
title from the first line, body with text, version and host, never critical). Read-only-safe: it refuses when the
text looks like it holds a secret (private keys, 0x 64-hex, sk-/fc-/eyJ tokens) and never prints env values.
`reports` now also accepts kind `handoff`. 4 new tests.

Algebra V1 venue, quote-only: the verified Algebra factory's WETH/USDC pool is discovered, priced from its
`globalState` sqrt price (the same Q96 layout as Uniswap V3 `slot0`), and shown in spreads, prices and
`excludedEdges` — never ranked, quoted or approved, because no verified Algebra quoter exists yet
(the periphery quoter address is still unverified, so the engine returns null for Algebra legs without
spending a quote). The adaptive fee is unknown at read time, so marginal rates use fee 0: an upper bound that
never prunes a real route. Validation checks each listed pool holds its listed coins; discovery requires
non-zero liquidity; 3 new tests (validation, discovery, quote-null, scan-level exclusion, rate maths).

Dromos CL venue, quote-only (new kind `dromos`): factory `0x88a6…` verified three ways (Arbiscan label +
verified source; Dromos Labs deployment file; on-chain `getPool` round-trip with each pool's `factory()`
reversed). 3 listed pools (WETH/USDC, LINK/WETH, WETH/USDT0, fee tier 100), discovered liquidity-gated.
Quotes go through the official MetaQuoter (`quoteExactInputSingleV3`, pool-first signature — a separate
branch, because reusing the Uniswap quoter ABI would misquote silently); states read `slot0` word 0
(verified layout: implied price within 2% of the Aave oracle); marginals use fee 0 as the dynamic-fee
upper bound. `executable: false` until the contract allowlists factory+router (owner YES): Dromos legs
quote for real, stay visible with their `NOT_EXECUTABLE` reason, and are never approved. New mocks
(`MockDromosFactory`, `MockDromosPool`, `MockMetaQuoter`) and extended `chain.test.cjs` (order-sensitive
factory both-orders check, no-code quoter rejection, empty-pool drop, quote value, end-to-end exclusion).

Ramses V3 venue, quote-only (new kind `ramses`): factory `0xd0019e…` verified three ways (official docs +
code + `getPool`/pool-`factory()` round-trip). The factory key is an int24 TICK SPACING (10/50/100 mapping to
pools `0xaF4C…`/`0x3111…`/`0xA9e6…`, both token orders) — a uint24 ABI encodes the same values but selects the
wrong function and reverts, so the ABI must say int24 (proven by reverted probes). Quoter `0x00d4FeA3…`
verified (official docs + Blockscout contract identity, partial source match disclosed; 5,823 bytes; live
staticCall quotes return values). The quoter is NON-view (simulates the swap): quoted through eth_call /
Multicall3 like Uniswap V3's, tuple params with explicit tickSpacing, first return decoded. `executable: false`
(router still unverified: null). Today's mainnet state: ts10/ts50 pools hold ZERO liquidity (discovery drops
them), ts100 holds dust — engine-path proof shows validation 3 of 3, discovery 1 market, quote $8.99 for
10 WETH (bit-identical to the direct probe, proving the tuple encoding). New mocks (`MockRamsesFactory`,
`MockRamsesPool`, NON-view `MockRamsesQuoter`) and extended tests (tickSpacing mapping, non-view quote value,
end-to-end exclusion).

## 2.9.20 — 2026-11-27
Ranked edges are tradeable edges only: cycles through a venue the deployed contract cannot call, or through a pool
whose price no oracle or sibling quorum vouches for, are never ranked as opportunities. They stay visible in
`excludedEdges` with the reason (research evidence, not a headline), and quoting, screening and approval are
unchanged: no route is hidden from the engine. Each ranked edge now carries its token addresses, per-leg
tradeability and price provenance (`pathAddr`, `executable`, `priced`).

## 2.9.19 — 2026-11-26
Burst mode, and small trades as one approved decision.
- Burst mode (default; CHRONOS_SCAN_MODE=paced for the old behaviour): every scan read is spread over all your nodes
  at once, request by request (lib/fan.cjs). A rate limit (429, "limit exceeded", also inside a 200 answer), a daily
  quota or a slow node (CHRONOS_RPC_TIMEOUT_MS, 2.5 s) is never retried on that node: the same request goes to the
  next node at once and that node cools down (Retry-After, else 1 s doubling to 60 s; a daily quota until its reset).
  Before, ethers retried the same node up to 12 times with growing waits and waited up to 5 minutes on a hung node
  ("exceeded maximum retry limit"). Scans run back to back (CHRONOS_BURST_GAP_MS, 0) and the fast lane uses the fan.
- What burst mode never does: use a node whose plan can bill per request (dRPC pay-as-you-go, Ankr premium,
  Chainstack paid, Alchemy, QuickNode, unknown) unless CHRONOS_BURST_NODES=all; spend your first node (ARB_RPC_URL),
  which stays the send lane for the executor's reads, simulation and the trade; run on a standby engine.
- Trades are also broadcast through Arbitrum's public endpoint (arb1.arbitrum.io, free, to the sequencer), so a trade
  gets out when every node of yours is rate-limited (CHRONOS_SEQUENCER_BROADCAST=off to stop).
- `chronos tune small-trades`: research change #1 as one decision: sizes from $25 (25,50,100,200,500,1000,2500,5000),
  screening at $100, floor $0.05 and 1.5× the route's own gas; shows before → after, applies only on YES (capitals);
  `chronos tune undo` puts your values back (data/tune-backup.json, kept).
- verify-real adds burst-nodes (each node in the burst answers as Arbitrum through the fast-fail client).
- 8 tests, 6 planted bugs.

## 2.9.18 — 2026-11-26
The liquidation measurement: read-only, before anything is built.
- `chronos liquidations [days] [--arbitrum|--base]` (default 14 days, both chains): every Aave V3 LiquidationCall on
  Arbitrum One and Base through Etherscan API V2 (your ETHERSCAN_API_KEY; one key, both chains; about 3 calls a
  second): debt repaid and collateral seized in USD, the liquidator's bonus, gas, what was kept, how many went
  through Chainlink SVR's Atlas auction, distinct liquidators and the top three's share. Then the build gates from
  the research (median kept > $1, ≥ 10 winners, ≥ 5 a day) and a plain verdict. Saved to
  data/research/liquidations-<date>.json. Nothing is sent, nothing is spent.
- Limits it states: Aave oracle prices now (exact for the bonus, approximate for USD totals); the auction winners'
  bids are not visible yet, so their kept is shown before the bid and the gate uses liquidations outside the auction.
- verify-real adds aave-liquidation-sources (both Aave pools answer through Etherscan).
- Fix (update check, Drive: "rclone: ERROR : Using --filter is recommended instead of both --include and --exclude"):
  the pull passed --include and --exclude together, whose order rclone leaves undefined; it reported an ERROR and
  pulled nothing. It now passes ordered --filter rules: every exclusion first, then the env patterns, then "- **".
- Registry audit: for each wrong entry it now asks the labelled venue's factory for the right pool (getPool for V3,
  getPair for V2) from the tokens and fee tier the entry names, and says what the address really is ("nothing is
  deployed here", "a contract but not a pool"). `chronos audit --fix` writes src/registry.corrected.ts next to your
  file with the looked-up addresses; your file is never changed. (The remaining mismatches in your registry are real:
  a WETH/USDC entry names bridged USDC.e 0xff970a61… but the pool trades native USDC; a WBTC/WETH entry's address is
  not a pool.)
- Dependencies: the runtime (ethers 6.17.0, the latest; ws 8.21.0) has 0 known vulnerabilities (npm audit
  --omit=dev). The compiler (solc 0.8.24) and OpenZeppelin 5.4.0 stay pinned: they reproduce your deployed contract
  byte for byte. The 9 warnings are in the test tools only (ganache, discontinued; solc's tmp), never installed on
  your devices.
- 5 tests, 5 planted bugs.

## 2.9.17 — 2026-11-26
A live voice that explains what Chronos is doing.
- `chronos narrate`: the engine's live commentary, read aloud as it happens: start-up, every notable scan (routine
  ones at most once a minute: block, pools, routes checked, the closest route and how far it is from your floor, dead
  pools set aside), mode changes, pause and resume, safe mode, problems and when they clear, executor ready or not,
  competitor research results, approved routes, settled trades. Never a url or a key.
- Keys: space or p = pause / resume (the line that was cut off is read again), n = next, r = repeat, q = quit. Your
  place is kept (data/live/narration.cursor): the next `chronos narrate` starts at the first line you have not heard.
  Back after more than 20 lines: routine scans are summed up in one sentence, everything else is read in full.
- The engine writes the commentary whether or not anyone listens (data/live/narration.jsonl, kept to 3,000 lines).
- The voice is your device's own text-to-speech (free, on the phone through Termux:API: `pkg install termux-api`):
  `chronos narrate --voices` lists the engines; CHRONOS_VOICE_ENGINE, _LANG, _REGION, _VARIANT, _RATE, _PITCH pick and
  tune it (Mac: CHRONOS_VOICE). Claude's own voice-mode voices are not available outside the Claude app.
- verify-real adds narrate-voice. 4 tests, 4 planted bugs.

## 2.9.16 — 2026-11-26
Competitor research works again, and it now sees how the winners actually trade.
- Fix (your chain_trades table was empty): since 2.9.8 research stopped on the Curve venue (no factory, it lists
  pools) every run, so no competitor trade ever reached your database. Curve pools are now mapped by address.
- Research finds own-capital arbitrage, not only flash loans: the winners on Arbitrum mostly trade their own money
  (6 of 8 flash loans traced on 2026-11-26 were not arbitrage). Every swap in the newest RESEARCH_SWAP_BLOCKS blocks
  (600 ≈ 2.5 min) is grouped by transaction; a transaction through two or more pools whose trader ended with no token
  less and one token more is recorded as an arbitrage (lender "own capital"); an ordinary multi-pool swap is not.
- Research runs by itself every RESEARCH_EVERY_MIN (60) on your primary device, not only when the VP asks; results
  go to chain_trades and feed the route priors and the venues-you-lack list.
- 2 tests, 2 planted bugs.

## 2.9.15 — 2026-11-26
- Fix (verify-real "blockscout-witness" failing): Blockscout indexes a few seconds behind the chain, and the check
  failed whenever it was 40+ blocks (10 s) behind your node. Now only your node falling more than 240 blocks (about a
  minute) behind the witness fails; a lagging witness is noted as normal. When Blockscout does not answer (it began
  asking for keys in 2026), Etherscan API V2 with your ETHERSCAN_API_KEY is the witness instead (lib/etherscan.cjs).
- Fix (money panel, stage 3): "416 pools found, but no token pair has two pools to compare" was shown whenever a scan
  ended with no candidate. It now says what happened: routes set aside through dead or thin pools (with counts), or
  no cycle with a gap after fees this scan; the old line only when it is true.
- Etherscan documentation ingested: docs/vendor/etherscan/FACTS.md (plans, Arbitrum on the free tier, limits).
- 3 tests, 2 planted bugs.

## 2.9.14 — 2026-11-26
- Fix: the 1inch key check called `api.1inch.dev` (retired; 1inch moved to `api.1inch.com`, docs at
  business.1inch.com/portal), so 2.9.13 could refuse a good key. It now calls the documented
  `https://api.1inch.com/gas-price/v1.6/42161`; HTTP 402 (gateway did not take the key) counts as refused.
- 1inch documentation ingested (200 pages, 14 API specs): docs/vendor/1inch/FACTS.md.

## 2.9.13 — 2026-11-26
1inch and Etherscan keys from the terminal.
- `chronos set ONEINCH_API_KEY` and `chronos set ETHERSCAN_API_KEY`: typed at a hidden prompt, saved only in your
  .env (600), never shown. Each is checked live with a read-only call on Arbitrum One (1inch gas price API with the
  Bearer key; Etherscan API V2, chainid 42161). A key the service refuses is not saved; with no connection it is saved
  as "not verified". `chronos verify-real` adds data-apis (both keys, live).
- 2 tests, 2 planted bugs.

## 2.9.12 — 2026-11-26
The engines no longer die on a websocket hiccup, the scan stops chasing dead pools, the two update warnings are fixed,
and your emails became a real report.
- Fix (all four engines stopped at 22:59 PT on 2026-11-25): a websocket feed that failed or was closed while still
  connecting ("WebSocket was closed before the connection was established", "connect ECONNREFUSED") raised an error
  nothing listened for, and ended the engine; five in ten minutes put it in safe mode. The feed now listens from the
  first moment and reconnects. Leftovers of a connection already closed ("provider destroyed; cancelled request")
  are logged, never fatal; any other error, or more than 50 leftovers in 10 minutes, is still fatal.
- Fix: a node that is rate-limited or out of quota ("exceeded maximum retry limit") no longer holds start-up on the
  same node forever: each 60 s retry moves to your next https node. The "cannot start" alert is sent at most hourly.
- Fix (server): the same alert within 30 minutes is no longer emailed again (numbers aside), so repeats cannot use up
  the 40 emails a day and hide the next, different alert (last night the "engine silent" emails were never sent).
  Verified steps, money, successes and the daily report are always sent.
- Emails: the daily report is a professional HTML page: money verified from receipts, how many steps are left from
  today to $100,000 and the next one with its command, the road to cash with who acts, the new profit ladder
  ($1 → $100,000, with what you keep after the 30% tax reserve), what needs you, trading and risk, VP decisions, and
  buttons to your portal (`CHRONOS_PORTAL_URL`). Every other alert arrives as a branded card. Plain text stays as
  the fallback; no scripts, images or tracking.
- `chronos progress` and the text report add the profit ladder and the steps left to $100,000.
- Fix (route floor, research cell 2026-11-26): every route recorded on 2026-11-25 (865 of 865) lost 98–100%: it ran
  through a pool with a price and almost nothing behind it, which took every shortlist slot. Now: V2 pairs holding
  under `DEPTH_MIN_USD` (default $1,000) on a priced side are left out before any quote; a route losing more than
  `DEAD_LOSS_PCT` (5%) at screening never takes a shortlist slot and its worst leg is benched at the trade size (a
  0 output too); the bench is kept in data/live/deadpools.json across restarts; such routes are labelled "dead pool"
  instead of "no price gap", so the portal shows the real gap of healthy routes.
- Fix: `verify-real` contract check fails loudly when your contract has no zero-fee lender (every loan would pay
  Aave 5 bps); it names the lenders it found.
- Fix (update checks, "Registry audit: mismatches" every update): since 2.9.8 the Curve venue (it lists pools, no
  factory) made the audit throw on every pool, so every pool in your src/registry.ts was a "mismatch". Also: V2 pairs
  and Algebra (Camelot V3) pools are read as what they are; "Uniswap", "SushiSwap", "PancakeSwap" match their venues;
  a factory Chronos does not trade is a note. Real problems (wrong fee, wrong token, wrong exchange, no liquidity) are
  still reported.
- Fix (update checks, Drive "error"): rclone's own error is shown in words with its fix (expired sign-in →
  `rclone config reconnect gdrive:`; large Drive → `CHRONOS_DRIVE_ENV_FOLDER`; missing folder; rate limit, duplicate
  names, unexportable Google files and no network are not failures). A `.env` at the top of your Drive is now matched.
  Faster, gentler listing (--fast-list, --tpslimit 8, --drive-acknowledge-abuse); errors logged to
  ~/.chronos/logs/rclone.log. A Drive problem is a warning only while a key is still missing. `verify-real` adds
  drive-remote (the real rclone answer).
- 13 tests, 15 planted bugs.

## 2.9.11 — 2026-11-26
Your own executor key signs trades on the phone, so trading no longer waits for the cloud key.
- `chronos executor import`: your operator key, typed hidden in Termux (never in chat, never in .env), kept only in
  the standard encrypted keystore data/keystore/executor.json (600). Refused if it is your owner key, the account that
  owns the contract, or a different account than CHRONOS_EXECUTOR_ADDRESS. It never travels in chronos-keys.enc.
- `chronos executor unlock`: starts the key agent (lib/keyagent.cjs), a small process of its own; the passphrase goes
  to it over a pipe (never argv, env or disk) and is dropped once the keystore is open. Engine restarts (watchdog,
  PM2, updates) do not lock it; a phone restart does, and the engine then holds trading and notifies you every 3 h.
- The agent signs only a trade: chain 42161, to your contract (fixed at unlock), no ETH, the contract's execute(),
  worst-case gas at most 0.05 ETH (`CHRONOS_AGENT_MAX_TX_ETH`), at most 30 a minute; every signature is logged by
  hash. A transfer, approval, setOperator, withdrawal, message signature or call to any other address is refused,
  even from the engine. The engine checks each signature it gets back (same transaction, your executor's address).
- The engine uses it when there is no Cloud KMS key: same readiness rules (operator, gas) as the KMS executor; a
  locked agent is "not ready", so nothing is sent; rehearsals keep running as your executor address meanwhile.
- `chronos executor status` / `lock`; `chronos verify-real` adds executor-agent (unlocked, operator on your real
  contract, gas, and two refusal probes against the real agent).
- 6 tests (a real detached agent, the live executor trading through it on a local chain, a lying agent) and 9
  planted bugs.

## 2.9.10 — 2026-11-26
GetBlock as a node provider, from your API key.
- `chronos set GETBLOCK_API_KEY` (hidden): the access token of your GetBlock Arbitrum One endpoint becomes
  https://shared.<region>.getblock.io/<key>/ and its websocket; tested live (chain 42161) before it is saved.
  `GETBLOCK_REGION` us-east-1 (default, New York), eu-central-1 or ap-southeast-1; or set the whole url as
  `GETBLOCK_ARB_URL`.
- `GETBLOCK_PLAN` (free, starter, growth, advanced, scale, pro, premium, dedicated) paces the node inside the plan:
  Arbitrum costs 20 CU a call (40 on archive endpoints); free is 50,000 CU a day (about 2,500 calls) at 20 req/s,
  starter 90M CU a month at 250 req/s. A free key is used for failover and broadcasting, never as the main scanning
  node over a bigger one; a block feed is used only on plans that can carry one message a block (GetBlock does not
  publish subscription costs: 20 CU a message is assumed). Sources in lib/providers.cjs.

## 2.9.9 — 2026-11-26
Sign owner actions with MetaMask: your private key never leaves MetaMask.
- `chronos mainnet --metamask`, `chronos deploy --metamask`, `chronos payout --metamask`, or `CHRONOS_OWNER_SIGNER=metamask`
  for every run: Chronos serves a one-time page on this device only (127.0.0.1, secret link). Open it in the browser
  with MetaMask (on a phone: MetaMask's own Browser tab; the link is copied to your clipboard with Termux:API). It
  connects, switches MetaMask to Arbitrum One, and shows each prepared transaction (what and why, the gas limit Chronos
  priced); you approve or reject each one in MetaMask. Chronos waits for each on chain from its receipt, exactly as
  with your keystore, and checks it is from your account, to the address and with the data it prepared.
- The page has no outside scripts (Content-Security-Policy); it answers only on its secret link, accepts posts only
  from itself (another website cannot drive it), refuses a wallet on another chain, and stops every waiting step if
  you switch account or network in MetaMask. A rejection in MetaMask sends nothing.
- `lib/walletbridge.cjs` (the page and an ethers signer backed by it), used by deploy, setup steps and payouts through
  `tui/owner.cjs`; tested in a real browser (Chromium) against a local chain with Arbitrum One's chain id, plus 6
  planted bugs on its safety checks (all caught).

## 2.9.8 — 2026-11-26
Zero-fee loans first, more venues, and the safeguards that keep a 24/7 engine from losing money it did not approve.
- Contract v2.3 (`contract/ChronosFlashArbV2.sol`, 13,436 bytes): Uniswap V4 flash accounting (borrow with `take`,
  repay with `sync` + transfer + `settle`, no fee; the PoolManager holds about $9.3M USDC on Arbitrum One), allowlisted
  Curve stable pools as a leg (coins checked at the indexes given, allowance reset after every leg), and one shared
  trade loop (`runLegs`, callable only by the contract itself, mid-trade) that took the contract from 26,365 bytes
  (over the 24,576-byte limit) to 13,436. Constructor: Aave pool, Balancer vault, Morpho Blue, V4 PoolManager.
  35 logic and attack tests; planted bugs re-run against this build. Installed by `install-to-engine.cjs`, which
  refuses a contract over the size limit.
- Deploy fix: `chronos mainnet` / `chronos deploy` priced the deployment with 2 constructor arguments, so 2.9.7 stopped
  before sending ("incorrect number of arguments"). The price shown before YES and the deployment now use one
  argument list (`lib/deploy.cjs ctorArgs`), tested against every shipped contract.
- Lenders: Uniswap V4 joins Morpho Blue and Balancer; zero fee first, Aave (5 bps) only when none can lend the size,
  and only lenders your deployed contract is wired to (`CHRONOS_UNI_V4`, default the Arbitrum One PoolManager).
- Curve in the engine: listed pools in `venues.json` are checked on chain at start (coins at their indexes), priced each
  block from `get_dy` (+5 bps so the screen never prunes a real route), quoted with `get_dy`, and traded only through a
  v2.3 contract that allowlists the pool.
- Routes up to 5 legs (`SCAN_MAX_LEGS` 2-5, never more than your deployed contract's `MAX_LEGS`); the 5-leg screen has
  its own bound, proven by brute force never to drop a profitable route.
- Depth check: a pool whose small probe gets less than half its own quoted price (`DEPTH_MIN_FILL`) is benched for
  `DEPTH_BENCH_HOURS` (default 6) and shown in the scan's `benchedPools`. Your engines' data showed every recorded route
  going through dead pools (one ezETH pair, two FRAX pairs) at about −98%.
- Daily spending cap (`CHRONOS_DAILY_SPEND_CAP_USD`, default $5): one ledger for costs no profit pays back (reverted
  trades' gas and bid, AI calls at `CHRONOS_AI_CALL_USD`). Anything whose worst case would go over waits until 00:00
  UTC; trades that fit keep running; you are told once a day.
- Hang watchdog (`CHRONOS_WATCHDOG_STALL_SEC`, default 300 s): a separate thread ends an engine whose loop stops (even a
  fully blocked one) so PM2/systemd restart it; started after start-up discovery; a rediscovery gets 30 min; the restart
  tells you what stalled.
- A trade can no longer net below your floor after its own bid: before signing, the on-chain `minProfit` is raised to
  cover the worst-case gas and priority fee plus your floor, and the call is simulated again at that minimum.
- Trades with no receipt within 120 s are kept and settled from their receipts: a late revert counts against reverts
  in a row, the daily gas cap and the spending cap. Realized profit now counts your reverted trades as losses.
- One sender: an acting primary that has not heard from your database for 7 minutes stops sending (a standby can only
  take over after 10), so two devices never sign at once. After a node failover the executor moves to the new node.
  Three send failures in a row in LIVE alert you at once.
- Real-chain probe: 18 checks, adding a real zero-fee V4 loan on the best route (`real-profit-v4`), a refused foreign V4
  callback, a real Curve round trip (`curve-leg-real`, USDC/USDT0 pool) and real round trips through Aero Slipstream
  and Camelot V3 pools (`venue-legs-real`), which prove their lookups and callback names on chain.
- Release gate: the counterpart step used a test name that matched nothing and passed with no test run; it now
  requires the named test to run and pass.

## 2.9.7 — 2026-11-25
Every engine learns from what wins on chain, shares price moves, and your database holds all of it.
- New tables (Supabase, row-level security, owner-only; written only by approved engines through `ingest`):
  `chain_trades` (each flash-loan transaction your engines' research read from receipts: lender, borrowed token,
  legs, venues, gas, what was kept after gas) and `pool_moves` (the price-move relay, kept 2 h).
- New views: `competitors`, `venue_usage`, `chain_policies`, `chain_indicators`, `chain_numbers`. The `insights`
  function now returns them to every engine as `chain`.
- Chain signals (`lib/chainsignals.cjs`): nine indicators (lender, legs, venue, venue pair, borrowed token, contract,
  sender, hour, venues Chronos lacks), each group judged exploit / avoid / watch from at least 3 trades, plus the
  winners' lowest and median net, gas units and gas price. Within the quote budget, routes shaped like winners are
  quoted first and routes shaped like reverting trades last (order only; every rule still decides). Shown in the
  daily report. The engine uses your database's signals once they cover more trades than its own research.
- Price-move relay (`lib/relay.cjs`): an engine whose node streams swap logs posts the pools that moved (at most every
  2 s); `ingest` broadcasts them on Realtime; every engine re-quotes only those pools, so nodes without log streams
  stop re-quoting everything. Hints only: re-quoted from the chain, own markets only, 2,000 pools a minute at most.
  `CHRONOS_RELAY=off` turns it off. New real check `relay-realtime`.
- Research reads Morpho Blue flash loans too (fee-free; seen in a profitable competitor's trades) and records each
  transaction's sender, venues, borrowed tokens and gas price.
- Fixed: the VP's audits were filed as reports of kind `audit`, which `ingest` refused, so none reached your portal.
  `ingest` accepts them now; the database check needs the one SQL statement in docs/OPERATIONS.md (run it in the
  Supabase SQL editor).
- Fixed: chain-signal groups with numeric keys (legs, hour) were counted wrongly (caught by the new test).
- Contract v2.2 (`contract/ChronosFlashArbV2.sol`, not deployed until you type YES): Morpho Blue flash loans (no fee;
  the lender a profitable Arbitrum competitor uses), the v2.1 venue families (factories that name pools by tick
  spacing, Algebra's one pool per pair, Ramses / Solidly V3 / Algebra callback names) and up to 5 legs. 31 logic and
  attack tests pass, including an attack on each new callback name. The constructor takes the Morpho address.
- Engine: Morpho Blue as a lender. Each scan reads what Morpho holds of every flash-loanable asset; a route borrows
  from the cheapest lender your deployed contract borrows from (Aave 0.05 %, Balancer and Morpho 0 %). Shadow tests
  check the contract's Morpho address and Morpho's liquidity before any send.
- Profit floor per route: the larger of `MIN_NET_PROFIT_USD` (now suggested $0.05) and `FLOOR_GAS_MULT` × that route's
  gas (default 2). Winners on Arbitrum keep $0.06–$1.50 a trade at about $0.02 gas; a fixed $0.35 floor skipped them.
  The re-simulation before each send uses the same rule.
- New node providers, each paced inside its documented plan: dRPC (`DRPC_ARB_URL`, `DRPC_PLAN`), Ankr (`ANKR_ARB_URL`,
  `ANKR_PLAN`) and Chainstack (`CHAINSTACK_ARB_URL`, `CHAINSTACK_PLAN`); `CHRONOS_PUBLIC_NODES=on` adds dRPC's keyless
  endpoint as failover.
- `chronos vault set resend_api_key | alert_email`: saves a secret in your Supabase Vault from an approved device, typed
  hidden (new `vault` function; only these two names).
- One workspace on every device: `sync/workspace-sync.sh` (Syncthing, device to device, no cloud copy; device keys and
  engine data never synced) and the engine applies a synced settings change by itself (`lib/settingswatch.cjs`); a
  broken file is never applied. `sync/laptop-setup.sh` installs, keeps the engine on all the time (systemd user service,
  runs while logged out) and joins the workspace.
- Reference docs: docs/reference/FLASH_LENDERS.md (Aave, Balancer V2/V3, Morpho, from their own docs).
- Device roles (`chronos role primary | standby`, stored per device in ~/.chronos/role, never synced): the primary
  (your laptop) scans at full speed with tempo, runs the VP, its AI brain and research, and is the only device that
  sends; a standby scans every 4th interval with no tempo, no AI calls and no research, and never sends. When no
  primary reports for 10 minutes the first live standby by name takes over, and hands back when the primary returns
  (the insights function now lists every engine's role). No role file = primary, so one device works as before.
- Real-protocol probe (`chronos verify-real`, contract-v2-probe): 14 checks, adding a real Morpho Blue loan on the same
  real route (`real-profit-morpho`) and a refused foreign Morpho callback (`morpho-refuses-foreign-loan`).
- Contract planted-bug check: 24 of 24 caught, including an attack from inside a swap on the Morpho callback.
- Release gate (`chronos release-check`): every version must pass nine checks before `package.sh` builds it, none
  skipped: its CHANGELOG entry, every file parses, docs match the code, every setting documented once, the contract's
  source/bytecode/probe agree, the server functions and schema shipped are the ones deployed (server/DEPLOYED.json),
  every stand-in has a real counterpart, every planted bug targets real code, and the full suite passes.
- Engine planted bugs: 208, all pointing at real code; the 16 new or repointed ones (floor, roles, settings sync,
  relay cap, chain signals, lenders) are all caught.

## 2.9.6 — 2026-11-25
Every node, websocket and API key works, staggered, each inside its provider's documented plan (docs/PROVIDERS.md).
- Gas specialist (`lib/gas.cjs`), the 8th team agent. Gas on Arbitrum is paid in ETH only, and a flash loan needs
  no tokens up front, so this agent manages the ETH side:
  - **Measured gas per route.** Each route is priced with the gas your shadow tests measured for its own type (lender
    + each leg's pool kind, e.g. `balancer_v2|v3,v2`), +15%. It falls back to the leg count, then to
    `GAS_UNITS_ASSUMED`, until 3 measurements exist.
  - **Executor ETH.** It tracks how many sends the executor can still pay for, and the exact top-up to get back to
    200 (told to you; sent only on your YES).
  - **Gas spikes.** More than 5× the recent median pauses sending for 1 h; shadow tests continue.
- Tempo (`lib/tempo.cjs`): the engine amps up as opportunities appear and eases off when they're gone.
  - **Speeding up:** an approved route, or a best route netting above zero, raises the level by one (two at once
    when 2+ routes are approved). At level 3 it scans 3× as often and quotes 2.5× the routes.
  - **Easing off:** 3 quiet scans lower it by one.
  - **Limits that always hold:** each node's plan (the node pool), a 3 s floor, 2,000 routes a scan, and
    `CHRONOS_TEMPO_MAX` (0–3).
- The VP's standing team (`lib/team.cjs`): seven stationary agents, one per angle.
  - **The agents:** Uptime (SRE), Data, Risk, Profit desk, Research, Security, Treasury.
  - **Each cycle (30 s):** each agent checks its triggers against real state, uses only allowlisted skills, and
    reports to the VP, in order and synchronously. Examples: a stale scan → scan now; node errors → next node;
    reverts in LIVE → stop sending and tell you; dust routes → rebuild the pool list; executor gas low → tell you.
  - **The VP's feedback, in the same round:**
    - A trigger cleared by the next cycle counts as effective.
    - One that isn't cleared backs off (its cooldown doubles, up to 16×).
    - After 3 ineffective runs the VP takes the trigger over with a worker cell.
  - **No task runs twice:** team tasks share the VP's schedule.
  - **Reporting:** each agent's effectiveness is in the daily report.
- The VP's brain and its worker cells.
  - **AI brain** (`lib/llm.cjs`): every AI key in turn, each the fallback of the others: `OPENROUTER_API_KEY` …
    `_5` and `ANTHROPIC_API_KEY`. A key out of credits (402) rests 6 h; a rate-limited one rests for its
    Retry-After.
  - **Worker cells** (`lib/mind.cjs`, your Honeycomb design):
    1. The VP opens a cell for each task: a failing audit check, Chronos's own next step, or a setting change.
    2. The cell does the work and passes its own quality check (cause, evidence, a concrete step, a tool used)
       before it may submit.
    3. The VP reviews the quality at once and the effectiveness at the next audit (only checks that now pass, or a
       step verified done, count).
    4. Accepted, the cell collapses to one line. Rejected, it works again with the reasons; after 3 rejections it
       escalates to you.
  - **Using AI sparingly:**
    - Cells exist only for open tasks (`CHRONOS_MIND_MAX_CELLS`, default 120).
    - The analyst runs only for a working cell: at most `CHRONOS_VP_AI_MAX_PER_DAY` (12) times a day,
      `CHRONOS_VP_AI_MIN_GAP_MIN` (60) minutes apart, never the same question within 6 h.
  - **Analyst** (`lib/vpagent.cjs`), allowlisted tools only (your choice): search the archive, read the log,
    read the mind, read the last audit, query Blockscout, fetch from documentation hosts on the allowlist, run a
    real check, run an allowlisted fix, propose a setting (applied by the VP inside its safe ranges). It has no
    shell and no file writes; what it reads is treated as data.
  - **Documentation archive** (`lib/knowledge.cjs`):
    - It holds every Chronos doc, a new chain/protocol/Blockscout reference (`docs/reference/CHAIN.md`), your
      workspace, `CHRONOS_ARCHIVE_FROM`, the Drive documents copied by `chronos archive sync`, and your MCP
      configurations (server names and commands only).
    - Files named env/secret/password/wallet/key are skipped, and keys are redacted.
  - **New commands:**
    - `chronos ask "…"` puts a question to the analyst from your terminal (read-only).
    - `chronos archive search …` searches the archive; `chronos archive sync` copies your Drive documents into it.
- VP audit after every task it completes (a setting applied or verified, a delegation done, a milestone gained or
  lost):
  1. Your real checks run.
  2. Blockscout checks independently (`lib/blockscout.cjs`): the chain head against your node, your contract and who
     created it, each wallet's balance against your node, every send from the executor (only to your contract), and
     every recorded profit as a successful receipt.
  3. The road to cash is reassessed and the next step named.

  A failing check reaches your phone at once and becomes the next step. Tasks finished close together share one audit
  (`CHRONOS_VP_AUDIT_MIN`, default 30); the queue survives restarts. The last audit is in the daily report and
  `data/audit.json`. New real check: blockscout-witness.
- `chronos assist` names drained pools ("Broken pools are taking the quotes") instead of blaming the market.
- Profit fix: broken pools are excluded from routing. Your engines' own data showed drained pools with impossible
  prices taking every quote of every scan: ezETH/WETH V2 `0x52Ce46…` at a "gap" of 1.6e16 bps, rsETH/WETH V2
  `0xb84cd5…` at 2e11 bps, wstETH/USDC on Pancake at 1e7 bps. The 460 quoted routes were all routes through these
  pools; they returned dust (best net −$200.13 on $200, −100%), and the real routes with small honest gaps were never
  quoted. Now a pool more than 20% (`SCAN_MAX_POOL_DEVIATION_BPS`) from the Aave oracle's price for its pair is
  excluded; for tokens without an oracle price, the median of the pair's other pools is the reference. The quotes
  go to routes that can pay, and the excluded pools are reported (`brokenPools`).
- Node pool (`lib/nodepool.cjs`): each scan runs on the node that has gone longest without one, if it has room. Each
  metered node's next turn comes from what it really billed (`lib/chain.cjs` meter: HTTP posts, calls, Infura credits
  by method). A limit answer (429, -32005, "Rate limited") rests that node, and the same scan retries on the next node
  at once. Infura daily limits rest until 00:00 UTC.
- Provider facts (`lib/providers.cjs`) from Infura's and SwiftNodes' docs: plans, credit costs, batch and eth_getLogs
  caps, websocket rules. `INFURA_PLAN` / `SWIFTNODES_PLAN` default to free; `chronos keys` asks once.
- Websocket feed: Infura free and developer are not used for blocks (new blocks alone are 17.3M credits a day against
  3M/15M); SwiftNodes free carries blocks only. Each node's provider websocket is added automatically.
- Packing: Multicall3 batches grow while full batches pass (`QUOTE_BATCH_MAX`, 500 quote calls), and a refused batch
  is split into half-size multicalls instead of single calls. ethers' JSON-RPC batch is capped at 20 on SwiftNodes
  free, and research logs are read in 100-block ranges there.
- More keys: `ARB_RPC_URL_3` … `_5`, plus bare `INFURA_API_KEY` / `SWIFTNODES_API_KEY` / `ALCHEMY_API_KEY` as nodes.
  Trades are broadcast through every node. `CHRONOS_PRIMARY_NODE` overrides which node initialises the engine and
  runs the fast lane (default: the one with most room).
- `chronos nodes`: provider, plan, limits and pace for every node. New real check node-plans sends a real batch to each.
- Fixes from your log:
  - `chronos keys` no longer hangs on "failed to detect network, retry in 1s": every node test uses a fixed network.
  - `chronos set` no longer hangs on "restarting the engine": the restart runs in the background.
  - Each key's prompt is shown once, not twice.
  - The import keeps your working `.env` value and ignores older copies, instead of calling them conflicts. It
    tests every copy and takes the one that works.
  - Drive not linked is reported as optional.
  - Registry audit:
    - wrong checksum casing is read anyway, and the correct form is shown;
    - entries without a literal address are skipped, not counted as mismatches;
    - `chronos audit` uses the same checks.

## 2.9.5 — 2026-11-25
- Fixed: the terminal froze after every key you entered. A hidden prompt left the terminal in raw mode and kept
  listening, so the command never ended and Ctrl+C did nothing. Each prompt now hands the terminal back. `chronos set`
  says it is restarting the engine before it waits on PM2, and `chronos keys` restarts the engine once at the end of
  the sitting instead of after every key.

## 2.9.4 — 2026-11-25
- Several phones: every Termux reports its machine as "localhost", so two phones overwrote each other's heartbeat on
  your server. Each engine now reports as its machine name, or on a phone as localhost plus the start of its own
  pairing code (e.g. localhost-45WM); new phones also join your portal under that name.

## 2.9.3 — 2026-11-25
- Persistence without plaintext. `chronos owner save` keeps your owner private key encrypted on the device in the
  standard Ethereum keystore format (scrypt + AES; MetaMask and geth import it): deploy, venue settings, operator and
  payouts ask for its passphrase instead of the key (three tries, then nothing is sent), and after a typed key they
  offer to keep it. The engine never unlocks it on its own.
- `chronos keys export` seals every setting (node urls, wallets, API keys; never a private key in plaintext) and your
  owner keystore (still encrypted) into `chronos-keys.enc` with a passphrase (scrypt + AES-256-GCM). On a new phone or
  computer, `chronos keys import` (or `chronos keys`, which finds the file in Downloads) restores everything at once;
  values already set there are kept.

## 2.9.2 — 2026-11-25
- `chronos keys` counts a node you already have (ARBITRUM_RPC_URL, RPC_URL or ALCHEMY_RPC_URL), so it no longer asks
  for ARB_RPC_URL, which the engine would use first; the websocket is derived from whichever of your nodes has a
  provider (Alchemy, Infura, QuickNode, Chainstack, dRPC).

## 2.9.1 — 2026-11-25
- `chronos keys`: every wallet address and key in one sitting, in order (node, websocket, second node, tax reserve,
  payout wallet, AI key). Keys already on the device are imported first (your home folder, Downloads, and any folder
  or file in `CHRONOS_IMPORT_FROM`, each value tested; private keys never). The websocket is derived from your node's
  provider (Alchemy, Infura, QuickNode, Chainstack, dRPC) and tested live; Arbitrum's public RPC has none, so it is
  optional and the engine runs on a timer without it. `chronos mainnet` uses it, and keeps the engine running with
  `chronos phone` on a phone or the background service on a computer.
- On a computer, the installer also looks in `~/Downloads` for a newer chronos-console file.

## 2.9.0 — 2026-11-24
- Indicators for the VP: 40 success and 32 failure, each read from a measured source (null when unmeasured, never 0)
  with a trigger. Every duplicate is removed (28 of the first 100 were the same number in another form; each names the
  indicator that carries it), and once a day two indicators whose z-scores move together (|r| ≥ 0.95 over 200 cycles)
  are a measured duplicate: the higher id leaves the index until they part. The algorithm: robust z-scores against each indicator's own history; a momentum index
  (mean of signed z, −3…+3); learned weights ρ (each indicator's correlation with the next change of best net); an
  indicator is proven at 200 measurements and |ρ| ≥ 0.1; forecast Δ̂ = σ·Σρz/Σ|ρ| (the expected change of the best
  route's net at the next scan, with its drivers). An indicator that runs `CHRONOS_INDICATOR_RETIRE_DAYS` (default 7)
  without firing once is retired, and comes back the first time it fires. Daily report, dashboard and portal.
- Price direction, measured: every pair's median price each scan; drift t-statistic (rising / falling / flat at
  |t| ≥ 2) with its confidence and the move expected over 10 scans if it holds; spreads far above their normal
  (z ≥ 2), when gaps tend to close, make the VP scan again at once.
- Every failure mirrored: when a route fails, its opposite direction (the same pools, quoted in the same scan) is
  paired with it. A mirror that clears every rule is a success: it goes to its shadow test, your phone is told, and
  the success webhook fires (kind `mirror`, level `success`; kept in your portal and emailed). A profitable mirror
  below your floor is a lead; when both directions lose, the "fee wall" (how much wider the price gap must be) is
  measured. The daily report has MIRRORS. Mirror successes count in the 2-for-1 ledger.
- Equal effort on success. Every VP cycle has a success pass beside its problem pass: real wins are noticed and sent
  to your phone and email (the first route above your floor, a new closest route, a route crossing break-even or your
  floor, every shadow win, profit rising), a playbook keeps the route patterns that cleared every rule, won or paid
  ("repeat it"), and the daily report has WHAT WORKED and PROFIT & SUCCESS POLICY (profit floor, profit capture, tax
  reserve, drawdown and gas caps, price impact, promotion to LIVE, payouts, receipts-only profit) checked now.
- Two successes for every failure: a ledger counts real failures (incidents opened, reverted sends, a real check
  starting to fail, a road step no longer holding) and real successes (wins, road steps verified, incidents resolved,
  real checks passing again). Short of two per failure, the VP runs a success push (competitor research, a fresh scan,
  real checks rerun) at most every 2 hours. Successes are never invented.
- Road-to-cash notices say how long each step took, start the next step's clock, and give profit verified from
  receipts (all time, 24 h, tax reserve); the list shows each step's time.
- Email from your database (Resend), so alerts reach you even when the phone is off: the daily report, critical alerts
  (an engine silent, money lost, a step no longer holding), money made, every road step verified and every success.
  The API key stays in Supabase Vault (`resend_api_key`); `email_log` records each send.
- The VP drives the road to cash: eight milestones in version order (engine running, contract v2, real checks, HSM
  executor ready, a route above your floor, a shadow win, LIVE, first profit verified from receipts). Each is verified
  from its real source (the chain, the executor's own readiness, receipts, shadow runs, your real checks), never from a
  flag. You are notified the moment each is verified (with the evidence and the next step), at once if one stops
  holding, and about each step that is yours every `CHRONOS_VP_NUDGE_HOURS` (default 3) outside `CHRONOS_VP_QUIET`
  (default 21-08), escalating from the third reminder, until it is verified done. Chronos's own steps it works itself
  (a failing real check is rerun every 2 hours). New `chronos progress`; the dashboard's Visuals tab, the daily report
  and your portal's Road to mainnet panel show the same verified list.
- Database cleanup (daily, 11:17 UTC): route samples older than 14 days and agent activity older than 30 days are
  removed so the portal stays fast. Money records (executions, payouts, revenue, balances, reports) are never deleted.
- Your contract address follows one rule everywhere: Chronos uses `CHRONOS_FLASH_ARB_ADDRESS` only. `CONTRACT_ADDRESS`
  (a name other tools also use) is checked on-chain first and adopted (saved as `CHRONOS_FLASH_ARB_ADDRESS`) only if it
  really is a Chronos contract (MAX_LEGS 4, borrowing from the Aave pool); otherwise it is left alone and never used.
  Before, profit verification, autopilot, payouts and the dashboard read it unchecked.
- Alerts reach you with nothing to set up: `CHRONOS_ALERT_WEBHOOK_URL` and `CHRONOS_WEBHOOK_URL` default to your
  project's new `alerts` function (device-signed, approved devices only, like ingest). Escalations, errors, money made
  or lost and the verify-real test are kept in your portal under "Reports and alerts from your VP"; the rest stays in
  the engine's log. Your own https url still works (HMAC-signed as before; your device key never goes elsewhere), and
  `off` turns either off. verify-real now runs both webhook checks against the real route.
- The AI agent needs only `OPENROUTER_API_KEY`: without `CHRONOS_AGENT_MODEL` it uses the newest Claude Sonnet that
  OpenRouter lists right now (read from its model list, remembered a day; unreachable means off, never a guess).
- Nothing to copy from Cloud Shell: your cloud engine, once you approve it in the portal, offers its HSM executor
  (the address it derives from its own KMS key) through your release service; your phone shows "Your cloud executor
  is ready" (Save it), and `chronos mainnet` picks it up by itself. New `chronos executor` saves it by hand. Your
  portal's Devices list shows which executor each engine signs with. The Cloud Shell script now waits for the cloud
  engine's pairing code and prints it, and leaves `chronos-executor.sh` as a backup it sends to your device.
- Path to profit, across your engines: every 5 minutes each engine uploads its 10 closest routes with the whole cost
  breakdown (gross, flash-loan fee, gas, gap to your floor) and the one thing that stopped each (`route_stats`). Your
  portal's new "Path to profit" panel and the daily report show which routes come closest and what stops them; the
  dashboard's Visuals tab shows the same. New `insights` server function (approved devices, signed) serves it.
- Road to mainnet: a portal panel (and a daily-report line) lists each step to live trading, done or not, from live
  data: engine reporting, contract v2, real checks, cloud engine approved, executor handed off, shadow wins, LIVE,
  verified profit.
- Watchdog in your database (every 5 minutes, no secret involved): an engine silent for 15 minutes is reported once as
  a critical alert in your portal, and again when it is back.
- Reopening Termux no longer prints a job notice when the engine-restart hook runs.

## 2.8.0 — 2026-11-24
- Nothing missing, nothing dead: the server side ships with every release (`server/functions/` for the release,
  ingest and decisions routes, `server/schema.sql` for the database, read from the live project), documented in the new
  docs/API.md (routes, what ingest accepts, every table and column, generated from that source). New tests fail if
  the engine sends a table or column the ingest route would drop, a route uses a column the schema lacks, the engine
  calls a route that does not exist (or a route exists that nothing calls), the portal uses a missing table or
  column, a module is used by nothing or provides nothing, a command is in the help but unhandled (or the reverse),
  a resolver action, remedy, VP task or real check is a dead end, or code would ship unsealed.
- Every environment variable the code reads is documented (`lib/envkeys.cjs` for advanced, location, platform and
  test variables; docs/CONFIGURATION.md "Advanced and platform variables"); the example .env is now generated from
  the code and lists all 80 settings. Removed two variables that were set but never read.
- Database (live project): signed-in accounts could TRUNCATE the reports table (row-level security does not apply to
  TRUNCATE; any portal sign-up was enough); revoked. All tables now grant exactly what the portal does, matching
  server/schema.sql. `portal/real_check.sql` gained two checks: least privilege, and every table and column the code
  needs exists live.
- New real checks: every backup Arbitrum node you set (`backup-nodes`) and your alert notifications webhook
  (`notify-webhook`).
- Fix: a failed `chronos payout` now still sends its confirmed transfers to the portal.
- `chronos lock` is in the help.
- Dashboard: a new Visuals tab (key 3; Measure, Policies and System move to 4, 5, 6) with high-resolution terminal
  graphics: braille charts (8 points per character) of the best route's net after costs with the profit floor, scan
  time and gas against the ceiling; a half-block heatmap of price gaps between venues per pair, scan by scan;
  gradient gauges for what holds routes back, engine vitals and Aave vs Balancer liquidity; and the best route
  drawn token to token. Real data only: nothing is drawn before the first real scan, every screen names its Arbitrum
  One block and age, data older than three scan intervals is marked STALE, and a test fails if it shows a number the
  engine did not measure or the dashboard code gains any source of made-up values.

## 2.7.0 — 2026-11-24
- `chronos phone` (also the first step of `chronos mainnet`): keeps the engine running on your phone. It starts a
  stopped engine; adds a hook to ~/.bashrc so a stopped engine starts again every time Termux opens (Android closing
  Termux stops PM2 and the engine with it, which is what happened on 2026-11-24 at 3:23 PM); holds the wake lock;
  sets up boot start when Termux:Boot is installed; opens Android's battery settings for Termux; checks
  notifications; and checks the engine is reaching your portal from its own record of accepted sends.
- Fix (portal sync): the engine reported outcomes and a severity your database did not accept, so a batch carrying one
  was refused (HTTP 422 on 2026-11-24 at 3:19 PM). The database now accepts the engine's words (`lib/vocab.cjs`), the
  engine maps anything else ('warn' → 'warning', an unknown outcome → 'none' with the original kept), a test fails
  if code uses a word the list does not have, and `portal/real_check.sql` checks the real database accepts each one.
- Fix (portal sync): rows the database refuses are now isolated (the batch is split), set aside in
  data/sync-rejected.jsonl and counted; they no longer hold up every row queued behind them. Network errors and 5xx
  are still retried with backoff.
- `chronos service status` says NOT RUNNING when the engine's last heartbeat is over 2 minutes old (it showed the
  last saved phase, "running", for an engine stopped 4 hours earlier).
- A newer Chronos archive saved into your phone's Downloads now raises a notification with an Install button (one
  tap runs `chronos update`). It is never installed without that tap.

## 2.6.0 — 2026-11-24
- Automatic updates on your phone (`CHRONOS_AUTO_UPDATE`, on by default): the engine checks your release service every
  hour and, when a newer release is published (only devices you allowed may publish; every archive is sha256-checked),
  installs it in the background with your .env and data kept, reseals the code and restarts. You get a notification
  when it starts. Never while a trade is in flight, never twice for the same version, never contract changes (those
  need `chronos deploy` and your YES), and not on the cloud engine (notified there). Off: `chronos set CHRONOS_AUTO_UPDATE off`.
- Fix: `chronos update` (and the automatic update) run the installer from a private copy, because the install
  overwrites go.sh while it runs.

## 2.5.0 — 2026-11-24
- `chronos mainnet`: every remaining step to trade on Arbitrum One, in order, from your phone, and safe to run again
  (finished steps are skipped). It asks for your websocket node and wallets (typed and tested), runs the real checks,
  deploys contract v2 only after its real-protocol checks pass (costs shown, sent only on YES), writes the cloud
  settings pack, prints the one Cloud Shell command, then takes the executor address and KMS key and makes the
  executor an operator with gas.
- `cloud/mainnet-cloud.sh`: the Google Cloud half in one command: the HSM executor key and cloud engine
  (gcp-setup.sh), then the portal when chronos-portal.tgz is uploaded.
- Checked live on Arbitrum One for contract v2: the Uniswap, Sushi and PancakeSwap V3 USDC/WETH 0.05% pools each
  report their own factory (so v2's factory check accepts all three); Balancer's flash fee is 0, Aave's 5 bps.

## 2.4.0 — 2026-11-24
- The engine drives contract v2. It reads which contract is deployed (v1 or v2), its Balancer vault and the factories it
  allows, every hour. On v2 it borrows from Balancer when Balancer is cheaper and holds enough of the asset (Aave
  otherwise, including when Balancer is too dry for the smallest size), swaps directly on V3 pools and V2 pairs of
  allowed factories (routers elsewhere), and the shadow test checks every requirement of that exact call (lender,
  vault, factories, routers, caps) before anything is sent. v1 calls are unchanged.
- `chronos deploy --v2`: deploys contract v2 with the Balancer vault and allows each checked venue's factory (V2 fees
  measured on-chain and rounded up; a fee found set too low on the contract is corrected); a v1 address is kept as
  `CHRONOS_FLASH_ARB_V1_ADDRESS`. Nothing is sent without your YES.
- The VP's site-reliability department runs every real check once a day (`chronos verify-real`, minus the test
  notification); results are in the daily report and the portal's new Real checks panel, and a failed check keeps
  site reliability amber.
- Portal: its render test now asserts instead of printing, and its stand-in Supabase client is paired with your real
  project (`portal/counterparts.json`, `portal/real_check.sql`, and the new `portal-backend` real check: every table
  the portal uses exists and a signed-out visitor can read none of it). The `reports` read policy now applies to
  signed-in users only, like every other table.
- Fix: the v2 contract, its artifact and the real-protocol probe were not covered by the code seal; they are now, and a
  test fails if any contract file ships unsealed.
- Portal shows which contract the engine drives.

## 2.3.0 — 2026-11-24
- Every stand-in now has its real counterpart. The tests use local stand-ins (a local chain, test contracts, fake KMS,
  sync, notification and webhook endpoints) to prove failure handling the real systems cannot be made to produce on
  demand; `test/counterparts.json` pairs each one with the real system it stands in for and the check that runs the
  same behaviour against that real system. The suite fails if a stand-in has no real counterpart.
- New command `chronos verify-real`: runs those real checks: your RPC is Arbitrum One and current, Multicall3, real
  Aave V3 reads, every venue confirmed on chain, a real Uniswap quote, your websocket node streaming blocks, your
  deployed contract, contract v2 against the real Aave / Balancer / Uniswap / Sushi / Pancake contracts, your KMS HSM
  key, your release service, a phone notification, your webhook and your AI agent key. Read-only on chain. A check
  that cannot run here says why and is never counted as a pass. The result is kept in data/live/realcheck.json.
- Contract v2 (ChronosFlashArbV2, not deployed): Balancer V2 flash loans (0% fee today) alongside Aave V3, and direct
  swaps on V3 pools and V2 pairs verified against allow-listed factories. 25 logic and attack tests and 17 planted
  bugs, each caught. Its real-protocol probe ships in contracts/v2 and runs inside `chronos verify-real` as one
  eth_call: nothing is signed or sent; its profit checks make their own price gap inside the call, so they prove the
  machinery, not a market opportunity.

## 2.2.0 — 2026-11-24
- Your company: a VP of Operations and seven departments (trading desk, risk & compliance, treasury, site reliability,
  data & records, research, security) run inside the engine. The VP's mission is to keep building and delegating
  until the first verified profit, with full operational control until then and limits only after.
- The VP runs experiments toward profit one at a time, verifies each (kept when progress holds, reverted when risk
  objects or progress falls) and never repeats one; risk can veto.
- Daily report at your report time (default 07:30 America/Los_Angeles) to your phone and the portal's Reports; immediate
  alerts only for money made, money lost and the database down.
- Portal: Company and Reports panels; a `reports` table (owner-only) and the ingest function accept daily reports,
  alerts and build requests.
- The VP's charter is hard-coded (mission, seven objectives in priority order, rules, acceptance gates, cadence): it
  improves only, never repeats a failed change, never stops before the first verified profit, and keeps going after it.
- New settings: `CHRONOS_REPORT_TIME`, `CHRONOS_TZ`. New document: docs/COMPANY.md.
- Fix: `chronos payout` could stop half-way when the second transfer needed slightly more gas than the first
  estimate; the approved gas cap now includes 25% headroom for every transfer (and still stops above it).

## 2.1.0 — 2026-11-24
- Documentation system: reference docs are generated from the code (settings, execution and deploy policy, keys,
  commands, module index, test and planted-bug counts, version) and checked by the test suite and by packaging
  (`chronos docs`, `chronos docs --check`). A release cannot be packaged with stale docs, a module without a header,
  a test file the runner skips, or no changelog entry.
- New `docs/`: architecture, configuration, commands, operations runbook (setup order, updates, monitoring,
  troubleshooting, rollback, incident response), security, testing and releasing; and this changelog.
- Consistency checks: a doc may not mention a setting the code does not use or a command that does not exist; venue
  tables are generated from `venues.json`; every page links home and every link and anchor must resolve; a user
  journey on the docs home walks from install to profit and back.
- Incident resolver: detected problems and error log lines open incidents; researched resolutions run in order, one
  at a time, each verified and never repeated; then an AI agent limited to allowlisted, untried actions; then
  escalation to you (phone, portal, webhook). Recurring problems escalate instead of looping.
- Death-loop breakers: crash-restart loops enter safe mode until stable (cause recorded); scan failures re-initialise,
  back off (capped) and alert.
- `chronos assist [question] [--fix]`: the help agent on the command line, from the same guide; `--fix` runs the
  allowlisted terminal steps, each verified.
- Alert webhook (`CHRONOS_ALERT_WEBHOOK_URL`, `CHRONOS_ALERT_WEBHOOK_SECRET`): signed, redacted, deduplicated.
- Websocket integration completed: Swap events of every watched pool are streamed; a swap re-checks every cycle
  through that pool at once; feeds can be reconnected by the resolver; feed and swap counts reach the portal.
- README: owner-key handling stated precisely (from `.env` if kept there, otherwise asked hidden per run).

## 2.0.1 — 2026-11-24
- Portal: the engine's heartbeat now carries the last scan's figures (cycles checked, raw gaps before the filters,
  what each filter blocked and what it would have netted, best route and its Balancer comparison, gas to beat, fast
  lane, websocket feeds) and the latest `chronos research` summary. New portal panels show them. No URLs, route keys,
  call data or transaction rows leave the device.
- Packaging refuses stray files (screenshots, logs, archives, env files).

## 2.0.0 — 2026-11-23
- Websocket block feed (`ARBITRUM_WSS_URL`, plus `ARB_WSS_URL`, `ALCHEMY_WSS_URL`, `ARBITRUM_WSS_URL_2` for
  redundancy). Each url is tested live and must answer as chain 42161; dropped feeds reconnect on their own.
- Fast lane runs on every new block: the closest cycles plus every cycle through a pool whose price just moved.
- "Before the filters" indicators: raw gaps at the screen size and, per filter, the routes it blocked and the best
  it would have netted.
- `chronos research [hours]`: flash-loan arbitrage that landed on Arbitrum (Aave, Balancer, pool flashes), read
  through your node: contracts, legs, venues (and factories not scanned yet), gas, and what stayed with them.

## 1.2.0 — 2026-11-23
- Cycle finder: every loop of 2 to 4 legs from each flash-loanable token, across every venue.
- Free price screen: a loop whose marginal rates cannot beat the flash fee at any size is dropped before a quote is
  spent (checked against exact pool math on random pools).
- Flips: the best loops are quoted in the other direction and borrowed in every other flash-loanable token on them.
- Venues: Uniswap V2, PancakeSwap V2 and Sushi V3 added and executable (routers, factories and the Sushi V3 quoter
  confirmed on Arbitrum One on 2026-11-23).
- Token discovery: up to 40 traded tokens beyond Aave's reserves, nominated by Blockscout's public list and confirmed
  on-chain.
- Balancer V2 flash fee and lendable amounts read every scan; each route shows its net through Balancer.
- Profitability indicators on the Measure tab. Fast lane re-checks the closest loops between full scans.

## 1.1.2 — 2026-11-23
- `chronos deploy` ignores a `CONTRACT_ADDRESS` that is not a ChronosFlashArb (another tool's contract) and shows a
  plain error, never a stack trace; every error states that nothing was sent.
- Engine → portal sync signs each request with the device's own approved key; the shared sync secret is retired.
- Integrity check reports files that are not part of Chronos.

## 1.1.1 — 2026-11-23
- One-command installer works on the very first device (before any release is published).
- Dashboard no longer crashes before the engine's first mode evaluation.

## 1.1.0 — 2026-11-23
- Device approval and private, versioned releases; one-command install and update.
- Agents inside the engine (watchdog, tuner through approvals, requirements, AI diagnosis).
- `chronos deploy` and `chronos payout`; portal on Supabase.

---

<!-- GENERATED:nav -->
[Project home](README.md) · [Docs home](docs/README.md) · [Company](docs/COMPANY.md) · [Architecture](docs/ARCHITECTURE.md) · [Configuration](docs/CONFIGURATION.md) · [Commands](docs/COMMANDS.md) · [Operations](docs/OPERATIONS.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Releasing](docs/RELEASING.md) · [Server API](docs/API.md) · **Changelog**
<!-- /GENERATED:nav -->
