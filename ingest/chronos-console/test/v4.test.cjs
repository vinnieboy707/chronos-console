'use strict';
// Uniswap V4 encoding and reads. The seven ids below were taken from the PoolManager's own Swap logs on Arbitrum One
// and are reproduced here from their keys: if the sort order, the fee width or the tick-spacing field ever changes,
// these fail and the registry stops pointing at pools that do not exist.
const test = require('node:test');
const assert = require('node:assert');
const V4 = require('../lib/v4.cjs');
const venues = require('../lib/venues.cjs');

const ZERO = '0x0000000000000000000000000000000000000000';
const ETH = ZERO;
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const USDT0 = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9';
const ARB = '0x912CE59144191C1204E64559FE8253a0e49E6548';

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

test('each id proven on chain is reproduced from its key', () => {
  for (const p of PROVEN) {
    assert.strictEqual(V4.poolId({ currency0: p.c0, currency1: p.c1, fee: p.fee, tickSpacing: p.ts }), p.id, `${p.fee}/${p.ts}`);
    // the manager sorts currencies itself, so the order the caller passes must not matter
    assert.strictEqual(V4.poolId({ currency0: p.c1, currency1: p.c0, fee: p.fee, tickSpacing: p.ts }), p.id, `reverse order ${p.fee}/${p.ts}`);
  }
});

test('the registry entry agrees with the encoding, pool by pool', () => {
  const v = (cfg.venues || cfg).find((x) => x.id === 'uniswap_v4');
  assert.ok(v, 'uniswap_v4 is in venues.json');
  assert.strictEqual(v.kind, 'v4');
  assert.strictEqual(v.executable, false, 'no V4 leg can be sent by the deployed contract');
  assert.ok(v.pools.length >= 7);
  for (const pl of v.pools) {
    const id = V4.poolId({ currency0: pl.coins[0], currency1: pl.coins[1], fee: pl.fee, tickSpacing: pl.tickSpacing, hooks: pl.hooks || ZERO });
    assert.strictEqual(id, pl.poolId, pl.name);
  }
});

test('fee and tick spacing are separate, and both are validated', () => {
  const base = { currency0: ETH, currency1: USDC, fee: 500, tickSpacing: 10 };
  assert.notStrictEqual(V4.poolId(base), V4.poolId({ ...base, fee: 3000 }), 'fee changes the id');
  assert.notStrictEqual(V4.poolId(base), V4.poolId({ ...base, tickSpacing: 60 }), 'tick spacing changes the id');
  assert.throws(() => V4.poolId({ ...base, fee: 1e6 }), /fee is in pips/);
  assert.throws(() => V4.poolId({ ...base, fee: 0 }), /fee is in pips/);
  assert.throws(() => V4.poolId({ ...base, tickSpacing: 0 }), /tickSpacing/);
  assert.throws(() => V4.poolId({ currency0: USDC, currency1: USDC, fee: 500, tickSpacing: 10 }), /same token/);
  // a hook is part of the key: a hooked pool is a different pool, which is why it is refused rather than guessed at
  assert.notStrictEqual(V4.poolId(base), V4.poolId({ ...base, hooks: WETH }));
});

test('slot0 packs sqrtPriceX96 | tick | protocolFee | lpFee, as read from the manager', () => {
  // the word extsload returned for ETH/USDC 0.05% (pool 0x864abca…) on 2026-12-07
  const word = '0x0000000001f407d07dfce5d40000000000000000000285e78fbe64b4dd23f59b';
  const s = V4.decodeSlot0(word);
  assert.strictEqual(s.lpFee, 500, 'the pool fee is where the packing says it is');
  assert.ok(s.tick < -203000 && s.tick > -204000, `tick decodes as a negative int24, got ${s.tick}`);
  const price = V4.priceFromSqrt(s.sqrtPriceX96, 18, 6);
  assert.ok(price > 1000 && price < 2500, `implied USD per ETH is plausible, got ${price}`);
  // an int24 above the sign bit has to decode as negative, not as 16 million
  assert.ok(V4.decodeSlot0(0xffffffn << 160n).tick < 0);
});

test('the marginal rate is the pool price less its own fee, and never a size', () => {
  assert.strictEqual(V4.rateAfterFee(1000, 500), 1000 * (1 - 500 / 1e6));
  assert.strictEqual(V4.rateAfterFee(1000, 0), 1000);
  assert.strictEqual(V4.rateAfterFee(0, 500), null);
  assert.strictEqual(V4.rateAfterFee(1000, 1e6), 0);
});

test('readPool reads slot0 and says nothing about depth', async () => {
  const word = '0x0000000001f407d07dfce5d40000000000000000000285e78fbe64b4dd23f59b';
  const seen = [];
  const call = async (to, data) => { seen.push({ to, data }); return { ok: true, data: word }; };
  const pool = await V4.readPool(call, '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32', PROVEN[1].id);
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].to, '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32');
  assert.strictEqual(seen[0].data, V4.EXTSLOAD + V4.slotOf(PROVEN[1].id).slice(2), 'reads keccak256(id, POOLS_SLOT) with extsload');
  assert.strictEqual(pool.lpFee, 500);
  assert.strictEqual(pool.depthKnown, false, 'depth is never claimed');
  // a pool with no price is not a pool: never a zero quotient downstream
  assert.strictEqual(await V4.readPool(async () => ({ ok: true, data: '0x' + '0'.repeat(64) }), '0x0', PROVEN[0].id), null);
  assert.strictEqual(await V4.readPool(async () => ({ ok: false, data: '0x' }), '0x0', PROVEN[0].id), null);
});

test('state slots are distinct and 32 bytes', () => {
  const a = V4.slotOf(PROVEN[1].id);
  const b = V4.slotOf(PROVEN[1].id, 1n);
  assert.match(a, /^0x[0-9a-f]{64}$/);
  assert.notStrictEqual(a, b);
  assert.throws(() => V4.slotOf('0x1234'));
});
