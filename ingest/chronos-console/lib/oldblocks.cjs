// PURPOSE: Oldblocks module or file in chronos-console.
'use strict';
// What old blocks teach, stated as things that can be implemented and checked.
//
// Input is the shape `tooling/chain-history/audit.cjs` already writes: one row per studied arbitrage transaction, with
// the legs, the venues, the lender, the gas actually paid and the USD it kept after gas. Nothing here talks to a chain,
// invents a gap or guesses a profit: every count, median and rate comes from those rows, and a lesson is only emitted
// when its sample is big enough to mean something (a thin sample produces no lesson, not a tentative one).
//
// Three outputs, in the order the work should be done:
//   study(rows)            what wins: shapes, lenders, venues, contracts, and what gas costs the winner
//   anomalies(rows)        what is broken or uncatchable: paper-only gaps, dust, reverts, gas outliers
//   compareContracts()     the winners' own code: size, bot family, capabilities, and the bottleneck each implies
//   lessons()              the implementable list: claim + evidence + action + the check that proves it
const { ethers } = require('ethers');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const median = (xs) => {
  const a = xs.filter(isNum).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const r2 = (x) => (isNum(x) ? Math.round(x * 100) / 100 : null);
const kept = (r) => (isNum(r.keptUsd) ? r.keptUsd : 0);
const won = (r) => r.ok !== false && kept(r) > 0;
const shapeOf = (r) => `${r.legs || 0} legs · ${(r.venues || []).slice().sort().join('+') || 'no venue'}`;
// A venue label the install cannot name is a venue it cannot execute: the audit calls those "unknown factory 0x…".
const isPaperVenue = (v, paperVenues = []) => paperVenues.includes(v) || /^unknown factory/i.test(String(v || ''));
const _UNKNOWN = (v) => /^unknown factory/i.test(String(v || ''));

/** Group by a key, keeping the group's rows. */
function group(rows, key) {
  const m = new Map();
  for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return m;
}

/** What wins in these blocks. Every figure is measured on the rows passed in. */
function study(rows = []) {
  const all = rows.filter((r) => r && typeof r === 'object');
  const winners = all.filter(won);
  const byShape = [...group(all, shapeOf)].map(([shape, rs]) => ({
    shape, samples: rs.length, wins: rs.filter(won).length,
    winPct: rs.length ? Math.round((1000 * rs.filter(won).length) / rs.length) / 10 : null,
    medianKeptUsd: r2(median(rs.filter(won).map(kept))),
  })).sort((a, b) => b.samples - a.samples || b.wins - a.wins);
  const byLender = [...group(all, (r) => r.source || 'unknown')].map(([source, rs]) => ({
    source, samples: rs.length, wins: rs.filter(won).length, winPct: rs.length ? Math.round((1000 * rs.filter(won).length) / rs.length) / 10 : null,
  })).sort((a, b) => b.samples - a.samples);
  const byVenue = [...group(all.flatMap((r) => (r.venues || []).map((v) => ({ v, r }))), (x) => x.v)].map(([venue, xs]) => ({
    venue, trades: xs.length, wins: xs.filter((x) => won(x.r)).length,
  })).sort((a, b) => b.trades - a.trades);
  const byContract = [...group(all.filter((r) => r.contract), (r) => String(r.contract).toLowerCase())].map(([contract, rs]) => ({
    contract, txs: rs.length, wins: rs.filter(won).length, medianLegs: median(rs.map((r) => r.legs || 0)),
    medianGas: median(rs.map((r) => r.gas)), medianGasUsd: r2(median(rs.map((r) => r.gasUsd))),
    keptUsd: r2(sum(rs.filter(won).map(kept))), sources: [...new Set(rs.map((r) => r.source).filter(Boolean))],
  })).sort((a, b) => b.keptUsd - a.keptUsd);
  const gasUsd = median(winners.map((r) => r.gasUsd));
  const keptUsd = median(winners.map(kept));
  return {
    trades: all.length, wins: winners.length,
    winPct: all.length ? Math.round((1000 * winners.length) / all.length) / 10 : null,
    medianKeptUsd: r2(keptUsd), medianGasUsd: r2(gasUsd),
    // the one number that decides whether a shape is worth running at all: what share of the take gas eats
    gasSharePct: isNum(gasUsd) && isNum(keptUsd) && keptUsd > 0 ? Math.round((100 * gasUsd) / keptUsd) : null,
    medianGasUnits: median(winners.map((r) => r.gas)), medianGasPriceGwei: median(all.map((r) => r.gasPriceGwei)),
    byShape, byLender, byVenue, byContract,
  };
}

/**
 * What is broken or uncatchable in these blocks. Each anomaly names the count, the share, and the action that resolves
 * it — `paper-only` means the spread exists on a venue this install cannot execute, which is a wiring task, not alpha.
 */
function anomalies(rows = [], { executable = null, dustUsd = 0.10, paperVenues = [] } = {}) {
  const all = rows.filter(Boolean);
  const out = [];
  const dust = all.filter(won).filter((r) => kept(r) < dustUsd);
  if (dust.length) out.push({
    id: 'dust', kind: 'money exists but gas eats it', count: dust.length, of: all.filter(won).length,
    detail: `winners kept under $${dustUsd}; median kept $${r2(median(dust.map(kept)))} against median gas $${r2(median(dust.map((r) => r.gasUsd)))}`,
    action: 'run only shapes whose median kept clears 3× gas: reject the rest before quoting',
  });
  const failed = all.filter((r) => r.ok === false);
  if (failed.length) out.push({
    id: 'reverted', kind: 'sent and reverted', count: failed.length, of: all.length,
    detail: `${Math.round((1000 * failed.length) / all.length) / 10}% of studied transactions reverted after paying gas`,
    action: 'simulate the exact call before sending; a revert is a gas loss with no upside',
  });
  const gas = all.map((r) => r.gas).filter(isNum);
  const p95 = gas.length ? gas.sort((a, b) => a - b)[Math.floor(gas.length * 0.95)] : null;
  const heavy = all.filter((r) => isNum(r.gas) && p95 && r.gas > p95);
  if (heavy.length) out.push({
    id: 'gas-outlier', kind: 'gas outliers', count: heavy.length, of: all.length,
    detail: `transactions above the 95th percentile (${p95} gas) — median ${r2(median(heavy.map((r) => r.gas)))} units`,
    action: 'cap legs at the shape that stays under the p95; each extra leg adds a callback and a transfer',
  });
  const paper = all.filter((r) => (r.venues || []).some((v) => isPaperVenue(v, paperVenues)));
  if (paper.length) out.push({
    id: 'paper-only', kind: 'spread on a venue we cannot execute', count: paper.length, of: all.length,
    detail: `routes touching ${[...new Set(paper.flatMap((r) => r.venues.filter((v) => isPaperVenue(v, paperVenues))))].join(', ')} — quoted but not executable`,
    action: 'verify and wire the venue (factory, quoter, router) before counting these in any plan',
  });
  const single = all.filter((r) => (r.legs || 0) <= 1);
  if (single.length) out.push({
    id: 'single-leg', kind: 'not a cross-venue spread', count: single.length, of: all.length,
    detail: `${Math.round((1000 * single.length) / all.length) / 10}% of rows moved funds through one pool: fee capture, not arbitrage`,
    action: 'ignore single-pool rows when ranking shapes; they do not test the flash-loan path',
  });
  if (executable) out.push({ id: 'executable-set', kind: 'venue coverage', count: executable.size, of: null, detail: `${executable.size} venues executable in this install`, action: 'compare against venuesYouLack before the next scan' });
  return out;
}

// The capabilities a winning bot needs, matched by their real 4-byte selectors (computed, never hardcoded).
const SELECTORS = {
  executeOperation: 'executeOperation(address[],uint256[],uint256[],address,bytes)',
  receiveFlashLoan: 'receiveFlashLoan(address[],uint256[],uint256[],address,bytes)',
  uniswapV3SwapCallback: 'uniswapV3SwapCallback(int256,int256,bytes)',
  pancakeV3SwapCallback: 'pancakeV3SwapCallback(int256,int256,bytes)',
  algebraSwapCallback: 'algebraSwapCallback(int256,int256,bytes)',
  exactInputSingle: 'exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))',
  swapExactTokensForTokens: 'swapExactTokensForTokens(uint256,uint256,address[],address,uint256)',
  multicallBytes: 'multicall(bytes[])',
};

/** Static features of a bot's runtime code: size, capabilities, and the bot family it belongs to. */
function contractFeatures(code = '0x', { gasUsd = null, legs = null } = {}) {
  const hex = String(code || '0x').toLowerCase();
  const size = Math.max(0, (hex.length - 2) / 2);
  const has = {};
  for (const [name, sig] of Object.entries(SELECTORS)) has[name] = hex.includes(ethers.id(sig).slice(2, 10));
  const capabilities = Object.entries(has).filter(([, v]) => v).map(([k]) => k);
  const bottleneck = (() => {
    if (size === 0) return 'no code at this address';
    if (size > 24000) return 'at the 24 KB limit: no room for another venue';
    if (!has.uniswapV3SwapCallback && !has.pancakeV3SwapCallback && !has.algebraSwapCallback) return 'no V3 callback: cannot be the swap recipient, so each leg pays an extra token transfer';
    if (!has.multicallBytes) return 'no multicall: one external call per leg, more calldata and more gas';
    if (!has.executeOperation && !has.receiveFlashLoan) return 'no flash-loan callback: cannot borrow, so it risks its own capital';
    return null;
  })();
  return { size, hash: hex === '0x' ? null : ethers.keccak256(hex), capabilities, bottleneck, gasUsd: isNum(gasUsd) ? gasUsd : null, legs: isNum(legs) ? legs : null };
}

/** Compare the winners' contracts, grouped into bot families by identical runtime code. */
function compareContracts(rows = [], codes = {}) {
  const st = study(rows);
  const families = new Map();
  const table = st.byContract.map((c) => {
    const f = contractFeatures(codes[c.contract] || codes[Object.keys(codes).find((k) => k.toLowerCase() === c.contract)] || '0x', { gasUsd: c.medianGasUsd, legs: c.medianLegs });
    if (f.hash) { if (!families.has(f.hash)) families.set(f.hash, []); families.get(f.hash).push(c.contract); }
    return { ...c, ...f, family: f.hash ? f.hash.slice(0, 10) : null, keptPerGas: isNum(c.keptUsd) && isNum(c.medianGasUsd) && c.medianGasUsd > 0 ? Math.round(c.keptUsd / c.medianGasUsd) : null };
  }).sort((a, b) => b.keptUsd - a.keptUsd);
  return { table, families: [...families].map(([hash, members]) => ({ family: hash.slice(0, 10), members, count: members.length })).filter((f) => f.count > 1) };
}

/**
 * The implementable list. A lesson needs evidence big enough to act on: shapes need 20 samples, contracts 3 trades,
 * venues 10 swaps. Below that it is returned in `skipped` with the reason — never stated as if it were measured.
 */
function lessons({ rows = [], extra = [], executableVenues = [], paperVenues = [] } = {}) {
  const all = [...rows, ...extra].filter(Boolean);
  const st = study(all);
  const out = []; const skipped = [];
  const want = (n, need, what) => { if (n < need) { skipped.push({ what, samples: n, need }); return false; } return true; };

  if (want(st.trades, 20, 'shape ranking')) {
    // a shape is a routing decision: rows with no legs are the single-pool anomaly class, not a shape to quote
    const shapes = st.byShape.filter((s) => s.samples >= 20 && s.winPct !== null && !s.shape.startsWith('0 legs'));
    const best = shapes.slice().sort((a, b) => b.winPct - a.winPct || b.samples - a.samples)[0];
    const worst = shapes.slice().sort((a, b) => a.winPct - b.winPct || b.samples - a.samples)[0];
    if (best) out.push({
      id: 'shape-first', claim: `quote the "${best.shape}" shape first: ${best.wins}/${best.samples} won (${best.winPct}%)`,
      evidence: { samples: best.samples, wins: best.wins, winPct: best.winPct, medianKeptUsd: best.medianKeptUsd },
      action: 'order the route table by this shape before any other', check: `next window: same shape win% within ±10 points of ${best.winPct}`,
    });
    if (worst && worst.shape !== best.shape && worst.winPct + 15 <= best.winPct) out.push({
      id: 'shape-last', claim: `quote the "${worst.shape}" shape last: ${worst.wins}/${worst.samples} won (${worst.winPct}%)`,
      evidence: { samples: worst.samples, wins: worst.wins, winPct: worst.winPct },
      action: 'deprioritise it to the end of the table, never drop it', check: 'it stays below the best shape in every window',
    });
  }
  if (want(st.wins, 10, 'gas economics') && isNum(st.gasSharePct)) {
    out.push({
      id: 'gas-bound', claim: `gas is ${st.gasSharePct}% of the median winner's take ($${st.medianKeptUsd} kept, $${st.medianGasUsd} gas)`,
      evidence: { wins: st.wins, medianKeptUsd: st.medianKeptUsd, medianGasUsd: st.medianGasUsd, medianGasUnits: st.medianGasUnits },
      action: st.gasSharePct > 30 ? 'a winner must clear 3× gas before it is worth sending; use the zero-fee lender first' : 'keep the current fee order',
      check: 'median kept stays at least 3× median gas over the next window',
    });
  }
  if (want(st.byLender.length ? st.byLender[0].samples : 0, 20, 'lender ranking')) {
    const top = st.byLender.filter((l) => l.samples >= 20).sort((a, b) => b.winPct - a.winPct)[0];
    if (top) out.push({
      id: 'lender-order', claim: `"${top.source}" carried ${top.wins}/${top.samples} winners (${top.winPct}%)`,
      evidence: { source: top.source, samples: top.samples, wins: top.wins },
      action: 'try this lender first, keeping the zero-fee order for our own sends', check: 'our lender order is unchanged; this only ranks competitors',
    });
  }
  if (want(st.byVenue.length ? st.byVenue[0].trades : 0, 10, 'venue ranking')) {
    const top = st.byVenue.filter((v) => v.trades >= 10).sort((a, b) => b.trades - a.trades)[0];
    if (top) out.push({
      id: 'venue-first', claim: `${top.venue} appeared in ${top.trades} trades (${top.wins} won)`,
      evidence: { venue: top.venue, trades: top.trades, wins: top.wins },
      action: 'keep it first in discovery and quoting', check: 'it still carries the most swaps next window',
    });
  }
  const paper = all.filter((r) => (r.venues || []).some((v) => isPaperVenue(v, paperVenues)));
  if (want(paper.length, 3, 'venue wiring')) out.push({
    id: 'wire-venue', claim: `${paper.length} trades (${Math.round((1000 * paper.length) / all.length) / 10}% of the window) routed through a venue this install cannot execute`,
    evidence: { trades: paper.length, of: all.length, venues: [...new Set(paper.flatMap((r) => r.venues.filter((v) => isPaperVenue(v, paperVenues)))).values()] },
    action: 'verify the factory, quoter and router on-chain and wire the venue before counting these routes', check: 'the venue reports executable in chronos scan',
  });
  if (executableVenues.length) out.push({ id: 'coverage', claim: `${executableVenues.length} venues are executable here`, evidence: { venues: executableVenues.length }, action: 'compare with the venues the winners used', check: 'no winner venue is missing from the executable set' });
  return { lessons: out, skipped };
}

/** One line per lesson, for the terminal and the data file. */
function digest(result) {
  return {
    at: new Date().toISOString(), lessons: result.lessons, skipped: result.skipped,
    implemented: result.lessons.map((l) => ({ id: l.id, action: l.action, check: l.check })),
  };
}

module.exports = { SELECTORS, median, study, anomalies, contractFeatures, compareContracts, lessons, digest };
