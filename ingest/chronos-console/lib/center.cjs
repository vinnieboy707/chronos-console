'use strict';
// Command center telemetry: ONE snapshot for four views — readiness (page 1), heartbeat (page 2), deploy plan (page 5)
// and deploy receipt (page 6). Pure composition over a `deps` object the caller supplies, so the whole contract is
// unit-tested without a chain, a clock or a socket.
//
// This module cannot sign, send or spend: there is no key, no wallet and no transaction here. The deploy stays a
// prepare-and-authorise handoff — the plan view names the exact command and says plainly that the page cannot type
// YES, and the receipt view only reads receipts the CLI already wrote.
const { redact } = require('./safety.cjs');

const STATES = ['pass', 'fail', 'not run'];
const str = (v, d = '') => (v === null || v === undefined ? d : String(v));
const red = (v, d = '') => redact(str(v, d));

/** Readiness: every check the console can make, and the one command that fixes the first failure. */
function readiness({ checks = [] } = {}) {
  const list = checks.map((c) => ({
    id: red(c.id),
    label: red(c.label, red(c.id)),
    state: STATES.includes(c.state) ? c.state : 'not run',
    detail: red(c.detail),
    fix: c.fix ? red(c.fix) : null,
  }));
  const count = (s) => list.filter((c) => c.state === s).length;
  const firstBad = list.find((c) => c.state === 'fail') || list.find((c) => c.state === 'not run') || null;
  return {
    ok: list.length > 0 && count('fail') === 0 && count('not run') === 0,
    checks: list,
    summary: `${count('pass')} pass · ${count('fail')} fail · ${count('not run')} not run`,
    next: firstBad ? firstBad.fix : null,
  };
}

/** Heartbeat: what the engine is doing, what the last scan saw, and what it would trade right now. */
function heartbeat({ engine = {}, scan = null, plan = null } = {}) {
  const s = scan || {};
  const best = Array.isArray(s.candidates) && s.candidates.length ? s.candidates[0] : null;
  const age = Number.isFinite(s.nowSec) && Number.isFinite(engine.nowSec) ? Math.max(0, engine.nowSec - Number(s.nowSec)) : null;
  return {
    engine: { mode: red(engine.mode, 'unknown'), paused: !!engine.paused, phase: red(engine.phase, 'unknown'), uptimeSec: Number.isFinite(engine.uptimeSec) ? engine.uptimeSec : null },
    gas: { gwei: Number.isFinite(s.gasGwei) ? s.gasGwei : null, ceiling: Number.isFinite(engine.ceilingGwei) ? engine.ceilingGwei : null, waiting: !!(Number.isFinite(s.gasGwei) && Number.isFinite(engine.ceilingGwei) && s.gasGwei > engine.ceilingGwei) },
    scan: {
      at: Number.isFinite(s.nowSec) ? s.nowSec : null, ageSec: age, block: Number.isFinite(s.blockNumber) ? s.blockNumber : null,
      status: red(s.status, 'unknown'), routes: Number.isFinite(s.routesEnumerated) ? s.routesEnumerated : null,
      approved: Number.isFinite(s.approved) ? s.approved : null, quoteFailPct: s.quotes && s.quotes.unique ? Math.round((100 * s.quotes.failed) / s.quotes.unique) : null,
    },
    best: best ? {
      path: (best.path || []).map(red), legs: best.legsCount || null, amountUsd: Number(best.amountUsd) || null,
      netUsd: Number(best.netUsd) || null, approved: !!best.approved, reasons: (best.reasons || []).map(red),
      breakEvenBps: best.breakEvenBps === undefined ? null : best.breakEvenBps,
    } : null,
    plan: plan ? { open: plan.open, closed: plan.closed, minutes: plan.minutes, next: red(plan.next) } : null,
    balanceEth: Number.isFinite(engine.balanceEth) ? engine.balanceEth : null,
  };
}

/**
 * Deploy plan (page 5): the creation transaction and every setup call, priced, next to the wallet balance, plus the
 * command to run. The command is text to copy; it is not an action this server can take.
 */
function planView({ contract = null, deploy = false, deployCost = null, setup = [], setupTotal = null, walletBalanceEth = null, v3 = true } = {}) {
  const rows = setup.map((s) => ({ id: red(s.id), title: red(s.title), why: red(s.why), gas: s.gas === undefined || s.gas === null ? null : String(s.gas) }));
  const spendEth = (Number(deployCost && deployCost.eth) || 0) + (Number(setupTotal && setupTotal.eth) || 0) + (Number(setupTotal && setupTotal.valueEth) || 0);
  return {
    deploy, contract: contract ? red(contract) : null,
    deployCost: deployCost ? { eth: Number(deployCost.eth) || null, usd: Number(deployCost.usd) || null, gas: deployCost.gas ? String(deployCost.gas) : null } : null,
    setup: rows,
    setupTotal: setupTotal ? { eth: Number(setupTotal.eth) || null, usd: Number(setupTotal.usd) || null, gas: setupTotal.gas ? String(setupTotal.gas) : null, valueEth: Number(setupTotal.valueEth) || 0 } : null,
    total: { eth: spendEth || null, usd: (Number(deployCost && deployCost.usd) || 0) + (Number(setupTotal && setupTotal.usd) || 0) || null },
    walletBalanceEth: Number.isFinite(walletBalanceEth) ? walletBalanceEth : null,
    affordable: Number.isFinite(walletBalanceEth) && spendEth > 0 ? walletBalanceEth >= spendEth : null,
    command: v3 ? 'chronos deploy --v3' : 'chronos deploy',
    authorise: 'Type YES in the terminal where the owner key lives. This screen cannot sign and holds no key.',
  };
}

/** Deploy receipt (page 6): what the CLI wrote to data/deployments.jsonl, in order, with the on-chain hash. */
function receipt({ records = [] } = {}) {
  const byStep = new Map();
  for (const r of records) {
    const id = red(r.step, 'unknown');
    const cur = byStep.get(id) || { id, title: red(r.title, id), state: 'not run', txHash: null, block: null, gasUsed: null, status: null, at: null };
    if (r.state === 'confirmed') Object.assign(cur, { state: 'confirmed', block: r.block || null, gasUsed: r.gasUsed || null, status: r.status === undefined ? null : r.status });
    else if (cur.state !== 'confirmed') cur.state = 'sent';
    if (r.txHash) cur.txHash = red(r.txHash);
    if (r.at) cur.at = red(r.at);
    byStep.set(id, cur);
  }
  const steps = [...byStep.values()];
  return {
    steps,
    confirmed: steps.filter((s) => s.state === 'confirmed').length,
    total: steps.length,
    failed: steps.filter((s) => s.state === 'confirmed' && s.status !== null && Number(s.status) !== 1).length,
    complete: steps.length > 0 && steps.every((s) => s.state === 'confirmed' && (s.status === null || Number(s.status) === 1)),
  };
}

/** The whole telemetry document the page polls. */
function snapshot(deps = {}) {
  return {
    app: 'chronos',
    version: red(deps.version),
    at: Number.isFinite(deps.nowSec) ? deps.nowSec : null,
    chainId: Number.isFinite(deps.chainId) ? deps.chainId : null,
    readiness: readiness(deps.readiness),
    heartbeat: heartbeat(deps.heartbeat),
    plan: planView(deps.plan),
    receipt: receipt(deps.receipt),
  };
}

module.exports = { STATES, readiness, heartbeat, planView, receipt, snapshot };
