// PURPOSE: Sizebound.test module or file in chronos-console.
'use strict';
// Which limit the chosen size sits on, and the in-cap measure: for a route refused ONLY by the impact cap
// (MAX_SLIPPAGE_BPS), the largest size inside the cap, measured and recorded beside the refusal. Measurement only:
// these tests also prove that decide()'s verdict, the reasons and the run parameters are the same with it on or off.
// Stand-ins: constant-product model pools (the engine tests' own). Real counterpart: the same code path on live quotes
// is a read-only `chronos scan` (lib/chain.cjs quoter at the scan's pinned block, through the scan's batcher); its
// in-cap line and indicators.inCap are printed by scan.cjs. Nothing here or there sends a transaction.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../lib/engine.cjs');
const { runScan } = require('../lib/scan.cjs');
const J = require('../lib/journal.cjs');

const cp = (amtIn, rIn, rOut, feeBps) => { const x = amtIn * BigInt(10000 - feeBps); return (x * rOut) / (rIn * 10000n + x); };
const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831', WETH = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1';
const P8 = { [USDC]: 100000000n, [WETH]: 200000000000n }; // $1 and $2000
const U = (n) => BigInt(Math.round(n * 1e6)), E18 = (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
const asset = (address, symbol, decimals, price8, available = null) => ({ address, symbol, decimals, flashEnabled: true, price8, available, notes: [] });

function world({ poolA, poolB, calls = null, available = null }) {
  const mk = (id, p) => ({ id, venueId: id, kind: 'v3', fee: p.feeBps * 100, pair: [USDC, WETH].sort(), address: id, executable: true, router: '0x' + '11'.repeat(20), p });
  const markets = [mk('A', poolA), mk('B', poolB)];
  const quote = async (m, tin, tout, amt) => {
    if (calls) calls.n++;
    const inIsUsdc = tin === USDC;
    const out = cp(amt, inIsUsdc ? m.p.usdc : m.p.weth, inIsUsdc ? m.p.weth : m.p.usdc, m.p.feeBps);
    return out > 0n ? out : null;
  };
  return { assets: [asset(USDC, 'USDC', 6, P8[USDC], available && available[USDC]), asset(WETH, 'WETH', 18, P8[WETH], available && available[WETH])], ethUsd: 2000, gasPriceWei: 20000000n, premiumBps: 5, markets, quote, blockNumber: 1, nowSec: 1700000000 };
}
const CFG = { MIN_NET_PROFIT_USD: 0.1, MAX_SLIPPAGE_BPS: 35, GAS_CEILING_GWEI: 0.05, GAS_UNITS_ASSUMED: 900000, SCREEN_SIZE_USD: 1000, SCAN_TOPK: 10, OPT_REFINE_ITERS: 16, MIN_PROFIT_CAPTURE_BPS: 5000, SLIPPAGE_PROBE_USD: 10, DEADLINE_SECONDS: 120, SIZE_LADDER_USD: [200, 500, 1000, 2500, 5000, 10000, 25000], MAX_LEGS: 4 };
// a 3% gap between two thin pools: the net-best size (~$5.8k) breaks a 35 bps cap per leg (the sizing study's case)
const THIN3 = { poolA: { usdc: U(1_000_000), weth: E18(500), feeBps: 30 }, poolB: { usdc: U(1_030_000), weth: E18(500), feeBps: 30 } };
const impactOnly = (c) => !c.approved && c.reasons.length && c.reasons.every((x) => /^leg \d+ impact -?\d+ bps > cap /.test(x));

// ---- optimizeSize: the bound flag ----
const rt = (A, B, gas = U(0.1)) => (amt) => E.evaluateRoundTrip({ amount: amt, premiumBps: 5, gasCostAsset: gas, quoteBuy: async (a) => cp(a, A.usdc, A.weth, 30), quoteSell: async (a) => cp(a, B.weth, B.usdc, 30) });
const LAD = [200, 500, 1000, 2500, 5000, 10000, 25000].map(U);

test('optimizeSize names the bound its best size sits on: ladder-top, ladder-bottom, or null inside', async () => {
  const deep = { usdc: U(19_000_000), weth: E18(10_000) }, deepHi = { usdc: U(21_000_000), weth: E18(10_000) };
  const top = await E.optimizeSize(rt(deep, deepHi), LAD, 16); // a 10% gap on deep pools: best far above $25k
  assert.strictEqual(top.sizeBound, 'ladder-top'); assert.strictEqual(top.amount, U(25000));
  const flat = { usdc: U(20_000_000), weth: E18(10_000) };
  const bottom = await E.optimizeSize(rt(flat, flat), LAD, 16); // no gap: every size loses, the smallest loses least
  assert.strictEqual(bottom.sizeBound, 'ladder-bottom'); assert.strictEqual(bottom.amount, U(200));
  const thinA = { usdc: U(1_000_000), weth: E18(500) }, thinB = { usdc: U(1_020_000), weth: E18(500) };
  const mid = await E.optimizeSize(rt(thinA, thinB), LAD, 16); // 2% gap, thin: best ≈ $3.35k, inside the ladder
  assert.strictEqual(mid.sizeBound, null); assert.ok(mid.amount > U(2500) && mid.amount < U(5000), String(mid.amount));
  const one = await E.optimizeSize(rt(thinA, thinB), [U(1000)], 16); // one rung: it is the top (a larger size was never tried)
  assert.strictEqual(one.sizeBound, 'ladder-top');
  // the flag is added, nothing else moves: the evaluation fields are the evaluator's own
  const again = await rt(thinA, thinB)(mid.amount);
  assert.strictEqual(mid.net, again.net); assert.strictEqual(mid.out2, again.out2);
});

// ---- inCapSize: equals a brute-force largest in-cap size, with a bounded number of calls ----
function modelRoute() {
  const A = THIN3.poolA, B = THIN3.poolB;
  const evalFn = rt(A, B);
  const probe = U(10); const p1 = cp(probe, A.usdc, A.weth, 30); const p2 = cp(p1, B.weth, B.usdc, 30);
  const impactsAt = (res) => [E.impactBps({ amountIn: res.ins[0], amountOut: res.outs[0], probeIn: probe, probeOut: p1 }), E.impactBps({ amountIn: res.ins[1], amountOut: res.outs[1], probeIn: p1, probeOut: p2 })];
  return { evalFn, impactsAt };
}
async function bruteLargest(evalFn, impactsAt, lo, hi, cap, steps) {
  const step = (hi - lo) / BigInt(steps); let g = null;
  for (let x = lo; x <= hi; x += step) { const r = await evalFn(x); if (r && impactsAt(r).every((v) => v !== null && v <= cap)) g = x; }
  return { g, step };
}

test('inCapSize equals the brute-force largest size within the cap, never above it', async () => {
  const { evalFn, impactsAt } = modelRoute();
  const lo = U(200), hi = U(5825); // hi: the net-best size, 58 bps a leg
  assert.ok(impactsAt(await evalFn(hi)).some((v) => v > 35), 'the refused size breaks the cap');
  const { g, step } = await bruteLargest(evalFn, impactsAt, lo, hi, 35, 4000);
  // with enough rounds bisection lands on the brute-force boundary, within one grid step
  const fine = await E.inCapSize(evalFn, impactsAt, lo, hi, 35, 40);
  assert.ok(fine.found.amount >= g && fine.found.amount < g + step, `${fine.found.amount} vs brute ${g} (+${step})`);
  // the shipped bound: 6 rounds, within (hi - lo) / 64 below the boundary, never above it
  const six = await E.inCapSize(evalFn, impactsAt, lo, hi, 35, 6);
  assert.ok(six.found.amount <= g + step, 'never above the cap boundary');
  assert.ok(six.found.amount >= g - (hi - lo) / 64n, `${six.found.amount} within (hi-lo)/64 of brute ${g}`);
  assert.ok(six.impacts.every((v) => v <= 35), 'every leg inside the cap at the reported size');
  assert.deepStrictEqual(six.impacts, impactsAt(six.found));
  // below the net-best size net rises with size, so the largest in-cap size is also the best in-cap net after gas
  const r = await evalFn(g); assert.ok(r.net - six.found.net <= r.net / 20n, 'in-cap net after gas within 5% of the brute boundary');
});

test('inCapSize calls the route at most rounds + 1 times, and once when the smallest size already breaks the cap', async () => {
  const { evalFn, impactsAt } = modelRoute();
  let n = 0; const counted = (x) => { n++; return evalFn(x); };
  for (const rounds of [0, 1, 3, 6]) {
    n = 0; const s = await E.inCapSize(counted, impactsAt, U(200), U(5825), 35, rounds);
    assert.ok(n <= rounds + 1, `${n} calls for ${rounds} rounds`); assert.strictEqual(s.evals, n); assert.ok(s.rounds <= rounds);
  }
  n = 0; const none = await E.inCapSize(counted, impactsAt, U(200), U(5825), 0, 6); // a 0 bps cap: nothing fits
  assert.strictEqual(none.found, null); assert.strictEqual(n, 1);
  n = 0; const bad = await E.inCapSize(async () => { n++; return null; }, impactsAt, U(200), U(5825), 35, 6); // failed quotes
  assert.strictEqual(bad.found, null); assert.strictEqual(n, 1, 'a failed quote is never a size');
  n = 0; const empty = await E.inCapSize(counted, impactsAt, U(500), U(500), 35, 6); // no room below the refused size
  assert.strictEqual(empty.found, null); assert.strictEqual(n, 0);
});

// ---- the scan: in-cap fields, unchanged verdicts, bounded cost ----
const verdicts = (res) => res.candidates.map((c) => ({ key: c.key, approved: c.approved, reasons: c.reasons, runParams: c.runParams || null, amountUsd: c.amountUsd, netUsd: c.netUsd, impacts: c.impacts, gate: c.gateRejected || null })).sort((a, b) => (a.key < b.key ? -1 : 1));

test('a route refused only by the impact cap carries the largest in-cap size; brute force agrees on the same quotes', async () => {
  const res = await runScan(CFG, world(THIN3));
  const c = res.candidates.find((x) => impactOnly(x) && x.borrowSymbol === 'USDC');
  assert.ok(c, 'the 3% thin-pool route is refused by the impact cap alone: ' + JSON.stringify(res.candidates.map((x) => x.reasons)));
  assert.strictEqual(c.approved, false); assert.ok(!c.runParams);
  assert.ok(c.inCapSizeUsd > 200 && c.inCapSizeUsd < c.amountUsd, `in-cap $${c.inCapSizeUsd} below refused $${c.amountUsd}`);
  assert.ok(c.inCapImpactBps <= 35 && c.inCapImpacts.every((v) => v <= 35));
  assert.ok(c.inCapNetUsd > CFG.MIN_NET_PROFIT_USD, 'the in-cap size still clears the floor in this world');
  assert.ok(c.inCapRounds <= 6 && c.inCapQuotes <= 7 * 2);
  // brute force over USD sizes with the scan's own quotes and $10 probe
  const { evalFn, impactsAt } = modelRoute();
  const { g, step } = await bruteLargest(evalFn, impactsAt, U(200), U(c.amountUsd), 35, 4000);
  const gUsd = Number(g) / 1e6, stepUsd = Number(step) / 1e6;
  assert.ok(c.inCapSizeUsd <= gUsd + stepUsd + 1e-6, `in-cap $${c.inCapSizeUsd} never above brute $${gUsd}`);
  assert.ok(c.inCapSizeUsd >= gUsd - (c.amountUsd - 200) / 64 - 1e-6, `in-cap $${c.inCapSizeUsd} within (refused - bottom)/64 of brute $${gUsd}`);
  // routes not refused by the cap alone carry no in-cap fields
  for (const x of res.candidates) if (!impactOnly(x)) assert.strictEqual(x.inCapSizeUsd, undefined);
  assert.strictEqual(res.indicators.inCap.found >= 1, true);
});

test('decide()\'s verdict, the reasons and the run parameters are the same with the in-cap measure on or off', async () => {
  const worlds = [THIN3, { poolA: { usdc: U(19_000_000), weth: E18(10_000), feeBps: 5 }, poolB: { usdc: U(20_000_000), weth: E18(10_000), feeBps: 5 } }];
  for (const w of worlds) for (const cap of [35, 10, 10000]) {
    const on = await runScan({ ...CFG, MAX_SLIPPAGE_BPS: cap }, world(w));
    const off = await runScan({ ...CFG, MAX_SLIPPAGE_BPS: cap, INCAP_SEARCH_TOP: 0 }, world(w));
    assert.deepStrictEqual(verdicts(on), verdicts(off), `cap ${cap}`);
    assert.strictEqual(on.approved, off.approved);
    assert.deepStrictEqual(on.indicators.blockedBy, off.indicators.blockedBy);
    assert.strictEqual(off.indicators.inCap.searched, 0);
    for (const c of off.candidates) assert.strictEqual(c.inCapSizeUsd, undefined);
  }
});

test('the search\'s extra quotes are counted, go through the scan\'s own quote path, and stay within top × (rounds + 1) × legs', async () => {
  const cOn = { n: 0 }, cOff = { n: 0 };
  const on = await runScan(CFG, world({ ...THIN3, calls: cOn }));
  await runScan({ ...CFG, INCAP_SEARCH_TOP: 0 }, world({ ...THIN3, calls: cOff }));
  const ic = on.indicators.inCap;
  assert.ok(ic.searched >= 1 && ic.searched <= 3);
  assert.strictEqual(cOn.n - cOff.n, ic.quotes, 'every extra quote is a deps.quote call, and every one is counted');
  assert.ok(ic.quotes <= ic.searched * (6 + 1) * 2, `${ic.quotes} quotes`);
  assert.strictEqual(ic.quotes, on.candidates.reduce((s, c) => s + (c.inCapQuotes || 0), 0));
  // a setting cannot widen the bound: more than 5 routes or 6 rounds is clamped
  const wide = await runScan({ ...CFG, INCAP_SEARCH_TOP: 99, INCAP_SEARCH_ROUNDS: 99 }, world(THIN3));
  assert.ok(wide.indicators.inCap.maxRoutes === 5 && wide.indicators.inCap.maxRounds === 6);
  for (const c of wide.candidates) if (c.inCapRounds !== undefined) assert.ok(c.inCapRounds <= 6);
  assert.ok(wide.indicators.inCap.searched <= 5);
  const one = await runScan({ ...CFG, INCAP_SEARCH_TOP: 1 }, world(THIN3));
  assert.ok(one.indicators.inCap.searched <= 1);
  if (one.indicators.inCap.eligible > 1) { // the one searched is the best net after gas of the eligible routes
    const s = one.candidates.filter((c) => c.inCapRounds !== undefined); const e = one.candidates.filter(impactOnly);
    assert.strictEqual(s[0].netUsd, Math.max(...e.map((c) => c.netUsd)));
  }
});

test('the search never runs in the fast lane or while an approved route waits on the scan', async () => {
  // three pools on one pair: A→B deep (approved), A→C thin (refused by the impact cap alone)
  const pools = { A: { usdc: U(19_000_000), weth: E18(10_000), feeBps: 5 }, B: { usdc: U(19_200_000), weth: E18(10_000), feeBps: 5 }, C: { usdc: U(1_000_000), weth: E18(500), feeBps: 30 } };
  const calls = { n: 0 }; const w = world({ poolA: pools.A, poolB: pools.B, calls });
  w.markets.push({ ...w.markets[0], id: 'C', venueId: 'C', address: 'C', fee: 3000, p: pools.C });
  const mixed = await runScan(CFG, w);
  assert.ok(mixed.approved >= 1 && mixed.indicators.inCap.eligible >= 1, 'an approved route and an impact-cap refusal in one scan');
  assert.strictEqual(mixed.indicators.inCap.skipped, 'an approved route is waiting');
  assert.strictEqual(mixed.indicators.inCap.searched, 0); assert.strictEqual(mixed.indicators.inCap.quotes, 0);
  const full = await runScan(CFG, world(THIN3));
  const fast = await runScan(CFG, { ...world(THIN3), onlyKeys: new Set(full.hot) });
  assert.ok(fast.indicators.inCap.eligible >= 1, 'the fast lane sees the refusal');
  assert.strictEqual(fast.indicators.inCap.skipped, 'fast lane'); assert.strictEqual(fast.indicators.inCap.searched, 0);
  for (const c of fast.candidates) assert.strictEqual(c.inCapSizeUsd, undefined);
  assert.strictEqual(full.indicators.inCap.skipped, null);
});

test('the scan names what made the ladder top the top: contract cap, lender liquidity, or the ladder itself', async () => {
  const deep = { poolA: { usdc: U(19_000_000), weth: E18(10_000), feeBps: 5 }, poolB: { usdc: U(20_000_000), weth: E18(10_000), feeBps: 5 } };
  const cfg = { ...CFG, MAX_SLIPPAGE_BPS: 10000, SIZE_LADDER_USD: [1000, 5000, 25000] };
  const free = await runScan(cfg, world(deep));
  const usdc = (res) => res.candidates.find((c) => c.borrowSymbol === 'USDC' && c.buyOn === 'A');
  assert.strictEqual(usdc(free).sizeBound, 'ladder-top'); assert.strictEqual(usdc(free).amountUsd, 25000);
  const capped = await runScan(cfg, { ...world(deep), contract: { kind: 1, maxLoan: { [USDC]: U(2000), [WETH]: E18(1) } } });
  assert.strictEqual(usdc(capped).sizeBound, 'contract-cap'); assert.ok(Math.abs(usdc(capped).amountUsd - 2000) < 1e-6);
  // Aave holds $3,000: the ladder stops at the most a lender can lend and tries that amount itself (lib/lenders.cjs)
  const dry = await runScan(cfg, world({ ...deep, available: { [USDC]: U(3000), [WETH]: E18(2) } }));
  assert.strictEqual(usdc(dry).sizeBound, 'lender-liquidity'); assert.strictEqual(usdc(dry).amountUsd, 3000);
  // a lender's most that replaces only the top rung leaves the ladder as long as before: still lender liquidity
  const cut = await runScan(cfg, world({ ...deep, available: { [USDC]: U(10000), [WETH]: E18(5) } }));
  assert.strictEqual(usdc(cut).sizeBound, 'lender-liquidity'); assert.strictEqual(usdc(cut).amountUsd, 10000);
  const flat = { usdc: U(20_000_000), weth: E18(10_000), feeBps: 5 };
  const none = await runScan(cfg, world({ poolA: flat, poolB: flat }));
  assert.ok(none.candidates.every((c) => c.sizeBound === 'ladder-bottom'));
  const tally = free.indicators.sizeBound; assert.strictEqual(Object.values(tally).reduce((s, n) => s + n, 0), free.candidates.length);
});

test('the journal quote row carries the bound and the in-cap measure; other rows and the chain are unchanged', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-sizebound-'));
  const res = await runScan(CFG, world(THIN3));
  J.recordScan(dir, { block: 1, ms: 1, routes: 1, quoted: 1, approved: 0, rpcQuotes: 1, status: 'SCANNED' });
  J.recordQuotes(dir, 1, [...res.candidates, { buyOn: 'a', sellOn: 'b', borrowSymbol: 'X', otherSymbol: 'Y', amountUsd: 1, netUsd: 0, approved: false, reasons: ['x'], sizeBound: 'not-a-bound' }]);
  const rows = J.read(dir).records;
  assert.ok(!('sizeBound' in rows[0]) && !('inCapSizeUsd' in rows[0]), 'a scan row keeps its shape');
  const c = res.candidates.find((x) => x.inCapSizeUsd > 0);
  const q = rows.find((r) => r.kind === 'quote' && r.inCapSizeUsd === c.inCapSizeUsd);
  assert.ok(q, 'the in-cap size is on the quote row');
  assert.strictEqual(q.status, 'rejected'); assert.strictEqual(q.sizeUsd, c.amountUsd);
  assert.strictEqual(q.inCapNetUsd, c.inCapNetUsd); assert.strictEqual(q.inCapImpactBps, c.inCapImpactBps);
  assert.strictEqual(rows[rows.length - 1].sizeBound, null, 'an unknown bound is stored as null');
  assert.strictEqual(J.verify(dir).ok, true);
  assert.strictEqual(J.summary(dir).quotes, res.candidates.length + 1);
});

test('a quote that throws during the in-cap measure costs only that measurement: the scan finishes, verdicts unchanged, the error recorded', async () => {
  const cOff = { n: 0 };
  const off = await runScan({ ...CFG, INCAP_SEARCH_TOP: 0 }, world({ ...THIN3, calls: cOff }));
  const w = world({ ...THIN3, calls: { n: 0 } });
  const q = w.quote; let n = 0;
  w.quote = async (...a) => { n++; if (n > cOff.n) throw new Error('node refused: https://node.example/key'); return q(...a); };
  const on = await runScan(CFG, w);
  assert.deepStrictEqual(on.candidates.map((c) => [c.key, c.approved, c.reasons]), off.candidates.map((c) => [c.key, c.approved, c.reasons]));
  const c = on.candidates.find((x) => impactOnly(x) && x.borrowSymbol === 'USDC');
  assert.ok(c && c.inCapError, 'the refused route carries the measurement error');
  assert.strictEqual(c.inCapSizeUsd, null);
  assert.ok(!/node\.example/.test(c.inCapError), 'a node url never reaches the record');
  assert.ok(on.indicators.inCap.failed >= 1 && on.indicators.inCap.found === 0);
});
