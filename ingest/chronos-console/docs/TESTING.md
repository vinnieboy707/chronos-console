# Testing

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · **Testing** · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.17.0**.
<!-- /GENERATED:version -->

## Approach

- **Real code, real contracts.** Tests run the same modules the engine runs. Contract tests deploy your
  `ChronosFlashArb` bytecode to a local chain (ganache, chain id 42161) and execute real flash loans through it.
- **Synthetic data only in tests.** Pools, prices and tokens in tests are labelled test data; production reads
  everything from Arbitrum One.
- **Proofs against exact math.** The free price screen is checked against exact constant-product pool math on random
  pools: no route that is profitable at any size may be dropped.
- **Planted bugs.** `test/mutate.cjs` breaks one guardrail at a time (a removed check, an off-by-one floor, a wrong
  token) and requires the suite to fail. A planted bug that survives means a missing test. An interrupted run restores
  the source on its next start.
- **Install simulations.** `chronos rehearse` (release checklist step 7) unpacks the shipped archives the way a device
  does, runs the real `install.sh`, then `doctor`, `verify` and — for the release in preparation — the whole gate on the
  installed copy, and upgrades the previous release in place to prove `.env` and `data/` survive — no chain and no
  phone. A green run records the archive's sha256, and that record is what `chronos publish` accepts: an archive that
  was never rehearsed — or rebuilt after its rehearsal — is refused. The one-command path (`go.sh`) still needs a real
  device to enroll and be approved.
- **Documentation is tested.** `test/docs.test.cjs` fails when any document is out of date with the code.
- **A real browser where one can run.** The MetaMask signing tests drive the real wallet page in Chromium through
  Playwright (optional; see below). They use the library API, not a second test runner: the same `node --test` suite
  runs them.

## Browser tests (Playwright)

The two MetaMask tests in `test/walletbridge.test.cjs` load the bridge page in Chromium and send through a stand-in
EIP-1193 wallet backed by a local Arbitrum chain. Playwright is a dev dependency; the browser and its OS libraries are
installed once per machine:

```
npm i -D playwright
npx playwright install --with-deps chromium        # add --only-shell when only headless tests run
```

Docs: [library mode](https://playwright.dev/docs/library) (what this suite uses) and
[browsers](https://playwright.dev/docs/browsers) (install, `--with-deps`, `--only-shell`, system requirements).

On a machine without root (a container), install the browser's shared libraries into a folder and point
`CHRONOS_PLAYWRIGHT_LIBS` at them — `test/browser.cjs` prepends that folder to the browser process's shared-library
search path:

```
apt-get download libglib2.0-0t64 libnss3 libnspr4 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 libdrm2 \
  libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 \
  libasound2t64 libatspi2.0-0t64
for d in *.deb; do dpkg-deb -x "$d" /opt/pw-libs; done
CHRONOS_PLAYWRIGHT_LIBS=/opt/pw-libs/usr/lib/x86_64-linux-gnu chronos test
```

`test/browser.cjs` probes once per process. When Playwright or Chromium is missing or cannot start, the two tests skip
with the exact command to run, and the rest of the suite is unaffected.

## Suite

<!-- GENERATED:tests -->
**1521 tests in 213 files; 635 planted bugs in `test/mutate.cjs`.** Run `chronos test`; run the planted-bug check with `node test/mutate.cjs "$PWD"`.

| Test file | Tests | Covers |
| --- | --- | --- |
| `test/rule-tests.test.cjs` | 11 | Chenzo's standing rule: every policy and rule needs a test. One test per rule this repo carries, each written so it |
| `test/rule-r8.test.cjs` | 7 | R8 accuracy and persistence: the tests that can fail. |
| `test/highrisk.test.cjs` | 7 | The first group of the untested program (tooling/coverage-program.json): the names that can send, sign, size a |
| `test/highrisk2.test.cjs` | 6 | The untested program, group "acts or refuses", second slice: the paths that talk to the release service, size a |
| `test/highrisk3.test.cjs` | 7 | The untested program, group "acts or refuses", third slice: the names that can move money or a key. Each test |
| `test/highrisk4.test.cjs` | 8 | The untested program, last slice of "acts" and all of "decides": version comparison and reading, the release |
| `test/reports.test.cjs` | 9 | The untested program, group "reports". Every test here proves a NUMBER against fixed input, or a formatter against |
| `test/constants.test.cjs` | 4 | The exported constants that carry something the outside world can confirm — an address, a selector, a bigint, a |
| `test/constants-shape.test.cjs` | 2 | The 232 constants with no source of truth: a flag, a label, a regular expression, a table of strings. Nothing outside |
| `test/reports2.test.cjs` | 18 | Group "reports", second batch: the readers that turn a row, a series or a revert into a number, and the formatters |
| `test/reports3.test.cjs` | 6 | Group "reports", third batch: the .env editor, the path a run resolves to, the guarded call, the roster the genie |
| `test/reports4.test.cjs` | 4 | Group "reports", fourth batch: the three questions the genie offers, the unknowns it admits, the executor's own |
| `test/reports5.test.cjs` | 7 | Group "reports", fifth batch, the money readers: the price an oracle returns, the pool the chain names, whether the |
| `test/github.test.cjs` | 5 | The GitHub settings and the Firebase ingestion are claims, so they are checked like every other claim: the workflow |
| `test/wiring.test.cjs` | 6 | No component without an input or an output: every module is used by something and provides something; every |
| `test/oneinch.test.cjs` | 6 | 1inch slow loop (lib/oneinch.cjs): the routable-source diff against venues.json, the fee-on-transfer list, and the |
| `test/engine.test.cjs` | 15 | Engine math and decisions: flash premium, sizing, guardrails, run parameters, and the synthetic-pool scan pipeline. |
| `test/frontier.test.cjs` | 6 | The frontier report must never quietly drop a pool, never call an unpriceable token priced, and never rank a thin |
| `test/costbreak.test.cjs` | 6 |  |
| `test/ranking.test.cjs` | 4 | Path-to-profit ranking: the route worth watching is the one whose spread has the fewest basis points left to widen |
| `test/cubudget.test.cjs` | 8 | The month's capacity budget (lib/cubudget.cjs): a scan is only run if the month can pay for it, and the spend is kept |
| `test/fastgate.test.cjs` | 7 | The swap gate on the fast lane (lib/fastgate.cjs): a swap the sequencer feed saw in one of your pools starts a fast |
| `test/logwatch.test.cjs` | 7 | §15: one finding every 30 minutes, "nothing to report" included, and a finding that repeats three runs escalates once. |
| `test/registryfix.test.cjs` | 5 |  |
| `test/registryfix_e2e.test.cjs` | 5 | The whole path, on a real file in a temp directory: audit → relabel → address pass → backup → write → re-audit. |
| `test/gatecache.test.cjs` | 3 | The gate cache may only ever skip work on bytes it has already proved. These tests pin the three ways that could go |
| `test/gates.test.cjs` | 4 | The gates from docs/EDGE-EVIDENCE.md. The numbers are the study's: a $10 route at $0.05 gas needs 55 bps before it is |
| `test/autoseal.test.cjs` | 4 | The staggered publisher must never commit an untracked file, never commit on a red gate, never run twice at once, |
| `test/chain.test.cjs` | 6 | Exercises lib/chain.cjs (the real ethers code the scanner uses on mainnet) against stand-in contracts on a local chain, |
| `test/realcheck.test.cjs` | 10 | Every stand-in has a real counterpart (test/counterparts.json → lib/realcheck.cjs), the contract v2 probe works |
| `test/v2engine.test.cjs` | 12 | The engine drives contract v2 end to end on a local chain with the real ChronosFlashArbV2 bytecode |
| `test/allowcache.test.cjs` | 12 | The deployed contract's allowlists are read once per TTL and shared (lib/live.cjs contractInfo), not once per block: |
| `test/poolstate.test.cjs` | 10 | The fast lane re-reads only the pools whose Swap/Sync logs moved (lib/poolstate.cjs), and every pool on N blocks, |
| `test/mainnet.test.cjs` | 5 | chronos mainnet: the right next step for every state, nothing skipped, nothing repeated, contract v2 offered only |
| `test/autoupdate.test.cjs` | 3 | Automatic updates: installed on the phone when a newer release is published, never while a trade is in flight, |
| `test/phone.test.cjs` | 8 | chronos phone: a stopped engine is started, the restart-on-open hook is written once (and updated, never |
| `test/termuxcheck.test.cjs` | 14 | lib/termuxcheck.cjs, no phone needed: every command output is replayed from test/termuxcheck-fixtures.cjs (and test/fixtures/termux-recorded/ once a phone run is recorded there) |
| `test/envkeys.test.cjs` | 4 | Every environment variable the code reads is documented exactly once: your settings (lib/catalog.cjs), the |
| `test/executoraddr.test.cjs` | 3 | The signing address comes from .env or from this device's executor keystore (addresses are public: read without the |
| `test/server.test.cjs` | 8 | Nothing the code sends, reads or writes has nowhere to land: every table and column the engine sends is accepted |
| `test/edge_signed.test.cjs` | 5 | Runtime proof for the six Supabase edge functions in this repo: each one |
| `test/visuals.test.cjs` | 4 | The Visuals tab shows real on-chain data only (P0): nothing before the first real scan; every screen names its |
| `test/alerts.test.cjs` | 4 | Where alerts go by default (your project's alerts function, device-signed), how `off` and your own url win, and |
| `test/handoff.test.cjs` | 4 | The executor hand-off: the cloud engine offers the address it derived from its KMS key; this phone saves it |
| `test/handoffreport.test.cjs` | 4 | The handoff command files HANDOFF.md in Supabase reports (kind 'handoff') only when the text holds no secret. |
| `test/insights.test.cjs` | 4 | Path to profit: the closest routes of each scan are uploaded with their full cost breakdown and the one thing that |
| `test/milestones.test.cjs` | 7 | The road to cash: every milestone verified from its real source, the VP notifying you of each verified step (with |
| `test/success.test.cjs` | 4 | Building on success: real wins are noticed and told (first route above the floor, closest-ever route, shadow wins, |
| `test/mirror.test.cjs` | 3 | Every failure mirrored: a failed route's opposite direction (quoted in the same scan) is paired with it; a mirror |
| `test/indicators.test.cjs` | 6 | The 100 indicators: exactly 50 success and 50 failure, each measured from a real source or null (never a stand-in |
| `test/journal.test.cjs` | 13 |  |
| `test/journallock.test.cjs` | 4 | Two writers at once: the daemon's trade writer (lib/executor.cjs -> recordTrade) and a one-off scan writer |
| `test/keys.test.cjs` | 7 | chronos keys: every wallet address and key in one sitting, in order; what is already on this device imported first |
| `test/keystore.test.cjs` | 7 | Persistence without plaintext: the owner key kept in the standard Ethereum keystore (scrypt + AES, unlocked by your |
| `test/keyagent.test.cjs` | 7 | Your executor key on this phone (2.9.11): the encrypted keystore, the key agent (a real detached process started |
| `test/socketPath.test.cjs` | 14 | lib/socketPath.cjs: the short, owner-only key agent socket path (the "listen EINVAL" fix on agent.sock, first in |
| `test/emailreport.test.cjs` | 3 | The daily report email (2.9.12): steps left from today to $100,000, the road with who acts, the profit ladder with |
| `test/drivepull.test.cjs` | 3 | The Drive key pull (2.9.12): rclone's error is explained in words with its fix instead of "error"; harmless problems |
| `test/dataapis.test.cjs` | 2 | 1inch and Etherscan API keys (2.9.13): set at a hidden prompt with chronos set, checked live, never saved when the |
| `test/witness.test.cjs` | 2 | The independent-witness check (2.9.15): Blockscout first, Etherscan V2 (your key) when Blockscout does not answer. |
| `test/explorers.test.cjs` | 12 | Every block explorer Chronos can ask (lib/explorers.cjs): the catalog per chain, the fallback when one refuses, the |
| `test/narrate.test.cjs` | 5 | chronos narrate (2.9.17): the engine's live commentary and the narrator that reads it aloud. Speech is played by |
| `test/liquidations.test.cjs` | 9 | chronos liquidations (2.9.18): Aave V3 liquidations read through Etherscan API V2 where its free plan covers the chain, |
| `test/tune.test.cjs` | 2 | chronos tune small-trades (2.9.19): research change #1 as one approved decision: shown before → after, applied |
| `test/fan.test.cjs` | 9 | Burst mode (2.9.19, lib/fan.cjs): every scan read spread over all your nodes at once; a rate limit or a slow node |
| `test/seqfeed.test.cjs` | 13 | The scan trigger (2.9.26, lib/seqfeed.cjs): Arbitrum's own sequencer feed, free and key-less, starts a full scan the |
| `test/seqsubmit.test.cjs` | 10 | Direct sequencer submit (speed pack, lib/seqsubmit.cjs) and the byte reader under it (lib/rawtx.cjs). |
| `test/pgabid.test.cjs` | 7 | PGA-aware priority-fee bid (speed pack, lib/pgabid.cjs). The guard: the bid never exceeds the surplus of the fresh |
| `test/latency.test.cjs` | 4 | chronos latency (speed pack, lib/latency.cjs): read-only round trips to your nodes, Arbitrum's public RPC and the |
| `test/providers.test.cjs` | 20 | Node providers: each plan's documented limits (Infura and SwiftNodes docs, sources in lib/providers.cjs and |
| `test/vpaudit.test.cjs` | 5 | The VP's audit: your checks, then Blockscout as the independent witness (chain head, your contract, every wallet, |
| `test/vpbrain.test.cjs` | 5 | The VP's brain, mind, archive and analyst. Real counterparts: chronos verify-real 'ai-agent' (your AI keys and model |
| `test/team.test.cjs` | 3 | The VP's standing team: seven agents, triggers on real state, allowlisted skills, a report each cycle, the VP's |
| `test/tempo.test.cjs` | 1 | Tempo: up when a scan measures something to win, down after quiet scans, inside every limit. Real counterpart: the |
| `test/gas.test.cjs` | 3 | The gas specialist: per route type (lender + pool kinds) from measured shadow gas, the executor's sends left and |
| `test/chainsignals.test.cjs` | 2 | Chain signals: groups, verdicts and the route prior, checked on two real Arbitrum One transactions of one competitor |
| `test/relay.test.cjs` | 2 | The price-move relay: the publisher batches moved pools into pool_moves rows (at most every 2 s, 500 pools a row), |
| `test/decisionpush.test.cjs` | 7 | Your decisions reach the engine by a push, not a 30 s poll. A message on Supabase Realtime topic chronos-decisions |
| `test/settingswatch.test.cjs` | 2 | The synced workspace: a .env changed on another device is applied once, after it settles; identical rewrites and |
| `test/setnames.test.cjs` | 2 | Every command the console prints must name something the console accepts: a "chronos set <KEY>" in a message or a fix |
| `test/session.test.cjs` | 2 | chronos session: the every-session hygiene pass is read-only and reports seal, docs, env and tree. |
| `test/roles.test.cjs` | 4 | Device roles: the primary works, standbys back it up, exactly one device sends, a silent primary is replaced by |
| `test/spend.test.cjs` | 4 |  |
| `test/watchdog.test.cjs` | 4 |  |
| `test/walletbridge.test.cjs` | 7 | MetaMask signing (lib/walletbridge.cjs): the real page, driven in a real browser (Chromium) where available, with a |
| `test/releasegate.test.cjs` | 8 | The release gate runs every check in a fixed order and never reports a skipped check as passed; the server record |
| `test/serverdeployed.test.cjs` | 1 | The shipped server is what was deployed (moved out of test/releasegate.test.cjs in 2.15.0, unchanged): the record in |
| `test/rehearse.test.cjs` | 8 | chronos rehearse: the install and the upgrade a device performs, run on the archives themselves. The archive is |
| `test/cycles.test.cjs` | 28 | Cycle finder: the free price screen never hides a profitable cycle (checked against exact constant-product math on |
| `test/blockfeed.test.cjs` | 4 | Websocket block feed against a real websocket node (a local chain on chain id 42161 serving ws://), plus a wrong-chain |
| `test/blockfeed-resilience.test.cjs` | 12 | Block feed resilience, with no network: an injected connect() hands the feed a fake provider (an EventEmitter) whose |
| `test/blockwatch.test.cjs` | 17 | Block-triggered watcher (lib/blockwatch.cjs) and the one shared rate budget (lib/ratebudget.cjs). Proves a new block |
| `test/crashguard.test.cjs` | 3 | One global guard per process for the engine: the last installGlobalGuards() call owns fatal handling. A closed |
| `test/selfrepair.test.cjs` | 2 | Self-repair wiring in lib/daemon.cjs: the hang watchdog starts before start-up discovery (so a hang while connecting |
| `test/multiwatch.test.cjs` | 4 | Multi-chain price watcher wiring (lib/multiwatch.cjs + lib/daemon.cjs): one BlockWatch per registered EVM chain |
| `test/research.test.cjs` | 8 | chronos research: the analysis of real flash-loan transactions, checked on a hand-built receipt whose numbers are |
| `test/docs.test.cjs` | 4 | Documentation matches the code: every generated section is current, every module says what it is for, the changelog |
| `test/assist.test.cjs` | 7 | The help agent and the pre-coded resolutions: every problem the agent can find has a guide entry and a remedy; crash |
| `test/resolver.test.cjs` | 9 | Incident resolver: researched resolutions in order, each verified, never repeated; the AI agent may only pick |
| `test/company.test.cjs` | 13 | The company: departments report from real state; the VP runs experiments toward profit one at a time, verifies each |
| `test/batch.test.cjs` | 2 | Batching + block pinning against a local chain. Proves: one scan = one block, batched requests return exactly what |
| `test/dexquotes.test.cjs` | 7 | The engine's exact DEX quotes (lib/chain.cjs makeQuoter through lib/batch.cjs's Batcher) held against raw eth_call |
| `test/dexquotes.real.test.cjs` | 5 | Real counterpart of test/dexquotes.test.cjs: the engine's quoter (lib/chain.cjs makeQuoter through lib/batch.cjs) |
| `test/livepricegate.test.cjs` | 34 | Fixture tests for the live price gate (lib/livePriceGate.cjs) and its hook in lib/live.cjs snapshot(). Every fixture and |
| `test/livepricegate.real.test.cjs` | 1 | Real counterpart of test/livepricegate.test.cjs: the live price gate on a live Arbitrum One node, read the way a scan |
| `test/hardcodedprices.test.cjs` | 7 | Tests for lib/scan-hardcoded-prices.cjs on a small fixture tree (written to a temp dir), plus its CLI exit code and the |
| `test/apipace.test.cjs` | 4 | ApiPacer: compress + batch + offset. No network: fake clock. |
| `test/daycap.test.cjs` | 12 | The per-host daily call cap (lib/daycap.cjs): count, refusal, UTC rollover and the setting, on a fake clock; then the |
| `test/allowwatch.test.cjs` | 10 | lib/allowwatch.cjs: the Dromos diff — pure logic, no chain (the chain read-back is proven by the live check). |
| `test/foresight.test.cjs` | 10 | Foresight enforcement: 10 steps, truth, ease, pre-resolve, fastest-safe. |
| `test/realized.test.cjs` | 3 | Realized profit is read from receipts of YOUR contract (the real Drive ChronosFlashArb bytecode is used here). |
| `test/execution.test.cjs` | 8 | Shadow test → automatic live execution, end to end, with your real ChronosFlashArb bytecode on a local chain and a |
| `test/execbackground.test.cjs` | 6 | The live executor's send path without a network: execute() returns as soon as a node accepts the bytes, the receipt is |
| `test/racetel.test.cjs` | 4 | Race telemetry (lib/racetel.cjs): one line per settled send in data/race.jsonl, read back and summarised. No data |
| `test/sync.test.cjs` | 8 | Engine to portal sync: device-signed requests, offline queue, retries, and only allowlisted fields leave the device. |
| `test/syncbatch.test.cjs` | 9 | The portal sync sends one signed request per window (CHRONOS_SYNC_BATCH_SEC, 10 s) instead of one per table per |
| `test/webhookonce.test.cjs` | 3 | A webhook event carries one idempotency key (event_id in the signed body, and the idempotency-key header), and a |
| `test/agents.test.cjs` | 8 | Agents inside the engine: watchdog restarts, tuner proposals through approvals, and changes applied only within policy. |
| `test/deploy.test.cjs` | 13 | chronos deploy, end to end on a local test chain (synthetic chain, test only): the real `chronos deploy` code path |
| `test/payout.test.cjs` | 2 | chronos payout end to end on a local test chain (synthetic chain, test only): your real contract artifact, deployed |
| `test/device.test.cjs` | 2 | This device's key and private-release downloads (a local stand-in plays the release function; test only). |
| `test/device_base.test.cjs` | 3 | The release address must not depend on which database a device syncs to. It used to derive from SUPABASE_URL, so a |
| `test/version_cmd.test.cjs` | 1 | The runbook and every support step tell people to run `chronos version`; it must exist and name this build. |
| `test/params_floor.test.cjs` | 3 | A floor below the money a trade costs is a licence to lose. The floor is a minimum of the trade's net: the engine |
| `test/update_base.test.cjs` | 4 | A stale SUPABASE_URL once made `chronos update` ask an old project for `latest` and report "nothing newer" while |
| `test/update_reason.test.cjs` | 6 | A phone can sit on an old build and say only "nothing to download". The reason line now names why, read-only: a |
| `test/bundle_functions.test.cjs` | 3 | A bundle is what gets deployed. It must contain no relative imports (nothing else is uploaded), must carry the |
| `test/scancost.test.cjs` | 2 | `chronos nodes` used to print "one scan every 3161 s at most (236 requests a scan)" from a constant. That number now |
| `test/cadence.test.cjs` | 9 | `chronos cadence` shows the gap between scans from the engine log. The log is the only honest source: it is written |
| `test/genie.test.cjs` | 10 | The genie: one read-only briefing over the signed engine state, the company state and the engine log, with the next |
| `test/genie_chat.test.cjs` | 9 | Genie's conversation and letter, held to what they may say: facts from the briefing, a made number only from a |
| `test/genie_brain.test.cjs` | 8 | Genie's brain around the answer: the honeycomb (every cell with a route out), memory (hash-chained, recalled across |
| `test/roster.test.cjs` | 10 | The roster: every cell and agent with its purpose and idle state, Genie as the only delegator and acceptor, the shared |
| `test/console.test.cjs` | 27 | Console rendering + policy checks. Synthetic state is used ONLY inside these tests. |
| `test/setup.test.cjs` | 6 | chronos setup and chronos set: key import, validation, hidden secret entry, and safe .env edits. |
| `test/gcpguard.test.cjs` | 10 | cloud/gcp-setup.sh refuses a settings file that carries a credential — a node url, an API key, a webhook secret — |
| `test/engine-service.test.cjs` | 6 | The 24/7 engine end to end, against a local test chain (synthetic data, test only): |
| `test/autopilot.test.cjs` | 1 | Autopilot end to end in a fake phone home (synthetic test data only): keys pulled from "Drive" (fake rclone), |
| `test/strict.test.cjs` | 18 | Strict safety-net guards: every silent-failure class fails closed and is counted, never swallowed. |
| `test/t0proof.test.cjs` | 4 | T0 is the money tier: the files where a defect can move money, sign something or change what the chain does |
| `test/pack-exclusions.test.cjs` | 3 | chronos build: what may not travel inside the release. A settings backup (.env.bak-<timestamp>) is written next to |
| `test/packkit.test.cjs` | 2 | The deploy kit is T0 (deploy/pack.sh, deploy/worker.js, deploy/KIT.md): it is the material a device is brought up |
| `test/centerapp.test.cjs` | 3 | deploy/centerapp is T0 by its folder: a defect in the page builder could publish a snapshot that holds a secret, |
| `test/loopdeploy.test.cjs` | 6 | deploy/loop-deploy.sh (T0: it applies the migrations and deploys the functions on your Supabase project), run for real |
| `test/vocabulary.test.cjs` | 13 | VOCABULARY.md is the spec and the code has to match it, not the other way round. Each test below pins one place where |
| `test/shipready.test.cjs` | 6 | VOCABULARY.md §26: shipReady is a claim with four proofs, and one failing proof makes it false. Each case below is a |
| `test/enterprise.test.cjs` | 4 | ENTERPRISE.md is the requirements checklist, and this test is what keeps it honest: every evidence path must exist, |
| `test/v3legs.test.cjs` | 6 | The V3 contract takes a fixed Leg tuple (dex, target, tokenOut, fee, tickSpacing, hook, minOut). These tests pin the |
| `test/v4match.test.cjs` | 6 | The console and ChronosFlashArbV4 must agree on every leg before anything can trade. V4 (chronos-arb-contracts |
| `test/sizecap.test.cjs` | 2 | The scan never sizes a route past the deployed contract's own loan cap (maxLoan). ChronosFlashArbV4 ships with |
| `test/sizebound.test.cjs` | 10 | Which limit the chosen size sits on, and the in-cap measure: for a route refused ONLY by the impact cap |
| `test/lenders.test.cjs` | 11 | The scanner borrows from every lender ChronosFlashArbV4 4.2.0 supports (lib/lenders.cjs) and sizes each route |
| `test/v4call.test.cjs` | 7 | ChronosFlashArbV4 4.2.0 trade calldata: execute(...) for the fixed lenders (sources 0–3), executeFrom(source, lender, ...) |
| `test/definitions.test.cjs` | 3 | A definition is enforced only if it says what it covers, what proves it, what not to say, and which check refuses a |
| `test/plan.test.cjs` | 5 | POLICIES.md §21: a plan is dependency-ordered, longest task first, with a whole-minute estimate on every open item. |
| `test/contractv3.test.cjs` | 8 | ChronosFlashArbV3 — local proof on the local test EVM chain (chain id 42161, shanghai). Test-only stand-ins: a token, an |
| `test/contractv3fork.test.cjs` | 2 | The Foundry fork suite is the only proof that a Uniswap V4 leg really executes: it runs the contract against the real |
| `test/contractv33static.test.cjs` | 8 | Contract v3 3.3.0 and FlashLiquidatorV2, the checks that need no compiler: the Dex ordinals agree with |
| `test/liquidatorv2.test.cjs` | 8 | FlashLiquidatorV2 (contracts/liquidator/FlashLiquidatorV2.sol) on the local test EVM chain (chain id 42161). Never |
| `test/triggers.test.cjs` | 6 | POLICIES.md §19: every check has a moment. These tests pin the two mechanical facts that make "100% of the time" |
| `test/openwork.test.cjs` | 1 | POLICIES.md §18. `chronos test` is the one command nothing skips, so the ledger check lives here as well as in the |
| `test/venues.test.cjs` | 6 | venues.json is the file the owner edits by hand. Audit 2026-11-29: seven call sites parsed it bare, so one stray |
| `test/v4.test.cjs` | 9 | Uniswap V4 encoding, state reads and the quote. The seven ids were taken from the PoolManager's own Swap logs on |
| `test/waits.test.cjs` | 1 | Guard: every wait in this suite must settle on its own terms. A promise that can only settle on a long production |
| `test/logs.test.cjs` | 2 | Every log the console writes is read by lib/logs.cjs (and `chronos logs` exits 1 when one holds an error). Before |
| `test/provenance.test.cjs` | 2 | The V2 artifact that ships and that `chronos deploy --v2` sends must be a clean build of the source in the same |
| `test/setupcost.test.cjs` | 2 | `chronos deploy --plan` on a fresh deploy prices the setup calls from lib/deploy.cjs SETUP_GAS, because the calls go |
| `test/center.test.cjs` | 15 | The command center: four views over one snapshot, a server that can only read, and a payload that never carries a |
| `test/oldblocks.test.cjs` | 7 | Old-block lessons: the aggregation must equal the rows, an anomaly must name its count and its fix, a contract's |
| `test/networks.test.cjs` | 7 | Chains are only added when the console can say something true about them: a registry entry is not a working venue, |
| `test/providers-doc.test.cjs` | 4 | The provider ingestion cannot drift: every address and every API host INGESTED.md names must exist in the code it |
| `test/capability.test.cjs` | 7 | Three checks that keep claims honest: the contract audit must read the shipping Solidity and admit what the console |
| `test/v3call.test.cjs` | 4 | The V3 leg encoder, proved against the shipped artifact — and one simulated call end to end. |
| `test/basis.test.cjs` | 7 | The cross-system basis: dYdX v4 funding and open interest against Arbitrum spot. Everything here is measured or |
| `test/components.test.cjs` | 6 | COMPONENTS (lib/components.cjs): one alphabetical index of everything the console talks to outside itself, and the |
| `test/envprofile.test.cjs` | 5 |  |
| `test/guide.test.cjs` | 6 |  |
| `test/guideprogress.test.cjs` | 6 | The walkthrough records what the owner confirms, and refuses to record what it does not know. These tests drive the |
| `test/monitor.test.cjs` | 6 |  |
| `test/pdfdoc.test.cjs` | 9 | The layout engine's own proof: every glyph it draws must land inside the page box, a table must never split through |
| `test/reporttiers.test.cjs` | 10 | The report library's proof: four tiers, each a real PDF built from the same measured facts; a due calculation that |
| `test/activate.test.cjs` | 18 | Every claim the activation ramp makes, proved without a chain, a key or a terminal: the order, the preflights, the |
| `test/pages.test.cjs` | 13 | The page inventory and the enterprise page audit: every page must be defined by a real file, every requirement must |
| `test/telemetry.test.cjs` | 10 | The record's proof: it stores names and timings, never a value; it attributes a call only to a host that can use one |
| `test/callmeter.test.cjs` | 9 | The call meter's proof: it counts by host and stores nothing else (a URL with ?apikey=... never reaches calls.json or |
| `test/timeline.test.cjs` | 16 | The timeline is a claim about order, so every test here is an order test: the change-set sequence, the clock, and |
| `test/inbox.test.cjs` | 17 |  |
| `test/sentinel.test.cjs` | 16 | The sentinel proposes and never acts. These tests hold it to that: a review finds what was injected, the same line |
| `test/liqpolicy.test.cjs` | 13 | The contested-liquidation policy's proof: bounded parameters, the protocol's own close factor, a bid that never gives |
| `test/loops.test.cjs` | 8 | The loop registry's proof: every path it names is a real file, every gate is a real trigger moment, the audit finds |
| `test/loop.test.cjs` | 21 | The project loop, engine side (lib/loop.cjs, Agents.pollInstructions) and route side (the {loop:'event'} body of |
| `test/loginpolicy.test.cjs` | 14 | The door's proof: one email, one approved device, one session. These tests drive the decision function with every |
| `test/sources.test.cjs` | 13 | The registry's proof: every claim cites a source in the registry, every anchor exists and still carries its token, |
| `test/beat.test.cjs` | 13 | The heartbeat's proof (lib/beat.cjs): one pass writes one row with service, mode, pass, last block and time before |
| `test/backoff.test.cjs` | 6 | Change A of the daemon cuts: the retry loops back off instead of storming. Proves, on a fake clock: the backoff |
| `test/beatcadence.test.cjs` | 3 | Change B of the daemon cuts: the heartbeat row is written when the mode, the status, the version, the paused flag or |
| `test/seqheads.test.cjs` | 3 | Change C of the daemon cuts: the block number comes from Arbitrum's free sequencer feed while it speaks. newHeads (one |
| `test/solana.test.cjs` | 13 | Solana, read-only: a profit that clears its fees, a loss that does not, and a fetch that fails. Every number the scan |
| `test/reportflush.test.cjs` | 2 | A test file's results reach the runner even when the runner is busy as the file ends (test/isolate.cjs). |
| `test/study.test.cjs` | 10 | chronos study (lib/study.cjs): the historical arbitrage study through Etherscan API V2. Etherscan is played by |
| `test/walletbalances.test.cjs` | 5 | chronos balances (lib/walletbalances.cjs): addresses from your settings and keystores, ETH and main tokens on Arbitrum One, |
| `test/goapi.test.cjs` | 1 | go.sh's Termux:API warning: the app counts as installed when the env var is set OR a bounded battery read answers. |
| `test/mutatecheck.test.cjs` | 3 | The planted-bug check (2.10.2 cell V hardening, ported in 2.15.0): an escaped planted bug (its anchor gone, its bug |
| `test/compat2101.test.cjs` | 8 | 2.15.0 upgrade from 2.10.1 (the owner's phone H8S8): what it has must keep working, and where a meaning changed it |
| `test/uniswapx.test.cjs` | 21 | chronos uniswapx (lib/uniswapx.cjs): the V3 Dutch decay ported from UniswapX's own Foundry tests, cosigner and gas |
| `test/screen.test.cjs` | 10 | Multi-size screening (lib/screen.cjs + lib/scan.cjs): every route is screened at a few sizes over the ladder, |
| `test/sizes.test.cjs` | 4 | chronos study --sizes (lib/sizes.cjs): netExpected and netRealized by trade size from the receipts journal, never |
| `test/v4quote.test.cjs` | 12 | Uniswap V4 quote-only pools (lib/v4.cjs discoverQuoteOnly): found from the PoolManager's Initialize logs, read through |
| `test/cloudloop.test.cjs` | 7 | The cloud engine loop: the scheduled Supabase pass that keeps Chronos alive with every device off. These tests |
| `test/multichain.test.cjs` | 6 | Multichain read + quote (lib/multichain.cjs): every registered chain (Ethereum, Arbitrum One, Base, OP Mainnet) reads |
| `test/attach.test.cjs` | 4 | Attached arbitrage contract (lib/attach.cjs): only the arbitrage executor is attached; the Base address given with it |
| `test/livereport.test.cjs` | 9 | The live report's proof: one read-only shot returns heartbeat age, open positions, gas, mirror tag and gate status, |
| `test/burst.test.cjs` | 13 | The simulation-only flash-loan burst: 100 flash-loan attempts (each simulated by eth_call) on one route, no signing |
<!-- /GENERATED:tests -->

## Stand-ins and their real counterparts

The suite uses local stand-ins (a local chain, test contracts, fake Cloud KMS, sync, notification and webhook
endpoints) because it must prove behaviour the real systems cannot be made to produce on demand: a router that lies, a
pool that asks to be paid twice, a KMS key that is not HSM, a webhook that is down. A stand-in only prepares for the real
thing, so every one is paired with its real counterpart:

- `test/counterparts.json` lists every stand-in (test contracts, fixtures, fake servers and injected fetches, the local
  chain), the real system it stands in for, and the check in `lib/realcheck.cjs` that runs the same behaviour against
  that real system. `test/realcheck.test.cjs` fails if a stand-in is missing, an entry is stale, or a check is missing.
- `chronos verify-real` runs those checks on your device against Arbitrum One and your own services. It is read-only
  on chain. A check that cannot run where you are (no websocket url, KMS lives on the cloud engine) says why and is
  reported as *not run*, never as a pass.
- Contract v2's stand-ins are paired the same way in the contract project (`test/counterparts.json` there), and its
  real-protocol probe (`contracts/v2/ForkProbe.json`) runs inside `chronos verify-real` as one eth_call against the
  real Aave, Balancer, Uniswap, Sushi and Pancake contracts. Its profit checks make their own price gap inside the
  call, so they prove the machinery, not a market opportunity.

## What no test here can reach

The build environment cannot reach mainnet or your accounts, so these are verified by `chronos verify-real` on your
device (and on the cloud engine for KMS), not here:

- real Arbitrum One mainnet pools, quotes and gas;
- Google Cloud KMS signing with your HSM key;
- the deployed Firebase portal and live Supabase calls from your device;
- Android-specific behaviour (Termux lifecycle, storage paths).

The engine reports what it sees on mainnet to the portal, so these are observable once a device runs.

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · **Testing** · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

