// PURPOSE: Daemon module or file in chronos-console.
'use strict';
// chronos daemon: the 24/7 engine. Scans on a fixed interval, keeps the measurement session, verifies realized
// profit from receipts, publishes a signed state for the dashboard, and alerts you (phone / webhook) on every new
// problem, every new opportunity episode and every change of the GO verdict. It sends a trade only in LIVE mode (mode.cjs rules), signed by your HSM key.
const { isAddress } = require('./addr.cjs');
const fs = require('fs');
const path = require('path');
const live = require('./live.cjs');
const V = require('./venues.cjs');
const { loadConfig, parseEnvFile, resolveEnvKey } = require('./config.cjs');
const { runScan } = require('./scan.cjs');
const { Session } = require('./session.cjs');
const history = require('./history.cjs');
const HEALTH = require('./health.cjs');
const PROFIT = require('./profit.cjs');
const pol = require('./policies.cjs');
const sys = require('./system.cjs');
const integrity = require('./integrity.cjs');
const { readRecord } = require('./record.cjs');
const LS = require('./livestate.cjs');
const { createNotifier } = require('./notify.cjs');
const SYNC = require('./sync.cjs');
const { Agents } = require('./agents.cjs');
const { createDiagnoser } = require('./agentllm.cjs');
const RZ = require('./realized.cjs');
const { readThresholds } = require('./thresholds.cjs');
const { redact } = require('./safety.cjs');
const MONEY = require('./money.cjs');
const SH = require('./shadow.cjs');
const MODE = require('./mode.cjs');
const { readExecPolicy } = require('./execpolicy.cjs');
const { Executor } = require('./executor.cjs');
const { KmsSigner } = require('./kms.cjs');
const BAL = require('./balances.cjs');
const { routeKey } = require('./session.cjs');
const { AAVE_POOL } = require('./chain.cjs');
const { NodePool } = require('./nodepool.cjs');
const { ethers } = require('ethers');
const DAY = 86400000;
const BEAT_WATCH_EVERY_MS = 5 * 60 * 1000;

const DATA = live.DATA;
// One global guard owns the process: bin/chronos.cjs installs it in the daemon case before requiring this module, with
// the closed-connection filter (lib/safety.cjs benignNetworkError) and the crash-cause record (lib/remedy.cjs onCrash).
// A second install here would replace that guard and lose both.
// Raw signing keys must never exist as env vars: fail closed before any network or signing work.
try { require('./strict.cjs').assertNoRawKeys(process.env, 'process environment'); } catch (e) { console.error(String(e.message)); process.exit(78); }
const EXIT_SETUP = 78;
const EXIT_RESTART = 75; // an agent asked for a restart: PM2 and systemd restart on any code but 78 // the service manager is told not to restart on this code: setup or integrity must be fixed first
// what the start alert says about sending, from the setting the engine actually obeys
const EPstart = (get) => (readExecPolicy(get).policy.CHRONOS_MODE === 'shadow' ? 'shadow only: sends nothing' : 'shadow test; sends only when the live rules are met');
const redactMsg = (e) => require('./safety.cjs').redact(String((e && e.message) || e));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** what the heartbeat's status is: the phase, an error or not, the role acting and a held SHADOW (a change writes a row) */
const beatStatus = (S) => [S.phase, S.error ? 'error' : 'ok', S.acting || 'primary', S.safe ? 'shadow-held' : 'normal'].join('/');

/** the two block sources as one status: the wss node feeds plus the free sequencer feed */
function mergeFeeds(a, b) {
  if (!a) return b;
  if (!b) return a;
  // the newest block either source has seen: while the sequencer feed speaks, the wss feeds' newHeads is off
  const lastBlock = Math.max(Number(a.lastBlock) || 0, Number(b.lastBlock) || 0) || null;
  return { ...a, lastBlock, up: (a.up || 0) + (b.up || 0), feeds: (a.feeds || 0) + (b.feeds || 0), watchingPools: (a.watchingPools || 0) + (b.watchingPools || 0), swaps: (a.swaps || 0) + (b.swaps || 0), sequencer: b };
}

function buildState(S, notifier, extra = {}) {
  return {
    v: 1, pid: process.pid, phase: S.phase, blocked: S.blocked || null, startedAt: S.session.startedAt, heartbeat: Date.now(), sync: S.syncStatus || null,
    interval: S.interval || null, scanning: S.scanning, paused: S.paused, lastScanAt: S.lastScanAt, error: S.error, consecutiveErrors: S.consecutiveErrors,
    lastQuotes: S.lastQuotes, res: S.res || null, trend: (S.history || []).slice(-240), // the dashboard's charts
    session: { startedAt: S.session.startedAt, episodes: S.session.episodes.slice(-50), summary: S.session.summary(S.thresholds || {}), edge: S.session.edge() },
    tempo: S.tempo || null, team: S.team || null, gas: S.gas || null, audit: S.audit ? { at: S.audit.at, line: S.audit.line, pass: S.audit.pass, fail: S.audit.fail, checks: S.audit.checks } : null, nodes: S.nodes, nodePool: S.pool ? S.pool.status() : null, burst: S.fan ? { nodes: S.fan.status(), meter: S.fan.meter } : null, scanNode: S.scanNode || null, venueReport: S.st ? S.st.venueReport : null,
    assets: S.st ? S.st.assets.map((a) => ({ address: a.address, symbol: a.symbol, flashEnabled: a.flashEnabled })) : null,
    aave: S.st ? { premiumBps: S.st.aave.premiumBps } : null, multicall: S.st ? !!S.st.multicall : null, markets: S.st ? S.st.markets.length : null,
    realized: S.realized, notify: notifier.channels, historyRejected: S.historyRejected,
    problems: S.problems || [], profit: S.profit || null, progress: S.progress || null,
    mode: S.mode || null, fastLane: S.hotRes ? { ...S.hotRes, watching: S.hot.size } : null, blockFeed: S.feedStatus || null, watch: S.watch || null, watchSummary: S.watchSummary || null, resolver: S.resolver || null, safe: S.safe || null, company: S.company || null, insights: S.insights || null, chainSignals: S.chainSignals || null, relay: S.relay || null, road: S.road || null, indicators: S.indicators || null, indicatorRows: S.indicatorRows || null, direction: S.direction || null, shadow: S.shadowStats || null, shadowRuns: (S.shadowRuns || []).slice(-20), exec: S.execInfo || null, balances: S.balances || null, execPolicyProblems: S.execPolicyProblems || [], race: S.race || null, update: S.update || null, version: require('../package.json').version, ...extra,
  };
}

// what the portal shows about the scanner: counts and best figures from the last scan, the fast lane, the block feed and
// your latest research run. No route keys, urls or secrets; every figure is the engine's own, from the chain.
function portalDetail(S, dataDir) {
  const r = S.res || null; const I = r && r.indicators;
  const out = { lastScan: r ? { block: r.blockNumber, ms: r.tookMs, markets: r.marketsFound, approved: r.approved } : null };
  // this device's role and what it acts as: the insights function reads detail->>role and detail->>acting so a standby
  // knows when to take over (lib/roles.cjs decide), and the project loop names the standby that should act on a restart
  out.role = S.role === 'standby' ? 'standby' : 'primary';
  out.acting = S.acting === 'standby' ? 'standby' : 'primary';
  // the VP's verified road to cash (your portal's Road to mainnet panel reads it)
  if (S.indicators) out.indicators = { momentum: S.indicators.momentum, forecastUsd: S.indicators.forecastUsd, measured: S.indicators.measured, proven: S.indicators.provenCount, firingSuccess: S.indicators.firingSuccess.length, firingFailure: S.indicators.firingFailure.length, retired: S.indicators.retired.map((r) => r.id) };
  if (Array.isArray(S.road)) out.road = S.road.map(({ step, id, version, title, owner, done, evidence, todo }) => ({ step, id, version, title, owner, done, evidence: evidence ? String(evidence).slice(0, 300) : null, todo: todo ? String(todo).slice(0, 300) : null }));
  if (I) out.indicators = {
    cycles: I.cycles, raw: I.raw || null, blockedBy: (I.blockedBy || []).slice(0, 5), best: I.best,
    flashFeeBps: I.breakEven.flashFeeBps, gasUsdByLegs: I.breakEven.gasUsdByLegs, gasGwei: I.breakEven.gasGwei,
    closest: I.bestEdges.slice(0, 3), spreads: I.spreads.slice(0, 3),
  };
  out.fastLane = S.hotRes ? { ...S.hotRes, watching: S.hot ? S.hot.size : 0 } : null;
  if (S.watchSummary) out.priceWatchers = S.watchSummary;
  out.blockFeed = S.feedStatus ? { feeds: S.feedStatus.feeds, up: S.feedStatus.up, lastBlock: S.feedStatus.lastBlock, watchingPools: S.feedStatus.watchingPools || 0, swaps: S.feedStatus.swaps || 0,
    // the free sequencer feed, when it is the trigger: frames it decoded, scans it started, and what a trigger costs
    ...(S.feedStatus.sequencer ? { trigger: 'sequencer feed',
      sequencer: { frames: S.feedStatus.sequencer.frames, txs: S.feedStatus.sequencer.txs, kicks: S.feedStatus.sequencer.kicks, silentSec: S.feedStatus.sequencer.silentSec, openMs: S.feedStatus.sequencer.openMs, why: S.feedStatus.sequencer.why },
      latency: S.feedStatus.sequencer.latency, swapLatency: S.feedStatus.sequencer.swapLatency || null } : {}) } : null;
  // the last 24 h of sent trades as counts and medians (lib/racetel.cjs summary): no hashes, no rivals' addresses
  out.race = S.race || null;
  out.incidents = S.resolver ? { open: S.resolver.open.slice(0, 5), resolved: S.resolver.resolved.slice(-5) } : null;
  out.shadowHeld = S.safe ? { until: S.safe.until, crashes: S.safe.crashes } : null;
  out.company = S.company || null;
  try {
    const R = JSON.parse(require('fs').readFileSync(require('path').join(dataDir, 'research.json'), 'utf8'));
    out.research = { at: R.at, from: R.from, to: R.to, flashLoans: R.flashLoans, transactions: R.transactions, succeeded: R.succeeded, profitableAfterGas: R.profitableAfterGas, medianProfitUsd: R.medianProfitUsd, legs: R.legs, venues: (R.venues || []).slice(0, 6), venuesYouLack: (R.venuesYouLack || []).slice(0, 5), topContracts: (R.topContracts || []).slice(0, 5).map((c) => ({ contract: c.contract, txs: c.txs, success: c.success, medianLegs: c.medianLegs, medianGasUsd: c.medianGasUsd, sources: c.sources, keptUsd: c.keptUsd })) };
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no research run yet */ }
  try {
    const RC = JSON.parse(require('fs').readFileSync(require('path').join(dataDir, 'live', 'realcheck.json'), 'utf8'));
    out.realcheck = { at: RC.at, results: (RC.results || []).map((r) => ({ id: r.id, title: r.title, status: r.status, detail: String(r.detail || '').slice(0, 200) })), v2: RC.v2 ? RC.v2.map((c) => ({ name: c.name, ok: c.ok })) : null };
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no real check yet */ }
  if (S.contractInfo) out.contract = S.contractInfo;
  return out;
}

const RM = require('./remedy.cjs');
const PR = require('./providers.cjs');

const { nodeEntries } = PR;
/** the node that should scan: CHRONOS_PRIMARY_NODE, else the one with most room when it beats the default → { key, url, profile, why } | null */
function choosePrimary(get, cfg) {
  const forced = String(get('CHRONOS_PRIMARY_NODE') || '').trim();
  if (forced) { const url = get(forced); if (/^https:\/\//.test(url || '') && url !== cfg.rpcUrl) return { key: forced, url, profile: PR.profile(url, get), why: 'CHRONOS_PRIMARY_NODE' }; return null; }
  const ranked = PR.rankForScanning(nodeEntries(get), get); if (!ranked.length) return null;
  const cur = ranked.find((x) => x.url === cfg.rpcUrl); const best = ranked[0];
  if (!cur || best.url === cur.url || best.rank <= cur.rank) return null;
  return { ...best, why: `${cur.key} is ${cur.profile.name}${cur.profile.plan ? ' ' + cur.profile.plan : ''}, whose plan has less room; it stays as a backup (chronos nodes)` };
}
/** a longer scan interval when this scan's requests would run the scanning node past its plan → { interval, why } | null */
function governInterval(url, get, requests, current) {
  const min = PR.minScanInterval(url, get, requests);
  if (!min || current >= min) return null;
  const f = PR.profile(url, get);
  return { interval: min, why: `plan pacing: ${f.name} ${f.plan} allows one scan of ${requests} requests every ${min} s at most (${f.id === 'infura' ? `${(PR.P.infura.plans[f.plan].perDay / 1e6).toFixed(0)}M credits a day, 80 per eth_call` : `${f.limits.perSec} req/s${Number.isFinite(f.limits.perMonth) ? `, ${f.limits.perMonth.toLocaleString('en-US')} a month` : ''}`}); fast lane paused 1 h. Add an unmetered node or set ${PR.P[f.id].planKey} to your plan` };
}

async function runDaemon({ maxScans = Infinity, log = (m) => process.stdout.write(`${new Date().toISOString()} ${m}\n`) } = {}) {
  const S = { phase: 'boot', session: new Session(), history: [], nodes: null, error: null, consecutiveErrors: 0, lastQuotes: null, lastScanAt: 0, scanning: false, paused: false, historyRejected: 0, policyFails: [], realized: null, healthSeen: new Set() };
  let resolver = null;
  const ring = []; const baseLog = log; log = (m) => { ring.push(`${new Date().toISOString()} ${m}`); if (ring.length > 200) ring.shift(); baseLog(m); if (resolver) { try { resolver.trip(String(m)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* never in the way */ } } };
  let stop = false;
  // A stop must be prompt even when a scan is stuck in a provider's retries or the watchdog is 100 minutes away. The
  // loop checks `stop` every 250 ms, so it leaves on its own; anything still waiting on the chain is unblocked by
  // destroying its provider; and if a wait does not return at all the process exits after the grace time anyway.
  const stopGraceMs = () => Math.max(500, Number(envGet('CHRONOS_STOP_GRACE_MS') || 5000));
  let stopTimer = null;
  const clearStopTimer = () => { if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; } };
  const onStop = () => {
    if (stop) return;
    stop = true;
    const STOP_GRACE_MS = stopGraceMs();
    stopTimer = setTimeout(() => {
      try { log(`stopped (forced: a wait did not return within ${STOP_GRACE_MS} ms; nothing was left running)`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* exiting */ }
      process.exit(0);
    }, STOP_GRACE_MS).unref();
    try { if (S.st && S.st.provider && typeof S.st.provider.destroy === 'function') S.st.provider.destroy(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* already gone */ }
    try { if (S.st && S.st.fan && typeof S.st.fan.destroy === 'function') S.st.fan.destroy(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* already gone */ }
  };
  process.on('SIGTERM', onStop); process.on('SIGINT', onStop);
  const envFile = live.findEnvFile(); S.envFile = envFile;
  // device role (lib/roles.cjs): a standby reads a few settings differently (no AI calls, no tempo); .env unchanged
  const ROLES = require('./roles.cjs'); S.role = ROLES.read(); S.acting = S.role === 'standby' ? 'standby' : 'primary'; S.roleWhy = null;
  const envGetRaw = (k) => resolveEnvKey((name) => (process.env[name] !== undefined ? process.env[name] : envFile ? parseEnvFile(envFile)[name] : undefined), k);
  const envGet = (k) => (S.acting === 'standby' && ROLES.STANDBY_ENV[k] !== undefined ? ROLES.STANDBY_ENV[k] : envGetRaw(k));
  const notifier = createNotifier({ webhook: require('./hookurl.cjs').effective(envGet, 'CHRONOS_WEBHOOK_URL'), dataDir: DATA });
  // portal access = this device's approval. Enrolling is idempotent: an approved phone stays approved; a new engine
  // (the cloud VM) appears in your portal → Devices with a pairing code for you to approve.
  try { fs.unlinkSync(path.join(DATA, 'live', 'ingest.key')); log('removed the old shared sync secret (no longer used)'); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* none */ }
  const DV = require('./device.cjs');
  S.device = null;
  // in the background: the engine never waits on the network to start
  DV.enroll(require('os').hostname()).then(async (d) => {
    S.device = d;
    if (d.status !== 'approved') { log(`portal: this engine waits for approval · pairing code ${d.code}`); await notifier.send({ id: 'device', title: 'Approve this Chronos engine', text: `In your portal → Devices, approve pairing code ${d.code}`, minIntervalMs: 0 }); }
  }).catch((e) => log('portal: release service not reachable (' + redactMsg(e) + '); the engine runs anyway'));
  const sync = SYNC.createSync({ url: envGet('CHRONOS_SYNC_URL'), dataDir: DATA, log, windowMs: SYNC.batchMs(envGet), backoff: require('./backoff.cjs').fromEnv(envGet, 'sync') }); // one signed request per 10 s window
  // The heartbeat (lib/beat.cjs): one row at the top of every pass, before any work, so a crash or a hung scan still
  // leaves the service, the mode, the pass number, the last block and the time. It writes straight to the project with
  // the service key and falls back to the device-signed queue; a failed write is logged and the pass carries on.
  // The project loop (lib/loop.cjs): every heartbeat and every alert sent is mirrored as one project_events row on the
  // same signed route, in the engine's own mode (never live unless the engine is LIVE); a failed mirror is never fatal.
  const projectLoop = require('./loop.cjs').createLoopMirror({ sync, log, service: 'chronos-engine@' + DV.engineName(), mode: () => S.mode && S.mode.mode });
  require('./loop.cjs').mirrorAlerts(notifier, projectLoop);
  const beat = require('./beat.cjs').createBeat({ get: envGet, service: 'chronos-engine@' + DV.engineName(), version: require('../package.json').version, log, sync, mirror: projectLoop.heartbeat });
  // on change, else once a minute (CHRONOS_BEAT_MIN_SEC): the readers allow 5 min, the database watchdog 15 min
  const beatCadence = require('./beat.cjs').cadenceFromEnv(envGet);
  // The first row is written before every gate (integrity, config, providers). A start that is blocked or that dies
  // while it sets up used to leave no row at all: the promise in docs/ARCHITECTURE.md is that a crash or a killed
  // process still leaves the service, the mode, the pass and the time, and that promise only holds if the row is first.
  const bootBeat = async (phase, detail = {}) => {
    const r = await beat.write({ pass: 0, mode: 'BOOT', lastBlock: null, detail: { boot: true, phase, pid: process.pid, role: S.role === 'standby' ? 'standby' : 'primary', acting: S.acting === 'standby' ? 'standby' : 'primary', ...detail } });
    if (!r.ok) log(`heartbeat not written (${phase})${r.queued ? ' (queued on the signed route)' : ''}: ${r.why}`);
    return r;
  };
  await bootBeat('boot');
  // AI agent: on with OPENROUTER_API_KEY alone (the model is yours, or the newest Claude Sonnet OpenRouter lists)
  const LLM = require('./llm.cjs'); const anyOR = LLM.OR_KEYS.some((k) => envGet(k));
  const agentModel = anyOR ? await require('./agentmodel.cjs').resolve(envGet, DATA).catch(() => null) : null;
  // the VP's brain: every OpenRouter key and ANTHROPIC_API_KEY, in turn, each the fallback of the others (lib/llm.cjs)
  // the daily spending cap you approved (lib/spend.cjs) and the hang watchdog (lib/watchdog.cjs)
  const spend = new (require('./spend.cjs').Spend)({ dataDir: DATA, cap: envGet('CHRONOS_DAILY_SPEND_CAP_USD') ?? 5, tell: (title, text) => notifier.send({ id: 'spend-cap', title: 'Chronos: ' + title, text, level: 'warn', minIntervalMs: 0 }).catch((e) => { require('./strict.cjs').noteSuppressed('daemon:spend-notify', e); log('spend notice not delivered: ' + redactMsg(e)); }) });
  S.spend = spend.today();
  // the month's provider capacity (lib/cubudget.cjs): every scan is weighed against it before it runs, so a free 30M CU
  // month lasts a month instead of being spent by the fast lane in an afternoon
  const CUB = require('./cubudget.cjs');
  const budget = new CUB.CuBudget({ cap: Math.max(0, Number(envGet('CHRONOS_CU_BUDGET_MONTH') ?? 30000000)), pct: Number(envGet('CHRONOS_FAST_BUDGET_PCT') ?? 30) / 100, file: path.join(DATA, 'live', 'cu.json'), log: (m) => log(m) });
  S.budget = budget.status();
  const WD = require('./watchdog.cjs');
  const stalled = WD.Watchdog.lastStall(DATA);
  if (stalled && !stalled.told) {
    log(`watchdog: the last run stalled (${stalled.what}, ${stalled.stalledForSec} s) and was restarted`);
    notifier.send({ id: 'watchdog', title: 'Chronos restarted after a stall', text: `${stalled.what} for ${stalled.stalledForSec} s at ${stalled.at}; the watchdog ended it and it is running again.`, level: 'warn', minIntervalMs: 0 }).catch((e) => { require('./strict.cjs').noteSuppressed('daemon:watchdog-notify', e); log('watchdog notice not delivered: ' + redactMsg(e)); });
    try { fs.writeFileSync(path.join(DATA, 'live', 'watchdog.json'), JSON.stringify({ ...stalled, told: true }, null, 2)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* told once is best effort */ }
  }
  const watchdog = envGet('CHRONOS_WATCHDOG_STALL_SEC') === 'off' ? null : new WD.Watchdog({ dataDir: DATA, stall: envGet('CHRONOS_WATCHDOG_STALL_SEC') ?? WD.DEFAULT_STALL_SEC });
  const INIT_GRACE_SEC = 1800; // a rediscovery may take up to 30 min before the stall limit counts; a hung one is still caught
  // started here, before start-up: a hang while connecting or discovering is ended and restarted too, not only a hang in the main loop
  if (watchdog) watchdog.start();
  const brain = new LLM.Brain({ get: envGet, orModel: agentModel && agentModel.model, spend, callUsd: Number(envGet('CHRONOS_AI_CALL_USD') ?? 0.02) || 0.02 }); S.brain = brain;
  if (brain.brainReady) log(`AI brain: ${brain.slots.length} key(s) in rotation (${brain.slots.map((x) => x.name).join(', ')})`);
  if (anyOR) log(agentModel ? `AI agent: ${agentModel.model}${agentModel.chosen ? ' (newest Claude Sonnet on OpenRouter)' : ''}` : 'AI agent: OpenRouter model list not reachable; off until the next start');
  const agents = new Agents({ dataDir: DATA, envFile, sync, log, notify: (x) => notifier.send(x).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e)),
    diagnose: brain.brainReady ? createDiagnoser({ chat: (q) => brain.chat(q), logTail: () => ring }) : null, pollMs: require('./agents.cjs').decisionsPollMs(envGet) });
  // live commentary (lib/narrate.cjs): what the engine does, in words, for chronos narrate (written even when nobody listens)
  const commentary = new (require('./narrate.cjs').Commentary)(DATA, { scanEverySec: Number(envGet('CHRONOS_NARRATE_SCAN_SEC') || 60) });
  let blockWatch = null; // lib/multiwatch.cjs: one BlockWatch per registered EVM chain over one shared RateBudget
  const publish = () => {
    if (blockWatch) { try { S.watch = blockWatch.status(); S.watchSummary = blockWatch.summary(); } catch (e) { log('watch status failed ' + redact(String((e && e.message) || e))); } }
    try { LS.write(DATA, buildState(S, notifier)); } catch (e) { log('state write failed ' + redact(String((e && e.message) || e))); }
    try { commentary.observe(S, { version: require('../package.json').version, floorUsd: S.cfg ? S.cfg.MIN_NET_PROFIT_USD : null }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* commentary never stops the engine */ }
  };
  const heartbeat = setInterval(publish, 5000);
  const finish = (code) => { RM.onCleanExit(DATA); clearInterval(heartbeat); if (blockWatch) blockWatch.stop(); if (watchdog) watchdog.stop(); process.removeListener('SIGTERM', onStop); process.removeListener('SIGINT', onStop); return code; };
  // pinned phone status: buttons write the same control files the dashboard keys use
  const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  const ctl = (f) => path.join(DATA, 'live', f);
  const buttons = () => [{ label: 'Scan now', action: `touch ${q(ctl('scan-now'))}` }, S.paused ? { label: 'Resume', action: `rm -f ${q(ctl('paused'))}` } : { label: 'Pause', action: `touch ${q(ctl('paused'))}` }];
  const pinStatus = async (now = false) => { try { await notifier.status({ ...MONEY.phoneStatus(S), buttons: buttons(), ...(now ? { minIntervalMs: 0 } : {}) }); } catch (e) { log('status notification failed ' + redact(e.message)); } };
  const unpinStatus = (why) => notifier.status({ title: 'Chronos engine stopped', text: why, ongoing: false, minIntervalMs: 0 }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));

  S.integrity = integrity.verify();
  if (!S.integrity.ok) {
    S.phase = 'blocked'; S.blocked = S.integrity.sealed ? 'code differs from its seal' : 'not sealed';
    await bootBeat('blocked', { blocked: S.blocked });
    publish(); await notifier.send({ id: 'blocked', title: 'Chronos engine stopped', text: `Integrity: ${S.blocked}. Reinstall, or re-seal a deliberate change.`, level: 'error', minIntervalMs: 0 });
    await unpinStatus(`integrity: ${S.blocked} · reinstall, or re-seal a deliberate change`);
    log('BLOCKED integrity: ' + S.blocked); return finish(EXIT_SETUP);
  }
  S.cfg = loadConfig(envFile);
  // daemon RPC posts honor the shared API pacer (Alchemy 250 ms gap), like scan.cjs: pool connect() forwards cfg.pacer via chain.cjs meter()
  try { S.cfg.pacer = new (require('./apipace.cjs').ApiPacer)({ get: envGet }); } catch (_) { S.cfg.pacer = null; }
  // crash-loop breaker: several unclean starts in a row → SHADOW held (sends off, fewer moving parts) until stable
  const crash = RM.onStart(DATA);
  const recentCause = crash.cause && crash.cause.at && Date.now() - crash.cause.at <= RM.CRASH.windowMs ? crash.cause : null;
  if (crash.crashes > 0 && !crash.shadowHeld) log(`recovered after a crash restart (${crash.crashes} unclean start(s) in 10 min)${recentCause ? ' · last: ' + recentCause.msg : ''}`);
  if (crash.shadowHeld) {
    S.safe = { since: Date.now(), until: crash.until, crashes: crash.crashes, cause: crash.cause ? crash.cause.msg : null };
    S.cfg = RM.safeConfig(S.cfg);
    log(`SHADOW HELD: ${crash.crashes} crashes in 10 min${crash.cause ? ' · last: ' + crash.cause.msg : ''} · sends off until ${new Date(crash.until).toISOString()}`);
    await notifier.send({ id: 'safe-mode', title: 'Chronos is holding SHADOW', text: `It crashed ${crash.crashes} times in 10 minutes${crash.cause ? ': ' + crash.cause.msg.slice(0, 120) : ''}. It keeps scanning in SHADOW (sends nothing). Run: chronos assist`, level: 'error', minIntervalMs: 0 });
  }
  if (S.cfg.problems.length) {
    S.phase = 'blocked'; S.blocked = `${S.cfg.problems.length} setting(s) missing or invalid: run chronos setup`;
    publish(); await notifier.send({ id: 'blocked', title: 'Chronos engine needs setup', text: S.blocked, level: 'error', minIntervalMs: 0 });
    await unpinStatus(S.blocked);
    log('BLOCKED config: ' + S.cfg.problems.join('; ')); return finish(EXIT_SETUP);
  }
  S.thresholds = readThresholds(envFile); S.interval = S.thresholds.interval;
  if (S.safe) S.interval = Math.max(60, S.interval * 4);
  if (S.acting === 'standby') S.interval = S.interval * ROLES.STANDBY_INTERVAL_FACTOR; // a warm backup, not a second scanner
  S.baseInterval = S.interval;
  S.record = readRecord(live.workspaceDir(envFile));
  const h = history.load(DATA); S.history = h.records; S.historyRejected = h.rejected;

  // the scanning node is the one whose plan has the most room (CHRONOS_PRIMARY_NODE overrides): a free metered plan
  // (Infura credits, SwiftNodes 250k a month) is kept for backup roles while an unmetered node is set
  { const pick = choosePrimary(envGet, S.cfg); if (pick) { S.cfg = { ...S.cfg, rpcUrl: pick.url, rpcEnvKey: pick.key, rpcBatchMax: PR.batchMax(pick.url, envGet) }; log(`scanning with ${pick.key} (${pick.profile.name}${pick.profile.plan ? ' ' + pick.profile.plan : ''}): ${pick.why}`); } }
  // start-up with retry: a dead node or no network is retried, never fatal. Each failed try moves to your next https
  // node (round-robin, so a dead node is skipped on the next try) and waits a capped exponential backoff with jitter
  // (CHRONOS_INIT_BACKOFF_SEC doubling to CHRONOS_INIT_BACKOFF_MAX_SEC, lib/backoff.cjs), reset on success
  const initBackoff = require('./backoff.cjs').fromEnv(envGet, 'init');
  const { say } = require('./backoff.cjs');
  const up = await require('./startup.cjs').startWithBackoff({
    // start-up discovery is a known-long step; the grace lets it run up to INIT_GRACE_SEC, and the beat after each
    // attempt (plus the beat in every wait tick below) keeps the watchdog quiet while the engine is alive and retrying
    init: async (cfg) => {
      if (watchdog) watchdog.grace(INIT_GRACE_SEC);
      try { return await live.init(cfg, (k, st, d) => { if (st === 'fail') log(`init ${k} failed ${d || ''}`); }); }
      finally { if (watchdog) watchdog.beat(false); }
    },
    cfg: () => S.cfg, backoff: initBackoff, stopped: () => stop, log,
    wait: async (ms) => { const until = Date.now() + ms; while (!stop && Date.now() < until) { if (watchdog) watchdog.beat(false); await sleep(Math.min(1000, until - Date.now())); } },
    onFail: async (e, ms) => {
      S.phase = 'error'; S.error = redact(e.shortMessage || e.message); publish();
      await notifier.send({ id: 'init', title: 'Chronos engine cannot start', text: `${S.error} · it retries on your next node in ${say(ms)} (the wait doubles up to ${say(initBackoff.maxMs)})`, level: 'error', minIntervalMs: 3600000 });
      await notifier.status({ title: 'Chronos · cannot reach the chain yet', text: `${S.error}\nnext try in ${say(ms)} · fix: a working ARB_RPC_URL (chronos setup)` }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
      log('init error ' + S.error);
    },
    // a node that is rate-limited or out of quota ("exceeded maximum retry limit", 429) fails every retry: try your
    // next node instead of the same one, round-robin over every https node you set
    rotate: () => {
      const nodes = PR.nodeEntries(envGet).filter((n) => /^https:\/\//.test(n.url));
      if (nodes.length < 2) return null;
      const i = nodes.findIndex((n) => n.url === S.cfg.rpcUrl); const next = nodes[(i + 1) % nodes.length];
      S.cfg = { ...S.cfg, rpcUrl: next.url, rpcEnvKey: next.key, rpcBatchMax: PR.batchMax(next.url, envGet) };
      return next.key;
    },
  });
  S.st = up.st;
  if (stop) { S.phase = 'stopped'; publish(); return finish(0); }
  S.phase = 'running'; S.error = null;
  log(`running: ${S.st.markets.length} pools · Multicall3 ${S.st.multicall ? 'on' : 'off'} · every ${S.interval}s`);
  await notifier.send({ id: 'start', title: recentCause ? 'Chronos engine running after a crash' : 'Chronos engine running', text: `${S.st.markets.length} pools · scanning every ${S.interval}s · ${EPstart(envGet)}${recentCause ? ' · last crash: ' + recentCause.msg.slice(0, 120) : ''}`, minIntervalMs: 0 });
  sys.probeNodes(envFile).then((x) => { S.nodes = x; }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
  // CONTRACT_ADDRESS is used only if it really is a Chronos contract (then saved as CHRONOS_FLASH_ARB_ADDRESS)
  if (!RZ.contractFrom(envGet) && envGet('CONTRACT_ADDRESS') && S.st && S.st.provider && envFile) {
    const adopted = await RZ.adoptLegacy(S.st.provider, envGet, live.AAVE).catch(() => null);
    if (adopted) { const E = require('./envfile.cjs'); const d = E.load(envFile); E.set(d, 'CHRONOS_FLASH_ARB_ADDRESS', adopted); E.save(d); log(`CONTRACT_ADDRESS ${adopted} is your Chronos contract: saved as CHRONOS_FLASH_ARB_ADDRESS`); }
    else log(`CONTRACT_ADDRESS ${envGet('CONTRACT_ADDRESS')} is not a Chronos contract (another tool's?): not used. Deploy yours: chronos mainnet`);
  }
  const contract = RZ.contractFrom(envGet);
  // shadow + live execution
  const EP = readExecPolicy(envGet); S.execPolicy = EP.policy; S.execPolicyProblems = EP.problems;
  // a trade is broadcast through every other node you set (one eth_sendRawTransaction each, 80 Infura credits): the
  // first to reach the sequencer wins, the rest are harmless duplicates of the same signed transaction
  const others = PR.nodeEntries(envGet).filter((e) => e.url !== S.cfg.rpcUrl);
  const broadcastProviders = others.map((e) => new ethers.JsonRpcProvider(e.url, 42161, { staticNetwork: ethers.Network.from(42161) }));
  // and Arbitrum's own public endpoint (free, no key, forwards to the sequencer): a trade still gets out when every
  // node of yours is rate-limited (2.9.19)
  if (!PR.nodeEntries(envGet).some((e) => /arb1\.arbitrum\.io/.test(e.url)) && envGet('CHRONOS_SEQUENCER_BROADCAST') !== 'off') broadcastProviders.push(new ethers.JsonRpcProvider(require('./fan.cjs').SEQUENCER_RPC, 42161, { staticNetwork: ethers.Network.from(42161) }));
  const secondProvider = broadcastProviders[0] || null;
  // the executor returns as soon as a trade is broadcast and calls this once with the final outcome (success, reverted,
  // or pending when no receipt came in time): ONE notification per trade, with that outcome, and the race telemetry the
  // executor wrote (lib/racetel.cjs) summarised into status. It must never throw into the executor.
  const sentRoutes = new Map(), settledHashes = new Set(); let inflightRoute = null;
  const onSettled = (r) => {
    try {
      if (!r || !r.sent || !r.txHash) return;
      const h = String(r.txHash).toLowerCase();
      if (settledHashes.has(h)) return; // a second report of the same trade is not a second notification
      settledHashes.add(h); if (settledHashes.size > 500) settledHashes.delete(settledHashes.values().next().value);
      const route = sentRoutes.get(h) || inflightRoute || r.route || r.routeKey || '?'; sentRoutes.delete(h);
      S.lastExec = { at: Date.now(), ...r }; live.noteLegRevert(r.reason || r.error);
      notifier.send({ id: 'exec:' + r.txHash, title: r.status === 'success' ? `Executed: +$${(r.netUsd || 0).toFixed(2)} net` : r.status === 'reverted' ? 'Execution reverted (gas only)' : 'Execution sent', text: `${String(route).split('|')[0].replace('>', ' → ')} · ${r.txHash}`, level: r.status === 'reverted' ? 'error' : 'info', minIntervalMs: 0 }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
      if (r.status !== 'success') sync.enqueue('executions', SYNC.MAP.execution({ txHash: r.txHash, status: r.status === 'reverted' ? 'reverted' : 'pending', block: r.block ?? null, gasUsd: r.gasUsd ?? null }, Date.now(), { at: new Date().toISOString(), route }));
      nextRealized = 0; // verify it from its receipt right away
      try { const RT = require('./racetel.cjs'); S.race = RT.summary(RT.read(DATA, Date.now() - 86400000)); } catch (e) { require('./strict.cjs').noteSuppressed('daemon:race', e); }
    } catch (e) { require('./strict.cjs').noteSuppressed('daemon:settled', e); }
  };
  try { const RT = require('./racetel.cjs'); S.race = RT.summary(RT.read(DATA, Date.now() - 86400000)); } catch (e) { require('./strict.cjs').noteSuppressed('daemon:race', e); }
  let executor = null, executorAddress = null;
  const kmsKey = envGet('CHRONOS_EXECUTOR_KMS_KEY');
  if (kmsKey && contract) {
    try {
      const signer = new KmsSigner(kmsKey, S.st.provider);
      executor = new Executor({ provider: S.st.provider, broadcast: broadcastProviders, signer, contract: contract.address, policy: EP.policy, cfg: S.cfg, dataDir: DATA, log, spend, onSettled });
    } catch (e) { S.execInfo = { executorReady: false, why: redact(e.message) }; }
  } else if (contract && require('./keystore.cjs').executorAddress(DATA)) {
    // no cloud key: your executor key on this phone signs through the key agent (lib/keyagent.cjs). The engine never
    // holds the key; when the agent is locked (phone restarted), readiness says so and nothing is sent.
    const ksAddr = require('./keystore.cjs').executorAddress(DATA); const want = envGet('CHRONOS_EXECUTOR_ADDRESS');
    if (isAddress(want || '') && want.toLowerCase() !== ksAddr.toLowerCase()) S.execInfo = { executorReady: false, why: `the executor keystore here is ${ksAddr} but CHRONOS_EXECUTOR_ADDRESS is ${want}: run chronos executor import with the right key, or chronos set CHRONOS_EXECUTOR_ADDRESS ${ksAddr}`, address: want };
    else {
      const { AgentSigner } = require('./keyagent.cjs');
      executor = new Executor({ provider: S.st.provider, broadcast: broadcastProviders, signer: new AgentSigner(DATA, S.st.provider), contract: contract.address, policy: EP.policy, cfg: S.cfg, dataDir: DATA, log, spend, onSettled });
      log(`executor ${ksAddr}: signs on this phone through the key agent${(await require('./keyagent.cjs').status(DATA)) ? ' (unlocked)' : ' (locked: run chronos executor unlock)'}`);
    }
  }
  // speed pack, both off by default: EXEC_SEQUENCER_SUBMIT=on adds Arbitrum's direct sequencer endpoint as one more
  // broadcast lane (lib/seqsubmit.cjs: it forwards only the bytes the executor recorded after every check; it never
  // signs), and EXEC_PGA_BID=on raises the priority-fee bid toward what rivals pay, capped at the surplus above your
  // floor (lib/pgabid.cjs). A new array: broadcastProviders (and secondProvider, a read node) stay as they were.
  if (executor) {
    try {
      if (require('./seqsubmit.cjs').enabled(envGet)) { executor.broadcast = [...executor.broadcast, new (require('./seqsubmit.cjs').SequencerLane)({ contract: contract.address, dataDir: DATA, log })]; log('sequencer lane on: every trade is also sent straight to arb1-sequencer.arbitrum.io'); }
      executor.pga = require('./pgabid.cjs').fromEnv(envGet, { log });
      if (executor.pga) log(`PGA bid on: the bid rises toward the p${executor.pga.percentile} priority fee of the last ${require('./pgabid.cjs').BLOCKS} blocks, never above the surplus over your floor`);
    } catch (e) { executor = null; S.execInfo = { executorReady: false, why: 'speed pack setting refused: ' + redact(e.message) }; log(S.execInfo.why); } // a bad setting stops sending; it never sends with a half-built executor
  }
  // the executor hand-off, so nothing is copied by hand: the engine that holds the KMS key (your cloud VM) tells your
  // other approved devices its address, derived from the key's own public key; your phone picks it up (chronos
  // mainnet, and a notification here). Both sides are approved devices of yours; nothing secret is sent.
  if (kmsKey) {
    let offered = false, failedOnce = false;
    const offer = async () => {
      if (offered || stop) return;
      try {
        if (!S.device || S.device.status !== 'approved') S.device = { ...(S.device || {}), ...(await DV.status()) };
        if (S.device.status !== 'approved') return;
        const a = await new KmsSigner(kmsKey, S.st.provider).getAddress();
        await DV.offerExecutor(a, kmsKey); offered = true;
        log(`executor ${a} offered to your other devices (your phone picks it up: chronos mainnet)`);
      } catch (e) { if (!failedOnce) log('executor hand-off not sent yet: ' + redactMsg(e)); failedOnce = true; }
    };
    offer(); setInterval(offer, 300000).unref();
  } else if (!isAddress(envGet('CHRONOS_EXECUTOR_ADDRESS') || '')) {
    let told = false;
    const pickup = async () => {
      if (told || stop) return;
      try {
        const [x] = await DV.executors(); if (!x) return; told = true;
        await notifier.send({ id: 'executor-ready', title: 'Your cloud executor is ready', text: `${x.device} signs with ${x.address}. Tap Save it, then run chronos mainnet to make it an operator (costs shown, sent only on YES).`, minIntervalMs: 0, buttons: [{ label: 'Save it', action: 'chronos executor' }] });
        log(`your cloud engine ${x.device} offers executor ${x.address}: run chronos mainnet to use it`);
      } catch (_) { /* not approved or offline: next time */ }
    };
    pickup(); setInterval(pickup, 600000).unref();
  }
  // the deployed database's grants, on their own timer (lib/grants.cjs watch): the release gate cannot ask a live
  // project, and the daily real checks wait for the VP, so the engine asks each hour and alerts while a grant that
  // server/schema.sql revokes is still there. Read-only, 28 requests, no rows kept; only when this device syncs.
  const grantsWatch = require('./grants.cjs').watch({
    runCheck: () => require('./realcheck.cjs').CHECKS['portal-grants'].run({ get: envGet, dataDir: DATA }),
    send: (a) => notifier.send({ id: 'grants', title: 'Chronos: the deployed database still lets a signed-out visitor read', text: `${String(a.detail).split('\n')[0]}\n\nchronos verify-real prints the exact SQL to paste; the console shows the last answer.`, level: 'error', minIntervalMs: 6 * 3600000 }),
    log, connected: () => sync.enabled && S.acting !== 'standby',
  });
  const grantsTick = () => grantsWatch().catch((e) => require('./strict.cjs').noteSuppressed('daemon:grants', e));
  grantsTick(); setInterval(grantsTick, 900000).unref();
  if (isAddress(envGet('CHRONOS_EXECUTOR_ADDRESS') || '')) executorAddress = ethers.getAddress(envGet('CHRONOS_EXECUTOR_ADDRESS').toLowerCase());
  S.shadowRuns = [];
  try { S.shadowRuns = fs.readFileSync(path.join(DATA, 'shadow.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => Date.now() - x.at < DAY); } catch (_) { /* first run */ }
  S.mode = MODE.starting();
  let nextUpdate = Date.now() + 60000, freshAfter = 0, nextExecCheck = 0, nextBalances = Date.now() + 15000;
  const killFile = path.join(DATA, 'live', 'kill');
  const pxFor = (assetAddr, gasPriceWei) => {
    const a = S.st.assets.find((x) => x.address === String(assetAddr).toLowerCase()); const w = S.st.assets.find((x) => x.address === live.WETH);
    return a && w && a.price8 && w.price8 ? { assetPrice8: a.price8, decimals: a.decimals, ethPrice8: w.price8, gasPriceWei } : null;
  };
  const aaveFor = (assetAddr) => { const a = S.st.assets.find((x) => x.address === String(assetAddr).toLowerCase()); return { pool: process.env.CHRONOS_AAVE_POOL || AAVE_POOL, flashEnabled: !!(a && a.flashEnabled), availableLiquidity: a && a.available !== undefined ? a.available : null }; };
  // shadow test + live execution of one scan's result (full scan or fast re-check): same rules either way
  // detectAt: when the engine first saw the swap that started this run (null for a timer or block run): the executor
  // measures the race from it (lib/racetel.cjs)
  const act = async (res, deps, detectAt = null) => {
      // shadow test: the best approved routes, your contract's exact call, at this scan's block
    const who = executor ? (S.execInfo && S.execInfo.address) || executorAddress : executorAddress; // a locked key still rehearses as its address
    if (contract && who && res.approved) {
      const top = res.candidates.filter((c) => c.approved && c.runParams).slice(0, EP.policy.EXEC_SHADOW_TOPK);
      for (const c of top) {
        const px = pxFor(c.runParams.asset, deps.gasPriceWei); if (!px) continue;
        const sh = await SH.run({ provider: S.st.provider, contract: contract.address, executor: who, cand: { ...c, routeKey: routeKey(c) }, aave: aaveFor(c.runParams.asset), px, floorUsd: S.cfg.MIN_NET_PROFIT_USD, blockTag: res.blockNumber });
        if (sh.ok && sh.gas) gasDesk.learn((c.legs || []).map((l) => l.kind), (c.flash && c.flash.provider) || 'aave_v3', sh.gas); // measured gas of this route type
        if (!sh.ok) live.noteLegRevert(sh.error); // PoolNotAllowed: the contract's allowlist is not the cached copy, read it again
        S.shadowRuns.push(sh); sync.enqueue('shadow_runs', SYNC.MAP.shadow(sh)); agents.requirements(sh); c.shadow = { win: sh.win, stage: sh.stage, netUsd: sh.netUsd ?? null, error: sh.error || null };
        try { fs.appendFileSync(path.join(DATA, 'shadow.jsonl'), JSON.stringify(sh) + '\n', { mode: 0o600 }); } catch (_) { /* in memory still */ }
      }
      S.shadowRuns = S.shadowRuns.filter((x) => Date.now() - x.at < DAY).slice(-5000);
      // live: the best fresh shadow win of this scan, if the mode controller says LIVE
      const win = top.filter((c) => c.shadow && c.shadow.win).sort((a, b) => b.shadow.netUsd - a.shadow.netUsd)[0];
      const sendOk = ROLES.canSend({ acting: S.acting, dbEnabled: !!sync.enabled, lastDbOkAt: S.lastDbOkAt || 0 }); S.sendWhy = sendOk.why;
      if (executor && win && S.mode.mode === 'LIVE' && sendOk.ok) { // only the acting primary, in touch with your database, ever sends
        const px = pxFor(win.runParams.asset, deps.gasPriceWei);
        inflightRoute = routeKey(win);
        let r;
        try { r = await executor.execute({ cand: { ...win, routeKey: routeKey(win) }, aave: aaveFor(win.runParams.asset), px, detectAt }); } finally { inflightRoute = null; }
        if (r.sent && r.txHash) { sentRoutes.set(String(r.txHash).toLowerCase(), routeKey(win)); if (sentRoutes.size > 500) sentRoutes.delete(sentRoutes.keys().next().value); }
        if (!(r.txHash && settledHashes.has(String(r.txHash).toLowerCase()))) { S.lastExec = { at: Date.now(), ...r }; live.noteLegRevert(r.reason || r.error); } // a settle that came first keeps its final outcome
        // a LIVE engine that cannot send must never look healthy: 3 send failures in a row that are not the market
        // (the executor erred, or no node took the transaction) alert you at once
        if (r.sent) S.execInfraFails = 0;
        else if (/executor error|no node accepted/.test(r.reason || '')) {
          S.execInfraFails = (S.execInfraFails || 0) + 1;
          if (S.execInfraFails === 3) await notifier.send({ id: 'exec-failing', title: 'Chronos: LIVE but trades cannot be sent', text: `3 attempts in a row failed before reaching the chain: ${redact(r.reason)}. It keeps trying; check your nodes (chronos nodes) and the executor (chronos verify-real).`, level: 'error', minIntervalMs: 0 });
        }
        // the outcome, its notification and its portal row come once, from onSettled; an executor that already returned
        // the final outcome here (no 'sent' stage) is settled now, and onSettled ignores a second report of the same hash
        if (r.sent && r.status && r.status !== 'sent') onSettled(r);
      }
    }
  };
  const HOT_MS = Math.max(0, Number(S.cfg.HOT_SCAN_MS ?? 3000));
  let nextHot = 0; S.hot = new Set();
  // a swap the sequencer feed saw in one of your pools may start a fast re-check CHRONOS_FAST_MIN_GAP_MS (default 250)
  // after the last one started, instead of waiting for HOT_SCAN_MS (lib/fastgate.cjs). swapKickAt is the first such swap
  // since the last fast re-check: the time the engine first saw what it is reacting to.
  const FG = require('./fastgate.cjs');
  const BW = require('./blockwatch.cjs'); // summarize(): the block → fresh price sample summary the status shows
  const FAST_MIN_GAP_MS = FG.gapMs(envGet('CHRONOS_FAST_MIN_GAP_MS'));
  let lastFastStart = 0, swapKick = false, swapKickAt = 0, swapKind = null; const nap = new FG.Nap();
  let nextBudgetNote = 0, nextFastNote = 0;
  // websocket block feed: with one or more wss:// urls set, the fast lane runs on every new block instead of a timer
  const { BlockFeed, wssUrls } = require('./blockfeed.cjs'); const BFS = require('./blockfeed.cjs');
  let blockKick = false; const movedPools = new Set();
  // a block tick (a new block from the websocket newHeads or the sequencer feed) starts the fast lane at once and
  // forces fresh prices at that block; blockTickAt is when the engine first saw the block it is reacting to.
  let blockTick = false, blockTickAt = 0;
  // every websocket you set plus the one each node's provider has (the feed policy decides which its plan can carry)
  const wss = [...new Set([...wssUrls(envGet), ...PR.nodeEntries(envGet).map((e) => PR.wssFromRpc(e.url)).filter(Boolean)])];
  // every https node you set scans in turn, each inside its plan (lib/nodepool.cjs); the init node is reused as is
  const pool = new NodePool({ entries: PR.nodeEntries(envGet), get: envGet, log, connect: (url) => require('./chain.cjs').connect({ ...S.cfg, rpcUrl: url, rpcBatchMax: PR.batchMax(url, envGet) }) });
  { const own = pool.nodes.find((n) => n.url === S.cfg.rpcUrl); if (own) own.provider = S.st.provider; }
  S.pool = pool;
  // scan reads (lib/fan.cjs): CHRONOS_SCAN_MODE=burst (default) spreads every read over all your nodes at once;
  // =fallback walks your order one node at a time and only moves on when one fails; =paced is the old one-node-per-scan
  // pacing. Your first node stays the send lane. Only the primary does this: a standby keeps its slow pace.
  const FAN = require('./fan.cjs'); let fan = null;
  const scanMode = String(envGet('CHRONOS_SCAN_MODE') || 'burst').toLowerCase();
  if (scanMode !== 'paced') {
    const fallback = scanMode === 'fallback';
    const label = fallback ? 'fallback mode' : 'burst mode';
    try {
      const m = FAN.members(PR.nodeEntries(envGet), envGet, S.cfg.rpcUrl, fallback ? 'fallback' : String(envGet('CHRONOS_BURST_NODES') || 'free').toLowerCase());
      if (m.members.length) {
        fan = new FAN.FanProvider(m.members, { get: envGet, timeoutMs: Math.max(500, Number(envGet('CHRONOS_RPC_TIMEOUT_MS') || FAN.DEFAULT_TIMEOUT_MS)), log, mode: fallback ? 'fallback' : 'fan' });
        log(fallback
          ? `${label}: ${m.members.map((x) => x.key).join(' → ')} — the first live node carries every scan read, the next only when it fails${m.out.length ? ` · not used: ${m.out.map((o) => `${o.key} (${o.why})`).join('; ')}` : ''}`
          : `${label}: ${m.members.map((x) => x.key).join(', ')} share every scan${m.out.length ? ` · not in it: ${m.out.map((o) => `${o.key} (${o.why})`).join('; ')}` : ''}`);
      } else log(`${label}: no node can join it (every node may bill per request or is your send lane): scans stay paced`);
    } catch (e) { fan = null; log(`${label} off: ` + redact(e.message)); }
  }
  S.fan = fan; const bursting = () => !!fan && S.acting !== 'standby';
  const gasDesk = new (require('./gas.cjs').GasDesk)(); // the gas specialist (lib/gas.cjs)
  // tempo: more scanning and more routes quoted while scans find real gaps, back to base when quiet (lib/tempo.cjs)
  const tempo = new (require('./tempo.cjs').Tempo)({ max: envGet('CHRONOS_TEMPO_MAX') === undefined || envGet('CHRONOS_TEMPO_MAX') === '' ? 3 : Number(envGet('CHRONOS_TEMPO_MAX')) }); S.tempo = tempo.status();
  // price-move relay (lib/relay.cjs): pools your node saw move are shared with every engine; moves shared by the others
  // come back here, so a node without log streams re-quotes only what moved
  // chain signals: the engine's own research, or every engine's (your database's chain_trades) when that has more
  const CS = require('./chainsignals.cjs');
  try { S.chainLocal = CS.compute(JSON.parse(fs.readFileSync(path.join(DATA, 'research.json'), 'utf8')).rows || []); } catch (_) { S.chainLocal = null; }
  const refreshSignals = () => { S.chainSignals = CS.pick(S.chainLocal, S.insights && S.insights.chain && S.insights.chain.signals); S.routePrior = CS.prior(S.chainSignals); };
  refreshSignals();
  // one workspace on every device: a .env changed on another device (Syncthing) is checked and applied here by a
  // restart; a broken file is never applied (lib/settingswatch.cjs)
  const SW = new (require('./settingswatch.cjs').SettingsWatch)({ file: live.findEnvFile(), log,
    tell: (title, text) => log(`${title}: ${text}`),
    onChange: () => { log('settings changed on another device: restarting with them'); const r = require('./service.cjs').restartSoon(); if (r !== 'requested') setTimeout(() => process.exit(0), 1000).unref?.(); } }).start();
  S.settingsWatch = () => SW.status();
  const RL = require('./relay.cjs');
  const relayOn = sync.enabled && envGet('CHRONOS_RELAY') !== 'off';
  const relayPub = relayOn ? new RL.Publisher({ enqueue: sync.enqueue }) : null;
  // pool states (lib/poolstate.cjs): the fast lane re-reads only the pools whose Swap/Sync logs moved, and every pool on
  // N blocks / M seconds, a reconnect, a silent or absent log stream, a full scan and a route it would approve
  const PS = require('./poolstate.cjs');
  const poolStates = new PS.PoolStates({ ...PS.fromEnv(envGet), log,
    sources: () => ({ logs: feed ? feed.logStatus() : null, seq: seq ? { up: seq.sockUp, opens: seq.opens } : null, relay: relayIn ? relayIn.status() : null }) });
  const relayIn = relayOn && !S.safe ? new RL.Listener({ url: RL.realtimeUrl(envGet('CHRONOS_SYNC_URL') || SYNC.defaultUrl(), envGet('CHRONOS_PORTAL_PUBLISHABLE_KEY') || require('./realcheck.cjs').PORTAL_KEY), onPools: (ps) => { for (const p of ps) movedPools.add(p); poolStates.noteHint(ps); blockKick = true; nap.wakeIn(0); }, log,
    topics: [{ topic: RL.DECISIONS_TOPIC, onMessage: (m) => agents.decisionHint(m), onJoin: () => agents.decisionsCatchUp() }] }).start() : null; // your decisions: a push, then a signed read
  const feed = wss.length && !S.safe ? new BlockFeed({ urls: wss, onBlock: (n) => { blockKick = true; blockTick = true; if (!blockTickAt) blockTickAt = Date.now(); if (blockWatch) blockWatch.onBlock('arbitrum', n); nap.wakeIn(0); }, onSwap: (a, b) => { movedPools.add(a); poolStates.noteLog(a, b); blockKick = true; if (relayPub) relayPub.moved(a, b); nap.wakeIn(0); }, pools: S.st.markets.map((m) => m.address), log, policy: (u) => PR.feedPolicy(u, envGet) }).start() : null;
  if (!feed) log('no wss:// url set (ARBITRUM_WSS_URL): fast lane runs every ' + HOT_MS + ' ms instead of on every block');
  // the scan trigger: Arbitrum's own sequencer feed (lib/seqfeed.cjs) — free, no key, no quota. A swap in one of your
  // pools is broadcast before the block can be queried, so the scan starts on the event instead of a timer; the RPC
  // block poll stays behind it as the watchdog for a silent feed (a standby device keeps its slow pace).
  const SF = require('./seqfeed.cjs');
  const FEED_MIN_GAP_MS = Math.max(250, Number(envGet('CHRONOS_FEED_MIN_GAP_MS') || 2000));
  const FEED_WATCHDOG_MS = Math.max(5000, Number(envGet('CHRONOS_FEED_WATCHDOG_SEC') || 180) * 1000);
  const FEED_SILENT_SEC = Math.max(5, Number(envGet('CHRONOS_FEED_SILENT_SEC') || 30));
  let seqBlock = 0, seqKick = 0, seqKicks = 0, seqHandled = 0, nextFeedAt = 0, seqQuiet = false, seqLastKind = null;
  // what counts as a swap in our universe: a pool called directly, or a router call whose calldata names two of our
  // tokens (most retail swaps go through routers, so pool-only matching barely ever fires)
  const watchOf = (st) => {
    const pools = st.markets.map((m) => m.address); const tokens = st.tokens || []; const pairs = new Map();
    for (const m of st.markets) { const k = SF.pairKey(m.pair[0], m.pair[1]); if (!pairs.has(k)) pairs.set(k, []); pairs.get(k).push(m.address); }
    return { pools, tokens, pairs };
  };
  const seqOn = !S.safe && S.acting !== 'standby' && envGet('CHRONOS_SEQUENCER_FEED') !== 'off' && SF.available();
  const seq = seqOn ? new SF.SeqFeed({ url: envGet('CHRONOS_FEED_URL') || SF.DEFAULT_URL, ...watchOf(S.st), log,
    // every sequencer block is a block tick (the same kick newHeads gives): fresh prices at once, and the loop's
    // pause ends at once so no timer sits on top of the block
    onBlock: (n) => { seqBlock = n; blockKick = true; blockTick = true; if (!blockTickAt) blockTickAt = Date.now(); if (blockWatch) blockWatch.onBlock('arbitrum', n); nap.wakeIn(0); },
    onSwap: (pools, block, tx, kind) => { for (const p of [].concat(pools)) movedPools.add(p); poolStates.noteHint(pools, block); blockKick = true; seqKick = Date.now(); seqKicks++; seqLastKind = kind;
      if (!swapKick) { swapKick = true; swapKickAt = seqKick; swapKind = kind; }
      // the loop's pause ends when the gate opens, not up to 250 ms later; only while the fast lane can run and pay
      if (!S.paused && budget.canSpendKind('fast', budget.avg('fast') || 2000)) nap.wakeIn(lastFastStart + FAST_MIN_GAP_MS - Date.now()); } }).start() : null;
  S.triggerCounts = { feed: 0, watchdog: 0, poke: 0 };
  const seqDriven = !!seq && String(envGet('CHRONOS_SCAN_TRIGGER') || 'feed').toLowerCase() !== 'poll';
  if (seq) log(seqDriven
    ? `scan trigger: the Arbitrum sequencer feed (free, no key) · a swap in one of your ${S.st.markets.length} pools starts a full scan, at most one every ${FEED_MIN_GAP_MS} ms · poll watchdog ${Math.round(FEED_WATCHDOG_MS / 1000)} s`
    : 'scan trigger: the timer (CHRONOS_SCAN_TRIGGER=poll) · the sequencer feed still drives the fast lane');
  else if (!S.safe) log('sequencer feed off (CHRONOS_SEQUENCER_FEED=off, or no socket client here): scans stay on the timer');
  // Multi-chain price watchers (lib/multiwatch.cjs): one BlockWatch per registered EVM chain (lib/networks.cjs) on one
  // shared RateBudget (lib/ratebudget.cjs, shared state file with autoRenew for idle windows). Every new block starts
  // a fresh Aave oracle read for WETH and USDC at that exact block through Multicall3; every HTTP call (price read and
  // poll-fallback head read) leases from that one budget first, so limits, remaining calls and reset times are shared
  // across chains and hosts and no host is pushed past its documented allowance. Arbitrum blocks are pushed by the
  // feeds above; all chains also have the poll fallback. A fresh Arbitrum read with no feed kick hands on to the fast lane.
  const startPriceWatch = async () => {
    const RB = require('./ratebudget.cjs');
    const rateBudget = new RB.RateBudget({ shared: true, autoRenew: true, actor: 'chronos-engine' });
    const MW = require('./multiwatch.cjs');
    const mw = await MW.createWatchers({ budget: rateBudget, log, onFresh: (chain, res, meta) => {
      if (chain === 'arbitrum' && !S.paused && !S.safe && !blockTick && !blockKick) { blockTick = true; blockTickAt = meta.seenAt || Date.now(); blockKick = true; nap.wakeIn(0); }
    } });
    blockWatch = mw; S.watch = mw.status(); S.watchSummary = mw.summary(); mw.start();
    const offChains = Object.entries(mw.errors).map(([c, e]) => `${c} (${e})`);
    log(`price watchers: ${Object.keys(mw.watchers).join(', ') || 'none'} · Aave oracle WETH/USDC at every new block (Arbitrum pushed by the feeds, all chains poll fallback) · shared rate budget${offChains.length ? ' · off: ' + offChains.join('; ') : ''}`);
  };
  startPriceWatch().catch((e) => log('price watchers off: ' + redact(String((e && e.message) || e))));
  let nextNearMiss = 0, nextScan = 0, nextNodes = Date.now() + 120000, nextRealized = 0, lastVerdict = null, scans = 0;
  // incident resolver: researched resolutions in order, each verified, never repeated; then the AI agent (allowlisted
  // actions only); then you. Every step goes to the log, the portal (agent activity), your phone and your webhook.
  const { Resolver, ACTIONS: _ACTIONS } = require('./resolver.cjs');
  const webhook = require('./webhook.cjs').createWebhook({ url: require('./hookurl.cjs').effective(envGet, 'CHRONOS_ALERT_WEBHOOK_URL'), secret: envGet('CHRONOS_ALERT_WEBHOOK_SECRET'), version: require('../package.json').version, log });
  // which contract you deployed (v1/v2), its Balancer vault and the factories it allows: read hourly, used to build
  // only calls that contract accepts (lib/contractinfo.cjs). Unknown → v1 calls.
  let cInfo = null;
  const contractInfo = async () => {
    if (!contract || !S.st || !S.st.provider) return null;
    try {
      cInfo = await live.contractInfo(S.st.provider, contract.address, S.st.markets); // live.snapshot's copy: hourly, and again on an allowlist event or revert
      if (cInfo) S.contractInfo = { kind: cInfo.kind, vault: cInfo.vault, v4: cInfo.v4 || null, factoriesAllowed: Object.values(cInfo.factories).filter((f) => f.allowed).length, curvePoolsAllowed: Object.values(cInfo.curvePools || {}).filter(Boolean).length };
    } catch (e) { log('contract info: ' + redact(e.shortMessage || e.message)); }
    return cInfo;
  };
  const reinit = async () => { if (watchdog) watchdog.grace(INIT_GRACE_SEC); S.st = await live.init(S.cfg, () => {}); if (executor) executor.rebind(S.st.provider); if (feed) feed.setPools(S.st.markets.map((m) => m.address)); if (seq) seq.setWatch(watchOf(S.st)); return `${S.st.markets.length} pools on ${S.cfg.rpcEnvKey || 'your node'}`; };
  // the handlers a team agent, the analyst and a project-loop instruction may ask for (doAction refuses every other name)
  const TEAM_ACTIONS = ['web-reference-check', 'reinit', 'failover-node', 'backoff', 'reduce-load', 'fast-lane-off', 'clear-market-cache', 'restart-feed', 'scan-now', 'shadow-only', 'flush-sync'];
  const doAction = async (a) => {
    switch (a) {
      case 'web-reference-check': {
        const pub = await fetch('https://arb1.arbitrum.io/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }), signal: AbortSignal.timeout(8000) }).then((r) => r.json()).then((j) => Number(BigInt(j.result))).catch(() => null);
        const mine = S.st && S.st.provider ? await S.st.provider.getBlockNumber().catch(() => null) : null;
        return `public Arbitrum endpoint block ${pub ?? 'unreachable'} · your node block ${mine ?? 'unreachable'}${pub && mine ? ` · behind by ${pub - mine}` : ''}`;
      }
      case 'reinit': return 're-initialised: ' + (await reinit());
      case 'failover-node': {
        const ranked = PR.rankForScanning(nodeEntries(envGet), envGet); // most room first
        const urls = [...new Set(ranked.map((x) => x.url))];
        if (urls.length < 2) throw new Error('only one RPC node is configured (add ARB_RPC_URL_2)');
        const i = urls.indexOf(S.cfg.rpcUrl); const next = urls[(i + 1) % urls.length]; const key = ranked.find((x) => x.url === next).key;
        S.cfg = { ...S.cfg, rpcUrl: next, rpcEnvKey: key, rpcBatchMax: PR.batchMax(next, envGet) };
        return `now using ${key}: ` + (await reinit());
      }
      case 'backoff': S.baseInterval = Math.min(300, S.baseInterval * 2); S.interval = S.baseInterval; return `scans every ${S.interval} s`;
      case 'reduce-load': { const par = Math.max(4, Math.floor((S.cfg.SCAN_PARALLEL || 64) / 2)); S.cfg = { ...S.cfg, SCAN_PARALLEL: par, CONCURRENCY: Math.max(2, Math.floor((S.cfg.CONCURRENCY || 6) / 2)) }; S.fastPausedUntil = Date.now() + 3600000; return `parallel quotes ${par}; fast lane paused 1 h`; }
      case 'fast-lane-off': S.fastPausedUntil = Date.now() + 3600000; return 'fast lane paused for 1 h';
      case 'clear-market-cache': { try { fs.unlinkSync(path.join(DATA, 'markets_cache.json')); } catch (_) { /* none */ } return 'pool list rediscovered: ' + (await reinit()); }
      case 'restart-feed': { const parts = []; if (feed) parts.push(feed.restart()); if (seq) parts.push(seq.restart()); if (!parts.length) throw new Error('no block feed is configured'); return parts.join(' · '); }
      case 'scan-now': nextScan = 0; return 'scan started';
      case 'shadow-only': S.shadowUntil = Date.now() + 3600000; return 'sending paused for 1 h (shadow continues)';
      case 'flush-sync': { await sync.flush(Date.now() + 15000); return `${sync.pending()} row(s) still queued`; }
      case 'prune-logs': { let n = 0; const dir = path.join(DATA, 'logs'); for (const f of (fs.existsSync(dir) ? fs.readdirSync(dir) : [])) { const fp = path.join(dir, f); const st = fs.statSync(fp); if (st.isFile() && st.size > 5e6) { const keep = Buffer.alloc(1e6); const fd = fs.openSync(fp, 'r'); fs.readSync(fd, keep, 0, 1e6, st.size - 1e6); fs.closeSync(fd); fs.writeFileSync(fp, keep); n++; } } return `${n} log file(s) rotated`; }
      case 'restart-engine': { const t = Date.now(); const rs = (agents.st.restarts || []).filter((x) => t - x < 3600000); if (rs.length >= 3) throw new Error('restart cap reached (3 per hour)'); agents.st.restarts = [...rs, t]; agents.save(); agents.wantRestart = 'incident resolver'; stop = true; return 'engine restarting'; }
      default: throw new Error('not an allowlisted action: ' + a);
    }
  };
  const llm = brain.brainReady ? require('./agentllm.cjs').createActionAgent({ chat: (q) => brain.chat(q) }) : null;
  resolver = new Resolver({ dataDir: DATA, act: doAction, agent: llm, report: (kind, p) => {
    const line = `resolver ${kind}: ${p.problem}${p.action ? ' · ' + p.action : ''}${p.outcome ? ' · ' + p.outcome : ''}${p.evidence ? ' · ' + p.evidence : ''}${p.why ? ' · ' + p.why : ''}`;
    baseLog(line);
    agents.event('resolver', kind === 'escalated' ? 'critical' : kind === 'resolved' ? 'info' : 'warn', p.problem, line.slice(9, 300), { action: p.action || null, outcome: p.outcome || kind });
    if (kind === 'escalated') notifier.send({ id: 'esc:' + p.problem, title: `Chronos needs you: ${p.symptom.replace(/`/g, '')}`, text: `${p.why}. ${p.you}. Run: chronos assist`, level: 'error' }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
    if (kind === 'resolved') notifier.send({ id: 'fix:' + p.problem, title: `Chronos fixed: ${p.symptom.replace(/`/g, '')}`, text: `by ${p.how}`, minIntervalMs: 60000 }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
    if (webhook) webhook(kind, p).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
  } });
  let feedDownSince = 0;
  // the company: departments report to the VP, the VP decides, delegates and verifies; you get the daily report and
  // the three kinds of immediate alerts (database down, money lost, money made)
  // the honeycomb mind-state (task-driven, collapses on acceptance) and the documentation archive for the analyst
  const mind = new (require('./mind.cjs').Mind)({ dataDir: DATA, max: Math.min(400, Math.max(40, Number(envGet('CHRONOS_MIND_MAX_CELLS')) || 120)) });
  let archiveCache = null; const kb = () => (archiveCache = archiveCache || require('./knowledge.cjs').archive(envGet, { workspace: live.workspaceDir(envFile) }));
  const { Company } = require('./company.cjs');
  const ENVF = require('./envfile.cjs');
  // competitor research (lib/research.cjs): flash loans and own-capital cycles from the chain, pooled in your
  // chain_trades table. Runs by itself every RESEARCH_EVERY_MIN (default 60) on your primary device, and when the VP
  // asks; one at a time.
  let researching = false, nextResearch = Date.now() + 5 * 60000;
  const researchNow = async () => {
    if (S.acting !== 'primary') return 'skipped: research runs on your primary device';
    if (!S.st || !S.st.provider) return 'skipped: chain not connected';
    if (researching) return 'skipped: research already running';
    researching = true;
    try {
      const R = require('./research.cjs'); const weth = S.st.assets.find((a) => a.address === live.WETH);
      const venues = V.loadList(live.VENUES_FILE);
      const r = await R.run({ logsChunk: PR.logsMaxBlocks(S.cfg.rpcUrl, envGet) || 2000, provider: S.st.provider, aavePool: live.AAVE, balancerVault: S.st.balancer ? S.st.balancer.vault : null, morpho: live.MORPHO, venues, assets: S.st.assets, ethPrice8: weth ? weth.price8 : 0n, hours: 6, maxTx: 60, swapBlocks: Math.max(0, Number(envGet('RESEARCH_SWAP_BLOCKS') || 600)), log });
      fs.writeFileSync(path.join(DATA, 'research.json'), JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? v.toString() : v)), { mode: 0o600 });
      let sent = 0; if (sync.enabled) for (const row of r.rows || []) { const x = SYNC.MAP.chainTrade(row); if (x) { sync.enqueue('chain_trades', x); sent++; } } // every engine's research, pooled in your database
      S.chainLocal = CS.compute(r.rows || []); refreshSignals();
      S.research = { at: Date.now(), txs: r.transactions, profitable: r.profitableAfterGas, synced: sent };
      return `${r.transactions} arbitrage tx read (flash loans and own capital), ${r.profitableAfterGas} profitable after gas, ${r.venuesYouLack.length} venue(s) we lack, ${sent} sent to chain_trades`;
    } catch (e) { S.research = { at: Date.now(), error: redact(e.message) }; return 'research failed: ' + redact(e.message); } finally { researching = false; }
  };

  // 1inch, on its own slow timer (lib/oneinch.cjs): the routable sources diffed against venues.json and the tokens it
  // marks fee-on-transfer. Not on a block, not in a scan, not in a send - the ingested assessment rules that out, and
  // the cadence floor lives in the module, so no setting can turn it into a fast loop.
  let nextOneInch = Date.now() + 10 * 60000;
  const oneInchNow = async () => {
    if (S.acting !== 'primary') return 'skipped: the slow loop runs on your primary device';
    const O = require('./oneinch.cjs');
    const everyMin = Math.max(O.MIN_EVERY_MIN, Number(envGet('ONEINCH_EVERY_MIN') || O.DEFAULT_EVERY_MIN));
    const last = O.state(DATA);
    if (!O.due(last && last.at, everyMin, Date.now())) return 'skipped: not due yet';
    const r = await O.run({ get: envGet, dataDir: DATA, venues: V.loadList(live.VENUES_FILE) });
    if (r.status !== 'ok' && r.status !== 'not-saved') return r.status + ': ' + r.detail;
    if (r.newFamilies.length) notifier.send({ id: 'oneinch', title: 'Chronos: 1inch routes through a family you have no venue for', text: `${r.newFamilies.slice(0, 8).join(', ')}${r.newFamilies.length > 8 ? ` (+${r.newFamilies.length - 8} more)` : ''}. ${r.sources} routable sources, ${r.matched} of them here. Nothing was changed: resolve a venue only if its pools are worth it.`, level: 'info', minIntervalMs: 24 * 3600000 }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:oneinch', e));
    return `${r.sources} sources, ${r.matched} here, ${r.newFamilies.length} new famil${r.newFamilies.length === 1 ? 'y' : 'ies'}, ${r.foT} fee-on-transfer`;
  };

  const company = new Company({
    dataDir: DATA, mind, reportAt: envGet('CHRONOS_REPORT_TIME') || '07:30', tz: envGet('CHRONOS_TZ') || 'America/Los_Angeles',
    applyEnv: (key, value) => {
      try { const doc = ENVF.load(envFile); ENVF.set(doc, key, String(value)); ENVF.save(doc); } catch (e) { return 'not applied: ' + redact(e.message); }
      agents.wantRestart = 'VP changed ' + key; stop = true; // the engine restarts cleanly to load it
      return `applied: ${key}=${value} (engine restarts to load it)`;
    },
    delegate: async (task, { reports, ...extra }) => {
      if (task === 'research') return researchNow();
      if (task === 'verify-real') {
        const RC = require('./realcheck.cjs');
        // every check except the two test pings (they would ping you daily); results land in data/live/realcheck.json
        const r = await RC.verifyReal({ envFile, dataDir: DATA, only: Object.keys(RC.CHECKS).filter((k) => k !== 'phone-notify' && k !== 'notify-webhook') }); // no daily test pings
        const n = (st) => r.results.filter((x) => x.status === st).length;
        return `${n('pass')} pass, ${n('fail')} fail${n('fail') ? ' (' + r.results.filter((x) => x.status === 'fail').map((x) => x.id).join(', ') + ')' : ''}, ${n('not run')} not run`;
      }
      if (task === 'scan-now') { nextScan = 0; return 'scan started'; } // the VP's success push
      if (task.startsWith('act:')) return doAction(task.slice(4)); // a team agent's skill: allowlisted actions only (doAction refuses the rest)
      if (task === 'analyse') { // the AI analyst (lib/vpagent.cjs), allowlisted tools only
        const RC = require('./realcheck.cjs'); const BS = require('./blockscout.cjs'); const base = BS.baseUrl(envGet);
        const analyst = require('./vpagent.cjs').createAnalyst({ brain: S.brain, archive: kb(), mind, logTail: () => ring, lastAudit: () => S.audit || null, bs: base ? new BS.Blockscout(base) : null,
          checks: Object.keys(RC.CHECKS).filter((k) => k !== 'phone-notify' && k !== 'notify-webhook'), runCheck: async (id) => (await RC.verifyReal({ envFile, dataDir: null, only: [id] })).results[0],
          actions: TEAM_ACTIONS, act: doAction,
          propose: (k, v, why) => company.propose(k, v, why) });
        if (!analyst) return { answer: null, why: 'no AI key works (OPENROUTER_API_KEY… / ANTHROPIC_API_KEY)' };
        return analyst(extra.question || 'What is the next step to real profit?');
      }
      if (task === 'audit') { // after every VP task: your checks + Blockscout + the road reassessed (lib/vpaudit.cjs)
        const BS = require('./blockscout.cjs'); const base = BS.baseUrl(envGet); const RC = require('./realcheck.cjs');
        const lastRc = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'live', 'realcheck.json'), 'utf8')); } catch (_) { return null; } })();
        const rcFresh = lastRc && lastRc.at && Date.now() - Date.parse(lastRc.at) < 2 * 3600000; // a full run at most every 2 h; between, the last one counts
        const a = await require('./vpaudit.cjs').audit({
          get: envGet, provider: S.st && S.st.provider, bs: base ? new BS.Blockscout(base) : null, owner: require('./keystore.cjs').ownerAddress(DATA), realized: S.realized,
          verifyReal: async () => (rcFresh ? lastRc : RC.verifyReal({ envFile, dataDir: DATA, only: Object.keys(RC.CHECKS).filter((k) => k !== 'phone-notify' && k !== 'notify-webhook') })),
          road: extra.road || [], trading: { ...reports.trading.kpis, brokenPools: S.res && S.res.indicators && S.res.indicators.brokenPools ? S.res.indicators.brokenPools.length : 0 }, after: extra.after || [], now: Date.now(),
        });
        S.audit = a; try { fs.writeFileSync(path.join(DATA, 'audit.json'), JSON.stringify(a, null, 2), { mode: 0o600 }); } catch (_) { /* shown in the dashboard anyway */ }
        if (sync.enabled) sync.enqueue('reports', { day: company.localDay(Date.now()), kind: 'audit', title: a.fail ? `Audit: ${a.fail} problem(s)` : 'Audit: clean', body: a, critical: a.fail > 0 });
        log(a.line);
        return a;
      }
      if (task === 'flush-sync') { await sync.flush(Date.now() + 15000); return `${sync.pending()} row(s) still queued`; }
      if (task === 'build-request') {
        const T = reports.trading.kpis;
        const ask = { blocker: T.topBlocker, bestBlockedUsd: T.topBlockerBestUsd, rawGaps: T.rawGaps, approved: T.approved, research: reports.research.kpis };
        if (sync.enabled) sync.enqueue('reports', { day: company.localDay(Date.now()), kind: 'build-request', title: 'VP build request', body: ask, critical: false });
        return 'build request posted for the builder: ' + JSON.stringify(ask).slice(0, 200);
      }
      return 'unknown task';
    },
    alert: (level, title, text) => {
      // milestone notices replace each other on the phone (one 'road to cash' notification, always current)
      notifier.send({ id: level === 'milestone' ? 'co:road' : level === 'audit' || /^Audit:/.test(title) ? 'co:audit' : level === 'success' ? 'co:success:' + title : 'co:' + title, title, text, level: level === 'critical' ? 'error' : 'info', minIntervalMs: 0 }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
      if (webhook) webhook(level === 'report' ? 'daily-report' : 'alert', { level, title, text }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
    },
    report: (kind, e) => {
      agents.event(e.by || (kind === 'daily-report' ? 'vp' : 'company'), kind === 'alert' && e.level === 'critical' ? 'critical' : 'info', kind, String(e.what || e.title || e.task || e.change || kind).slice(0, 300), { outcome: e.outcome || 'none' });
      if (sync.enabled && (kind === 'daily-report' || kind === 'alert')) sync.enqueue('reports', { day: e.day || company.localDay(Date.now()), kind, title: e.title || 'Daily report', body: e, critical: kind === 'alert' && e.level === 'critical' });
    },
  });
  let nextCompany = 0;

  if (executor) { S.execInfo = await executor.readiness(); nextExecCheck = Date.now() + 60000; }
  let pausedBefore = null, pass = 0;
  let nextBeatWatch = Date.now() + BEAT_WATCH_EVERY_MS;
  if (watchdog) watchdog.beat(false);
  while (!stop) {
    // The heartbeat is the first thing in the pass: if the scan, a chain call or the process itself dies, the row still
    // says which service, mode, pass, block and time it had reached. A failed write is logged, never fatal (lib/beat.cjs).
    // It is written when the mode, status, version, paused flag or block bucket changed, else once per minimum gap, so a
    // pass that follows a gap of at least the minimum still writes first and a dying engine's last state is recorded.
    pass++;
    { const beatRes = await require('./beat.cjs').beatPass({ beat, cadence: beatCadence, pass, mode: S.mode && S.mode.mode, status: beatStatus(S), paused: LS.control.isPaused(DATA), lastBlock: (S.res && S.res.blockNumber) || (S.feedStatus && S.feedStatus.lastBlock) || null, detail: () => portalDetail(S, DATA) });
      if (!beatRes.ok && !beatRes.skipped) log(`heartbeat not written${beatRes.queued ? ' (queued on the signed route)' : ''}: ${beatRes.why}${beatRes.retryInMs ? ` · next try in ${Math.round(beatRes.retryInMs / 1000)} s` : ''}`); }
    if (watchdog) watchdog.beat(false); S.spend = spend.today(); S.watchdog = watchdog ? watchdog.status() : { on: false };
    if (Date.now() >= nextBeatWatch) {
      nextBeatWatch = Date.now() + BEAT_WATCH_EVERY_MS;
      const beatWatch = await require('./beat.cjs').heartbeatWatch({
        get: envGet,
        alert: (event) => notifier.send({ id: event.id, title: event.title, text: event.text, level: event.level }),
      });
      if (!beatWatch.ok) log(beatWatch.message);
    }
    S.feedStatus = mergeFeeds(feed ? feed.status() : null, seq ? seq.status() : null);
    if (blockWatch) blockWatch.setSocketUp('arbitrum', !!(feed && feed.status().up || seq && seq.sockUp));
    if (seq) {
      seq.latency = SF.latencyStats(S.feedLatency); seq.swapLatency = SF.latencyStats(S.swapLatency);
      const silent = seq.status().silentSec;
      if (seq.sockUp && silent !== null && silent > FEED_SILENT_SEC && !seqQuiet) { seqQuiet = true; log(`sequencer feed silent ${silent} s: the RPC poll carries the scans until it speaks again`); }
      if (seq.sockUp && silent !== null && silent <= 5 && seqQuiet) { seqQuiet = false; log('sequencer feed is speaking again: it is the scan trigger'); }
      // the block number: from the sequencer feed while it speaks (newHeads off on every wss feed, billed per block),
      // from newHeads again the moment it goes silent or drops (lib/blockfeed.cjs steerHeads)
      if (feed) BFS.steerHeads(feed, seq, { limitSec: FEED_SILENT_SEC, quiet: seqQuiet });
    }
    S.relay = relayOn ? { publisher: relayPub.status(), listener: relayIn ? relayIn.status() : null, decisions: agents.decisionsStatus() } : null;
    S.paused = LS.control.isPaused(DATA);
    const pauseChanged = pausedBefore !== null && S.paused !== pausedBefore; pausedBefore = S.paused;
    let refresh = pauseChanged;
    const poke = LS.control.takePoke(DATA);
    // a swap in one of your pools starts a full scan at once (at most one every CHRONOS_FEED_MIN_GAP_MS); the timer is
    // only the watchdog: it fires when the feed has been quiet and nothing moved
    const feedWanted = seqDriven && !S.consecutiveErrors && seqKicks > seqHandled && Date.now() >= nextFeedAt;
    // the month's CU is checked before every full scan: a scan that cannot be paid for waits for the month to roll over
    const cuFullEst = budget.avg('full') || 69000;
    if (!S.paused && !budget.canSpendKind('full', cuFullEst) && (feedWanted || poke || Date.now() >= nextScan)) {
      nextScan = Date.now() + 3600000;
      if (Date.now() >= nextBudgetNote) { nextBudgetNote = Date.now() + 6 * 3600000; const b = budget.status(); log(`CU budget spent for ${b.month}: ${b.used} of ${b.cap} CU (${b.pct}%) · no scan until the month rolls over · set CHRONOS_CU_BUDGET_MONTH if your plan has more`); }
    }
    if (!S.paused && budget.canSpendKind('full', cuFullEst) && (feedWanted || poke || Date.now() >= nextScan)) {
      S.scanning = true; publish();
      const why = feedWanted ? 'feed' : poke ? 'poke' : 'poll';
      const kickedAt = seqKick, scanStart = Date.now();
      S.triggerCounts[why === 'poll' ? 'watchdog' : why] = (S.triggerCounts[why === 'poll' ? 'watchdog' : why] || 0) + 1;
      if (feedWanted) seqHandled = seqKicks;
      // how often the trigger actually fires, against the watchdog that runs when nothing in your pools traded
      if (why === 'poll' && seqDriven) {
        const quiet = seq.lastFrameAt ? Math.round((Date.now() - seq.lastFrameAt) / 1000) : null;
        log(`watchdog scan: ${quiet === null ? 'the feed was not up yet' : `no swap in your pools for ${quiet} s`} · feed ${S.triggerCounts.feed} · watchdog ${S.triggerCounts.watchdog} · swaps seen ${seq.matched} (pool ${seq.matchedPool}, router ${seq.matchedRouter})`);
      }
      let waitMs = null, pn = null, before = null;
      try {
        S.progress = { phase: 'start', done: 0, total: 0 };
        let scanProvider;
        if (bursting()) { scanProvider = fan; S.scanNode = 'burst (' + fan.members.length + ' nodes)'; }
        else {
          const pk = pool.nodes.length ? pool.pick() : null;
          if (pk && pk.wait) { waitMs = pk.wait; throw Object.assign(new Error('every node is at its plan pace'), { poolWait: true }); }
          pn = pk ? pk.node : null;
          scanProvider = pn ? await pool.provider(pn) : S.st.provider;
          before = pn ? pool.snap(pn) : null; S.scanNode = pn ? pn.key : S.cfg.rpcEnvKey;
        }
        const deps = await live.snapshot(S.cfg, S.st, scanProvider, { pools: poolStates, full: 'scan' });
        deps.routePrior = S.routePrior; // chain signals: winners' route shapes quoted first
        deps.contract = await contractInfo();
        let lastProg = 0;
        deps.onProgress = (p) => { S.progress = p; if (watchdog) watchdog.beat(true); if (Date.now() - lastProg > 400) { lastProg = Date.now(); publish(); } };
        deps.gasUnits = gasDesk.unitsMap();
        const res = await runScan({ ...S.cfg, SCAN_QUOTE_CYCLES: tempo.quotes(S.cfg.SCAN_QUOTE_CYCLES || process.env.SCAN_QUOTE_CYCLES || 400) }, deps);
        { const tp = tempo.observe(res); S.tempo = tempo.status(); if (tp.changed) log(`tempo ${tp.level}/3: ${tp.why} · scans every ${tempo.interval(S.baseInterval)} s, ${tempo.quotes(S.cfg.SCAN_QUOTE_CYCLES || 400)} routes quoted`); }
        gasDesk.observePrice(res.gasGwei); S.gas = gasDesk.status({ executorEth: S.execInfo && Number.isFinite(S.execInfo.gasEth) ? S.execInfo.gasEth : null, gasGwei: res.gasGwei, ethUsd: deps.ethUsd, assumedUnits: S.cfg.GAS_UNITS_ASSUMED });
        S.res = res; S.error = null; S.consecutiveErrors = 0; S.interval = S.baseInterval; S.lastScanAt = Date.now(); S.lastQuotes = { n: deps.counter.n, fail: deps.counter.fail };
        // one line per scan, in a fixed shape: `chronos cadence` reads these to show the real gap between scans (2.9.50)
        log(`scan ok · block ${res.blockNumber} · ${res.tookMs} ms · ${deps.counter.n} quotes · node ${S.scanNode || S.cfg.rpcEnvKey || '?'}`);
        { const cu = budget.spend('full', (deps.counter.n || 0) * CUB.CU_PER_CALL); S.budget = budget.status();
          log(`CU budget: this scan ${cu} CU · month ${S.budget.used} of ${S.budget.cap} (${S.budget.pct}%) · full ${S.budget.full.n} · fast ${S.budget.fast.n}`); }
        // what this node billed for the scan decides when it may scan again (its plan); the fast lane runs on the init
        // node every block, so it pauses while that node is on a metered plan's pace
        if (pn) { pool.done(pn, before); if (pn.url === S.cfg.rpcUrl && pn.paceS) S.fastPausedUntil = Math.max(S.fastPausedUntil || 0, pn.nextAt); }
        const fresh = S.session.add(res);
        const best = res.candidates[0];
        const rec = { t: Date.now(), block: res.blockNumber, gas: res.gasGwei, best: best ? best.netUsd : null, approved: res.approved, ms: res.tookMs, quotes: deps.counter.n, fails: deps.counter.fail, sp: ((res.indicators && res.indicators.spreads) || []).slice(0, 8).map((x) => [x.pair.join('/'), x.bps]), near: res.indicators && res.indicators.cycles ? res.indicators.cycles.nearMiss10bps : null };
        for (const c of res.candidates) if (c.approved && c.netUsd > 0) sync.enqueue('opportunities', SYNC.MAP.opportunity({ ...c, routeKey: routeKey(c) }, res.blockNumber, Date.now()));
        // every failed route mirrored: its opposite direction (quoted in the same scan) is checked and, when it pays,
        // you are told and the success webhook fires (lib/mirror.cjs)
        try { S.mirror = S.mirror || {}; const mr = require('./mirror.cjs').capitalize(S.mirror, res, S.cfg.MIN_NET_PROFIT_USD, { now: Date.now(), webhook,
          notify: (level, title, text) => notifier.send({ id: 'mirror:' + title, title, text, level: 'info', minIntervalMs: 0 }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e)) });
          S.mirrorFired = (S.mirrorFired || []).concat(mr.fired); } catch (e) { log('mirror pass failed ' + redact(e.message)); }
        // path to profit: the 10 closest routes with their cost breakdown, every 5 minutes (portal, insights function)
        if (Date.now() >= nextNearMiss) {
          nextNearMiss = Date.now() + 300000; const INS = require('./insights.cjs');
          for (const r of INS.nearMisses(res, S.cfg.MIN_NET_PROFIT_USD)) sync.enqueue('route_stats', r);
          INS.fetchInsights(sync).then((j) => {
            if (j) { S.insights = j; S.lastDbOkAt = Date.now(); refreshSignals(); }
            // role: a standby takes over when the primary is silent for 10 min, and hands back when it reports again
            const d = ROLES.decide({ role: S.role, me: 'chronos-engine@' + DV.engineName(), engines: j && Array.isArray(j.engines) ? j.engines : null });
            if (d.acting !== S.acting) { log(`role: ${d.why}`); S.acting = d.acting; S.baseInterval = S.thresholds.interval * (S.acting === 'standby' ? ROLES.STANDBY_INTERVAL_FACTOR : 1); S.interval = S.baseInterval; }
            S.roleWhy = d.why;
          }).catch((e) => { require('./strict.cjs').noteSuppressed('daemon:insights', e); log('portal insights not read: ' + redactMsg(e)); }); // all engines, from your portal database
        }
        try { history.append(DATA, rec); } catch (_) { /* history is optional */ }
        S.history.push(rec); if (S.history.length > 240) S.history.shift();
        for (const e of fresh) await notifier.send({ id: 'ep:' + e.route, title: 'Opportunity passed every guardrail', text: `${e.route.split('|')[0].replace('>', ' → ')} · net $${e.netUsd.toFixed(2)} at block ${e.block} (a quote; nothing was sent)`, minIntervalMs: 30 * 60000 });
        await act(res, deps, why === 'feed' ? kickedAt : null);
        S.hot = new Set(res.hot || []); nextHot = Date.now() + HOT_MS;
        scans++; refresh = true;
        // what the trigger actually buys: the gap between the swap being sequenced and the scan starting, and the scan
        if (why === 'feed') {
          const ms = Math.max(0, scanStart - kickedAt);
          S.feedLatency = (S.feedLatency || []).concat({ at: Date.now(), ms, scanMs: res.tookMs, block: res.blockNumber }).slice(-240);
          S.feedTriggered = (S.feedTriggered || 0) + 1;
          log(`feed → scan ${ms} ms · ${seqLastKind === 'router' ? 'router' : 'pool'} swap · sequencer block ${seqBlock || '?'} → scan block ${res.blockNumber} · scan ${res.tookMs} ms · feed ${S.triggerCounts.feed} vs watchdog ${S.triggerCounts.watchdog}`);
        }
      } catch (e) {
        if (e.poolWait) { S.scanning = false; S.progress = null; nextScan = Date.now() + waitMs; S.poolWaitMs = waitMs; if (waitMs >= 5000) log(`plan pace: every node is at its plan pace; next scan in ${Math.ceil(waitMs / 1000)} s`); continue; } // logged so a long gap can name its reason (chronos cadence)
        if (e.allCooling || (e.error && e.error.allCooling)) { S.scanning = false; S.progress = null; const w = e.waitMs || (e.error && e.error.waitMs) || 1000; nextScan = Date.now() + w; S.poolWaitMs = w; log(`burst: every node is cooling down; next scan in ${Math.ceil(w / 1000)} s`); continue; }
        // a node failed: it cools down and the scan is retried on the next node now (a limit is not a failure)
        if (pn && pool.nodes.length > 1) {
          const ms = pool.failed(pn, e); const next = pool.pick();
          log(`${pn.key} ${PR.isLimitError(e.shortMessage || e.message) ? 'is at its plan limit' : 'failed: ' + redact(e.shortMessage || e.message).slice(0, 60)}: resting ${Math.round(ms / 1000)} s; ${next.node ? 'retrying the scan on ' + next.node.key : 'next node in ' + Math.round(next.wait / 1000) + ' s'}`);
          if (next.node) { next.node.usedAt = 0; S.scanning = false; S.progress = null; nextScan = Date.now(); continue; }
        }
        if (pn && pool.nodes.length === 1) pool.failed(pn, e);
        S.consecutiveErrors++; S.session.error(); S.error = redact(e.shortMessage || e.message); log('scan error ' + S.error);
        // pre-coded resolution: re-initialise, then back off, then alert (never spin on a dead node)
        const a = RM.scanFailure(S.consecutiveErrors, S.baseInterval, { maxEvery: envGet('CHRONOS_REINIT_MAX_EVERY') });
        if (a.reinit) { try { if (watchdog) watchdog.grace(INIT_GRACE_SEC); S.st = await live.init(S.cfg, () => {}); if (executor) executor.rebind(S.st.provider); log('auto-fix: chain connection re-initialised after ' + S.consecutiveErrors + ' failed scans · next re-initialise after ' + a.nextReinit); agents.event('remedy', 'warn', 'scan-error', 're-initialised the chain connection', { action: 'reinit', outcome: 'done' }); } catch (e2) { log('auto-fix: re-initialise failed ' + redact(e2.shortMessage || e2.message) + ' · next try after ' + a.nextReinit + ' failed scans'); } }
        if (a.interval !== S.interval) { S.interval = a.interval; log(`auto-fix: backing off, next scan in ${S.interval} s`); }
        if (a.alert) await notifier.send({ id: 'scan-errors', title: 'Chronos: scans keep failing', text: `${S.consecutiveErrors} in a row: ${S.error}. Run: chronos assist`, level: 'error' });
      }
      // burst: the next scan starts as soon as this one ends (CHRONOS_BURST_GAP_MS, default 0); errors still back off
      S.scanning = false; S.progress = null;
      // on the feed the next full scan waits for the next swap; the timer below is the watchdog for a quiet market
      nextFeedAt = Date.now() + FEED_MIN_GAP_MS;
      // the watchdog is stretched to whatever the budget's full-scan share can afford over a month: the gap is what pays
      // for the fast lane's reserved share, so pacing and reservation always add up to the same month
      const watchdogMs = Math.max(FEED_WATCHDOG_MS, budget.paceMs(budget.avg('full') || 69000));
      nextScan = Date.now() + (S.consecutiveErrors ? S.interval * 1000 : seqDriven ? watchdogMs : bursting() ? Math.max(0, Number(envGet('CHRONOS_BURST_GAP_MS') || 0)) : tempo.interval(S.interval) * 1000); // tempo only while scans succeed
      // router attribution makes the feed kick often (dozens a minute), so the fast lane keeps its own floors: a swap in
      // one of your pools starts a re-check at most once per CHRONOS_FAST_MIN_GAP_MS, a block or the timer once per
      // HOT_SCAN_MS, however many arrive. Every re-check is paid from the fast lane's own share of the month's CU
      // (CHRONOS_FAST_BUDGET_PCT): the swap-started ones spend that share sooner, never more of the month, and when it
      // is spent the fast lane pauses as before (the check below) while the full scans keep theirs.
    } else if (!S.paused && (bursting() || !((S.fastPausedUntil || 0) > Date.now())) && (S.hot.size || movedPools.size || ((feed || seq) && S.st)) && (((feed && feed.status().up) || (seq && seq.sockUp)) ? blockKick : HOT_MS > 0) && FG.due({ now: Date.now(), swapKick, blockKick, lastFastStart, gapMs: FAST_MIN_GAP_MS, nextHot }) && Date.now() < nextScan - 500) {
      // fast lane: the closest cycles plus every cycle through a pool that just moved, at the newest block
      // (at once on every new block, else on a swap in your pools, else every HOT_SCAN_MS)
      const fastAt = Date.now(), detectAt = swapKick ? swapKickAt : null, kickKind = swapKind;
      const blockTriggered = blockTick, blockSeenAt = blockTickAt || fastAt;
      blockTick = false; blockTickAt = 0; blockKick = false; nextHot = fastAt + HOT_MS; lastFastStart = fastAt; swapKick = false;
      if (!budget.canSpendKind('fast', budget.avg('fast') || 2000)) {
        if (Date.now() >= nextFastNote) { nextFastNote = Date.now() + 600000; const b = budget.status(); log(`fast lane paused: this month's CU is spent (${b.used} of ${b.cap}, ${b.pct}%) · the watchdog scans keep their share · set CHRONOS_CU_BUDGET_MONTH for a bigger plan`); }
      } else try {
        const moved = movedPools.size ? new Set(S.st.markets.filter((m) => movedPools.has(m.address.toLowerCase())).map((m) => m.id)) : null; movedPools.clear();
        const fastScan = async (full) => {
          const deps = await live.snapshot(S.cfg, S.st, bursting() ? fan : undefined, { pools: poolStates, full });
          deps.routePrior = S.routePrior; // chain signals: winners' route shapes quoted first
          deps.contract = await contractInfo();
          deps.onlyKeys = S.hot;
          if (moved) deps.movedMarkets = moved; // pools that just traded (streamed over websocket): every cycle through them is re-checked now
          const res = await runScan({ ...S.cfg, SCAN_FLIP_TOP: Math.min(S.hot.size, 20) }, deps);
          budget.spend('fast', (deps.counter.n || 0) * CUB.CU_PER_CALL); S.budget = budget.status();
          return { deps, res };
        };
        // a block tick reads every pool fresh at that block (full read 'block'), so a new block never decides on kept
        // pool prices; a swap tick or timer tick keeps the kept states. A route this tick would approve is decided on
        // a full read: every pool re-read from chain at one new block and the scan run again; only that scan's
        // approvals are recorded and acted on (lib/poolstate.cjs freshIfApproved)
        const f = await PS.freshIfApproved({ ...(await fastScan(blockTriggered ? 'block' : null)), tracker: poolStates, rerun: () => fastScan('approve') });
        const { deps, res } = f; S.poolStates = poolStates.status();
        if (blockTriggered) {
          // what the block trigger buys: the gap between the engine seeing the new block and fresh prices in hand
          const ms = Math.max(0, Date.now() - blockSeenAt);
          S.blockTriggers = (S.blockTriggers || 0) + 1;
          S.blockLatency = (S.blockLatency || []).concat({ at: Date.now(), block: res.blockNumber, ms, scanMs: res.tookMs, poolRead: deps.poolRead && deps.poolRead.why ? deps.poolRead.why : null, host: 'fresh' }).slice(-240);
          S.blockLatencyStats = BW.summarize(S.blockLatency);
          log(`block → fresh prices ${ms} ms · block ${res.blockNumber} · pools read fresh (${deps.poolRead && deps.poolRead.why ? deps.poolRead.why : 'every pool'}) · re-check ${res.tookMs} ms`);
        }
        if (f.requoted) log(`fast lane: a route approved at block ${f.was.block} on kept pool states was decided again on every pool read at block ${res.blockNumber}: ${res.approved ? res.approved + ' still approved' : 'no longer approved'}`);
        S.hotRes = { at: Date.now(), block: res.blockNumber, approved: res.approved, best: res.candidates[0] ? res.candidates[0].netUsd : null, ms: res.tookMs, poolRead: deps.poolRead };
        // what the swap gate buys: the gap between the feed seeing the swap and the fast re-check starting
        if (detectAt !== null) {
          const ms = Math.max(0, fastAt - detectAt);
          S.swapLatency = (S.swapLatency || []).concat({ at: Date.now(), ms, scanMs: res.tookMs, block: res.blockNumber }).slice(-240);
          log(`swap → fast re-check ${ms} ms · ${kickKind === 'router' ? 'router' : 'pool'} swap · sequencer block ${seqBlock || '?'} → re-check block ${res.blockNumber} · re-check ${res.tookMs} ms · gap ${FAST_MIN_GAP_MS} ms`);
        }
        if (res.approved) { for (const c of res.candidates) if (c.approved && c.netUsd > 0) sync.enqueue('opportunities', SYNC.MAP.opportunity({ ...c, routeKey: routeKey(c) }, res.blockNumber, Date.now())); await act(res, deps, detectAt); }
      } catch (e) { log('fast re-check error ' + redact(e.shortMessage || e.message)); }
      try { fs.writeFileSync(path.join(DATA, 'measure_summary.json'), JSON.stringify({ source: 'chronos engine', at: new Date().toISOString(), ...S.session.summary(S.thresholds), edge: S.session.edge() }, null, 2)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* optional */ }
    }
    if (Date.now() >= nextResearch) { nextResearch = Date.now() + Math.max(10, Number(envGet('RESEARCH_EVERY_MIN') || 60)) * 60000; researchNow().then((m) => log('research: ' + m), (e) => { require('./strict.cjs').noteSuppressed('daemon:research', e); log('research failed: ' + require('./safety.cjs').redact(String((e && e.message) || e)).slice(0, 160)); }); }
    if (Date.now() >= nextOneInch) { nextOneInch = Date.now() + 60000; oneInchNow().then((m) => log('1inch: ' + m), (e) => { require('./strict.cjs').noteSuppressed('daemon:oneinch', e); log('1inch slow loop failed: ' + redact(String((e && e.message) || e)).slice(0, 160)); }); }
    // executor readiness, shadow statistics and the automatic shadow ↔ live switch
    if (executor && Date.now() >= nextExecCheck) {
      nextExecCheck = Date.now() + 60000; S.execInfo = await executor.readiness();
      // the phone's key agent is locked (a restart): trading is held; you are told at once and every 3 h until unlocked
      if (S.execInfo && /key agent is not running/.test(S.execInfo.why || '')) notifier.send({ id: 'executor-locked', title: 'Chronos: executor key is locked', text: 'Trading is held (nothing is sent) until you unlock it: open Termux and run chronos executor unlock.', level: 'error', minIntervalMs: 3 * 3600000 }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e));
    }
    if (!executor && !S.execInfo) S.execInfo = { executorReady: false, why: kmsKey ? 'set CHRONOS_FLASH_ARB_ADDRESS (your contract) too' : contract ? 'no executor key yet: chronos executor import (your key, on this phone) or cloud/gcp-setup.sh (Cloud KMS)' : 'no contract address set', address: executorAddress };
    S.shadowStats = MODE.shadowStats(S.shadowRuns.filter((x) => x.at > freshAfter));
    {
      const before = S.mode.mode;
      S.mode = MODE.evaluate({ policy: EP.policy, goMinUsdPerDay: S.thresholds.GO_MIN_USD_PER_DAY, maxDailyDrawdownUsd: S.cfg.MAX_DAILY_DRAWDOWN_USD, exec: S.execInfo, shadow: S.shadowStats, live: executor ? executor.today() : null, prev: S.mode, killed: fs.existsSync(killFile) || !!S.safe || (S.shadowUntil || 0) > Date.now(), gasEth: S.execInfo && S.execInfo.gasEth !== undefined ? S.execInfo.gasEth : null });
      if (before !== S.mode.mode) {
        if (S.mode.mode === 'SHADOW' && executor) { if (/reverts/.test(S.mode.heldWhy || '')) freshAfter = Date.now(); executor.resetReverts(); }
        await notifier.send({ id: 'mode', title: S.mode.mode === 'LIVE' ? 'Chronos is LIVE: sending profitable trades' : 'Chronos back to SHADOW', text: S.mode.mode === 'LIVE' ? 'Shadow wins, win rate and simulated $/day met your rules. Every send is re-simulated first.' : `Stopped sending: ${S.mode.heldWhy || 'a rule failed'}. Shadow keeps running.`, level: S.mode.mode === 'LIVE' ? 'info' : 'error', minIntervalMs: 0 });
        agents.modeChanged(S.mode);
        sync.enqueue('mode_events', { ts: new Date().toISOString(), mode: S.mode.mode, reason: S.mode.mode === 'LIVE' ? 'promotion rules met' : (S.mode.heldWhy || 'a rule failed') });
        await pinStatus(true);
      }
    }
    // balances, shown only when a second independent source agrees
    if (Date.now() >= nextBalances) {
      nextBalances = Date.now() + 300000;
      const acc = [];
      const add = (label, a) => { if (isAddress(a || '') && !acc.some((x) => x.address.toLowerCase() === a.toLowerCase())) acc.push({ label, address: a }); };
      add('executor', S.execInfo && S.execInfo.address); add('contract', contract && contract.address);
      add('payout wallet', envGet('PAYOUT_WALLET_ADDRESS') || (S.record && S.record.payoutWallet)); add('tax reserve (T1)', envGet('TAX_RESERVE_VAULT'));
      const bs = envGet('CHRONOS_BLOCKSCOUT_URL'); const bsUrl = bs === 'off' ? null : bs && /^https:\/\//.test(bs) ? bs : 'https://arbitrum.blockscout.com';
      if (acc.length) {
        try { S.balances = await BAL.verifiedBalances({ primary: S.st.provider, secondary: secondProvider, blockscoutUrl: secondProvider ? null : bsUrl, accounts: acc, tokens: S.st.assets.filter((a) => a.flashEnabled && a.decimals !== null).map((a) => ({ address: a.address, symbol: a.symbol, decimals: a.decimals })) });
          if (S.balances && S.balances.block) for (const row of SYNC.MAP.balances(S.balances, S.balances.block, Date.now())) sync.enqueue('balances_verified', row); }
        catch (e) { S.balances = { at: new Date().toISOString(), why: 'balances unavailable: ' + redact(e.shortMessage || e.message), rows: [] }; }
      }
    }
    if (Date.now() >= nextNodes) { nextNodes = Date.now() + 120000; sys.probeNodes(envFile).then((x) => { S.nodes = x; }).catch((e) => require('./strict.cjs').noteSuppressed('daemon:notify', e)); }
    if (Date.now() >= nextRealized) {
      nextRealized = Date.now() + 600000;
      try {
        S.record = readRecord(live.workspaceDir(envFile));
        S.realized = await RZ.verifyRealized({ provider: S.st.provider, contract: contract && contract.address, hashes: RZ.candidateHashes(S.record, DATA), assets: S.st.assets, wethAddress: live.WETH, taxBps: S.thresholds.taxBps, tradeHashes: RZ.tradeHashes(DATA) });
        // trades that had no receipt in time are settled now: a late revert still counts against every cap
        if (executor) for (const [h, rc] of Object.entries(S.realized.receipts || {})) if (executor.settle(h, rc)) log(`settled ${h.slice(0, 10)}…: ${rc.status}${rc.status === 'reverted' ? ` (gas $${(rc.gasUsd || 0).toFixed(4)} counted as a loss)` : ''}`);
        if (sync.enabled) {
          const meta = new Map();
          try { for (const l of fs.readFileSync(path.join(DATA, 'executions.jsonl'), 'utf8').split('\n').filter(Boolean)) { const j = JSON.parse(l); meta.set(String(j.txHash).toLowerCase(), { at: j.at, route: j.route }); } } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* none yet */ }
          for (const x of S.realized.executions) sync.enqueue('executions', SYNC.MAP.execution({ ...x, taxUsd: Number.isFinite(x.netUsd) && Number.isFinite(S.thresholds.taxBps) ? Math.max(0, x.netUsd) * S.thresholds.taxBps / 10000 : null }, Date.now(), meta.get(String(x.txHash).toLowerCase())));
        }
      } catch (e) { log('realized check failed ' + redact(e.message)); }
    }
    // every policy, not only the failing ones: the VP's success pass reports the profit policies that hold
    try { S.policies = pol.evaluatePolicies({ envFile, cfg: S.cfg, record: S.record, lastRes: S.res, integrity: S.integrity, realized: S.realized }); S.policyFails = S.policies.filter((p) => ['FAIL', 'BLOCKING'].includes(p.status)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* reported via other checks */ }
    try { S.logIssues = require('./logs.cjs').recent(DATA).problems; } catch (_) { S.logIssues = []; } // the reader's feedback: a recent error line is a problem
    S.problems = HEALTH.problems(S);
    // problems only the engine can see: all websocket feeds down for a minute; portal rows piling up
    const fs0 = feed ? feed.status() : null;
    if (fs0 && fs0.feeds && !fs0.up) { feedDownSince = feedDownSince || Date.now(); } else feedDownSince = 0;
    const extra = [...(feedDownSince && Date.now() - feedDownSince > 60000 ? [{ id: 'feed-down', msg: `all ${fs0.feeds} websocket feed(s) down for ${Math.round((Date.now() - feedDownSince) / 1000)} s` }] : []), ...(sync.pending() > 200 ? [{ id: 'sync-backlog', msg: `${sync.pending()} portal rows queued` }] : [])];
    if (Date.now() >= nextCompany) {
      nextCompany = Date.now() + 30000;
      try {
        const co = await company.tick({ res: S.res, lastScanAt: S.lastScanAt, interval: S.interval, scanError: S.error, mode: S.mode && S.mode.mode, heldWhy: S.mode && S.mode.heldWhy, policyFails: S.policyFails, safe: S.safe, killed: fs.existsSync(killFile), today: executor ? executor.today() : null, execInfo: S.execInfo, minGasEth: EP.policy.EXEC_MIN_GAS_ETH, policy: EP.policy, realized: S.realized, incidents: S.resolver, feed: S.feedStatus, sync: sync.status ? sync.status() : {}, research: (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'research.json'), 'utf8')); } catch (_) { return null; } })(), realcheck: (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'live', 'realcheck.json'), 'utf8')); } catch (_) { return null; } })(), integrity: S.integrity, stateTampered: S.stateTampered, shadowWins: S.shadowStats ? S.shadowStats.wins : 0, insights: S.insights || null, contractInfo: S.contractInfo || null, policies: S.policies || [], cfg: S.cfg || null, mirror: S.mirror || null, mirrorFired: S.mirrorFired || [], audit: S.audit || null, lastQuotes: S.lastQuotes || null, gas: S.gas || null, chainSignals: S.chainSignals || null, env: envGet });
        S.mirrorFired = []; // counted by the VP's ledger once
        S.road = co.road ? co.road.list : S.road;
        if (co.indicators) { const { rows, ...summary } = co.indicators; S.indicators = summary; S.indicatorRows = rows; } // every row for the dashboard; the summary for the portal
        if (co.direction) S.direction = co.direction;
        if (co.team) S.team = co.team.reports;
        S.company = { ...company.status(), departments: Object.fromEntries(Object.entries(co.reports).map(([k, v]) => [k, v.status])) };
      } catch (e) { baseLog('company error ' + redact(e.message)); }
    }
    try { S.incidents = (await resolver.tick([...S.problems, ...extra])) || S.incidents; S.resolver = resolver.summary(); } catch (e) { baseLog('resolver error ' + redact(e.message)); }
    const r = HEALTH.logNew(DATA, S.problems, S.healthSeen); S.healthSeen = r.seen;
    await agents.observe({ fresh: r.fresh, resolved: r.resolved, problems: S.problems });
    if (executor && S.mode.mode === 'LIVE') agents.tune({ policy: EP.policy, today: executor.today() });
    await agents.pollDecisions();
    if (S.acting === 'primary') await agents.pollInstructions({ act: doAction, actions: TEAM_ACTIONS, me: 'chronos-engine@' + DV.engineName() }); // the project loop: one engine answers
    if (!agents.wantRestart) agents.checkStall(S);
    if (agents.wantRestart) { log('agent restart: ' + agents.wantRestart); break; }
    for (const p of r.fresh) if (!p.profit) await notifier.send({ id: 'p:' + p.id, title: 'Chronos problem', text: p.msg, level: 'error' });
    for (const id of r.resolved) if (!id.startsWith('profit-stage')) await notifier.send({ id: 'r:' + id, title: 'Chronos: resolved', text: id, minIntervalMs: 60000 });
    const verdict = S.session.summary(S.thresholds).verdict;
    if (lastVerdict && verdict !== lastVerdict) await notifier.send({ id: 'verdict', title: `Measurement verdict: ${verdict}`, text: verdict === 'GO TO SHADOW TEST' ? 'Opportunities met your GO thresholds. Next step: a shadow test, not live capital.' : 'The verdict changed.', minIntervalMs: 0 });
    lastVerdict = verdict;
    const pr = PROFIT.evaluate(S); S.profit = { current: pr.current, profiting: pr.profiting };
    const stageNow = pr.current ? pr.current.n : 8;
    if (S.lastStage && stageNow !== S.lastStage) await notifier.send({ id: 'stage', title: stageNow > S.lastStage ? `Path to profit: stage ${Math.min(stageNow, 7)} of 7 reached` : `Path to profit: back to stage ${stageNow} of 7`, text: pr.current ? `${pr.current.name} · next: ${pr.current.next}` : 'Verified on-chain profit.', level: stageNow < S.lastStage ? 'error' : 'info', minIntervalMs: 0 });
    if (refresh || stageNow !== S.lastStage) await pinStatus(pauseChanged); // a pause or resume shows at once
    S.lastStage = stageNow;
    if (pr.profiting && !S.profitAnnounced) { S.profitAnnounced = true; await notifier.send({ id: 'profit', title: 'Verified on-chain profit', text: `$${S.realized.totalNetUsd.toFixed(2)} net after gas across ${S.realized.executions.length} execution(s)`, minIntervalMs: 0 }); }
    if (Date.now() >= nextUpdate) {
      nextUpdate = Date.now() + (envGet('CHRONOS_AUTO_UPDATE') === 'off' ? 6 : 1) * 3600000; // hourly when updates install themselves
      const DV = require('./device.cjs');
      if (process.env.TERMUX_VERSION) { // a newer archive saved into Downloads: one tap installs it
        try {
          const nd = require('./autoupdate.cjs').newerDownload({ home: require('os').homedir(), current: require('../package.json').version, cmp: DV.cmp, versionOf: DV.archiveVersion });
          if (nd) await notifier.send({ id: 'download:' + nd.version, title: `Chronos v${nd.version} is in your Downloads`, text: `Tap Install: its seal is checked, it is installed with your settings kept and published for your other devices.`, minIntervalMs: 0, buttons: [{ label: 'Install', action: 'chronos update' }] });
        } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* Downloads not readable: termux-setup-storage */ }
      }
      if (fs.existsSync(DV.KEYFILE)) DV.latest(require('../package.json').version).then(async (l) => {
        const mine = require('../package.json').version;
        S.update = l && DV.cmp(l.version, mine) > 0 ? { version: l.version, notes: l.notes || '' } : null;
        if (!S.update) return;
        const how = require('./autoupdate.cjs').decide({ env: envGet, termux: !!process.env.TERMUX_VERSION, busy: !!(executor && executor.inFlight), lastTried: S.autoUpdateTried, version: l.version });
        if (how.install) {
          S.autoUpdateTried = l.version;
          await notifier.send({ id: 'update:' + l.version, title: `Updating Chronos to v${l.version}`, text: `from v${mine}: verified, installed with your settings kept, engine restarts by itself${l.notes ? ' · ' + l.notes : ''}`, minIntervalMs: 0 });
          agents.event('updater', 'info', 'auto-update', `installing v${l.version} (from v${mine})`, { action: 'install', outcome: 'started' });
          require('./autoupdate.cjs').install({ root: path.join(__dirname, '..'), dataDir: DATA });
        } else await notifier.send({ id: 'update:' + l.version, title: `Chronos v${l.version} is available`, text: `You have v${mine}. ${how.why}. Install it: chronos update${l.notes ? ' · ' + l.notes : ''}`, minIntervalMs: 0 });
      }).catch(() => { /* not approved yet, or offline: checked again in 6 h */ });
    }
    if (sync.enabled) {
      if (relayPub) relayPub.tick();
      await sync.flush();
      S.syncStatus = sync.status ? sync.status() : null;
    }
    if (scans >= maxScans) break;
    await nap.sleep(250); // ended early by a swap in your pools once the fast gate opens (onSwap above)
  }
  clearStopTimer(); // a graceful stop must not leave a timer that exits the process (or a restart) later
  if (feed) feed.stop();
  if (seq) seq.stop();
  // a trade already broadcast gets up to 10 s to settle so its outcome reaches you now; it is recorded either way and its
  // receipt is checked on the next start (lib/realized.cjs)
  if (executor) await Promise.race([executor.whenSettled(), sleep(10000)]);
  if (agents.wantRestart) { await sync.flush(Date.now() + 1e9); S.phase = 'restarting'; publish(); return finish(EXIT_RESTART); }
  S.phase = 'stopped'; publish(); log('stopped');
  await unpinStatus('stopped on request · start it again: chronos service start');
  return finish(0);
}
module.exports = { portalDetail, runDaemon, EXIT_SETUP, EXIT_RESTART, DATA, nodeEntries, choosePrimary, governInterval, mergeFeeds };
