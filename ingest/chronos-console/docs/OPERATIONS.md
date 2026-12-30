# Operations runbook

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · **Operations** · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.17.0**.
<!-- /GENERATED:version -->

## First-time setup, in order

One command does the phone side in this order and hands the Google Cloud side to one Cloud Shell command:
`chronos mainnet` (run it again after Cloud Shell; finished steps are skipped). The table is what it does.

| # | Step | Command or place | Done when |
| --- | --- | --- | --- |
| 1 | Install on the device | put `chronos-console-<version>.tgz` in Downloads, run the one-command installer | the dashboard opens |
| 2 | Approve the device | portal → Devices → match the pairing code | `chronos device` says approved |
| 3 | Keys and settings | `chronos setup` (imports env-style files on the device, tests each key); the project needs `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (Project Settings → API Keys → Secret keys) | `chronos doctor` shows no missing settings |
| 4 | Websocket feed | `chronos set ARBITRUM_WSS_URL` (hidden prompt; tested live) | portal → Scanner: feeds up, pools watched |
| 5 | Wallets for profit | `chronos set TAX_RESERVE_VAULT 0x…`, `chronos set PAYOUT_WALLET_ADDRESS 0x…` | both saved (checksummed) |
| 6 | Executor key | run `cloud/gcp-setup.sh` in Google Cloud Shell, approve device `chronos-engine` | the script prints the executor address and KMS key name |
| 7 | Executor settings | `chronos set CHRONOS_EXECUTOR_ADDRESS …`, `chronos set CHRONOS_EXECUTOR_KMS_KEY …` | both values are in `.env`, and `chronos verify-real`'s KMS line passes (doctor does not print the executor) |
| 8 | Contract | `chronos deploy` (costs shown, type YES) | contract deployed, routers allowed, executor is operator and funded |
| 9 | Portal | upload `chronos-portal.tgz` to Cloud Shell, `tar xzf chronos-portal.tgz && sh chronos-portal/deploy.sh`, sign in | portal shows heartbeats |

The engine starts in SHADOW. It switches to LIVE on its own only when your promotion rules hold (see
[Configuration](CONFIGURATION.md#execution-policy)).

## Updating

- **Normal path (automatic):** on your phone the engine checks every hour and installs a newer release by itself
  (`CHRONOS_AUTO_UPDATE`, on by default; `off` only notifies, every 6 hours). `chronos update` installs it now. Every archive's sha256 is verified before install; your `.env` and `data/` are kept.
- **From a file:** put the new `chronos-console-<version>.tgz` in Downloads and run the one-command installer. If this
  device may publish, it also publishes the release to your other approved devices.
- **Contract changes** are never automatic: a new contract version is deployed only by `chronos deploy` after you
  approve it.

## Daily operation

| Watch | Where | Healthy |
| --- | --- | --- |
| Engine alive | portal → Engine, dashboard header | heartbeat under 90 s old |
| Scans current | dashboard → Path to profit, stage 2 | last scan within 3 × the scan interval |
| Block feed | portal → Scanner, dashboard System tab | at least one websocket feed up |
| What blocks trades | portal → Scanner "blocked by", dashboard Measure tab | understood; change a limit only on purpose |
| Shadow results | portal → Shadow tests | wins before LIVE |
| Realized profit | portal → Realized (receipts only) | positive after gas |
| Approvals | portal → Needs your approval | decided before they expire |
| Real checks | portal → Real checks, `chronos verify-real` | no fail; "not run" only where nothing is configured |
| Your contract | portal → Scanner "your contract" | v2 to borrow from Balancer and swap pools directly |

`chronos research 6` shows what flash-loan arbitrage actually landed on Arbitrum in the last 6 hours (contracts,
legs, venues, gas, kept), and the portal shows its summary.

## The receipts journal: one writer at a time, and old trades

`data/journal.jsonl` is written by two paths: the daemon's executor (`recordTrade.sent` / `recordTrade.settled` in
`lib/executor.cjs`) and a one-off scan (`recordScan` / `recordQuotes` in `scan.cjs`). Both go through `lib/journal.cjs`,
and every write takes the exclusive lock file `data/journal.lock` around the read of the last line and the append. Only
one writer writes at a time.

* A lock file older than 30 s is stale: the writer moves it aside, removes it with a loud line on stderr (old pid and
  age), and takes the lock.
* A fresh lock is waited for up to 15 s. If it is still held, the write fails loudly with the lock path, the holder pid
  and its start time; no row is written and nothing is skipped silently.
* `chronos journal import [file]` loads the executor's sent-trade log (`data/executions.jsonl` by default) into the
  journal. Every non-empty line becomes one `trade` / `sent` row in file order; duplicate tx hashes stay separate rows;
  every original field is kept verbatim under `imported.fields` and the known fields are also mapped to the journal
  columns. The command prints rows read, rows imported, dropped 0, merged 0, the fields kept, and the record count
  before → after. A missing file, a bad line, a key or URL in a field, an empty file or a second import of the same
  file fails loudly and writes nothing.
* `chronos journal` then shows the imported trades in its summary (`trades N sent`), by venue and by day, and
  `chronos journal tail N` lists them.

## Simulation-only burst (`chronos burst`)

`chronos burst` runs 100 flash-loan attempts (default and cap 100; `--attempts N`), each simulated by one `eth_call` of
the flash-loan `execute(...)` on the best route in the newest `cloud_scans` row (`--route from>to` picks one), and
prints the hit rate. The sender is the public operator address used as the `eth_call` `from` field: no key is read, no
transaction is built and no gas is spent (`lib/burst.cjs`).

* Before any attempt a read-only preflight checks chain id 42161, contract code, not paused, `operators(from)`,
  `maxLoan` for the asset and `allowedRouters` for both leg routers. A failed check refuses loudly and makes no attempt.
* A call the contract lets pass its `minProfit` floor check is a hit; the profit it returns is after the flash fee and
  before gas. A decoded revert is a miss, and `Unprofitable(endBalance, required)` gives the shortfall in USD. A
  transport failure climbs the ladder 1 s then 3 s and, still failing, stops the burst as a FAILED read: it is never
  counted as a miss or a zero.
* Each flash-loan attempt is one `eth_call` to the public Arbitrum One endpoints in `lib/burst.cjs` (`CHRONOS_BURST_RPC_URLS`
  overrides the list), 150 ms apart (`--gap-ms`). It writes a JSON report to `data/burst-<time>.json` (`--out FILE`).
  The last live run is in `reports/BURST-2026-12-28.md`.

## The heartbeat

The engine writes its row to `public.heartbeats` at the top of a loop pass, before the scan and before any chain call:
the service name, the mode, the pass number, the last block it saw and the time. It writes when the mode, the status,
the version, the paused flag or the block bucket (`CHRONOS_BEAT_BLOCK_BUCKET`, 1200 blocks) changed, and otherwise at
most once per `CHRONOS_BEAT_MIN_SEC` (60 s by default, never more than 120 s), so an idle engine writes about once a
minute instead of twice a second. The row's `detail.beat` says why it was written. The check runs first in the pass, so
a pass that follows a gap of at least the minimum still writes before its work, and a change is written before the work
of the pass that made it: a crash, a hung scan or a killed process therefore still leaves the evidence of what it had
reached. If the row cannot be written, the engine logs the reason once and waits before the next try (5 s doubling to
2 min, `CHRONOS_BEAT_BACKOFF_SEC`); the heartbeat never stops the engine. The row carries the same portal fields as
before, so the portal panels keep reading it. The row is replaced on `service` (`on_conflict=service`): the table holds
one row per engine, not a history.

- `chronos beat` prints the newest row and its age in minutes, and exits 1 when it is older than 5 minutes. Use
  `--stale-min N` for another threshold and 2 when the row cannot be read at all.
- A stale row means one of two things: the engine is not running, or it cannot reach the project. Start it with
  `chronos phone` and run `chronos beat` again.
- The line prints the age in minutes and the pass number, so a row that is fresh and stuck at the same pass means the
  loop is not going round even when PM2 says the process is `online`.

### The key the heartbeat uses

Supabase has a new key system. Use the secret key, not the legacy `service_role` JWT:

1. Open your project, then **Project Settings → API Keys → Secret keys**.
2. Copy the key that starts with `sb_secret_`.
3. Run `chronos set SUPABASE_SECRET_KEY` and paste it at the hidden prompt. Set `SUPABASE_URL` the same way if it is
   empty (`chronos set SUPABASE_URL`).

The engine and `chronos beat` read the first of these names that is set: `SUPABASE_SECRET_KEY`, then
`SUPABASE_SERVICE_KEY`, then `SUPABASE_SERVICE_ROLE_KEY`. A device that still holds the legacy key keeps working, so
no name is required on its own. The new key is not a JWT, so it goes on the `apikey` header; the same value also goes
on `Authorization: Bearer`, which is the header a legacy JWT needs.

`HTTP 401` means the key is wrong for that header. The one line it prints names the key name it used, says which header
carried it, and says the key must be the `sb_secret_` one. The key value is never printed, not even its first
characters.

## The cloud engine loop (runs with every device off)

The heartbeat above comes from the device engine (the engine service under PM2, `chronos service`). To keep Chronos alive with every device
switched off, a cloud loop runs on Supabase project `cgahfflzotplqsanetbb` at $0 (free tier, pg_cron and pg_net):

- **Every minute:** pg_cron job `chronos-cloud-engine` runs `public.chronos_cloud_tick()`, which reads the scheduler key
  from Supabase Vault (`chronos_cloud_key`) and POSTs `https://cgahfflzotplqsanetbb.supabase.co/functions/v1/cloud-engine`
  with the header `x-chronos-cloud-key`. The function checks that key and refuses with 401 without it.
- **What one pass does:** reads Arbitrum One (chain 42161) at one pinned block: block number, gas price, contract
  owner and paused, Aave V3 flash premium and ETH price. Then it quotes real USDC -> WETH -> USDC cycles across the
  three V3 venues whose QuoterV2 answers (`uniswap_v3`, `pancake_v3`, `sushi_v3`, fee tier 500, size 200 USDC), prices
  every route after flash premium and gas, and writes: `public.heartbeats` (service `chronos-engine@supabase-cloud`,
  mode `SHADOW`, `detail.sends=false`, pass number, best route and its gross, premium, gas and net),
  `public.cloud_scans` (one row per pass, every measured route), `public.opportunities` (only routes with net above
  zero) and one project-loop heartbeat event. It holds no key, cannot sign and sends nothing. If a required chain read
  fails, or no quote answers, it writes no heartbeat and returns 503.
- **Watchdog every 5 minutes:** pg_cron job `chronos-cloud-watch` runs `public.chronos_cloud_watch()`. It reports
  loudly (a critical `public.reports` row plus a POST to ntfy `chenzo-keeper-7f3a91bd`) when the cron job is missing,
  inactive or not every minute, when the cloud heartbeat is missing, a BOOT row or older than 300 s, or when the newest
  cloud scan is older than 300 s. It repeats every 15 minutes while the fault lasts, keeps one alert per outage in
  `public.cloud_watch_state`, and sends one "Chronos cloud engine back" alert on recovery. It also deletes cloud scan
  rows older than 7 days.
- **Check the live state:** `cd ingest/chronos-console && node tools/cloudloop-live.mjs` reads the schedules, the
  heartbeat and the newest scan through the Supabase Management API. Exit 0 is PASS; exit 1 is FAIL with each failed
  check named (schedule missing, heartbeat stale, scan stale). `--max-age-sec N` changes the limit (0 proves the stale
  branch fails). `--json` prints the full record. It needs `SUPABASE_ACCESS_TOKEN`; a missing token is exit 2.
- **Refresh the command center page:** `node tools/cloudloop-live.mjs --write-snapshot data/cloud_heartbeat.json`
  writes the cloud read the page shows (the check fails when the file is older than 300 s or BOOT; a missing file is
  "not run", never pass). Then `node bin/chronos.cjs center --json > /tmp/chronos-telemetry.json` and
  `node deploy/centerapp/build.mjs --telemetry /tmp/chronos-telemetry.json --out apps/chronos-docs/app` from the repo
  root, commit and push `chronos-docs`.
- **Deploy or rotate the key:** apply `server/migrations/2026-12-27-cloud-engine.sql` and deploy the `cloud-engine`
  function (`sh deploy/loop-deploy.sh --yes` does both through the normal path, or `npx -y supabase@3.6.0 functions
  deploy cloud-engine --remote=cgahfflzotplqsanetbb --no-verify-jwt --use-api --yes` from the repo root). Run
  `node ingest/chronos-console/tools/cloudloop-setup.mjs` once with `SUPABASE_ACCESS_TOKEN` set: it generates one
  random key, stores it in Vault as `chronos_cloud_key` and on the cloud-engine function as its scheduler secret, and prints names
  only. Running it again rotates both.
- **Stop or roll back:** `select cron.unschedule('chronos-cloud-engine'); select
  cron.unschedule('chronos-cloud-watch');` in the project SQL editor stops both jobs. The rows and tables can stay;
  the watchdog is off when its job is off.
- **What the cloud loop cannot do:** run the full Node engine (the engine service under PM2). That needs a long-lived process,
  ethers and a local `data/` folder plus websocket feeds, which a Supabase Edge Function does not provide. The full
  engine still needs a 24/7 host. The $0 path already documented is the Oracle Cloud Always Free VM
  (`ci/oracle/README.md`, needs Chenzo's Oracle account); `cloud/gcp-setup.sh` is the paid Google Cloud path (needs his
  account and billing; do not start it without his yes).

## Restarting the engine that runs under PM2

PM2 supervises the engine. It keeps the script path and the working folder of the process it started, so killing the
process is not a restart of your new code: PM2 starts the same old copy again, from the old folder. That copy cannot
write the heartbeat, so the portal shows an engine whose process is `online` and whose heartbeat never moves.

The restart that works, run in the folder that holds `bin/chronos.cjs`:

```sh
cd ~/chronos-console
pm2 delete all
chronos service install
pm2 save
```

- `pm2 delete all` removes the saved entry, so PM2 has nothing old to bring back. It also removes your other PM2 apps;
  start them again afterwards if you run any.
- `chronos service install` writes `data/pm2.config.cjs` for this folder — its `bin/chronos.cjs`, the `node` that is
  running now, and the engine's own log files — then starts it. There is no ecosystem file to hand-edit.
- `pm2 save` keeps that entry for the next boot; Termux:Boot runs `pm2 resurrect`.

Then check it, in this order:

```sh
pm2 list          # chronos-engine: online, and the restart count stops climbing
chronos beat      # the age in minutes and the pass number
```

If `chronos beat` still shows an old row while `pm2 list` says `online`, the running copy is not this folder. Compare
`pwd` with the script path and `pm_cwd` in `pm2 jlist`, then run the four commands above again in the right folder.

## Keeping the engine running on your phone

Android may close Termux (swiped away, battery optimisation, low memory), and the engine stops with it. `chronos phone`
fixes what can be fixed from Termux and lists the rest: it starts a stopped engine, makes Termux start it again every
time you open Termux, holds the wake lock, sets up boot start (needs the Termux:Boot app from F-Droid), opens the battery
settings (set Termux to Unrestricted), checks notifications (Termux:API) and checks the engine is reaching your portal.
It is safe to run any time; `chronos mainnet` runs it first.

## Your executor key on the phone (2.9.11)

Until the Cloud KMS executor runs, your own operator account can sign trades on the phone:

1. `chronos executor import`: type its private key at the hidden prompt (Termux, never in chat) and pick a passphrase
   (twice). It is kept only in the encrypted keystore; the owner key is refused here.
2. `chronos executor unlock` (asked at the end of import too): starts the key agent. The engine picks it up within a
   minute; `chronos executor status` shows the agent and checks your real contract (operator, gas, refusal probes).
3. After a phone restart the agent is locked: you get a notification, trading is held, and `chronos executor unlock`
   resumes it. Engine restarts never lock it.
4. `chronos executor lock` stops it at any time (for example once the Cloud KMS executor is live).

## Hearing what Chronos does (2.9.17)

`chronos narrate` reads the engine's live commentary aloud. Once on the phone: install the Termux:API app (F-Droid,
same source as Termux) and run `pkg install termux-api`; `chronos narrate --voices` lists your voice engines and
`chronos set CHRONOS_VOICE_ENGINE <name>` picks one (Google's speech engine has the most natural voices; choose the
voice itself in Android Settings → Text-to-speech). Space pauses and resumes, q quits; your place is kept.

## Moving to contract v2

Contract v2 (`ChronosFlashArbV2`) borrows from Balancer V2 (0% fee when last read) as well as Aave, and swaps directly
on V3 pools and V2 pairs of factories it allows, which costs less gas than going through a router. It is not
externally audited. In order:

1. `chronos verify-real` on your phone: its contract v2 line runs v2 against the real Aave, Balancer, Uniswap, Sushi
   and Pancake contracts in one eth_call (nothing sent). All 12 of its checks should pass.
2. `chronos deploy --v2 --plan`: every transaction and its worst-case cost, nothing sent. It deploys v2 with the Balancer
   vault, allows each checked venue's factory (V3 with fee 0; V2 with its swap fee measured on-chain, rounded up), makes
   your executor an operator, allows the routers and sets the loan caps.
3. `chronos deploy --v2` and type YES. Your v1 address is kept as `CHRONOS_FLASH_ARB_V1_ADDRESS` (still yours: withdraw
   from it any time); `CHRONOS_FLASH_ARB_ADDRESS` becomes v2 and the engine restarts on it.
4. The engine reads which contract it drives every hour. On v2 it borrows from Balancer when Balancer is cheaper and
   holds enough of the asset (otherwise Aave), swaps directly on pools and pairs of allowed factories (routers
   elsewhere), and shadow-tests each exact call against your contract before anything is sent, as before.

## Deploying contract v3 from your owner account

`0xB2B33E9464c060aF8e6B95eaF77FE3954e7E13A0` is your owner account. A contract is owned by whoever sends its
deployment transaction, so deploying v3 from that account is the supported route: the new address answers `owner()`
with it, and every setup call below can be sent by the same key.

The v2.3 build at `0x31837899Aa8e17a5EF802A17e86149216545D076` is owned by another wallet
(`0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a`). The owner account cannot send `setOperator`, `setRouter`,
`setFactory`, `setV3Lookup`, `setCurvePool` or `setMaxLoan` to it, so it stays as it is, with the allowlist it
already has.

In a terminal on the device that holds the owner key:

```sh
cd ~/chronos-console
chronos deploy --owner 0xB2B33E9464c060aF8e6B95eaF77FE3954e7E13A0 --plan
chronos deploy --owner 0xB2B33E9464c060aF8e6B95eaF77FE3954e7E13A0
# type YES for the deployment, then YES for the setup transactions
chronos deploy --owner 0xB2B33E9464c060aF8e6B95eaF77FE3954e7E13A0 --plan   # every step in place, nothing left to send
chronos watch-allow                                                            # exit 0 only when every executable venue is allowed
```

`chronos deploy` is **v3.1.0** unless you name another build: `--v1` or `--v2` is the only way to send those, and an
artifact that is not the build its flag implies — judged by its compiled contract name and its ABI, not by its source
text — is refused before anything is signed. The first command prints the
preflight, then the deploy transaction and the setup transactions that follow it, each with the address it calls and its
gas; nothing is sent. The preflight is one screen — contract, version and bytecode sha256, the owner and operator it
would be born with, the gas at the current base fee, and the five conditions it refuses (`owner == operator`, zero owner,
any chain but Arbitrum One, the engine's executor key named as owner, and a key read from `.env` as owner when `--owner`
was not passed). If one of them applies it stops there, before the YES. `--plan` sends nothing, so the `.env` case cannot
stop it: it prints that refusal and says a real run would stop on it, instead of reporting that none apply. The first
command therefore agrees with the second. The second command resolves the owner key (MetaMask, your encrypted keystore, a
key in `.env`, or typed hidden for the run) and sends, in this order:

1. the deployment: your owner account becomes `owner()` of the new contract, whose address is written to
   `CHRONOS_FLASH_ARB_ADDRESS`.
2. `setOperator(<executor>, true)` when `CHRONOS_EXECUTOR_ADDRESS` is set: the executor may then call `execute()`.
3. `setRouter(<router>, true)` for every executable venue whose router passed its on-chain check.
4. `setFactory(<factory>, true, 0)` for the V3 and CL venues traded pool-direct, plus `setV3Lookup(<factory>, 1)` for
   the CL venues (Dromos, Ramses), whose pools are found by tick spacing; `setFactory(<factory>, true, <fee>)` for V2
   pairs, with the fee measured from a real quote and rounded up.
5. `setCurvePool(<pool>, true)` for each Curve pool that passed its check.
6. `setMaxLoan(<asset>, <cap>)` for each traded flash-loanable asset: your largest `SIZE_LADDER_USD` × (1 +
   `MAX_LOAN_HEADROOM_PCT`) at the Aave oracle price.
7. the ETH the executor lacks to reach `EXEC_GAS_TOPUP_ETH`.

Every step is listed with what it does before you type YES, and a step already in place is skipped when you run the
command again. The preflight is printed once before the first YES; the deploy and the setup each ask separately.

Without an executor the deploy still runs: steps 2 and 7 are skipped and the screen says so. Run
`chronos set CHRONOS_EXECUTOR_ADDRESS 0x…`, then the same `chronos deploy --owner …` command again: that run
sends `setOperator(0x…, true)` and the top-up, and skips everything already set.

`--owner` pins the account for the run. The key you unlock must be that address, or the command refuses before
anything is sent; with `--plan` no key is asked at all and the costs are priced from the address. When
`CHRONOS_FLASH_ARB_ADDRESS` holds a contract owned by another account, `--owner` deploys a new one from the pinned
owner and leaves the old address untouched; without `--owner` the command refuses that address, as before. The key is
never printed, written to a file or sent anywhere but the chain.

## What turns a deployment into profit

A deployed contract earns nothing by itself. These are the levers that decide whether the engine keeps money on Arbitrum
One, in the order they matter:

1. **Close the database before you trade.** `portal-grants` (run by every `chronos verify-real`, and by the engine hourly)
   compares the grants `server/schema.sql` promises with the deployed project and writes the fix to `data/live/grants.sql`,
   one statement per line, ready to paste into the Supabase SQL editor. A portal a signed-out visitor can read is the one
   failure that can cost more than any missed trade.
2. **Borrow where it is cheapest.** Contract v2 borrows from Balancer V2 (0% fee when last read) as well as Aave, and swaps
   directly on pools it allows instead of paying a router; `chronos deploy --v2 --plan` prices every transaction before
   anything is sent.
3. **Spend less gas per trade.** `chronos tune small-trades` moves the size ladder down to $25 and the floor to $0.05 or
   1.5× the route's own gas (`FLOOR_GAS_MULT`), which is where small gaps become worth taking; `chronos tune undo`
   reverses it.
4. **Find the route inside the block.** `ARBITRUM_WSS_URL` turns on the per-block fast lane; a second provider
   (`ARB_RPC_URL_2`) and a paid plan named in `INFURA_PLAN` or `SWIFTNODES_PLAN` give the scans room to pace themselves. A
   gap quoted three seconds late is a gap someone else already took.
5. **Let the shadow earn the promotion.** The engine goes LIVE on its own rules only — `PROMOTE_MIN_WINS` shadow wins at
   `PROMOTE_MIN_WIN_RATE_BPS`, positive after gas — and `CHRONOS_MODE` is not a switch to force. Every exact call is
   shadow-tested against your contract before it is sent.
6. **Read what blocks trades before you lower a limit.** The dashboard's "blocked by", `chronos research 6` (what actually
   landed in the last six hours: legs, venues, gas, what the winners kept) and `chronos measure` (a timed GO / NO-GO) say
   which limit is doing the blocking. Change one at a time: `MIN_NET_PROFIT_USD`, `GAS_CEILING_GWEI`, `MAX_SLIPPAGE_BPS`,
   `DEPTH_MIN_USD`.
7. **Keep the floor above the bill.** A trade that wins 4 bps and pays 6 in gas loses; `MIN_PROFIT_CAPTURE_BPS` and
   `MIN_NET_PROFIT_USD` are the two numbers that keep the engine out of those.
8. **Keep the executor funded and the key cold.** The executor needs ETH for its own gas (`chronos deploy` tops it up). A
   Cloud KMS HSM key beats a key on the phone, and `chronos executor lock` stops the phone key the moment the KMS one is
   live.
9. **Take the profit out on a schedule, not on a feeling.** `chronos payout` sends the confirmed profit's T1 reserve
   (`POLICY_T1_TAX_BPS`) to `TAX_RESERVE_VAULT` and the rest to `PAYOUT_WALLET_ADDRESS`. Two rules return the engine to
   SHADOW: `MAX_CONSECUTIVE_REVERTS` reverts in a row, and the profit guard — `GUARD_MIN_SENDS` live sends in the UTC day
   (default 5) with a realized net of $0 or less (`lib/mode.cjs`), not a count of losing sends.
10. **Judge it on receipts.** The portal's Realized tab counts only profit events from your own contract with a real tx
    hash, and `chronos progress` walks the milestones the chain can prove. Everything else is a quote, not money.

## Automatic resolution

Every problem the engine detects, and every error line in its log, opens an **incident**. For each incident the
engine:

1. runs the problem's researched resolutions **in order, one at a time** (table below);
2. **verifies** each one: it waits, then checks whether the problem is still there, and records the evidence;
3. **never repeats** a resolution within the same incident;
4. when the list is used up, lets the **AI agent** (if `OPENROUTER_API_KEY` and `CHRONOS_AGENT_MODEL` are set) pick up
   to two more steps, only from the allowlisted actions not yet tried, verified the same way;
5. **escalates to you** when nothing is left: phone alert, portal (agent activity), and your webhook, with the exact
   steps;
6. escalates at once a problem that **came back 3 times within an hour** after being resolved, instead of looping.

Death loops are broken separately: a crash-restart loop puts the engine in **safe mode** (shadow only, websocket feed
and fast lane off, no token discovery, 4× slower scans) until it has run 30 minutes without crashing; the recorded
crash cause is shown by `chronos assist`. One global guard owns the process (`lib/strict.cjs` `installGlobalGuards`):
a closed websocket connection left behind by a feed reconnect is logged as `ignored (closed connection)` and the engine
keeps running; any other uncaught error or unhandled rejection writes its cause to `data/live/starts.json`, appends it
to the crash log, and exits 1 so PM2 restarts the engine. A second guard never shadows the first: a later install
replaces the earlier listener. The hang watchdog starts before start-up discovery: a hung start-up is ended and
restarted as well as a hung main loop, start-up discovery gets the bounded `INIT_GRACE_SEC` grace, and retry waits
beat the watchdog. The first clean start after a crash logs `recovered after a crash restart` and its start notice
names the last crash cause; four unclean starts in 10 minutes still hold SHADOW and alert you. Repeated scan failures re-initialise after 3, back off from 6 (at most 5
minutes between scans), and alert you at 10. The watchdog restarts a stalled engine at most 3 times an hour.

Nothing automatic touches keys, limits, deploys, code or funds.

<!-- GENERATED:resolutions -->
| Problem | Automatic resolutions, in order (each verified, never repeated) | When those are used up, you |
| --- | --- | --- |
| No RPC node answers as Arbitrum One | `web-reference-check` → `reinit` → `failover-node` → `backoff` → `reduce-load` | fix the url in chronos setup or add ARB_RPC_URL_2 |
| Node unreachable or timing out | `web-reference-check` → `reinit` → `failover-node` → `backoff` | check your provider; add a second node (ARB_RPC_URL_2) |
| Node rate-limited (HTTP 429) | `reduce-load` → `backoff` → `fast-lane-off` → `failover-node` | chronos nodes shows each plan's limits; raise the plan (INFURA_PLAN / SWIFTNODES_PLAN tell Chronos) or add a node from another provider |
| Node behind the chain | `failover-node` → `reinit` | switch provider or add a second node |
| Last scan failed | `reinit` → `failover-node` → `clear-market-cache` → `reduce-load` → `backoff` | read the message; chronos doctor |
| Stage 2 not met, 0 errors | `scan-now` → `reinit` → `restart-engine` | chronos service status, then chronos service restart |
| Many quotes failing | `reduce-load` → `failover-node` → `clear-market-cache` | check your node; chronos doctor |
| No executable venue passed its check | `web-reference-check` → `reinit` → `failover-node` | check venues.json against the chain (chronos audit) |
| Aave reports no flash-loanable asset | `web-reference-check` → `reinit` → `failover-node` | check Aave status; the engine stays in shadow |
| Websocket feed down | `restart-feed` → `fast-lane-off` | check the wss url (chronos set ARBITRUM_WSS_URL) |
| Portal sync backlog | `flush-sync` | chronos device (approved?), then check the portal |
| Disk full or state cannot be written | `prune-logs` | free space on the device |
| Trades reverting | `shadow-only` | read the shadow failures in the portal before changing limits |
| Nonce errors | `reinit` | make sure no other program sends from the executor address |
| Executor out of gas | none: only you can resolve it | send ETH on Arbitrum to the executor address (chronos deploy tops it up) |
| `Code integrity check failed` | none: only you can resolve it | chronos update (reinstalls the verified release) or re-seal a deliberate change |
| State file failed its signature check | none: only you can resolve it | something wrote to the engine state file: check the device; chronos service restart |
| Policy check failing | none: only you can resolve it | chronos doctor lists the policy and its fix |

| Action | What it does |
| --- | --- |
| `web-reference-check` | compare your node with Arbitrum's public endpoint (is the chain moving? is your node behind or down?) |
| `reinit` | re-initialise the chain connection, venues and pool list |
| `failover-node` | switch to your next configured RPC node |
| `backoff` | double the time between scans (at most 5 minutes) |
| `reduce-load` | halve parallel quotes and batch size, and pause the fast lane |
| `fast-lane-off` | pause the per-block fast lane (full scans continue) |
| `clear-market-cache` | drop the cached pool list and rediscover pools |
| `restart-feed` | reconnect the websocket block feeds |
| `scan-now` | start a scan immediately |
| `shadow-only` | stop sending for an hour (shadow tests continue; nothing is sent) |
| `flush-sync` | push the queued portal rows now |
| `prune-logs` | rotate engine logs larger than 5 MB (the last 1 MB is kept) |
| `restart-engine` | restart the engine (at most 3 times an hour) |
<!-- /GENERATED:resolutions -->

On this device, `chronos assist --fix` runs the terminal resolutions that need no decision from you (keep Termux
awake, start or install the engine service, create the device key), in order, verifying each.

**Webhook:** set `CHRONOS_ALERT_WEBHOOK_URL` (https) and optionally `CHRONOS_ALERT_WEBHOOK_SECRET` with
`chronos set`. Each incident, attempt, verification, resolution and escalation is POSTed as JSON with
`x-chronos-signature: t=<unix seconds>,v1=<HMAC-SHA256 of "t.body">`. Text is redacted; the same event is not sent
twice within a minute.

## Troubleshooting

`chronos assist` checks your device and engine, finds which of these rows apply, and shows the fix. Ask it a question
too: `chronos assist "why no trades?"`.

| Symptom | Cause | Fix |
| --- | --- | --- |
| `curl: (22) … 404` on the first device | nothing published yet | put the release archive in Downloads; the installer uses it |
| `gcp-setup.sh`: `contains a secret-looking line` | the settings file is not the one `chronos cloud-pack` writes: it is an `.env`, or it holds a node url, a service-role key, an API key or a webhook secret | write it again with `chronos cloud-pack`, then check it before uploading: `sh cloud/gcp-setup.sh --check-settings chronos-settings.env` (0 clean, 1 a secret in a name or a value, 2 no such file) |
| `gcp-setup.sh`: `has a value shaped like a credential` | a key, a seed phrase or a password in a url was pasted into a setting whose name looks harmless — a count, a model name, a list of token addresses — so the file is hand-made, not a pack | write it again with `chronos cloud-pack`. The guard reads values for a JWT, 64 hex, a seed phrase, `sk-`/`AIza`/`ghp_`/`github_pat_`/`xoxb-`/`sk_live_`/`AKIA` and `-----BEGIN`; a 40-hex address is public and stays allowed |
| engine stops; logs show `WebSocket was closed before the connection was established` or `provider destroyed` (before 2.9.12) | a websocket feed error that nothing caught | update to 2.9.12 or newer; then `chronos service start` (and `chronos phone` on phones) |
| `Chronos engine cannot start: exceeded maximum retry limit` | your node is rate-limiting or out of quota | 2.9.12 moves to your next node each minute; add a second provider (`chronos set ARB_RPC_URL_2`) or a paid plan |
| emails stop with `daily limit of 40 emails reached` in email_log | one alert repeating (before 2.9.12) | fixed server-side: repeats within 30 min are not emailed |
| update check: `Registry audit … N mismatch(es)` on every pool (2.9.8–2.9.11) | the Curve venue broke the audit | fixed in 2.9.12; what remains is real (`chronos audit` shows each pool) |
| update check: `Drive env files … rclone reported an error` | rclone's message was hidden | 2.9.12 shows it with its fix; `chronos verify-real` (drive-remote) tests Drive on its own |
| Drive: `your Drive sign-in for rclone expired` | Google token revoked or expired | `rclone config reconnect gdrive:` and sign in once |
| Drive: `took over 4 min to list` | a large Drive | `chronos set CHRONOS_DRIVE_ENV_FOLDER "<folder with your env files>"` |
| portal: killer `dead pool` | a route through a pool with almost nothing behind it | nothing to do: it is benched automatically; `DEPTH_MIN_USD` sets the floor |
| verify-real: `blockscout-witness` fails (before 2.9.15) | Blockscout indexing a few seconds behind, or asking for a key | 2.9.15 tolerates indexer lag and uses Etherscan (`chronos set ETHERSCAN_API_KEY`) when Blockscout does not answer |
| verify-real: executor-agent `no executor keystore on this device` | the phone key was never imported here | `chronos executor import`, then `chronos executor status` |
| `No speech engine on this device` (chronos narrate) | Termux:API missing | install the Termux:API app, then `pkg install termux-api` |
| narrate: `no voice engine answered` | Termux:API not allowed yet | open the Termux:API app once and allow it |
| log: `burst: every node is cooling down` | every node in the burst hit its limit at once | nothing to do: the next scan starts when the first node is back; add a node (`chronos set ARB_RPC_URL_2`) for more room |
| log: `burst mode: no node can join it` | every node may bill per request, or you have one node | add a free node, or `chronos set CHRONOS_BURST_NODES all` if you accept per-request billing |
| `executor key is locked (the key agent is not running on this phone)` | the phone restarted, or `chronos executor lock` | `chronos executor unlock` |
| `refused by the key agent: …` | something asked the phone key to sign a non-trade (or over the gas cap) | nothing was signed; if it is a real trade over the cap, raise `CHRONOS_AGENT_MAX_TX_ETH`, then lock and unlock |
| `the executor keystore here is 0x… but CHRONOS_EXECUTOR_ADDRESS is 0x…` | the key you imported is for another account | `chronos executor import` with the key for your executor, or set the address to the imported one and make it an operator (`chronos deploy`) |
| `the agent was unlocked for contract 0x…, yours is now 0x…` | you deployed a new contract after unlocking | `chronos executor lock`, then `chronos executor unlock` |
| `chronos deploy` says `CONTRACT_ADDRESS … is not a ChronosFlashArb` | that address belongs to another tool | nothing to do: Chronos uses `CHRONOS_FLASH_ARB_ADDRESS` and leaves the other key alone |
| `not a valid 0x address (checksum failed)` | a placeholder or mistyped address | paste the real address from your wallet |
| Portal shows no data from a device on 1.1.0 | 1.1.0 used the retired shared secret | install 2.0.1 or newer; it signs with the device key |
| `this device is not enrolled yet` | device key missing or not approved | `chronos device`, then approve the pairing code in the portal |
| Stage 2 not met, 0 errors | scans stale: engine stopped or dashboard not following it | `chronos service status`, then `chronos service restart` |
| Engine stops when the phone screen is off | Android killed Termux | run `termux-wake-lock` in Termux |
| `Code integrity check failed` | code differs from its seal | reinstall the release, or `chronos unlock` → change → `chronos seal` if deliberate |
| Foreign files reported by `chronos doctor` | files from another project in the Chronos folder | move them out (do not delete without checking what they are) |
| No routes approved for hours | real market: gaps closed or below your floor | read "blocked by" and `chronos research`; lower a limit only deliberately |
| Broken pools are taking the quotes | the best route loses ~100% of its size: a drained pool with a fake price, not the market | `chronos update` (2.9.6 leaves pools more than 20% from the oracle out of routing) |
| Engine keeps crashing (SHADOW, held) | an error stops the engine again and again | `chronos assist` shows the recorded cause from `data/live/starts.json`; fix it, then `chronos service restart` |
| Node unreachable or timing out | the provider is down, slow, or the network dropped | automatic: reference check, re-initialise, switch node, back off; you: check your provider, add `ARB_RPC_URL_2` |
| Node rate-limited (HTTP 429) | too many requests for your provider plan | automatic: lower load, back off, pause fast lane, switch node; the block watcher's shared budget (`lib/ratebudget.cjs`) reads and writes one shared state file (schema `rate-budget-live/v1`; set `CHRONOS_RATE_BUDGET_STATE_FILE` to the keeper's `state/rate-budget.json` to share it), checks remaining quota per host before sending, spreads calls, waits within `maxWaitMs` or moves host, refuses loudly on a missing budget row or state stale beyond its window (`rate budget GUARD:`), and on the first 429 backs that host off for `limitErrorBackoffMs` (default 5 min; doubles on the next limit error on the same host up to `maxBackoffMs` 1 h), halves its rate and does not retry the pass; `node tools/rate-headroom.mjs` prints live headroom per host with PT read time; you: raise the plan or add a node |
| Node behind the chain | your node's block is well behind Arbitrum's public endpoint | automatic: switch node, re-initialise; you: change provider |
| Many quotes failing | node trouble or a pool that changed | automatic: lower load, switch node, rediscover pools; you: `chronos doctor` |
| No executable venue passed its check | a venue address changed or the node is wrong | automatic: reference check, re-initialise, switch node; you: `chronos audit` |
| Aave reports no flash-loanable asset | node trouble or Aave paused | automatic: reference check, re-initialise, switch node; the engine stays in shadow |
| Websocket feed down | the websocket provider dropped or the url is wrong | automatic: reconnect, then fall back to timed re-checks; you: `chronos set ARBITRUM_WSS_URL` |
| Portal sync backlog | the device cannot reach the portal or is not approved | automatic: push the queue; you: `chronos device`, approve in the portal |
| Disk full or state cannot be written | the device ran out of space | automatic: rotate large engine logs; you: free space |
| Trades reverting | the market moved between simulation and inclusion | automatic: stop sending for an hour (shadow continues); the profit guard also returns to shadow |
| Nonce errors | another program sends from the executor address | automatic: re-initialise; you: use the executor address for Chronos only |
| Executor out of gas | the executor's ETH ran low | you: send ETH on Arbitrum to the executor (`chronos deploy` tops it up) |
| State file failed its signature check | something other than the engine wrote its state file | you: check the device, then `chronos service restart` |
| Policy check failing | a policy from your baseline is not met | you: `chronos doctor` lists it and its fix |
| Settings missing | required settings are not in `.env` | `chronos setup`, then `chronos doctor` |
| No RPC node answers as Arbitrum One | url wrong, provider down, or not chain 42161 | check the url in `chronos setup`; add a second node (`ARB_RPC_URL_2`) |
| Device not approved yet | the pairing code has not been approved in the portal | portal → Devices → approve the code `chronos device` shows |
| Engine not running | service stopped or never installed | `chronos service install` (first time) or `chronos service start` |
| PM2 says `online`, the heartbeat never updates | PM2 restarted the copy it already had, from another folder, so that copy cannot write the row | `cd` to the folder that holds `bin/chronos.cjs`, then `pm2 delete all`, `chronos service install`, `pm2 save`; check with `chronos beat` |
| A code change has no effect after a restart | the process came from an old folder or an old `node` | the same four commands; `pm2 jlist` shows the script path and `pm_cwd` it is really running |
| Last scan failed | node, quote or settings error shown in the message | read the message; `chronos doctor`; the watchdog restarts a stalled engine |
| No websocket feed | no `wss://` url set, so re-checks run on a timer | `chronos set ARBITRUM_WSS_URL` (hidden prompt, tested live) |
| No executor yet | the Cloud KMS signing key is not set up | run `cloud/gcp-setup.sh` in Cloud Shell, then `chronos set CHRONOS_EXECUTOR_ADDRESS` and `CHRONOS_EXECUTOR_KMS_KEY` |
| Contract not deployed | `CHRONOS_FLASH_ARB_ADDRESS` is not set | `chronos deploy` (costs shown, type YES) |
| Profit wallets not set | `TAX_RESERVE_VAULT` or `PAYOUT_WALLET_ADDRESS` missing | `chronos set TAX_RESERVE_VAULT 0x…` and `chronos set PAYOUT_WALLET_ADDRESS 0x…` |

## Deploying the server: migrations and functions

`deploy/loop-deploy.sh`, from the repository root on your laptop, applies every file in `server/migrations/` (in
filename order) and deploys the functions that changed since `server/DEPLOYED.json` (ingest and decisions always),
then checks the result and records it. It needs Node, curl and a Supabase personal access token
(supabase.com/dashboard/account/tokens), read from `SUPABASE_ACCESS_TOKEN` or typed hidden; the token is never printed,
written to a file or put on a command line.

    sh deploy/loop-deploy.sh --dry-run     # every step it would take; sends nothing
    sh deploy/loop-deploy.sh               # project cgahfflzotplqsanetbb; asks you to type the ref before the first change

It stops at the first step that fails and says which. Every migration is idempotent, so running it again after a fix
is safe. Functions are deployed with JWT verification off (`--no-verify-jwt`): they check each device's signature
themselves, and with it on every device would be refused; step 3 refuses a function that came up otherwise. At the
end it prints the two files to commit (`server/DEPLOYED.json` and `SEAL.json`). `test/loopdeploy.test.cjs` runs the
script against a local stand-in for the Management API.

## Database: one-time SQL for 2.9.7
Run once in the Supabase SQL editor (project cgahfflzotplqsanetbb). It lets the VP's audits into `reports` and removes
the default public grants on the new tables and views (row-level security already hides every row; this closes the
grants too):

```sql
alter table public.reports drop constraint if exists reports_kind_check;
alter table public.reports add constraint reports_kind_check check (kind = any (array['daily-report','alert','build-request','audit']));
revoke all on public.chain_trades, public.pool_moves, public.competitors, public.venue_usage, public.chain_policies, public.chain_indicators, public.chain_numbers from anon, authenticated;
grant select on public.chain_trades, public.pool_moves, public.competitors, public.venue_usage, public.chain_policies, public.chain_indicators, public.chain_numbers to authenticated;
revoke all on function public.chronos_pool_moves_broadcast(), public.chronos_prune_moves() from public, anon, authenticated;
```

## Rollback

The installer only moves forward to newer releases, so a rollback is done by hand. Your `.env` (in the workspace
folder) is untouched; `data/` is copied across.

```sh
cd ~/workspaces/chronos-master-workspace
chronos service stop
mv chronos-console chronos-console.prev
tar xzf /sdcard/Download/chronos-console-<previous version>.tgz
cp -r chronos-console.prev/data chronos-console/
(cd chronos-console && sh install.sh)
chronos service start && chronos doctor
```

The contract is unaffected by engine rollbacks. To stop all sends immediately without touching the engine, run
`chronos set CHRONOS_MODE shadow`, or pause the contract from the owner wallet.

## Incident response

| Incident | Do now | Then |
| --- | --- | --- |
| A secret was exposed (chat, screenshot, shared file) | rotate it at the provider; set the new value with `chronos set KEY` | check the provider's usage log; restrict the file's sharing |
| Executor key suspected compromised | disable the KMS key version in Google Cloud; `chronos set CHRONOS_MODE shadow` | remove the operator with `setOperator(executor, false)` from the owner wallet; create a new key |
| Repeated reverts | the profit guard returns the engine to SHADOW after losses; confirm in the portal | read the shadow failures; adjust limits only after understanding them |
| Unknown device in the portal | Deny or Revoke it | review approved devices; only approved devices receive releases |
| Funds left in the contract | `chronos payout` | verify the receipts in the portal |

## Is filling UniswapX orders worth it? (chronos uniswapx, unreleased)

`chronos uniswapx` measures, read-only, whether Chronos could gain by filling UniswapX Dutch_V3 orders on Arbitrum One.
Nothing is signed, sent or deployed: GET requests to Uniswap's Trading API and Etherscan, and eth_calls to your node.

| What | Command | What it needs |
| --- | --- | --- |
| Both parts | `chronos uniswapx` | `UNISWAP_API_KEY` (open orders), your Arbitrum node and `GAS_UNITS_ASSUMED` (pricing), `ETHERSCAN_API_KEY` (history) |
| History only | `chronos uniswapx --history-only` | `ETHERSCAN_API_KEY` |
| Longer history | `chronos uniswapx --days 14` | at most 30 days |
| More open orders | `chronos uniswapx --pages 10` | 50 orders a request, 4 requests a second at most |

- **Open orders**: `GET https://trade-api.gateway.uniswap.org/v1/orders?orderStatus=open&orderType=Dutch_V3`, the key in
  the `x-api-key` header only (source: developers.uniswap.org/docs/api-reference/get_order, read 2026-12-14). The API
  has no chain filter: orders not on chain 42161 are dropped. Each signed order (`encodedOrder`) is decoded and is the
  only source of amounts; an order naming a reactor other than `0xB274d5F4b833b61B340b654d600A864fB604a87c`
  (V3DutchOrderReactor, github.com/Uniswap/UniswapX README; Blockscout shows it verified under that name) is refused.
- **Resolution**: ported from the reactor's own contracts (commit 4003bedf): cosigner amounts, base-fee adjustment,
  block decay rounded in the swapper's favour, then exclusivity.
- **Pricing**: on your executable venues only (direct, or through WETH or USDC), quoted at one block, after the live
  price gate passed at that block. Expected net = what our pools return − what the order owes − gas
  (`GAS_UNITS_ASSUMED` × the node's gas price × WETH's price) − Aave's flash premium − the protocol fee's maximum
  (5 bps, `ProtocolFees.sol`) when the reactor has a fee controller. It is a calculation at one block, never a fill.
- **Apart**: orders exclusive to another filler, orders with a token Aave does not price (left out, never estimated),
  orders with no route on our pools, expired ones.
- **History**: the reactor's `Fill` logs over the last N days through Etherscan V2, with the reader and the shared day
  cap `chronos liquidations` uses (`CHRONOS_ETHERSCAN_DAY_CAP`): fills, distinct filler contracts, the top fillers' share.
- **Verdict**: GO when at least 10 fillable orders were priced and at least 10% of them have a positive expected net,
  at a median of at least $0.10. Exit 0 GO, 3 NO-GO or no verdict yet, 2 when neither part could run. A GO is a
  measurement, not a plan to trade: filling needs an audited filler contract and the owner's YES first.

Saved to `data/uniswapx/report-<day>.json`. Real counterparts: `chronos verify-real --only uniswapx-orders,uniswapx-fills`.
The orders stand-in (`test/fixtures/uniswapx-orders.json`) is built from the documented schema and stays unverified until
`chronos verify-real --only uniswapx-orders` passes on the phone.

| Message | Fix |
| --- | --- |
| no UNISWAP_API_KEY on this device | `chronos set UNISWAP_API_KEY` (developers.uniswap.org/dashboard) |
| Uniswap's Trading API refused the key (HTTP 401/403) | `chronos set UNISWAP_API_KEY` with a working key |
| too many requests (HTTP 429), twice | another program uses the key: wait a minute |
| lacks the documented orders and requestId | the API changed: nothing is priced from it; `chronos assist` |
| GAS_UNITS_ASSUMED is not set | `chronos set GAS_UNITS_ASSUMED` (calibrate with calibrate_gas.cjs) |
| live price gate failed | nothing is priced: `chronos verify-real --only live-price-gate` |
| api.etherscan.io day cap | wait for 00:00 UTC, or raise `CHRONOS_ETHERSCAN_DAY_CAP` |

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · **Operations** · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
