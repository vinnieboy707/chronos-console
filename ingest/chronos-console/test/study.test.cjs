// PURPOSE: Study.test module or file in chronos-console.
'use strict';
// chronos study (lib/study.cjs): the historical arbitrage study through Etherscan API V2. Etherscan is played by
// fakeEtherscanStudy, built from test/fixtures/study-etherscan.json: the real winner 0xd3248f (receipt, transaction,
// block, pool factories, Aave's WETH source, as read on 2026-11-28) plus SYNTHETIC one-pool swaps, block times, oracle
// rounds and a txlist answer (labelled in the fixture). Its real counterpart is api.etherscan.io with your key, checked
// by chronos verify-real (study-source: the same transaction read live and classified as arbitrage).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const S = require('../lib/study.cjs');
const R = require('../lib/research.cjs');

const FX = require('./fixtures/study-etherscan.json');
const VENUES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'venues.json'), 'utf8')).venues;
const KEY = 'STUDYKEY' + 'Q'.repeat(26);
const IF = new ethers.Interface(['function factory() view returns (address)', 'function ADDRESSES_PROVIDER() view returns (address)', 'function getPriceOracle() view returns (address)', 'function getSourceOfAsset(address) view returns (address)', 'function getAssetPrice(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function aggregator() view returns (address)', 'function latestAnswer() view returns (int256)']);
const V3 = Object.keys(R.SWAPS).find((k) => R.SWAPS[k].startsWith('v3 (Uniswap'));
const NOW = Date.parse('2026-11-29T06:00:00Z'); // the study day is 2026-11-28, which holds block 528,356,999
const A = FX.synthetic.blockAtTime;
const blockAt = (ts) => A.anchorBlock + (ts - A.anchorTs) * A.blocksPerSecond;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'study-'));
const pad = (a) => ethers.zeroPadValue(a, 32);

/** SYNTHETIC one-pool swaps (each its own transaction and pool: never a candidate), spread over the study day */
function synthSwaps(n, from, to) {
  return Array.from({ length: n }, (_, i) => ({ address: '0x' + (i + 1).toString(16).padStart(40, '0'), topics: [V3, pad('0x' + '11'.repeat(20)), pad('0x' + '22'.repeat(20))], data: '0x', blockNumber: '0x' + (from + Math.floor(((to - from) * i) / n)).toString(16), transactionHash: '0x5e' + (i + 1).toString(16).padStart(62, '0'), transactionIndex: '0x1', logIndex: '0x0' }));
}

function fakeEtherscanStudy({ synth = 1500, refuseAt = null, refuseWith = null, hang = false, rateAlways = false } = {}) {
  const dayFrom = blockAt(Date.parse('2026-11-28T00:00:00Z') / 1000), dayTo = blockAt(Date.parse('2026-11-29T00:00:00Z') / 1000) - 1;
  const swaps = [...synthSwaps(synth, dayFrom, dayTo), ...FX.receipt.logs.filter((l) => R.SWAPS[l.topics[0]])];
  const rounds = FX.synthetic.rounds.map(([b, v], i) => ({ address: FX.aave.wethAggregator.toLowerCase(), topics: [S.ANSWER_UPDATED, ethers.toBeHex(BigInt(v), 32), ethers.toBeHex(i + 1, 32)], data: '0x', blockNumber: '0x' + b.toString(16), transactionHash: '0x' + 'cd'.repeat(32) }));
  const seen = [];
  const f = (url, opts = {}) => { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    const q = Object.fromEntries(new URL(url).searchParams); seen.push(q);
    if (hang) return new Promise((_, rej) => { opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))); });
    if (rateAlways) return { ok: true, status: 200, json: () => (Promise.resolve({ status: '0', message: 'NOTOK', result: 'Max calls per sec rate limit reached (3/sec)' })) };
    if (refuseAt !== null && seen.length >= refuseAt) return { ok: true, status: 200, json: () => (Promise.resolve({ status: '0', message: 'NOTOK', result: refuseWith })) };
    const rpc = (result) => ({ ok: true, status: 200, json: () => (Promise.resolve({ jsonrpc: '2.0', id: 1, result })) });
    const api = (result) => ({ ok: true, status: 200, json: () => (Promise.resolve(Array.isArray(result) && !result.length ? { status: '0', message: 'No records found', result: [] } : { status: '1', message: 'OK', result })) });
    if (q.module === 'block' && q.action === 'getblocknobytime') return api(String(blockAt(Number(q.timestamp))));
    if (q.module === 'logs') {
      const a = Number(q.fromBlock), b = Number(q.toBlock);
      const src = q.topic0 === S.ANSWER_UPDATED ? rounds : swaps;
      return api(src.filter((l) => l.topics[0] === q.topic0 && (!q.address || l.address.toLowerCase() === q.address.toLowerCase()) && Number(BigInt(l.blockNumber)) >= a && Number(BigInt(l.blockNumber)) <= b).slice(0, Number(q.offset)));
    }
    if (q.module === 'account' && q.action === 'txlist') return api([{ to: q.address, isError: '0' }, { to: q.address, isError: '1' }, { to: q.address, isError: '0' }, { to: '0x' + '99'.repeat(20), isError: '1' }]);
    if (q.module === 'proxy') {
      if (q.action === 'eth_getTransactionReceipt') return rpc(q.txhash === FX.tx ? FX.receipt : null);
      if (q.action === 'eth_getTransactionByHash') return rpc(q.txhash === FX.tx ? FX.transaction : null);
      if (q.action === 'eth_getBlockByNumber') return rpc(Number(BigInt(q.tag)) === FX.blockNumber ? FX.block : null);
      if (q.action === 'eth_blockNumber') return rpc('0x' + (FX.blockNumber + 100).toString(16));
      if (q.action === 'eth_call') {
        const fn = IF.parseTransaction({ data: q.data }).name; const to = q.to.toLowerCase(); const enc = (v) => rpc(IF.encodeFunctionResult(fn, [v]));
        if (fn === 'factory') return FX.factories[to] ? enc(FX.factories[to]) : { ok: true, status: 200, json: () => (Promise.resolve({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'execution reverted' } })) };
        if (fn === 'ADDRESSES_PROVIDER') return enc(FX.synthetic.addressesProvider);
        if (fn === 'getPriceOracle') return enc(FX.aave.oracle);
        if (fn === 'getSourceOfAsset') return enc(IF.parseTransaction({ data: q.data }).args[0].toLowerCase() === R.WETH ? FX.aave.wethSource : ethers.ZeroAddress);
        if (fn === 'getAssetPrice') return enc(BigInt(FX.synthetic.wethPrice8));
        if (fn === 'decimals') return enc(18);
        if (fn === 'aggregator' && to === FX.aave.wethSource.toLowerCase()) return enc(FX.aave.wethAggregator);
        if (fn === 'latestAnswer') return enc(BigInt(FX.synthetic.wethPrice8));
        return { ok: true, status: 200, json: () => (Promise.resolve({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'execution reverted' } })) };
      }
    }
    return { ok: false, status: 400, json: () => (Promise.resolve({})) };
  })()); }); };
  f.seen = seen; f.dayFrom = dayFrom; f.dayTo = dayTo; return f;
}
const opts = (dataDir, f, more = {}) => ({ key: KEY, days: 1, windows: 2, windowBlocks: 172800, budget: 20000, dataDir, venues: VENUES, fetchImpl: f, gapMs: 0, now: NOW, sleep: () => { return new Promise(($resolveAsync) => { $resolveAsync((() => {})()); }); }, ...more });

test('windows: N strata a day, one seeded window in each; the same day and settings draw the same windows', () => {
  const a = S.windowsFor({ from: 1000, to: 346599, windows: 24, windowBlocks: 240, seed: S.seedFor('2026-11-28', 24, 240) });
  const b = S.windowsFor({ from: 1000, to: 346599, windows: 24, windowBlocks: 240, seed: S.seedFor('2026-11-28', 24, 240) });
  const c = S.windowsFor({ from: 1000, to: 346599, windows: 24, windowBlocks: 240, seed: S.seedFor('2026-11-27', 24, 240) });
  assert.deepStrictEqual(a, b, 'seeded: a resume repeats them'); assert.notDeepStrictEqual(a, c, 'another day, other windows');
  assert.strictEqual(a.length, 24);
  for (const w of a) { const s = 1000 + Math.floor((w.i * 345600) / 24), e = 1000 + Math.floor(((w.i + 1) * 345600) / 24) - 1; assert.ok(w.from >= s && w.to <= e && w.to - w.from + 1 === 240, `window ${w.i} inside its hour`); }
  assert.ok(new Set(a.map((w) => w.from - (1000 + Math.floor((w.i * 345600) / 24)))).size > 12, 'random offsets, not the start of each hour');
});

test('the real winner 0xd3248f is found in a full day of swaps, classified, priced at its block, reachable; paging splits full pages; nothing is sent', async () => {
  const dir = tmp(); const f = fakeEtherscanStudy({ synth: 3000 });
  const out = await S.run(opts(dir, f));
  assert.strictEqual(out.stopped, null, out.stopped && out.stopped.message);
  const day = JSON.parse(fs.readFileSync(path.join(dir, 'study', '2026-11-28.json'), 'utf8'));
  assert.strictEqual(day.status, 'complete');
  assert.strictEqual(day.windows.reduce((s, w) => s + w.swapLogs, 0), 3002, 'every synthetic swap and both real ones read: 1,500 a window is over a page, so ranges were split');
  assert.ok(f.seen.filter((q) => q.module === 'logs' && q.topic0 === V3).length > 2, 'the V3 range was split');
  assert.ok(f.seen.every((q) => !q.offset || q.offset === '1000'), '1,000 a page');
  const rows = day.windows.flatMap((w) => w.rows); assert.strictEqual(rows.length, 1); const r = rows[0];
  assert.deepStrictEqual([r.tx, r.contract, r.capital, r.legs, r.txIndex, r.tipGwei, r.calldataBytes, r.emptyCalldata], [FX.tx, '0x8a1ba3d5b7864621a6214627a85a3f252b2e6180', 'own capital', 2, 20, 0.0024, 80, false]);
  assert.deepStrictEqual(r.keptRaw, { [R.WETH]: '9456656665181' }); assert.deepStrictEqual(r.factories, ['0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865', '0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865']);
  assert.strictEqual(f.seen.filter((q) => q.action === 'eth_getBlockByNumber').length, 1, 'base fee read once');
  assert.strictEqual(f.seen.filter((q) => q.action === 'eth_getTransactionReceipt').length, 1, 'only the multi-pool transaction is read, never the 3,000 one-pool swaps');
  const rep = out.report; const c = rep.byProfit[0];
  assert.ok(Math.abs(c.keptUsd - 9456656665181 * 1644.41 / 1e18) < 1e-9, 'priced with the round in force before its block ($1,644.41), not the older one');
  assert.ok(Math.abs(c.medianNetUsd - (9456656665181 - 299585 * 22400000) * 1644.41 / 1e18) < 1e-6, 'net = kept − gas');
  assert.ok(Math.abs(c.medianSizeUsd - 0.036192543302958456 * 1644.41) < 1e-6, 'size: the WETH it sent into the cycle');
  assert.strictEqual(c.successPct, 66.7, 'revert rate from one txlist call: 1 of its 3 calls reverted');
  assert.strictEqual(f.seen.filter((q) => q.action === 'txlist').length, 1);
  assert.deepStrictEqual([rep.reachable.winners, rep.reachable.reachable, rep.reachable.sharePct, rep.reachable.executableOnly], [1, 1, 100, 1], 'both pools are PancakeSwap V3 pools: in venues.json');
  assert.deepStrictEqual(c.venues, ['pancake_v3']); assert.strictEqual(rep.venuesLacking.length, 0);
  assert.strictEqual(rep.verdict.go, false); assert.match(rep.verdict.line, /^NO-GO: /);
  assert.ok(f.seen.every((q) => q.chainid === '42161'), 'Arbitrum One');
  assert.ok(f.seen.every((q) => !/send|sign/i.test(q.action || '')), 'read-only');
  for (const x of fs.readdirSync(path.join(dir, 'study'))) assert.ok(!fs.readFileSync(path.join(dir, 'study', x), 'utf8').includes(KEY), 'the key is never written');
});

test('budget stop saves progress; --resume continues the same windows; without --resume saved progress is never overwritten', async () => {
  const dir = tmp(); let today = '2026-11-29';
  const f1 = fakeEtherscanStudy({ synth: 10 });
  const a = await S.run(opts(dir, f1, { windows: 4, windowBlocks: 2000, budget: 12, today: () => today }));
  assert.strictEqual(a.stopped.kind, 'budget'); assert.match(a.stopped.fix, /--resume/);
  assert.strictEqual(f1.seen.length, 12, 'never a call over the budget');
  const d1 = JSON.parse(fs.readFileSync(path.join(dir, 'study', '2026-11-28.json'), 'utf8'));
  assert.strictEqual(d1.status, 'stopped'); assert.strictEqual(d1.stop.kind, 'budget');
  const done1 = d1.windows.filter((w) => w.done); assert.ok(done1.length >= 1 && done1.length < 4, 'part of the day saved');
  const ledger = JSON.parse(fs.readFileSync(path.join(dir, 'study', 'budget.json'), 'utf8')); assert.strictEqual(ledger['2026-11-29'], 12);
  // same day: still spent, stops before any call
  const f2 = fakeEtherscanStudy({ synth: 10 }); const b = await S.run(opts(dir, f2, { windows: 4, windowBlocks: 2000, budget: 12, resume: true, today: () => today }));
  assert.strictEqual(b.stopped.kind, 'budget'); assert.strictEqual(f2.seen.length, 0);
  // without --resume: refused, nothing called, nothing overwritten
  const f3 = fakeEtherscanStudy({ synth: 10 }); const c = await S.run(opts(dir, f3, { windows: 4, windowBlocks: 2000, budget: 12, today: () => today }));
  assert.strictEqual(c.stopped.kind, 'exists'); assert.strictEqual(f3.seen.length, 0);
  // next UTC day: --resume finishes, and the windows already done are kept as they were
  today = '2026-11-30';
  const f4 = fakeEtherscanStudy({ synth: 10 }); const d = await S.run(opts(dir, f4, { windows: 4, windowBlocks: 2000, budget: 20000, resume: true, today: () => today }));
  assert.strictEqual(d.stopped, null);
  const d2 = JSON.parse(fs.readFileSync(path.join(dir, 'study', '2026-11-28.json'), 'utf8'));
  assert.strictEqual(d2.status, 'complete'); assert.strictEqual(d2.windows.length, 4);
  for (const w of done1) assert.deepStrictEqual(d2.windows.find((x) => x.i === w.i), w, 'a finished window is not read again');
  assert.deepStrictEqual(d2.windows.map((w) => [w.from, w.to]), S.windowsFor({ from: d2.from, to: d2.to, windows: 4, windowBlocks: 2000, seed: S.seedFor('2026-11-28', 4, 2000) }).map((w) => [w.from, w.to]));
  assert.ok(!f4.seen.some((q) => q.module === 'block'), 'the day\'s block range was saved, not read again');
  assert.ok(!f4.seen.some((q) => q.module === 'logs' && q.topic0 !== S.ANSWER_UPDATED && done1.some((w) => Number(q.fromBlock) >= w.from && Number(q.toBlock) <= w.to)), 'no swap log of a finished window is read again');
});

test('Etherscan refusals stop cleanly with a fix: the free-plan message, the daily cap, a rate limit twice, no answer', async () => {
  const plan = await S.run(opts(tmp(), fakeEtherscanStudy({ refuseAt: 4, refuseWith: 'Free API access is not supported for this chain. Please upgrade your api plan for full chain coverage.' })));
  assert.strictEqual(plan.stopped.kind, 'plan'); assert.match(plan.report.verdict.line, /^NO VERDICT YET/, 'no window: no verdict, not a NO-GO'); assert.match(plan.stopped.fix, /Free Tier Available/); assert.match(plan.stopped.fix, /--resume/);
  const daily = await S.run(opts(tmp(), fakeEtherscanStudy({ refuseAt: 1, refuseWith: 'Max daily rate limit reached. 100000 calls per day' })));
  assert.strictEqual(daily.stopped.kind, 'daily'); assert.match(daily.stopped.fix, /00:00 UTC/);
  const fr = fakeEtherscanStudy({ rateAlways: true }); const rate = await S.run(opts(tmp(), fr));
  assert.strictEqual(rate.stopped.kind, 'rate'); assert.strictEqual(fr.seen.length, 2, 'tried once more, then stopped');
  const fh = fakeEtherscanStudy({ hang: true }); const t0 = Date.now(); const hang = await S.run(opts(tmp(), fh, { timeoutMs: 50 }));
  assert.strictEqual(hang.stopped.kind, 'network'); assert.ok(Date.now() - t0 < 5000, 'every call has a timeout'); assert.strictEqual(fh.seen.length, 2);
  for (const x of [plan, daily, rate, hang]) { assert.ok(!JSON.stringify(x).includes(KEY), 'the key is never printed'); assert.ok(x.report && x.report.verdict, 'a report even when stopped'); }
  const none = await S.run(opts(tmp(), fakeEtherscanStudy(), { key: '' })); assert.strictEqual(none.stopped.kind, 'key');
  assert.strictEqual(S.classify('Max rate limit reached').kind, 'rate'); assert.strictEqual(S.classify('Invalid API Key').kind, 'key'); assert.strictEqual(S.classify('OK'), null);
});

test('paging: a full page of 1,000 is split until none is; a query timeout splits too; one block over 1,000 is counted, not hidden', async () => {
  const seen = [];
  const f = (url) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { const q = Object.fromEntries(new URL(url).searchParams); seen.push([Number(q.fromBlock), Number(q.toBlock)]); const span = Number(q.toBlock) - Number(q.fromBlock);
    if (span > 400) return { ok: true, status: 200, json: () => (Promise.resolve({ status: '0', message: 'NOTOK', result: 'Query Timeout occured. Please select a smaller result dataset' })) };
    const a = Number(q.fromBlock), b = Number(q.toBlock); const n = span >= 100 || (a <= 7 && 7 <= b) ? 1000 : 3; return { ok: true, status: 200, json: () => (Promise.resolve({ status: '1', message: 'OK', result: Array.from({ length: n }, () => ({})) })) }; })()); }); };
  const es = new S.StudyClient(KEY, { fetchImpl: f, gapMs: 0 });
  const logs = await es.logs(undefined, V3, 0, 1000);
  assert.deepStrictEqual(seen[0], [0, 1000], 'asked wide first');
  // the ranges that answered (no timeout, no full page) cover 0–1000 exactly once
  const leaves = seen.filter(([a, b]) => b - a < 100 && !(a <= 7 && 7 <= b)).sort((x, y) => x[0] - y[0]);
  assert.strictEqual(leaves[0][0], 0); for (let i = 1; i < leaves.length; i++) assert.ok(leaves[i][0] === leaves[i - 1][1] + 1 || (leaves[i - 1][1] === 6 && leaves[i][0] === 8), 'no gap, no overlap');
  assert.strictEqual(leaves[leaves.length - 1][1], 1000);
  assert.ok(logs.length > 0 && es.truncated === 1, 'block 7 returned a full page on its own: counted as truncated');
});

test('aggregation: per-day scaling, top contracts, missing venues, the reachable share, unpriced rows left out, and the verdict rule', () => {
  // SYNTHETIC day files: 1,000 blocks, 100 sampled (scale ×10); WETH at $2,000
  const W = R.WETH; const uni = '0x1f98431c8ad98523631ae4a59f267346ea31f984';
  const row = (o) => ({ tx: '0x' + Math.random().toString(16).slice(2).padEnd(64, '0'), block: 150, txIndex: 3, contract: '0x' + 'aa'.repeat(20), sender: '0x' + 'bb'.repeat(20), capital: 'own capital', legs: 2, pools: ['0x' + '01'.repeat(20), '0x' + '02'.repeat(20)], families: ['v3', 'v3'], factories: [uni, uni], keptRaw: { [W]: String(10n ** 14n) }, gasWei: String(10n ** 13n), tipGwei: 0.001, calldataBytes: 40, emptyCalldata: false, size: { token: W, amount: String(10n ** 18n) }, ...o });
  const prices = { [W]: { kind: 'feed', decimals: 18, cap: null, points: [[100, '200000000000']] }, ['0x' + 'cc'.repeat(20)]: { kind: 'none', why: 'not priced by Aave' } };
  const day = (d, rows) => ({ day: d, status: 'complete', from: 1, to: 1000, windowsPlanned: 1, windowBlocks: 100, prices, windows: [{ i: 0, from: 101, to: 200, candidates: rows.length, done: true, rows }] });
  const ours = Array.from({ length: 6 }, () => row({})); // $0.20 kept − $0.02 gas = $0.18 net, reachable
  const theirs = [row({ contract: '0x' + 'dd'.repeat(20), keptRaw: { [W]: String(10n ** 15n) }, factories: [uni, '0x' + 'ee'.repeat(20)], families: ['v3', 'v2'] })]; // $1.98 net, not reachable
  const unpriced = [row({ keptRaw: { ['0x' + 'cc'.repeat(20)]: '5' } })];
  const early = [row({ block: 50 })]; // before the first round: no price, never guessed
  const rep = S.aggregate([day('2026-11-01', [...ours, ...theirs, ...unpriced, ...early]), day('2026-11-02', ours.slice(0, 2))], { venues: VENUES });
  assert.strictEqual(rep.winners, 9); assert.strictEqual(rep.unpriced, 2);
  assert.deepStrictEqual([rep.reachable.reachable, rep.reachable.sharePct], [8, 88.9]);
  assert.ok(Math.abs(rep.reachable.keptSharePct - Math.round((1.6 / 3.6) * 1000) / 10) < 1e-9, 'kept share: $1.60 of $3.60');
  assert.strictEqual(rep.reachable.perDay, 40, '8 seen in 200 sampled blocks of 2 days of 1,000: 40 a day');
  assert.ok(Math.abs(rep.reachable.medianNetUsd - 0.18) < 1e-9);
  assert.strictEqual(rep.daily[0].perDay.winners, 70); assert.strictEqual(rep.daily[1].perDay.reachableWinners, 20);
  assert.strictEqual(rep.byProfit[0].contract, '0x' + 'dd'.repeat(20), 'ranked by profit kept'); assert.strictEqual(rep.byCount[0].contract, '0x' + 'aa'.repeat(20), 'ranked by count');
  assert.deepStrictEqual([rep.byCount[0].activeDays, rep.byCount[0].medianLegs, rep.byCount[0].emptyCalldataPct, rep.byCount[0].flashPct, rep.byCount[0].medianSizeUsd], [2, 2, 0, 0, 2000]);
  assert.deepStrictEqual(rep.venuesLacking.map((v) => [v.venue, v.txs]), [['factory 0x' + 'ee'.repeat(20), 1]], 'the winner\'s pool from an unknown factory');
  assert.strictEqual(rep.verdict.go, false); assert.match(rep.verdict.line, /^NO-GO: 40 winning arbitrages a day were reachable .*gate 50.*\$0\.18 net.*2 of \d+ arbitrages unpriced/);
  // the rule's edges
  const v = (perDay, m) => S.verdict({ perDay, medianNetUsd: m, winners: 1, reachable: 1, sharePct: 100 }).go;
  assert.deepStrictEqual([v(50, 0.10), v(49.9, 5), v(500, 0.0999), v(50, null)], [true, false, false, false]);
  assert.match(S.verdict({ perDay: 60, medianNetUsd: 0.12, winners: 1, reachable: 1 }).line, /^GO: 60 winning arbitrages a day were reachable with our pools, at a median of \$0\.12 net/);
});

test('the plan before any call: about 3,200 calls a history day at the defaults, time, today\'s budget share, calendar days', () => {
  const p = S.plan({ days: 30, windows: 24, windowBlocks: 240, budget: S.DEFAULTS.budget, dir: tmp(), now: NOW });
  assert.strictEqual(S.DEFAULTS.budget, 20000, '20% of the documented 100,000 free calls a day');
  assert.ok(p.perDayCalls >= 3200 && p.perDayCalls < 3300); assert.ok(p.calls > 96000 && p.calls < 100000);
  assert.strictEqual(p.todayShare, 1); assert.strictEqual(p.calendarDays, 5); assert.ok(p.seconds > 3600 * 9);
  const b = new S.Budget(null, 2, { today: () => 'd' }); b.take(); b.take(); assert.throws(() => b.take(), (e) => e instanceof S.Stop && e.kind === 'budget');
});

test('verify-real study-source runs the study\'s own reader: passes on the recorded winner, fails when it is not classified; a flash loan is told from own capital', async () => {
  const ok = await S.sourceCheck({ key: KEY, fetchImpl: fakeEtherscanStudy(), venues: VENUES });
  assert.strictEqual(ok.ok, true, ok.detail); assert.match(ok.detail, /arbitrage by 0x8a1ba3d5/); assert.match(ok.detail, /2 rounds/);
  const broken = fakeEtherscanStudy(); const f = (url, o) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { const q = Object.fromEntries(new URL(url).searchParams); if (q.action === 'eth_getTransactionReceipt') return { ok: true, status: 200, json: () => (Promise.resolve({ jsonrpc: '2.0', id: 1, result: { ...FX.receipt, logs: FX.receipt.logs.slice(0, 4) } })) }; return broken(url, o); })()); }); };
  assert.strictEqual((await S.sourceCheck({ key: KEY, fetchImpl: f, venues: VENUES })).ok, false, 'one swap is not an arbitrage');
  const aave = { address: '0x794a61358d6845594f94dc1db02a252b5b4814ad', topics: [R.T.aaveFlash, pad('0x' + 'ab'.repeat(20)), pad(R.WETH), '0x' + '00'.repeat(32)], data: '0x' };
  assert.deepStrictEqual(S.flashOf([aave]), { lender: 'aave_v3', receiver: '0x' + 'ab'.repeat(20) });
  assert.strictEqual(S.flashOf([{ ...aave, address: '0x' + '12'.repeat(20) }]), null, 'a FlashLoan event from another contract is not Aave');
  assert.strictEqual(S.flashOf(FX.receipt.logs.map((l) => ({ ...l, address: l.address.toLowerCase() }))), null, '0xd3248f used its own capital');
});

test('2.10.2: every refusal in Etherscan\'s error docs maps to its own stop and fix (docs.etherscan.io/common-error-messages)', () => {
  const S = require('../lib/study.cjs');
  const t = S.classify('Too many invalid api key attempts, please try again later');
  assert.strictEqual(t.kind, 'throttle', 'a 30 s IP throttle, not a bad key'); assert.match(t.fix, /one minute/);
  assert.strictEqual(S.classify('Missing or unsupported chainid parameter (required for v2 api), please see chainlist').kind, 'chain');
  assert.strictEqual(S.classify('Invalid API Key').kind, 'key');
  assert.strictEqual(S.classify('Max rate limit reached, please use API Key for higher rate limit').kind, 'rate');
  assert.strictEqual(S.classify('Community Free API limit reached. Resets 2026-06-24 12:00:00 UTC.').kind, 'daily');
  assert.strictEqual(S.classify('Free API access is not supported for this chain. Please upgrade your api plan').kind, 'plan');
  assert.strictEqual(S.DOCS.rateUrl, 'https://docs.etherscan.io/rate-limits');
});

test('2.15.0: the study takes main\'s shared Etherscan day cap; at the cap it stops with its fix and sends nothing', async () => {
  const S = require('../lib/study.cjs');
  let sent = 0; const takes = [];
  const fetchImpl = async () => { sent++; return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x10' }) }; };
  const open = { take: (u) => { takes.push(u); } };
  const es = new S.StudyClient('k', { fetchImpl, gapMs: 0, cap: open });
  await es.get({ module: 'proxy', action: 'eth_blockNumber' });
  assert.deepStrictEqual(takes, ['https://api.etherscan.io/v2/api'], 'one cap unit per call, on the Etherscan host');
  assert.strictEqual(sent, 1);
  const full = { take: () => { throw Object.assign(new Error('api.etherscan.io day cap: 90000 of 90000 calls used'), { code: 'DAY_CAP' }); } };
  const es2 = new S.StudyClient('k', { fetchImpl, gapMs: 0, cap: full });
  await assert.rejects(es2.get({ module: 'proxy', action: 'eth_blockNumber' }), (e) => e instanceof S.Stop && e.kind === 'daycap' && /CHRONOS_ETHERSCAN_DAY_CAP/.test(e.fix));
  assert.strictEqual(sent, 1, 'nothing sent at the cap');
});
