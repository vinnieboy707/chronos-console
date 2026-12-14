# Commands

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · **Commands** · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.10.1**.
<!-- /GENERATED:version -->

Every command is read-only unless the table says it sends. Commands that send always show each transaction's cost
first and wait for you to type YES.

<!-- GENERATED:commands -->
| Command | What it does |
| --- | --- |
| `chronos` | open the live dashboard |
| `chronos autopilot` | do everything that does not need you, then list what does |
| `chronos setup` | import keys from this phone, paste missing ones, settings, action checklist |
| `chronos set KEY` | change one setting or key (checked; secrets are typed hidden) |
| `chronos role R` | this device's role: primary (your laptop: does the heavy work, the only sender) or standby |
| `chronos chat` | talk to your personal agent (through the running engine; /agents /status /thread /help); your portal page is the same agent from any browser |
| `chronos ask "…"` | ask the VP's analyst (docs, logs, mind-state, Blockscout, allowlisted web; read-only) |
| `chronos ai` | AI providers: which keys are set and answering, today's free calls, paid spend vs CHRONOS_AI_PAID_DAILY_USD, last errors with fixes |
| `chronos agents` | your agent team: vip and its standing agents, status, AI budget used today, recent work (history [thread] · proposal REF) |
| `chronos archive` | the VP's documentation archive: search <words> · sync (copies your Drive documents, never secrets) |
| `chronos nodes` | every node and websocket: provider, plan limits (from their docs), its turn in the scans (alias: providers) |
| `chronos deploy` | deploy your ChronosFlashArb and set it up (asks YES before each send; --plan shows costs only; --v2 deploys contract v2: Balancer loans and direct pool swaps; --owner 0x… pins the owning account (with --plan no key is asked); --metamask: you approve each one in MetaMask) |
| `chronos payout` | move your contract's confirmed profit: T1 reserve to TAX_RESERVE_VAULT, rest to PAYOUT_WALLET_ADDRESS (--metamask: approve in MetaMask) |
| `chronos research [h]` | what flash-loan arbitrage actually landed on Arbitrum in the last h hours (default 2): contracts, legs, venues, gas, kept |
| `chronos service …` | background engine: install \| status \| start \| stop \| restart \| logs \| uninstall (stop stays stopped: the watchdog, boot script and Termux hook leave it until start) |
| `chronos cloud script` | print the bootstrap for a free Oracle Cloud server (always-on primary; paste it as the VM's cloud-init script) |
| `chronos cloud check` | on that server: service after reboot, role primary, auto-update, disk/RAM/swap, clock, nodes reachable, each with its fix |
| `chronos status` | is the engine running (same as chronos service status) |
| `chronos balances` | read-only: ETH and main tokens of your owner, executor, contract (payout, tax vault) on Arbitrum One, Base, Ethereum; marks EIP-7702 smart accounts |
| `chronos cloud-pack` | write chronos-settings.env (your settings, no secrets) for the Google Cloud engine |
| `chronos keys` | every wallet address and key in one sitting, in order (websocket derived from your node when it can be) |
| `chronos keys export` | seal every setting and your owner keystore into chronos-keys.enc (passphrase) for another device |
| `chronos keys import` | restore them on a new phone or computer from chronos-keys.enc |
| `chronos env backup` | this device's .env, encrypted (passphrase once), to Google Drive: gdrive:Chronos/devices/<device>.env.enc (--common: the shared settings to common.env.enc · --auto on\|off: the engine saves each change within a minute) |
| `chronos env restore` | your .env from Drive: shared settings, then this device's own (--from DEVICE · --list · --prev); names only, writes after YES |
| `chronos owner save` | keep your owner private key encrypted here: deploy and payouts then ask only its passphrase |
| `chronos owner status` | who owns your contract on Arbitrum One (owner() read on chain) and how owner actions are signed here |
| `chronos owner connect` | test MetaMask as your owner: opens the page, connects, checks Arbitrum One and owner(); sends nothing |
| `chronos progress` | the road to cash: each milestone, verified from the chain, receipts and your checks |
| `chronos executor` | save the HSM executor your cloud engine offered (address + KMS key name; nothing to copy) |
| `chronos study` | read-only, through your Etherscan key: the top arbitrage contracts of recent days on Arbitrum, the share of winners our own pools could reach, GO / NO-GO; saved as it goes ([--days 30] [--windows 24] [--window-blocks 240] [--budget 20000] [--resume]) |
| `chronos narrate` | the engine explains what it is doing, out loud, live (space pause/resume · n next · r repeat · q quit; your place is kept) · --voices · --from-start |
| `chronos update` | get the newest private release for this device, install it, deploy, open the dashboard |
| `chronos publish [F]` | publish a release (newest chronos-console*.tgz in Downloads) to your approved devices |
| `chronos device` | this device's approval status and pairing code |
| `chronos scan` | one scan, printed as text (sends nothing) |
| `chronos measure` | timed measurement run with GO / NO-GO (sends nothing) |
| `chronos audit` | check src/registry.ts pools on-chain · --strict: strict lint + security checks of the code (no network; release gate step) |
| `chronos gas 0xTX…` | measured gas from your real transactions |
| `chronos oneinch` | the slow loop, run now: 1inch's routable sources against venues.json (a family we lack is flagged) and its fee-on-transfer tokens (the full list is in data/live/oneinch.json); never called by a scan, a quote or a send |
| `chronos watch-allow [N]` | read-only: what your contract allows vs what your executable venues need (exit 1 while anything is missing; N re-checks every N s) |
| `chronos version` | print this console's version |
| `chronos doctor` | check settings, policies, nodes and services; on a phone also Termux (install source, Termux:API, Termux:Boot, boot script, watchdog, phantom process killer, PM2, storage), each with its fix |
| `chronos assist [Q]` | help agent: finds every problem, says what is fixed automatically and what needs you; answers Q (--fix: run the safe fixes, each verified) |
| `chronos test` | run the test suite |
| `chronos phone` | keep the engine running on this phone: starts a stopped engine (never restarts a running one), restarts it whenever Termux opens, wake lock, boot script, a watchdog job every 15 min, battery setting, checks it reaches your portal, then lists what only you can fix (off Termux: PM2 and the portal only) |
| `chronos mainnet` | every remaining step to trade on Arbitrum One, in order (settings, real checks, contract v2, executor); safe to run again |
| `chronos verify-real` | run every test stand-in's real counterpart: your RPC, Multicall3, Aave, venues, a real quote, websocket feed, deployed contract, contract v2 against the real protocols (one eth_call), KMS, release service, the Node.js download for the cloud server, phone notification, webhook, AI agent, your encrypted .env backup on Drive. Sends nothing on chain |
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

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · **Commands** · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
