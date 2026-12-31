// PURPOSE: Dexquotes.real.test module or file in chronos-console.
'use strict';
// Real counterpart of test/dexquotes.test.cjs: the engine's quoter (lib/chain.cjs makeQuoter through lib/batch.cjs)
// on the same venues.json contracts and the same calldata, against a live Arbitrum One node, every call pinned to one
// block. Runs only when ARB_RPC_URL is set and skips otherwise (it never reaches any node without it). Reads only:
// eth_chainId, eth_blockNumber, eth_call. The URL is never printed: every failure message goes through redact().
// Prices move, so live amounts are held to the recording within a band; structure is checked exactly.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ethers } = require('ethers');
const C = require('../lib/chain.cjs');
const { Batcher } = require('../lib/batch.cjs');
const { redact } = require('../lib/safety.cjs');
const { FX, venue, marketOf, legOf } = require('./dexquotes-helpers.cjs');

const URL_ = process.env.ARB_RPC_URL;
const skip = URL_ ? false : 'ARB_RPC_URL not set (live Arbitrum One counterpart of test/dexquotes.test.cjs)';

let live; // one provider and one pinned block for the whole file, like one scan
async function pinned() {
  if (!live) {
    const provider = new ethers.JsonRpcProvider(URL_, 42161, { staticNetwork: ethers.Network.from(42161) });
    assert.equal(Number(BigInt(await provider.send('eth_chainId', []))), 42161, 'ARB_RPC_URL is not Arbitrum One');
    live = { provider, block: await provider.getBlockNumber() };
  }
  return live;
}
const scrubbed = (fn) => async () => { try { await fn(); } catch (e) { const err = new Error(redact(String((e && (e.shortMessage || e.message)) || e))); err.code = e && e.code; throw err; } };
const within = (got, rec, frac) => { const a = Number(got), b = Number(rec); return Math.abs(a - b) <= b * frac; };
test.after(() => { if (live) live.provider.destroy(); });

test('live: venues.json quoters and routers answer factory() with the factory venues.json pairs them with', { skip }, scrubbed(async () => {
  const { provider, block } = await pinned();
  for (const e of FX.factories) {
    const r = await provider.call({ to: e.to, data: e.data, blockTag: block });
    assert.equal(ethers.getAddress('0x' + r.slice(-40)), ethers.getAddress('0x' + e.result.slice(-40)), e.label);
  }
  for (const [id, role] of [['uniswap_v3', 'quoter'], ['sushi_v3', 'quoter'], ['uniswap_v2', 'router'], ['sushi_v2', 'router']]) {
    const r = await provider.call({ to: venue(id)[role], data: FX.factories[0].data, blockTag: block });
    assert.equal(ethers.getAddress('0x' + r.slice(-40)), ethers.getAddress(venue(id).factory), `${id} ${role}`);
  }
}));

test('live: the six recorded V3 quotes through the engine quoter, in one Multicall3 call, each within 25% of the recording', { skip }, scrubbed(async () => {
  const { provider, block } = await pinned();
  const stats = { batches: 0, calls: 0, fallbacks: 0, rpc: 0 }; const counter = { n: 0, fail: 0 };
  const quote = C.makeQuoter(provider, counter, new Batcher(provider, { blockTag: block, stats }));
  const S = FX.sameBlock.entries;
  const outs = await Promise.all(S.map((e) => { const l = legOf(e); return quote(marketOf(e), l.tokenIn, l.tokenOut, l.amountIn); }));
  S.forEach((e, i) => {
    assert.ok(outs[i], `${e.label}: no live quote`);
    assert.ok(within(outs[i], BigInt('0x' + e.result.slice(2, 66)), 0.25), `${e.label}: live ${outs[i]}`);
  });
  assert.equal(stats.rpc, 1, 'one eth_call for six quotes'); assert.equal(counter.fail, 0);
}));

test('live: the recorded V2 quotes (Uniswap v2, Sushi v2) return an output above zero', { skip }, scrubbed(async () => {
  const { provider, block } = await pinned();
  const quote = C.makeQuoter(provider, { n: 0, fail: 0 }, new Batcher(provider, { blockTag: block }));
  for (const e of FX.v2.entries) { const l = legOf(e); const out = await quote(marketOf(e), l.tokenIn, l.tokenOut, l.amountIn); assert.ok(out && out > 0n, e.label); }
}));

test('live: batched and call-by-call quotes are identical at the pinned block', { skip }, scrubbed(async () => {
  const { provider, block } = await pinned();
  const S = FX.sameBlock.entries;
  const run = (multicall) => { const q = C.makeQuoter(provider, { n: 0, fail: 0 }, new Batcher(provider, { blockTag: block, multicall })); return Promise.all(S.map((e) => { const l = legOf(e); return q(marketOf(e), l.tokenIn, l.tokenOut, l.amountIn); })); };
  assert.deepEqual(await run(true), await run(false));
}));

test('live: the recorded no-liquidity pool (Sushi v3 WETH/WBTC 0.05%) is no quote or a positive number, never a throw', { skip }, scrubbed(async () => {
  const { provider, block } = await pinned();
  const e = FX.reverted[0]; const l = legOf(e);
  const out = await C.makeQuoter(provider, { n: 0, fail: 0 }, new Batcher(provider, { blockTag: block }))(marketOf(e), l.tokenIn, l.tokenOut, l.amountIn);
  assert.ok(out === null || out > 0n);
}));
