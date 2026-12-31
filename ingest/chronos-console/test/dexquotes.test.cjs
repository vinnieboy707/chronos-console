// PURPOSE: Dexquotes.test module or file in chronos-console.
'use strict';
// The engine's exact DEX quotes (lib/chain.cjs makeQuoter through lib/batch.cjs's Batcher) held against raw eth_call
// replies recorded on Arbitrum One (test/fixtures/dexquotes-arbitrum-42161-2026-11-27.json, the dex-quotes patch).
// The recording answers only the calldata that was really sent, so the engine's QuoterV2 and Router02 calls must be
// byte-identical to it, to the venues.json quoter and router, for every quote to come back. The real counterpart is
// test/dexquotes.real.test.cjs (same calldata, live node, ARB_RPC_URL) and chronos verify-real (real-quote, venues-real).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ethers } = require('ethers');
const C = require('../lib/chain.cjs');
const { Batcher, MULTICALL3 } = require('../lib/batch.cjs');
const { FX, T, recordedProvider, decodeAggregate3Calldata, venue, marketOf, legOf } = require('./dexquotes-helpers.cjs');

const S = FX.sameBlock.entries;
// read straight off word 0 of each recorded reply (not through the engine's decoder)
const EXPECT = {
  'uniswap_v3.500.sell1WETH': 1689251944n, // USDC (6 dp)
  'uniswap_v3.500.buy1689USDC': 998776947917985262n, // WETH (18 dp)
  'uniswap_v3.3000.sell1WETH': 1681540724n,
  'uniswap_v3.3000.buy1689USDC': 997849909214223448n,
  'sushi_v3.500.sell1WETH': 1685386717n,
  'sushi_v3.500.buy1689USDC': 996528495153609207n,
  'q.uniswap_v2.v2.WETH>USDC.1e18': 1562421301n,
  'q.uniswap_v2.v2.USDC>WETH.3000e6': 1558960695988413196n,
  'q.sushi_v2.v2.WETH>USDC.1e18': 1254845872n,
  'q.sushi_v2.v2.USDC>WETH.3000e6': 1102652799336040757n,
};
const PIN = 412345678; // any fixed block: the point is that every call carries the same one

/** a batcher that logs what the quoter sends and answers from the recording (the Batcher's { ok, data } contract) */
function loggingBatcher(rec, sent) {
  return { call: async (to, data) => { sent.push({ to, data }); try { return { ok: true, data: await rec.call({ to, data, blockTag: PIN }) }; } catch (_) { return { ok: false, data: '0x' }; } } };
}

test('the engine sends QuoterV2 and Router02 calldata byte-identical to what was sent on Arbitrum One, to the venues.json contracts', async () => {
  const rec = recordedProvider(); const sent = [];
  const quote = C.makeQuoter({}, { n: 0, fail: 0 }, loggingBatcher(rec, sent));
  for (const e of [...S, ...FX.v2.entries]) {
    sent.length = 0;
    const l = legOf(e);
    await quote(marketOf(e), l.tokenIn, l.tokenOut, l.amountIn);
    assert.equal(sent.length, 1, `${e.label}: one call per quote`);
    assert.equal(sent[0].to.toLowerCase(), e.to.toLowerCase(), `${e.label}: the venues.json contract`);
    assert.equal(sent[0].data.toLowerCase(), e.data.toLowerCase(), `${e.label}: the recorded calldata`);
  }
  assert.deepEqual(rec.misses, []);
});

test('six V3 quotes (Uniswap v3 0.05% and 0.3%, Sushi v3 0.05%, both directions) come back as recorded, in ONE Multicall3 call at one block', async () => {
  const rec = recordedProvider(); const stats = { batches: 0, calls: 0, fallbacks: 0, rpc: 0 };
  const counter = { n: 0, fail: 0 };
  const quote = C.makeQuoter(rec, counter, new Batcher(rec, { blockTag: PIN, stats }));
  const outs = await Promise.all(S.map((e) => { const l = legOf(e); return quote(marketOf(e), l.tokenIn, l.tokenOut, l.amountIn); }));
  assert.deepEqual(outs, S.map((e) => EXPECT[e.label]));
  assert.deepEqual(rec.misses, [], 'every sub-call had a recorded answer');
  assert.equal(rec.posts, 1, 'one eth_call for all six quotes'); assert.equal(stats.fallbacks, 0);
  assert.deepEqual(rec.blockTags, [PIN], 'pinned to the scan block');
  assert.deepEqual(counter, { n: 6, fail: 0 });
});

test('Uniswap v2 and Sushi v2 quotes (getAmountsOut on the venues.json routers) come back as recorded, both directions', async () => {
  const rec = recordedProvider(); const counter = { n: 0, fail: 0 };
  const quote = C.makeQuoter(rec, counter, new Batcher(rec, { blockTag: PIN }));
  for (const e of FX.v2.entries) {
    const l = legOf(e);
    assert.equal(await quote(marketOf(e), l.tokenIn, l.tokenOut, l.amountIn), EXPECT[e.label], e.label);
  }
  assert.deepEqual(rec.misses, []); assert.deepEqual(counter, { n: 4, fail: 0 });
});

test('the Batcher encodes the recorded Multicall3 call byte for byte, and reads the recorded reply', async () => {
  const A = FX.sameBlock.aggregate3; const rec = recordedProvider();
  assert.equal(MULTICALL3.toLowerCase(), A.to.toLowerCase(), 'the same Multicall3');
  const b = new Batcher(rec, { blockTag: PIN, size: 100 });
  const calls = [...S.map((e) => ({ target: e.to, data: e.data })), { target: MULTICALL3, data: new ethers.Interface(['function getBlockNumber() view returns (uint256)']).getFunction('getBlockNumber').selector }];
  const res = await Promise.all(calls.map((c) => b.call(ethers.getAddress(c.target), c.data)));
  assert.equal(rec.posts, 1); assert.deepEqual(rec.misses, []);
  assert.ok(res.every((r) => r.ok), 'every sub-call succeeded');
  assert.equal(BigInt(res[6].data), BigInt(FX.sameBlock.l1Block), 'Multicall3.getBlockNumber (the L1 block on Arbitrum)');
  assert.equal(decodeAggregate3Calldata(A.data).length, 7);
  // what the Batcher sent IS the recorded calldata (a whole-call hit, not a sub-call reassembly)
  const sentMatches = new Batcher({ call: async ({ data }) => { assert.equal(data.toLowerCase(), A.data.toLowerCase()); return A.result; } }, { blockTag: PIN });
  const again = await Promise.all(calls.map((c) => sentMatches.call(ethers.getAddress(c.target), c.data)));
  assert.ok(again.every((r) => r.ok));
});

test('a recorded revert (Sushi v3 WETH/WBTC 0.05%: Error("SPL")) is no quote and a counted failure, batched or call by call', async () => {
  const e = FX.reverted[0]; const l = legOf(e);
  assert.equal(e.success, false);
  for (const multicall of [true, false]) {
    const rec = recordedProvider(); const counter = { n: 0, fail: 0 };
    const quote = C.makeQuoter(rec, counter, new Batcher(rec, { blockTag: PIN, multicall }));
    assert.equal(await quote(marketOf(e), l.tokenIn, l.tokenOut, l.amountIn), null, `multicall ${multicall}`);
    assert.deepEqual(counter, { n: 1, fail: 1 }); assert.deepEqual(rec.misses, []);
  }
});

test('venues.json pairs each recorded quoter and router with the factory it answers on chain (factory())', () => {
  const pairs = [['uniswap_v3', 'quoter'], ['sushi_v3', 'quoter'], ['uniswap_v2', 'router'], ['sushi_v2', 'router'], ['sushi_v3', 'router']];
  const iface = new ethers.Interface(['function factory() view returns (address)']);
  for (const [id, role] of pairs) {
    const v = venue(id);
    const e = FX.factories.find((x) => x.to.toLowerCase() === v[role].toLowerCase());
    assert.ok(e, `${id} ${role} ${v[role]} is in the recording`);
    assert.equal(e.data, iface.getFunction('factory').selector);
    assert.equal(iface.decodeFunctionResult('factory', e.result)[0].toLowerCase(), v.factory.toLowerCase(), `${id} ${role}`);
  }
});

test('a V3 or V2 answer of zero output is no quote, never a number', async () => {
  const word = (n) => BigInt(n).toString(16).padStart(64, '0');
  const zero = (data) => ({ call: async () => ({ ok: true, data }) });
  const v3 = marketOf(S[0]); const v2 = marketOf(FX.v2.entries[0]);
  assert.equal(await C.makeQuoter({}, { n: 0, fail: 0 }, zero('0x' + word(0) + word(1n << 96n) + word(1) + word(90000)))(v3, T.WETH, T.USDC, 10n ** 18n), null);
  assert.equal(await C.makeQuoter({}, { n: 0, fail: 0 }, zero('0x' + word(0x20) + word(2) + word(10n ** 18n) + word(0)))(v2, T.WETH, T.USDC, 10n ** 18n), null);
});
