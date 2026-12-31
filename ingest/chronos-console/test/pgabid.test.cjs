// PURPOSE: Pgabid.test module or file in chronos-console.
'use strict';
// PGA-aware priority-fee bid (speed pack, lib/pgabid.cjs). The guard: the bid never exceeds the surplus of the fresh
// net above your floor, so a trade that lands keeps at least the floor after its gas and bid (never net-negative), and
// it is proven here through the executor's own arithmetic (lib/executor.cjs: tipBudgetUsd, then wei per gas). The fee
// history comes from a stand-in node (fakeFeeHistoryNode); its real counterpart is chronos verify-real
// (pga-fee-history), which asks your real node for eth_feeHistory. A history that cannot be read, is malformed or is
// stale refuses the send: proven below.
const test = require('node:test');
const assert = require('node:assert');
const PGA = require('../lib/pgabid.cjs');

// lib/executor.cjs's conversions, verbatim
const usdToWei = (usd, ethPrice8) => (BigInt(Math.floor(usd * 1e8)) * 10n ** 18n) / BigInt(ethPrice8);
const weiToUsd = (wei, ethPrice8) => Number((BigInt(wei) * BigInt(ethPrice8)) / 10n ** 18n) / 1e8;

/** a node answering eth_feeHistory as told; counts calls */
function fakeFeeHistoryNode({ rewards = ['0x186a0', '0x30d40', '0x7a120'], oldestBlock = 1000, fail = null, raw = null } = {}) {
  const calls = [];
  return {
    calls,
    async send(method, params) {
      calls.push({ method, params });
      if (fail) throw fail;
      if (method !== 'eth_feeHistory') throw new Error('unexpected ' + method);
      if (raw) return raw;
      return { oldestBlock: '0x' + oldestBlock.toString(16), reward: rewards.map((r) => [r]), baseFeePerGas: rewards.map(() => '0x989680').concat('0x989680') };
    },
  };
}

/** the executor's tip lines with the PGA bid in place (lib/executor.cjs), for a given trade */
function executorTip({ profitUsd, baseCostUsd, floor, share, rivalTipPerGas, gasLimit, ethPrice8, remaining = 1e9, room = Infinity }) {
  const netBeforeTip = profitUsd - baseCostUsd;
  if (netBeforeTip < floor) return { sent: false };
  const want = PGA.bidTipUsd({ shareTipUsd: share, rivalTipPerGas, gasLimit, ethPrice8, surplusUsd: netBeforeTip - floor }).tipUsd;
  const tipBudgetUsd = Math.max(0, Math.min(want, netBeforeTip - floor, remaining, room));
  const tipPerGas = gasLimit > 0n ? usdToWei(tipBudgetUsd, ethPrice8) / gasLimit : 0n;
  return { sent: true, netBeforeTip, tipBudgetUsd, tipPerGas, expectedNetUsd: netBeforeTip - tipBudgetUsd, paidTipUsd: weiToUsd(tipPerGas * gasLimit, ethPrice8) };
}

// deterministic pseudo-random numbers (no flaky seeds)
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

test('the bid never makes a trade net-negative: whatever rivals pay, a landed trade keeps at least the floor', () => {
  const r = rng(42);
  for (let i = 0; i < 5000; i++) {
    const ethPrice8 = BigInt(Math.floor((500 + r() * 9500) * 1e8));
    const gasLimit = BigInt(100000 + Math.floor(r() * 3000000));
    const floor = 0.01 + r() * 2;
    const baseCostUsd = r() * 1.5;
    const profitUsd = baseCostUsd + floor + (r() < 0.2 ? 1e-9 : r() * 20); // some trades have (almost) no surplus at all
    const rivalTipPerGas = r() < 0.1 ? 10n ** 15n : BigInt(Math.floor(r() * 1e9)); // sometimes absurd rivals
    const share = profitUsd * r() * 0.9;
    const t = executorTip({ profitUsd, baseCostUsd, floor, share, rivalTipPerGas, gasLimit, ethPrice8 });
    assert.ok(t.sent, 'a trade at or above the floor is still sent');
    assert.ok(t.tipBudgetUsd >= 0, 'never a negative bid');
    assert.ok(t.expectedNetUsd >= floor - 1e-9, `case ${i}: net after bid ${t.expectedNetUsd} below floor ${floor}`);
    assert.ok(t.paidTipUsd <= t.netBeforeTip - floor + 1e-8, `case ${i}: the bid actually signed (${t.paidTipUsd}) exceeds the surplus`);
    assert.ok(t.expectedNetUsd > 0, 'never net-negative');
  }
});

test('no surplus, a negative surplus or an unknown one: the bid is zero', () => {
  for (const surplusUsd of [0, -5, NaN, undefined]) {
    const b = PGA.bidTipUsd({ shareTipUsd: 3, rivalTipPerGas: 10n ** 12n, gasLimit: 500000n, ethPrice8: 3000n * 10n ** 8n, surplusUsd });
    assert.strictEqual(b.tipUsd, 0, String(surplusUsd));
  }
});

test('with room, the bid beats the going rate by at least one wei per gas, as the executor signs it', () => {
  const r = rng(7);
  for (let i = 0; i < 2000; i++) {
    const ethPrice8 = BigInt(Math.floor((800 + r() * 5000) * 1e8));
    const gasLimit = BigInt(150000 + Math.floor(r() * 2000000));
    const rivalTipPerGas = BigInt(Math.floor(r() * 5e7)); // up to 0.05 gwei, the range the 2026-12-14 study saw
    const t = executorTip({ profitUsd: 500, baseCostUsd: 0.05, floor: 0.5, share: 0, rivalTipPerGas, gasLimit, ethPrice8 });
    assert.ok(t.tipPerGas >= rivalTipPerGas + 1n, `case ${i}: ${t.tipPerGas} wei per gas does not beat ${rivalTipPerGas}`);
  }
  // and it never goes BELOW your usual profit-share bid
  const b = PGA.bidTipUsd({ shareTipUsd: 2, rivalTipPerGas: 1n, gasLimit: 500000n, ethPrice8: 3000n * 10n ** 8n, surplusUsd: 10 });
  assert.strictEqual(b.tipUsd, 2);
  // capped: rivals above what the surplus can pay
  const c = PGA.bidTipUsd({ shareTipUsd: 0, rivalTipPerGas: 10n ** 13n, gasLimit: 1000000n, ethPrice8: 3000n * 10n ** 8n, surplusUsd: 0.25 });
  assert.deepStrictEqual([c.tipUsd, c.capped], [0.25, true]);
});

test('the fee history: the highest per-block value is the going rate, read with one call at your percentile', async () => {
  const node = fakeFeeHistoryNode({ rewards: ['0x10', '0x30', '0x20'], oldestBlock: 998 });
  const r = await PGA.readRivalTip(node, { percentile: 95, latestBlock: 1000 });
  assert.deepStrictEqual([r.rivalTipPerGas, r.lastBlock], [0x30n, 1000]);
  assert.deepStrictEqual(node.calls, [{ method: 'eth_feeHistory', params: ['0x8', 'latest', [95]] }]);
});

test('refusals: a node that fails, no rewards, a malformed reward, a stale history, no current block', async () => {
  await assert.rejects(PGA.readRivalTip(fakeFeeHistoryNode({ fail: new Error('429 too many') }), { latestBlock: 1000 }), /429/);
  await assert.rejects(PGA.readRivalTip(fakeFeeHistoryNode({ raw: { oldestBlock: '0x3e8', reward: [] } }), { latestBlock: 1000 }), /no rewards/);
  await assert.rejects(PGA.readRivalTip(fakeFeeHistoryNode({ raw: { oldestBlock: '0x3e8' } }), { latestBlock: 1000 }), /no rewards/);
  await assert.rejects(PGA.readRivalTip(fakeFeeHistoryNode({ rewards: ['0x10', 'lots'], oldestBlock: 999 }), { latestBlock: 1000 }), /not a hex number/);
  await assert.rejects(PGA.readRivalTip(fakeFeeHistoryNode({ raw: { oldestBlock: 'x', reward: [['0x1']] } }), { latestBlock: 1000 }), /oldestBlock/);
  await assert.rejects(PGA.readRivalTip(fakeFeeHistoryNode({ rewards: ['0x10', '0x10'], oldestBlock: 990 }), { latestBlock: 1000 }), /stale: it ends at block 991/);
  assert.ok(await PGA.readRivalTip(fakeFeeHistoryNode({ rewards: ['0x10', '0x10'], oldestBlock: 996 }), { latestBlock: 1000 }), 'three blocks behind is still fresh');
  await assert.rejects(PGA.readRivalTip(fakeFeeHistoryNode(), { latestBlock: undefined }), /no current block/);
  await assert.rejects(PGA.readRivalTip(null, { latestBlock: 1000 }), /no node/);
});

test('EXEC_PGA_BID is off unless exactly on; the percentile is 50 to 99 or refused', async () => {
  for (const v of [undefined, '', 'off', 'true', '1']) assert.strictEqual(PGA.fromEnv(() => v), null, String(v));
  const env = (o) => (k) => o[k];
  assert.strictEqual(PGA.percentileFrom(env({})), 90);
  assert.strictEqual(PGA.percentileFrom(env({ EXEC_PGA_PERCENTILE: '95' })), 95);
  for (const bad of ['100', '49', '9x', '-60', '75.5']) assert.throws(() => PGA.percentileFrom(env({ EXEC_PGA_PERCENTILE: bad })), /50 to 99/, bad);
  assert.throws(() => PGA.fromEnv(env({ EXEC_PGA_BID: 'on', EXEC_PGA_PERCENTILE: '120' })), /50 to 99/);
  const p = PGA.fromEnv(env({ EXEC_PGA_BID: 'on', EXEC_PGA_PERCENTILE: '75' }));
  assert.strictEqual(p.percentile, 75);
  const ethPrice8 = 3000n * 10n ** 8n;
  const tip = await p.wantTipUsd({ provider: fakeFeeHistoryNode({ rewards: ['0x5f5e100'], oldestBlock: 1000 }), latestBlock: 1000, gasLimit: 1000000n, ethPrice8, shareTipUsd: 0.01, surplusUsd: 5 });
  assert.ok(tip > 0.01 && tip <= 5, `raised toward the rivals (100M wei per gas), capped: ${tip}`);
  assert.strictEqual(p.last.rivalTipWei, '100000000');
  await assert.rejects(p.wantTipUsd({ provider: fakeFeeHistoryNode({ fail: new Error('timeout') }), latestBlock: 1000, gasLimit: 1000000n, ethPrice8, shareTipUsd: 0.01, surplusUsd: 5 }), /timeout/, 'an unreadable history refuses the send');
});

test('the executor asks the PGA bid inside its own caps (wiring)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'executor.cjs'), 'utf8');
  const want = src.indexOf('const wantTipUsd = this.pga ? await this.pga.wantTipUsd(');
  const cap = src.indexOf('const tipBudgetUsd = Math.max(0, Math.min(wantTipUsd, netBeforeTip - floor,');
  const sign = src.indexOf('this.signer.signTransaction(');
  assert.ok(want > 0 && cap > want && sign > cap, 'PGA bid read before the cap, the cap before signing');
  assert.ok(/surplusUsd: netBeforeTip - floor/.test(src), 'the surplus handed to the bid is the fresh net above the floor');
});
