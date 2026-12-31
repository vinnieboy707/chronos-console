# COVERAGE_MAP.md — chronos-console

Generated from the tree at this commit (read 2026-12-31). Source directories: `ingest/chronos-console/{lib,bin,tui,server}`, `tooling/`, `scripts/`, `site/`.
Coverage rule: an export counts as covered when its name (or its module) appears in a test file under `ingest/chronos-console/test`, `tooling/test` or `.agents/test`; a name with no test reference is listed as GAP. A reference is a lead, not a proof of mutation strength.

## Summary

- Source files with exports: **264**
- Exported names: **1777**
- Names referenced in a test: **1391**
- Names with no test reference (GAP): **386**
- Source files not named by any test: **27**
- Test files scanned: **224**

## Services, workflows, schemas and app entry points

| Kind | Entry point | Covering test files (lead) |
| --- | --- | --- |
| App entry: CLI | `ingest/chronos-console/bin/chronos.cjs` | `ingest/chronos-console/test/crashguard.test.cjs`, `ingest/chronos-console/test/engine-service.test.cjs`, `ingest/chronos-console/test/pages.test.cjs`, `ingest/chronos-console/test/timeline.test.cjs`, `ingest/chronos-console/test/update_base.test.cjs`, `ingest/chronos-console/test/update_reason.test.cjs` |
| App entry: server functions | `ingest/chronos-console/server/functions/` | `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/edge_signed.test.cjs`, `ingest/chronos-console/test/loop.test.cjs`, `ingest/chronos-console/test/server.test.cjs`, `ingest/chronos-console/test/syncbatch.test.cjs`, `tooling/test/project-loop-steps.pg.test.mjs` |
| DB schema | `ingest/chronos-console/server/schema.sql` | `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/emailreport.test.cjs`, `ingest/chronos-console/test/realcheck.test.cjs`, `ingest/chronos-console/test/server.test.cjs`, `ingest/chronos-console/test/serverdeployed.test.cjs` |
| DB migrations | `ingest/chronos-console/server/migrations/` | `ingest/chronos-console/test/cloudloop.test.cjs`, `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/loginpolicy.test.cjs`, `ingest/chronos-console/test/loop.test.cjs`, `ingest/chronos-console/test/loopdeploy.test.cjs`, `ingest/chronos-console/test/server.test.cjs` |
| CI workflow | `.github/workflows/gate.yml` | `ingest/chronos-console/test/github.test.cjs` |
| Web page | `site/index.html` | `ingest/chronos-console/test/centerapp.test.cjs`, `ingest/chronos-console/test/packkit.test.cjs`, `ingest/chronos-console/test/pages.test.cjs`, `ingest/chronos-console/test/server.test.cjs`, `tooling/test/standards-gates.test.cjs` |
| Deploy artifact | `deploy/` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/centerapp.test.cjs`, `ingest/chronos-console/test/keystore.test.cjs`, `ingest/chronos-console/test/loopdeploy.test.cjs`, `ingest/chronos-console/test/packkit.test.cjs`, `tooling/test/project-loop-steps.pg.test.mjs` |
| Package scripts | `package.json` | `tooling/test/verify-gate.test.cjs` |
| Shared skills rules | `docs/skills/rule-tests.json` | `ingest/chronos-console/test/rule-tests.test.cjs`, `tooling/test/tooling-coverage.test.cjs` |
| Policy file | `POLICIES.md` | `ingest/chronos-console/test/openwork.test.cjs`, `ingest/chronos-console/test/pack-exclusions.test.cjs`, `ingest/chronos-console/test/plan.test.cjs`, `ingest/chronos-console/test/releasegate.test.cjs`, `ingest/chronos-console/test/strict.test.cjs`, `ingest/chronos-console/test/t0proof.test.cjs` |
| Vocabulary file | `VOCABULARY.md` | `ingest/chronos-console/test/definitions.test.cjs`, `tooling/test/conformance.test.cjs`, `tooling/test/tooling-coverage.test.cjs` |

## Exported functions and constants (by file)

| File | Exports | Covered by name | Gap | Covering test files |
| --- | --- | --- | --- | --- |
| `ingest/chronos-console/lib/accuracy.cjs` | 7 | 4 | `Reading`, `findRoot`, `PARAMS` | `ingest/chronos-console/test/rule-r8.test.cjs` |
| `ingest/chronos-console/lib/actions.cjs` | 4 | 2 | `scriptsUploadingEnv`, `findSuspects` | `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/console.test.cjs` +72 |
| `ingest/chronos-console/lib/activate.cjs` | 10 | 8 | `defaultContext`, `KIND` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +146 |
| `ingest/chronos-console/lib/addr.cjs` | 4 | 4 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs` +105 |
| `ingest/chronos-console/lib/agentllm.cjs` | 4 | 1 | `createActionAgent`, `SYSTEM`, `ACT_SYSTEM` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/strict.test.cjs` |
| `ingest/chronos-console/lib/agentmodel.cjs` | 4 | 4 | — | `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autoupdate.test.cjs` +60 |
| `ingest/chronos-console/lib/agents.cjs` | 7 | 5 | `APPLIABLE`, `DECISIONS_POLL_SEC` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/genie_chat.test.cjs`, `ingest/chronos-console/test/keyagent.test.cjs` +9 |
| `ingest/chronos-console/lib/allowwatch.cjs` | 6 | 5 | `READ_ABI` | `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/autoseal.test.cjs`, `ingest/chronos-console/test/beat.test.cjs` +80 |
| `ingest/chronos-console/lib/apipace.cjs` | 3 | 3 | — | `ingest/chronos-console/test/apipace.test.cjs`, `ingest/chronos-console/test/chain.test.cjs`, `ingest/chronos-console/test/components.test.cjs`, `ingest/chronos-console/test/explorers.test.cjs` +2 |
| `ingest/chronos-console/lib/artifactsrc.cjs` | 2 | 2 | — | `ingest/chronos-console/test/contractv3.test.cjs`, `ingest/chronos-console/test/contractv33static.test.cjs` |
| `ingest/chronos-console/lib/assist.cjs` | 7 | 5 | `gather`, `GUIDE` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/foresight.test.cjs`, `ingest/chronos-console/test/resolver.test.cjs`, `ingest/chronos-console/test/wiring.test.cjs` +64 |
| `ingest/chronos-console/lib/attach.cjs` | 7 | 6 | `liquidatorShape` | `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/autoupdate.test.cjs`, `ingest/chronos-console/test/oldblocks.test.cjs`, `ingest/chronos-console/test/blockwatch.test.cjs` +4 |
| `ingest/chronos-console/lib/audit.cjs` | 6 | 6 | — | `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/company.test.cjs` +28 |
| `ingest/chronos-console/lib/autopilot.cjs` | 3 | 0 | `runAutopilot`, `importKeys`, `DRIVE_SHARED` | `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/crashguard.test.cjs`, `ingest/chronos-console/test/venues.test.cjs` |
| `ingest/chronos-console/lib/autoseal.cjs` | 6 | 4 | `LOCK`, `IDLE_DEFAULT_SEC` | `ingest/chronos-console/test/autoseal.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +114 |
| `ingest/chronos-console/lib/autoupdate.cjs` | 3 | 3 | — | `ingest/chronos-console/test/autoupdate.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/callmeter.test.cjs`, `ingest/chronos-console/test/capability.test.cjs` +32 |
| `ingest/chronos-console/lib/backoff.cjs` | 5 | 4 | `JITTER` | `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/blockwatch.test.cjs` +42 |
| `ingest/chronos-console/lib/balances.cjs` | 3 | 3 | — | `ingest/chronos-console/test/chain.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/contractv3.test.cjs`, `ingest/chronos-console/test/execution.test.cjs` +10 |
| `ingest/chronos-console/lib/basis.cjs` | 10 | 9 | `FLAT_BPS` | `ingest/chronos-console/test/basis.test.cjs`, `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/constants.test.cjs`, `ingest/chronos-console/test/envprofile.test.cjs` +124 |
| `ingest/chronos-console/lib/batch.cjs` | 5 | 4 | `SPLIT_MAX` | `ingest/chronos-console/test/apipace.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/batch.test.cjs`, `ingest/chronos-console/test/callmeter.test.cjs` +27 |
| `ingest/chronos-console/lib/beat.cjs` | 18 | 14 | `WATCHDOG_STALE_MIN`, `BLOCK_BUCKET`, `isLive`, `DEFAULT_PROJECT` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs` +108 |
| `ingest/chronos-console/lib/blockfeed.cjs` | 8 | 5 | `WSS_KEYS`, `SWAP_TOPICS`, `SYNC_TOPIC` | `ingest/chronos-console/test/blockfeed-resilience.test.cjs`, `ingest/chronos-console/test/blockfeed.test.cjs`, `ingest/chronos-console/test/highrisk4.test.cjs`, `ingest/chronos-console/test/poolstate.test.cjs` +4 |
| `ingest/chronos-console/lib/blockscout.cjs` | 6 | 5 | `CHAIN_HOSTS` | `ingest/chronos-console/test/apipace.test.cjs`, `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/components.test.cjs`, `ingest/chronos-console/test/daycap.test.cjs` +32 |
| `ingest/chronos-console/lib/blockwatch.cjs` | 3 | 2 | `isRateLimit` | `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/frontier.test.cjs`, `ingest/chronos-console/test/insights.test.cjs`, `ingest/chronos-console/test/multiwatch.test.cjs` |
| `ingest/chronos-console/lib/build.cjs` | 5 | 5 | — | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/burst.test.cjs`, `ingest/chronos-console/test/capability.test.cjs` +107 |
| `ingest/chronos-console/lib/burst.cjs` | 19 | 11 | `FEE`, `RPC_URLS`, `USAGE`, `forbidSigning`, `loadVenues`, `legFor`, `makeTransport`, `runLive` | `ingest/chronos-console/test/apipace.test.cjs`, `ingest/chronos-console/test/burst.test.cjs`, `ingest/chronos-console/test/chain.test.cjs`, `ingest/chronos-console/test/decisionpush.test.cjs` +78 |
| `ingest/chronos-console/lib/cadence.cjs` | 10 | 7 | `KINDS`, `LABEL`, `LONG_MS` | `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/cadence.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +179 |
| `ingest/chronos-console/lib/callmeter.cjs` | 15 | 12 | `MARK`, `MINUTE_MS`, `HOUR_MIN` | `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/callmeter.test.cjs`, `ingest/chronos-console/test/decisionpush.test.cjs` +180 |
| `ingest/chronos-console/lib/capabilities.cjs` | 2 | 1 | `CAPS` | `ingest/chronos-console/test/oldblocks.test.cjs`, `ingest/chronos-console/test/roster.test.cjs`, `ingest/chronos-console/test/setup.test.cjs`, `ingest/chronos-console/test/agents.test.cjs` +5 |
| `ingest/chronos-console/lib/capability.cjs` | 4 | 3 | `SOURCE_LENDER` | `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/vocabulary.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs` +69 |
| `ingest/chronos-console/lib/catalog.cjs` | 5 | 4 | `SIGNING_KEYS` | `ingest/chronos-console/test/components.test.cjs`, `ingest/chronos-console/test/dataapis.test.cjs`, `ingest/chronos-console/test/docs.test.cjs`, `ingest/chronos-console/test/envkeys.test.cjs` +16 |
| `ingest/chronos-console/lib/center.cjs` | 12 | 12 | — | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/centerapp.test.cjs`, `ingest/chronos-console/test/cloudloop.test.cjs`, `ingest/chronos-console/test/pages.test.cjs` +82 |
| `ingest/chronos-console/lib/centerlive.cjs` | 1 | 1 | — | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/cloudloop.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/blockwatch.test.cjs` +5 |
| `ingest/chronos-console/lib/centerserver.cjs` | 3 | 3 | — | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs` +29 |
| `ingest/chronos-console/lib/chain.cjs` | 13 | 12 | `AAVE_PROVIDER_ARB` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs` +113 |
| `ingest/chronos-console/lib/chainsignals.cjs` | 12 | 8 | `INDICATORS`, `MIN_SAMPLES`, `shapeKey`, `SHAPES_FILE` | `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/reports2.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs` +78 |
| `ingest/chronos-console/lib/cloudpack.cjs` | 3 | 1 | `exportSettings`, `NEVER` | `ingest/chronos-console/test/deploy.test.cjs`, `ingest/chronos-console/test/gcpguard.test.cjs` |
| `ingest/chronos-console/lib/company.cjs` | 8 | 7 | `VP_SETTINGS` | `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/emailreport.test.cjs`, `ingest/chronos-console/test/genie.test.cjs`, `ingest/chronos-console/test/genie_chat.test.cjs` +39 |
| `ingest/chronos-console/lib/components.cjs` | 9 | 9 | — | `ingest/chronos-console/test/components.test.cjs`, `ingest/chronos-console/test/explorers.test.cjs`, `ingest/chronos-console/test/multichain.test.cjs`, `ingest/chronos-console/test/reports5.test.cjs` +54 |
| `ingest/chronos-console/lib/config.cjs` | 9 | 4 | `applyAliases`, `resolveEnvKey`, `ENV_ALIASES`, `RPC_KEYS`, `REQUIRED_LISTS` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/console.test.cjs` +25 |
| `ingest/chronos-console/lib/contractinfo.cjs` | 7 | 7 | — | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/contractv3.test.cjs`, `ingest/chronos-console/test/cycles.test.cjs` +130 |
| `ingest/chronos-console/lib/costbreak.cjs` | 4 | 3 | `BPS` | `ingest/chronos-console/test/costbreak.test.cjs`, `ingest/chronos-console/test/ranking.test.cjs` |
| `ingest/chronos-console/lib/cubudget.cjs` | 4 | 3 | `MONTH_MS` | `ingest/chronos-console/test/cubudget.test.cjs`, `ingest/chronos-console/test/fastgate.test.cjs`, `ingest/chronos-console/test/highrisk4.test.cjs` |
| `ingest/chronos-console/lib/cycles.cjs` | 14 | 11 | `rotations`, `loopKey`, `pairPrices` | `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/cycles.test.cjs`, `ingest/chronos-console/test/emailreport.test.cjs` +62 |
| `ingest/chronos-console/lib/daemon.cjs` | 9 | 7 | `runDaemon`, `EXIT_RESTART` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/autoupdate.test.cjs` +28 |
| `ingest/chronos-console/lib/daycap.cjs` | 7 | 6 | `rowFor` | `ingest/chronos-console/test/daycap.test.cjs`, `ingest/chronos-console/test/explorers.test.cjs`, `ingest/chronos-console/test/study.test.cjs`, `ingest/chronos-console/test/uniswapx.test.cjs` +29 |
| `ingest/chronos-console/lib/deploy.cjs` | 24 | 24 | — | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs` +111 |
| `ingest/chronos-console/lib/device.cjs` | 17 | 15 | `BASE`, `KEYFILE` | `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autoupdate.test.cjs`, `ingest/chronos-console/test/beat.test.cjs` +179 |
| `ingest/chronos-console/lib/direction.cjs` | 5 | 5 | — | `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/cycles.test.cjs`, `ingest/chronos-console/test/dexquotes.test.cjs`, `ingest/chronos-console/test/engine.test.cjs` +70 |
| `ingest/chronos-console/lib/docs.cjs` | 20 | 18 | `envExample`, `ENV_EXAMPLE` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/blockfeed-resilience.test.cjs`, `ingest/chronos-console/test/dataapis.test.cjs`, `ingest/chronos-console/test/definitions.test.cjs` +152 |
| `ingest/chronos-console/lib/drivepull.cjs` | 6 | 4 | `remoteReady`, `COMMON` | `ingest/chronos-console/test/drivepull.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/cadence.test.cjs`, `ingest/chronos-console/test/console.test.cjs` +4 |
| `ingest/chronos-console/lib/dydx.cjs` | 3 | 2 | `INDEXER` | `ingest/chronos-console/test/basis.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs` +28 |
| `ingest/chronos-console/lib/emailreport.cjs` | 3 | 3 | — | `ingest/chronos-console/test/emailreport.test.cjs`, `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/basis.test.cjs`, `ingest/chronos-console/test/capability.test.cjs` +43 |
| `ingest/chronos-console/lib/encode.cjs` | 13 | 12 | `ARBITRUM` | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/basis.test.cjs` +120 |
| `ingest/chronos-console/lib/engine.cjs` | 13 | 11 | `BPS`, `evaluateCycle` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +98 |
| `ingest/chronos-console/lib/envfile.cjs` | 7 | 6 | `checkValue` | `ingest/chronos-console/test/reports3.test.cjs`, `ingest/chronos-console/test/setup.test.cjs`, `ingest/chronos-console/test/wiring.test.cjs`, `ingest/chronos-console/test/activate.test.cjs` +120 |
| `ingest/chronos-console/lib/envkeys.cjs` | 1 | 1 | — | `ingest/chronos-console/test/envkeys.test.cjs`, `ingest/chronos-console/test/gcpguard.test.cjs` |
| `ingest/chronos-console/lib/envprofile.cjs` | 7 | 7 | — | `ingest/chronos-console/test/envprofile.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs` +121 |
| `ingest/chronos-console/lib/etherscan.cjs` | 4 | 1 | `ATTRIBUTION_TEXT`, `ATTRIBUTION_URL`, `ATTRIBUTION_HTML` | `ingest/chronos-console/test/apipace.test.cjs`, `ingest/chronos-console/test/callmeter.test.cjs`, `ingest/chronos-console/test/components.test.cjs`, `ingest/chronos-console/test/dataapis.test.cjs` +14 |
| `ingest/chronos-console/lib/execpolicy.cjs` | 2 | 2 | — | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/docs.test.cjs` +10 |
| `ingest/chronos-console/lib/executor.cjs` | 2 | 2 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/attach.test.cjs` +41 |
| `ingest/chronos-console/lib/executoraddr.cjs` | 2 | 2 | — | `ingest/chronos-console/test/executoraddr.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs` +44 |
| `ingest/chronos-console/lib/explorers.cjs` | 10 | 8 | `SOLANA`, `SOLANA_PUBLIC` | `ingest/chronos-console/test/explorers.test.cjs`, `ingest/chronos-console/test/witness.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs` +38 |
| `ingest/chronos-console/lib/fan.cjs` | 6 | 3 | `billsOverage`, `SEQUENCER_RPC`, `DEFAULT_TIMEOUT_MS` | `ingest/chronos-console/test/fan.test.cjs`, `tooling/test/burst-chaos.test.cjs`, `ingest/chronos-console/test/constants.test.cjs` |
| `ingest/chronos-console/lib/fastgate.cjs` | 7 | 7 | — | `ingest/chronos-console/test/fastgate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/attach.test.cjs` +40 |
| `ingest/chronos-console/lib/fixers.cjs` | 2 | 1 | `quarantineSuspects` | `ingest/chronos-console/test/setup.test.cjs` |
| `ingest/chronos-console/lib/foresight.cjs` | 16 | 12 | `PARAMS`, `CONNECTIONS`, `SKILLS`, `SAME_RULES` | `ingest/chronos-console/test/foresight.test.cjs`, `ingest/chronos-console/test/reports4.test.cjs`, `ingest/chronos-console/test/roster.test.cjs`, `ingest/chronos-console/test/vocabulary.test.cjs` +24 |
| `ingest/chronos-console/lib/frontier.cjs` | 10 | 10 | — | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/frontier.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +137 |
| `ingest/chronos-console/lib/gas.cjs` | 6 | 1 | `MARGIN`, `MIN_SAMPLES`, `TARGET_SENDS`, `LOW_SENDS`, `SPIKE` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/burst.test.cjs` +75 |
| `ingest/chronos-console/lib/gatecache.cjs` | 7 | 7 | — | `ingest/chronos-console/test/gatecache.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/apipace.test.cjs` +90 |
| `ingest/chronos-console/lib/gates.cjs` | 5 | 4 | `BPS` | `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/gates.test.cjs`, `ingest/chronos-console/test/liquidations.test.cjs`, `ingest/chronos-console/test/roster.test.cjs` +1 |
| `ingest/chronos-console/lib/genie.cjs` | 8 | 7 | `engineFromState` | `ingest/chronos-console/test/genie.test.cjs`, `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/genie_chat.test.cjs`, `ingest/chronos-console/test/realcheck.test.cjs` +80 |
| `ingest/chronos-console/lib/geniechat.cjs` | 6 | 5 | `PERSONA` | `ingest/chronos-console/test/genie_chat.test.cjs`, `ingest/chronos-console/test/reports4.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +77 |
| `ingest/chronos-console/lib/genieemail.cjs` | 3 | 3 | — | `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/genie_chat.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs` +114 |
| `ingest/chronos-console/lib/geniehistory.cjs` | 11 | 11 | — | `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs` +190 |
| `ingest/chronos-console/lib/genievoice.cjs` | 6 | 4 | `ACCENTS`, `SEXES` | `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +63 |
| `ingest/chronos-console/lib/grants.cjs` | 9 | 9 | — | `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/loginpolicy.test.cjs`, `ingest/chronos-console/test/realcheck.test.cjs`, `ingest/chronos-console/test/server.test.cjs` +126 |
| `ingest/chronos-console/lib/guide.cjs` | 10 | 9 | `URLS` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/guide.test.cjs`, `ingest/chronos-console/test/guideprogress.test.cjs`, `ingest/chronos-console/test/resolver.test.cjs` +170 |
| `ingest/chronos-console/lib/handoff.cjs` | 3 | 3 | — | `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/handoff.test.cjs`, `ingest/chronos-console/test/handoffreport.test.cjs` +123 |
| `ingest/chronos-console/lib/handoffreport.cjs` | 5 | 5 | — | `ingest/chronos-console/test/handoffreport.test.cjs`, `ingest/chronos-console/test/highrisk3.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +119 |
| `ingest/chronos-console/lib/health.cjs` | 2 | 2 | — | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/blockfeed-resilience.test.cjs`, `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/console.test.cjs` +36 |
| `ingest/chronos-console/lib/history.cjs` | 3 | 2 | `keyFor` | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/engine-service.test.cjs`, `ingest/chronos-console/test/genie_brain.test.cjs` +31 |
| `ingest/chronos-console/lib/hive.cjs` | 6 | 5 | `AI_KEYS` | `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/autoupdate.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/device.test.cjs` +132 |
| `ingest/chronos-console/lib/hookurl.cjs` | 5 | 5 | — | `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/server.test.cjs`, `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/realized.test.cjs` +2 |
| `ingest/chronos-console/lib/importer.cjs` | 3 | 2 | `DRIVE_HINT` | `ingest/chronos-console/test/keys.test.cjs`, `ingest/chronos-console/test/setup.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/assist.test.cjs` +66 |
| `ingest/chronos-console/lib/inbox.cjs` | 9 | 7 | `PROJECT_REF`, `SQL_EDITOR` | `ingest/chronos-console/test/github.test.cjs`, `ingest/chronos-console/test/inbox.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs` +86 |
| `ingest/chronos-console/lib/indicators.cjs` | 10 | 10 | — | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/chain.test.cjs`, `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/company.test.cjs` +69 |
| `ingest/chronos-console/lib/insights.cjs` | 5 | 5 | — | `ingest/chronos-console/test/bundle_functions.test.cjs`, `ingest/chronos-console/test/cycles.test.cjs`, `ingest/chronos-console/test/edge_signed.test.cjs`, `ingest/chronos-console/test/insights.test.cjs` +10 |
| `ingest/chronos-console/lib/installcheck.cjs` | 1 | 1 | — | `ingest/chronos-console/test/releasegate.test.cjs` |
| `ingest/chronos-console/lib/integrity.cjs` | 11 | 10 | `sealedAndClean` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +123 |
| `ingest/chronos-console/lib/journal.cjs` | 15 | 11 | `appendMany`, `KINDS`, `LOCK_STALE_MS`, `LOCK_WAIT_MS` | `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/journal.test.cjs`, `ingest/chronos-console/test/journallock.test.cjs` +188 |
| `ingest/chronos-console/lib/keyagent.cjs` | 15 | 13 | `DEFAULT_MAX_TX_WEI`, `MAX_PER_MIN` | `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/keyagent.test.cjs`, `ingest/chronos-console/test/rule-tests.test.cjs`, `ingest/chronos-console/test/socketPath.test.cjs` +175 |
| `ingest/chronos-console/lib/keystore.cjs` | 13 | 9 | `passOk`, `dirOf`, `MAGIC`, `MIN_PASS` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/executoraddr.test.cjs`, `ingest/chronos-console/test/genie.test.cjs` +56 |
| `ingest/chronos-console/lib/kms.cjs` | 4 | 4 | — | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/execution.test.cjs`, `ingest/chronos-console/test/executoraddr.test.cjs` +29 |
| `ingest/chronos-console/lib/knowledge.cjs` | 9 | 6 | `Archive`, `scrub`, `SECRET_NAME` | `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/drivepull.test.cjs`, `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/monitor.test.cjs` +55 |
| `ingest/chronos-console/lib/latency.cjs` | 13 | 8 | `PUBLIC_RPC`, `FEED_URL`, `NODE_KEYS`, `domainOf`, `frameInfo` | `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/latency.test.cjs`, `ingest/chronos-console/test/seqfeed.test.cjs` +86 |
| `ingest/chronos-console/lib/lenders.cjs` | 14 | 9 | `RANK`, `POOL_LENDER_VENUES`, `PAIR_LENDER_VENUES`, `canLend`, `poolsToRead` | `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/contractv33static.test.cjs`, `ingest/chronos-console/test/deploy.test.cjs` +60 |
| `ingest/chronos-console/lib/liqpolicy.cjs` | 12 | 11 | `CEILING` | `ingest/chronos-console/test/constants.test.cjs`, `ingest/chronos-console/test/liqpolicy.test.cjs`, `ingest/chronos-console/test/loops.test.cjs`, `ingest/chronos-console/test/activate.test.cjs` +144 |
| `ingest/chronos-console/lib/liquidations.cjs` | 11 | 10 | `GATES` | `ingest/chronos-console/test/daycap.test.cjs`, `ingest/chronos-console/test/liquidations.test.cjs`, `ingest/chronos-console/test/sources.test.cjs`, `ingest/chronos-console/test/activate.test.cjs` +128 |
| `ingest/chronos-console/lib/live.cjs` | 27 | 22 | `ALLOWLOG_EVERY_MS`, `BENCH_FILE`, `VENUES_FILE`, `BALANCER_VAULT`, `UNI_V4` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs` +151 |
| `ingest/chronos-console/lib/livePriceGate.cjs` | 14 | 11 | `decodeRound`, `decodeString`, `twapPrice` | `ingest/chronos-console/test/livepricegate.real.test.cjs`, `ingest/chronos-console/test/livepricegate.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/attach.test.cjs` +85 |
| `ingest/chronos-console/lib/livereport.cjs` | 6 | 2 | `gateFor`, `cmpVersion`, `ENGINE_SERVICE`, `FRESH_SEC` | `ingest/chronos-console/test/livereport.test.cjs`, `ingest/chronos-console/test/engine-service.test.cjs`, `ingest/chronos-console/test/genie.test.cjs`, `ingest/chronos-console/test/genie_brain.test.cjs` +2 |
| `ingest/chronos-console/lib/livestate.cjs` | 5 | 5 | — | `ingest/chronos-console/test/engine-service.test.cjs`, `ingest/chronos-console/test/genie.test.cjs`, `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/activate.test.cjs` +138 |
| `ingest/chronos-console/lib/llm.cjs` | 6 | 1 | `jsonOf`, `OR_KEYS`, `ANTHROPIC_MODEL`, `OPENAI_MODEL`, `GEMINI_MODEL` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/callmeter.test.cjs` +7 |
| `ingest/chronos-console/lib/loginpolicy.cjs` | 12 | 9 | `PROJECT_REF`, `OWNER_EMAIL_KEY`, `SESSION_DAYS` | `ingest/chronos-console/test/loginpolicy.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +94 |
| `ingest/chronos-console/lib/logs.cjs` | 6 | 6 | — | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/blockfeed-resilience.test.cjs`, `ingest/chronos-console/test/blockfeed.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +46 |
| `ingest/chronos-console/lib/logwatch.cjs` | 4 | 3 | `RUN_MS` | `ingest/chronos-console/test/logwatch.test.cjs`, `ingest/chronos-console/test/timeline.test.cjs`, `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/console.test.cjs` +4 |
| `ingest/chronos-console/lib/loop.cjs` | 6 | 6 | — | `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/beat.test.cjs` +31 |
| `ingest/chronos-console/lib/loops.cjs` | 5 | 5 | — | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/loops.test.cjs`, `ingest/chronos-console/test/sentinel.test.cjs` +103 |
| `ingest/chronos-console/lib/milestones.cjs` | 11 | 11 | — | `ingest/chronos-console/test/emailreport.test.cjs`, `ingest/chronos-console/test/milestones.test.cjs`, `ingest/chronos-console/test/reports.test.cjs`, `ingest/chronos-console/test/vocabulary.test.cjs` +111 |
| `ingest/chronos-console/lib/mind.cjs` | 6 | 3 | `HALF_LIFE`, `PER_TASK`, `KEEP_DONE` | `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/highrisk4.test.cjs`, `ingest/chronos-console/test/milestones.test.cjs`, `ingest/chronos-console/test/vpbrain.test.cjs` +3 |
| `ingest/chronos-console/lib/mirror.cjs` | 4 | 4 | — | `ingest/chronos-console/test/livereport.test.cjs`, `ingest/chronos-console/test/loop.test.cjs`, `ingest/chronos-console/test/mirror.test.cjs`, `tooling/test/standards-gates.test.cjs` +66 |
| `ingest/chronos-console/lib/mode.cjs` | 5 | 5 | — | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs` +87 |
| `ingest/chronos-console/lib/money.cjs` | 5 | 3 | `fmt$`, `phoneStatus` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/chain.test.cjs` +52 |
| `ingest/chronos-console/lib/moneypolicy.cjs` | 4 | 4 | — | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/capability.test.cjs` +34 |
| `ingest/chronos-console/lib/monitor.cjs` | 6 | 6 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/monitor.test.cjs`, `ingest/chronos-console/test/termuxcheck.test.cjs`, `ingest/chronos-console/test/timeline.test.cjs` +62 |
| `ingest/chronos-console/lib/multichain.cjs` | 10 | 6 | `attemptChain`, `quoteAt`, `QUOTE_ABI`, `QUOTE_FEE` | `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/multichain.test.cjs`, `ingest/chronos-console/test/callmeter.test.cjs`, `ingest/chronos-console/test/components.test.cjs` +3 |
| `ingest/chronos-console/lib/multiwatch.cjs` | 14 | 6 | `HOSTS`, `POLL_MS`, `rpcRequest`, `budgetedRpc`, `discoverChain`, `makeFreshRead`, `makeHeadRead`, `compactBudget` | `ingest/chronos-console/test/multiwatch.test.cjs`, `ingest/chronos-console/test/dexquotes.test.cjs`, `ingest/chronos-console/test/liquidations.test.cjs` |
| `ingest/chronos-console/lib/narrate.cjs` | 8 | 5 | `writeCursor`, `catchUp`, `cursorOf` | `ingest/chronos-console/test/narrate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/callmeter.test.cjs`, `ingest/chronos-console/test/capability.test.cjs` +37 |
| `ingest/chronos-console/lib/networks.cjs` | 11 | 11 | — | `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/components.test.cjs`, `ingest/chronos-console/test/liquidations.test.cjs` +130 |
| `ingest/chronos-console/lib/nodepool.cjs` | 1 | 1 | — | `ingest/chronos-console/test/providers.test.cjs` |
| `ingest/chronos-console/lib/notify.cjs` | 3 | 2 | `STATUS_ID` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/autoupdate.test.cjs` +7 |
| `ingest/chronos-console/lib/oldblocks.cjs` | 8 | 7 | `SELECTORS` | `ingest/chronos-console/test/oldblocks.test.cjs`, `ingest/chronos-console/test/blockfeed-resilience.test.cjs`, `ingest/chronos-console/test/burst.test.cjs`, `ingest/chronos-console/test/cadence.test.cjs` +30 |
| `ingest/chronos-console/lib/oneinch.cjs` | 11 | 8 | `BASE`, `STATE`, `DEFAULT_EVERY_MIN` | `ingest/chronos-console/test/oneinch.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/apipace.test.cjs` +144 |
| `ingest/chronos-console/lib/pages.cjs` | 16 | 12 | `allPages`, `centerViews`, `sitePages`, `tuiScreens` | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/pages.test.cjs`, `ingest/chronos-console/test/pdfdoc.test.cjs`, `ingest/chronos-console/test/reporttiers.test.cjs` +131 |
| `ingest/chronos-console/lib/payout.cjs` | 5 | 5 | — | `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/docs.test.cjs`, `ingest/chronos-console/test/execution.test.cjs` +71 |
| `ingest/chronos-console/lib/pdfdoc.cjs` | 11 | 8 | `CONTENT_W`, `W_REG`, `W_BOLD` | `ingest/chronos-console/test/pdfdoc.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/autoseal.test.cjs` +92 |
| `ingest/chronos-console/lib/pgabid.cjs` | 10 | 6 | `BLOCKS`, `MAX_STALE_BLOCKS`, `DEF_PERCENTILE`, `usdCoveringWei` | `ingest/chronos-console/test/pgabid.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/chain.test.cjs` +11 |
| `ingest/chronos-console/lib/phone.cjs` | 5 | 4 | `realDeps` | `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/autoupdate.test.cjs` +33 |
| `ingest/chronos-console/lib/policies.cjs` | 3 | 3 | — | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/components.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/envkeys.test.cjs` +13 |
| `ingest/chronos-console/lib/poolstate.cjs` | 7 | 6 | `marketsKey` | `ingest/chronos-console/test/poolstate.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/blockwatch.test.cjs` +31 |
| `ingest/chronos-console/lib/profit.cjs` | 2 | 2 | — | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/assist.test.cjs` +50 |
| `ingest/chronos-console/lib/provenance.cjs` | 8 | 6 | `firstDifference`, `splitMetadata` | `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/livepricegate.real.test.cjs`, `ingest/chronos-console/test/livepricegate.test.cjs`, `ingest/chronos-console/test/provenance.test.cjs` +87 |
| `ingest/chronos-console/lib/providers.cjs` | 22 | 19 | `KEY_URLS`, `GETBLOCK_REGIONS`, `BLOCKS_PER_DAY` | `ingest/chronos-console/test/components.test.cjs`, `ingest/chronos-console/test/daycap.test.cjs`, `ingest/chronos-console/test/github.test.cjs`, `ingest/chronos-console/test/providers-doc.test.cjs` +84 |
| `ingest/chronos-console/lib/racetel.cjs` | 5 | 5 | — | `ingest/chronos-console/test/execbackground.test.cjs`, `ingest/chronos-console/test/execution.test.cjs`, `ingest/chronos-console/test/racetel.test.cjs`, `ingest/chronos-console/test/activate.test.cjs` +136 |
| `ingest/chronos-console/lib/ratebudget.cjs` | 11 | 5 | `usableReason`, `resolveStateFile`, `DEFAULT_FILE`, `DEFAULT_STATE_FILE`, `STATE_SCHEMA`, `ptTime` | `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/multiwatch.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +11 |
| `ingest/chronos-console/lib/rawtx.cjs` | 6 | 4 | `rlpDecode`, `toBytes` | `ingest/chronos-console/test/seqsubmit.test.cjs`, `ingest/chronos-console/test/contractv3.test.cjs`, `ingest/chronos-console/test/contractv33static.test.cjs`, `ingest/chronos-console/test/execution.test.cjs` +7 |
| `ingest/chronos-console/lib/realcheck.cjs` | 7 | 5 | `PORTAL_TABLES`, `PORTAL_KEY` | `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/contractv33static.test.cjs`, `ingest/chronos-console/test/handoff.test.cjs`, `ingest/chronos-console/test/liquidatorv2.test.cjs` +21 |
| `ingest/chronos-console/lib/realized.cjs` | 6 | 6 | — | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/emailreport.test.cjs` +18 |
| `ingest/chronos-console/lib/recall.cjs` | 13 | 11 | `LOCAL`, `CHUNK` | `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +157 |
| `ingest/chronos-console/lib/record.cjs` | 1 | 1 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +77 |
| `ingest/chronos-console/lib/registryfix.cjs` | 6 | 6 | — | `ingest/chronos-console/test/registryfix.test.cjs`, `ingest/chronos-console/test/registryfix_e2e.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs` +49 |
| `ingest/chronos-console/lib/rehearse.cjs` | 20 | 17 | `ARCHIVE`, `NEVER`, `TOOLS` | `ingest/chronos-console/test/highrisk2.test.cjs`, `ingest/chronos-console/test/highrisk4.test.cjs`, `ingest/chronos-console/test/narrate.test.cjs`, `ingest/chronos-console/test/rehearse.test.cjs` +171 |
| `ingest/chronos-console/lib/relay.cjs` | 8 | 7 | `PUBLISH_EVERY_MS` | `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/loopdeploy.test.cjs`, `ingest/chronos-console/test/poolstate.test.cjs`, `ingest/chronos-console/test/realcheck.test.cjs` +5 |
| `ingest/chronos-console/lib/releasebranch.cjs` | 6 | 3 | `locate`, `ALLOWED`, `REFS` | `ingest/chronos-console/test/releasegate.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +95 |
| `ingest/chronos-console/lib/releasegate.cjs` | 5 | 4 | `recordDeployed` | `ingest/chronos-console/test/definitions.test.cjs`, `ingest/chronos-console/test/enterprise.test.cjs`, `ingest/chronos-console/test/hardcodedprices.test.cjs`, `ingest/chronos-console/test/loopdeploy.test.cjs` +82 |
| `ingest/chronos-console/lib/remedy.cjs` | 10 | 8 | `reinitAt`, `readStarts` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/wiring.test.cjs`, `ingest/chronos-console/test/crashguard.test.cjs` +1 |
| `ingest/chronos-console/lib/reporttiers.cjs` | 11 | 11 | — | `ingest/chronos-console/test/loops.test.cjs`, `ingest/chronos-console/test/reporttiers.test.cjs`, `ingest/chronos-console/test/timeline.test.cjs`, `ingest/chronos-console/test/activate.test.cjs` +93 |
| `ingest/chronos-console/lib/research.cjs` | 10 | 9 | `flashEvents` | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/cycles.test.cjs` +156 |
| `ingest/chronos-console/lib/resolver.cjs` | 6 | 5 | `TRIPS` | `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/providers.test.cjs`, `ingest/chronos-console/test/resolver.test.cjs` +10 |
| `ingest/chronos-console/lib/roles.cjs` | 11 | 9 | `ROLES`, `STANDBY_INTERVAL_FACTOR` | `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/loop.test.cjs`, `ingest/chronos-console/test/roles.test.cjs`, `tooling/test/project-loop-steps.pg.test.mjs` +139 |
| `ingest/chronos-console/lib/roster.cjs` | 16 | 9 | `ROLES`, `SPECIALTY`, `ENGINE_AGENTS`, `OVERSEER`, `RESOURCES`, `IDLE_LABEL`, `CELL_ACTIONS` | `ingest/chronos-console/test/genie_chat.test.cjs`, `ingest/chronos-console/test/reports2.test.cjs`, `ingest/chronos-console/test/reports3.test.cjs`, `ingest/chronos-console/test/roster.test.cjs` +26 |
| `ingest/chronos-console/lib/safety.cjs` | 4 | 4 | — | `ingest/chronos-console/test/blockfeed.test.cjs`, `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/dexquotes.real.test.cjs` +26 |
| `ingest/chronos-console/lib/scan-hardcoded-prices.cjs` | 3 | 2 | `isTest` | `ingest/chronos-console/test/hardcodedprices.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +65 |
| `ingest/chronos-console/lib/scan.cjs` | 3 | 2 | `jsonSafe` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/apipace.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +87 |
| `ingest/chronos-console/lib/scancost.cjs` | 3 | 3 | — | `ingest/chronos-console/test/scancost.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs` +134 |
| `ingest/chronos-console/lib/screen.cjs` | 6 | 5 | `nearestRung` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/chain.test.cjs`, `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/console.test.cjs` +18 |
| `ingest/chronos-console/lib/sentinel.cjs` | 11 | 10 | `SEVERITY` | `ingest/chronos-console/test/sentinel.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +118 |
| `ingest/chronos-console/lib/seqfeed.cjs` | 10 | 7 | `decodeEntry`, `splitEntries`, `DEFAULT_URL` | `ingest/chronos-console/test/poolstate.test.cjs`, `ingest/chronos-console/test/reports2.test.cjs`, `ingest/chronos-console/test/seqfeed.test.cjs`, `ingest/chronos-console/test/seqheads.test.cjs` +18 |
| `ingest/chronos-console/lib/seqsubmit.cjs` | 10 | 9 | `DUPLICATE` | `ingest/chronos-console/test/seqsubmit.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs` +47 |
| `ingest/chronos-console/lib/service.cjs` | 12 | 10 | `scriptFor`, `CONF` | `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs` +136 |
| `ingest/chronos-console/lib/session.cjs` | 2 | 2 | — | `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/cycles.test.cjs`, `ingest/chronos-console/test/engine-service.test.cjs`, `ingest/chronos-console/test/loginpolicy.test.cjs` +10 |
| `ingest/chronos-console/lib/sessioncmd.cjs` | 1 | 1 | — | `ingest/chronos-console/test/session.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/apipace.test.cjs` +118 |
| `ingest/chronos-console/lib/settingswatch.cjs` | 3 | 3 | — | `ingest/chronos-console/test/settingswatch.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs` +123 |
| `ingest/chronos-console/lib/shadow.cjs` | 11 | 10 | `v4Call` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/burst.test.cjs` +131 |
| `ingest/chronos-console/lib/shipready.cjs` | 4 | 4 | — | `ingest/chronos-console/test/shipready.test.cjs`, `ingest/chronos-console/test/vocabulary.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs` +141 |
| `ingest/chronos-console/lib/sizes.cjs` | 9 | 7 | `EDGES`, `BUCKETS` | `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/lenders.test.cjs`, `ingest/chronos-console/test/providers.test.cjs`, `ingest/chronos-console/test/realcheck.test.cjs` +64 |
| `ingest/chronos-console/lib/socketPath.cjs` | 7 | 3 | `onSharedStorage`, `ownerOnlyDir`, `removeStale`, `realOrResolved` | `ingest/chronos-console/test/socketPath.test.cjs` |
| `ingest/chronos-console/lib/solana.cjs` | 12 | 11 | `watchMarkdown` | `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/explorers.test.cjs`, `ingest/chronos-console/test/networks.test.cjs`, `ingest/chronos-console/test/solana.test.cjs` +124 |
| `ingest/chronos-console/lib/solpolicy.cjs` | 6 | 5 | `ENFORCEMENT` | `ingest/chronos-console/test/solana.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +44 |
| `ingest/chronos-console/lib/sources.cjs` | 10 | 10 | — | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/batch.test.cjs`, `ingest/chronos-console/test/capability.test.cjs` +100 |
| `ingest/chronos-console/lib/spend.cjs` | 4 | 1 | `KINDS`, `DEFAULT_CAP_USD`, `DEFAULT_AI_CALL_USD` | `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/cubudget.test.cjs`, `ingest/chronos-console/test/execbackground.test.cjs`, `ingest/chronos-console/test/execution.test.cjs` +10 |
| `ingest/chronos-console/lib/startup.cjs` | 1 | 1 | — | `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/inbox.test.cjs`, `ingest/chronos-console/test/selfrepair.test.cjs` |
| `ingest/chronos-console/lib/statusreport.cjs` | 7 | 5 | `statusSections`, `localClock` | `ingest/chronos-console/test/reports2.test.cjs`, `ingest/chronos-console/test/reporttiers.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/attach.test.cjs` +49 |
| `ingest/chronos-console/lib/strict.cjs` | 17 | 17 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +220 |
| `ingest/chronos-console/lib/study.cjs` | 30 | 20 | `CALLS_PER_DAY`, `toReceipt`, `classifyReceipt`, `readTx`, `studyWindow`, `priceSource`, `pricePath`, `pricer`, `registryOf`, `dayList` | `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/gates.test.cjs`, `ingest/chronos-console/test/oldblocks.test.cjs`, `ingest/chronos-console/test/pgabid.test.cjs` +161 |
| `ingest/chronos-console/lib/success.cjs` | 7 | 6 | `PROFIT_POLICY_IDS` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs`, `ingest/chronos-console/test/batch.test.cjs`, `ingest/chronos-console/test/cadence.test.cjs` +86 |
| `ingest/chronos-console/lib/sync.cjs` | 7 | 4 | `signedHeaders`, `BATCH_SEC`, `ROWS_PER_TABLE_CAP` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +142 |
| `ingest/chronos-console/lib/syntax.cjs` | 3 | 2 | `jsFiles` | `ingest/chronos-console/test/gatecache.test.cjs`, `ingest/chronos-console/test/loopdeploy.test.cjs`, `ingest/chronos-console/test/releasegate.test.cjs`, `ingest/chronos-console/test/strict.test.cjs` +25 |
| `ingest/chronos-console/lib/system.cjs` | 5 | 0 | `probeNodes`, `pm2List`, `ecosystemApps`, `CAPABILITIES`, `NODE_KEYS` | `ingest/chronos-console/test/basis.test.cjs`, `ingest/chronos-console/test/contractv3.test.cjs`, `ingest/chronos-console/test/contractv33static.test.cjs`, `ingest/chronos-console/test/drivepull.test.cjs` +8 |
| `ingest/chronos-console/lib/t0proof.cjs` | 11 | 8 | `copyInto`, `copyRepoInto`, `applyCut` | `ingest/chronos-console/test/contractv33static.test.cjs`, `ingest/chronos-console/test/t0proof.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs` +133 |
| `ingest/chronos-console/lib/team.cjs` | 3 | 3 | — | `ingest/chronos-console/test/providers.test.cjs`, `ingest/chronos-console/test/reports2.test.cjs`, `ingest/chronos-console/test/roster.test.cjs`, `ingest/chronos-console/test/seqfeed.test.cjs` +60 |
| `ingest/chronos-console/lib/telemetry.cjs` | 14 | 11 | `scrub`, `KINDS`, `FIELDS` | `ingest/chronos-console/test/callmeter.test.cjs`, `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/centerapp.test.cjs`, `ingest/chronos-console/test/daycap.test.cjs` +177 |
| `ingest/chronos-console/lib/tempo.cjs` | 4 | 4 | — | `ingest/chronos-console/test/callmeter.test.cjs`, `ingest/chronos-console/test/sentinel.test.cjs`, `ingest/chronos-console/test/sizes.test.cjs`, `ingest/chronos-console/test/tempo.test.cjs` +1 |
| `ingest/chronos-console/lib/termuxcheck-real.cjs` | 3 | 2 | `realDeps` | `ingest/chronos-console/test/termuxcheck.test.cjs`, `ingest/chronos-console/test/autoseal.test.cjs`, `ingest/chronos-console/test/dexquotes.real.test.cjs`, `ingest/chronos-console/test/dexquotes.test.cjs` +13 |
| `ingest/chronos-console/lib/termuxcheck.cjs` | 8 | 5 | `isTermux`, `VENDOR`, `PHANTOM_MAX` | `ingest/chronos-console/test/phone.test.cjs`, `ingest/chronos-console/test/termuxcheck.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs` +107 |
| `ingest/chronos-console/lib/thresholds.cjs` | 1 | 1 | — | `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/hardcodedprices.test.cjs`, `ingest/chronos-console/test/highrisk2.test.cjs` +1 |
| `ingest/chronos-console/lib/timeline.cjs` | 9 | 9 | — | `ingest/chronos-console/test/timeline.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +73 |
| `ingest/chronos-console/lib/tokens.cjs` | 1 | 1 | — | `ingest/chronos-console/test/chain.test.cjs`, `ingest/chronos-console/test/contractv3.test.cjs`, `ingest/chronos-console/test/contractv33static.test.cjs`, `ingest/chronos-console/test/cycles.test.cjs` +15 |
| `ingest/chronos-console/lib/uniswapx.cjs` | 32 | 20 | `FILL_TOPIC`, `NATIVE`, `ORDER_T`, `mulDivDown`, `mulDivUp`, `boundedSub`, `locate`, `decodeOrder`, `priceOrder`, `competition`, `etherscanRefusal`, `chainContext` | `ingest/chronos-console/test/uniswapx.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +172 |
| `ingest/chronos-console/lib/upgradenotes.cjs` | 3 | 2 | `OLD_STYLE_ABOVE` | `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/autoupdate.test.cjs` +12 |
| `ingest/chronos-console/lib/v2probe.cjs` | 3 | 3 | — | `ingest/chronos-console/test/highrisk4.test.cjs`, `ingest/chronos-console/test/mainnet.test.cjs`, `ingest/chronos-console/test/realcheck.test.cjs`, `ingest/chronos-console/test/strict.test.cjs` +11 |
| `ingest/chronos-console/lib/v3real.cjs` | 14 | 3 | `legacyRouterCheck`, `CURVE_CRYPTO_FACTORIES`, `V4_INITIALIZE`, `POOLS_SLOT`, `poolIdOf`, `slot0Of`, `keyFromLog`, `v4Manager`, `curveCryptoCheck`, `v4PoolCheck`, `liquidatorCheck` | `ingest/chronos-console/test/contractv33static.test.cjs`, `ingest/chronos-console/test/liquidations.test.cjs`, `ingest/chronos-console/test/study.test.cjs`, `ingest/chronos-console/test/walletbalances.test.cjs` |
| `ingest/chronos-console/lib/v4.cjs` | 40 | 34 | `POOLS_SLOT`, `EXTSLOAD`, `MAX_LP_FEE`, `decodeInitialize`, `readStateView`, `noteFailure` | `ingest/chronos-console/test/basis.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/contractv3.test.cjs`, `ingest/chronos-console/test/contractv33static.test.cjs` +129 |
| `ingest/chronos-console/lib/venues.cjs` | 4 | 3 | `DEFAULT_FILE` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/batch.test.cjs`, `ingest/chronos-console/test/burst.test.cjs` +37 |
| `ingest/chronos-console/lib/vocab.cjs` | 10 | 4 | `MODES`, `SHADOW_STAGES`, `EXECUTION_STATUSES`, `APPROVAL_KINDS`, `REPORT_KINDS`, `PAYOUT_KINDS` | `ingest/chronos-console/test/definitions.test.cjs`, `ingest/chronos-console/test/releasegate.test.cjs`, `ingest/chronos-console/test/server.test.cjs`, `ingest/chronos-console/test/sync.test.cjs` +3 |
| `ingest/chronos-console/lib/voice.cjs` | 3 | 3 | — | `ingest/chronos-console/test/genie_brain.test.cjs`, `ingest/chronos-console/test/narrate.test.cjs`, `tooling/test/project-loop-steps.pg.test.mjs`, `ingest/chronos-console/test/insights.test.cjs` +4 |
| `ingest/chronos-console/lib/vpagent.cjs` | 4 | 2 | `HOSTS`, `SYSTEM` | `ingest/chronos-console/test/vpbrain.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autoseal.test.cjs`, `ingest/chronos-console/test/company.test.cjs` +19 |
| `ingest/chronos-console/lib/vpaudit.cjs` | 5 | 4 | `WARN` | `ingest/chronos-console/test/vpaudit.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +28 |
| `ingest/chronos-console/lib/walletbalances.cjs` | 9 | 8 | `readNetwork` | `ingest/chronos-console/test/walletbalances.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs` +89 |
| `ingest/chronos-console/lib/walletbridge.cjs` | 4 | 2 | `openBrowser`, `ARBITRUM` | `ingest/chronos-console/test/waits.test.cjs`, `ingest/chronos-console/test/walletbridge.test.cjs` |
| `ingest/chronos-console/lib/watchdog.cjs` | 4 | 2 | `DEFAULT_STALL_SEC`, `MIN_STALL_SEC` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/cloudloop.test.cjs` +9 |
| `ingest/chronos-console/lib/webhook.cjs` | 2 | 1 | `RETRY_MS` | `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/engine-service.test.cjs`, `ingest/chronos-console/test/gcpguard.test.cjs`, `ingest/chronos-console/test/logs.test.cjs` +9 |
| `ingest/chronos-console/server/functions/alerts/auth.ts` | 3 | 3 | — | `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/bundle_functions.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +128 |
| `ingest/chronos-console/server/functions/cloud-engine/engine.mjs` | 11 | 8 | `STALE_SEC`, `RPC_URLS`, `SIZE_USD` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +99 |
| `ingest/chronos-console/server/functions/decisions/auth.ts` | 3 | 3 | — | `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/bundle_functions.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +128 |
| `ingest/chronos-console/server/functions/ingest/auth.ts` | 3 | 3 | — | `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/bundle_functions.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +128 |
| `ingest/chronos-console/server/functions/insights/auth.ts` | 3 | 3 | — | `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/bundle_functions.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +128 |
| `ingest/chronos-console/server/functions/vault/auth.ts` | 3 | 3 | — | `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/bundle_functions.test.cjs`, `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +128 |
| `ingest/chronos-console/tui/ansi.cjs` | 13 | 9 | `ESC`, `paint`, `NO_COLOR`, `RESET` | `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/contractv3fork.test.cjs`, `ingest/chronos-console/test/reports.test.cjs`, `ingest/chronos-console/test/reports2.test.cjs` +45 |
| `ingest/chronos-console/tui/app.cjs` | 5 | 5 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +136 |
| `ingest/chronos-console/tui/assist.cjs` | 3 | 2 | `TERMINAL` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/foresight.test.cjs`, `ingest/chronos-console/test/resolver.test.cjs`, `ingest/chronos-console/test/wiring.test.cjs` +42 |
| `ingest/chronos-console/tui/deploy.cjs` | 2 | 2 | — | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs` +71 |
| `ingest/chronos-console/tui/executorkey.cjs` | 1 | 1 | — | `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/keyagent.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +118 |
| `ingest/chronos-console/tui/hd.cjs` | 9 | 7 | `lerp`, `HEAT` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/cloudloop.test.cjs` +91 |
| `ingest/chronos-console/tui/keys.cjs` | 10 | 6 | `realDeps`, `ORDER`, `ownerCmd`, `NEVER_PLAIN` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/apipace.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +66 |
| `ingest/chronos-console/tui/liquidations.cjs` | 1 | 1 | — | `ingest/chronos-console/test/daycap.test.cjs`, `ingest/chronos-console/test/liquidations.test.cjs`, `ingest/chronos-console/test/sources.test.cjs`, `ingest/chronos-console/test/autoseal.test.cjs` +12 |
| `ingest/chronos-console/tui/mainnet.cjs` | 3 | 2 | `realDeps` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/blockfeed.test.cjs`, `ingest/chronos-console/test/cadence.test.cjs` +31 |
| `ingest/chronos-console/tui/narrate.cjs` | 1 | 1 | — | `ingest/chronos-console/test/narrate.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/apipace.test.cjs` +118 |
| `ingest/chronos-console/tui/owner.cjs` | 1 | 1 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/assist.test.cjs` +52 |
| `ingest/chronos-console/tui/payout.cjs` | 1 | 1 | — | `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/docs.test.cjs`, `ingest/chronos-console/test/execution.test.cjs` +15 |
| `ingest/chronos-console/tui/prompt.cjs` | 7 | 6 | `paintBlock` | `ingest/chronos-console/test/dataapis.test.cjs`, `ingest/chronos-console/test/deploy.test.cjs`, `ingest/chronos-console/test/foresight.test.cjs`, `ingest/chronos-console/test/handoff.test.cjs` +94 |
| `ingest/chronos-console/tui/research.cjs` | 1 | 0 | `runResearch` | `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/company.test.cjs`, `ingest/chronos-console/test/cycles.test.cjs` +15 |
| `ingest/chronos-console/tui/setup.cjs` | 1 | 0 | `runSetup` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/center.test.cjs`, `ingest/chronos-console/test/constants.test.cjs`, `ingest/chronos-console/test/contractv3.test.cjs` +19 |
| `ingest/chronos-console/tui/study.cjs` | 3 | 2 | `printReport` | `ingest/chronos-console/test/chainsignals.test.cjs`, `ingest/chronos-console/test/gates.test.cjs`, `ingest/chronos-console/test/oldblocks.test.cjs`, `ingest/chronos-console/test/pgabid.test.cjs` +46 |
| `ingest/chronos-console/tui/tune.cjs` | 2 | 2 | — | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/tune.test.cjs`, `tooling/test/project-loop-steps.pg.test.mjs` +120 |
| `ingest/chronos-console/tui/uniswapx.cjs` | 4 | 2 | `printLive`, `printHistory` | `ingest/chronos-console/test/uniswapx.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/autoseal.test.cjs` +39 |
| `ingest/chronos-console/tui/widgets.cjs` | 10 | 9 | `pill` | `ingest/chronos-console/test/reports.test.cjs`, `ingest/chronos-console/test/reports2.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +81 |
| `tooling/.eslintrc.strict.cjs` | 6 | 4 | `parserOptions`, `plugins` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +123 |
| `tooling/api/scrape/route.ts` | 1 | 1 | — | `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/backoff.test.cjs` +89 |
| `tooling/integrity-fixtures/dead-export/tree/lib/a.cjs` | 2 | 2 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +220 |
| `tooling/integrity-fixtures/doc-constant/tree/lib/execpolicy.cjs` | 2 | 2 | — | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/compat2101.test.cjs`, `ingest/chronos-console/test/decisionpush.test.cjs`, `ingest/chronos-console/test/docs.test.cjs` +25 |
| `tooling/integrity-fixtures/masked-use/tree/lib/orphan.cjs` | 1 | 1 | — | `ingest/chronos-console/test/realcheck.test.cjs`, `ingest/chronos-console/test/wiring.test.cjs`, `tooling/test/tooling-coverage.test.cjs`, `.agents/test/handoff.test.mjs` |
| `tooling/integrity-fixtures/masked-use/tree/lib/urls.cjs` | 1 | 1 | — | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/blockfeed-resilience.test.cjs`, `ingest/chronos-console/test/blockfeed.test.cjs`, `ingest/chronos-console/test/burst.test.cjs` +23 |
| `tooling/integrity-fixtures/masked-use/tree/lib/use.cjs` | 1 | 1 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +220 |
| `tooling/integrity-fixtures/missing-field/tree/lib/consumer.cjs` | 1 | 1 | — | `ingest/chronos-console/test/loops.test.cjs`, `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs` +215 |
| `tooling/integrity-fixtures/missing-field/tree/lib/producer.cjs` | 1 | 1 | — | `ingest/chronos-console/test/loops.test.cjs`, `ingest/chronos-console/test/timeline.test.cjs`, `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/cloudloop.test.cjs` +19 |
| `tooling/integrity-fixtures/namespace-access/tree/lib/b.cjs` | 4 | 1 | `viaDestructure`, `viaReexport`, `viaDefault` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +219 |
| `tooling/integrity-fixtures/namespace-access/tree/lib/c.cjs` | 1 | 1 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +220 |
| `tooling/integrity-fixtures/namespace-access/tree/lib/checks.cjs` | 1 | 1 | — | `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/batch.test.cjs`, `ingest/chronos-console/test/blockfeed-resilience.test.cjs` +56 |
| `tooling/integrity-fixtures/namespace-access/tree/lib/d.cjs` | 1 | 0 | `viaTest` | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs` +220 |
| `tooling/integrity-fixtures/namespace-access/tree/lib/destructure.cjs` | 1 | 1 | — | `ingest/chronos-console/test/capability.test.cjs`, `ingest/chronos-console/test/contractv3.test.cjs`, `ingest/chronos-console/test/dataapis.test.cjs`, `ingest/chronos-console/test/daycap.test.cjs` +7 |
| `tooling/integrity-fixtures/namespace-access/tree/lib/reexport.cjs` | 1 | 0 | `viaReexport` | **GAP** |
| `tooling/integrity-fixtures/stale-map/tree/lib/main.cjs` | 1 | 1 | — | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/autoseal.test.cjs`, `ingest/chronos-console/test/blockfeed.test.cjs` +52 |
| `tooling/integrity-fixtures/table-mismatch/tree/lib/db.cjs` | 1 | 0 | `selectHeartbeats` | `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/attach.test.cjs`, `ingest/chronos-console/test/beatcadence.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +33 |
| `tooling/integrity.mjs` | 15 | 3 | `fieldContradictions`, `schemaOf`, `tableContradictions`, `liveContradictions`, `refusalContradictions`, `deadExportContradictions`, `docConstantContradictions`, `sealDrift`, `configDrift`, `liveCatalog`, `coverageOf`, `artefacts` | `ingest/chronos-console/test/assist.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +124 |
| `tooling/lib/eslint-plugin-chronos/index.cjs` | 1 | 1 | — | `ingest/chronos-console/test/activate.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/basis.test.cjs`, `ingest/chronos-console/test/beat.test.cjs` +65 |
| `tooling/lib/firecrawl.mjs` | 2 | 0 | `robotsFor`, `scrapeToMarkdown` | `ingest/chronos-console/test/apipace.test.cjs`, `tooling/test/tooling-coverage.test.cjs` |
| `tooling/lib/gate-common.mjs` | 6 | 6 | — | `tooling/test/tooling-coverage.test.cjs`, `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/assist.test.cjs` +50 |
| `tooling/lib/known-errors.mjs` | 3 | 3 | — | `tooling/test/standards-gates.test.cjs`, `tooling/test/tooling-coverage.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +80 |
| `tooling/lib/money-plan.mjs` | 3 | 3 | — | `tooling/test/standards-gates.test.cjs`, `tooling/test/tooling-coverage.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +80 |
| `tooling/lib/observability.mjs` | 8 | 3 | `newTrace`, `inc`, `gaugeSet`, `metricsText`, `serveMetrics` | `ingest/chronos-console/test/agents.test.cjs`, `ingest/chronos-console/test/console.test.cjs`, `ingest/chronos-console/test/dexquotes.real.test.cjs`, `ingest/chronos-console/test/indicators.test.cjs` +10 |
| `tooling/lib/profit-paths.mjs` | 2 | 2 | — | `tooling/test/tooling-coverage.test.cjs` |
| `tooling/lib/proof-register.mjs` | 2 | 2 | — | `tooling/test/standards-gates.test.cjs`, `tooling/test/tooling-coverage.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +80 |
| `tooling/lib/rate-budget.mjs` | 2 | 2 | — | `ingest/chronos-console/test/blockwatch.test.cjs`, `ingest/chronos-console/test/multiwatch.test.cjs`, `tooling/test/standards-gates.test.cjs`, `tooling/test/tooling-coverage.test.cjs` +81 |
| `tooling/lib/self-maintain.mjs` | 2 | 2 | — | `tooling/test/standards-gates.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs`, `ingest/chronos-console/test/autoseal.test.cjs` +80 |
| `tooling/lib/stats-gate.mjs` | 2 | 2 | — | `tooling/test/standards-gates.test.cjs`, `tooling/test/tooling-coverage.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +81 |
| `tooling/lib/supabase.mjs` | 2 | 1 | `insertHeartbeat` | `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/beat.test.cjs`, `ingest/chronos-console/test/bundle_functions.test.cjs`, `ingest/chronos-console/test/callmeter.test.cjs` +24 |
| `tooling/lib/tune-history.mjs` | 3 | 3 | — | `tooling/test/tooling-coverage.test.cjs` |
| `tooling/lib/webhook-routing.mjs` | 2 | 2 | — | `tooling/test/standards-gates.test.cjs`, `tooling/test/tooling-coverage.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/autopilot.test.cjs` +80 |
| `tooling/lib/webhooks.mjs` | 3 | 3 | — | `ingest/chronos-console/test/alerts.test.cjs`, `ingest/chronos-console/test/engine-service.test.cjs`, `ingest/chronos-console/test/server.test.cjs`, `tooling/test/webhooks.test.mjs` |
| `tooling/plan.mjs` | 2 | 2 | — | `ingest/chronos-console/test/allowcache.test.cjs`, `ingest/chronos-console/test/allowwatch.test.cjs`, `ingest/chronos-console/test/cadence.test.cjs`, `ingest/chronos-console/test/center.test.cjs` +118 |
| `tooling/types/chronos-runtime.d.ts` | 2 | 1 | `NextResponse` | `ingest/chronos-console/test/edge_signed.test.cjs` |
| `tooling/types/cloud-engine.d.ts` | 4 | 3 | `STALE_SEC` | `ingest/chronos-console/test/cloudloop.test.cjs`, `ingest/chronos-console/test/rule-tests.test.cjs` |

## Gap

### Exports with no test reference

These names never appear in any test file. Many are constants or internal helpers reached through another export; each is still a gap until a test names it or this map records why it is internal-only.

- `ingest/chronos-console/lib/uniswapx.cjs`: `FILL_TOPIC`, `NATIVE`, `ORDER_T`, `mulDivDown`, `mulDivUp`, `boundedSub`, `locate`, `decodeOrder`, `priceOrder`, `competition`, `etherscanRefusal`, `chainContext`
- `tooling/integrity.mjs`: `fieldContradictions`, `schemaOf`, `tableContradictions`, `liveContradictions`, `refusalContradictions`, `deadExportContradictions`, `docConstantContradictions`, `sealDrift`, `configDrift`, `liveCatalog`, `coverageOf`, `artefacts`
- `ingest/chronos-console/lib/v3real.cjs`: `legacyRouterCheck`, `CURVE_CRYPTO_FACTORIES`, `V4_INITIALIZE`, `POOLS_SLOT`, `poolIdOf`, `slot0Of`, `keyFromLog`, `v4Manager`, `curveCryptoCheck`, `v4PoolCheck`, `liquidatorCheck`
- `ingest/chronos-console/lib/study.cjs`: `CALLS_PER_DAY`, `toReceipt`, `classifyReceipt`, `readTx`, `studyWindow`, `priceSource`, `pricePath`, `pricer`, `registryOf`, `dayList`
- `ingest/chronos-console/lib/burst.cjs`: `FEE`, `RPC_URLS`, `USAGE`, `forbidSigning`, `loadVenues`, `legFor`, `makeTransport`, `runLive`
- `ingest/chronos-console/lib/multiwatch.cjs`: `HOSTS`, `POLL_MS`, `rpcRequest`, `budgetedRpc`, `discoverChain`, `makeFreshRead`, `makeHeadRead`, `compactBudget`
- `ingest/chronos-console/lib/roster.cjs`: `ROLES`, `SPECIALTY`, `ENGINE_AGENTS`, `OVERSEER`, `RESOURCES`, `IDLE_LABEL`, `CELL_ACTIONS`
- `ingest/chronos-console/lib/ratebudget.cjs`: `usableReason`, `resolveStateFile`, `DEFAULT_FILE`, `DEFAULT_STATE_FILE`, `STATE_SCHEMA`, `ptTime`
- `ingest/chronos-console/lib/v4.cjs`: `POOLS_SLOT`, `EXTSLOAD`, `MAX_LP_FEE`, `decodeInitialize`, `readStateView`, `noteFailure`
- `ingest/chronos-console/lib/vocab.cjs`: `MODES`, `SHADOW_STAGES`, `EXECUTION_STATUSES`, `APPROVAL_KINDS`, `REPORT_KINDS`, `PAYOUT_KINDS`
- `ingest/chronos-console/lib/config.cjs`: `applyAliases`, `resolveEnvKey`, `ENV_ALIASES`, `RPC_KEYS`, `REQUIRED_LISTS`
- `ingest/chronos-console/lib/gas.cjs`: `MARGIN`, `MIN_SAMPLES`, `TARGET_SENDS`, `LOW_SENDS`, `SPIKE`
- `ingest/chronos-console/lib/latency.cjs`: `PUBLIC_RPC`, `FEED_URL`, `NODE_KEYS`, `domainOf`, `frameInfo`
- `ingest/chronos-console/lib/lenders.cjs`: `RANK`, `POOL_LENDER_VENUES`, `PAIR_LENDER_VENUES`, `canLend`, `poolsToRead`
- `ingest/chronos-console/lib/live.cjs`: `ALLOWLOG_EVERY_MS`, `BENCH_FILE`, `VENUES_FILE`, `BALANCER_VAULT`, `UNI_V4`
- `ingest/chronos-console/lib/llm.cjs`: `jsonOf`, `OR_KEYS`, `ANTHROPIC_MODEL`, `OPENAI_MODEL`, `GEMINI_MODEL`
- `ingest/chronos-console/lib/system.cjs`: `probeNodes`, `pm2List`, `ecosystemApps`, `CAPABILITIES`, `NODE_KEYS`
- `tooling/lib/observability.mjs`: `newTrace`, `inc`, `gaugeSet`, `metricsText`, `serveMetrics`
- `ingest/chronos-console/lib/beat.cjs`: `WATCHDOG_STALE_MIN`, `BLOCK_BUCKET`, `isLive`, `DEFAULT_PROJECT`
- `ingest/chronos-console/lib/chainsignals.cjs`: `INDICATORS`, `MIN_SAMPLES`, `shapeKey`, `SHAPES_FILE`
- `ingest/chronos-console/lib/foresight.cjs`: `PARAMS`, `CONNECTIONS`, `SKILLS`, `SAME_RULES`
- `ingest/chronos-console/lib/journal.cjs`: `appendMany`, `KINDS`, `LOCK_STALE_MS`, `LOCK_WAIT_MS`
- `ingest/chronos-console/lib/keystore.cjs`: `passOk`, `dirOf`, `MAGIC`, `MIN_PASS`
- `ingest/chronos-console/lib/livereport.cjs`: `gateFor`, `cmpVersion`, `ENGINE_SERVICE`, `FRESH_SEC`
- `ingest/chronos-console/lib/multichain.cjs`: `attemptChain`, `quoteAt`, `QUOTE_ABI`, `QUOTE_FEE`
- `ingest/chronos-console/lib/pages.cjs`: `allPages`, `centerViews`, `sitePages`, `tuiScreens`
- `ingest/chronos-console/lib/pgabid.cjs`: `BLOCKS`, `MAX_STALE_BLOCKS`, `DEF_PERCENTILE`, `usdCoveringWei`
- `ingest/chronos-console/lib/socketPath.cjs`: `onSharedStorage`, `ownerOnlyDir`, `removeStale`, `realOrResolved`
- `ingest/chronos-console/tui/ansi.cjs`: `ESC`, `paint`, `NO_COLOR`, `RESET`
- `ingest/chronos-console/tui/keys.cjs`: `realDeps`, `ORDER`, `ownerCmd`, `NEVER_PLAIN`
- `ingest/chronos-console/lib/accuracy.cjs`: `Reading`, `findRoot`, `PARAMS`
- `ingest/chronos-console/lib/agentllm.cjs`: `createActionAgent`, `SYSTEM`, `ACT_SYSTEM`
- `ingest/chronos-console/lib/autopilot.cjs`: `runAutopilot`, `importKeys`, `DRIVE_SHARED`
- `ingest/chronos-console/lib/blockfeed.cjs`: `WSS_KEYS`, `SWAP_TOPICS`, `SYNC_TOPIC`
- `ingest/chronos-console/lib/cadence.cjs`: `KINDS`, `LABEL`, `LONG_MS`
- `ingest/chronos-console/lib/callmeter.cjs`: `MARK`, `MINUTE_MS`, `HOUR_MIN`
- `ingest/chronos-console/lib/cycles.cjs`: `rotations`, `loopKey`, `pairPrices`
- `ingest/chronos-console/lib/etherscan.cjs`: `ATTRIBUTION_TEXT`, `ATTRIBUTION_URL`, `ATTRIBUTION_HTML`
- `ingest/chronos-console/lib/fan.cjs`: `billsOverage`, `SEQUENCER_RPC`, `DEFAULT_TIMEOUT_MS`
- `ingest/chronos-console/lib/knowledge.cjs`: `Archive`, `scrub`, `SECRET_NAME`
- `ingest/chronos-console/lib/livePriceGate.cjs`: `decodeRound`, `decodeString`, `twapPrice`
- `ingest/chronos-console/lib/loginpolicy.cjs`: `PROJECT_REF`, `OWNER_EMAIL_KEY`, `SESSION_DAYS`
- `ingest/chronos-console/lib/mind.cjs`: `HALF_LIFE`, `PER_TASK`, `KEEP_DONE`
- `ingest/chronos-console/lib/narrate.cjs`: `writeCursor`, `catchUp`, `cursorOf`
- `ingest/chronos-console/lib/oneinch.cjs`: `BASE`, `STATE`, `DEFAULT_EVERY_MIN`
- `ingest/chronos-console/lib/pdfdoc.cjs`: `CONTENT_W`, `W_REG`, `W_BOLD`
- `ingest/chronos-console/lib/providers.cjs`: `KEY_URLS`, `GETBLOCK_REGIONS`, `BLOCKS_PER_DAY`
- `ingest/chronos-console/lib/rehearse.cjs`: `ARCHIVE`, `NEVER`, `TOOLS`
- `ingest/chronos-console/lib/releasebranch.cjs`: `locate`, `ALLOWED`, `REFS`
- `ingest/chronos-console/lib/seqfeed.cjs`: `decodeEntry`, `splitEntries`, `DEFAULT_URL`
- `ingest/chronos-console/lib/spend.cjs`: `KINDS`, `DEFAULT_CAP_USD`, `DEFAULT_AI_CALL_USD`
- `ingest/chronos-console/lib/sync.cjs`: `signedHeaders`, `BATCH_SEC`, `ROWS_PER_TABLE_CAP`
- `ingest/chronos-console/lib/t0proof.cjs`: `copyInto`, `copyRepoInto`, `applyCut`
- `ingest/chronos-console/lib/telemetry.cjs`: `scrub`, `KINDS`, `FIELDS`
- `ingest/chronos-console/lib/termuxcheck.cjs`: `isTermux`, `VENDOR`, `PHANTOM_MAX`
- `ingest/chronos-console/server/functions/cloud-engine/engine.mjs`: `STALE_SEC`, `RPC_URLS`, `SIZE_USD`
- `tooling/integrity-fixtures/namespace-access/tree/lib/b.cjs`: `viaDestructure`, `viaReexport`, `viaDefault`
- `ingest/chronos-console/lib/actions.cjs`: `scriptsUploadingEnv`, `findSuspects`
- `ingest/chronos-console/lib/activate.cjs`: `defaultContext`, `KIND`
- `ingest/chronos-console/lib/agents.cjs`: `APPLIABLE`, `DECISIONS_POLL_SEC`
- `ingest/chronos-console/lib/assist.cjs`: `gather`, `GUIDE`
- `ingest/chronos-console/lib/autoseal.cjs`: `LOCK`, `IDLE_DEFAULT_SEC`
- `ingest/chronos-console/lib/cloudpack.cjs`: `exportSettings`, `NEVER`
- `ingest/chronos-console/lib/daemon.cjs`: `runDaemon`, `EXIT_RESTART`
- `ingest/chronos-console/lib/device.cjs`: `BASE`, `KEYFILE`
- `ingest/chronos-console/lib/docs.cjs`: `envExample`, `ENV_EXAMPLE`
- `ingest/chronos-console/lib/drivepull.cjs`: `remoteReady`, `COMMON`
- `ingest/chronos-console/lib/engine.cjs`: `BPS`, `evaluateCycle`
- `ingest/chronos-console/lib/explorers.cjs`: `SOLANA`, `SOLANA_PUBLIC`
- `ingest/chronos-console/lib/genievoice.cjs`: `ACCENTS`, `SEXES`
- `ingest/chronos-console/lib/inbox.cjs`: `PROJECT_REF`, `SQL_EDITOR`
- `ingest/chronos-console/lib/keyagent.cjs`: `DEFAULT_MAX_TX_WEI`, `MAX_PER_MIN`
- `ingest/chronos-console/lib/money.cjs`: `fmt$`, `phoneStatus`
- `ingest/chronos-console/lib/provenance.cjs`: `firstDifference`, `splitMetadata`
- `ingest/chronos-console/lib/rawtx.cjs`: `rlpDecode`, `toBytes`
- `ingest/chronos-console/lib/realcheck.cjs`: `PORTAL_TABLES`, `PORTAL_KEY`
- `ingest/chronos-console/lib/recall.cjs`: `LOCAL`, `CHUNK`
- `ingest/chronos-console/lib/remedy.cjs`: `reinitAt`, `readStarts`
- `ingest/chronos-console/lib/roles.cjs`: `ROLES`, `STANDBY_INTERVAL_FACTOR`
- `ingest/chronos-console/lib/service.cjs`: `scriptFor`, `CONF`
- `ingest/chronos-console/lib/sizes.cjs`: `EDGES`, `BUCKETS`
- `ingest/chronos-console/lib/statusreport.cjs`: `statusSections`, `localClock`
- `ingest/chronos-console/lib/vpagent.cjs`: `HOSTS`, `SYSTEM`
- `ingest/chronos-console/lib/walletbridge.cjs`: `openBrowser`, `ARBITRUM`
- `ingest/chronos-console/lib/watchdog.cjs`: `DEFAULT_STALL_SEC`, `MIN_STALL_SEC`
- `ingest/chronos-console/tui/hd.cjs`: `lerp`, `HEAT`
- `ingest/chronos-console/tui/uniswapx.cjs`: `printLive`, `printHistory`
- `tooling/.eslintrc.strict.cjs`: `parserOptions`, `plugins`
- `tooling/lib/firecrawl.mjs`: `robotsFor`, `scrapeToMarkdown`
- `ingest/chronos-console/lib/allowwatch.cjs`: `READ_ABI`
- `ingest/chronos-console/lib/attach.cjs`: `liquidatorShape`
- `ingest/chronos-console/lib/backoff.cjs`: `JITTER`
- `ingest/chronos-console/lib/basis.cjs`: `FLAT_BPS`
- `ingest/chronos-console/lib/batch.cjs`: `SPLIT_MAX`
- `ingest/chronos-console/lib/blockscout.cjs`: `CHAIN_HOSTS`
- `ingest/chronos-console/lib/blockwatch.cjs`: `isRateLimit`
- `ingest/chronos-console/lib/capabilities.cjs`: `CAPS`
- `ingest/chronos-console/lib/capability.cjs`: `SOURCE_LENDER`
- `ingest/chronos-console/lib/catalog.cjs`: `SIGNING_KEYS`
- `ingest/chronos-console/lib/chain.cjs`: `AAVE_PROVIDER_ARB`
- `ingest/chronos-console/lib/company.cjs`: `VP_SETTINGS`
- `ingest/chronos-console/lib/costbreak.cjs`: `BPS`
- `ingest/chronos-console/lib/cubudget.cjs`: `MONTH_MS`
- `ingest/chronos-console/lib/daycap.cjs`: `rowFor`
- `ingest/chronos-console/lib/dydx.cjs`: `INDEXER`
- `ingest/chronos-console/lib/encode.cjs`: `ARBITRUM`
- `ingest/chronos-console/lib/envfile.cjs`: `checkValue`
- `ingest/chronos-console/lib/fixers.cjs`: `quarantineSuspects`
- `ingest/chronos-console/lib/gates.cjs`: `BPS`
- `ingest/chronos-console/lib/genie.cjs`: `engineFromState`
- `ingest/chronos-console/lib/geniechat.cjs`: `PERSONA`
- `ingest/chronos-console/lib/guide.cjs`: `URLS`
- `ingest/chronos-console/lib/history.cjs`: `keyFor`
- `ingest/chronos-console/lib/hive.cjs`: `AI_KEYS`
- `ingest/chronos-console/lib/importer.cjs`: `DRIVE_HINT`
- `ingest/chronos-console/lib/integrity.cjs`: `sealedAndClean`
- `ingest/chronos-console/lib/liqpolicy.cjs`: `CEILING`
- `ingest/chronos-console/lib/liquidations.cjs`: `GATES`
- `ingest/chronos-console/lib/logwatch.cjs`: `RUN_MS`
- `ingest/chronos-console/lib/notify.cjs`: `STATUS_ID`
- `ingest/chronos-console/lib/oldblocks.cjs`: `SELECTORS`
- `ingest/chronos-console/lib/phone.cjs`: `realDeps`
- `ingest/chronos-console/lib/poolstate.cjs`: `marketsKey`
- `ingest/chronos-console/lib/relay.cjs`: `PUBLISH_EVERY_MS`
- `ingest/chronos-console/lib/releasegate.cjs`: `recordDeployed`
- `ingest/chronos-console/lib/research.cjs`: `flashEvents`
- `ingest/chronos-console/lib/resolver.cjs`: `TRIPS`
- `ingest/chronos-console/lib/scan-hardcoded-prices.cjs`: `isTest`
- `ingest/chronos-console/lib/scan.cjs`: `jsonSafe`
- `ingest/chronos-console/lib/screen.cjs`: `nearestRung`
- `ingest/chronos-console/lib/sentinel.cjs`: `SEVERITY`
- `ingest/chronos-console/lib/seqsubmit.cjs`: `DUPLICATE`
- `ingest/chronos-console/lib/shadow.cjs`: `v4Call`
- `ingest/chronos-console/lib/solana.cjs`: `watchMarkdown`
- `ingest/chronos-console/lib/solpolicy.cjs`: `ENFORCEMENT`
- `ingest/chronos-console/lib/success.cjs`: `PROFIT_POLICY_IDS`
- `ingest/chronos-console/lib/syntax.cjs`: `jsFiles`
- `ingest/chronos-console/lib/termuxcheck-real.cjs`: `realDeps`
- `ingest/chronos-console/lib/upgradenotes.cjs`: `OLD_STYLE_ABOVE`
- `ingest/chronos-console/lib/venues.cjs`: `DEFAULT_FILE`
- `ingest/chronos-console/lib/vpaudit.cjs`: `WARN`
- `ingest/chronos-console/lib/walletbalances.cjs`: `readNetwork`
- `ingest/chronos-console/lib/webhook.cjs`: `RETRY_MS`
- `ingest/chronos-console/tui/assist.cjs`: `TERMINAL`
- `ingest/chronos-console/tui/mainnet.cjs`: `realDeps`
- `ingest/chronos-console/tui/prompt.cjs`: `paintBlock`
- `ingest/chronos-console/tui/research.cjs`: `runResearch`
- `ingest/chronos-console/tui/setup.cjs`: `runSetup`
- `ingest/chronos-console/tui/study.cjs`: `printReport`
- `ingest/chronos-console/tui/widgets.cjs`: `pill`
- `tooling/integrity-fixtures/namespace-access/tree/lib/d.cjs`: `viaTest`
- `tooling/integrity-fixtures/namespace-access/tree/lib/reexport.cjs`: `viaReexport`
- `tooling/integrity-fixtures/table-mismatch/tree/lib/db.cjs`: `selectHeartbeats`
- `tooling/lib/supabase.mjs`: `insertHeartbeat`
- `tooling/types/chronos-runtime.d.ts`: `NextResponse`
- `tooling/types/cloud-engine.d.ts`: `STALE_SEC`

### Source files not named by any test

- `tooling/.eslintrc.strict.cjs`
- `tooling/chain-history/dromos-census.cjs`
- `tooling/chain-history/edge-evidence/multichain-report.cjs`
- `tooling/chain-history/edge-evidence/multichain-sweep.cjs`
- `tooling/chain-history/edge-evidence/oracle-lag.cjs`
- `tooling/chain-history/edge-evidence/v4-probe.cjs`
- `tooling/chain-history/edge-evidence/v4-quoter-probe.cjs`
- `tooling/chain-history/edge-evidence/validate-v4-math.cjs`
- `tooling/chain-history/edge-evidence/verify-venues.cjs`
- `tooling/chain-history/venue-deep.cjs`
- `tooling/chain-history/venue-hunt.cjs`
- `tooling/deadpool-backtest/backtest.cjs`
- `tooling/integrity-fixtures/namespace-access/tree/lib/destructure.cjs`
- `tooling/integrity-fixtures/namespace-access/tree/lib/reexport.cjs`
- `tooling/lib/agent-bridge.mjs`
- `tooling/lib/apex-compliance.mjs`
- `tooling/lib/competitor-intel.mjs`
- `tooling/lib/honeycomb-export.mjs`
- `tooling/lib/observability.mjs`
- `tooling/lib/test-validity.mjs`
- `tooling/lib/verify-remote.mjs`
- `tooling/run-all.mjs`
- `tooling/types/chronos-runtime.d.ts`
- `tooling/types/cloud-engine.d.ts`
- `tooling/verify-providers.mjs`
- `scripts/check-agent-rules.mjs`
- `scripts/check-all.mjs`

### Known gate flags (static heuristics, verified by running the files)

- `node tooling/lib/test-validity.mjs ingest/chronos-console` exits 1 with 9 flags: 7 "(dynamic name)" zero-assertion flags and 2 duplicate-name flags in `blockfeed-resilience.test.cjs`, `releasegate.test.cjs`, `reportflush.test.cjs` and `socketPath.test.cjs`. Those tests assert inside helper functions or carry dynamic names, so the static counter reads them as zero. The console suite itself runs them: 1521 tests, 1502 pass, 19 skipped, 0 fail, exit 0.
- `docs/skills/rule-tests.json` has an `untested` list of 5 rule parts (R1 fake-provider refusals, R2 council vote, R4 number validator, R5 canon folder, R7 paper-run separation). Each names why it cannot be tested here and what would make it testable.

## AGENTS.md rules (R01-R55) — met, not applicable, or broken

Run `npm run check:conformance` for the live answer. Applicable rules checked by `scripts/conformance-check.mjs` this run: **38 checked, 17 not applicable, 0 broken** (after this map exists).

| Rule | Status here |
| --- | --- |
| R01-R05 shared handoff | Met: `.agents/handoff.mjs`, hooks, and `.agents/test/handoff.test.mjs` cover commit refusal, claim refusal, wrapup and release-check. |
| R06-R10 money/ledger/edge/profit rules | Met: R1, R2, R4, R7 rule files and mapped tests in `docs/skills/rule-tests.json`; R8 accuracy test in `test/rule-r8.test.cjs`. |
| R11-R13, R15 keeper money policies | Not applicable: keeper-only (`policy.json`, `setMinProfitBps`, `OWNER_GAS_CEILING_USD`, `eth_getCode` pre-send). |
| R14 repo facts | Met: chain 42161 and contract `0x31837899Aa8e17a5EF802A17e86149216545D076` match `MAINNET-STATE.md`. |
| R16, R24, R37, R49, R54 gate/scripts | Met: `verify`, `verify:strict`, `check:all`, strict lint/typecheck configs. |
| R17, R18, R28, R38-R44, R46-R48 keeper-only | Not applicable: not carried by this repo. |
| R19, R20, R21, R22, R23, R25, R26, R27 | Met by conformance checks (triggers resolve, model fallback, edge functions, no secrets, no type suppression, no empty catch, one-line commands). |
| R29-R36 policy/vocab/env/profit/generated | Met: shadow default, policy-consistency gate, stats gate, known-error ledger, env ledger, profit tests. |
| R45 contract primitives | Met: no `tx.origin`, no `selfdestruct`, no `PriceOracleSentinel` in contract code. |
| R50 runtime output untracked | Met: no tracked `logs/`, `state/`, `dist/`. |
| R51-R55 coverage/conformance/command/standard | Met by this map, `scripts/conformance-check.mjs`, `check:all`, and the README purpose header. |

- Tier map: `scripts/conformance-check.mjs` and `scripts/check-all.mjs` are classified T1 gates in `tooling/lib/tiers.mjs`.
