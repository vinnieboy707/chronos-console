# Commands

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · **Commands** · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.17.0**.
<!-- /GENERATED:version -->

Every command is read-only unless the table says it sends. Commands that send always show each transaction's cost
first and wait for you to type YES.

<!-- GENERATED:commands -->
| Command | What it does |
| --- | --- |
| `chronos version` | which build this is (also --version) |
| `chronos` | open the live dashboard |
| `chronos autopilot` | do everything that does not need you, then list what does |
| `chronos setup` | import keys from this phone, paste missing ones, settings, action checklist |
| `chronos env` | every variable grouped by what it buys, what is missing, and the order to set it |
| `chronos guide` | the walkthrough: clickable links, one drafted answer per step, nothing sent for you |
| `chronos migrate` | apply the tracked AI-monitor migration, or print it when no access token is set |
| `chronos status` | write the status report PDF (commit, tests, percentages, remaining work, disclosure) |
| `chronos report` | the report library: brief (daily), weekly, board (CEO pack) and status; due says what is owed, schedule prints the crontab lines; --json prints one live status shot: heartbeat age, open positions, gas, mirror tag, gate status (exit 1 when not alive or a read FAILED) |
| `chronos journal` | the receipts: every scan, quoted candidate and trade, hash-chained; verify names the exact line if one was edited (summary default, verify, tail N, import [file], --json) |
| `chronos calls` | external calls per provider host in the last hour and the last 24 h, as the engine and the dashboard counted them (RPC posts and calls, Supabase, explorers, AI, mail; hosts only, never a path or a key; --json) |
| `chronos telemetry` | which credential is being spent, how much of its published allowance, and whether the engine is idle, working, failing or back (--follow, --json, --reset) |
| `chronos activate` | the domino ramp: each domino's preflight, its trigger, the remedy for every failure it can meet, and a progress gauge (--keep-going, --dry, --json) |
| `chronos pages` | every page and screen, the ten pages an enterprise owner needs, and the audit prompt that closes the gaps (--json, --prompt, --check) |
| `chronos accuracy` | R8: the retry ladder every fact read follows (attempts, methods, waits, timeouts, budget), read from docs/skills/retry-ladder.json (--json) |
| `chronos liq` | the contested-liquidation policy: every parameter and its bounds, the bid arithmetic (needs --eth-usd) and the measured ceiling (--bid, --json) |
| `chronos loops` | every closed loop in this repository, what is stale, and which modules sit outside any loop (--check, --json) |
| `chronos sources` | the sources ingested here, each claim's anchor and status, and the generated note (--write, --json) |
| `chronos login` | the device-only sign-in policy: who may log in, from which device, and how to enrol it (--steps, --json) |
| `chronos timeline` | the order of a change-set and of a day, each job's next run, and any phase that fires out of order (--check, --json) |
| `chronos inbox` | one notification as an ordered walkthrough with its drafted answers, saved to the clipboard (--from-json, --copy, --json) |
| `chronos sentinel` | the idle review: what happened since the last one, proposed for approval and never applied (--idle, --apply, --json) |
| `chronos monitor` | read the engine's rows into findings; --apply runs only the rows you approved |
| `chronos set KEY` | change one setting or key (checked; secrets are typed hidden) |
| `chronos release-check` | run the release gate (default branch, docs, syntax, settings, contract, server deployed, counterparts, planted bugs, the archive installs, tests) |
| `chronos role R` | this device's role: primary (your laptop: does the heavy work, the only sender) or standby |
| `chronos vault set N` | save resend_api_key or alert_email in your Supabase Vault, typed hidden (for alert emails) |
| `chronos ask "…"` | ask the VP's analyst (docs, logs, mind-state, Blockscout, allowlisted web; read-only) |
| `chronos archive` | the VP's documentation archive: search <words> · sync (copies your Drive documents, never secrets) |
| `chronos nodes` | every node and websocket: provider, plan limits (from their docs), its turn in the scans (alias: providers) |
| `chronos latency` | round trips from this device to your nodes, Arbitrum's public RPC and its sequencer endpoint, and the sequencer feed's open time and frame gap (read-only: sends nothing; [N] [--feed-sec S] [--no-feed] [--json]) |
| `chronos caps` | what the V3 contract supports against what this console can do with it (sources, DEX kinds, legs, encoder, gaps) |
| `chronos encode` | build the V3 execute(...) call for a route and a lender: --route <file> (or -), then --simulate (eth_call, nothing sent) or --send (owner key, typed YES) |
| `chronos burst` | 100 flash-loan attempts on the best cloud route, each simulated by eth_call: no signature, no gas; prints the hit rate and writes a JSON report (--attempts N up to 100, --route a>b, --size USD, --json, --out FILE) |
| `chronos markets` | dYdX v4 perpetuals from the public indexer (read-only, no key) — --limit N, --symbol BTC-USD |
| `chronos basis` | dYdX v4 perp against Arbitrum spot: basis in bps, funding per day, open interest, largest dislocation first (read-only, no key; it ranks where to look, it cannot size or send) |
| `chronos sol scan|watch|policy` | Solana, read-only: SOL/USDC and SOL/USDT round trips across two venues, ranked by net after fees, with the fee line apart from the price gap. watch repeats the same scan for a time budget (--minutes 10) and names every moment a route cleared its fees; policy prints the thresholds with the run behind each (Jupiter's free quote API and a keyless RPC; sends nothing; --size USD, --venues A,B, --json) |
| `chronos chains` | every chain in the registry (Ethereum, Arbitrum One, Base, OP Mainnet): config rows, or --verify reads each chain, quotes 0.01 WETH→USDC and reads the attached arbitrage contract; FAILED exits 1 (--json) |
| `chronos attach` | read the attached arbitrage contract from its chain: code size, owner, paused, key settings; read-only, never sends (--json) |
| `chronos history` | what old blocks teach: study \| anomalies \| contracts (measured lessons, live bytecode comparison of the winners) |
| `chronos study --sizes` | offline, from your receipts journal and last scan: netExpected and netRealized by trade size, and a what-if for a ladder and screen ([--ladder 25,50,…] [--screen-sizes 200,500,1000]; default your settings) |
| `chronos center` | the read-only command center on http://127.0.0.1:8787 (ten views; --json prints the snapshot, --port changes the port, --host 0.0.0.0 binds every interface for a cloud preview) |
| `chronos deploy` | deploy ChronosFlashArbV3 and set it up: V3 and V4 legs, Morpho and the Uniswap V4 PoolManager (asks YES before each send; a preflight screen states the contract, its version and hash, its owner and operator, the gas at the current base fee and the refusals (including a .env key as owner without --owner) before it asks; --plan shows costs only; --v1 deploys the old v1 contract, --v2 the v2 one, only if you name them; --owner 0x… pins the owner account: the key you unlock must be it, and --plan then asks for no key) |
| `chronos payout` | move your contract's confirmed profit: T1 reserve to TAX_RESERVE_VAULT, rest to PAYOUT_WALLET_ADDRESS |
| `chronos research [h]` | what flash-loan arbitrage actually landed on Arbitrum in the last h hours (default 2): contracts, legs, venues, gas, kept |
| `chronos explorers [chain] [--probe]` | read-only: every block explorer per chain (Arbitrum One, Ethereum, Base, OP Mainnet, Solana), which are asked and why not; --probe asks each one for the chain head once and checks two agree |
| `chronos oneinch` | the slow loop, run now: 1inch's routable sources against venues.json (a family we lack is flagged) and its fee-on-transfer tokens (the full list is in data/live/oneinch.json); never called by a scan, a quote or a send |
| `chronos service …` | background engine: install \| status \| start \| stop \| restart \| logs \| uninstall |
| `chronos logs [n]` | every log this device writes in one view (engine out/err, crash, errors, notifications, update, key agent, Drive), newest last; exit 1 when a tail holds an error |
| `chronos cloud-pack` | write chronos-settings.env (your settings, no secrets) for the Google Cloud engine |
| `chronos keys` | every wallet address and key in one sitting, in order (websocket derived from your node when it can be) |
| `chronos keys export` | seal every setting and your owner keystore into chronos-keys.enc (passphrase) for another device |
| `chronos keys import` | restore them on a new phone or computer from chronos-keys.enc |
| `chronos keys inject` | save every key already in this shell (Settings → Secrets) into the .env, tested, values never shown |
| `chronos owner save` | keep your owner private key encrypted here: deploy and payouts then ask only its passphrase |
| `chronos progress` | the road to cash: each milestone, verified from the chain, receipts and your checks |
| `chronos executor` | save the HSM executor your cloud engine offered (address + KMS key name; nothing to copy) |
| `chronos liquidations [days] [--arbitrum|--base]` | read-only: every Aave liquidation on Arbitrum and Base, what winners kept, the auction's share, build or not (Etherscan key) |
| `chronos balances` | read-only: ETH and main tokens of your owner, executor, contract (payout, tax vault) on Arbitrum One, Base, Ethereum; marks EIP-7702 smart accounts |
| `chronos upgrade-notes` | read-only: one line for each setting in your .env whose meaning changed since the version you upgraded from (install.sh prints it; nothing is changed) |
| `chronos study --winners` | read-only, through your Etherscan key: the top arbitrage contracts of recent days on Arbitrum, the share of winners our own pools could reach, GO / NO-GO; saved as it goes ([--days 30] [--windows 24] [--window-blocks 240] [--budget 20000] [--resume]) |
| `chronos uniswapx` | read-only: are UniswapX orders on Arbitrum One worth filling? open orders (your UNISWAP_API_KEY) priced on our own pools after gas and fees, the reactor's fills and its fillers (your ETHERSCAN_API_KEY), GO / NO-GO; nothing is signed or sent ([--days 7] [--pages 5] [--history-only]) |
| `chronos narrate` | the engine explains what it is doing, out loud, live (space pause/resume · n next · r repeat · q quit; your place is kept) · --voices · --from-start |
| `chronos bundle-functions` | one deployable file per edge function, auth.ts inlined (--out DIR) |
| `chronos update` | get the newest private release for this device, install it, then open the dashboard |
| `chronos build` | pack the release archive from the sealed code (+ POLICIES.md) and prove it installs |
| `chronos rehearse [A [B]]` | install and upgrade the shipped archives the way a device does: unpack, install.sh, doctor, verify; this release passes the whole gate on a fresh install and again after the upgrade, which must keep .env and data/ (no chain, no phone) |
| `chronos publish [F]` | publish a release (newest chronos-console*.tgz in Downloads) to your approved devices; refuses an archive chronos rehearse has not signed off on |
| `chronos device` | this device's approval status and pairing code |
| `chronos scan` | one scan, printed as text (sends nothing) |
| `chronos cadence` | the real gap between scans and, for a long one, the waits and errors logged between them (read-only; alias: gaps) |
| `chronos genie` | the whole brain in one read-only briefing: six sections, the next real commands (--open opens the portal) |
| `chronos genie ask|chat` | talk to him: ask "…" once, or chat; he remembers the thread and answers from engine facts |
| `chronos genie hive` | the honeycomb: fifteen cells read from the console's own state, unmeasured counted apart from failing, one ask for you |
| `chronos genie money` | the money policy, every profitability model, and what is untapped right now |
| `chronos genie memory` | what he remembers (push: sync to genie_threads/genie_messages · --new: a new thread) |
| `chronos genie recall` | photographic memory: every record this device holds, verbatim with its file and sha256, plus the public indexes it can reach; says what it does not hold (--offline skips them) |
| `chronos genie voice` | the speaker: --sex female\|male\|neutral --accent en-GB (saved in .env, used by narrate) |
| `chronos genie learn` | index your own files into the archive (secrets skipped, every text scrubbed) |
| `chronos genie email` | the letter: an enterprise-formatted email through your project and Resend (--dry prints it) |
| `chronos genie cells` | the roster: every cell and agent, its purpose, capabilities and its own idle/active/dormant state; Genie alone delegates (assign\|submit\|accept\|reject\|wake\|learn on any cell or agent, --prepare locks the idle state, --json) |
| `chronos frontier` | read-only: the pools priced outside Aave's universe, valued from their own contracts (sends nothing) |
| `chronos autoseal` | staggered change-set publisher: seal → gate (cached) → commit tracked files (dry run without --commit) |
| `chronos handoff [F]` | file this handoff in your Supabase reports (default HANDOFF.md; refused when it holds a secret) |
| `chronos measure` | timed measurement run with GO / NO-GO (sends nothing) |
| `chronos registry-fix` | (registry_fix.cjs) repair what the audit flags, chain-supplied addresses only, after a backup (--yes writes) |
| `chronos audit` | check src/registry.ts pools on-chain |
| `chronos gas 0xTX…` | measured gas from your real transactions |
| `chronos connections` | probe every connection and integration live (read-only; names only) |
| `chronos watch-allow` | read-only diff: what your contract allows vs what executable venues need (exit 1 while anything is missing; --paper adds the factories the old-block reports cannot name, and a seconds argument re-checks on that pause, 30 s at the least, e.g. --paper 100) |
| `chronos session [close]` | every-session hygiene: seal, docs, env names, tree (close: the session-close checklist); read-only |
| `chronos doctor` | check settings, policies, nodes and services |
| `chronos assist [Q]` | help agent: finds every problem, says what is fixed automatically and what needs you; answers Q (--fix: run the safe fixes, each verified) |
| `chronos test` | run the test suite |
| `chronos strict` | scrutinise every file in strict mode: the directive first, every relative require resolved to one exact file inside the console, no bare catch or error listener, no generated code (--json; exits 1 on any finding) |
| `chronos t0 [--sweep]` | the money tier (every T0 file) file by file: the test that fails when the file is cut, or the named gap and what would close it (--sweep runs every cut) |
| `chronos phone` | keep the engine running on this phone: starts it, restarts it whenever Termux opens, wake lock, boot start, battery setting, checks it reaches your portal |
| `chronos beat` | the newest heartbeat row in your portal, its age in minutes; exits 1 when it is older than --stale-min (default 5 minutes). The engine writes that row on every change of mode, status or pause, and at least once a minute. Needs SUPABASE_URL and SUPABASE_SECRET_KEY (the sb_secret_ key; the legacy SUPABASE_SERVICE_KEY still works) |
| `chronos watch-logs` | one review of the logs and the portal: incidents, heartbeat, stuck queue, error lines, stale narration; §15 says every 30 min (—loop) |
| `chronos mainnet` | every remaining step to trade on Arbitrum One, in order (settings, real checks, contract v2, executor); safe to run again. --yes (or any shell without a terminal) prints the plan: read-only checks run, nothing is asked or sent |
| `chronos verify-real` | run every test stand-in's real counterpart: your RPC, Multicall3, Aave, venues, a real quote, websocket feed, deployed contract, contract v2 against the real protocols (one eth_call), KMS, release service and its database's grants, phone notification, webhook, AI agent. Sends nothing on chain |
| `chronos provenance` | compile the shipped contract artifact from its own source and compare it with the deployment (--onchain reads eth_getCode). Sends nothing |
| `chronos docs` | regenerate the reference sections of the docs from the code (--check: report stale docs) |
| `chronos verify` | check the code against its integrity seal |
| `chronos unlock` | make the code editable (for a deliberate change) |
| `chronos lock` | make the code read-only again (chronos seal also does this) |
| `chronos seal` | record the current code as trusted and lock it again |
| `chronos help` | this text |

Sends happen only in three places: the engine in LIVE mode (signed by your Google Cloud HSM key), and chronos deploy and chronos payout (signed by your owner key, after you type YES).
<!-- /GENERATED:commands -->

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | finished |
| 1 | stopped safely (cancelled, nothing to do, or a check failed); nothing was sent unless the output says so |
| 2 | needs setup first (no `.env`, missing settings, integrity check failed) |
| 75 | engine asked its service manager to restart it (watchdog) |
| 78 | setup blocked, fix it before restarting: a raw signing key in the environment (`WALLET_PRIVATE_KEY`, `MNEMONIC`, `SEED_PHRASE`, `SEED`), or the engine refusing to start on a bad seal (`BLOCKED integrity:`) or bad settings (`BLOCKED config:`). Service managers must not restart on 78 |

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · **Commands** · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
