// PURPOSE: Sentinel module or file in chronos-console.
'use strict';
// SENTINEL — the review that runs when nothing else is happening. It is not a daemon and does not pretend to be one:
// there is no process here that keeps running between commands. What it is instead is a review that costs little, is
// safe to interrupt, resumes from a state file, and can be called at any quiet moment (cron, the shell hook, or by
// hand). It reads what changed since the last review, turns it into findings, and STOPS: nothing is sent, nothing is
// spent, and nothing is applied without an explicit approval. A failure to read something is reported as a gap in the
// review, never as a clean bill.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
// the repository around the console folder: the ledger, the loop graph and the reports are resolved against it
const REPO = path.join(ROOT, '..', '..');
const DATA = process.env.CHRONOS_DATA_DIR || path.join(ROOT, 'data');
const STATE = (dataDir = DATA) => path.join(dataDir, 'sentinel.json');
const FINGERPRINT = (review, evidence) => `${review}:${crypto.createHash('sha256').update(String(evidence)).digest('hex').slice(0, 16)}`;
const SEVERITY = ['high', 'medium', 'low'];
const SEEN_MAX = 500;
// a fix that moves money or publishes is never carried out here: it is named and left to the ledger, where it has an
// approver and a proof. A review may propose it; only the owner may run it.
const MONEY = /\b(deploy|send|swap|transfer|approve|bridge|liquidat|publish|push|--live|--mainnet)\b/i;

/** a log line the operator would act on: the log list already decides which lines are critical */
const REVIEWS = [
  {
    id: 'log-errors', cost: 'cheap', reads: ['every log in lib/logs.cjs'], severity: 'high',
    finds: 'a line in a log tail that reads as an error, a crash or a refusal since the last review',
    why: 'a failure that only exists in a log file is a failure nobody has read',
    run(ctx) {
      const t = ctx.logTail(ctx.dataDir, { lines: 200 });
      return t.problems.map((p) => ({
        severity: p.id === 'crash' || p.id === 'errors' || p.id === 'engine-errors' ? 'high' : 'medium',
        what: `${p.id} log: ${String(p.line).slice(0, 140)}`,
        evidence: `${p.id}: ${p.line}`,
        fix: { command: 'chronos logs', why: 'read the whole tail with the file it came from' },
      }));
    },
  },
  {
    id: 'log-stale', cost: 'cheap', reads: ['data/logs/engine.out.log', 'data/telemetry.jsonl'], severity: 'medium',
    finds: 'the engine log stopped growing while the record shows calls were made afterwards',
    why: 'a silent log looks healthy and hides a writer that stopped',
    run(ctx) {
      let st = null;
      try { st = ctx.stat(ctx.logPath(ctx.dataDir, 'engine')); } catch (e) { return [{ skipped: `the engine log cannot be read: ${e.code || e.message}` }]; }
      const { events } = ctx.readTelemetry({ dataDir: ctx.dataDir, limit: 200 });
      const last = events.filter((e) => e.kind === 'api' || e.kind === 'key').slice(-1)[0];
      if (!last) return [];
      const lastMs = Date.parse(last.at);
      if (!Number.isFinite(lastMs)) return [];
      const gap = ctx.graceMs;
      if (st.mtimeMs >= lastMs - gap) return [];
      return [{
        severity: 'medium',
        what: `the engine log last changed ${new Date(st.mtimeMs).toISOString()}, after the last recorded call at ${last.at}`,
        evidence: `log-stale: ${st.mtimeMs} < ${lastMs}`,
        fix: { command: 'chronos logs', why: 'something is writing calls without writing the log, or the log write is failing' },
      }];
    },
  },
  {
    id: 'telemetry-error', cost: 'cheap', reads: ['data/telemetry.jsonl'], severity: 'high',
    finds: 'the record\'s own state is error, or a credential failed inside the window',
    why: 'a failing key is cheaper to see here than to discover on the next send',
    run(ctx) {
      const g = ctx.gauge({ dataDir: ctx.dataDir, nowMs: ctx.now });
      const out = [];
      if (g.state === 'error') {
        out.push({
          severity: 'high',
          what: `the record reads error: ${g.explain || 'the newest events failed'}`,
          evidence: `gauge: error at ${g.lastAt || 'unknown'}`,
          fix: { command: 'chronos telemetry', why: 'name the key and the host that are failing before anything else spends' },
        });
      }
      const s = ctx.summarise({ dataDir: ctx.dataDir });
      for (const k of s.byKey || []) {
        if (!k.failed) continue;
        out.push({
          severity: k.errorRatePct > 50 ? 'high' : 'medium',
          what: `${k.id} failed ${k.failed} of ${k.calls} calls (${k.errorRatePct}%) on ${(k.hosts || []).join(', ') || 'an unnamed host'}`,
          evidence: `key: ${k.id} ${k.failed}/${k.calls}`,
          fix: { command: 'chronos keys', why: 'check the credential before the next call is spent on it' },
        });
      }
      return out;
    },
  },
  {
    id: 'loops-open', cost: 'cheap', reads: ['the loop graph in lib/loops.cjs'], severity: 'medium',
    finds: 'a loop that does not close, or an artifact older than the input that feeds it',
    why: 'an open loop is work that will be rediscovered at the worst moment',
    run(ctx) {
      // the loop graph resolves its nodes against the repository root, so it is given that and not the console folder
      const a = ctx.audit({ root: ctx.repoRoot });
      const out = (a.loops || []).filter((l) => !l.closed).map((l) => ({
        severity: 'medium',
        what: `loop ${l.id} is open: ${(l.missingFiles || []).join(', ') || 'its gate is not a trigger moment'}`,
        evidence: `loop-open: ${l.id} ${(l.missingFiles || []).join(',')}`,
        fix: { command: 'chronos loops', why: 'see which node of the loop is missing' },
      }));
      for (const p of a.problems || []) out.push({ severity: 'medium', what: p, evidence: `loop-problem: ${p}`, fix: { command: 'chronos loops', why: 'the graph names what is missing' } });
      return out;
    },
  },
  {
    id: 'reports-due', cost: 'cheap', reads: ['lib/reporttiers.cjs', 'data/reports.json'], severity: 'low',
    finds: 'a report whose cadence has passed and which was not written',
    why: 'the owner reads the report on its cadence, not when someone remembers',
    run(ctx) {
      return (ctx.dueTiers() || []).filter((t) => t.due).map((t) => ({
        severity: 'low',
        what: `${t.id} is due (${t.cadence}, ${t.at}): ${t.why || 'its cadence has passed'}`,
        evidence: `report-due: ${t.id} ${t.lastAt || 'never'}`,
        fix: { command: `chronos report ${t.id}`, why: 'write it on its cadence rather than from memory' },
      }));
    },
  },
  {
    id: 'ledger-stalled', cost: 'cheap', reads: ['OPEN-WORK.json'], severity: 'low',
    finds: 'an open ledger item whose recorded progress has not moved in seven days',
    why: 'an item that stopped moving is either blocked or forgotten; both are worth naming',
    run(ctx) {
      let ledger = null;
      try { ledger = JSON.parse(ctx.readText(path.join(ctx.root, 'OPEN-WORK.json'))); } catch (e) { return [{ skipped: `the ledger cannot be read: ${e.code || 'unparseable'}` }]; }
      const items = ledger.items || ledger.open || [];
      const out = [];
      for (const it of items) {
        if (it.state !== 'open') continue;
        const at = Date.parse(it.progress || it.opened || '');
        if (!Number.isFinite(at)) continue;
        const days = Math.floor((ctx.now - at) / 86400000);
        if (days < 7) continue;
        out.push({
          severity: 'low',
          what: `${it.id} has been open ${days} days without a recorded move`,
          evidence: `ledger-stalled: ${it.id} ${new Date(at).toISOString()}`,
          fix: { command: 'node tooling/plan.mjs list', why: 're-order it, narrow it, or close it with proof' },
        });
      }
      return out;
    },
  },
  {
    id: 'seal-drift', cost: 'slow', reads: ['SEAL.json', 'every code file'], severity: 'high',
    finds: 'code that differs from the seal, so an installed copy is not the code this repository describes',
    why: 'an archive that installs different code from the one tested is the defect this whole check exists for',
    run(ctx) {
      const v = ctx.verify();
      if (v.ok) return [];
      const bits = [
        (v.changed || []).length ? `changed: ${v.changed.slice(0, 4).join(', ')}` : '',
        (v.missing || []).length ? `missing: ${v.missing.slice(0, 4).join(', ')}` : '',
        (v.added || []).length ? `added: ${v.added.slice(0, 4).join(', ')}` : '',
      ].filter(Boolean).join(' · ');
      return [{
        severity: 'high',
        what: `the seal does not match the code: ${bits || 'verify reported a mismatch without naming it'}`,
        evidence: `seal-drift: ${bits}`,
        fix: { command: 'chronos verify', why: 'a pushed archive must be the code that was tested' },
      }];
    },
  },
];

/** the default ports: real modules, loaded lazily so one broken import cannot take the whole review down */
function ports(over = {}) {
  const lazy = (load, name) => {
    try { return load(); } catch (e) { const err = new Error(`${name} is unavailable: ${e.message}`); err.lazy = true; throw err; }
  };
  return {
    readText: (p) => fs.readFileSync(p, 'utf8'),
    stat: (p) => fs.statSync(p),
    logPath: (dataDir, id) => lazy(() => require('./logs.cjs'), 'lib/logs.cjs').logPath(dataDir, id),
    logTail: (dataDir, o) => lazy(() => require('./logs.cjs'), 'lib/logs.cjs').tail(dataDir, o),
    readTelemetry: (o) => lazy(() => require('./telemetry.cjs'), 'lib/telemetry.cjs').read(o),
    summarise: (o) => lazy(() => require('./telemetry.cjs'), 'lib/telemetry.cjs').summary(o),
    gauge: (o) => lazy(() => require('./telemetry.cjs'), 'lib/telemetry.cjs').gauge(o),
    audit: (o) => lazy(() => require('./loops.cjs'), 'lib/loops.cjs').audit(o),
    dueTiers: () => lazy(() => require('./reporttiers.cjs'), 'lib/reporttiers.cjs').due(),
    verify: () => lazy(() => require('./integrity.cjs'), 'lib/integrity.cjs').verify(),
    ...over,
  };
}

function loadState(dataDir) {
  const file = STATE(dataDir);
  let raw = null;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { state: { at: null, seen: [], findings: [], applied: [] }, file, problem: null };
    return { state: { at: null, seen: [], findings: [], applied: [] }, file, problem: `the state file cannot be read (${e.code || e.message}); this review starts from nothing` };
  }
  try {
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object' || !Array.isArray(s.seen)) throw new Error('not a sentinel state');
    return { state: { at: s.at || null, seen: s.seen, findings: Array.isArray(s.findings) ? s.findings : [], applied: Array.isArray(s.applied) ? s.applied : [] }, file, problem: null };
  } catch (e) {
    return { state: { at: null, seen: [], findings: [], applied: [] }, file, problem: `the state file is corrupt (${e.message}); every finding is treated as new` };
  }
}

function saveState(dataDir, state) {
  const file = STATE(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file); // atomic: a review interrupted mid-write leaves the previous state intact
  return file;
}

/**
 * One review. Read-only except for the state file. `deps` exists so a test can hand it a synthetic tree; in normal use
 * every port is the real module it names.
 */
function review({ root = REPO, dataDir = DATA, now = Date.now(), since = null, graceMs = 30 * 60000, deps = {} } = {}) {
  const ctx = { root, repoRoot: root, dataDir, now, since, graceMs, ...ports(deps) };
  const loaded = loadState(dataDir);
  const seen = new Set(loaded.state.seen);
  const findings = [];
  const ran = [];
  const skipped = [];
  if (loaded.problem) skipped.push({ id: 'state', why: loaded.problem });
  for (const r of REVIEWS) {
    let out;
    try { out = r.run(ctx); } catch (e) {
      // a lazy module that cannot load is a skipped review with its own words, never a silent pass
      skipped.push({ id: r.id, why: e.lazy ? e.message : `${r.id} failed: ${e.message}` });
      continue;
    }
    const list = Array.isArray(out) ? out : [];
    const real = [];
    for (const f of list) {
      if (f && f.skipped) { skipped.push({ id: r.id, why: f.skipped }); continue; }
      const id = FINGERPRINT(r.id, f.evidence);
      if (seen.has(id)) continue; // the same line twice is one finding, however many reviews see it
      if (real.some((x) => x.id === id)) continue;
      real.push({
        id, review: r.id, severity: SEVERITY.includes(f.severity) ? f.severity : 'medium',
        what: String(f.what || '').slice(0, 400), evidence: String(f.evidence || '').slice(0, 400),
        fix: f.fix || null, approved: false,
      });
    }
    if (real.length) findings.push(...real);
    ran.push(r.id);
  }
  findings.sort((a, b) => SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity));
  const state = {
    at: new Date(now).toISOString(), since: since || loaded.state.at,
    seen: [...loaded.state.seen, ...findings.map((f) => f.id)].slice(-SEEN_MAX),
    findings, applied: loaded.state.applied.slice(-SEEN_MAX),
  };
  const file = saveState(dataDir, state);
  const slow = REVIEWS.filter((r) => ran.includes(r.id) && r.cost === 'slow').length;
  return {
    at: state.at, since: state.since, findings, ran, skipped, stateFile: file, stateProblem: loaded.problem,
    cost: slow ? `slow (${slow} review${slow === 1 ? '' : 's'} reads every code file)` : 'cheap',
    counts: { findings: findings.length, high: findings.filter((f) => f.severity === 'high').length, ran: ran.length, skipped: skipped.length },
  };
}

/** whether enough quiet time has passed to review again, and why not when it has not */
function idle({ now = Date.now(), lastAt = null, idleSec = 900 } = {}) {
  const span = Math.max(Number(idleSec) || 0, 0) * 1000;
  if (!lastAt) return { mayReview: true, waitSec: 0, why: 'no review has run yet' };
  const last = Date.parse(lastAt);
  if (!Number.isFinite(last)) return { mayReview: true, waitSec: 0, why: `the last review time (${lastAt}) cannot be read, so the review is not held back` };
  const age = now - last;
  if (age < 0) return { mayReview: true, waitSec: 0, why: 'the last review time is in the future; the clock is worth checking' };
  if (age >= span) return { mayReview: true, waitSec: 0, why: `${Math.round(age / 1000)}s since the last review, over the ${Math.round(span / 1000)}s window` };
  return { mayReview: false, waitSec: Math.ceil((span - age) / 1000), why: `${Math.round(age / 1000)}s since the last review; ${Math.ceil((span - age) / 1000)}s to wait` };
}

/**
 * Apply one finding. It refuses an unapproved one, refuses an unknown one, and refuses anything that moves money or
 * publishes: those live in the ledger, where they have an approver and a proof.
 */
function apply(id, { approved = false, dataDir = DATA, now = Date.now() } = {}) {
  const loaded = loadState(dataDir);
  const f = loaded.state.findings.find((x) => x.id === id);
  if (!f) throw new Error(`sentinel: no finding ${id} is open: run chronos sentinel --review first`);
  if (approved !== true) throw new Error(`sentinel: ${id} is not approved: approval is an explicit act, not a default`);
  const command = f.fix && f.fix.command ? String(f.fix.command) : '';
  if (!command) throw new Error(`sentinel: ${id} carries no command to run; read it and decide by hand`);
  if (MONEY.test(command)) {
    throw new Error(`sentinel: ${id} asks for a money or publish action (${command}): open it in the ledger with an estimate, never here`);
  }
  const state = {
    ...loaded.state, at: new Date(now).toISOString(),
    findings: loaded.state.findings.filter((x) => x.id !== id),
    applied: [...loaded.state.applied, { id, at: new Date(now).toISOString(), command }].slice(-SEEN_MAX),
  };
  saveState(dataDir, state);
  return { applied: true, id, command, review: f.review };
}

function summary(r) {
  return {
    at: r.at, since: r.since, findings: r.counts.findings, high: r.counts.high,
    ran: r.counts.ran, skipped: r.counts.skipped, cost: r.cost, stateProblem: r.stateProblem,
    byReview: r.findings.reduce((m, f) => { m[f.review] = (m[f.review] || 0) + 1; return m; }, {}),
  };
}

function lines(r) {
  const out = [];
  const s = summary(r);
  out.push(`  SENTINEL — idle review at ${r.at}${r.since ? ` (since ${r.since})` : ' (first review)'}`);
  out.push(`  ${s.findings} finding${s.findings === 1 ? '' : 's'} · ${s.high} high · ${s.ran} review${s.ran === 1 ? '' : 's'} ran · ${s.skipped} skipped · ${s.cost}`);
  if (r.stateProblem) out.push(`  state: ${r.stateProblem}`);
  for (const f of r.findings) {
    out.push('');
    out.push(`  [${f.severity}] ${f.what}`);
    out.push(`    fix: ${f.fix ? f.fix.command : '(none)'}${f.fix && f.fix.why ? ` — ${f.fix.why}` : ''}`);
    out.push(`    id:  ${f.id}`);
  }
  if (r.skipped.length) {
    out.push('');
    out.push('  not reviewed:');
    for (const k of r.skipped) out.push(`    ${k.id}: ${k.why}`);
  }
  if (!r.findings.length && !r.skipped.length) out.push('\n  nothing to act on since the last review');
  out.push('');
  out.push(`  state: ${r.stateFile} · nothing was sent, spent or applied`);
  return out.join('\n');
}

module.exports = { REVIEWS, SEVERITY, MONEY, review, summary, lines, apply, idle, stateFile: STATE, ROOT, REPO };
