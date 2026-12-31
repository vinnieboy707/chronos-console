// PURPOSE: Center module or file in chronos-console.
'use strict';
// Command center telemetry: ONE snapshot for four views — readiness (page 1), heartbeat (page 2), deploy plan (page 5)
// and deploy receipt (page 6). Pure composition over a `deps` object the caller supplies, so the whole contract is
// unit-tested without a chain, a clock or a socket.
//
// This module cannot sign, send or spend: there is no key, no wallet and no transaction here. The deploy stays a
// prepare-and-authorise handoff — the plan view names the exact command and says plainly that the page cannot type
// YES, and the receipt view only reads receipts the CLI already wrote.
const { clean, redact } = require('./safety.cjs');

const STATES = ['pass', 'fail', 'not run'];
const str = (v, d = '') => (v === null || v === undefined ? d : String(v));
// data/live/state.json records mode as { mode: 'SHADOW', … }; the page shows the name, never "[object Object]"
const modeOf = (v) => (v && typeof v === 'object' ? (v.mode || v.name || '') : v);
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
function heartbeat({ engine = {}, scan = null, plan = null, cloud = null } = {}) {
  const s = scan || {};
  const best = Array.isArray(s.candidates) && s.candidates.length ? s.candidates[0] : null;
  const age = Number.isFinite(s.nowSec) && Number.isFinite(engine.nowSec) ? Math.max(0, engine.nowSec - Number(s.nowSec)) : null;
  const cl = cloud && typeof cloud === 'object' ? cloud : null;
  const clBest = cl && cl.scan && typeof cl.scan === 'object' ? cl.scan : null;
  return {
    engine: { mode: red(modeOf(engine.mode), 'unknown'), paused: !!engine.paused, phase: red(engine.phase, 'unknown'), uptimeSec: Number.isFinite(engine.uptimeSec) ? engine.uptimeSec : null },
    cloud: cl ? {
      ok: !!cl.ok, service: red(cl.service), mode: red(cl.mode, 'unknown'), ts: cl.ts ? red(cl.ts) : null,
      ageSec: Number.isFinite(cl.ageSec) ? cl.ageSec : null, pass: Number.isFinite(cl.pass) ? cl.pass : null,
      lastBlock: Number.isFinite(cl.lastBlock) ? cl.lastBlock : null, schedule: cl.schedule ? red(cl.schedule) : null,
      readAt: cl.readAt ? red(cl.readAt) : null, opportunities: Number.isFinite(cl.opportunities) ? cl.opportunities : null,
      issues: (cl.issues || []).map(red),
      scan: clBest ? { route: red(clBest.route), grossUsd: Number(clBest.grossUsd) || null, premiumUsd: Number(clBest.premiumUsd) || null, gasUsd: Number(clBest.gasUsd) || null, netUsd: Number(clBest.netUsd) || null } : null,
    } : null,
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
function planView({ contract = null, deploy = false, deployCost = null, setup = [], setupTotal = null, walletBalanceEth = null, v3: _v3 = true } = {}) {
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
    command: 'chronos deploy',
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

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Market (page 3): what the last scan discovered and priced, plus the pools outside Aave's universe. */
function market({ scan = null, frontier = null, cache = null } = {}) {
  const s = scan || {};
  const f = frontier || null;
  const rows = f && Array.isArray(f.rows) ? f.rows.slice(0, 12).map((r) => ({
    name: red(r.name), pool: red(r.address), reserveUsd: num(r.reserveUsd), priceUsd: num(r.priceUsd),
    navUsd: num(r.navUsd), dislocationBps: num(r.dislocationBps), priceable: !!r.priceable,
  })) : [];
  const cached = cache && cache.markets ? (Array.isArray(cache.markets) ? cache.markets.length : Object.keys(cache.markets).length) : null;
  return {
    state: scan ? 'measured' : 'no data',
    at: num(s.nowSec),
    discovery: scan ? {
      found: num(s.marketsFound), usable: num(s.marketsUsable), broken: num(s.brokenPools),
      routes: num(s.routesEnumerated), quoted: num(s.routesQuoted), unquoted: num(s.routesUnquoted),
      screened: num(s.routesScreened), dead: num(s.routesDead), gasGwei: num(s.gasGwei), premiumBps: num(s.premiumBps),
      quotes: s.quotes ? { unique: num(s.quotes.unique), failed: num(s.quotes.failed), reused: num(s.quotes.reused) } : null,
    } : null,
    frontier: f ? {
      at: red(f.at), minReserveUsd: num(f.minReserveUsd),
      summary: f.summary ? { outside: num(f.summary.outside), priced: num(f.summary.priced), reserveUsd: num(f.summary.reserveUsd), widestBps: num(f.summary.widestBps) } : null,
      rows,
    } : null,
    cache: cache ? { at: red(cache.at), markets: cached } : null,
  };
}

/** Route detail (page 4): every candidate the last scan kept, and each leg's venue, fee and pending allowlist call. */
function routeDetail({ scan = null } = {}) {
  const s = scan || {};
  const all = Array.isArray(s.candidates) ? s.candidates : [];
  const candidates = all.slice(0, 20).map((c, i) => {
    const costs = c.costs || {};
    return {
      rank: i + 1, approved: !!c.approved, path: (c.path || []).map(red), legsCount: num(c.legsCount),
      buyOn: red(c.buyOn), sellOn: red(c.sellOn), amountUsd: num(costs.amountUsd), netUsd: num(costs.netUsd),
      netBps: num(costs.netBps), feeBps: num(costs.feeBps), gasBps: num(costs.gasBps), loanBps: num(costs.loanBps),
      breakEvenBps: num(costs.breakEvenBps !== undefined ? costs.breakEvenBps : c.breakEvenBps),
      reasons: (c.reasons || []).map(red),
      legs: (c.legs || []).map((l) => ({
        market: red(l.market), venue: red(l.venue), kind: red(l.kind), from: red(l.from), to: red(l.to),
        fee: num(l.fee), impactBps: num(l.impactBps), probeCostBps: num(l.probeCostBps),
        executable: !!l.executable, ready: !!l.ready,
        pending: l.pending ? { call: red(l.pending.call), why: red(l.pending.why) } : null,
      })),
    };
  });
  return { state: scan ? 'measured' : 'no data', at: num(s.nowSec), block: num(s.blockNumber), total: all.length, approved: num(s.approved), optimised: num(s.optimised), candidates };
}

/** Money (page 7): the policies, the profitability models and the untapped leads, from lib/moneypolicy.cjs. */
function money({ env = {}, policy = null } = {}) {
  const MP = require('./moneypolicy.cjs');
  const aiKeys = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY'].filter((k) => env && env[k]).length;
  const a = policy || MP.audit({ facts: { aiKeys } });
  return {
    state: 'policy',
    live: num(a.live), total: num(a.total),
    // An id here is a label this stack wrote (lib/moneypolicy.cjs), not untrusted text: `no-leverage-outside-the-transaction`
    // is 35 characters, and redacting it would show the reader [redacted] where the policy's name belongs.
    policies: (a.policies || []).map((p) => ({ id: clean(p.id, 40), rule: red(p.rule), enforced: red(p.enforced), state: red(p.state, 'held') })),
    models: (a.models || []).map((m) => ({ id: clean(m.id, 40), name: red(m.name), live: !!m.live, edge: red(m.edge), need: red(m.need), do: red(m.do) })),
    leads: (a.leads || []).map((l) => ({ id: clean(l.id, 40), measured: !!l.measured, valueUsd: num(l.valueUsd), title: red(l.title), why: red(l.why), do: red(l.do), need: red(l.need) })),
    measured: num(a.measured),
  };
}

/** Operations (page 8): engine state, real scan cadence with its explained long gaps, the last audit and the connections. */
function operations({ cadence = null, audit = null, connections = null, engine = null } = {}) {
  const c = cadence || null;
  const conns = connections && connections.results
    ? Object.entries(connections.results).map(([id, r]) => ({ id: red(id), status: red(r && r.status, 'unknown'), detail: red(r && r.detail) }))
    : [];
  const checks = audit && Array.isArray(audit.checks) ? audit.checks.map((x) => ({ id: red(x.id), status: red(x.status, 'not run'), detail: red(x.detail) })) : [];
  const long = c && c.long ? c.long : null;
  return {
    state: audit || connections || engine || (cadence && Array.isArray(cadence.at) && cadence.at.length) ? 'measured' : 'no data',
    engine: engine ? { mode: red(modeOf(engine.mode), 'unknown'), paused: !!engine.paused, phase: red(engine.phase, 'unknown'), uptimeSec: num(engine.uptimeSec), balanceEth: num(engine.balanceEth) } : null,
    cadence: c ? {
      file: red(String(c.file || '').split(/[\\/]/).pop()), scans: Array.isArray(c.at) ? c.at.length : 0,
      stats: c.stats ? { n: num(c.stats.n), medianMs: num(c.stats.medianMs), maxMs: num(c.stats.maxMs), perHour: num(c.stats.perHour) } : null,
      long: long ? {
        thresholdMs: num(long.minMs), count: Array.isArray(long.long) ? long.long.length : 0, unexplained: num(long.unexplained),
        reasons: ['plan-pace', 'rate-limit', 'scan-error', 'restart'].map((k) => ({ kind: k, count: (long.long || []).reduce((n, g) => n + Number((g.kinds && g.kinds[k]) || 0), 0) })),
      } : null,
    } : null,
    audit: audit ? { at: red(audit.at), pass: num(audit.pass), fail: num(audit.fail), next: audit.next ? red(audit.next.title) : null, checks } : null,
    connections: connections ? { at: red(connections.at), rows: conns } : null,
  };
}

/** Research (page 9): what landed on chain in the last window, and the measured lessons now in force. */
function research({ report = null, lessons = null } = {}) {
  const r = report || {};
  const legs = r.legs && typeof r.legs === 'object'
    ? Object.entries(r.legs).map(([k, count]) => ({ legs: num(k), count: num(count) })).filter((x) => x.legs !== null).sort((a, b) => a.legs - b.legs)
    : [];
  return {
    state: report ? 'measured' : 'no data',
    at: red(r.at), from: num(r.from), to: num(r.to),
    totals: report ? { transactions: num(r.transactions), succeeded: num(r.succeeded), profitable: num(r.profitableAfterGas), medianProfitUsd: num(r.medianProfitUsd), medianGas: num(r.medianGas) } : null,
    flashLoans: r.flashLoans ? Object.entries(r.flashLoans).map(([id, count]) => ({ id: red(id), count: num(count) })) : [],
    legs,
    venues: (r.venues || []).slice(0, 10).map((v) => ({ venue: red(v.venue), swaps: num(v.swaps) })),
    missing: (r.venuesYouLack || []).map(red),
    lessons: lessons && Array.isArray(lessons.lessons) ? lessons.lessons.map((l) => ({ id: red(l.id), claim: red(l.claim), action: red(l.action), check: red(l.check) })) : [],
  };
}

/** Audit log (page 10): the last audit's checks, the deploy receipts and the hash-chained scan history, newest first. */
function auditLog({ audit = null, deployments = [], history = [] } = {}) {
  const entries = [];
  if (audit) {
    entries.push({ at: red(audit.at), kind: 'audit', state: num(audit.fail) ? 'fail' : 'pass', title: `audit: ${num(audit.pass) || 0} pass · ${num(audit.fail) || 0} fail`, detail: audit.next ? red(audit.next.title) : '' });
    for (const c of audit.checks || []) entries.push({ at: red(audit.at), kind: 'check', state: red(c.status, 'not run'), title: red(c.id), detail: red(c.detail) });
  }
  for (const d of deployments || []) entries.push({ at: red(d.at), kind: 'deploy', state: red(d.state, 'sent'), title: red(d.step), detail: red(d.txHash) });
  for (const h of history || []) {
    const t = Number(h && h.t);
    entries.push({
      at: Number.isFinite(t) ? new Date(t).toISOString() : '', kind: 'scan', state: 'measured',
      title: `block ${num(h && h.block) === null ? '?' : num(h && h.block)}`,
      detail: `best ${num(h && h.best) === null ? '—' : num(h && h.best)} · ${num(h && h.quotes) === null ? '?' : num(h && h.quotes)} quotes · mac ${red(String((h && h.mac) || '').slice(0, 12))}`,
    });
  }
  entries.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { state: entries.length ? 'measured' : 'no data', count: entries.length, entries: entries.slice(0, 50) };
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
    market: market(deps.market),
    route: routeDetail(deps.route),
    money: money(deps.money),
    operations: operations(deps.operations),
    research: research(deps.research),
    audit: auditLog(deps.auditLog),
  };
}

module.exports = { STATES, readiness, heartbeat, planView, receipt, market, routeDetail, money, operations, research, auditLog, snapshot };
