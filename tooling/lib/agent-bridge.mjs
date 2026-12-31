#!/usr/bin/env node
// PURPOSE: Agent-bridge: the wiring between errors, the agents that may fix them, and the feedback that makes.
// agent-bridge: the wiring between errors, the agents that may fix them, and the feedback that makes
// the next fix cheaper. It does NOT reimplement Chronos's remedies — it reads them:
//   lib/remedy.cjs   REMEDIES  → what the engine does by itself vs what only the owner can do
//   lib/resolver.cjs PROBLEMS  → the ordered resolution ladder per problem
//   lib/agents.cjs   roster    → which agent may act alone, and never on keys/funds/code/limits
//
// What this adds on top:
//   * a single incident view across scan results, env gaps, agent events and logs
//   * an executable allowlist (only actions it can actually verify here)
//   * feedback: every attempt + outcome is recorded, so `learn` can rank ladders by what worked
//
// usage:
//   node tooling/lib/agent-bridge.mjs status
//   node tooling/lib/agent-bridge.mjs resolve            # dry run: what it would do
//   node tooling/lib/agent-bridge.mjs resolve --apply    # run only allowlisted, verifiable actions
//   node tooling/lib/agent-bridge.mjs feedback --incident suspect-stale-edge --action rescan --outcome fixed
//   node tooling/lib/agent-bridge.mjs learn
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ROOT = path.resolve('.');
const CHRONOS = path.resolve(opt('--dir', 'ingest/chronos-console'));
const STATE = path.resolve('tooling/schema/agent-feedback.jsonl');
const SCAN = path.resolve('tooling/schema/scan-opportunities.json');
const APPLY = args.includes('--apply');
const AS_JSON = args.includes('--json');

// ── Chronos's own taxonomy, read not copied ─────────────────────────────────────────────────────
const { REMEDIES } = require(path.join(CHRONOS, 'lib', 'remedy.cjs'));
const { PROBLEMS, ACTIONS } = require(path.join(CHRONOS, 'lib', 'resolver.cjs'));

// Which specialist owns which incident. Mirrors tooling/org/org.json so a fix lands with one role.
const OWNER = {
  'settings-missing': 'auditor', 'nodes-down': 'ops', 'rpc-unreachable': 'ops', 'rpc-rate-limit': 'ops',
  'rpc-lagging': 'ops', 'scan-error': 'ops', 'scans-stale': 'ops', 'quotes': 'scout', 'venues': 'scout',
  'aave': 'scout', 'broken-pools': 'scout', 'feed-down': 'ops', 'sync-backlog': 'ops', 'disk': 'ops',
  'nothing-approved': 'hunter', 'no-executor': 'risk', 'no-contract': 'auditor', 'no-wallets': 'risk',
  'device-unenrolled': 'risk', 'device-pending': 'risk', 'integrity': 'auditor', 'foreign-files': 'auditor',
  'crash-loop': 'ops', 'engine-down': 'ops', 'no-wss': 'ops',
  // incidents this bridge derives from our own scan output
  'suspect-stale-edge': 'scout', 'zero-approved': 'hunter', 'quote-failures': 'scout',
};

// Incidents this bridge derives from scan evidence are not in Chronos's engine remedy table, because the
// engine never sees them. Their remedy text lives here, in the same {auto, you} shape.
const DERIVED = {
  'suspect-stale-edge': {
    auto: 'bridge re-scans; an edge that does not survive a fresh block is a stale reserve, not an opportunity',
    you: 'nothing, unless the same pool produces a top edge on two consecutive blocks — then exclude that pool',
  },
  'zero-approved': {
    auto: 'keeps scanning every block and reports the near-miss histogram (the improvement backlog)',
    you: 'widen coverage (Camelot V3, Uniswap V4 as a swap venue, Fluid) or lower MIN_NET_PROFIT_USD deliberately',
  },
  'quote-failures': {
    auto: 'a failed quote is dropped, never guessed — no route is built from it',
    you: 'add ARB_RPC_URL_2 if failures climb above ~5% of quotes',
  },
};

// Only actions this process can perform AND verify. Anything else is escalated, never faked.
const ALLOWLIST = {
  rescan: {
    what: 're-run a shadow scan and check the incident is gone',
    run: () => spawnSync(process.execPath, ['tooling/lib/scan-run.mjs', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 290000 }),
  },
};

function readFeedback() {
  if (!fs.existsSync(STATE)) return [];
  return fs.readFileSync(STATE, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}
function record(row) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.appendFileSync(STATE, JSON.stringify(row) + '\n');
}

/** everything that is currently wrong, from real sources only */
function incidents() {
  const out = [];

  // 1. our own scan evidence
  if (fs.existsSync(SCAN)) {
    const s = JSON.parse(fs.readFileSync(SCAN, 'utf8'));
    const last = (s.runs || []).filter((r) => !r.error).at(-1);
    if (last) {
      if (last.suspects?.length) {
        out.push({
          id: 'suspect-stale-edge',
          severity: 'warning',
          source: `scan block ${last.block}`,
          message: `${last.suspects.length} edge(s) far above a real cross-venue spread (e.g. ${last.suspects[0].edgeBps.toFixed(0)} bps on ${last.suspects[0].path.join('→')})`,
          evidence: { block: last.block, top: last.suspects[0] },
        });
      }
      if (!last.approved) {
        out.push({
          id: 'zero-approved',
          severity: 'info',
          source: `scan block ${last.block}`,
          message: `0 routes cleared the floor; ${last.cycles.nearMiss10bps} cycle(s) within 10 bps of break-even`,
          evidence: { cycles: last.cycles, gasGwei: last.gasGwei, premiumBps: last.premiumBps },
        });
      }
      if ((last.quotes?.failed || 0) > 0) {
        out.push({
          id: 'quote-failures',
          severity: 'info',
          source: `scan block ${last.block}`,
          message: `${last.quotes.failed} of ${last.quotes.unique} quotes failed`,
          evidence: last.quotes,
        });
      }
    }
    if (s.blocked?.length) out.push({ id: 'settings-missing', severity: 'critical', source: 'scan preflight', message: `preflight blocked: ${s.blocked.join(', ')}`, evidence: { blocked: s.blocked } });
  } else {
    out.push({ id: 'scans-stale', severity: 'warning', source: 'tooling', message: 'no scan report yet: the scanner has not been run from this workspace', evidence: {} });
  }

  // 2. the engine's own agent event log, when the engine has run here
  const ev = path.join(CHRONOS, 'data', 'agents', 'events.jsonl');
  if (fs.existsSync(ev)) {
    const rows = fs.readFileSync(ev, 'utf8').split('\n').filter(Boolean).slice(-200).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    const open = new Map();
    for (const r of rows) {
      if (r.outcome === 'detected') open.set(r.source, r);
      if (r.outcome === 'fixed') open.delete(r.source);
    }
    for (const [id, r] of open) out.push({ id, severity: r.severity || 'warning', source: 'engine agents log', message: r.message, evidence: { ts: r.ts } });
  }

  // 3. env readiness, by name only
  const envRun = spawnSync(process.execPath, ['tooling/lib/check-env.mjs', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
  try {
    const e = JSON.parse(envRun.stdout);
    if (e.missing.length) out.push({ id: 'settings-missing', severity: 'critical', source: 'env check', message: `${e.missing.length} required name(s) unset: ${e.missing.slice(0, 6).join(', ')}${e.missing.length > 6 ? '…' : ''}`, evidence: { missing: e.missing } });
  } catch { out.push({ id: 'settings-missing', severity: 'warning', source: 'env check', message: 'env check did not return JSON', evidence: {} }); }

  return out;
}

function ladderFor(id) {
  const p = PROBLEMS[id];
  const fb = readFeedback().filter((f) => f.incident === id && f.outcome === 'fixed');
  const base = (p?.ladder || []).map((a) => ({ action: a, what: ACTIONS[a] || a }));
  // feedback reorders: actions that actually cleared this incident move to the front
  const score = (a) => fb.filter((f) => f.action === a).length;
  return base.map((b, i) => ({ ...b, rank: i, wins: score(b.action) })).sort((x, y) => y.wins - x.wins || x.rank - y.rank);
}

function describe(inc) {
  const rem = REMEDIES[inc.id] || DERIVED[inc.id] || {};
  const lad = ladderFor(inc.id);
  return {
    ...inc,
    owner: OWNER[inc.id] || 'auditor',
    engineAuto: rem.auto || null,
    ownerMust: rem.you || null,
    ladder: lad,
    // A zero-approval block is noise until it repeats: re-scanning is the cheapest way to tell a quiet
    // block from a coverage problem, and it is the only action that can be verified from here.
    executable:
      lad.find((l) => ALLOWLIST[l.action]) ||
      (inc.id === 'suspect-stale-edge'
        ? { action: 'rescan', what: ALLOWLIST.rescan.what }
        : inc.id === 'zero-approved'
          ? { action: 'rescan', what: 're-scan to tell a quiet block from a persistent coverage gap' }
          : null),
  };
}

function status() {
  const list = incidents().map(describe);
  if (AS_JSON) { console.log(JSON.stringify({ at: new Date().toISOString(), incidents: list }, null, 2)); return list; }
  console.log(`\nAgent bridge — ${list.length} incident(s)\n`);
  if (!list.length) console.log('  nothing open\n');
  for (const i of list) {
    console.log(`[${i.severity}] ${i.id}  →  ${i.owner}`);
    console.log(`  ${i.message}`);
    console.log(`  engine by itself: ${i.engineAuto || 'nothing'}`);
    console.log(`  owner must do:    ${i.ownerMust || 'nothing'}`);
    if (i.ladder.length) console.log(`  ladder: ${i.ladder.map((l) => `${l.action}${l.wins ? `(${l.wins}✓)` : ''}`).join(' → ')}`);
    console.log('');
  }
  const byRole = {};
  for (const i of list) byRole[i.owner] = (byRole[i.owner] || 0) + 1;
  console.log('by role: ' + Object.entries(byRole).map(([r, n]) => `${r}=${n}`).join(' · '));
  console.log(`feedback file: ${path.relative(ROOT, STATE)} (${readFeedback().length} row(s))\n`);
  return list;
}

function resolve() {
  const list = incidents().map(describe);
  const plan = list.map((i) => ({ incident: i.id, role: i.owner, action: i.executable ? i.executable.action : null, why: i.executable ? i.executable.what : 'no allowlisted local action — escalated' }));
  if (!APPLY) {
    console.log('\nDRY RUN — nothing executed. Add --apply to run the allowlisted actions.\n');
    for (const p of plan) console.log(`  ${p.action ? '▶' : '⤴'} ${p.incident.padEnd(22)} ${p.role.padEnd(8)} ${p.action || 'escalate: ' + (list.find((l) => l.id === p.incident).ownerMust || 'owner decision')}`);
    console.log('');
    return;
  }
  // One run per distinct action: several incidents can share `rescan`, and re-scanning once is enough
  // evidence to judge all of them.
  const groups = new Map();
  for (const p of plan) {
    if (!p.action) { record({ ts: new Date().toISOString(), incident: p.incident, action: null, outcome: 'escalated', role: p.role }); continue; }
    if (!ALLOWLIST[p.action]) { record({ ts: new Date().toISOString(), incident: p.incident, action: p.action, outcome: 'escalated', role: p.role, note: 'action not allowlisted' }); continue; }
    groups.set(p.action, [...(groups.get(p.action) || []), p]);
  }
  for (const [action, items] of groups) {
    console.log(`▶ ${action} for ${items.map((i) => i.incident).join(', ')} (${[...new Set(items.map((i) => i.role))].join(', ')})…`);
    const r = ALLOWLIST[action].run();
    let after = null;
    try { after = JSON.parse(r.stdout); } catch { after = null; }
    const last = after ? (after.runs || []).filter((x) => !x.error).at(-1) : null;
    for (const p of items) {
      // verification: the incident must actually be gone in the NEW evidence
      const still = !last || (p.incident === 'suspect-stale-edge'
        ? (last.suspects || []).length > 0
        : p.incident === 'zero-approved'
          ? !last.approved
          : p.incident === 'quote-failures'
            ? (last.quotes?.failed || 0) > 0
            : true);
      const outcome = r.status === 0 && last && !still ? 'fixed' : 'unchanged';
      record({ ts: new Date().toISOString(), incident: p.incident, action, outcome, role: p.role, evidence: { exit: r.status, block: last?.block, approved: last?.approved, suspects: (last?.suspects || []).length } });
      console.log(`  ${outcome === 'fixed' ? '✓ fixed' : '· unchanged'}  ${p.incident}`);
    }
  }
  console.log('\nfeedback recorded. `learn` ranks the ladders by what actually worked.\n');
}

function learn() {
  const fb = readFeedback();
  const by = {};
  for (const f of fb) {
    const k = `${f.incident}|${f.action || 'escalate'}`;
    by[k] = by[k] || { incident: f.incident, action: f.action || 'escalate', tries: 0, fixed: 0, escalated: 0 };
    by[k].tries++;
    if (f.outcome === 'fixed') by[k].fixed++;
    if (f.outcome === 'escalated') by[k].escalated++;
  }
  const rows = Object.values(by).map((r) => ({ ...r, rate: r.tries ? +(r.fixed / r.tries).toFixed(2) : 0 })).sort((a, b) => b.rate - a.rate || b.tries - a.tries);
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(path.resolve('tooling/schema/remedy-ranking.json'), JSON.stringify({ at: new Date().toISOString(), rows }, null, 2));
  if (!rows.length) console.log('\nNo feedback yet. Run `resolve --apply`, then `learn`.\n');
  else {
    console.log('\nWhat actually worked (incident × action):\n');
    for (const r of rows) console.log(`  ${String(r.rate).padEnd(5)} ${r.incident.padEnd(22)} ${r.action.padEnd(14)} ${r.fixed}/${r.tries} fixed`);
    console.log('\n→ tooling/schema/remedy-ranking.json\n');
  }
}

const [cmd] = args;
if (cmd === 'status') status();
else if (cmd === 'resolve') resolve();
else if (cmd === 'learn') learn();
else if (cmd === 'feedback') {
  const row = { ts: new Date().toISOString(), incident: opt('--incident'), action: opt('--action', null), outcome: opt('--outcome', 'unchanged'), role: opt('--role', null), note: opt('--note', null) };
  record(row);
  console.log('recorded: ' + JSON.stringify(row));
} else {
  console.log('usage: agent-bridge.mjs status | resolve [--apply] | feedback --incident X --action Y --outcome Z | learn');
  process.exitCode = 1;
}
