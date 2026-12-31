// PURPOSE: Sizecap.test module or file in chronos-console.
'use strict';
// The scan never sizes a route past the deployed contract's own loan cap (maxLoan). ChronosFlashArbV4 ships with
// 5,000 USDC and 2 WETH; before 2026-12-14 the ladder ran to $25,000 and the preflight refused every size above the cap
// after the scan had already spent its quotes on it. Real counterpart: the cap is maxLoan(asset) read from the contract
// by lib/contractinfo.read (the same getter the shadow preflight checks: test/execution.test.cjs, 'amount within maxLoan').
const test = require('node:test');
const assert = require('node:assert');
const { runScan } = require('../lib/scan.cjs');

const A = '0x' + 'aa'.repeat(20), B = '0x' + 'bb'.repeat(20); const pair = [A, B].sort();
const usd = (t) => t === A; // A is the 6-decimal $1 token, B the 18-decimal $1,000 token
const m = (id, r0, r1) => ({ m: { id, venueId: 'uni', kind: 'v2', fee: 0, pair, address: id, executable: true, router: '0x' + '11'.repeat(20) }, s: { r0, r1 } });
// a wide gap between two deep pools: the best size runs to the top of the ladder when nothing caps it
const P = [m('p1', usd(pair[0]) ? 50000000n * 10n ** 6n : 50000n * 10n ** 18n, usd(pair[0]) ? 50000n * 10n ** 18n : 50000000n * 10n ** 6n),
  m('p2', usd(pair[0]) ? 50000000n * 10n ** 6n : 51000n * 10n ** 18n, usd(pair[0]) ? 51000n * 10n ** 18n : 50000000n * 10n ** 6n)];
const states = new Map(P.map((p) => [p.m.id, p.s]));
const cp = (x, ri, ro) => (x * 997n * ro) / (ri * 1000n + x * 997n);
const asset = (t) => ({ address: t, symbol: usd(t) ? 'A' : 'B', decimals: usd(t) ? 6 : 18, flashEnabled: true, price8: usd(t) ? 100000000n : 100000000000n, available: null });
const deps = (contract) => ({ assets: pair.map(asset), ethUsd: 3000, gasPriceWei: 20000000n, premiumBps: 5, markets: P.map((p) => p.m), states, v2Fees: { uni: 30 }, blockNumber: 1, nowSec: 1, gasUnits: {}, contract,
  quote: async (mk, tin, tout, amt) => { const st = states.get(mk.id); const [ri, ro] = tin === mk.pair[0] ? [st.r0, st.r1] : [st.r1, st.r0]; const o = cp(amt, ri, ro); return o > 0n ? o : null; } });
const CFG = { MIN_NET_PROFIT_USD: -1e9, MAX_SLIPPAGE_BPS: 10000, GAS_CEILING_GWEI: 1, GAS_UNITS_ASSUMED: 900000, SCREEN_SIZE_USD: 1000, SCAN_TOPK: 4, OPT_REFINE_ITERS: 4, SLIPPAGE_PROBE_USD: 10, SIZE_LADDER_USD: [1000, 5000, 25000], DEADLINE_SECONDS: 3, MIN_PROFIT_CAPTURE_BPS: 5000 };
const sizeUsd = (c) => Number(c.amountUsd !== undefined ? c.amountUsd : c.sizeUsd);
const caps = (usdCap) => ({ [A]: BigInt(usdCap) * 10n ** 6n, [B]: (BigInt(usdCap) * 10n ** 18n) / 1000n });

test('without a cap the ladder runs to its top; with the contract cap no candidate is sized past it', async () => {
  const free = await runScan(CFG, deps(null));
  assert.ok(free.candidates.length, 'the gap is worth trading');
  assert.ok(free.candidates.some((c) => sizeUsd(c) > 2000), 'uncapped, the best size is above $2,000');
  const capped = await runScan(CFG, deps({ kind: 1, maxLoan: caps(2000) }));
  assert.ok(capped.candidates.length, 'the cap shrinks the size, it does not drop the route');
  for (const c of capped.candidates) assert.ok(sizeUsd(c) <= 2000 + 1e-6, `sized $${sizeUsd(c)} within the $2,000 cap`);
  assert.ok(capped.candidates.some((c) => Math.abs(sizeUsd(c) - 2000) < 1), 'the cap itself is tried as a size');
});

test('an asset the contract will not lend (maxLoan 0) is never borrowed', async () => {
  const none = await runScan(CFG, deps({ kind: 1, maxLoan: caps(0) }));
  assert.strictEqual(none.candidates.length, 0);
});
