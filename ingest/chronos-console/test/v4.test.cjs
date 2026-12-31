// PURPOSE: V4.test module or file in chronos-console.
'use strict';
// Uniswap V4 encoding, state reads and the quote. The seven ids were taken from the PoolManager's own Swap logs on
// Arbitrum One and are reproduced here from their keys: if the sort order, the fee width or the tick-spacing field ever
// changes, these fail and the registry stops pointing at pools that do not exist. The slot test pins the bug that made
// this module report zero liquidity on 2026-12-07: the offset is added to the hashed base, it is never hashed into it.
const test = require('node:test');
const assert = require('node:assert');
const V4 = require('../lib/v4.cjs');
const venues = require('../lib/venues.cjs');

const ZERO = '0x0000000000000000000000000000000000000000';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const USDT0 = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9';
const ARB = '0x912CE59144191C1204E64559FE8253a0e49E6548';
const ETH = ZERO;

const PROVEN = [
  { id: '0x19235486bda85a935bed1024abfc40ed02cd3fb14b43ced1f644b74c9398451a', c0: ETH, c1: USDC, fee: 100, ts: 1 },
  { id: '0x864abca0a6202dba5b8868772308da953ff125b0f95015adbf89aaf579e903a8', c0: ETH, c1: USDC, fee: 500, ts: 10 },
  { id: '0x03df2300e83353309c1069ae3ea89c31b361a009f9c36a1de5c8f0afcc45bde8', c0: ETH, c1: USDC, fee: 3000, ts: 60 },
  { id: '0xec71296a7e90eab1c659c93b5ed332747396f7d73ac5fec8c5559755ebdc63d4', c0: ETH, c1: USDC, fee: 10000, ts: 200 },
  { id: '0xfc7b3ad139daaf1e9c3637ed921c154d1b04286f8a82b805a6c352da57028653', c0: WETH, c1: USDC, fee: 500, ts: 10 },
  { id: '0xe88bba0ec2fc9091d68344b32b504abcc59f0aa9e1ae2ef048b69bc7ec3f4df8', c0: ETH, c1: USDT0, fee: 500, ts: 10 },
  { id: '0xb37da7d5beb04539b6c497a15794748fc0ce1da7afc61133e3253eff76229ae5', c0: ETH, c1: ARB, fee: 500, ts: 10 },
];

const cfg = venues.load ? venues.load() : require('../venues.json');
const POOL = PROVEN[1];                                     // ETH/USDC 0.05%, the pool this was measured on
const SQRT = 3046454692670402364552169n;                     // StateView.getSlot0 at block 531096243
const LIQ = 18524092633894279n;                              // StateView.getLiquidity, and its Swap log

test('each id proven on chain is reproduced from its key', () => {
  for (const p of PROVEN) {
    assert.strictEqual(V4.poolId({ currency0: p.c0, currency1: p.c1, fee: p.fee, tickSpacing: p.ts }), p.id, `${p.fee}/${p.ts}`);
    assert.strictEqual(V4.poolId({ currency0: p.c1, currency1: p.c0, fee: p.fee, tickSpacing: p.ts }), p.id, `reverse order ${p.fee}/${p.ts}`);
  }
});

test('the registry entry agrees with the encoding and says what it can do', () => {
  const v = (cfg.venues || cfg).find((x) => x.id === 'uniswap_v4');
  assert.ok(v, 'uniswap_v4 is in venues.json');
  assert.strictEqual(v.kind, 'v4');
  // 3.1.0 sends the leg (proved by contracts/forktest/ChronosFlashArbV3Fork.t.sol against a real fork), and the
  // console only approves it when the deployed contract answers version() 3.x with V4() == this manager.
  assert.strictEqual(v.executable, true, 'ChronosFlashArbV3 sends a V4 leg');
  assert.strictEqual(v.quotable, true, 'and it can be quoted and sized');
  assert.ok(v.poolManager, 'the registry names the PoolManager the leg unlocks');
  assert.ok(v.pools.length >= 7);
  for (const pl of v.pools) {
    const id = V4.poolId({ currency0: pl.coins[0], currency1: pl.coins[1], fee: pl.fee, tickSpacing: pl.tickSpacing, hooks: pl.hooks || ZERO });
    assert.strictEqual(id, pl.poolId, pl.name);
  }
});

test('state words are base + offset, never keccak(id, 6 + offset)', () => {
  const { ethers } = require('ethers');
  const coder = ethers.AbiCoder.defaultAbiCoder();
  const base = BigInt(ethers.keccak256(coder.encode(['bytes32', 'uint256'], [POOL.id, 6n])));
  assert.strictEqual(V4.slotOf(POOL.id), '0x' + base.toString(16).padStart(64, '0'), 'slot0 is the base');
  assert.strictEqual(V4.slotOf(POOL.id, V4.LIQUIDITY_OFFSET), '0x' + (base + 3n).toString(16).padStart(64, '0'), 'liquidity is base + 3');
  // the wrong derivation, the one that reported zero liquidity on 2026-12-07
  const wrong = '0x' + BigInt(ethers.keccak256(coder.encode(['bytes32', 'uint256'], [POOL.id, 9n]))).toString(16).padStart(64, '0');
  assert.notStrictEqual(V4.slotOf(POOL.id, 3n), wrong, 'base + 3 is not keccak(id, 9)');
  assert.throws(() => V4.slotOf('0x1234'));
});

test('slot0 and liquidity decode as the manager packs them', () => {
  const word = '0x0000000001f407d07dfce5d40000000000000000000285e78fbe64b4dd23f59b';
  const s = V4.decodeSlot0(word);
  assert.strictEqual(s.lpFee, 500);
  assert.ok(s.tick < -203000 && s.tick > -204000, `negative int24, got ${s.tick}`);
  const price = V4.priceFromSqrt(s.sqrtPriceX96, 18, 6);
  assert.ok(price > 1000 && price < 2500, `implied USD per ETH, got ${price}`);
  assert.ok(V4.decodeSlot0(0xffffffn << 160n).tick < 0);
  // liquidity is a uint128 in the low half
  assert.strictEqual(V4.decodeLiquidity('0x' + '00'.repeat(16) + 'f'.repeat(32)), (1n << 128n) - 1n);
  assert.strictEqual(V4.decodeLiquidity(LIQ), LIQ);
});

test('the marginal rate is the pool price less its fee, never a size', () => {
  assert.strictEqual(V4.rateAfterFee(1000, 500), 1000 * (1 - 500 / 1e6));
  assert.strictEqual(V4.rateAfterFee(1000, 0), 1000);
  assert.strictEqual(V4.rateAfterFee(0, 500), null);
});

test('swap limits are inside the tick-math bounds, and the right way round', () => {
  assert.ok(V4.swapLimit(true) > V4.MIN_SQRT_PRICE && V4.swapLimit(true) < V4.MAX_SQRT_PRICE);
  assert.ok(V4.swapLimit(false) < V4.MAX_SQRT_PRICE);
  assert.ok(V4.swapLimit(true) < V4.swapLimit(false));
});

test('a quote is size-dependent, conservative, and refuses an empty pool', () => {
  const oneUsdc = 10n ** 6n;   // $1 of USDC in, ETH out (token1 in: oneForZero)
  const q1 = V4.quoteExactIn({ amountIn: oneUsdc, sqrtPriceX96: SQRT, liquidity: LIQ, lpFeePips: 500, zeroForOne: false });
  assert.ok(q1 && q1.amountOut > 0n, 'a $1 quote answers');
  assert.strictEqual(q1.crossed, false);
  // the margin is applied: the published number is 0.15% under the raw math, never over it
  assert.ok(q1.amountOut < q1.amountOutRaw);
  assert.strictEqual(q1.amountOut, (q1.amountOutRaw * 9985n) / 10000n);
  assert.strictEqual(q1.marginBps, V4.MARGIN_BPS);
  // size costs price: $10 for the same $1 gives less than ten times
  const q10 = V4.quoteExactIn({ amountIn: 10n * oneUsdc, sqrtPriceX96: SQRT, liquidity: LIQ, lpFeePips: 500, zeroForOne: false });
  assert.ok(q10.amountOut < q1.amountOut * 10n, 'ten times the size pays less than ten times the output');
  // a pool with no liquidity is not quoted rather than quoted at infinity
  assert.strictEqual(V4.quoteExactIn({ amountIn: oneUsdc, sqrtPriceX96: SQRT, liquidity: 0n, lpFeePips: 500, zeroForOne: false }), null);
  assert.strictEqual(V4.quoteExactIn({ amountIn: 0n, sqrtPriceX96: SQRT, liquidity: LIQ, lpFeePips: 500, zeroForOne: false }), null);
  // and both directions answer, one giving token0 per token1 and the other the reverse
  const back = V4.quoteExactIn({ amountIn: 10n ** 15n, sqrtPriceX96: SQRT, liquidity: LIQ, lpFeePips: 500, zeroForOne: true });
  assert.ok(back && back.amountOut > 0n);
});

test('readPool returns slot0 and liquidity from two slots, and null for a pool with no price', async () => {
  const words = {
    [V4.slotOf(POOL.id)]: '0x0000000001f407d07dfce5d40000000000000000000285e78fbe64b4dd23f59b',
    [V4.slotOf(POOL.id, V4.LIQUIDITY_OFFSET)]: '0x' + LIQ.toString(16).padStart(64, '0'),
  };
  const seen = [];
  const call = async (to, data) => {
    const slot = '0x' + data.slice(10);
    seen.push(slot);
    return { ok: true, data: words[slot] || '0x' + '0'.repeat(64) };
  };
  const pool = await V4.readPool(call, '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32', POOL.id);
  assert.strictEqual(seen.length, 2, 'slot0 and liquidity');
  assert.ok(seen.includes(V4.slotOf(POOL.id)) && seen.includes(V4.slotOf(POOL.id, V4.LIQUIDITY_OFFSET)));
  assert.strictEqual(pool.lpFee, 500);
  assert.strictEqual(pool.liquidity, LIQ, 'depth is read, not guessed');
  assert.strictEqual(await V4.readPool(async () => ({ ok: true, data: '0x' + '0'.repeat(64) }), '0x0', POOL.id), null);
  assert.strictEqual(await V4.readPool(async () => ({ ok: false, data: '0x' }), '0x0', POOL.id), null);
});

test('the quoter path is kept and returns null instead of throwing when it does not answer', async () => {
  const key = { currency0: ETH, currency1: USDC, fee: 500, tickSpacing: 10 };
  // an empty account gets an empty revert from the real quoter: that has to be a null, not an exception
  assert.strictEqual(await V4.quoteWithQuoter(async () => ({ ok: false, data: '0x' }), '0x8928074CA1b241D8Ec02815881c1Af11E8bC5219', key, true, 10n ** 15n), null);
  // and a real answer is decoded
  const answer = '0x' + (1234n).toString(16).padStart(64, '0') + (0n).toString(16).padStart(64, '0');
  assert.strictEqual(await V4.quoteWithQuoter(async () => ({ ok: true, data: answer }), '0x8928074CA1b241D8Ec02815881c1Af11E8bC5219', key, true, 10n ** 15n), 1234n);
});
