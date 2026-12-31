// PURPOSE: Genie module or file in chronos-console.
'use strict';
// The brain's front door: every section of Chronos in one read-only briefing, with the next real actions — what the
// engine knows, what the company decided, and what only you can do. Sections map onto the commands that own them:
//   engine (chronos phone) · trading (chronos scan/nodes) · cash (chronos progress/payout)
//   risk (chronos doctor/policies) · build (chronos release-check/update) · company (chronos assist)
// Nothing here scans, signs, deploys or sends: it reads the signed engine state, the company journal and the engine log
// and turns them into sentences and commands. A made number is only ever one verified from a receipt.
const fs = require('fs');
const path = require('path');

const SECTIONS = Object.freeze([
  { id: 'engine', title: 'Engine', run: 'chronos phone' },
  { id: 'trading', title: 'Trading', run: 'chronos scan' },
  { id: 'cash', title: 'Cash', run: 'chronos progress' },
  { id: 'risk', title: 'Risk', run: 'chronos doctor' },
  { id: 'build', title: 'Build', run: 'chronos release-check' },
  { id: 'company', title: 'Company', run: 'chronos assist' },
]);

const usd = (n) => (Number.isFinite(n) ? `${n < 0 ? '−' : ''}$${Math.abs(n) < 1 ? Math.abs(n).toFixed(4) : Math.abs(n).toFixed(2)}` : '—');
const secs = (ms) => (ms >= 10000 ? Math.round(ms / 1000) : (ms / 1000).toFixed(1));
const ago = (ms) => (ms === null || ms === undefined ? 'never' : ms < 60000 ? `${Math.round(ms / 1000)} s` : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${(ms / 3600000).toFixed(1)} h`);
const short = (a) => (a ? `${String(a).slice(0, 8)}…${String(a).slice(-4)}` : '—');
/** a link is opened only when it is https: no other scheme ever reaches the opener */
const portalOpen = (url) => (typeof url === 'string' && /^https:\/\/[^\s]+$/i.test(url) ? url : null);

/** the engine facts every caller needs, mapped once from the signed state the daemon publishes */
function engineFromState(st, alive) {
  if (!st) return { alive: false };
  const top = st.res && st.res.indicators && (st.res.indicators.blockedBy || [])[0];
  const first = st.res && st.res.candidates && st.res.candidates[0];
  return {
    alive: !!alive, phase: st.phase, paused: !!st.paused, interval: st.interval, lastScanAt: st.lastScanAt || 0,
    block: st.res ? st.res.blockNumber : null, approved: st.res ? st.res.approved : null,
    bestNetUsd: first ? first.netUsd : null, blocker: top ? top.filter : null,
    mode: st.mode ? st.mode.mode : null, safe: !!st.safe, exec: st.exec || null, realized: st.realized || null, update: st.update || null,
  };
}

/** the briefing: pure facts in, sections + ordered actions out (no reads, no writes, no network) */
function brief(x = {}) {
  const now = x.now || Date.now();
  const e = x.engine || {};
  const cad = x.cadence || {};
  const co = x.company || null;
  const set = x.settings || {};
  const interval = Number(e.interval) || 20;
  const ageMs = e.lastScanAt ? Math.max(0, now - e.lastScanAt) : null;
  const stale = !!e.alive && ageMs !== null && ageMs > Math.max(60000, interval * 3000);
  const rz = e.realized || {};
  const net = Number(rz.totalNetUsd) || 0;
  const execN = Array.isArray(rz.executions) ? rz.executions.length : 0;
  const ex = e.exec || {};
  const approved = Number.isFinite(Number(e.approved)) ? Number(e.approved) : null;
  const best = Number.isFinite(Number(e.bestNetUsd)) ? Number(e.bestNetUsd) : null;
  const blocker = e.blocker || null;
  const update = e.update && e.update.version ? String(e.update.version) : null;
  const open = portalOpen(set.portalUrl);
  const version = x.version || require('../package.json').version;
  const R = {};

  if (!e.alive) R.engine = { state: 'bad', line: e.lastScanAt ? `not running · last scan ${ago(ageMs)} ago` : 'not running here (no signed engine state)', evidence: 'data/live/state.json' };
  else if (e.paused) R.engine = { state: 'warn', line: `paused · last scan ${ago(ageMs)} ago`, evidence: `interval ${interval} s` };
  else R.engine = { state: stale ? 'warn' : 'ok', line: `running · last scan ${ago(ageMs)} ago · every ${interval} s`, evidence: cad.n ? `median gap ${secs(cad.medianMs)} s · ~${cad.perHour}/hour from ${cad.n} gaps` : 'no cadence measured yet' };

  if (!e.alive || approved === null) R.trading = { state: 'unknown', line: 'no scan to read yet', evidence: 'start the engine (chronos phone)' };
  else {
    const parts = [`${approved} approved`, best !== null ? `best ${usd(best)}` : 'no positive net'];
    if (blocker) parts.push(`top blocker: ${blocker}`);
    R.trading = { state: approved > 0 ? 'ok' : 'warn', line: parts.join(' · '), evidence: e.block ? `scan at block ${e.block}` : null };
  }

  R.cash = net > 0
    ? { state: 'ok', line: `${usd(net)} net, verified from ${execN} receipt(s)`, evidence: 'receipts, not estimates' }
    : { state: 'warn', line: execN ? `${usd(net)} net from ${execN} verified execution(s): no profit yet` : 'no verified profit yet (no receipt from your contract)', evidence: 'chronos measure' };

  if (!e.alive) R.risk = { state: 'unknown', line: 'engine stopped: nothing is being sent', evidence: null };
  else if (e.safe) R.risk = { state: 'bad', line: 'SHADOW held after repeated crashes · sends off', evidence: 'chronos assist' };
  else if (e.mode === 'LIVE' && !ex.executorReady) R.risk = { state: 'bad', line: `LIVE but the executor is not ready: ${ex.why || 'unknown reason'}`, evidence: 'nothing can be sent until this is fixed' };
  else if (!ex.executorReady) R.risk = { state: 'warn', line: `SHADOW · executor not ready: ${ex.why || 'not configured'}`, evidence: ex.address ? `executor ${short(ex.address)}` : null };
  else R.risk = { state: 'ok', line: `${e.mode || 'SHADOW'} · executor ready${Number.isFinite(Number(ex.gasEth)) ? ` · ${Number(ex.gasEth).toFixed(4)} ETH gas` : ''}`, evidence: ex.address ? `executor ${short(ex.address)}` : null };

  R.build = update
    ? { state: 'warn', line: `v${version} · v${update} available`, evidence: 'chronos update' }
    : { state: 'ok', line: `v${version}${e.alive && e.phase ? ` · engine ${e.phase}` : ''}`, evidence: null };

  if (!co) R.company = { state: 'unknown', line: 'no company state yet: it starts with the engine', evidence: 'chronos phone' };
  else {
    const pend = co.pending ? `${co.pending.key} ${co.pending.from} → ${co.pending.value} (verifying)` : 'no change pending';
    const last = Array.isArray(co.decisions) && co.decisions.length ? co.decisions[co.decisions.length - 1] : null;
    R.company = { state: co.pending ? 'warn' : 'ok', line: `${co.authority === 'full' ? 'full control until first profit' : 'limits only'} · ${pend}${last ? ` · last: ${last.what} (${last.outcome})` : ''}`, evidence: 'data/company/state.json' };
  }

  let headline, tone;
  if (!e.alive) {
    headline = e.lastScanAt ? `The engine is not running: no scan for ${ago(ageMs)}.` : 'The engine is not running on this device.';
    tone = 'bad';
  } else if (net > 0) {
    headline = `Verified profit: ${usd(net)} net from ${execN} receipt(s) · ${e.mode || 'SHADOW'}.`;
    tone = 'ok';
  } else {
    headline = `Scanning every ${interval} s${e.block ? ` at block ${e.block}` : ''} · no verified profit yet${blocker ? ` · top blocker: ${blocker}` : ''}.`;
    tone = 'warn';
  }

  // the next real actions, in the order that unblocks the most: an engine first, then the money path, then upkeep
  const A = [];
  const add = (title, run, why, opens) => A.push({ title, run, why, opens: opens || null, owner: 'you' });
  if (!e.alive) add('Start the engine', 'chronos phone', e.lastScanAt ? `no signed engine process is alive (last scan ${ago(ageMs)} ago); this keeps it running at boot` : 'no signed engine state: this device is not running the engine');
  else if (stale) add('Find out why scans stopped', 'chronos cadence', `no scan for ${ago(ageMs)} (interval ${interval} s): cadence names the wait or error between the last two scans`);
  if (cad.long > 0 && cad.unexplained > 0) add('Read the unexplained gaps', 'chronos cadence', `${cad.unexplained} long gap(s) have nothing logged in them: the engine was stopped, or the log rotated`);
  if (update) add(`Update to v${update}`, 'chronos update', `you are on v${version}; the engine and dashboard pick up the new release`);
  if (e.alive && !ex.executorReady) add('Make the executor ready', 'chronos mainnet', ex.why || 'no executor is configured yet; this walks every step in order, sending only on YES');
  if (e.alive && approved === 0 && best !== null && best > 0) add('See what blocks the closest route', 'chronos progress', `best route nets ${usd(best)} but nothing is approved: the road to cash names the rule that blocks it`);
  if (!open) add('Set your portal URL', 'chronos set CHRONOS_PORTAL_URL <https://…>', 'the portal holds the graphs, the decisions and the payout page; without it nothing can open');
  if (net > 0) add('Plan the payout', 'chronos payout --plan', `${usd(net)} is verified; the plan shows the split (30% tax reserve) before anything is sent`, open);
  else if (e.alive && !stale) add('Measure the engine', 'chronos measure', 'a timed run with a GO / NO-GO: it sends nothing and says whether the edge is real');
  if (!A.length) add('Wait for the next window', 'chronos cadence', 'everything checks out: the engine keeps scanning and the VP keeps deciding');

  return {
    at: new Date(now).toISOString(), version, tone, headline,
    sections: SECTIONS.map((s) => ({ ...s, ...(R[s.id] || { state: 'unknown', line: 'not measured', evidence: null }) })),
    next: A.slice(0, 5).map((a, i) => ({ n: i + 1, ...a })),
    open,
    settings: { portal: !!open, minNetUsd: Number.isFinite(Number(set.minNetUsd)) ? Number(set.minNetUsd) : null },
  };
}

/** collect the facts from this device: signed engine state, company state, engine log. Read-only, no network. */
function collect({ dataDir, env = () => undefined, now = Date.now(), version = require('../package.json').version } = {}) {
  const LS = require('./livestate.cjs');
  const ls = LS.read(dataDir);
  const st = ls.ok ? ls.state : null;
  const alive = !!st && LS.alive(st, Math.max(30000, (Number(st.interval) || 20) * 3000)) && ['running', 'paused', 'error'].includes(st.phase);
  const C = require('./cadence.cjs').read(dataDir, { now });
  let co = null; try { co = JSON.parse(fs.readFileSync(path.join(dataDir, 'company', 'state.json'), 'utf8')); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the engine has not written one */ }
  return {
    now, version,
    engine: engineFromState(st, alive),
    cadence: { n: C.stats.n, medianMs: C.stats.medianMs, perHour: C.stats.perHour, long: C.long.long.length, unexplained: C.long.unexplained },
    company: co ? { authority: co.authority, pending: co.pending || null, decisions: (co.decisions || []).slice(-3) } : null,
    settings: { portalUrl: env('CHRONOS_PORTAL_URL') || null, minNetUsd: Number(env('MIN_NET_PROFIT_USD')) || null },
    state: ls.ok ? 'signed' : ls.reason, // 'signed' | 'none' | 'signature': a tampered file is never read as fact
  };
}

/** plain text, safe to paste into a log or a message */
function render(b) {
  const L = [`◆ chronos genie · ${b.at} · read-only`, '', `  ${b.headline}`, '', '  SECTIONS'];
  for (const s of b.sections) L.push(`    ${s.title.padEnd(8)} ${String(s.state).padEnd(7)} ${s.line}${s.evidence ? `  (${s.evidence})` : ''}`);
  L.push('', '  NEXT');
  for (const a of b.next) L.push(`    ${a.n}. ${a.title}`, `       ${a.run}`, `       ${a.why}`);
  L.push('', `  portal: ${b.settings.portal ? 'set' : 'not set'} · version ${b.version}`, '  nothing was sent.');
  return L;
}

/** the Markdown plan the genie leaves behind, so next login starts from the same real steps */
function report(b) {
  const L = [`# Chronos genie — ${b.at}`, '', `**${b.headline}**`, '', '## Sections', '', '| Section | State | What it says | Evidence |', '| --- | --- | --- | --- |'];
  for (const s of b.sections) L.push(`| ${s.title} | ${s.state} | ${String(s.line).replace(/\|/g, '\\|')} | ${s.evidence ? String(s.evidence).replace(/\|/g, '\\|') : ''} |`);
  L.push('', '## Next', '');
  for (const a of b.next) L.push(`${a.n}. **${a.title}** — ${a.why}`, `   \`${a.run}\``, '');
  L.push('_Read-only: built from the signed engine state, the company state and the engine log. Nothing was sent, and no key or URL is stored here._', '');
  return L.join('\n');
}

/** write the plan beside the data: brief.json (machine) and next.md (you). Returns the paths written. */
function write(dataDir, b) {
  const dir = path.join(dataDir, 'genie');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const briefFile = path.join(dir, 'brief.json');
  const nextFile = path.join(dir, 'next.md');
  const stored = { ...b, open: undefined }; // the URL is opened in memory, never written
  fs.writeFileSync(briefFile, JSON.stringify(stored, null, 2), { mode: 0o600 });
  fs.writeFileSync(nextFile, report(b), { mode: 0o600 });
  return [briefFile, nextFile];
}

module.exports = { brief, collect, render, report, write, engineFromState, portalOpen, SECTIONS };
