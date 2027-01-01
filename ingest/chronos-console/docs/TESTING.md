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
**1523 tests in 214 files; 635 planted bugs in `test/mutate.cjs`.** Run `chronos test`; run the planted-bug check with `node test/mutate.cjs "$PWD"`.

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
| `test/vocabulary.test.cjs` | 13 | PURPOSE: Vocabulary.test module or file in chronos-console. |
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

