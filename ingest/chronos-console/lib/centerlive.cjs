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
  const work = readJson(path.join(path.dirname(root), 'OPEN-WORK.json')) || readJson(path.join(root, 'OPEN-WORK.json'));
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

  const integ = integrity ? integrity.verify() : { ok: false, note: 'integrity module missing' };
  const checks = [
    { id: 'integrity', label: 'code matches its seal', state: integ.ok ? 'pass' : 'fail', detail: integ.ok ? `${integ.files || ''} files` : 'code differs from its seal', fix: 'chronos verify' },
    { id: 'contract', label: 'contract address', state: contract ? 'pass' : 'not run', detail: contract ? 'set in .env' : 'CHRONOS_FLASH_ARB_ADDRESS is not set', fix: 'chronos deploy --plan' },
    { id: 'scan', label: 'last scan', state: scan ? 'pass' : 'not run', detail: scan ? `block ${scan.blockNumber}, ${scan.approved || 0} approved` : 'no completed scan yet', fix: 'chronos scan' },
    { id: 'engine', label: 'engine state', state: state ? 'pass' : 'not run', detail: state ? 'state file verified' : 'no engine state file', fix: 'chronos service install' },
    { id: 'plan', label: 'deploy plan recorded', state: lastPlan ? 'pass' : 'not run', detail: lastPlan ? `priced ${lastPlan.at || ''}`.trim() : 'run chronos deploy --plan to price the deploy', fix: 'chronos deploy --plan' },
    { id: 'executor', label: 'executor registered', state: env.CHRONOS_EXECUTOR_ADDRESS ? 'pass' : 'not run', detail: env.CHRONOS_EXECUTOR_ADDRESS ? 'set in .env' : 'CHRONOS_EXECUTOR_ADDRESS is not set', fix: 'cloud/gcp-setup.sh' },
  ];
  const open = work && Array.isArray(work.items) ? work.items.filter((i) => i.state === 'open') : [];
  const minutes = open.reduce((s, i) => s + (Number(i.estimateMin) || 0), 0);

  return C.snapshot({
    version, nowSec, chainId: 42161,
    readiness: { checks },
    heartbeat: {
      engine: { mode: state && state.mode, paused: !!(state && state.paused), phase: state && state.phase, uptimeSec: state && Number(state.startedAt) && Number(state.heartbeat) ? Math.max(0, Math.round((Number(state.heartbeat) - Number(state.startedAt)) / 1000)) : null, ceilingGwei: state && state.gasCeilingGwei, balanceEth: state && state.balanceEth },
      scan,
      plan: work ? { open: open.length, closed: work.items.length - open.length, minutes, next: open.length ? open[0].next || open[0].title : null } : null,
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
