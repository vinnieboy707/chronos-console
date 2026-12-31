// PURPOSE: Livepricegate.test module or file in chronos-console.
'use strict';
// Fixture tests for the live price gate (lib/livePriceGate.cjs) and its hook in lib/live.cjs snapshot(). Every fixture and
// node here is a stand-in; the real counterpart is test/livepricegate.real.test.cjs and chronos verify-real
// (live-price-gate): the same gate on a real Arbitrum RPC, provenance 'live'.
const test = require('node:test');
const assert = require('node:assert');
const { G, fixtureCall, loadRecorded, keccak256, encObserve, standInNode } = require('./livepricegate-helpers.cjs');

const base = () => loadRecorded();
const run = (fx, opts = {}) => G.check(fixtureCall(fx), { nowSec: fx.nowSec, provenance: 'stand-in', ...opts });
const has = (r, code) => r.reasons.some((x) => x.startsWith(code + ':'));
const codes = (r) => r.reasons.map((x) => x.split(':')[0]);

test('keccak256 helper matches the known empty-string vector', () => {
  assert.strictEqual(keccak256(''), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
});

test('hardcoded selectors are the keccak256 of their signatures', () => {
  const sig = { latestRoundData: 'latestRoundData()', decimals: 'decimals()', description: 'description()', observe: 'observe(uint32[])' };
  for (const [k, s] of Object.entries(sig)) assert.strictEqual(G.SEL[k], keccak256(s).slice(0, 10), s);
});

test('recorded mainnet snapshot: every rule passes, prices decode, DEX TWAP agrees within a few bps', async () => {
  const r = await run(base());
  assert.deepStrictEqual(r.reasons.filter((x) => !x.startsWith('not-live:')), []);
  assert.strictEqual(r.rulesOk, true);
  assert.strictEqual(r.prices['ETH/USD'].price, 1687.97);
  assert.strictEqual(r.prices['USDC/USD'].price, 0.99987648);
  assert.strictEqual(r.prices['ETH/USD'].ageSec, 109);
  assert.ok(Math.abs(r.twap.price - 1687.81) < 0.05, `twap ${r.twap.price}`);
  assert.ok(r.divergenceBps < 5, `divergence ${r.divergenceBps}`);
  assert.strictEqual(r.sequencer.up, true);
});

test('stand-in, simulated, recorded and undeclared data never pass, even when every rule passes', async () => {
  for (const p of ['stand-in', 'simulated', 'recorded', undefined]) {
    const r = await G.check(fixtureCall(base()), { nowSec: base().nowSec, provenance: p });
    assert.strictEqual(r.rulesOk, true); assert.strictEqual(r.ok, false); assert.ok(has(r, 'not-live'), String(p));
  }
  const live = await run(base(), { provenance: 'live' });
  assert.strictEqual(live.ok, true, 'provenance is self-declared: only the real RPC integration may pass "live"');
});

test('stale ETH/USD: older than heartbeat 1755 s + 60 s buffer fails; exactly at the limit passes', async () => {
  const fx = base(); const u = Number(fx.feeds['ETH/USD'].updatedAt);
  fx.nowSec = u + 1815; fx.feeds['USDC/USD'].updatedAt = BigInt(fx.nowSec - 10); // keep USDC fresh: isolate ETH
  let r = await run(fx); assert.ok(!has(r, 'stale'), r.reasons.join(' | ')); assert.strictEqual(r.rulesOk, true);
  fx.nowSec = u + 1816; fx.feeds['USDC/USD'].updatedAt = BigInt(fx.nowSec - 10);
  r = await run(fx); assert.deepStrictEqual(codes(r), ['stale', 'not-live'], r.reasons.join(' | ')); assert.ok(r.reasons[0].startsWith('stale:ETH/USD'));
});

test('stale USDC/USD: older than heartbeat 255 s + 60 s buffer fails', async () => {
  const fx = base(); fx.feeds['USDC/USD'].updatedAt = BigInt(fx.nowSec - 316);
  const r = await run(fx); assert.ok(r.reasons.some((x) => x.startsWith('stale:USDC/USD')), r.reasons.join(' | '));
});

test('a long-dead feed (the hardcoded-price failure mode) fails closed', async () => {
  const fx = base(); fx.nowSec += 86400 * 3; // feeds frozen for 3 days
  const r = await run(fx, { provenance: 'live' });
  assert.strictEqual(r.ok, false); assert.ok(r.reasons.some((x) => x.startsWith('stale:ETH/USD'))); assert.ok(r.reasons.some((x) => x.startsWith('stale:USDC/USD')));
});

test('sequencer down fails', async () => {
  const fx = base(); fx.sequencer.answer = 1n; const r = await run(fx); assert.ok(has(r, 'sequencer-down'));
});

test('sequencer back up but inside the 3600 s grace period fails; just after it passes', async () => {
  const fx = base(); fx.sequencer.startedAt = BigInt(fx.nowSec - 3600);
  let r = await run(fx); assert.ok(has(r, 'sequencer-grace'));
  fx.sequencer.startedAt = BigInt(fx.nowSec - 3601); r = await run(fx); assert.ok(!has(r, 'sequencer-grace'));
});

test('sequencer feed not initialised (startedAt 0, Arbitrum only) fails', async () => {
  const fx = base(); fx.sequencer.startedAt = 0n; const r = await run(fx); assert.ok(has(r, 'sequencer-uninitialized'));
});

test('non-positive answer fails', async () => {
  const fx = base(); fx.feeds['ETH/USD'].answer = -5n; const r = await run(fx); assert.ok(r.reasons.some((x) => x.startsWith('bad-answer:ETH/USD')));
  fx.feeds['ETH/USD'].answer = 0n; const r2 = await run(fx); assert.ok(r2.reasons.some((x) => x.startsWith('bad-answer:ETH/USD')));
});

test('incomplete round (updatedAt 0) fails', async () => {
  const fx = base(); fx.feeds['USDC/USD'].updatedAt = 0n; const r = await run(fx); assert.ok(r.reasons.some((x) => x.startsWith('incomplete-round:USDC/USD')));
});

test('updatedAt in the future beyond 60 s skew fails', async () => {
  const fx = base(); fx.feeds['ETH/USD'].updatedAt = BigInt(fx.nowSec + 61); const r = await run(fx); assert.ok(r.reasons.some((x) => x.startsWith('future-timestamp:ETH/USD')));
});

test('wrong contract (description) and wrong decimals fail', async () => {
  const fx = base(); fx.descriptions = { 'ETH/USD': 'BTC / USD' }; fx.decimals = { 'USDC/USD': 18 };
  const r = await run(fx); assert.ok(r.reasons.some((x) => x.startsWith('wrong-feed:ETH/USD'))); assert.ok(r.reasons.some((x) => x.startsWith('decimals-mismatch:USDC/USD')));
});

test('USDC depeg beyond 200 bps fails', async () => {
  const fx = base(); fx.feeds['USDC/USD'].answer = 97000000n; const r = await run(fx); assert.ok(has(r, 'depeg'));
});

test('Chainlink vs DEX TWAP divergence beyond 100 bps fails; within passes', async () => {
  const fx = base(); fx.feeds['ETH/USD'].answer = 172200000000n; // +2.0%
  let r = await run(fx); assert.ok(has(r, 'divergence'), r.reasons.join(' | ')); assert.ok(r.divergenceBps > 190 && r.divergenceBps < 210);
  fx.feeds['ETH/USD'].answer = 169800000000n; // +0.6%
  r = await run(fx); assert.ok(!has(r, 'divergence'), r.reasons.join(' | '));
});

test('TWAP unavailable (observe reverts, e.g. not enough history) fails closed', async () => {
  const fx = base(); fx.fail = new Set([`${G.TWAP_POOL.address.toLowerCase()}|${G.SEL.observe}`]);
  const r = await run(fx, { provenance: 'live' }); assert.strictEqual(r.ok, false); assert.ok(has(r, 'twap-unavailable')); assert.ok(has(r, 'divergence'));
});

test('unreadable sequencer or feed fails closed (never a pass by omission)', async () => {
  const fx = base(); fx.fail = new Set([G.SEQUENCER.toLowerCase()]);
  let r = await run(fx, { provenance: 'live' }); assert.strictEqual(r.ok, false); assert.ok(r.reasons.some((x) => x.startsWith('unreadable:sequencer')));
  const fx2 = base(); fx2.fail = new Set([`${G.FEEDS['ETH/USD'].address.toLowerCase()}|${G.SEL.latestRoundData}`]);
  r = await run(fx2, { provenance: 'live' }); assert.strictEqual(r.ok, false); assert.ok(r.reasons.some((x) => x.startsWith('unreadable:ETH/USD')));
});

test('a call that returns empty data ("0x", e.g. no contract at the address) fails closed', async () => {
  const r = await G.check(async () => '0x', { nowSec: base().nowSec, provenance: 'live' });
  assert.strictEqual(r.ok, false); assert.ok(codes(r).includes('unreadable'));
});

test('thresholds can be tightened by the caller', async () => {
  const r = await run(base(), { thresholds: { maxDivergenceBps: 0.1 } }); assert.ok(has(r, 'divergence'));
});

test('observe encoding and signed decoding round-trip', () => {
  const data = G.encodeObserve([1800, 0]);
  assert.strictEqual(data, G.SEL.observe + G.pad(32) + G.pad(2) + G.pad(1800) + G.pad(0));
  assert.deepStrictEqual(G.decodeObserve(encObserve([-21670084491631n, 5n])), [-21670084491631n, 5n]);
});

test('check() refuses to run without a call function', async () => {
  await assert.rejects(() => G.check(null), /call\(to, data\) is required/);
});

// ── enforce(): the trade-decision hook in lib/live.cjs snapshot() ─────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const blockOf = (fx) => ({ number: 123456789, timestamp: fx.nowSec });

test('enforce: on Arbitrum One the gate runs as live at the scan block and passes on good prices', async () => {
  const fx = base(); const call = fixtureCall(fx);
  const r = await G.enforce({ call, block: blockOf(fx), aaveEthUsd: 1688.1 });
  assert.strictEqual(r.ok, true, r.reasons.join(' | ')); assert.strictEqual(r.provenance, 'live'); assert.strictEqual(r.nowSec, fx.nowSec, 'judged at the block time');
  assert.strictEqual(r.blockNumber, 123456789); assert.ok(r.aaveDivergenceBps < 5);
  assert.ok(call.calls.length >= 8, 'every source was read');
});

test('enforce: a failing gate throws (blocks the trade decision), it does not just report', async () => {
  const fx = base(); fx.nowSec += 86400; // feeds frozen for a day
  await assert.rejects(G.enforce({ call: fixtureCall(fx), block: blockOf(fx) }), (e) => e.code === 'PRICE_GATE' && /stale:ETH\/USD/.test(e.message) && e.gate.ok === false);
  const fx2 = base(); fx2.sequencer.answer = 1n;
  await assert.rejects(G.enforce({ call: fixtureCall(fx2), block: blockOf(fx2) }), /sequencer-down/);
  const fx3 = base(); fx3.fail = new Set([G.TWAP_POOL.address.toLowerCase()]);
  await assert.rejects(G.enforce({ call: fixtureCall(fx3), block: blockOf(fx3) }), /twap-unavailable/);
});

test('enforce: the Aave oracle price the engine trades on must agree with Chainlink ETH/USD within 100 bps', async () => {
  const fx = base();
  await assert.rejects(G.enforce({ call: fixtureCall(fx), block: blockOf(fx), aaveEthUsd: 1687.97 * 1.02 }), /aave-divergence/);
  const ok = await G.enforce({ call: fixtureCall(fx), block: blockOf(fx), aaveEthUsd: 1687.97 * 1.005 });
  assert.strictEqual(ok.ok, true);
});

// getCode stand-in: what eth_getCode answers at the scan block, and every (address, block) it was asked
const codeAt = (code) => { const f = async (address, blockNumber) => { f.calls.push([address, blockNumber]); if (code instanceof Error) throw code; return code; }; f.calls = []; return f; };
const FEED_CODE = '0x608060405234801561001057600080fd5b50'; // any non-empty code: the feed is deployed

test('enforce: override set + no Chainlink feed code at the block = local test chain (simulated, no throw, no reads)', async () => {
  const call = fixtureCall(base()); const getCode = codeAt('0x');
  const r = await G.enforce({ call, getCode, block: blockOf(base()), addressOverride: true });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.provenance, 'simulated'); assert.strictEqual(r.testChain, true); assert.strictEqual(call.calls.length, 0);
  assert.deepStrictEqual(getCode.calls, [[G.FEEDS['ETH/USD'].address, 123456789]], 'the real ETH/USD feed, read at the scan block');
  await assert.rejects(G.enforce({ block: blockOf(base()) }), /call and the scan block are required/);
});

test('enforce: override set + the feed has code = the full gate, failing closed (an env setting cannot switch it off)', async () => {
  const fx = base(); fx.nowSec += 86400; // feeds frozen for a day
  await assert.rejects(G.enforce({ call: fixtureCall(fx), getCode: codeAt(FEED_CODE), block: blockOf(fx), addressOverride: true }), (e) => e.code === 'PRICE_GATE' && /stale:ETH\/USD/.test(e.message) && e.gate.provenance === 'live');
  const ok = await G.enforce({ call: fixtureCall(base()), getCode: codeAt(FEED_CODE), block: blockOf(base()), addressOverride: true, aaveEthUsd: 1688.1 });
  assert.strictEqual(ok.ok, true); assert.strictEqual(ok.provenance, 'live'); assert.strictEqual(ok.testChain, undefined);
  // no proof of absence is never a test chain: a failed read, a missing getCode, an odd answer
  await assert.rejects(G.enforce({ call: fixtureCall(base()), getCode: codeAt(new Error('node down')), block: blockOf(base()), addressOverride: true }), /node down/);
  await assert.rejects(G.enforce({ call: fixtureCall(base()), block: blockOf(base()), addressOverride: true }), /getCode is required when the Aave pool or WETH is overridden/);
  for (const odd of [null, undefined, '', '0x0', 42]) {
    const fz = base(); fz.nowSec += 86400;
    await assert.rejects(G.enforce({ call: fixtureCall(fz), getCode: codeAt(odd), block: blockOf(fz), addressOverride: true }), (e) => e.code === 'PRICE_GATE', `getCode answer ${String(odd)} runs the gate`);
  }
});

test('enforce: the Aave price may be a promise; the gate\'s 8 reads are queued before it is awaited', async () => {
  const fx = base(); const call = fixtureCall(fx);
  let release; const later = new Promise((r) => { release = r; });
  const p = G.enforce({ call, block: blockOf(fx), aaveEthUsd: later });
  assert.strictEqual(call.calls.length, 8, 'every gate read was issued synchronously, before enforce awaited anything');
  release(1687.97 * 1.03);
  await assert.rejects(p, (e) => e.code === 'PRICE_GATE' && /aave-divergence/.test(e.message));
  for (const bad of [0, -1, NaN]) await assert.rejects(G.enforce({ call: fixtureCall(base()), block: blockOf(base()), aaveEthUsd: bad }), /aave-divergence/, `Aave price ${bad}`);
});

// ── the hook: lib/live.cjs snapshot() on a stand-in node ─────────────────────────────────────────────────────────────
const os = require('os');
const WETH_MAINNET = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1';
const ORACLE = '0x00000000000000000000000000000000000000a0';
/** a fresh copy of lib/live.cjs with these env settings (it reads them at load), and restores the env afterwards */
function liveWith(env) {
  const keys = ['CHRONOS_WETH', 'CHRONOS_AAVE_POOL', 'CHRONOS_MORPHO', 'CHRONOS_UNI_V4', 'CHRONOS_DATA_DIR'];
  const was = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, { CHRONOS_MORPHO: 'off', CHRONOS_UNI_V4: 'off', CHRONOS_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-lpg-')) });
  delete process.env.CHRONOS_WETH; delete process.env.CHRONOS_AAVE_POOL;
  Object.assign(process.env, env);
  delete require.cache[require.resolve('../lib/live.cjs')];
  try { return require('../lib/live.cjs'); } finally {
    for (const k of keys) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; }
    delete require.cache[require.resolve('../lib/live.cjs')];
  }
}
const scanState = (node, weth) => ({ provider: node, multicall: true, markets: [], v2Fees: {}, balancer: null, tokenInfo: new Map(), aave: { oracle: { target: ORACLE }, premiumBps: 5 },
  assets: [{ address: weth, decimals: 18, price8: 0n, flashEnabled: false }] });

test('snapshot on mainnet addresses: the gate runs live at the scan block, inside the oracle\'s Multicall3 eth_call, and its result reaches the scan', async () => {
  const L = liveWith({}); const fx = base();
  assert.strictEqual(L.addressOverride(), false);
  const node = standInNode(fx, { oracle: ORACLE, prices: { [WETH_MAINNET]: 168810000000n } });
  const d = await L.snapshot({}, scanState(node, WETH_MAINNET), node);
  assert.strictEqual(d.priceGate.ok, true, d.priceGate.reasons.join(' | ')); assert.strictEqual(d.priceGate.provenance, 'live');
  assert.strictEqual(d.priceGate.blockNumber, 123456789); assert.strictEqual(d.priceGate.nowSec, fx.nowSec, 'judged at the block time');
  assert.ok(d.priceGate.aaveDivergenceBps < 5, 'the Aave WETH price was compared');
  assert.strictEqual(node.gate.calls.length, 8, 'the gate read 8 values');
  assert.strictEqual(node.log.calls.length, 1, `one eth_call for the oracle and the gate together (${JSON.stringify(node.log.calls)})`);
  assert.strictEqual(node.log.subcalls, 9, '1 oracle read + 8 gate reads in that one Multicall3 call');
  assert.ok(node.log.calls.every((c) => c.blockTag === 123456789), 'every read pinned to the scan block');
  assert.deepStrictEqual(node.log.codes, [], 'no eth_getCode on mainnet addresses: the gate adds no request of its own');
});

test('snapshot fails closed: stale feeds, a sequencer outage or an Aave price off Chainlink throw PRICE_GATE, so no scan runs on them', async () => {
  const L = liveWith({});
  const fx = base(); fx.nowSec += 86400; // feeds frozen for a day
  let node = standInNode(fx, { oracle: ORACLE, prices: { [WETH_MAINNET]: 168797000000n } });
  await assert.rejects(L.snapshot({}, scanState(node, WETH_MAINNET), node), (e) => e.code === 'PRICE_GATE' && /stale:ETH\/USD/.test(e.message));
  const fx2 = base(); fx2.sequencer.answer = 1n;
  node = standInNode(fx2, { oracle: ORACLE, prices: { [WETH_MAINNET]: 168797000000n } });
  await assert.rejects(L.snapshot({}, scanState(node, WETH_MAINNET), node), (e) => e.code === 'PRICE_GATE' && /sequencer-down/.test(e.message));
  node = standInNode(base(), { oracle: ORACLE, prices: { [WETH_MAINNET]: 172200000000n } }); // Aave 2% above Chainlink
  await assert.rejects(L.snapshot({}, scanState(node, WETH_MAINNET), node), (e) => e.code === 'PRICE_GATE' && /aave-divergence/.test(e.message));
  // the WETH oracle check still comes first, with its own message
  node = standInNode(base(), { oracle: ORACLE, prices: { [WETH_MAINNET]: 0n } });
  await assert.rejects(L.snapshot({}, scanState(node, WETH_MAINNET), node), /no oracle price for WETH/);
});

test('2.10.2 port: a failed Aave oracle read is retried once at the same block, and a read that fails twice is "could not be read", not "no price"', async () => {
  const L = liveWith({});
  // one failed read, then a good one: the scan goes on, with the price read at this block
  let node = standInNode(base(), { oracle: ORACLE, prices: { [WETH_MAINNET]: 168810000000n }, failReads: { [WETH_MAINNET]: 1 } });
  const d = await L.snapshot({}, scanState(node, WETH_MAINNET), node);
  assert.strictEqual(d.priceGate.ok, true, d.priceGate.reasons.join(' | '));
  assert.ok(d.priceGate.aaveDivergenceBps < 5, 'the retried Aave WETH price was compared with Chainlink');
  assert.strictEqual(node.log.oracleReads, 2, 'exactly one retry');
  assert.ok(node.log.calls.every((c) => c.blockTag === 123456789), 'the retry is pinned to the same scan block');
  // two failures: fail closed, and the message names an unread oracle, not a missing price
  node = standInNode(base(), { oracle: ORACLE, prices: { [WETH_MAINNET]: 168810000000n }, failReads: { [WETH_MAINNET]: 2 } });
  await assert.rejects(L.snapshot({}, scanState(node, WETH_MAINNET), node), (e) => /could not be read for WETH/.test(e.message) && /failed twice/.test(e.message) && !/no oracle price/.test(e.message));
  assert.strictEqual(node.log.oracleReads, 2, 'two reads, no third');
  // a good read is not repeated
  node = standInNode(base(), { oracle: ORACLE, prices: { [WETH_MAINNET]: 168810000000n } });
  await L.snapshot({}, scanState(node, WETH_MAINNET), node);
  assert.strictEqual(node.log.oracleReads, 1, 'no retry after a good read');
});

test('snapshot with an address override: simulated only when the real feed has no code at the scan block; with feed code the full gate runs', async () => {
  const W = '0x00000000000000000000000000000000000000e1';
  const L = liveWith({ CHRONOS_WETH: W });
  assert.strictEqual(L.addressOverride(), true);
  let node = standInNode(base(), { oracle: ORACLE, prices: { [W]: 200000000000n }, code: '0x' });
  const d = await L.snapshot({}, scanState(node, W), node);
  assert.strictEqual(d.priceGate.provenance, 'simulated'); assert.strictEqual(d.priceGate.ok, false); assert.strictEqual(d.priceGate.testChain, true);
  assert.deepStrictEqual(node.log.codes, [[G.FEEDS['ETH/USD'].address, 123456789]], 'eth_getCode for the real ETH/USD feed, on the scan node, at the scan block');
  assert.strictEqual(node.gate.calls.length, 0, 'nothing read from the feeds on a test chain');
  const fx = base(); fx.nowSec += 86400;
  node = standInNode(fx, { oracle: ORACLE, prices: { [W]: 168797000000n }, code: '0x6080' });
  await assert.rejects(L.snapshot({}, scanState(node, W), node), (e) => e.code === 'PRICE_GATE' && e.gate.provenance === 'live', 'the feed is deployed: an override cannot switch the gate off');
  node = standInNode(base(), { oracle: ORACLE, prices: { [W]: 168797000000n }, code: new Error('node down') });
  await assert.rejects(L.snapshot({}, scanState(node, W), node), /node down/, 'no proof of absence is never a test chain');
  const L2 = liveWith({ CHRONOS_AAVE_POOL: '0x00000000000000000000000000000000000000a1' });
  assert.strictEqual(L2.addressOverride(), true, 'an Aave pool override counts too');
});

test('gateCall: a reverted batched read is a failure, never an empty pass; gateCode reads at the scan block', async () => {
  const L = liveWith({});
  await assert.rejects(L.gateCall({ call: async () => ({ ok: false, data: '0x' }) })('0x01', '0x'), /eth_call reverted/);
  assert.strictEqual(await L.gateCall({ call: async () => ({ ok: true, data: '0xab' }) })('0x01', '0x'), '0xab');
  const seen = []; await L.gateCode({ send: async (m, p) => { seen.push([m, ...p]); return '0x'; } }, { number: 300 })('0xfeed');
  assert.deepStrictEqual(seen, [['eth_getCode', '0xfeed', '0x12c']], 'a plain eth_getCode request at the scan block (hex quantity)');
});

test('chronos verify-real live-price-gate: passes on good prices read at one block, fails naming each gate reason', async () => {
  const RC = require('../lib/realcheck.cjs'); const C = require('../lib/chain.cjs');
  const aave = { pool: C.AAVE_POOL, provider: '0x00000000000000000000000000000000000000a2' };
  const ctx = (node) => ({ get: () => undefined, extra: {}, provider: async () => node });
  let node = standInNode(base(), { oracle: ORACLE, prices: { [WETH_MAINNET]: 168810000000n }, code: '0x6080', aave });
  let r = await RC.CHECKS['live-price-gate'].run(ctx(node));
  assert.strictEqual(r.status, RC.PASS, r.detail); assert.match(r.detail, /^block 123456789 · ETH \$1687\.97 \(109s old\)/);
  assert.ok(node.log.calls.every((c) => c.blockTag === 123456789), 'every read pinned to one block');
  const fx = base(); fx.nowSec += 86400;
  node = standInNode(fx, { oracle: ORACLE, prices: { [WETH_MAINNET]: 168797000000n }, code: '0x6080', aave });
  r = await RC.CHECKS['live-price-gate'].run(ctx(node));
  assert.strictEqual(r.status, RC.FAIL); assert.match(r.detail, /stale:ETH\/USD/);
  node = standInNode(base(), { oracle: ORACLE, prices: { [WETH_MAINNET]: 172200000000n }, code: '0x6080', aave });
  r = await RC.CHECKS['live-price-gate'].run(ctx(node));
  assert.strictEqual(r.status, RC.FAIL); assert.match(r.detail, /aave-divergence/);
});
