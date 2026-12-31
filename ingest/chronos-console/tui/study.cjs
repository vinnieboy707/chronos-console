// PURPOSE: Study module or file in chronos-console.
'use strict';
// chronos study --winners [--days 30] [--windows 24] [--window-blocks 240] [--budget 20000] [--resume]: the read-only historical
// study in lib/study.cjs, planned, run and printed in words; saved to data/study/<day>.json as it goes. Nothing is sent.
const fs = require('fs');
const path = require('path');
const S = require('../lib/study.cjs');

const $ = (v) => (Number.isFinite(v) ? (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 0.1 && v !== 0 ? 4 : 2, minimumFractionDigits: 2 }) : '—');
const n1 = (v) => (Number.isFinite(v) ? (Math.round(v * 10) / 10).toLocaleString('en-US') : '—');
const short = (a) => (a ? a.slice(0, 8) + '…' + a.slice(-4) : '—');
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`);

function args(a) {
  const num = (k, d, lo, hi) => { const i = a.indexOf(k); const v = i >= 0 ? Number(a[i + 1]) : d; return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; };
  const asked = num('--budget', S.DEFAULTS.budget, 100, 10 ** 9);
  return { days: num('--days', S.DEFAULTS.days, 1, 90), windows: num('--windows', S.DEFAULTS.windows, 1, 96), windowBlocks: num('--window-blocks', S.DEFAULTS.windowBlocks, 10, 4800),
    budget: Math.min(asked, S.DOCS.dailyCap), budgetCapped: asked > S.DOCS.dailyCap, resume: a.includes('--resume') };
}

function contractLines(c, i) {
  return [`${String(i + 1).padStart(2)}. ${short(c.contract)}  kept ${$(c.keptUsd)} · ${n1(c.perDay)}/day · ${c.successPct === null ? '? ' : c.successPct + '%'} ok${c.revertSample ? ` (of ${c.revertSample})` : ''} · size ${$(c.medianSizeUsd)} · net ${$(c.medianNetUsd)} · ${c.medianLegs ?? '—'} legs`,
    `    ${c.venues.join(', ') || '—'} · position ${c.medianTxIndex ?? '—'} · tip ${c.medianTipGwei ?? '—'} gwei · empty calldata ${c.emptyCalldataPct ?? '—'}% · ${c.flashPct >= 50 ? 'flash loan' : 'own capital'}${c.flashPct > 0 && c.flashPct < 100 ? ` (${c.flashPct}% flash)` : ''} · ${c.activeDays} day(s)${c.unpriced ? ` · ${c.unpriced} unpriced` : ''}`];
}

function printReport(r, out) {
  out(`\nArbitrage seen: ${r.arbitrages} (${r.winners} winners after gas, about ${n1(r.perDayWinners)} a day; ${r.unpriced} unpriced, left out)`);
  out('\nTop contracts by profit kept:'); r.byProfit.forEach((c, i) => contractLines(c, i).forEach((l) => out(l)));
  out('\nTop contracts by count:'); r.byCount.forEach((c, i) => out(contractLines(c, i)[0]));
  out('\nVenues the winners use that venues.json lacks:');
  if (!r.venuesLacking.length) out('  none'); else for (const v of r.venuesLacking.slice(0, 15)) out(`  ${v.venue}: ${v.txs} winning tx, ${v.swaps} swaps, ${$(v.keptUsd)} kept`);
  const x = r.reachable;
  out(`\nReachable by us (every pool in venues.json): ${x.reachable} of ${x.winners} winners (${x.sharePct ?? 0}%) · ${$(x.keptUsd)} of their kept (${x.keptSharePct ?? 0}%) · about ${n1(x.perDay)} a day · median net ${$(x.medianNetUsd)} · ${x.executableOnly} only on venues our contract can trade`);
  out('\nDaily totals (seen in the sampled windows; "a day" scales by blocks sampled):');
  for (const d of r.daily) out(`  ${d.day} ${d.status === 'complete' ? '✓' : d.status}: ${d.windows}/${d.windowsPlanned} windows · ${d.candidates} multi-pool · ${d.arbitrages} arb · ${d.winners} won (${d.reachableWinners} reachable) · net ${$(d.netUsd)} · ≈${n1(d.perDay.winners)} winners/day`);
  out(`\n→ ${r.verdict.line}`);
}

async function main({ args: a = [], get, dataDir, venues, out = (s) => console.log(s), fetchImpl, sleep } = {}) {
  const o = args(a); const dir = path.join(dataDir, 'study');
  let used = 0; try { used = JSON.parse(fs.readFileSync(path.join(dir, 'budget.json'), 'utf8'))[new Date().toISOString().slice(0, 10)] || 0; } catch (_) { used = 0; }
  const p = S.plan({ ...o, dir, budgetUsed: used });
  out(`◆ chronos study --winners · Arbitrum One · last ${o.days} day(s) · ${o.windows} windows × ${o.windowBlocks} blocks a day · read-only (Etherscan API V2; nothing is sent)`);
  out(`  Plan: about ${p.calls.toLocaleString('en-US')} Etherscan calls (≈${p.perDayCalls.toLocaleString('en-US')} per history day), ${dur(p.seconds)} at 3 calls a second`);
  out(`  Budget: ${o.budget.toLocaleString('en-US')} calls a day (${used.toLocaleString('en-US')} used today); this run takes ${Math.round(p.todayShare * 100)}% of what is left today${p.calendarDays > 1 ? `, so it needs ${p.calendarDays} days: run chronos study --winners --resume each day` : ''}`);
  if (o.budgetCapped) out(`  (--budget lowered to Etherscan's documented free cap, ${S.DOCS.dailyCap.toLocaleString('en-US')} a day)`);
  if (p.windowsDone) out(`  Already saved: ${p.windowsDone} windows, ${p.daysComplete} day(s) complete`);
  out(`  Limits: Etherscan Free = ${S.DOCS.perSecond} calls/s, ${S.DOCS.dailyCap.toLocaleString('en-US')} calls/day (${S.DOCS.rateUrl}, read ${S.DOCS.fetched})`);
  const r = await S.run({ key: get('ETHERSCAN_API_KEY'), ...o, dataDir, venues, log: (s) => out('  · ' + s), ...(fetchImpl ? { fetchImpl } : {}), ...(sleep ? { sleep } : {}) });
  if (r.stopped) out(`\n■ Stopped: ${r.stopped.message}\n  Fix: ${r.stopped.fix}\n  Progress is saved${r.files.length ? ' in ' + r.dir : ''}.`);
  printReport(r.report, out);
  const sf = path.join(r.dir, `report-${new Date().toISOString().slice(0, 10)}.json`);
  try { fs.writeFileSync(sf, JSON.stringify({ at: new Date().toISOString(), options: o, stopped: r.stopped, report: r.report }, null, 1), { mode: 0o600 }); out(`Saved: ${sf} (days: ${r.dir}/<day>.json)`); } catch (e) { out('Could not save the report: ' + e.message); }
  out('Prices: the round of the Aave oracle\'s own Chainlink source in force before each block; a token without one is unpriced (never guessed).');
  if (r.stopped) return 2; // stopped: nothing decided yet
  return r.report.verdict.go ? 0 : 3;
}
module.exports = { main, args, printReport };
