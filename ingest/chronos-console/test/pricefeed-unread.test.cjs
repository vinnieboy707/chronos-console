'use strict';
// A failed RPC read is not a missing price source (Dec 18: phone H8S8 scans failed with "the oracle names no price
// source" for WETH while the Aave oracle on Arbitrum One names a live Chainlink feed for it). Stand-in: a fake Batcher
// that fails chosen calls. Real counterpart: chronos verify-real price-feeds-live (the Aave oracle on Arbitrum One).
const test = require('node:test');
const assert = require('node:assert');
const { ethers } = require('ethers');
const PF = require('../lib/pricefeed.cjs');

const ORACLE = '0x' + '11'.repeat(20), WETH = '0x' + '22'.repeat(20), FEED = '0x' + '33'.repeat(20);
const NOW = 1_800_000_000;
const sel = (iface, fn) => iface.getFunction(fn).selector;
function fakeBatcher({ failSource = 0, failRound = 0, failAggregator = false, source = FEED } = {}) {
  const n = { source: 0, round: 0 };
  return {
    n,
    async call(to, data) {
      const s = data.slice(0, 10);
      if (to === ORACLE && s === sel(PF.IF.oracle, 'getSourceOfAsset')) {
        n.source++; if (n.source <= failSource) throw new Error('rpc timeout');
        return { ok: true, data: PF.IF.oracle.encodeFunctionResult('getSourceOfAsset', [source]) };
      }
      if (to.toLowerCase() === FEED.toLowerCase() && s === sel(PF.IF.feed, 'latestRoundData')) {
        n.round++; if (n.round <= failRound) return { ok: false, data: '0x' };
        return { ok: true, data: PF.IF.feed.encodeFunctionResult('latestRoundData', [7n, 148761433180n, BigInt(NOW - 60), BigInt(NOW - 60), 7n]) };
      }
      if (to.toLowerCase() === FEED.toLowerCase() && s === sel(PF.IF.feed, 'aggregator')) {
        if (failAggregator) throw new Error('no aggregator');
        return { ok: true, data: PF.IF.feed.encodeFunctionResult('aggregator', [FEED]) };
      }
      return { ok: false, data: '0x' };
    },
  };
}
const run = (b, cache = new Map()) => PF.check({ batcher: b, oracle: ORACLE, assets: [{ address: WETH }], nowSec: NOW, maxAge: 90000, cache });

test('one failed source read is retried and the price is live', async () => {
  const v = (await run(fakeBatcher({ failSource: 1 }))).get(WETH);
  assert.strictEqual(v.ok, true, v.why);
});

test('two failed source reads with no earlier good read: refused as unread, not as "no price source"', async () => {
  const v = (await run(fakeBatcher({ failSource: 2 }))).get(WETH);
  assert.strictEqual(v.ok, false);
  assert.strictEqual(v.kind, 'unread');
  assert.doesNotMatch(v.why, /names no price source/);
});

test('two failed source reads after a good scan: the last good source is used and its round read fresh', async () => {
  const cache = new Map();
  assert.strictEqual((await run(fakeBatcher(), cache)).get(WETH).ok, true);
  const b = fakeBatcher({ failSource: 2 });
  const v = (await run(b, cache)).get(WETH);
  assert.strictEqual(v.ok, true, v.why);
  assert.ok(b.n.round >= 1, 'the round is read again at this block, never reused');
});

test('a zero source is still "the oracle names no price source"', async () => {
  const v = (await run(fakeBatcher({ source: ethers.ZeroAddress }))).get(WETH);
  assert.strictEqual(v.kind, 'none');
  assert.match(v.why, /names no price source/);
});

test('a round read that fails twice is refused as unread for this scan; the next scan prices it again', async () => {
  const cache = new Map();
  assert.strictEqual((await run(fakeBatcher(), cache)).get(WETH).ok, true);
  const v = (await run(fakeBatcher({ failRound: 2 }), cache)).get(WETH);
  assert.strictEqual(v.ok, false); assert.strictEqual(v.kind, 'unread');
  assert.strictEqual((await run(fakeBatcher(), cache)).get(WETH).ok, true);
});

test('a source misjudged as fixed after a failed first resolve is resolved again next scan', async () => {
  const cache = new Map();
  const first = (await run(fakeBatcher({ failRound: 99 }), cache)).get(WETH);
  assert.strictEqual(first.ok, false);
  const v = (await run(fakeBatcher(), cache)).get(WETH);
  assert.strictEqual(v.ok, true, v.why);
});
