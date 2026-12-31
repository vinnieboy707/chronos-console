// PURPOSE: Sizes module or file in chronos-console.
'use strict';
// chronos study --sizes: where the money sits by trade size, read offline from this device's own receipts journal
// (data/journal.jsonl, lib/journal.cjs) and its last scan (data/last_scan.json). No network call, no chain read.
//
// Two kinds of number, never mixed (VOCABULARY.md §5):
//  - netExpected: each `quote` line is one optimised route at the size the optimiser chose inside SIZE_LADDER_USD, and
//    the netExpected it calculated from real quotes at that block. A calculation, never a profit.
//  - netRealized: each settled `trade` line with a receipt (success or reverted) is realizedUsd − gasUsd. A fill.
// For each, the distribution by size bucket: n, total, median and share of the positive total.
// The what-if for a candidate ladder and screen: how many positive-netExpected sizes fall inside / below / above the
// ladder, and which screen size each is nearest to (log scale). It is a count of what was measured, not a model.
// The last scan adds what the multi-size screen saw (lib/screen.cjs tally): per screen size, routes best there and
// dead there, routes rescued (dead at the largest size, alive at a smaller one) and the leg quotes the screen asked.
// Every block carries n, window, source and bound (docs/skills/R4-measured-edge.md).
const SC = require('./screen.cjs');

// USD bucket edges: by order of magnitude, with the ladder's usual rungs inside them
const EDGES = [10, 25, 100, 250, 1000, 5000, 25000];
const BUCKETS = [...EDGES.map((e, i) => `$${i ? EDGES[i - 1] : 0}–$${e}`), `$${EDGES[EDGES.length - 1]}+`];
const bucketOf = (usd) => {
  if (!Number.isFinite(usd) || usd <= 0) return null;
  let lo = 0;
  for (const e of EDGES) { if (usd < e) return `$${lo}–$${e}`; lo = e; }
  return `$${lo}+`;
};
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const med = (xs) => { const s = xs.filter(fin).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r4 = (x) => (fin(x) ? Math.round(x * 1e4) / 1e4 : null);

/** journal records → { quotes: [{ at, sizeUsd, netExpectedUsd, approved }], fills: [{ at, sizeUsd, netRealizedUsd, status }], skipped } */
function fromJournal(records) {
  const quotes = [], fills = []; let skipped = 0;
  for (const r of records || []) {
    if (!r || typeof r !== 'object') { skipped++; continue; }
    if (r.kind === 'quote') {
      if (fin(r.sizeUsd) && r.sizeUsd > 0 && fin(r.expectedUsd)) quotes.push({ at: r.at || null, sizeUsd: r.sizeUsd, netExpectedUsd: r.expectedUsd, approved: r.status === 'approved' });
      else skipped++;
    } else if (r.kind === 'trade' && r.phase === 'settled' && (r.status === 'success' || r.status === 'reverted')) {
      // a fill needs both sides: what the receipt paid and the gas it cost (a reverted trade is −gas, VOCABULARY.md §5)
      if (fin(r.sizeUsd) && r.sizeUsd > 0 && fin(r.realizedUsd) && fin(r.gasUsd)) fills.push({ at: r.at || null, sizeUsd: r.sizeUsd, netRealizedUsd: r.realizedUsd - r.gasUsd, status: r.status });
      else skipped++;
    }
  }
  return { quotes, fills, skipped };
}

/** rows → one line per size bucket: n, total, median and share of the positive total (%), for the value at `key` */
function distribution(rows, key) {
  const pos = rows.reduce((s, w) => s + (w[key] > 0 ? w[key] : 0), 0);
  return BUCKETS.map((b) => {
    const xs = rows.filter((w) => bucketOf(w.sizeUsd) === b);
    const total = xs.reduce((s, w) => s + w[key], 0);
    const posHere = xs.reduce((s, w) => s + (w[key] > 0 ? w[key] : 0), 0);
    return { bucket: b, n: xs.length, totalUsd: r4(total), medianUsd: r4(med(xs.map((w) => w[key]))), positiveSharePct: pos > 0 ? Math.round((posHere / pos) * 1000) / 10 : null };
  }).filter((x) => x.n > 0);
}

/**
 * The what-if for a candidate ladder and screen over the positive-netExpected quotes: inside / below / above the
 * ladder, and the screen size each is nearest to (log scale). o: { ladder: [usd], screenSizeUsd, screenSizesUsd }.
 */
function whatIf(quotes, o = {}) {
  const ladder = [...new Set((o.ladder || []).map(Number).filter((x) => Number.isFinite(x) && x > 0))].sort((a, b) => a - b);
  if (!ladder.length) return { ok: false, why: 'no ladder: give --ladder 25,50,… or set SIZE_LADDER_USD' };
  const lo = ladder[0], hi = ladder[ladder.length - 1];
  const screen = SC.screenSizes({ SIZE_LADDER_USD: ladder, SCREEN_SIZE_USD: o.screenSizeUsd, SCREEN_SIZES_USD: o.screenSizesUsd || null });
  const pos = (quotes || []).filter((q) => q.netExpectedUsd > 0);
  const nearest = screen.map((s) => ({ sizeUsd: s, n: 0, netExpectedUsd: 0 }));
  for (const q of pos) { const s = SC.nearestRung(screen, q.sizeUsd); const x = nearest.find((y) => y.sizeUsd === s); if (x) { x.n++; x.netExpectedUsd += q.netExpectedUsd; } }
  for (const x of nearest) x.netExpectedUsd = r4(x.netExpectedUsd);
  return {
    ok: true, ladder, screenSizesUsd: screen, positive: pos.length,
    inLadder: pos.filter((q) => q.sizeUsd >= lo && q.sizeUsd <= hi).length, belowLadder: pos.filter((q) => q.sizeUsd < lo).length, aboveLadder: pos.filter((q) => q.sizeUsd > hi).length,
    nearestScreenSize: nearest,
  };
}

/** what the last scan's multi-size screen saw (indicators.raw), or null when the scan predates it */
function fromLastScan(scan) {
  const raw = scan && scan.indicators && scan.indicators.raw;
  if (!raw || !Array.isArray(raw.screenSizesUsd)) return null;
  return { block: scan.blockNumber ?? null, screenSizesUsd: raw.screenSizesUsd, bySize: raw.bySize || [], rescued: raw.rescued ?? null, smallOnly: raw.smallOnly ?? null, legQuotes: raw.legQuotes || null, routesScreened: scan.routesScreened ?? null, routesDead: scan.routesDead ?? null };
}

/** the whole assessment: { quotes, fills, whatIf, lastScan } with n, window, source and bound on each part */
function assess({ records = [], lastScan = null, ladder = [], screenSizeUsd = null, screenSizesUsd = null } = {}) {
  const j = fromJournal(records);
  const win = (xs) => (xs.length ? { from: xs[0].at, to: xs[xs.length - 1].at } : null);
  return {
    quotes: { n: j.quotes.length, window: win(j.quotes), source: 'data/journal.jsonl quote lines (netExpected: a calculation from quotes at one block, never a fill)', bound: 'sizes are what the optimiser chose inside the ladder of the time', bySize: distribution(j.quotes, 'netExpectedUsd') },
    fills: { n: j.fills.length, window: win(j.fills), source: 'data/journal.jsonl settled trade lines with a receipt (netRealized = realizedUsd − gasUsd)', bound: 'only trades this device sent', bySize: distribution(j.fills, 'netRealizedUsd') },
    whatIf: { ...whatIf(j.quotes, { ladder, screenSizeUsd, screenSizesUsd }), source: 'the same quote lines', bound: 'a quote seen at one size says nothing about other sizes; counts only' },
    lastScan: fromLastScan(lastScan),
    skipped: j.skipped,
  };
}

/** the report as lines for the terminal (plain words; every number labelled) */
function lines(a) {
  const out = [];
  const money = (x) => (x === null || x === undefined ? 'n/a' : (x < 0 ? '−$' : '$') + Math.abs(x).toFixed(2));
  const table = (rows, what) => { if (!rows.length) { out.push('    none recorded: an empty result is a real result'); return; } for (const r of rows) out.push(`    ${r.bucket.padEnd(14)} n ${String(r.n).padStart(5)} · total ${what} ${money(r.totalUsd).padStart(10)} · median ${money(r.medianUsd).padStart(8)} · ${r.positiveSharePct === null ? 'no positive total' : r.positiveSharePct + '% of the positive total'}`); };
  const w = (x) => (x.window ? `${x.window.from} → ${x.window.to}` : 'no window');
  out.push(`◆ size assessment (offline: no network call)`);
  out.push(`  netExpected by size · n ${a.quotes.n} · ${w(a.quotes)}`, `    source: ${a.quotes.source}`, `    bound: ${a.quotes.bound}`);
  table(a.quotes.bySize, 'netExpected');
  out.push(`  netRealized by size · n ${a.fills.n} · ${w(a.fills)}`, `    source: ${a.fills.source}`);
  table(a.fills.bySize, 'netRealized');
  const f = a.whatIf;
  if (!f.ok) out.push(`  what-if: ${f.why}`);
  else {
    out.push(`  what-if · ladder ${f.ladder.join(',')} · screen sizes ${f.screenSizesUsd.join(',')} · ${f.positive} positive netExpected quote(s)`);
    out.push(`    inside the ladder ${f.inLadder} · below it ${f.belowLadder} · above it ${f.aboveLadder}`);
    for (const x of f.nearestScreenSize) out.push(`    nearest screen size $${x.sizeUsd}: n ${x.n} · netExpected ${money(x.netExpectedUsd)}`);
    out.push(`    bound: ${f.bound}`);
  }
  const s = a.lastScan;
  if (!s) out.push('  last scan: none with a multi-size screen yet (run chronos scan)');
  else {
    out.push(`  last scan (block ${s.block}) · screen sizes ${s.screenSizesUsd.join(',')} · ${s.routesScreened} kept, ${s.routesDead} dead at every size`);
    for (const b of s.bySize) out.push(`    $${b.sizeUsd}: best netExpected here ${b.bestHere} route(s) · dead here ${b.deadHere}`);
    out.push(`    rescued (dead at the largest size, alive smaller) ${s.rescued} · positive only below the largest size ${s.smallOnly}${s.legQuotes ? ` · leg quotes: screen ${s.legQuotes.screen}, after ${s.legQuotes.after}` : ''}`);
  }
  if (a.skipped) out.push(`  ${a.skipped} journal line(s) without a size or a number were left out`);
  return out;
}

module.exports = { EDGES, BUCKETS, bucketOf, fromJournal, distribution, whatIf, fromLastScan, assess, lines };
