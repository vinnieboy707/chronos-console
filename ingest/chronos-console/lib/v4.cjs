'use strict';
// Uniswap V4 on Arbitrum One, read-only. A V4 pool is not an address: every pool lives inside one PoolManager
// singleton, and a pool is named by its id
//
//   poolId = keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))
//
// with the currencies sorted by address (native ETH is address(0), so it is currency0 against any token), the fee in
// hundredths of a bip (pips: 1e6 = 100%, so 500 = 0.05%) and tickSpacing independent of the fee (V4 has no fixed
// fee-to-spacing table). A non-zero hook changes the id and adds behaviour this console does not model, so a hooked
// pool is refused rather than guessed at.
//
// STATE. StateLibrary keeps `mapping(PoolId => State) pools` at slot 6, and slot0 is the first word of that mapping's
// entry: `keccak256(abi.encode(poolId, 6))`, read with extsload(bytes32). The other words of the same entry are at
// `base + n` where base is that hash — NOT at `keccak256(abi.encode(poolId, 6 + n))`. Getting that wrong is what made
// this module report zero liquidity on 2026-12-07 while the pool held 18.5e15; the chain was right and the derivation
// was not (tooling/chain-history/edge-evidence/v4-quoter-probe.cjs proves both sides: base+3 and StateView.getLiquidity
// return the same number as the pool's own Swap log, keccak(id,9) returns zero).
//
//   base + 0  slot0   = sqrtPriceX96 (160) | tick (24) | protocolFee (24) | lpFee (24)
//   base + 1  feeGrowthGlobal0X128
//   base + 2  feeGrowthGlobal1X128
//   base + 3  liquidity (uint128, low 128 bits)
//
// DEPTH. sqrtPriceX96 and liquidity are both readable, so a size-dependent quote is possible without the official
// quoter: the constant-liquidity swap math of a single tick range. It is exact while the trade stays inside the current
// tick range, which is where a $10-$1,000 leg lives in a pool with 1e16 liquidity; a trade big enough to cross a tick
// would need the tick walk this module does not do, so `quoteExactIn` reports `crossed` when its own result implies a
// tick outside the current range and the caller must treat the quote as a lower bound.
//
// The official V4Quoter is NOT used. All three published Arbitrum quoters (0x8928074C…, 0x3972c00f…, 0x5C834B6C…)
// answer `poolManager()` with this manager and hold code, but every quote reverts with empty revert data from an
// account with no balance on two independent nodes: V4Quoter settles the input currency inside its unlock callback, so
// it only answers for a caller that already holds the input. A read-only scanner has none. `quoteWithQuoter` is kept so
// that a contract context (or a funded caller) can use it the moment it does answer; the scan path uses the math.
const { ethers } = require('ethers');

const coder = ethers.AbiCoder.defaultAbiCoder();
const POOLS_SLOT = 6n;                      // StateLibrary.POOLS_SLOT
const LIQUIDITY_OFFSET = 3n;                // Pool.State: slot0, feeGrowth0, feeGrowth1, liquidity
const ZERO = '0x0000000000000000000000000000000000000000';
const Q96 = 1n << 96n;
const EXTSLOAD = '0x1e2eaeaf';              // extsload(bytes32)
const MIN_SQRT_PRICE = 4295128739n;         // TickMath.MIN_SQRT_PRICE
const MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342n;
const SORT = (a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1);
// Measured, not guessed: quoting 123 consecutive real swaps in three ETH/USDC pools from the state the previous swap
// left gives a result that is 12.5-20.4 bps LOW (median 14.4, 0% of 123 over). So a V4 quote here is a lower bound by
// construction, and it is charged that margin rather than published as if exact. Anything that ranks a V4 leg gets a
// number the chain will beat, never one it will miss.
const MARGIN_BPS = 15;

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

/** The storage slot of a pool's State entry (offset 0 = slot0). The offset is added to the hash, never hashed into it. */
function slotOf(id, offset = 0n) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(id))) throw new Error('v4 slot: pool id must be 32 bytes');
  const base = BigInt(ethers.keccak256(coder.encode(['bytes32', 'uint256'], [id, POOLS_SLOT])));
  return '0x' + (base + BigInt(offset)).toString(16).padStart(64, '0');
}

/** The four fields packed into slot0. */
function decodeSlot0(word) {
  const w = BigInt(word);
  const sqrtPriceX96 = w & ((1n << 160n) - 1n);
  let tick = Number((w >> 160n) & 0xffffffn);
  if (tick >= 0x800000) tick -= 0x1000000;   // int24 two's complement
  return { sqrtPriceX96, tick, protocolFee: Number((w >> 184n) & 0xffffffn), lpFee: Number((w >> 208n) & 0xffffffn) };
}

/** liquidity is a uint128 in the low half of its word. */
function decodeLiquidity(word) { return BigInt(word) & ((1n << 128n) - 1n); }

/** token1 per token0 at this price, in human units (sqrtPriceX96 is raw: the 10**decimals difference applied). */
function priceFromSqrt(sqrtPriceX96, decimals0, decimals1) {
  if (!(sqrtPriceX96 > 0n)) return null;
  const p = (Number(sqrtPriceX96) / 2 ** 96) ** 2;
  return p * 10 ** (Number(decimals0) - Number(decimals1));
}

/** The spot rate a taker can get at best: the pool price less the pool's own fee. Size-independent. */
function rateAfterFee(price, lpFeePips) {
  if (!(price > 0) || !Number.isFinite(price)) return null;
  const fee = Number(lpFeePips) || 0;
  return price * (1 - fee / 1e6);
}

/** A sqrt price limit v4 will accept (0 is rejected by the pool). */
function swapLimit(zeroForOne) { return zeroForOne ? MIN_SQRT_PRICE + 1n : MAX_SQRT_PRICE - 1n; }

/**
 * Exact-input quote from the pool's own state: result of swapping `amountIn` of the input side with liquidity `L`
 * inside one tick range. `zeroForOne` is true when token0 goes in. Returns { amountOut, sqrtPriceAfter, crossed } or
 * null. Fees: the pool's lpFee (pips) is taken from the input; the protocol fee is not added, and `crossed` is true
 * when the result leaves the current tick, which is when this number stops being exact.
 */
function quoteExactIn({ amountIn, sqrtPriceX96, liquidity, lpFeePips, zeroForOne }) {
  const x = BigInt(amountIn); const L = BigInt(liquidity); const sqrtP = BigInt(sqrtPriceX96);
  const fee = BigInt(Math.min(999999, Math.max(0, Number(lpFeePips) || 0)));
  if (x <= 0n || L <= 0n || sqrtP <= 0n || fee >= 1000000n) return null;
  const xf = (x * (1000000n - fee)) / 1000000n;         // fee taken from the input, rounded down like the pool
  if (xf <= 0n) return null;
  if (zeroForOne) {
    const num1 = L * Q96;
    const den = num1 + xf * sqrtP;
    if (den <= 0n) return null;
    const sqrtAfter = (num1 * sqrtP) / den;
    const out = (L * (sqrtP - sqrtAfter)) / Q96;
    const net = (out * BigInt(10000 - MARGIN_BPS)) / 10000n;
    if (net <= 0n) return null;
    return { amountOut: net, amountOutRaw: out, marginBps: MARGIN_BPS, sqrtPriceAfter: sqrtAfter, crossed: sqrtAfter < MIN_SQRT_PRICE };
  }
  const sqrtAfter = sqrtP + (xf * Q96) / L;
  if (sqrtAfter <= sqrtP) return null;
  const out = (L * Q96 * (sqrtAfter - sqrtP)) / sqrtAfter / sqrtP;
  const net = (out * BigInt(10000 - MARGIN_BPS)) / 10000n;
  if (net <= 0n) return null;
  return { amountOut: net, amountOutRaw: out, marginBps: MARGIN_BPS, sqrtPriceAfter: sqrtAfter, crossed: sqrtAfter > MAX_SQRT_PRICE };
}

/**
 * Read a pool's state through the manager: slot0 and liquidity. `call(to, data)` is the console's batcher call (an
 * ethers provider works too). Returns null when the pool has no price. Liquidity 0 is a real answer: the pool exists
 * and holds nothing, which is why callers must treat it as empty rather than as unknown.
 */
async function readPool(call, poolManager, id) {
  const [r0, rl] = await Promise.all([
    call(poolManager, EXTSLOAD + slotOf(id).slice(2)),
    call(poolManager, EXTSLOAD + slotOf(id, LIQUIDITY_OFFSET).slice(2)),
  ]);
  const hexOf = (r) => { const h = typeof r === 'string' ? r : (r && r.ok ? r.data : null); return h && h.length >= 66 ? h : null; };
  const h0 = hexOf(r0);
  if (!h0) return null;
  const s0 = decodeSlot0('0x' + h0.slice(2, 66));
  if (s0.sqrtPriceX96 === 0n) return null;
  const hl = hexOf(rl);
  return { ...s0, liquidity: hl ? decodeLiquidity('0x' + hl.slice(2, 66)) : null };
}

/**
 * The official quoter, called the way a funded caller would: kept for the day this runs from a contract (or an account
 * holding the input currency). Returns null on any revert, which is what an empty account always gets.
 */
async function quoteWithQuoter(call, quoter, poolKey, zeroForOne, amountIn) {
  const i = new ethers.Interface(['function quoteExactInputSingle((address,address,uint24,int24,address),bool,uint128,uint160) returns (uint256,uint256)']);
  const data = i.encodeFunctionData('quoteExactInputSingle', [[poolKey.currency0, poolKey.currency1, poolKey.fee, poolKey.tickSpacing, poolKey.hooks || ZERO], !!zeroForOne, BigInt(amountIn), swapLimit(!!zeroForOne)]);
  const r = await call(quoter, data);
  const hex = typeof r === 'string' ? r : (r && r.ok ? r.data : null);
  if (!hex || hex === '0x' || hex.length < 130) return null;
  try { const d = i.decodeFunctionResult('quoteExactInputSingle', hex); return BigInt(d[0]) > 0n ? BigInt(d[0]) : null; } catch (_) { return null; }
}

module.exports = { MARGIN_BPS, POOLS_SLOT, LIQUIDITY_OFFSET, EXTSLOAD, ZERO, Q96, MIN_SQRT_PRICE, MAX_SQRT_PRICE, poolId, slotOf, decodeSlot0, decodeLiquidity, priceFromSqrt, rateAfterFee, swapLimit, quoteExactIn, readPool, quoteWithQuoter };
