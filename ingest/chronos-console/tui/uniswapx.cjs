// PURPOSE: Uniswapx module or file in chronos-console.
'use strict';
// chronos uniswapx [--days 7] [--pages 5] [--history-only]: the read-only UniswapX fill measurement in
// lib/uniswapx.cjs, printed in words and saved to data/uniswapx/report-<day>.json. Nothing is signed or sent.
const fs = require('fs');
const path = require('path');
const X = require('../lib/uniswapx.cjs');

const $ = (v) => (Number.isFinite(v) ? (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 0.1 && v !== 0 ? 4 : 2 }) : '—');
const short = (a) => (a ? String(a).slice(0, 10) + '…' : '—');

function args(a) {
  const num = (k, d, lo, hi) => { const i = a.indexOf(k); const v = i >= 0 ? Number(a[i + 1]) : d; return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; };
  return { days: num('--days', X.DEFAULTS.days, 1, 30), pages: num('--pages', X.DEFAULTS.pages, 1, 20), historyOnly: a.includes('--history-only') };
}

function printLive(l, out) {
  const s = l.summary; const c = l.ctx;
  out(`\nOpen orders: ${l.api.seen} read in ${l.api.requests} request(s) · ${l.api.arbitrum} Dutch_V3 on Arbitrum One · ${l.api.otherChain} on other chains · ${l.api.malformed.length} without the documented fields`);
  if (c) out(`Priced at block ${c.headBlock + 1} (the next one) · gas ${c.gasPriceGwei} gwei × ${c.gasUnits} units = ${$(c.gasUsd)} a fill · Aave flash fee ${c.premiumBps} bps · protocol fee ${c.feeController ? 'controller set: up to 5 bps charged' : 'none (no fee controller)'} · our executable venues: ${c.venues.join(', ') || 'none'}`);
  for (const r of l.rows) {
    if (r.status === 'priced') out(`  ${short(r.orderId)} ${r.positive ? '✓' : '✗'} expected net ${$(r.netExpectedUsd)} (surplus ${$(r.surplusUsd)} − gas ${$(r.gasUsd)} − flash ${$(r.flashFeeUsd)}${r.protocolFeeUsd ? ` − protocol ${$(r.protocolFeeUsd)}` : ''}) · in ${$(r.inputUsd)} → owe ${$(r.requiredUsd)} · via ${r.route.join(' → ')}`);
    else if (r.status === 'exclusive') out(`  ${short(r.orderId)} exclusive to ${short(r.exclusiveFiller)} for ${r.blocksLeft} more block(s)${r.overrideBps ? ` (others may fill paying +${r.overrideBps} bps)` : ' (strict)'}`);
    else out(`  ${short(r.orderId)} ${r.status}${r.why ? ': ' + r.why : ''}`);
  }
  out(`\nFillable and priced: ${s.priced} · positive expected net after gas and fees: ${s.positive} (${s.sharePct ?? 0}%) · median expected net ${$(s.medianNetExpectedUsd)} (positive ones: ${$(s.medianWinNetExpectedUsd)}, together ${$(s.totalWinNetExpectedUsd)}) · calculations at one block, not fills`);
  out(`Apart: ${s.exclusive} exclusive to another filler · ${s.unpriced} unpriced (left out) · ${s.noRoute} with no route on our pools · ${s.expired} expired · ${s.unsupported} not supported`);
}
function printHistory(h, out) {
  out(`\nFills on the reactor ${X.REACTOR} over ${h.days} day(s) (blocks ${h.from}–${h.to}, ${h.calls} Etherscan calls): ${h.fills} fills (${h.perDay} a day) by ${h.fillers} filler contract(s); top 3 took ${h.top3SharePct.toFixed(1)}% · concentration (HHI) ${h.hhi ?? '—'}`);
  h.top.forEach((t, i) => out(`  ${i + 1}. ${t.filler}  ${t.count} fills · ${t.sharePct}%`));
}

async function main({ args: a = [], get, dataDir, venues = [], out = (s) => console.log(s), fetchImpl, chain, sleep, gapMs, cap } = {}) {
  const o = args(a);
  out(`◆ chronos uniswapx · Arbitrum One · Dutch_V3 orders on ${X.REACTOR} · read-only (nothing is signed or sent)`);
  const r = await X.run({ get, venues, ...o, ...(fetchImpl ? { fetchImpl } : {}), ...(chain ? { chain } : {}), ...(sleep ? { sleep } : {}), ...(gapMs !== undefined ? { gapMs } : {}), ...(cap ? { cap } : {}) });
  if (r.live) printLive(r.live, out);
  else if (r.liveRefused) out(`\n■ Open orders not read: ${r.liveRefused.message}\n  Fix: ${r.liveRefused.fix}`);
  if (r.history) printHistory(r.history, out);
  else if (r.historyRefused) out(`\n■ Fill history not read: ${r.historyRefused.message}\n  Fix: ${r.historyRefused.fix}`);
  out(`\n→ ${r.verdict.line}`);
  out('Prices: the Aave oracle at one block, after the live price gate passed (Chainlink, sequencer, TWAP); a token Aave does not price is unpriced (left out, never guessed). Sources: ' + X.DOCS.api + ' · ' + X.DOCS.repo);
  if (r.history) out('Chain data: Etherscan API V2 — Powered by Etherscan.io APIs (https://etherscan.io).');
  if (dataDir) {
    const dir = path.join(dataDir, 'uniswapx'); const f = path.join(dir, `report-${new Date().toISOString().slice(0, 10)}.json`);
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), options: o, ...r }, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 1), { mode: 0o600 }); out(`Saved: ${f}`); } catch (e) { out('Could not save the report: ' + e.message); }
  }
  if (!r.live && !r.history) return 2; // nothing measured: both parts refused, each with its fix above
  return r.verdict.go ? 0 : 3;
}
module.exports = { main, args, printLive, printHistory };
