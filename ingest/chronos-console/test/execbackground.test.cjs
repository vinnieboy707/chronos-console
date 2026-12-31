// PURPOSE: Execbackground.test module or file in chronos-console.
'use strict';
// The live executor's send path without a network: execute() returns as soon as a node accepts the bytes, the receipt is
// settled in the background while the in-flight hold stays, the bytes are broadcast once per node and never again, and
// a revert records its POSSIBLE rivals from one block read (null when that read fails). The node and signer below are
// stand-ins (test/counterparts.json pairs them with the real checks); the real-bytecode run is test/execution.test.cjs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const SH = require('../lib/shadow.cjs');
const RT = require('../lib/racetel.cjs');
const { Executor } = require('../lib/executor.cjs');
const { readExecPolicy } = require('../lib/execpolicy.cjs');

const CONTRACT = '0x' + '11'.repeat(20);
const FROM = '0x' + '22'.repeat(20);
const BASE_FEE = 10n ** 7n; // 0.01 gwei
const GWEI = 10n ** 9n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => '0x' + BigInt(n).toString(16);

// A stand-in Arbitrum node: the reads the executor makes, a broadcast counter, and a receipt the test releases.
function fakeSendNode({ events = [], rivalsBlock = null, rivalsFail = false } = {}) {
  const t0 = Date.now(); const at = () => Date.now() - t0;
  let release; const receipt = new Promise((r) => { release = r; });
  const node = {
    events, broadcasts: 0, blockReads: [], release,
    async send(m, p) {
      if (m === 'eth_getBlockByNumber' && p[0] === 'latest') { events.push(['start:block', at()]); await sleep(25); events.push(['end:block', at()]); return { number: hex(100), timestamp: hex(1_800_000_000), baseFeePerGas: hex(BASE_FEE) }; }
      if (m === 'eth_getTransactionCount') { events.push(['start:nonce', at()]); await sleep(25); events.push(['end:nonce', at()]); return hex(5); }
      if (m === 'eth_getBlockByNumber') { node.blockReads.push(p); if (rivalsFail) throw new Error('node refused the block read'); return rivalsBlock; }
      throw new Error('unexpected call ' + m);
    },
    async getNetwork() { node.networkReads = (node.networkReads || 0) + 1; return { chainId: 42161n }; },
    async broadcastTransaction() { node.broadcasts++; return {}; },
    waitForTransaction() { return receipt; },
  };
  return node;
}
// A stand-in signer: no key at all; the "signed" bytes are the unsigned serialisation, unique per nonce.
function fakeSendSigner() {
  return { reads: 0, async getAddress() { this.reads++; return FROM; }, async signTransaction(tx) { return ethers.Transaction.from({ ...tx, to: tx.to }).unsignedSerialized; } };
}

// preflight and simulate replaced for these tests only (the real ones run against bytecode in execution.test.cjs)
function stubShadow(t, { events, pfOk = true, simOk = true } = {}) {
  const orig = { preflight: SH.preflight, simulate: SH.simulate };
  let sims = 0;
  SH.preflight = async () => { events.push(['start:preflight', Date.now()]); await sleep(30); events.push(['end:preflight', Date.now()]); return pfOk ? { ok: true, checks: [] } : { ok: false, checks: [{ name: 'contract not paused', ok: false }] }; };
  SH.simulate = async () => { const first = sims++ === 0; if (first) events.push(['start:simulate', Date.now()]); await sleep(30); if (first) events.push(['end:simulate', Date.now()]); return simOk ? { ok: true, profit: 9_500_000n, gas: 200_000n, data: '0x1234' } : { ok: false, error: 'Unprofitable(1, 2)' }; };
  t.after(() => Object.assign(SH, orig));
}

const policy = readExecPolicy((k) => ({ MAX_DAILY_GAS_USD: '50' })[k]).policy;
const cfg = { MIN_NET_PROFIT_USD: 0.35, GAS_CEILING_GWEI: 100, DEADLINE_SECONDS: 120 };
const px = { assetPrice8: 100000000n, decimals: 6, ethPrice8: 200000000000n };
const cand = (routeKey = 'USDC>WETH|a|b') => ({ routeKey, runParams: { asset: '0x' + '33'.repeat(20), amount: '1000000000', minProfit: '1', deadline: 0, legs: [{ router: '0x' + '44'.repeat(20) }] } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'execbg-'));
const first = (ev, name) => ev.find((e) => e[0] === name)[1];

test('execute returns "sent" before the receipt; the hold stays; onSettled fires once on success and releases it', async (t) => {
  const events = []; stubShadow(t, { events });
  const node = fakeSendNode({ events }); const extra = fakeSendNode();
  const settled = []; const dir = tmp();
  const ex = new Executor({ provider: node, broadcast: [extra], signer: fakeSendSigner(), contract: CONTRACT, policy, cfg, dataDir: dir, onSettled: (r) => { settled.push(r); } });
  const detectAt = Date.now() - 50;
  const r = await ex.execute({ cand: cand(), aave: {}, px, detectAt });
  assert.strictEqual(r.sent, true, JSON.stringify(r)); assert.strictEqual(r.status, 'sent');
  assert.match(r.txHash, /^0x[0-9a-f]{64}$/); assert.strictEqual(r.block, 100);
  assert.strictEqual(r.race.detectAt, detectAt); assert.ok(r.race.detectToSendMs >= 50 && r.race.sentAt >= detectAt);
  assert.strictEqual(settled.length, 0, 'nothing settled before the receipt');
  assert.ok(ex.inFlight, 'the hold stays while the receipt is outstanding');
  assert.deepStrictEqual(await ex.execute({ cand: cand('other'), aave: {}, px }), { sent: false, reason: 'another transaction is in flight' });
  node.release({ status: 1, blockNumber: 101, index: 4, gasUsed: 150_000n, gasPrice: BASE_FEE, logs: [] });
  await ex.whenSettled();
  assert.strictEqual(settled.length, 1); assert.strictEqual(settled[0].status, 'success'); assert.strictEqual(settled[0].txHash, r.txHash);
  assert.deepStrictEqual(settled[0].race, r.race); assert.strictEqual(settled[0].block, 100);
  assert.strictEqual(ex.inFlight, null, 'released once the receipt work ended');
  assert.strictEqual(ex.today().succeeded, 1); assert.strictEqual(ex.today().sent, 1);
  assert.strictEqual(node.broadcasts, 1); assert.strictEqual(extra.broadcasts, 1, 'one broadcast per node');
  assert.strictEqual(node.blockReads.length, 0, 'no rival read on a success');
  const [line] = RT.read(dir);
  assert.deepStrictEqual({ ...line, at: undefined }, { at: undefined, txHash: r.txHash, route: 'USDC>WETH|a|b', detectAt, sentAt: r.race.sentAt, detectToSendMs: r.race.detectToSendMs, sentBlock: 100, tipGwei: line.tipGwei, landedBlock: 101, landedIndex: 4, blocksToLand: 1, status: 'success', possibleRivals: null });
  // the address and chain id are cached after the first read; the nonce and the block are read again every time
  const signer = ex.signer; const n0 = signer.reads;
  ex.routeLast.clear();
  const r2 = ex.execute({ cand: cand(), aave: {}, px });
  const again = await r2; assert.strictEqual(again.status, 'sent');
  assert.strictEqual(signer.reads, n0, 'executor address cached'); assert.strictEqual(node.networkReads, 1, 'chain id cached');
  assert.strictEqual(events.filter((e) => e[0] === 'start:nonce').length, 2, 'the nonce is read for every send');
  await ex.whenSettled();
  ex.rebind(fakeSendNode());
  assert.strictEqual(ex._from, null); assert.strictEqual(ex._chainId, null, 'a new node clears both caches');
});

test('the block and nonce reads, and preflight and simulation, each run in parallel', async (t) => {
  const events = []; stubShadow(t, { events });
  const node = fakeSendNode({ events });
  const ex = new Executor({ provider: node, signer: fakeSendSigner(), contract: CONTRACT, policy, cfg, dataDir: tmp() });
  assert.strictEqual((await ex.execute({ cand: cand(), aave: {}, px })).status, 'sent');
  assert.ok(first(events, 'start:nonce') < first(events, 'end:block') && first(events, 'start:block') < first(events, 'end:nonce'), 'block and nonce reads overlap');
  assert.ok(first(events, 'start:simulate') < first(events, 'end:preflight') && first(events, 'start:preflight') < first(events, 'end:simulate'), 'preflight and simulation overlap');
  node.release(null); await ex.whenSettled();
});

test('both checks fail: the failed requirement is the reason, nothing is signed, and the hold is released', async (t) => {
  const events = []; stubShadow(t, { events, pfOk: false, simOk: false });
  const node = fakeSendNode({ events }); const signer = fakeSendSigner(); let signed = 0;
  const sign = signer.signTransaction; signer.signTransaction = async (tx) => { signed++; return sign(tx); };
  const ex = new Executor({ provider: node, signer, contract: CONTRACT, policy, cfg, dataDir: tmp() });
  const r = await ex.execute({ cand: cand(), aave: {}, px });
  assert.deepStrictEqual(r, { sent: false, reason: 'requirement not met: contract not paused' });
  assert.strictEqual(signed, 0); assert.strictEqual(node.broadcasts, 0); assert.strictEqual(ex.inFlight, null);
});

test('no receipt in time: pending, the bytes are never broadcast again, and the hold is released', async (t) => {
  const events = []; stubShadow(t, { events });
  const node = fakeSendNode({ events }); const extra = fakeSendNode();
  const settled = []; const dir = tmp();
  const ex = new Executor({ provider: node, broadcast: [extra], signer: fakeSendSigner(), contract: CONTRACT, policy, cfg, dataDir: dir, onSettled: (r) => settled.push(r) });
  const r = await ex.execute({ cand: cand(), aave: {}, px });
  assert.strictEqual(r.status, 'sent'); assert.strictEqual(r.race.detectToSendMs, null, 'no detect time given: null, not zero');
  node.release(null); // waitForTransaction gave up (120 s in the real thing)
  await ex.whenSettled();
  assert.strictEqual(settled.length, 1); assert.strictEqual(settled[0].status, 'pending');
  assert.deepStrictEqual(ex.today().pending, [r.txHash.toLowerCase()], 'kept for a later settle from its receipt');
  assert.strictEqual(node.broadcasts, 1); assert.strictEqual(extra.broadcasts, 1, 'never resent on a timeout');
  await sleep(50); assert.strictEqual(node.broadcasts + extra.broadcasts, 2, 'still never resent');
  assert.strictEqual(ex.inFlight, null);
  const [line] = RT.read(dir);
  assert.strictEqual(line.status, 'pending'); assert.strictEqual(line.landedBlock, null); assert.strictEqual(line.possibleRivals, null);
});

test('a revert records up to 3 POSSIBLE rivals from one block read, highest priority fee first', async (t) => {
  const events = []; stubShadow(t, { events });
  const other = '0x' + '55'.repeat(20);
  const tx = (i, o) => ({ hash: '0x' + String(i).padStart(64, '0'), transactionIndex: hex(i), to: other, type: '0x2', ...o });
  const rivalsBlock = { number: hex(102), baseFeePerGas: hex(BASE_FEE), transactions: [
    tx(0, { type: '0x6a', to: '0x00000000000000000000000000000000000a4b05' }), // ArbOS start-of-block: never a rival
    tx(1, { type: '0x0', gasPrice: hex(BASE_FEE + 25n * GWEI / 10n) }), // legacy: tip = gasPrice − base fee = 2.5 gwei
    tx(2, { to: CONTRACT, maxPriorityFeePerGas: hex(9n * GWEI) }), // a call to our own contract: not a rival
    tx(3, { maxPriorityFeePerGas: hex(3n * GWEI) }),
    tx(4, { maxPriorityFeePerGas: hex(1n * GWEI) }),
    tx(5, { maxPriorityFeePerGas: hex(2n * GWEI) }),
    tx(7, { maxPriorityFeePerGas: hex(50n * GWEI) }), // after ours: cannot have taken the route first
  ] };
  const node = fakeSendNode({ events, rivalsBlock });
  const settled = []; const dir = tmp(); const { Spend } = require('../lib/spend.cjs'); const spend = new Spend({ dataDir: dir, cap: 50 });
  const ex = new Executor({ provider: node, signer: fakeSendSigner(), contract: CONTRACT, policy, cfg, dataDir: dir, spend, onSettled: (r) => settled.push(r) });
  const r = await ex.execute({ cand: cand(), aave: {}, px, detectAt: Date.now() });
  node.release({ status: 0, blockNumber: 102, index: 6, gasUsed: 150_000n, gasPrice: BASE_FEE, logs: [] });
  await ex.whenSettled();
  assert.strictEqual(settled.length, 1); assert.strictEqual(settled[0].status, 'reverted'); assert.ok(settled[0].gasUsd > 0);
  assert.strictEqual(ex.today().reverted, 1); assert.strictEqual(ex.today().consecutiveReverts, 1);
  assert.ok(spend.today().byKind['gas-loss'] > 0, 'the revert still counts against the spending cap');
  assert.deepStrictEqual(node.blockReads, [[hex(102), true]], 'one block read, with full transactions');
  const [line] = RT.read(dir);
  assert.strictEqual(line.txHash, r.txHash); assert.strictEqual(line.status, 'reverted'); assert.strictEqual(line.blocksToLand, 2); assert.strictEqual(line.landedIndex, 6);
  assert.deepStrictEqual(line.possibleRivals.map((x) => [x.index, x.tipGwei]), [[3, '3.0'], [1, '2.5'], [5, '2.0']]);
  assert.strictEqual(line.possibleRivals[0].to, other);
  assert.strictEqual(RT.summary([line]).lostTo, 1);
});

test('a failed rival read is null (unknown), never an empty list; an onSettled that throws never crashes', async (t) => {
  const events = []; stubShadow(t, { events });
  const node = fakeSendNode({ events, rivalsFail: true });
  const logs = []; const dir = tmp();
  const ex = new Executor({ provider: node, signer: fakeSendSigner(), contract: CONTRACT, policy, cfg, dataDir: dir, log: (m) => logs.push(m), onSettled: () => { throw new Error('daemon handler broke'); } });
  await ex.execute({ cand: cand(), aave: {}, px });
  node.release({ status: 0, blockNumber: 103, index: 2, gasUsed: 150_000n, gasPrice: BASE_FEE, logs: [] });
  await ex.whenSettled();
  assert.strictEqual(node.blockReads.length, 1);
  assert.strictEqual(RT.read(dir)[0].possibleRivals, null);
  assert.ok(logs.some((m) => /onSettled failed: daemon handler broke/.test(m)));
  assert.strictEqual(ex.inFlight, null);
});
