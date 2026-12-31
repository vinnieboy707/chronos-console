// PURPOSE: Cadence module or file in chronos-console.
'use strict';
// The real gap between scans and, when a gap is long, what the engine was waiting on or failing at in between — read-only from the log it wrote, never a send and never a guess.
// The daemon writes exactly one line per successful scan, in a fixed shape:
//   ~~~~ 2026-11-30T16:20:01.123Z scan ok · block 528859243 · 8161 ms · 2103 quotes · node ALCHEMY_API_KEY
// Everything here only reads that file. Numbers come from timestamps that really happened, so "one scan every N s"
// stops being arithmetic about a plan. And a gap is not left unexplained: the timestamped lines between the two scans
// are classified into the reasons the engine itself writes down — plan pace, a rate limit, a scan error, a restart.
const fs = require('fs');
const { redact } = require('./safety.cjs');
const TS = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\s+(.*)$/;
const SCAN = /^scan ok\b/;

// the four reasons a gap is allowed to have; anything else logged is counted, never invented into a reason
const KINDS = ['plan-pace', 'rate-limit', 'scan-error', 'restart'];
const LABEL = { 'plan-pace': 'plan pace', 'rate-limit': 'rate limit', 'scan-error': 'scan error', restart: 'restart' };
const RATE = /\b(429|too many requests|rate.?limit|plan limit|exceeded maximum retry|quota|capacity|cooling down)\b/i;
const PACE = /\bplan pac(e|ing)\b|\bat its plan pace\b/i;
const ERROR = /^scan error\b|^auto-fix: backing off\b|\bfailed:/i;
const RESTART = /^(?:running: \d+ pools|start-up:|init error|SHADOW HELD|BLOCKED |stopped \(forced|agent restart|settings changed on another device: restarting|watchdog: the last run stalled|Updating Chronos)/;

/** every timestamped line → [{ at, msg, scan }]; a line without a timestamp is not attributable to a moment */
function entries(text) {
  const out = [];
  for (const l of String(text || '').split('\n')) {
    const m = TS.exec(l);
    if (!m) continue;
    const at = Date.parse(m[1]);
    if (!Number.isFinite(at)) continue;
    const msg = m[2].trim();
    out.push({ at, msg, scan: SCAN.test(msg) });
  }
  return out;
}

/** the timestamps (ms) of every scan line, in file order */
function parse(text) {
  return entries(text).filter((x) => x.scan).map((x) => x.at);
}

/** gaps between consecutive scans, in ms */
function gaps(at) {
  const g = [];
  for (let i = 1; i < (at || []).length; i++) g.push(at[i] - at[i - 1]);
  return g.filter((x) => x >= 0);
}

/** { n, medianMs, meanMs, minMs, maxMs, perHour } — n = number of gaps measured */
function stats(at) {
  const g = gaps(at).slice().sort((a, b) => a - b);
  if (!g.length) return { n: 0, medianMs: null, meanMs: null, minMs: null, maxMs: null, perHour: null };
  const medianMs = g[Math.floor(g.length / 2)];
  const meanMs = Math.round(g.reduce((s, x) => s + x, 0) / g.length);
  return { n: g.length, medianMs, meanMs, minMs: g[0], maxMs: g[g.length - 1], perHour: medianMs > 0 ? Math.round(3600000 / medianMs) : null };
}

/** which of the four reasons a log line is, or null: the most specific wins (a 429 inside "scan error" is a rate limit) */
function classify(msg) {
  const m = String(msg || '');
  if (RATE.test(m)) return 'rate-limit';
  if (PACE.test(m)) return 'plan-pace';
  if (ERROR.test(m)) return 'scan-error';
  if (RESTART.test(m)) return 'restart';
  return null;
}

const LONG_MS = 60000; // a minute without a scan is long at any honest pace
/** what counts as a long gap: 3 × the median, never under a minute */
function threshold(at) {
  const s = stats(at);
  return Math.max(LONG_MS, s.n >= 3 ? Math.round((s.medianMs || 0) * 3) : 0);
}

/** one gap with the reasons found strictly between its two timestamps */
function describe(all, from, to, ms, show, open) {
  const kinds = {}; const lines = []; let others = 0;
  for (const x of all) {
    if (x.scan || x.at <= from || x.at >= to) continue;
    const kind = classify(x.msg);
    if (!kind) { others++; continue; }
    kinds[kind] = (kinds[kind] || 0) + 1;
    if (lines.length < show) lines.push({ at: x.at, kind, text: redact(x.msg).slice(0, 200) });
  }
  const total = KINDS.reduce((n, k) => n + (kinds[k] || 0), 0);
  return { from, to, ms, open, kinds, total, lines, others };
}

/**
 * explain every long gap in a log → { minMs, long: [{ from, to, ms, open, kinds, total, lines, others }], unexplained }
 * minMs is the threshold used (default: threshold(at)); a stall with no second scan yet is reported as open.
 */
function explain(text, { minMs, show = 4, now = Date.now() } = {}) {
  const all = entries(text);
  const at = all.filter((x) => x.scan).map((x) => x.at);
  const min = minMs !== undefined && minMs !== null && Number.isFinite(Number(minMs)) ? Math.max(0, Number(minMs)) : threshold(at);
  const long = [];
  for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] >= min) long.push(describe(all, at[i - 1], at[i], at[i] - at[i - 1], show, false));
  const last = at.length ? at[at.length - 1] : null;
  if (last !== null && now - last >= min) long.push(describe(all, last, now, now - last, show, true));
  return { minMs: min, long, unexplained: long.filter((g) => !g.total).length };
}

/** read the engine log (tail) → { file, at, gaps, stats, long } */
function read(dataDir, { lines = 20000, minMs, show, now } = {}) {
  const file = require('./logs.cjs').logPath(dataDir, 'engine');
  let text = '';
  try {
    const buf = fs.readFileSync(file, 'utf8');
    const all = buf.split('\n');
    text = all.slice(Math.max(0, all.length - Math.max(10, Number(lines) || 20000))).join('\n');
  } catch (_) { return { file, at: [], gaps: [], stats: stats([]), long: explain('', { minMs }) }; }
  const at = parse(text);
  return { file, at, gaps: gaps(at), stats: stats(at), long: explain(text, { minMs, show, now }) };
}

module.exports = { parse, entries, gaps, stats, classify, explain, read, KINDS, LABEL, LONG_MS };
