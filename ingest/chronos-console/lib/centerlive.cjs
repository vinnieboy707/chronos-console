// PURPOSE: Centerlive module or file in chronos-console.
'use strict';
// Where the command center gets its numbers: the same files the CLI already writes, read-only.
//   data/live/state.json      the engine's signed state (verified before use)
//   data/last_scan.json       the last scan the engine completed
//   data/deployments.jsonl    the deploy receipts the CLI appended
//   data/last_plan.json       the last `chronos deploy --plan` the owner ran (written by tui/deploy.cjs)
// Nothing here talks to a chain, a key or a wallet, so the page can render on a device that is offline. The plan the
// page shows is therefore the CLI's own last priced plan — never a number this process invented.
const fs = require('fs');
const path = require('path');
const C = require('./center.cjs');
const { integrity } = (() => { try { return { integrity: require('./integrity.cjs') }; } catch (_) { return { integrity: null }; } })();

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
// The ledger sits above the console in a checkout (…/OPEN-WORK.json, …/ingest/chronos-console/): look upward, never
// sideways into some other folder. An installed copy has none above it, and then the page says so.
const findWork = (start) => {
  let d = start;
  for (let i = 0; i < 5; i++) {
    const f = path.join(d, 'OPEN-WORK.json');
    if (fs.existsSync(f)) return readJson(f);
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
};
// The open work is ordered exactly as `chronos plan` orders it (tooling/plan.mjs): a task after the tasks it depends on,
// then the longest estimate first, ties by when the item opened and then its id. The page names the same first task the
// CLI prints; a second ordering here would name a different one. test/center.test.cjs checks the two against each other.
// A dependency cycle cannot be ordered by the CLI either, so the page names no first task instead of an invented one.
const planOrder = (items) => {
  const byId = new Map(items.map((x) => [x.id, x]));
  const deps = new Map(items.map((x) => [x.id, (Array.isArray(x.dependsOn) ? x.dependsOn : []).filter((d) => byId.has(d))]));
  const done = new Set();
  const out = [];
  while (out.length < items.length) {
    const ready = items.filter((x) => !done.has(x.id) && deps.get(x.id).every((d) => done.has(d)));
    if (!ready.length) return null;
    ready.sort((a, b) => (Number(b.estimateMin) || 0) - (Number(a.estimateMin) || 0) || String(a.opened).localeCompare(String(b.opened)) || String(a.id).localeCompare(String(b.id)));
    out.push(ready[0]);
    done.add(ready[0].id);
  }
  return out;
};
const readLines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; } };

/**
 * @param {{ root: string, env?: object, nowSec?: number, version?: string, stateCheck?: (raw:object)=>object }} opts
 * `root` is the console folder. `env` is the parsed .env (never a secret is rendered: only presence is used).
 */
function snapshot({ root, env = {}, nowSec = Math.floor(Date.now() / 1000), version = '', stateCheck = null } = {}) {
  const data = path.join(root, 'data');
  const scan = readJson(path.join(data, 'last_scan.json'));
  const raw = readJson(path.join(data, 'live', 'state.json'));
  const state = (() => {
    if (!raw) return null;
    if (typeof stateCheck === 'function') { try { return stateCheck(raw); } catch (_) { return null; } }
    try { return typeof raw.body === 'string' ? JSON.parse(raw.body) : raw.body || null; } catch (_) { return null; }
  })();
  const contract = String(env.CHRONOS_FLASH_ARB_ADDRESS || '').trim() || null;
  const lastPlan = readJson(path.join(data, 'last_plan.json'));
  const records = readLines(path.join(data, 'deployments.jsonl'));
  const work = findWork(root);
  const history = readLines(path.join(data, 'console_history.jsonl')).slice(-60);
  const researchFile = readJson(path.join(data, 'research.json'));
  const lessonsFile = readJson(path.join(data, 'lessons.json'));
  const auditFile = readJson(path.join(data, 'audit.json'));
  const frontierFile = readJson(path.join(data, 'frontier.json'));
  const marketsCache = readJson(path.join(data, 'markets_cache.json'));
  const connectionsFile = readJson(path.join(data, 'connections.json'));
  // the engine log the daemon already writes; cadence only parses timestamps, it opens no socket
  let cadence = null;
  try { cadence = require('./cadence.cjs').read(data, { lines: 5000 }); } catch (_) { cadence = null; }
  // a missing log comes back as an empty list: that is not a measured cadence, it is a source that did not run
  if (cadence && !(Array.isArray(cadence.at) && cadence.at.length)) cadence = null;

  const integ = integrity ? integrity.verify() : { ok: false, note: 'integrity module missing' };
  // The cloud loop heartbeat: tools/cloudloop-live.mjs writes the live read of public.heartbeats here; this page only
  // reads the file and ages it against nowSec, so an old file can never read as fresh. No file is not run, not pass.
  const cloudFile = readJson(path.join(data, 'cloud_heartbeat.json'));
  const numOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const cloud = (() => {
    if (!cloudFile || typeof cloudFile !== 'object' || !cloudFile.ts) return null;
    const at = Date.parse(String(cloudFile.ts).replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
    if (!Number.isFinite(at)) return null;
    const ageSec = Math.round(Math.max(0, nowSec - at / 1000));
    const issues = Array.isArray(cloudFile.issues) ? cloudFile.issues.map((x) => String((x && x.why) || x)).slice(0, 5) : [];
    const b = cloudFile.best && typeof cloudFile.best === 'object' ? cloudFile.best : null;
    const stale = ageSec > 300 || cloudFile.mode === 'BOOT' || issues.length > 0 || cloudFile.ok === false;
    return {
      service: cloudFile.service || null, mode: cloudFile.mode || null, ts: new Date(at).toISOString(), ageSec,
      pass: numOrNull(cloudFile.pass), lastBlock: numOrNull(cloudFile.lastBlock), schedule: cloudFile.schedule || null,
      readAt: cloudFile.readAt || null, opportunities: numOrNull(cloudFile.opportunities), issues, ok: !stale,
      scan: b ? { route: b.route || null, grossUsd: numOrNull(b.grossUsd), premiumUsd: numOrNull(b.premiumUsd), gasUsd: numOrNull(b.gasUsd), netUsd: numOrNull(b.netUsd) } : null,
    };
  })();
  const checks = [
    { id: 'integrity', label: 'code matches its seal', state: integ.ok ? 'pass' : 'fail', detail: integ.ok ? `${integ.count || 0} files` : 'code differs from its seal', fix: 'chronos verify' },
    { id: 'contract', label: 'contract address', state: contract ? 'pass' : 'not run', detail: contract ? 'set in .env' : 'CHRONOS_FLASH_ARB_ADDRESS is not set', fix: 'chronos deploy --plan' },
    { id: 'scan', label: 'last scan', state: scan ? 'pass' : 'not run', detail: scan ? `block ${scan.blockNumber}, ${scan.approved || 0} approved` : 'no completed scan yet', fix: 'chronos scan' },
    { id: 'engine', label: 'engine state', state: state ? 'pass' : 'not run', detail: state ? 'state file verified' : 'no engine state file', fix: 'chronos service install' },
    { id: 'plan', label: 'deploy plan recorded', state: lastPlan ? 'pass' : 'not run', detail: lastPlan ? `priced ${lastPlan.at || ''}`.trim() : 'run chronos deploy --plan to price the deploy', fix: 'chronos deploy --plan' },
    { id: 'executor', label: 'executor registered', state: env.CHRONOS_EXECUTOR_ADDRESS ? 'pass' : 'not run', detail: env.CHRONOS_EXECUTOR_ADDRESS ? 'set in .env' : 'CHRONOS_EXECUTOR_ADDRESS is not set', fix: 'cloud/gcp-setup.sh' },
    cloud
      ? { id: 'cloud', label: 'cloud loop heartbeat', state: cloud.ok ? 'pass' : 'fail', detail: `pass ${cloud.pass === null ? '?' : cloud.pass} · block ${cloud.lastBlock === null ? '?' : cloud.lastBlock} · ${cloud.ageSec} s old · ${cloud.schedule || 'schedule unknown'}`, fix: cloud.ok ? null : 'node tools/cloudloop-live.mjs --write-snapshot data/cloud_heartbeat.json' }
      : { id: 'cloud', label: 'cloud loop heartbeat', state: 'not run', detail: 'no cloud heartbeat read (data/cloud_heartbeat.json is missing or unreadable)', fix: 'node tools/cloudloop-live.mjs --write-snapshot data/cloud_heartbeat.json' },
  ];
  const open = work && Array.isArray(work.items) ? work.items.filter((i) => i.state === 'open') : [];
  const minutes = open.reduce((s, i) => s + (Number(i.estimateMin) || 0), 0);
  const ordered = planOrder(open);
  const first = ordered && ordered.length ? ordered[0] : null;

  return C.snapshot({
    version, nowSec, chainId: 42161,
    readiness: { checks },
    heartbeat: {
      cloud,
      engine: { mode: state && state.mode, paused: !!(state && state.paused), phase: state && state.phase, uptimeSec: state && Number(state.startedAt) && Number(state.heartbeat) ? Math.max(0, Math.round((Number(state.heartbeat) - Number(state.startedAt)) / 1000)) : null, ceilingGwei: state && state.gasCeilingGwei, balanceEth: state && state.balanceEth, nowSec },
      scan,
      plan: work ? { open: open.length, closed: work.items.length - open.length, minutes, next: first ? first.next || first.title : null } : null,
    },
    plan: lastPlan ? { contract: lastPlan.contract, deploy: !!lastPlan.deploy, deployCost: lastPlan.deployCost, setup: lastPlan.setup || [], setupTotal: lastPlan.setupTotal, walletBalanceEth: lastPlan.walletBalanceEth } : { contract, deploy: !contract },
    receipt: { records },
    market: { scan, frontier: frontierFile, cache: marketsCache },
    route: { scan },
    money: { env },
    operations: { cadence, audit: auditFile, connections: connectionsFile, engine: state },
    research: { report: researchFile, lessons: lessonsFile },
    auditLog: { audit: auditFile, deployments: records, history },
  });
}

module.exports = { snapshot };
