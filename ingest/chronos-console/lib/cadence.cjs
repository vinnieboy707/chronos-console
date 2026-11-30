'use strict';
// The real gap between scans, read from the engine's own log — read-only, never a send and never a guess.
// The daemon writes exactly one line per successful scan, in a fixed shape:
//   ~~~~ 2026-11-30T16:20:01.123Z scan ok · block 528859243 · 8161 ms · 2103 quotes · node ALCHEMY_API_KEY
// Everything here only reads that file. Numbers come from timestamps that really happened, so "one scan every N s"
// stops being arithmetic about a plan.
const fs = require('fs');
const LINE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\s+scan ok\b/;

/** the timestamps (ms) of every scan line, in file order */
function parse(text) {
  const at = [];
  for (const l of String(text || '').split('\n')) {
    const m = LINE.exec(l);
    if (m) { const t = Date.parse(m[1]); if (Number.isFinite(t)) at.push(t); }
  }
  return at;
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

/** read the engine log (tail) → { file, at, gaps, stats } */
function read(dataDir, { lines = 20000 } = {}) {
  const file = require('./logs.cjs').logPath(dataDir, 'engine');
  let text = '';
  try {
    const buf = fs.readFileSync(file, 'utf8');
    const all = buf.split('\n');
    text = all.slice(Math.max(0, all.length - Math.max(10, Number(lines) || 20000))).join('\n');
  } catch (_) { return { file, at: [], gaps: [], stats: stats([]) }; }
  const at = parse(text);
  return { file, at, gaps: gaps(at), stats: stats(at) };
}

module.exports = { parse, gaps, stats, read, LINE };
