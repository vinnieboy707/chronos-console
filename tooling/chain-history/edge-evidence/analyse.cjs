// PURPOSE: Analyse module or file in chronos-console.
'use strict';
// EDGE EVIDENCE — the numbers the document quotes, computed from the CSVs collect.cjs wrote.
//
// INPUT:  tooling/chain-history/edge-evidence/csv/{flashloans,blocks,executors,crosscheck}.csv + run-meta.json
// OUTPUT: tooling/chain-history/edge-evidence/csv/summary.json, and the same numbers on stdout for the transcript.
// OWNER: scout. REVIEWER: auditor (recompute a quartile by hand from flashloans.csv and compare).
// POLICY: read-only, no network. Quartiles are linear-interpolated on the sorted vector (R type 7).

const fs = require('fs');
const path = require('path');
const CSV = path.join(__dirname, 'csv');

function parse(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const hdr = rows.shift();
  return rows.filter((r) => r.length === hdr.length).map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]])));
}
const read = (f) => parse(fs.readFileSync(path.join(CSV, f), 'utf8'));
const num = (x) => (x === '' || (x === null || x === undefined) ? null : Number(x));

function quantiles(vec) {
  const a = vec.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const at = (p) => {
    const h = (a.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h);
    return +(a[lo] + (a[hi] - a[lo]) * (h - lo)).toFixed(4);
  };
  return {
    n: a.length, min: a[0], p10: at(0.1), p25: at(0.25), median: at(0.5), p75: at(0.75), p90: at(0.9),
    p99: at(0.99), max: a[a.length - 1], mean: +(a.reduce((s, x) => s + x, 0) / a.length).toFixed(4),
    sum: +a.reduce((s, x) => s + x, 0).toFixed(2),
  };
}
const share = (k, n) => (n ? `${k} of ${n} (${((100 * k) / n).toFixed(1)}%)` : `0 of 0`);

const txs = read('flashloans.csv');
const blocks = read('blocks.csv');
const _execs = read('executors.csv');
const cross = read('crosscheck.csv');
const meta = JSON.parse(fs.readFileSync(path.join(CSV, 'run-meta.json'), 'utf8'));

const out = { generatedAt: new Date().toISOString(), window: meta.window, sources: meta.counts, crossCheck: cross, population: {}, cost: {}, concentration: {}, clustering: {}, venues: {}, runup: {}, winners: [] };

const priced = txs.filter((t) => t.priced === '1');
const unpriced = txs.filter((t) => t.priced !== '1');
const dedicated = txs.filter((t) => Number(t.sender_fanout) < 8);
const routers = txs.filter((t) => Number(t.sender_fanout) >= 8);

// What kind of flash loan is this? The distinction decides whether "profit" means anything.
//   multi_venue  two or more distinct venues swapped inside one transaction: a candidate arbitrage
//   single_venue one venue: a zap or a leverage loop
//   no_swap      no DEX swap at all: a liquidation, a repayment, a protocol interaction, a plain transfer
const venuesOf = (t) => t.venues.split(' ').filter(Boolean);
const klass = (t) => (venuesOf(t).length >= 2 ? 'multi_venue' : venuesOf(t).length === 1 ? 'single_venue' : 'no_swap');
for (const t of txs) t.klass = klass(t);
const multi = txs.filter((t) => t.klass === 'multi_venue');
const arbDedicated = multi.filter((t) => Number(t.sender_fanout) < 8);
const arbRouter = multi.filter((t) => Number(t.sender_fanout) >= 8);
out.classes = {
  multi_venue: multi.length, single_venue: txs.filter((t) => t.klass === 'single_venue').length, no_swap: txs.filter((t) => t.klass === 'no_swap').length,
  multi_venue_dedicated: arbDedicated.length, multi_venue_router: arbRouter.length,
  multi_venue_priced: multi.filter((t) => t.priced === '1').length,
  multi_venue_positive: multi.filter((t) => num(t.net_after_costs_usd) > 0).length,
  multi_venue_dedicated_positive: arbDedicated.filter((t) => num(t.net_after_costs_usd) > 0).length,
  no_swap_profitable: txs.filter((t) => t.klass === 'no_swap' && num(t.net_after_costs_usd) > 0).length,
};

out.population = {
  flash_loan_transactions: txs.length,
  flash_loan_logs: meta.counts.reduce((s, c) => s + c.logs, 0),
  blocks_with_a_flash_loan: blocks.length,
  window_blocks: meta.window.blocks,
  distinct_executors: new Set(txs.flatMap((t) => t.executor.split(' ').filter(Boolean))).size,
  by_lender: txs.reduce((m, t) => { m[t.lender] = (m[t.lender] || 0) + 1; return m; }, {}),
  priceable: priced.length,
  unpriceable: unpriced.length,
  unpriceable_reasons: meta.unpriced,
  dedicated_bot_transactions: dedicated.length,
  shared_router_transactions: routers.length,
  median_swap_events: quantiles(txs.map((t) => num(t.swap_events))).median,
  zero_swap_events: txs.filter((t) => num(t.swap_events) === 0).length,
  one_swap_event: txs.filter((t) => num(t.swap_events) === 1).length,
};

const nets = (set) => set.map((t) => num(t.net_after_costs_usd)).filter((x) => x !== null);
out.net = {
  all_priced: quantiles(nets(priced)),
  dedicated: quantiles(nets(dedicated)),
  shared_router: quantiles(nets(routers)),
  multi_venue: quantiles(nets(multi)),
  multi_venue_dedicated: quantiles(nets(arbDedicated)),
  multi_venue_router: quantiles(nets(arbRouter)),
  single_venue: quantiles(nets(txs.filter((t) => t.klass === 'single_venue'))),
  no_swap: quantiles(nets(txs.filter((t) => t.klass === 'no_swap'))),
  positive: {
    all_priced: share(nets(priced).filter((x) => x > 0).length, nets(priced).length),
    dedicated: share(nets(dedicated).filter((x) => x > 0).length, nets(dedicated).length),
    shared_router: share(nets(routers).filter((x) => x > 0).length, nets(routers).length),
  },
  gross_dedicated: quantiles(dedicated.map((t) => num(t.gross_usd)).filter((x) => x !== null)),
  borrowed_dedicated: quantiles(dedicated.map((t) => num(t.borrowed_usd))),
  borrowed_all: quantiles(txs.map((t) => num(t.borrowed_usd))),
  size_buckets: [
    ['<= $10', (t) => num(t.borrowed_usd) <= 10],
    ['$10-100', (t) => num(t.borrowed_usd) > 10 && num(t.borrowed_usd) <= 100],
    ['$100-1k', (t) => num(t.borrowed_usd) > 100 && num(t.borrowed_usd) <= 1000],
    ['$1k-10k', (t) => num(t.borrowed_usd) > 1000 && num(t.borrowed_usd) <= 10000],
    ['$10k-100k', (t) => num(t.borrowed_usd) > 10000 && num(t.borrowed_usd) <= 100000],
    ['> $100k', (t) => num(t.borrowed_usd) > 100000],
  ].map(([label, f]) => ({ label, txs: txs.filter(f).length, profitable: txs.filter(f).filter((t) => num(t.net_after_costs_usd) > 0).length })),
};

// cost side: what the trade had to earn before it was worth doing
const bpsNeeded = priced.filter((t) => num(t.borrowed_usd) > 0).map((t) => (10000 * ((num(t.gas_usd) || 0) + (num(t.premium_usd) || 0))) / num(t.borrowed_usd));
out.cost = {
  gas_usd: quantiles(priced.map((t) => num(t.gas_usd))),
  premium_usd: quantiles(priced.map((t) => num(t.premium_usd))),
  premium_bps_of_loan: quantiles(priced.filter((t) => num(t.borrowed_usd) > 0).map((t) => (10000 * num(t.premium_usd)) / num(t.borrowed_usd))),
  bps_needed_to_break_even: quantiles(bpsNeeded),
  gas_gwei: quantiles(priced.map((t) => num(t.gas_gwei))),
  gas_units: quantiles(priced.map((t) => num(t.gas_used))),
};

// concentration
const byExec = new Map();
for (const t of txs) {
  const e = t.executor;
  if (!byExec.has(e)) byExec.set(e, { txs: 0, notional: 0, net: 0, positive: 0 });
  const x = byExec.get(e);
  x.txs++; x.notional += num(t.borrowed_usd) || 0;
  const n = num(t.net_after_costs_usd);
  if (n !== null) { x.net += n; if (n > 0) x.positive++; }
}
const ranked = [...byExec.entries()].sort((a, b) => b[1].txs - a[1].txs);
const totalNet = [...byExec.values()].reduce((s, x) => s + x.net, 0);
out.concentration = {
  top10_by_tx_count: ranked.slice(0, 10).map(([e, x]) => ({ executor: e, txs: x.txs, share_of_txs: +((100 * x.txs) / txs.length).toFixed(1), net_after_costs_usd: +x.net.toFixed(2), profitable_txs: x.positive })),
  top3_share_of_txs: +((100 * ranked.slice(0, 3).reduce((s, [, x]) => s + x.txs, 0)) / txs.length).toFixed(1),
  pooled_net_after_costs_usd: +totalNet.toFixed(2),
  executors_with_no_positive_tx: ranked.filter(([, x]) => x.positive === 0).length,
  executors_total: ranked.length,
};

// clustering
const loansPerBlock = blocks.map((b) => num(b.loans));
const hours = new Map();
for (const t of txs) {
  const h = new Date(num(t.timestamp) * 1000).toISOString().slice(0, 13);
  hours.set(h, (hours.get(h) || 0) + 1);
}
const hourCounts = [...hours.values()];
const ts = [...new Set(txs.map((t) => num(t.timestamp)))].sort((a, b) => a - b);
const gaps = ts.slice(1).map((x, i) => x - ts[i]);
out.clustering = {
  blocks_with_one_loan: loansPerBlock.filter((x) => x === 1).length,
  blocks_with_two_or_more: loansPerBlock.filter((x) => x >= 2).length,
  max_loans_in_one_block: Math.max(...loansPerBlock),
  busiest_hours_utc: [...hours.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
  hour_count_quantiles: quantiles(hourCounts),
  distinct_seconds_with_a_loan: ts.length,
  inter_arrival_seconds: quantiles(gaps),
  txs_sharing_a_second_with_another: txs.length - ts.length,
};

// venues and pairs (as combinations, then flattened)
const venueCombos = new Map(), venueFlat = new Map(), pairFlat = new Map();
for (const t of txs) {
  const v = t.venues.split(' ').filter(Boolean).sort().join('>') || '(no swap event)';
  venueCombos.set(v, (venueCombos.get(v) || 0) + 1);
  for (const x of t.venues.split(' ').filter(Boolean)) venueFlat.set(x, (venueFlat.get(x) || 0) + 1);
  for (const x of t.pairs.split(' ').filter(Boolean)) pairFlat.set(x, (pairFlat.get(x) || 0) + 1);
}
out.venues = {
  by_venue: [...venueFlat.entries()].sort((a, b) => b[1] - a[1]),
  top_combinations: [...venueCombos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12),
  top_pairs: [...pairFlat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15),
  fee_tiers: [...pairFlat.keys()].map((p) => (p.match(/@([\d.]+)%/) || [])[1]).filter(Boolean).reduce((m, f) => { m[f] = (m[f] || 0) + 1; return m; }, {}),
};

// run-up behaviour
out.runup = {
  with_prior_swap_same_pool: share(txs.filter((t) => num(t.prior_swaps_same_pool) > 0).length, txs.length),
  with_prior_large_swap_50k: share(txs.filter((t) => num(t.prior_large_swap_usd) >= 50000).length, txs.length),
  with_prior_large_swap_10k: share(txs.filter((t) => num(t.prior_large_swap_usd) >= 10000).length, txs.length),
  prior_large_swap_usd: quantiles(txs.map((t) => num(t.prior_large_swap_usd))),
  blocks_back_quantiles: quantiles(txs.map((t) => num(t.prior_blocks_back))),
};

out.winners = multi
  .filter((t) => num(t.net_after_costs_usd) > 0)
  .sort((a, b) => num(b.net_after_costs_usd) - num(a.net_after_costs_usd))
  .slice(0, 15)
  .map((t) => ({
    tx: t.tx, block: num(t.block), when: new Date(num(t.timestamp) * 1000).toISOString(),
    executor: t.executor, lender: t.lender, borrowed_usd: +num(t.borrowed_usd).toFixed(2),
    gas_usd: +num(t.gas_usd).toFixed(4), premium_usd: +num(t.premium_usd).toFixed(6), gross_usd: +num(t.gross_usd).toFixed(2),
    net_after_costs_usd: +num(t.net_after_costs_usd).toFixed(2),
    swap_events: num(t.swap_events), venues: t.venues, pairs: t.pairs, sender_fanout: num(t.sender_fanout),
  }));

fs.writeFileSync(path.join(CSV, 'summary.json'), JSON.stringify(out, null, 1));

// ---- transcript
const p = (label, q) => console.log(`  ${label.padEnd(26)} ${q ? `n=${q.n} min ${q.min} p25 ${q.p25} med ${q.median} p75 ${q.p75} p90 ${q.p90} p99 ${q.p99} max ${q.max} sum ${q.sum}` : 'n/a'}`);
console.log(`window ${meta.window.from}..${meta.window.to} (${meta.window.blocks} blocks)`);
console.log(`cross-check: ${cross.map((c) => `${c.lender} ${c.from}..${c.to}: primary ${c.primary_logs} peer ${c.peer_logs} ${c.agree === 'yes' ? 'AGREE' : 'DISAGREE ' + c.note}`).join(' | ')}`);
console.log(`\npopulation: ${txs.length} flash-loan txs, ${out.population.flash_loan_logs} logs, ${out.population.distinct_executors} executors, ${blocks.length} blocks`);
console.log(`  lenders ${JSON.stringify(out.population.by_lender)}; priceable ${priced.length}, unpriceable ${unpriced.length}`);
console.log(`  dedicated ${dedicated.length}, shared routers ${routers.length}; zero swap events ${out.population.zero_swap_events}, one ${out.population.one_swap_event}`);
console.log(`\nclasses: ${JSON.stringify(out.classes)}`);
console.log(`\nnet after costs (USD):`);
p('all priceable', out.net.all_priced);
p('multi-venue (candidate arb)', out.net.multi_venue);
p('  multi-venue dedicated', out.net.multi_venue_dedicated);
p('  multi-venue router', out.net.multi_venue_router);
p('single venue', out.net.single_venue);
p('no swap at all', out.net.no_swap);
console.log(`  positive: all ${out.net.positive.all_priced}; dedicated ${out.net.positive.dedicated}; routers ${out.net.positive.shared_router}`);
console.log(`\ngross (dedicated):`); p('gross', out.net.gross_dedicated);
console.log(`size:`); p('borrowed all', out.net.borrowed_all); p('borrowed dedicated', out.net.borrowed_dedicated);
console.log(`cost:`); p('gas usd', out.cost.gas_usd); p('premium usd', out.cost.premium_usd); p('bps to break even', out.cost.bps_needed_to_break_even); p('gas gwei', out.cost.gas_gwei);
console.log(`\nconcentration: top3 ${out.concentration.top3_share_of_txs}% of txs; pooled net ${out.concentration.pooled_net_after_costs_usd} USD; ${out.concentration.executors_with_no_positive_tx}/${out.concentration.executors_total} executors never positive`);
for (const x of out.concentration.top10_by_tx_count) console.log(`  ${x.executor} txs=${x.txs} (${x.share_of_txs}%) net=${x.net_after_costs_usd} profitable=${x.profitable_txs}`);
console.log(`\nclustering: ${out.clustering.blocks_with_one_loan} one-loan blocks, ${out.clustering.blocks_with_two_or_more} multi-loan blocks, max ${out.clustering.max_loans_in_one_block}/block`);
console.log(`  inter-arrival s:`); p('gaps', out.clustering.inter_arrival_seconds);
console.log(`  busiest hours: ${JSON.stringify(out.clustering.busiest_hours_utc)}`);
console.log(`\nvenues: ${JSON.stringify(out.venues.by_venue.slice(0, 12))}`);
console.log(`  combinations: ${JSON.stringify(out.venues.top_combinations.slice(0, 8))}`);
console.log(`  pairs: ${JSON.stringify(out.venues.top_pairs.slice(0, 10))}`);
console.log(`  fee tiers: ${JSON.stringify(out.venues.fee_tiers)}`);
console.log(`\nrun-up: prior swap in same pool ${out.runup.with_prior_swap_same_pool}; >=$50k ${out.runup.with_prior_large_swap_50k}; >=$10k ${out.runup.with_prior_large_swap_10k}`);
console.log(`\ntop winners:`);
for (const w of out.winners) console.log(`  ${w.when} $${w.net_after_costs_usd} net on $${w.borrowed_usd} borrow, ${w.swap_events} swaps, ${w.venues} | ${w.executor}`);
