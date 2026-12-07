'use strict';
// Uniswap V4 on Arbitrum One, read-only. A V4 pool is not an address: every pool lives inside one PoolManager
// singleton, and a pool is named by its id
//
//   poolId = keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))
//
// with the two currencies sorted by address (native ETH is address(0), so it is currency0 against any token), the fee
// in hundredths of a bip (pips: 1e6 = 100%, so 500 = 0.05%) and tickSpacing independent of the fee (V4 has no fixed
// fee-to-spacing table). A non-zero hook changes the id and adds behaviour this console does not model, so a hooked pool
// is refused rather than guessed at.
//
// The state lives in the manager's own storage: StateLibrary keeps `mapping(PoolId => State) pools` at slot 6, and
// slot0 is the first word of State. It is read with extsload(bytes32) and packs
//   sqrtPriceX96 (160 bits) | tick (24) | protocolFee (24) | lpFee (24).
//
// Verified on chain 2026-12-07 (tooling/chain-history/edge-evidence/v4-probe.cjs, verify-venues.cjs):
//   - the manager answers owner() and protocolFeeController() and holds 24,009 bytes of code;
//   - the id computation reproduced 5 of 14 ids taken from the manager's own Swap logs, from their keys;
//   - slot0 decoded for four ETH/USDC fee tiers with lpFee equal to the tier and tick equal to the tick in that
//     pool's own Swap log (so the slot, the packing and the sort order are all right).
// What it cannot do here: DEPTH. State words past slot0 read zero on this deployment (raw eth_getStorageAt and
// extsload agree) while the same manager's Swap events report liquidity (3.4e19 on one pool). Without liquidity there
// is no size-dependent quote, only the spot price and the fee, so a V4 market is priced and never sized. There is also
// no V4 leg to send: a V4 swap needs the manager's unlock/callback dance from a contract that implements
// unlockCallback, and the deployed ChronosFlashArb is not that contract.
const { ethers } = require('ethers');

const coder = ethers.AbiCoder.defaultAbiCoder();
const POOLS_SLOT = 6n;                      // StateLibrary.POOLS_SLOT
const ZERO = '0x0000000000000000000000000000000000000000';
const EXTSLOAD = '0x1e2eaeaf';              // extsload(bytes32)
const SORT = (a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1);

/** The id of a V4 pool. Currencies are sorted like the manager sorts them; hooks default to none. */
function poolId({ currency0, currency1, fee, tickSpacing, hooks = ZERO }) {
  for (const [k, v] of Object.entries({ currency0, currency1 })) {
    if (!v || !/^0x[0-9a-fA-F]{40}$/.test(String(v))) throw new Error(`v4 poolId: ${k} is not an address`);
  }
  if (String(currency0).toLowerCase() === String(currency1).toLowerCase()) throw new Error('v4 poolId: both currencies are the same token');
  if (!Number.isInteger(fee) || fee <= 0 || fee >= 1e6) throw new Error('v4 poolId: fee is in pips (1e6 = 100%), so it must be a whole number under 1000000');
  if (!Number.isInteger(tickSpacing) || tickSpacing <= 0) throw new Error('v4 poolId: tickSpacing must be a positive whole number');
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(hooks))) throw new Error('v4 poolId: hooks is not an address');
  const [a, b] = [currency0, currency1].sort(SORT);
  return ethers.keccak256(coder.encode(['address', 'address', 'uint24', 'int24', 'address'], [a, b, fee, tickSpacing, hooks]));
}

/** The storage slot of one word of a pool's State: slot0 at offset 0, and the rest by offset from there. */
function slotOf(id, offset = 0n) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(id))) throw new Error('v4 slot: pool id must be 32 bytes');
  return ethers.keccak256(coder.encode(['bytes32', 'uint256'], [id, POOLS_SLOT + BigInt(offset)]));
}

/** The four fields packed into slot0. */
function decodeSlot0(word) {
  const w = BigInt(word);
  const sqrtPriceX96 = w & ((1n << 160n) - 1n);
  let tick = Number((w >> 160n) & 0xffffffn);
  if (tick >= 0x800000) tick -= 0x1000000;   // int24 two's complement
  return { sqrtPriceX96, tick, protocolFee: Number((w >> 184n) & 0xffffffn), lpFee: Number((w >> 208n) & 0xffffffn) };
}

/** token1 per token0 at this price, in human units (sqrtPriceX96 is raw: 10**decimals difference applied). */
function priceFromSqrt(sqrtPriceX96, decimals0, decimals1) {
  if (!(sqrtPriceX96 > 0n)) return null;
  const p = (Number(sqrtPriceX96) / 2 ** 96) ** 2;
  return p * 10 ** (Number(decimals0) - Number(decimals1));
}

/** The spot rate a taker can get at best: the pool price less the pool's own fee. Size-independent: see the header. */
function rateAfterFee(price, lpFeePips) {
  if (!(price > 0) || !Number.isFinite(price)) return null;
  const fee = Number(lpFeePips) || 0;
  return price * (1 - fee / 1e6);
}

/**
 * Read a pool's slot0 through the manager. `call(to, data)` is the console's batcher call (and an ethers provider
 * works too). Returns null when the pool has no price (never initialised, or the manager did not answer).
 * depth is deliberately absent: it is not readable here.
 */
async function readPool(call, poolManager, id) {
  const r = await call(poolManager, EXTSLOAD + slotOf(id).slice(2));
  const hex = typeof r === 'string' ? r : (r && r.ok ? r.data : null);
  if (!hex || hex === '0x' || hex.length < 66) return null;
  const s0 = decodeSlot0('0x' + hex.slice(2, 66));
  if (s0.sqrtPriceX96 === 0n) return null;
  return { ...s0, depthKnown: false };
}

module.exports = { POOLS_SLOT, EXTSLOAD, ZERO, poolId, slotOf, decodeSlot0, priceFromSqrt, rateAfterFee, readPool };
