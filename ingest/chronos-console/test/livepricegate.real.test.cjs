// PURPOSE: Livepricegate.real.test module or file in chronos-console.
'use strict';
// Real counterpart of test/livepricegate.test.cjs: the live price gate on a live Arbitrum One node, read the way a scan
// reads it (lib/live.cjs gateCall through a lib/batch.cjs Multicall3 batcher pinned to one block) and compared with the
// Aave oracle's WETH price at that same block. Runs only when ARB_RPC_URL is set and skips otherwise (it never reaches
// any node without it, and never reads an RPC from your .env). A skip is NOT a pass. Reads only: eth_chainId,
// eth_getBlockByNumber, eth_call. The URL is never printed: every failure message goes through redact().
const test = require('node:test');
const assert = require('node:assert/strict');
const URL_ = process.env.ARB_RPC_URL;
const skip = URL_ ? false : 'ARB_RPC_URL not set (live Arbitrum One counterpart of test/livepricegate.test.cjs; not run is not a pass)';

test('live Arbitrum One: the price gate passes at one block through the scan\'s Multicall3 batcher, and the Aave WETH price agrees with Chainlink', { skip }, async () => {
  const { ethers } = require('ethers');
  const G = require('../lib/livePriceGate.cjs');
  const C = require('../lib/chain.cjs');
  const { Batcher } = require('../lib/batch.cjs');
  const { redact } = require('../lib/safety.cjs');
  const provider = new ethers.JsonRpcProvider(URL_, 42161, { staticNetwork: ethers.Network.from(42161) });
  try {
    assert.equal(Number(BigInt(await provider.send('eth_chainId', []))), 42161, 'ARB_RPC_URL is not Arbitrum One');
    const block = await provider.getBlock('latest');
    const batcher = new Batcher(provider, { blockTag: block.number, multicall: true });
    // the Aave oracle's WETH price at the same block, resolved from the pool (pool → addresses provider → price oracle)
    const one = async (to, sig, args = []) => { const I = new ethers.Interface([sig]); const fn = I.fragments[0].name; const r = await batcher.call(to, I.encodeFunctionData(fn, args)); assert.ok(r.ok, `${fn} reverted`); return I.decodeFunctionResult(fn, r.data)[0]; };
    const ap = await one(C.AAVE_POOL, 'function ADDRESSES_PROVIDER() view returns (address)');
    const oracle = await one(ap, 'function getPriceOracle() view returns (address)');
    const weth8 = await one(oracle, 'function getAssetPrice(address) view returns (uint256)', ['0x82aF49447D8a07e3bd95BD0d56f35241523fBab1']);
    let r; // the engine's own gateCall (lib/live.cjs), on the same batcher
    try { r = await G.enforce({ call: require('../lib/live.cjs').gateCall(batcher), block, aaveEthUsd: Number(weth8) / 1e8 }); }
    catch (e) { throw new Error(redact(e.gate ? 'gate failed on live data: ' + e.gate.reasons.join(' | ') : String(e.shortMessage || e.message))); }
    console.log(JSON.stringify({ block: block.number, ok: r.ok, ethUsd: r.prices['ETH/USD'].price, ageSec: r.prices['ETH/USD'].ageSec, usdcUsd: r.prices['USDC/USD'].price, twapUsd: r.twap && r.twap.usd, divergenceBps: r.divergenceBps, aaveDivergenceBps: r.aaveDivergenceBps, sequencerUpForSec: r.sequencer && r.sequencer.upForSec }));
    assert.equal(r.ok, true); assert.equal(r.provenance, 'live'); assert.equal(r.blockNumber, block.number);
  } finally { provider.destroy(); }
});
