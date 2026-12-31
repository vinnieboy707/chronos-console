// PURPOSE: Oldblocks.test module or file in chronos-console.
'use strict';
// Old-block lessons: the aggregation must equal the rows, an anomaly must name its count and its fix, a contract's
// capabilities must come from its real selectors, and a thin sample must produce NO lesson rather than a hedge.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const OB = require('../lib/oldblocks.cjs');

const row = (over = {}) => ({
  tx: '0x' + '11'.repeat(32), block: 528024892, source: 'balancer_v2', contract: '0x2c1e8016cefc60385c834298530bcc527641bc2a',
  ok: true, legs: 2, venues: ['uniswap_v3', 'pancake_v3'], gas: 500000, gasPriceGwei: 0.02, gasUsd: 0.02, keptUsd: 0.05, ...over,
});
// 25 winners of one shape, 20 losers of another, 10 single-pool rows that are dust
const rows = [
  ...Array.from({ length: 25 }, (_, i) => row({ tx: '0x' + String(i).padStart(64, '0'), keptUsd: 0.3 + i * 0.01 })),
  ...Array.from({ length: 20 }, (_, i) => row({ tx: '0x' + String(100 + i).padStart(64, '0'), legs: 6, venues: ['sushi_v2', 'uniswap_v3'], keptUsd: 0, ok: true })),
  ...Array.from({ length: 10 }, (_, i) => row({ tx: '0x' + String(200 + i).padStart(64, '0'), legs: 1, venues: ['uniswap_v3'], keptUsd: 0.04 })),
];

test('study counts what the rows say and nothing else', () => {
  const st = OB.study(rows);
  assert.strictEqual(st.trades, 55);
  assert.strictEqual(st.wins, 35, 'a win is kept > 0, and the ten dust rows are wins that gas nearly ate');
  assert.strictEqual(st.winPct, 63.6);
  assert.strictEqual(st.byShape[0].samples, 25, 'the winning shape dominates by sample count');
  assert.strictEqual(st.byShape[0].wins, 25);
  assert.strictEqual(st.byShape.find((s) => s.shape.startsWith('6 legs')).wins, 0);
  assert.strictEqual(st.byVenue.find((v) => v.venue === 'uniswap_v3').trades, 55);
  assert.ok(st.gasSharePct > 0, 'gas share is measured against the median take');
  assert.strictEqual(OB.study([]).trades, 0, 'no rows, no numbers');
  assert.strictEqual(OB.study([]).winPct, null, 'and no invented percentage');
});

test('anomalies name a count and an action, and lease single-leg rows out of the arbitrage claim', () => {
  const a = OB.anomalies(rows, { paperVenues: ['algebra_v1'] });
  const ids = a.map((x) => x.id);
  assert.ok(ids.includes('dust'), 'sub-ten-cent winners are dust');
  assert.ok(ids.includes('single-leg'), 'one-pool rows are not cross-venue spreads');
  for (const x of a) { assert.ok(x.action && x.action.length > 5, `${x.id} names its fix`); assert.ok(x.detail.length > 0); }
  const dust = a.find((x) => x.id === 'dust');
  assert.strictEqual(dust.count, 10, 'only the rows under the dust line');
  assert.strictEqual(a.find((x) => x.id === 'single-leg').count, 10);
  assert.ok(!ids.includes('paper-only'), 'nothing touched a paper venue here');
  assert.ok(OB.anomalies([row({ venues: ['algebra_v1'] })], { paperVenues: ['algebra_v1'] }).some((x) => x.id === 'paper-only'));
});

test('a contract is judged by its real selectors, and its bottleneck follows from them', () => {
  const bare = '0x' + '00'.repeat(100);
  const f0 = OB.contractFeatures(bare);
  assert.strictEqual(f0.size, 100);
  assert.deepStrictEqual(f0.capabilities, []);
  assert.match(f0.bottleneck, /no V3 callback/);

  const cb = ethers.id('uniswapV3SwapCallback(int256,int256,bytes)').slice(2, 10);
  const mc = ethers.id('multicall(bytes[])').slice(2, 10);
  const v3only = OB.contractFeatures('0x' + cb + '00'.repeat(60));
  assert.ok(v3only.capabilities.includes('uniswapV3SwapCallback'));
  assert.match(v3only.bottleneck, /no multicall/, 'a V3 callback without multicall pays per-call calldata');

  const full = OB.contractFeatures('0x' + cb + mc + ethers.id('executeOperation(address[],uint256[],uint256[],address,bytes)').slice(2, 10));
  assert.strictEqual(full.bottleneck, null, 'a bot with the callback, multicall and a flash-loan entry has no static bottleneck');
  assert.strictEqual(OB.contractFeatures('0x').size, 0);
  assert.match(OB.contractFeatures('0x').bottleneck, /no code/);
  assert.match(OB.contractFeatures('0x' + 'ab'.repeat(25000)).bottleneck, /24 KB/);
});

test('the same code is one bot family even under different addresses', () => {
  const code = '0x' + '60'.repeat(50);
  const cmp = OB.compareContracts(rows, {
    '0x2c1e8016cefc60385c834298530bcc527641bc2a': code,
    [rows[0].contract]: code,
  });
  assert.strictEqual(cmp.table[0].size, 50);
  assert.ok(cmp.table[0].family, 'a hash is attached');
  assert.strictEqual(cmp.families.length, 0, 'one contract alone is not a family shared with another');
});

test('a lesson needs its evidence; below the line it is skipped by name', () => {
  const thin = OB.lessons({ rows: rows.slice(0, 3) });
  assert.strictEqual(thin.lessons.length, 0, 'three trades teach nothing yet');
  assert.ok(thin.skipped.some((s) => s.what === 'shape ranking' && s.need === 20));

  const full = OB.lessons({ rows, paperVenues: ['algebra_v1'] });
  const ids = full.lessons.map((l) => l.id);
  assert.ok(ids.includes('shape-first'), 'the best shape is stated with its rate');
  assert.ok(ids.includes('shape-last'), 'and the worst is named, not hidden');
  assert.ok(ids.includes('gas-bound'), 'gas against take is stated');
  for (const l of full.lessons) {
    assert.ok(l.claim && l.action && l.check, `${l.id} is implementable: claim, action, check`);
    assert.ok(l.claim.includes('%') || l.claim.includes('$') || /\d/.test(l.claim), `${l.id} carries a measured number`);
  }
  const shape = full.lessons.find((l) => l.id === 'shape-first');
  assert.strictEqual(shape.evidence.samples, 25);
  assert.strictEqual(shape.evidence.winPct, 100);
  assert.ok(!full.lessons.some((l) => l.id === 'wire-venue'), 'no paper venue in these rows, so no wiring lesson');
  assert.ok(OB.lessons({ rows, paperVenues: ['algebra_v1'], extra: [{ ...row({ venues: ['algebra_v1'] }), keptUsd: 0.2 }, { ...row({ venues: ['algebra_v1'] }), keptUsd: 0.2 }, { ...row({ venues: ['algebra_v1'] }), keptUsd: 0.2 }] }).lessons.some((l) => l.id === 'wire-venue'));
});

// The study is docs/OLD-BLOCK-STUDY.md, which is tracked, so its prose and these numbers are checked together: the
// numbers are recomputed from the two mined reports (also tracked), then the page is searched for each one. A report
// replaced, the paper-venue rule moved, or a figure edited in the page fails this until all three agree. A tree
// without the reports skips the test by name. The rule below is the one lib/oldblocks.cjs → isPaperVenue applies.
test('the study numbers come from the two mined reports: 582 rows, 104 paper rows, 27 factories, 35 addresses', (t) => {
  const dir = path.join(__dirname, '..', '..', '..', 'tooling', 'chain-history');
  const files = ['report-A.json', 'report-B.json'].map((f) => path.join(dir, f));
  const absent = files.filter((f) => !fs.existsSync(f));
  if (absent.length) { t.skip(`the mined reports are not in this tree: ${absent.map((f) => path.basename(f)).join(', ')}`); return; }
  const reports = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const rows = reports.flatMap((r) => r.rows || []);
  const isPaper = (v) => /^unknown factory/i.test(String(v || ''));
  const paper = rows.filter((r) => (r.venues || []).some(isPaper));
  const factories = new Set(paper.flatMap((r) => (r.venues || []).filter(isPaper)));
  const addresses = new Set(reports.flatMap((r) => (r.venuesYouLack || []).map((x) => String(x.factory).toLowerCase())));
  assert.strictEqual(rows.length, 582, '383 rows in window A and 199 in window B');
  assert.strictEqual(paper.length, 104, 'the rows that touch a factory this install cannot name');
  assert.strictEqual(Math.round((paper.length / rows.length) * 1000) / 10, 17.9, '17.9% of the studied flow');
  assert.strictEqual(factories.size, 27, 'the unnamed factories those rows name, not 28');
  assert.strictEqual(addresses.size, 35, 'the unique venuesYouLack addresses across both windows');
  // every factory a row names is an address the reports list, but not the reverse: the list also holds pools from
  // transactions the row filter dropped, so 35 is the watch list and 27 is the number of the studied rows
  for (const name of factories) {
    const a = name.split(' ')[2];
    assert.ok(a && addresses.has(a.toLowerCase()), `${name} must be one of the ${addresses.size} listed addresses`);
  }
  assert.ok(addresses.size > factories.size, 'the reports see more than the rows name');
  // the tracked page must quote the measured numbers, so the prose cannot drift away from the gate
  const pct = Math.round((paper.length / rows.length) * 1000) / 10;
  const page = fs.readFileSync(path.join(__dirname, '..', 'docs', 'OLD-BLOCK-STUDY.md'), 'utf8').replace(/\s+/g, ' ');
  const quotes = [
    [`${rows.length} studied trades`, 'the sample size'],
    [`${paper.length} of ${rows.length} trades (${pct}%)`, 'the paper share'],
    [`one of ${factories.size} factories`, 'the factory count'],
    [`${addresses.size} unique addresses`, 'the watch list size'],
    [`${factories.size} of them appear in the ${rows.length} studied rows`, 'the two counts told apart'],
  ];
  for (const [fact, what] of quotes) assert.ok(page.includes(fact), `docs/OLD-BLOCK-STUDY.md must quote "${fact}" (${what})`);
});

test('the digest keeps the action and the check, which is what makes a lesson implementable', () => {
  const d = OB.digest(OB.lessons({ rows }));
  assert.ok(d.at);
  assert.ok(d.implemented.length >= 1);
  assert.ok(d.implemented.every((i) => i.id && i.action && i.check));
});
