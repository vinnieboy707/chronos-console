# ◆ Chronos console

<!-- GENERATED:nav -->
**Project home** · [Docs home](docs/README.md) · [Company](docs/COMPANY.md) · [Architecture](docs/ARCHITECTURE.md) · [Configuration](docs/CONFIGURATION.md) · [Commands](docs/COMMANDS.md) · [Operations](docs/OPERATIONS.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Releasing](docs/RELEASING.md) · [Server API](docs/API.md) · [Changelog](CHANGELOG.md)
<!-- /GENERATED:nav -->

A flash-loan arbitrage system for Arbitrum One that runs itself: a 24/7 engine with a **shadow test** of your own
contract and **automatic live execution** once the shadow test proves profit, a terminal dashboard, an autopilot
installer, phone alerts and a one-script Google Cloud deployment. There is **no private key in this code or in the
release**: trades are signed by whichever executor signer you configure — an HSM key in Google Cloud KMS that cannot be
exported, or the encrypted executor key on your phone behind the key agent. `chronos deploy` resolves your owner key in
this order: MetaMask (if you chose it), your encrypted keystore (`data/keystore/owner.json`), a key in `.env`, else it
asks for one hidden for that run and offers to keep it encrypted. A signing key is never written in plaintext.

<!-- GENERATED:version -->
Version **2.17.0**.
<!-- /GENERATED:version -->

**Documentation:** [architecture](docs/ARCHITECTURE.md) · [configuration](docs/CONFIGURATION.md) ·
[commands](docs/COMMANDS.md) · [operations](docs/OPERATIONS.md) · [security](docs/SECURITY.md) ·
[testing](docs/TESTING.md) · [releasing](docs/RELEASING.md) · [changelog](CHANGELOG.md).
Reference sections are generated from the code and checked on every test run and every package build.

**Live pages:** [Chronos docs](https://vinnieboy707.github.io/chronos-docs/) ·
[interactive onboarding walkthrough](https://vinnieboy707.github.io/chronos-docs/walkthrough.html) ·
[verification report](https://vinnieboy707.github.io/chronos-docs/report.html) — generated pages only, no source and
no secrets. The walkthrough has eight steps and saves each one's progress in the browser, so setup can be finished
over several sittings; every step links to the page that carries the value it asks for.

## What Chronos is, and what it is not
Chronos is one thing: a flash-loan **arbitrage** engine for Arbitrum One with its own payout, tracking and device
control. Its revenue is the profit your contract makes, proven by receipts. It does **not** run your other businesses
(cleaning, cloud services, real-estate data and so on): their income does not pass through a smart contract, so it
can only be **recorded** — in the portal's *Other income* ledger, by you, each entry with its evidence — not earned or
moved by this code.

## Start here
**Any device, one command** (Termux on Android, or Linux/macOS with Node 18+):

    sh -c "$(curl -fsSL https://cgahfflzotplqsanetbb.supabase.co/functions/v1/release)"

It makes this device's key and shows a **pairing code**; approve that code in your portal → *Devices*. Then it
downloads the newest private release (sha256-checked), installs or upgrades it, runs `chronos deploy` (your contract;
nothing is sent until you type YES) and opens the dashboard. Run it again any time: it is also the update.
**First device ever** (nothing published yet): put `chronos-console.tgz` in Downloads and run
`sh /sdcard/Download/go.sh` or extract and run `sh chronos-console/go.sh` — it installs from Downloads and, if you approved
the device with *may publish*, publishes it for your other devices.

| # | Where | What you type | What happens |
|---|---|---|---|
| 1 | phone | the one command above | device approved, installed, engine running in shadow, contract deployed |
| 2 | phone | `chronos cloud-pack` | writes `chronos-settings.env` (your settings, no secrets) |
| 3 | Google Cloud Shell | upload `chronos-console.tgz` + `chronos-settings.env`, then `tar xzf chronos-console.tgz && bash chronos-console/cloud/gcp-setup.sh PROJECT_ID` | HSM key, VM, secrets (typed hidden); prints your executor address |
| 4 | phone | `chronos set CHRONOS_EXECUTOR_ADDRESS 0x…` then `chronos deploy` | makes the executor an operator and sends it the gas it lacks |
| 5 | portal | approve the device named `chronos-engine` (the cloud engine) | the portal fills with both engines' records; nothing to copy |
| 6 | phone, when profit is in the contract | `chronos payout` | T1 reserve to `TAX_RESERVE_VAULT`, the rest to `PAYOUT_WALLET_ADDRESS` |

After step 4 the cloud engine shadow-tests your contract every scan and switches to live by itself when your rules are
met.

## Payouts (chronos payout)
The contract can only withdraw to its owner, so `chronos payout` (your owner key from the encrypted keystore, `.env` or
MetaMask, typed hidden if none is stored; never in plaintext) withdraws each token to the owner wallet and sends it on
in the same run:
* **Amounts**: the contract's balances at one block, each confirmed by a second source (second node at that block, or
  Blockscout). A token the sources disagree on is not paid out that run.
* **Policy T1**: reserve = `POLICY_T1_TAX_BPS` (30%) of *net* = value − the gas every execution paid since your last
  payout (from each receipt, succeeded or reverted), at the Aave oracle prices of that moment; rounded up, never short.
* Every transaction is listed with its cost before you type YES; `--plan` sends nothing. A run that stops part-way is
  finished by the next one. Each transaction hash goes to `data/payouts.jsonl` and the portal's *Payouts*.

## Devices and private releases
Every device holds its own Ed25519 key (`~/.chronos/device.key`, mode 600; never leaves the device). A device that asks
to join shows a pairing code; nothing is served to it until you approve that code in the portal. You choose which
devices may *publish*. Releases live in a private Supabase Storage bucket; an approved device gets a 120-second link and
checks the sha256 before installing. On the phone the engine checks hourly and installs a newer release by itself
(phone alert + dashboard header); `CHRONOS_AUTO_UPDATE=off` switches to a 6-hourly notification and `chronos update` does
the install. The cloud engine is only notified and updates when `gcp-setup.sh` runs again. Revoke a device in the portal
and it gets nothing from then on.
`chronos device` shows this device's status and pairing code; `chronos publish` publishes the newest archive in
Downloads.

## Other income (portal)
For income that does not land in a crypto wallet. Each entry needs a date, business, amount, currency, how it was paid
and evidence (invoice number, bank reference, link); amounts cannot be edited after saving (delete and re-enter), so
the ledger stays an honest record. Totals are shown per currency, with what you set aside for tax.

## Install from a downloaded archive (what the one command does for you)
    F=$(ls -t /sdcard/Download/chronos-console*.tgz | head -1)
    tar xzf "$F" -C ~/workspaces/chronos-master-workspace/ && cd ~/workspaces/chronos-master-workspace/chronos-console && sh install.sh

`install.sh` works **offline** and shows a 5-step progress bar: it checks every file against the seal the archive
shipped with, unpacks the runtime library from the sealed bundle (`vendor/deps.tgz`: ethers 6.17.0 and its
dependencies, 0.7 MB; no network, no npm), installs the `chronos` command and a Termux:Widget shortcut, seals and locks
the code and the library, then runs the **autopilot** (each step timed, summary bar at the end):

| Step | What it does |
|---|---|
| Integrity | refuses to continue if any code file or library differs from the seal |
| .env | finds or creates it, sets permissions 600 (Policy S0) |
| Drive keys | if rclone has your `gdrive:` remote, pulls only .env-style files to a private folder |
| Import | every key with exactly one value on the phone is tested (live where possible) and saved; conflicts are left for you; the pulled Drive copies are deleted afterwards |
| Settings | missing scanner/measurement/policy values get suggested starting values (listed in `data/defaults_applied.json`) |
| Backup scripts | disables the lines that put `.env` into Drive backups (backup kept, syntax checked, multi-line cases left to you) |
| Quarantine | moves known fake-profit scripts to `_quarantine/` |
| Engine | starts the 24/7 engine under PM2 early, so it is already scanning while the checks below run; boot start via Termux:Boot, Termux wake lock |
| Node · audit · gas · profit | run at the same time: RPC probe, `src/registry.ts` audit, gas from your receipts, realized profit |
| First scan | taken from the engine (or scanned here with `--no-service`) and reported |
| Report | what came online, and the short list only you can do (also in `data/autopilot_report.txt`) |

Run it again any time: `chronos autopilot` (safe to repeat; it only changes what still needs changing).
Flags: `--no-service`, `--no-drive`, `--no-scan`; `sh install.sh --no-auto` installs only. Installing a new version
over an old one keeps `data/` (history, measurements, keys for signed state) and moves files the new version no longer
ships to `data/leftovers-<time>/` instead of deleting them.

## The money panel
The first thing on the Overview (and in full on the Measure tab), on every screen width:

    Making money?   NO   no Arbitrage receipts from your contract yet
    Path to profit  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━───────────────────────────  3/7 done
    Blocking now    4 · GO verdict from a measurement run
      why   episodes 3/5 · distinct blocks 1/5 · $/day after 10 more min
      fix   nothing to do: keep the engine running, it measures continuously
      time  about 10 min at the current rate
    Upside          $/day shown after 10 more min of data · 3 opportunities in 1 scan

* **Making money?** comes only from receipts of your contract (YES shows net after gas and the count of verified
  executions; executions that lost money are named as such).
* **Blocking now** is the first unmet stage of the path to profit, with **why** (from the last real scan: rejection
  mix, the closest route's gross − flash fee − gas = net and how far it is below your floor, node or scan errors),
  **fix** (what to press or set, or "nothing to do" when the engine handles it) and **time**.
* **Time** is a rate from this session's own data when one exists; when it depends on the market it says so
  ("cannot be estimated") instead of guessing. The scan progress bar shows on the engine card while a scan runs.

The same status is **pinned in your phone's notification shade** while the engine runs (Termux:API): headline
(stage N of 7, or PROFITING with the net), progress bar, blocker, time, best quote now, with **Scan now** and
**Pause / Resume** buttons. It is edited in place without sound, refreshed after scans (at most once a minute unless
the stage changes), and turns into a dismissible "engine stopped" notice when the engine stops.

## Use
    chronos               dashboard (follows the background engine when it runs)
    chronos service …     install | status | start | stop | restart | logs | uninstall
    chronos setup         keys (masked paste, tested), settings, action checklist   (or press e)
    chronos doctor        settings, policies, nodes, services, integrity as text
    chronos scan | measure | audit | gas 0xTX… | verify | seal | unlock | test

Dashboard tabs: **1 Overview** (money panel, MODE shadow ↔ live with the switch conditions, gas, best opportunity,
engine with live scan progress, verified balances, opportunities (profitable ones only), GO/NO-GO, recent scans) ·
**2 Routes** (profitable opportunities only; enter: legs, costs, every guardrail ✓/✗, the exact contract call) ·
**3 Visuals** (best net per scan against the floor, what holds routes back, price-gap heatmap per pair, the best route
drawn token to token, engine vitals) · **4 Measure** (money panel and MODE in full with the last shadow runs, path to
profit, GO/NO-GO, session, episodes, edge) · **5 Policies** (P0 G1 T1 S0 INT, gas, floor, impact, drawdown, every
parameter) · **6 System** (nodes, services, engine, alerts, batching, venues, Aave, registry audit, on-chain record,
integrity, realized profit, capabilities). Keys: `1 … 6` switch tab · `r` scan now · `p` pause/resume the engine · `L` scan in this window ·
`a` audit · `n` probe nodes · `e` setup · `?` help · `q` quit.

## Shadow test → live execution (automatic)
* **Shadow test** (always on): for the best approved routes of every scan, the engine checks every requirement of
  your ChronosFlashArb and of Aave for that exact call (deployed, not paused, executor is an operator, both routers
  allowed, amount within `maxLoan`, the contract's pool is Aave's, legs within `MAX_LEGS`, minProfit > 0, deadline,
  reserve active/not frozen/not paused/flash-loan enabled, Aave liquidity), then runs `execute(...)` as an `eth_call`
  from your executor at the scan block. The profit is the contract's own return value; a failure is the contract's
  own error, decoded (e.g. `Unprofitable(...)`, `Slippage()`), and a failed requirement names the owner call that fixes it.
* **Switch to LIVE** when all hold: executor ready (KMS key reachable, operator on the contract, gas ETH ≥
  `EXEC_MIN_GAS_ETH`), shadow wins in 24 h ≥ `PROMOTE_MIN_WINS`, win rate ≥ `PROMOTE_MIN_WIN_RATE_BPS`, simulated
  $/day ≥ `GO_MIN_USD_PER_DAY`. **Back to SHADOW** on any of: realized loss today beyond `MAX_DAILY_DRAWDOWN_USD`,
  `MAX_CONSECUTIVE_REVERTS` in a row, gas lost to reverts today ≥ `MAX_DAILY_GAS_USD`, executor gas low, kill switch
  (`data/live/kill`), `CHRONOS_MODE=shadow`. Money limits hold until the next UTC day; reverts hold 30 minutes and
  then need fresh shadow wins. In LIVE the shadow test keeps running on everything, so the MODE panel shows
  simulated $/day next to realized $/day: the gap is what competitors capture.
* **Every send** is re-checked and re-simulated at that moment; it goes out only if net ≥ your floor after the flash
  fee, gas and the **priority-fee bid**. Arbitrum One orders each 125 ms round by priority fee, so the executor bids
  `EXEC_TIP_SHARE_BPS` of the surplus above your floor, never more than a revert could cost inside today's cap.
  The contract's `minProfit` makes a trade revert rather than lose; a revert costs only its gas. Sizes are the
  profit-maximising size inside your ladder, capped by `maxLoan` and Aave liquidity: the largest loan is not the most
  profitable one, because price impact grows with size.
* Each sent transaction is written to `data/executions.jsonl` before waiting for it; realized profit is verified
  from its receipt (Arbitrage event of your contract, net of the gas actually paid), never from the engine's own
  numbers. The receipts journal (`data/journal.jsonl`) is written under one lock file (`data/journal.lock`), so the
  daemon and a one-off scan can write at the same time with no lost row. `chronos journal import` loads
  `data/executions.jsonl` into `chronos journal` (every field kept, no row dropped or merged).
* All limits live in `.env` (`lib/execpolicy.cjs` lists them with bounds); values outside the bounds are refused.

## Agents (inside the engine)

| Agent | Does on its own | Waits for your approval |
|---|---|---|
| watchdog | records every problem and when it clears; restarts a stalled engine (max 3 per hour, then alerts you) | — |
| profit | reports every shadow ↔ live switch. The **profit guard** (`GUARD_MIN_SENDS`, default 5): after that many live sends in a UTC day, a realized net ≤ $0 switches back to shadow until the next day | — |
| tuner | — | a higher priority-fee share (`EXEC_TIP_SHARE_BPS`) when ≥ 4 live sends today and ≥ half reverted |
| requirements | reports each failing contract / flash-loan requirement once a day, with the owner call that fixes it | — |
| diagnosis | AI explanation of a new error (OpenRouter; set `CHRONOS_AGENT_MODEL`). Text only; nothing it says is run | — |

Approvals appear in the portal. The cloud stores only a reference and your yes/no: the change itself is kept on the
engine, so a decision can only apply something the engine proposed. Only execution-policy settings can be changed,
each within its bounds; nothing touches keys, addresses, contract code or funds. A change you made yourself in the
meantime, or a proposal older than 24 h, is not applied. After an approved change the engine restarts to load it.

## Portal data (Supabase)

The engine can copy its records to your Supabase project so the web portal (separate `chronos-portal` package, hosted on Firebase) can show them from any device. It is one-way and never in the way of trading: if the cloud is down, the rows queue (bounded) and retry with backoff.

Nothing to set up: every engine signs its records with its own device key (`~/.chronos/device.key`, never leaves the
device) and the portal accepts them only from devices you approved under *Devices*. There is no shared secret.

What is synced: profitable opportunities, shadow runs, mode changes, receipt-verified executions (and reverts), a 30-second heartbeat, and only balances a second source confirmed. Every request is signed with this device's Ed25519 key over `${ts}.${body}` (60 s window, headers `x-device-pub` / `x-chronos-ts` / `x-chronos-sig`) — asymmetric, not a shared HMAC secret. The device key and `.env` never leave the device.

## Balances: only externally verified
Executor, contract, payout wallet and tax reserve balances (ETH and every flash-loanable token) are read at one
block from your node and confirmed by an independent source: `ARB_RPC_URL_2` (a node from another provider, same
block, must match exactly) or the Blockscout explorer index. A balance the sources disagree on shows no number.

## Google Cloud (engine + HSM key)
`bash chronos-console/cloud/gcp-setup.sh PROJECT_ID` in Cloud Shell (steps 3–4 above). It creates the HSM secp256k1 key
(Google lists HSM key versions at $0.003424658/hour, about $2.50/month), a service account that can only sign with that
key and read its own secrets, Secret Manager entries (typed hidden; on the VM they live only in RAM), a private network
with no inbound traffic except IAP SSH, and an e2-small Shielded VM in us-east4 running the engine under systemd with
your `chronos-settings.env` (refused if it contains anything secret-looking). It prints the executor address; step 5
does the rest from your phone. Cross-chain price gaps are not flash-loanable (a flash loan must be repaid in the same
transaction on the same chain), so they are not listed as opportunities.

## chronos deploy
Deploys `contract/ChronosFlashArb.sol` — your Drive file, unchanged — as built in `contract/ChronosFlashArb.json`
(solc 0.8.24, OpenZeppelin 5.4.0, viaIR, optimizer 200; the exact bytecode the tests run; its sha256 is checked before
use). **Not externally audited.** Then, only where still missing: `setOperator(executor)`, `setRouter` for each
executable venue that passed its on-chain check, `setMaxLoan` per flash-loanable traded asset (your largest
`SIZE_LADDER_USD` × (1 + `MAX_LOAN_HEADROOM_PCT`, default 20%) at the Aave oracle price; caps you already set are kept),
and the ETH the executor lacks to reach `EXEC_GAS_TOPUP_ETH` (default 0.005). Every transaction is listed with the
node's gas estimate and the worst-case cost before you type YES; `--plan` shows that and sends nothing. It refuses a
contract address that holds no contract, one owned by another wallet (unless `--owner` names your account: then a new
contract is deployed from it), or one that borrows from another pool. Each
transaction is logged to `data/deployments.jsonl`.

A contract belongs to whoever sends its deployment transaction, and every setup call must come from that key. `--owner
0x…` pins that account for the run: the key you unlock must be that address or nothing is sent, and with `--plan` no
key is asked at all. Given an owner, a contract in `.env` that belongs to another wallet is left alone and a new one is
deployed from the pinned owner instead.

## Finding opportunities
* **Every cycle, 2 to 4 legs.** Each scan reads every pool's price at one block and walks every loop that starts and
  ends in a token Aave will flash-loan: A→B→A, A→B→C→A and A→B→C→D→A, across every venue. Your contract runs up to 4.
* **Free screen, never a hidden profit.** A pool's marginal price (after its fee) is the best rate any trade through it
  can get; a loop whose prices multiply to less than 1 + the flash fee cannot profit at any size and is dropped before
  a quote is spent. A test checks this against exact pool math on random pools. Unreadable prices are never dropped.
* **Flips.** The best loops are also quoted the other way round and borrowed in every other flash-loanable token on
  them; the quotes decide which direction (if any) pays.
* **Real quotes decide.** Survivors are quoted by each venue's own quoter at the scan's block, sized inside your
  ladder, impact-checked per leg, and built into your contract's exact call (every leg has its own floor; the last
  must repay loan + fee + minProfit).
* **Fast lane.** A new block starts the fast lane at once and reads fresh prices (oracle and every pool) at that
  block; a timer tick still waits `HOT_SCAN_MS` (default 3000 ms). Anything approved goes straight to the shadow test
  and, in LIVE, to the executor.
* **Wider universe.** Aave's reserves plus up to `CHRONOS_DISCOVER_TOKENS` (default 40) tokens nominated by Blockscout's
  public list (market cap, traded in the last 24 h) and confirmed on-chain; every venue in the table under
  [Not verified here](#not-verified-here).
* **Live block feed.** Set one or more websocket urls (`ARBITRUM_WSS_URL`, plus `ARB_WSS_URL`, `ALCHEMY_WSS_URL`,
  `ARBITRUM_WSS_URL_2` for redundancy) in `chronos setup`; each is tested live (must answer as chain 42161). The fast lane
  then runs on every new block at once (and on every sequencer block), with no `HOT_SCAN_MS` wait: the closest loops
  plus every loop through a pool that just moved, decided on every pool re-read fresh at that block. `lib/blockwatch.cjs`
  and `lib/ratebudget.cjs` carry the same one-read-at-a-time, coalesce, FAILED-not-zero rules and one shared host rate
  budget as the keeper: one shared state file (`rate-budget-live/v1`, one row per host with limit, window, used,
  remaining and last reset; `CHRONOS_RATE_BUDGET_STATE_FILE` points at the keeper's `state/rate-budget.json`), a loud
  guard on a missing row or stale state, waiting/moving host on no headroom, and a 429 rate cut with a growing wait; see
  [Architecture](docs/ARCHITECTURE.md#block-trigger-watcher-parity-and-the-shared-rate-budget).
* **Before the filters.** The Measure tab counts raw gaps at the screen size and, for every route a filter blocked,
  which filter and what it would have netted, so you see what is in front of the scanner, not only what passed.
* **chronos research [hours]** reads every flash loan of the last hours on Arbitrum (Aave, Balancer, Uniswap-style pool
  flashes) through your node: which contracts, how many legs, which venues (and factories you do not scan yet), gas,
  and what stayed with them. Saved to `data/research.json`. Read-only.
* **Indicators (Measure tab).** Cycles checked / allowed by price / within 10 bps; closest loops by edge; widest
  cross-pool spreads; biggest price moves; gas to beat for 2/3/4 legs; flash fees; Aave and Balancer flash liquidity;
  flip results. All from the scan's block.
* **Balancer comparison.** Balancer V2's flash fee (read on-chain: 0 bps on 2026-11-23) and what it can lend are read
  every scan; each route shows its net through Balancer. Your contract borrows from Aave only, so using Balancer is a
  contract change for you to approve.

## How the numbers stay real
* **One block per scan.** Every quote and price in a scan is read at the same block, so a spread can never be
  manufactured by mixing quotes from different blocks. Calls are batched through Multicall3 (hundreds of calls in a
  few requests); if batching fails, each call is retried alone at the same block.
* **Failures are failures.** A reverted, empty or undecodable answer is dropped, never turned into a number.
* **Net** = what comes back − what was borrowed − Aave flash fee (read from the pool) − gas (live gas price ×
  `GAS_UNITS_ASSUMED`, scaled per leg for 3-4 legs; the shadow test measures the real gas before anything is sent). Guardrails come only from `.env`; the optimiser tunes size inside your ladder.
* **Episodes** count each cycle once (both borrow directions of a cycle are the same opportunity). No verdict before
  10 minutes of data (MEASURING); the $/day figure is an upper bound with zero competition; GO means "worth a shadow
  test", not "profit is coming".
* **Profit** counts only from receipts: a confirmed transaction in which *your* contract emitted `Arbitrage` with
  profit above the gas that transaction paid. Nothing in a summary, log or database can raise it. Policy T1 reserve is
  30% of that net.

## Fail loudly until profiting
A red banner sits under the tabs while anything is wrong, and the engine alerts your phone (Termux:API) and/or
`CHRONOS_WEBHOOK_URL`. With no faults the banner still reads **NOT PROFITING** and names the first unmet stage:
1 settings and keys · 2 live scanner · 3 net-positive routes · 4 GO verdict · 5 shadow test · 6 live execution on
(switches automatically) ·
7 verified on-chain profit. It turns green only at verified profit; once receipts prove profit, unmet checklist items stay unticked but no
longer block.

## Security
* **Integrity seal** over every code file, the lockfile, the library bundle and every runtime library installed from
  it (ethers and each dependency, per the lockfile; symbolic links are recorded, never followed); the dashboard, the
  engine and the autopilot refuse to run on a mismatch (the engine exits with code 78 so PM2 does not restart it).
* **Read-only code** after install. Deliberate change: `chronos unlock` → edit → `chronos test` → `chronos seal`.
* **Signed data**: scan history and the engine's state are HMAC-signed with a per-install key; anything typed or
  pasted into them is ignored and flagged.
* **No secrets on screen or in alerts**: node urls and key-like strings are scrubbed from every message; token
  symbols and file text are stripped of terminal control codes.
* `.env` writes: backup first (last 5 kept, 600), atomic rename, permissions 600, your lines and comments preserved.
* One runtime dependency (ethers 6.17.0, pinned, lockfile, with ws 8.23.0 forced by an `overrides` entry because ethers pins a version an advisory covers): `npm audit --omit=dev` 0 vulnerabilities. It ships as
  `vendor/deps.tgz`, built reproducibly by `vendor/build-deps.sh` (npm ci checks each package against the lockfile's
  sha512, then only the CommonJS build is kept; licence files stay). Test-only tools are never installed on the phone.
* Honest limit: someone holding your unlocked phone with a shell can unlock and re-seal. These checks stop accidents
  and casual tampering, not an attacker who already controls the device.

## Not verified here
Not run against Arbitrum mainnet, real Cloud KMS or real Google Cloud: the build sandbox reaches none of them.
* **Engine, shadow test, live executor, chronos deploy**: end to end on a local chain with test contracts standing in
  for Aave/Uniswap/Multicall3, your real contract bytecode, and a stand-in for Cloud KMS that signs the way KMS does
  (DER, including high-s signatures).
* **gcp-setup.sh**: run end to end against a stand-in `gcloud` that records every call; the VM startup script it
  generates was syntax-checked, not booted.
* **Supabase**: the deployed `ingest` and `decisions` function code was run under Deno against a stand-in database API;
  the database permissions (owner-only, no re-deciding, no expired approvals, anonymous blocked) were tested on the
  live project inside a rolled-back transaction.
* **On Arbitrum One itself (read through Blockscout)**: PancakeSwap V3 pool, quoter and router agree on one factory, and
  the router takes the exact swap call your contract sends.
Factory addresses marked `recall` in `venues.json` are checked on-chain at every start and switched off if wrong.
Sushi V3, Uniswap V2 and PancakeSwap V2 routers and the Sushi V3 quoter were confirmed on Arbitrum One through
Blockscout on 2026-11-23. A 3-leg route was run through your real contract bytecode on a local chain. Venues, from
`venues.json` (the file the scanner reads):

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

## Tests
    chronos unlock && npm ci      # adds the test tools (ganache, solc: ~100 MB)
    chronos test                  # every test, including the documentation check
    node test/mutate.cjs "$PWD"   # breaks one guardrail at a time; every one must fail a test
    chronos docs                  # regenerate the reference sections of the docs after a change
    chronos seal --yes            # sealed and read-only again

<!-- GENERATED:tests -->
**1524 tests in 214 files; 635 planted bugs in `test/mutate.cjs`.** Run `chronos test`; run the planted-bug check with `node test/mutate.cjs "$PWD"`.

| Test file | Tests | Covers |
| --- | --- | --- |
| `test/rule-tests.test.cjs` | 11 | PURPOSE: Rule tests.test module or file in chronos-console. |
| `test/rule-r8.test.cjs` | 7 | PURPOSE: R8 accuracy and persistence: the tests that can fail. |
| `test/highrisk.test.cjs` | 7 | PURPOSE: Highrisk.test module or file in chronos-console. |
| `test/highrisk2.test.cjs` | 6 | PURPOSE: Highrisk2.test module or file in chronos-console. |
| `test/highrisk3.test.cjs` | 7 | PURPOSE: Highrisk3.test module or file in chronos-console. |
| `test/highrisk4.test.cjs` | 8 | PURPOSE: Highrisk4.test module or file in chronos-console. |
| `test/reports.test.cjs` | 9 | PURPOSE: Reports.test module or file in chronos-console. |
| `test/constants.test.cjs` | 4 | PURPOSE: Constants.test module or file in chronos-console. |
| `test/constants-shape.test.cjs` | 2 | PURPOSE: Constants shape.test module or file in chronos-console. |
| `test/reports2.test.cjs` | 18 | PURPOSE: Reports2.test module or file in chronos-console. |
| `test/reports3.test.cjs` | 6 | PURPOSE: Reports3.test module or file in chronos-console. |
| `test/reports4.test.cjs` | 4 | PURPOSE: Reports4.test module or file in chronos-console. |
| `test/reports5.test.cjs` | 7 | PURPOSE: Reports5.test module or file in chronos-console. |
| `test/github.test.cjs` | 5 | PURPOSE: Github.test module or file in chronos-console. |
| `test/wiring.test.cjs` | 6 | PURPOSE: Wiring.test module or file in chronos-console. |
| `test/oneinch.test.cjs` | 6 | PURPOSE: Oneinch.test module or file in chronos-console. |
| `test/engine.test.cjs` | 15 | PURPOSE: Engine.test module or file in chronos-console. |
| `test/frontier.test.cjs` | 6 | PURPOSE: Frontier.test module or file in chronos-console. |
| `test/costbreak.test.cjs` | 6 | PURPOSE: Costbreak.test module or file in chronos-console. |
| `test/ranking.test.cjs` | 4 | PURPOSE: Ranking.test module or file in chronos-console. |
| `test/cubudget.test.cjs` | 8 | PURPOSE: Cubudget.test module or file in chronos-console. |
| `test/fastgate.test.cjs` | 7 | PURPOSE: Fastgate.test module or file in chronos-console. |
| `test/logwatch.test.cjs` | 7 | PURPOSE: Logwatch.test module or file in chronos-console. |
| `test/registryfix.test.cjs` | 5 | PURPOSE: Registryfix.test module or file in chronos-console. |
| `test/registryfix_e2e.test.cjs` | 5 | PURPOSE: Registryfix e2e.test module or file in chronos-console. |
| `test/gatecache.test.cjs` | 3 | PURPOSE: Gatecache.test module or file in chronos-console. |
| `test/gates.test.cjs` | 4 | PURPOSE: Gates.test module or file in chronos-console. |
| `test/autoseal.test.cjs` | 4 | PURPOSE: Autoseal.test module or file in chronos-console. |
| `test/chain.test.cjs` | 6 | PURPOSE: Chain.test module or file in chronos-console. |
| `test/realcheck.test.cjs` | 10 | PURPOSE: Realcheck.test module or file in chronos-console. |
| `test/v2engine.test.cjs` | 12 | PURPOSE: V2engine.test module or file in chronos-console. |
| `test/allowcache.test.cjs` | 12 | PURPOSE: Allowcache.test module or file in chronos-console. |
| `test/poolstate.test.cjs` | 10 | PURPOSE: Poolstate.test module or file in chronos-console. |
| `test/mainnet.test.cjs` | 5 | PURPOSE: Mainnet.test module or file in chronos-console. |
| `test/autoupdate.test.cjs` | 3 | PURPOSE: Autoupdate.test module or file in chronos-console. |
| `test/phone.test.cjs` | 8 | PURPOSE: Phone.test module or file in chronos-console. |
| `test/termuxcheck.test.cjs` | 14 | PURPOSE: Termuxcheck.test module or file in chronos-console. |
| `test/envkeys.test.cjs` | 4 | PURPOSE: Envkeys.test module or file in chronos-console. |
| `test/executoraddr.test.cjs` | 3 | PURPOSE: Executoraddr.test module or file in chronos-console. |
| `test/server.test.cjs` | 8 | PURPOSE: Server.test module or file in chronos-console. |
| `test/edge_signed.test.cjs` | 5 | PURPOSE: Edge signed.test module or file in chronos-console. |
| `test/visuals.test.cjs` | 4 | PURPOSE: Visuals.test module or file in chronos-console. |
| `test/alerts.test.cjs` | 4 | PURPOSE: Alerts.test module or file in chronos-console. |
| `test/handoff.test.cjs` | 4 | PURPOSE: Handoff.test module or file in chronos-console. |
| `test/handoffreport.test.cjs` | 4 | PURPOSE: Handoffreport.test module or file in chronos-console. |
| `test/insights.test.cjs` | 4 | PURPOSE: Insights.test module or file in chronos-console. |
| `test/milestones.test.cjs` | 7 | PURPOSE: Milestones.test module or file in chronos-console. |
| `test/success.test.cjs` | 4 | PURPOSE: Success.test module or file in chronos-console. |
| `test/mirror.test.cjs` | 3 | PURPOSE: Mirror.test module or file in chronos-console. |
| `test/indicators.test.cjs` | 6 | PURPOSE: Indicators.test module or file in chronos-console. |
| `test/journal.test.cjs` | 13 | PURPOSE: Journal.test module or file in chronos-console. |
| `test/journallock.test.cjs` | 4 | PURPOSE: Journallock.test module or file in chronos-console. |
| `test/keys.test.cjs` | 7 | PURPOSE: Keys.test module or file in chronos-console. |
| `test/keystore.test.cjs` | 7 | PURPOSE: Keystore.test module or file in chronos-console. |
| `test/keyagent.test.cjs` | 7 | PURPOSE: Keyagent.test module or file in chronos-console. |
| `test/socketPath.test.cjs` | 14 | PURPOSE: Socket path.test module or file in chronos-console. |
| `test/emailreport.test.cjs` | 3 | PURPOSE: Emailreport.test module or file in chronos-console. |
| `test/drivepull.test.cjs` | 3 | PURPOSE: Drivepull.test module or file in chronos-console. |
| `test/dataapis.test.cjs` | 2 | PURPOSE: Dataapis.test module or file in chronos-console. |
| `test/witness.test.cjs` | 2 | PURPOSE: Witness.test module or file in chronos-console. |
| `test/explorers.test.cjs` | 12 | PURPOSE: Explorers.test module or file in chronos-console. |
| `test/narrate.test.cjs` | 5 | PURPOSE: Narrate.test module or file in chronos-console. |
| `test/liquidations.test.cjs` | 9 | PURPOSE: Liquidations.test module or file in chronos-console. |
| `test/tune.test.cjs` | 2 | PURPOSE: Tune.test module or file in chronos-console. |
| `test/fan.test.cjs` | 9 | PURPOSE: Fan.test module or file in chronos-console. |
| `test/seqfeed.test.cjs` | 13 | PURPOSE: Seqfeed.test module or file in chronos-console. |
| `test/seqsubmit.test.cjs` | 10 | PURPOSE: Seqsubmit.test module or file in chronos-console. |
| `test/pgabid.test.cjs` | 7 | PURPOSE: Pgabid.test module or file in chronos-console. |
| `test/latency.test.cjs` | 4 | PURPOSE: Latency.test module or file in chronos-console. |
| `test/providers.test.cjs` | 20 | PURPOSE: Providers.test module or file in chronos-console. |
| `test/vpaudit.test.cjs` | 5 | PURPOSE: Vpaudit.test module or file in chronos-console. |
| `test/vpbrain.test.cjs` | 5 | PURPOSE: Vpbrain.test module or file in chronos-console. |
| `test/team.test.cjs` | 3 | PURPOSE: Team.test module or file in chronos-console. |
| `test/tempo.test.cjs` | 1 | PURPOSE: Tempo.test module or file in chronos-console. |
| `test/gas.test.cjs` | 3 | PURPOSE: Gas.test module or file in chronos-console. |
| `test/chainsignals.test.cjs` | 2 | PURPOSE: Chainsignals.test module or file in chronos-console. |
| `test/relay.test.cjs` | 2 | PURPOSE: Relay.test module or file in chronos-console. |
| `test/decisionpush.test.cjs` | 7 | PURPOSE: Decisionpush.test module or file in chronos-console. |
| `test/settingswatch.test.cjs` | 2 | PURPOSE: Settingswatch.test module or file in chronos-console. |
| `test/setnames.test.cjs` | 2 | PURPOSE: Setnames.test module or file in chronos-console. |
| `test/session.test.cjs` | 2 | PURPOSE: Session.test module or file in chronos-console. |
| `test/roles.test.cjs` | 4 | PURPOSE: Roles.test module or file in chronos-console. |
| `test/spend.test.cjs` | 4 | PURPOSE: Spend.test module or file in chronos-console. |
| `test/watchdog.test.cjs` | 4 | PURPOSE: Watchdog.test module or file in chronos-console. |
| `test/walletbridge.test.cjs` | 7 | PURPOSE: Walletbridge.test module or file in chronos-console. |
| `test/releasegate.test.cjs` | 8 | PURPOSE: Releasegate.test module or file in chronos-console. |
| `test/serverdeployed.test.cjs` | 1 | PURPOSE: Serverdeployed.test module or file in chronos-console. |
| `test/rehearse.test.cjs` | 8 | PURPOSE: Rehearse.test module or file in chronos-console. |
| `test/cycles.test.cjs` | 28 | PURPOSE: Cycles.test module or file in chronos-console. |
| `test/blockfeed.test.cjs` | 4 | PURPOSE: Blockfeed.test module or file in chronos-console. |
| `test/blockfeed-resilience.test.cjs` | 12 | PURPOSE: Blockfeed resilience.test module or file in chronos-console. |
| `test/blockwatch.test.cjs` | 17 | PURPOSE: Blockwatch.test module or file in chronos-console. |
| `test/crashguard.test.cjs` | 3 | PURPOSE: Crashguard.test module or file in chronos-console. |
| `test/selfrepair.test.cjs` | 2 | PURPOSE: Selfrepair.test module or file in chronos-console. |
| `test/multiwatch.test.cjs` | 4 | PURPOSE: Multiwatch.test module or file in chronos-console. |
| `test/research.test.cjs` | 8 | PURPOSE: Research.test module or file in chronos-console. |
| `test/docs.test.cjs` | 4 | PURPOSE: Docs.test module or file in chronos-console. |
| `test/assist.test.cjs` | 7 | PURPOSE: Assist.test module or file in chronos-console. |
| `test/resolver.test.cjs` | 9 | PURPOSE: Resolver.test module or file in chronos-console. |
| `test/company.test.cjs` | 13 | PURPOSE: Company.test module or file in chronos-console. |
| `test/batch.test.cjs` | 2 | PURPOSE: Batch.test module or file in chronos-console. |
| `test/dexquotes.test.cjs` | 7 | PURPOSE: Dexquotes.test module or file in chronos-console. |
| `test/dexquotes.real.test.cjs` | 5 | PURPOSE: Dexquotes.real.test module or file in chronos-console. |
| `test/livepricegate.test.cjs` | 34 | PURPOSE: Livepricegate.test module or file in chronos-console. |
| `test/livepricegate.real.test.cjs` | 1 | PURPOSE: Livepricegate.real.test module or file in chronos-console. |
| `test/hardcodedprices.test.cjs` | 7 | PURPOSE: Hardcodedprices.test module or file in chronos-console. |
| `test/apipace.test.cjs` | 4 | PURPOSE: Apipace.test module or file in chronos-console. |
| `test/daycap.test.cjs` | 12 | PURPOSE: Daycap.test module or file in chronos-console. |
| `test/allowwatch.test.cjs` | 10 | PURPOSE: Allowwatch.test module or file in chronos-console. |
| `test/foresight.test.cjs` | 10 | PURPOSE: Foresight.test module or file in chronos-console. |
| `test/realized.test.cjs` | 3 | PURPOSE: Realized.test module or file in chronos-console. |
| `test/execution.test.cjs` | 8 | PURPOSE: Execution.test module or file in chronos-console. |
| `test/execbackground.test.cjs` | 6 | PURPOSE: Execbackground.test module or file in chronos-console. |
| `test/racetel.test.cjs` | 4 | PURPOSE: Racetel.test module or file in chronos-console. |
| `test/sync.test.cjs` | 8 | PURPOSE: Sync.test module or file in chronos-console. |
| `test/syncbatch.test.cjs` | 9 | PURPOSE: Syncbatch.test module or file in chronos-console. |
| `test/webhookonce.test.cjs` | 3 | PURPOSE: Webhookonce.test module or file in chronos-console. |
| `test/agents.test.cjs` | 8 | PURPOSE: Agents.test module or file in chronos-console. |
| `test/deploy.test.cjs` | 13 | PURPOSE: Deploy.test module or file in chronos-console. |
| `test/payout.test.cjs` | 2 | PURPOSE: Payout.test module or file in chronos-console. |
| `test/device.test.cjs` | 2 | PURPOSE: Device.test module or file in chronos-console. |
| `test/device_base.test.cjs` | 3 | PURPOSE: Device base.test module or file in chronos-console. |
| `test/version_cmd.test.cjs` | 1 | PURPOSE: Version cmd.test module or file in chronos-console. |
| `test/params_floor.test.cjs` | 3 | PURPOSE: Params floor.test module or file in chronos-console. |
| `test/update_base.test.cjs` | 4 | PURPOSE: Update base.test module or file in chronos-console. |
| `test/update_reason.test.cjs` | 6 | PURPOSE: Update reason.test module or file in chronos-console. |
| `test/bundle_functions.test.cjs` | 3 | PURPOSE: Bundle functions.test module or file in chronos-console. |
| `test/scancost.test.cjs` | 2 | PURPOSE: Scancost.test module or file in chronos-console. |
| `test/cadence.test.cjs` | 9 | PURPOSE: Cadence.test module or file in chronos-console. |
| `test/genie.test.cjs` | 10 | PURPOSE: Genie.test module or file in chronos-console. |
| `test/genie_chat.test.cjs` | 9 | PURPOSE: Genie chat.test module or file in chronos-console. |
| `test/genie_brain.test.cjs` | 8 | PURPOSE: Genie brain.test module or file in chronos-console. |
| `test/roster.test.cjs` | 10 | PURPOSE: Roster.test module or file in chronos-console. |
| `test/console.test.cjs` | 27 | PURPOSE: Console.test module or file in chronos-console. |
| `test/setup.test.cjs` | 6 | PURPOSE: Setup.test module or file in chronos-console. |
| `test/gcpguard.test.cjs` | 10 | PURPOSE: Gcpguard.test module or file in chronos-console. |
| `test/engine-service.test.cjs` | 6 | PURPOSE: Engine service.test module or file in chronos-console. |
| `test/autopilot.test.cjs` | 1 | PURPOSE: Autopilot.test module or file in chronos-console. |
| `test/strict.test.cjs` | 18 | PURPOSE: Strict.test module or file in chronos-console. |
| `test/t0proof.test.cjs` | 4 | PURPOSE: T0proof.test module or file in chronos-console. |
| `test/pack-exclusions.test.cjs` | 3 | PURPOSE: Pack exclusions.test module or file in chronos-console. |
| `test/packkit.test.cjs` | 2 | PURPOSE: Packkit.test module or file in chronos-console. |
| `test/centerapp.test.cjs` | 3 | PURPOSE: Centerapp.test module or file in chronos-console. |
| `test/loopdeploy.test.cjs` | 6 | PURPOSE: Loopdeploy.test module or file in chronos-console. |
| `test/vocabulary.test.cjs` | 14 | PURPOSE: Vocabulary.test module or file in chronos-console. |
| `test/shipready.test.cjs` | 6 | PURPOSE: Shipready.test module or file in chronos-console. |
| `test/enterprise.test.cjs` | 4 | PURPOSE: Enterprise.test module or file in chronos-console. |
| `test/v3legs.test.cjs` | 6 | PURPOSE: V3legs.test module or file in chronos-console. |
| `test/v4match.test.cjs` | 6 | PURPOSE: V4match.test module or file in chronos-console. |
| `test/sizecap.test.cjs` | 2 | PURPOSE: Sizecap.test module or file in chronos-console. |
| `test/sizebound.test.cjs` | 10 | PURPOSE: Sizebound.test module or file in chronos-console. |
| `test/lenders.test.cjs` | 11 | PURPOSE: Lenders.test module or file in chronos-console. |
| `test/v4call.test.cjs` | 7 | PURPOSE: V4call.test module or file in chronos-console. |
| `test/definitions.test.cjs` | 3 | PURPOSE: Definitions.test module or file in chronos-console. |
| `test/plan.test.cjs` | 5 | PURPOSE: Plan.test module or file in chronos-console. |
| `test/contractv3.test.cjs` | 8 | PURPOSE: Contractv3.test module or file in chronos-console. |
| `test/contractv3fork.test.cjs` | 2 | PURPOSE: Contractv3fork.test module or file in chronos-console. |
| `test/contractv33static.test.cjs` | 8 | PURPOSE: Contractv33static.test module or file in chronos-console. |
| `test/liquidatorv2.test.cjs` | 8 | PURPOSE: Liquidatorv2.test module or file in chronos-console. |
| `test/triggers.test.cjs` | 6 | PURPOSE: Triggers.test module or file in chronos-console. |
| `test/openwork.test.cjs` | 1 | PURPOSE: Openwork.test module or file in chronos-console. |
| `test/venues.test.cjs` | 6 | PURPOSE: Venues.test module or file in chronos-console. |
| `test/v4.test.cjs` | 9 | PURPOSE: V4.test module or file in chronos-console. |
| `test/waits.test.cjs` | 1 | PURPOSE: Waits.test module or file in chronos-console. |
| `test/logs.test.cjs` | 2 | PURPOSE: Logs.test module or file in chronos-console. |
| `test/provenance.test.cjs` | 2 | PURPOSE: Provenance.test module or file in chronos-console. |
| `test/setupcost.test.cjs` | 2 | PURPOSE: Setupcost.test module or file in chronos-console. |
| `test/center.test.cjs` | 15 | PURPOSE: Center.test module or file in chronos-console. |
| `test/oldblocks.test.cjs` | 7 | PURPOSE: Oldblocks.test module or file in chronos-console. |
| `test/networks.test.cjs` | 7 | PURPOSE: Networks.test module or file in chronos-console. |
| `test/providers-doc.test.cjs` | 4 | PURPOSE: Providers doc.test module or file in chronos-console. |
| `test/capability.test.cjs` | 7 | PURPOSE: Capability.test module or file in chronos-console. |
| `test/v3call.test.cjs` | 4 | PURPOSE: V3call.test module or file in chronos-console. |
| `test/basis.test.cjs` | 7 | PURPOSE: Basis.test module or file in chronos-console. |
| `test/components.test.cjs` | 6 | PURPOSE: Components.test module or file in chronos-console. |
| `test/envprofile.test.cjs` | 5 | PURPOSE: Envprofile.test module or file in chronos-console. |
| `test/guide.test.cjs` | 6 | PURPOSE: Guide.test module or file in chronos-console. |
| `test/guideprogress.test.cjs` | 6 | PURPOSE: Guideprogress.test module or file in chronos-console. |
| `test/monitor.test.cjs` | 6 | PURPOSE: Monitor.test module or file in chronos-console. |
| `test/pdfdoc.test.cjs` | 9 | PURPOSE: Pdfdoc.test module or file in chronos-console. |
| `test/reporttiers.test.cjs` | 10 | PURPOSE: Reporttiers.test module or file in chronos-console. |
| `test/activate.test.cjs` | 18 | PURPOSE: Activate.test module or file in chronos-console. |
| `test/pages.test.cjs` | 13 | PURPOSE: Pages.test module or file in chronos-console. |
| `test/telemetry.test.cjs` | 10 | PURPOSE: Telemetry.test module or file in chronos-console. |
| `test/callmeter.test.cjs` | 9 | PURPOSE: Callmeter.test module or file in chronos-console. |
| `test/timeline.test.cjs` | 16 | PURPOSE: Timeline.test module or file in chronos-console. |
| `test/inbox.test.cjs` | 17 | PURPOSE: Inbox.test module or file in chronos-console. |
| `test/sentinel.test.cjs` | 16 | PURPOSE: Sentinel.test module or file in chronos-console. |
| `test/liqpolicy.test.cjs` | 13 | PURPOSE: Liqpolicy.test module or file in chronos-console. |
| `test/loops.test.cjs` | 8 | PURPOSE: Loops.test module or file in chronos-console. |
| `test/loop.test.cjs` | 21 | PURPOSE: Loop.test module or file in chronos-console. |
| `test/loginpolicy.test.cjs` | 14 | PURPOSE: Loginpolicy.test module or file in chronos-console. |
| `test/sources.test.cjs` | 13 | PURPOSE: Sources.test module or file in chronos-console. |
| `test/beat.test.cjs` | 13 | PURPOSE: Beat.test module or file in chronos-console. |
| `test/backoff.test.cjs` | 6 | PURPOSE: Backoff.test module or file in chronos-console. |
| `test/beatcadence.test.cjs` | 3 | PURPOSE: Beatcadence.test module or file in chronos-console. |
| `test/seqheads.test.cjs` | 3 | PURPOSE: Seqheads.test module or file in chronos-console. |
| `test/solana.test.cjs` | 13 | PURPOSE: Solana.test module or file in chronos-console. |
| `test/reportflush.test.cjs` | 2 | PURPOSE: Reportflush.test module or file in chronos-console. |
| `test/study.test.cjs` | 10 | PURPOSE: Study.test module or file in chronos-console. |
| `test/walletbalances.test.cjs` | 5 | PURPOSE: Walletbalances.test module or file in chronos-console. |
| `test/goapi.test.cjs` | 1 | PURPOSE: Goapi.test module or file in chronos-console. |
| `test/mutatecheck.test.cjs` | 3 | PURPOSE: Mutatecheck.test module or file in chronos-console. |
| `test/compat2101.test.cjs` | 8 | PURPOSE: Compat2101.test module or file in chronos-console. |
| `test/uniswapx.test.cjs` | 21 | PURPOSE: Uniswapx.test module or file in chronos-console. |
| `test/screen.test.cjs` | 10 | PURPOSE: Screen.test module or file in chronos-console. |
| `test/sizes.test.cjs` | 4 | PURPOSE: Sizes.test module or file in chronos-console. |
| `test/v4quote.test.cjs` | 12 | PURPOSE: V4quote.test module or file in chronos-console. |
| `test/cloudloop.test.cjs` | 7 | PURPOSE: Cloudloop.test module or file in chronos-console. |
| `test/multichain.test.cjs` | 6 | PURPOSE: Multichain.test module or file in chronos-console. |
| `test/attach.test.cjs` | 4 | PURPOSE: Attach.test module or file in chronos-console. |
| `test/livereport.test.cjs` | 9 | PURPOSE: Livereport.test module or file in chronos-console. |
| `test/burst.test.cjs` | 13 | PURPOSE: Burst.test module or file in chronos-console. |
| `test/purpose-rules.test.cjs` | 2 | PURPOSE: Fail when a source file lacks a purpose line or an active file is unreferenced, and when the repository breaks an AGENTS.md rule. |
<!-- /GENERATED:tests -->

---

<!-- GENERATED:nav -->
**Project home** · [Docs home](docs/README.md) · [Company](docs/COMPANY.md) · [Architecture](docs/ARCHITECTURE.md) · [Configuration](docs/CONFIGURATION.md) · [Commands](docs/COMMANDS.md) · [Operations](docs/OPERATIONS.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Releasing](docs/RELEASING.md) · [Server API](docs/API.md) · [Changelog](CHANGELOG.md)
<!-- /GENERATED:nav -->
