'use strict';
// R-ENG-3 (READINESS.md, 2026-12-19): every trade row records its size. lib/executor.cjs writes
// `sizeUsd: params.amountUsd` into the journal's sent and settled rows; params are the scan's runParams, built by
// lib/engine.cjs buildRunParams. Before this fix buildRunParams set no amountUsd, so every trade row had sizeUsd null.
//
// Stand-ins here: fakeSettleNode answers the executor's block, nonce, broadcast and receipt reads, and SH.preflight /
// SH.simulate are replaced for one test with the answers a passing chain gives. Their real counterpart is
// test/execution.test.cjs, which runs the same Executor against the real ChronosFlashArb bytecode on the local EVM
// (real preflight, real simulation, real receipt) and reads the settled journal row's sizeUsd too
// (test/counterparts.json: fakeSettleNode).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const E = require('../lib/engine.cjs');
const SH = require('../lib/shadow.cjs');
const { Executor } = require('../lib/executor.cjs');
const { readExecPolicy } = require('../lib/execpolicy.cjs');
const J = require('../lib/journal.cjs');

const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const R1 = '0x' + 'c3'.repeat(20);
const R2 = '0x' + 'd4'.repeat(20);
const CONTRACT = '0x' + 'e5'.repeat(20);
const CFG = { MAX_SLIPPAGE_BPS: 50, MIN_PROFIT_CAPTURE_BPS: 5000, MIN_NET_PROFIT_USD: 0.35, DEADLINE_SECONDS: 120, GAS_CEILING_GWEI: 100 };
const AMOUNT = 1234n * 10n ** 6n; // 1,234 USDC
const PRICE8 = 100000000n; // $1.00

const route = () => ({ markets: [{ id: 'uniswap_v3', venueId: 'uniswap_v3', kind: 'v3', router: R1, fee: 500 }, { id: 'sushi_v2', venueId: 'sushi_v2', kind: 'v2', router: R2, fee: 30 }], path: [USDC, WETH, USDC] });
const cand = () => ({ contractProfit: 9n * 10n ** 6n, premium: 0n, gasUsd: 0.02, outs: [5n * 10n ** 17n, AMOUNT + 9n * 10n ** 6n] });
const build = (over = {}) => E.buildRunParams({ asset: USDC, tokenB: WETH, amount: AMOUNT, cand: cand(), route: route(), cfg: CFG, assetPrice8: PRICE8, decimals: 6, nowSec: 1700000000, ...over });

test('buildRunParams carries the trade size in USD (amountUsd) for v1, v2 and v3 contracts', () => {
  const want = E.assetToUsd(AMOUNT, PRICE8, 6);
  assert.strictEqual(want, 1234);
  assert.strictEqual(build().amountUsd, want, 'v1 (no contract info)');
  const v2 = { kind: 2, factories: {}, curvePools: {} };
  assert.strictEqual(build({ contract: v2 }).amountUsd, want, 'v2');
  const v3 = { kind: 3, factories: {}, curvePools: {} };
  assert.strictEqual(build({ contract: v3 }).amountUsd, want, 'v3');
  // a WETH loan at $2,000: 0.5 WETH is $1,000
  const w = E.buildRunParams({ asset: WETH, tokenB: USDC, amount: 5n * 10n ** 17n, cand: { contractProfit: 10n ** 15n, premium: 0n, gasUsd: 0.02, outs: [1000n * 10n ** 6n, 5n * 10n ** 17n + 10n ** 15n] }, route: { markets: route().markets, path: [WETH, USDC, WETH] }, cfg: CFG, assetPrice8: 200000000000n, decimals: 18, nowSec: 1 });
  assert.strictEqual(w.amountUsd, 1000);
});

test('amountUsd is bookkeeping only: the calldata sent on-chain is the same with or without it', () => {
  const p = build();
  const { amountUsd, ...without } = p;
  assert.ok(Number.isFinite(amountUsd));
  assert.strictEqual(SH.encodeExecute(p), SH.encodeExecute(without));
});

// The executor's chain reads for one send that lands. Every call is counted so the test proves the path it took.
function fakeSettleNode({ chainId = 42161n } = {}) {
  const seen = { broadcast: 0, sends: [] };
  return {
    seen,
    async send(method) {
      seen.sends.push(method);
      if (method === 'eth_getBlockByNumber') return { number: '0x64', timestamp: '0x6553f100', baseFeePerGas: '0x5f5e100' }; // 0.1 gwei
      if (method === 'eth_getTransactionCount') return '0x7';
      throw new Error('fakeSettleNode: unexpected ' + method);
    },
    async getNetwork() { return { chainId }; },
    async broadcastTransaction() { seen.broadcast++; return true; },
    async waitForTransaction(hash) { return { hash, status: 1, gasUsed: 250000n, gasPrice: 100000000n, logs: [] }; },
  };
}

test('a settled trade records a non-null sizeUsd: the scan size reaches the sent and settled journal rows', async (t) => {
  t.mock.method(SH, 'preflight', async () => ({ ok: true, checks: [] }));
  t.mock.method(SH, 'simulate', async () => ({ ok: true, gas: 250000n, profit: 9n * 10n ** 6n, data: '0x5bd1cb5a' }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tradesize-'));
  try {
    const provider = fakeSettleNode();
    const signer = new ethers.Wallet('0x' + '5a'.repeat(32)); // TEST-ONLY key
    const { policy } = readExecPolicy(() => undefined);
    const ex = new Executor({ provider, signer, contract: CONTRACT, policy, cfg: CFG, dataDir: dir });
    const runParams = build();
    const r = await ex.execute({ cand: { runParams, routeKey: 'USDC>WETH|uniswap_v3|sushi_v2' }, aave: null, px: { assetPrice8: PRICE8, decimals: 6, ethPrice8: 200000000000n } });
    assert.strictEqual(r.sent, true, JSON.stringify(r));
    assert.strictEqual(r.status, 'success');
    assert.strictEqual(provider.seen.broadcast, 1, 'broadcast once');
    const trades = J.read(dir).records.filter((x) => x.kind === 'trade');
    assert.deepStrictEqual(trades.map((x) => x.phase), ['sent', 'settled']);
    for (const row of trades) {
      assert.notStrictEqual(row.sizeUsd, null, `${row.phase} row has a size`);
      assert.strictEqual(row.sizeUsd, 1234, `${row.phase} row size is the scan's amountUsd`);
    }
    assert.strictEqual(J.verify(dir).ok, true, 'the journal chain stays intact');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
