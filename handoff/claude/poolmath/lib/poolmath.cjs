'use strict';
// Local pool-state engine. Quotes computed in-process from pool state held in memory and kept current by the pools'
// own logs, so a scan costs (almost) no RPC. Every number is exact integer math (BigInt) ported line by line from the
// contracts; nothing is approximated. When the engine is not SURE, it answers null and the caller falls back to a
// real eth_call (QuoterV2 / getAmountsOut). Reasons for null: state stale or not synced to the asked block, an
// unknown or out-of-order log, a swap that walks past the loaded tick window, a tick the window lacks, a pool the
// math is not ported for (Curve, Camelot stable pairs, Algebra), or any place where the Solidity code would revert.
//
// Sources ported (Uniswap v3-core, tag/main; identical math in v1.0.0):
//   https://github.com/Uniswap/v3-core/blob/main/contracts/libraries/TickMath.sol
//   https://github.com/Uniswap/v3-core/blob/main/contracts/libraries/SqrtPriceMath.sol
//   https://github.com/Uniswap/v3-core/blob/main/contracts/libraries/SwapMath.sol
//   https://github.com/Uniswap/v3-core/blob/main/contracts/libraries/TickBitmap.sol
//   https://github.com/Uniswap/v3-core/blob/main/contracts/libraries/FullMath.sol
//   https://github.com/Uniswap/v3-core/blob/main/contracts/libraries/UnsafeMath.sol
//   https://github.com/Uniswap/v3-core/blob/main/contracts/libraries/LiquidityMath.sol
//   https://github.com/Uniswap/v3-core/blob/main/contracts/UniswapV3Pool.sol  (swap loop, _modifyPosition, Tick.update)
//   https://github.com/Uniswap/v3-periphery/blob/main/contracts/lens/QuoterV2.sol (price limit 0 → MIN+1 / MAX-1)
// V2:
//   https://github.com/Uniswap/v2-periphery/blob/master/contracts/libraries/UniswapV2Library.sol (getAmountOut, 997/1000)
//   Sushi V2 = UniswapV2Library unchanged (997/1000).
//   PancakeSwap V2: https://github.com/pancakeswap/pancake-smart-contracts/blob/master/projects/exchange-protocol/contracts/libraries/PancakeLibrary.sol
//     (9975/10000). NOT read on chain in this cell: verify() / the real check compares it with the router's getAmountsOut.
//   Camelot V2 pair 0x54B26fAf3671677C19F70c4B879A6f7B898F732c (WETH/USDC, verified source read via Blockscout
//     2026-11-28): FEE_DENOMINATOR = 100000, directional fee token0FeePercent / token1FeePercent returned by
//     getReserves() as its 3rd/4th values; _getAmountOut: amountIn*(1e5-fee)*rB / (rA*1e5 + amountIn*(1e5-fee));
//     fee chosen by the INPUT token; stableSwap pairs use a different curve (not ported → null);
//     FeePercentUpdated(uint16,uint16) changes the fees; SetStableSwap(bool,bool) changes the curve.
// Pancake V3 (pool 0x7fCDC35463E3770c2fB992716Cd070B63540b947, verified ABI via Blockscout 2026-11-28): same swap math
//   as Uniswap V3, but slot0.feeProtocol is uint32 and Swap carries two more fields
//   (…, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1) — a different topic hash.
// Algebra (Camelot V3) is NOT ported: its fee is recomputed from volatility at the first swap of each block, so the
//   fee in globalState() is not guaranteed to be the fee the next swap pays, and its tick table is a different
//   structure. Reading globalState().fee alone would be a guess, so algebra pools always answer null (eth_call).

const { ethers } = require('ethers');

const MULTICALL3 = process.env.CHRONOS_MULTICALL || '0xcA11bde05977b3631167028862bE2a173976CA11';

// ───────────────────────────── exact integer math ─────────────────────────────
class Miss extends Error { constructor(why) { super(why); this.why = why; } }
const req = (c, why) => { if (!c) throw new Miss(why); };
const TWO256 = 1n << 256n;
const MAX_U256 = TWO256 - 1n;
const MAX_U160 = (1n << 160n) - 1n;
const MAX_U128 = (1n << 128n) - 1n;
const MAX_I256 = (1n << 255n) - 1n;
const Q96 = 1n << 96n;
const MIN_TICK = -887272;
const MAX_TICK = 887272;
const MIN_SQRT_RATIO = 4295128739n;
const MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342n;

// FullMath.mulDiv: floor(a*b/d), reverts when d == 0 or the result does not fit 256 bits
function mulDiv(a, b, d) { req(d > 0n, 'mulDiv: denominator 0'); const r = (a * b) / d; req(r <= MAX_U256, 'mulDiv: overflow'); return r; }
// FullMath.mulDivRoundingUp
function mulDivRoundingUp(a, b, d) { let r = mulDiv(a, b, d); if ((a * b) % d > 0n) { req(r < MAX_U256, 'mulDivRoundingUp: overflow'); r += 1n; } return r; }
// UnsafeMath.divRoundingUp: assembly add(div(x, y), gt(mod(x, y), 0)) — EVM div/mod by 0 give 0
function divRoundingUp(x, y) { if (y === 0n) return 0n; return x / y + (x % y > 0n ? 1n : 0n); }
const u256 = (x) => ((x % TWO256) + TWO256) % TWO256; // Solidity 0.7 unchecked arithmetic wraps
const toUint160 = (x) => { req(x <= MAX_U160, 'toUint160'); return x; };
const msb = (x) => BigInt(x.toString(2).length - 1); // BitMath.mostSignificantBit (x > 0)
const lsb = (x) => msb(x & -x); // BitMath.leastSignificantBit (x > 0)

// TickMath.getSqrtRatioAtTick
const TM = [
  [0x2n, 0xfff97272373d413259a46990580e213an], [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn], [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
  [0x10n, 0xffcb9843d60f6159c9db58835c926644n], [0x20n, 0xff973b41fa98c081472e6896dfb254c0n], [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
  [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n], [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n], [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
  [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n], [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n], [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
  [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n], [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n], [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
  [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n], [0x20000n, 0x5d6af8dedb81196699c329225ee604n], [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
  [0x80000n, 0x48a170391f7dc42444e8fa2n],
];
function getSqrtRatioAtTick(tick) {
  const t = BigInt(tick);
  const absTick = t < 0n ? -t : t;
  req(absTick <= BigInt(MAX_TICK), 'T');
  let ratio = (absTick & 1n) !== 0n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  for (const [bit, m] of TM) if ((absTick & bit) !== 0n) ratio = (ratio * m) >> 128n;
  if (t > 0n) ratio = MAX_U256 / ratio;
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}

// TickMath.getTickAtSqrtRatio — the log2 algorithm of the contract, step for step (msb by bit length is exactly what
// the eight assembly blocks compute; BigInt >> is an arithmetic shift like the contract's int256 >>)
function getTickAtSqrtRatio(sqrtPriceX96) {
  req(sqrtPriceX96 >= MIN_SQRT_RATIO && sqrtPriceX96 < MAX_SQRT_RATIO, 'R');
  const ratio = sqrtPriceX96 << 32n;
  const m = msb(ratio);
  let r = m >= 128n ? ratio >> (m - 127n) : ratio << (127n - m);
  let log2 = (m - 128n) << 64n;
  for (let i = 63n; i >= 50n; i--) {
    r = (r * r) >> 127n;
    const f = r >> 128n;
    log2 = log2 | (f << i);
    r = r >> f;
  }
  const logSqrt10001 = log2 * 255738958999603826347141n; // 128.128 number
  const tickLow = Number((logSqrt10001 - 3402992956809132418596140100660247210n) >> 128n);
  const tickHi = Number((logSqrt10001 + 291339464771989622907027621153398088495n) >> 128n);
  return tickLow === tickHi ? tickLow : getSqrtRatioAtTick(tickHi) <= sqrtPriceX96 ? tickHi : tickLow;
}

// SqrtPriceMath
function getNextSqrtPriceFromAmount0RoundingUp(sqrtPX96, liquidity, amount, add) {
  if (amount === 0n) return sqrtPX96;
  const numerator1 = liquidity << 96n;
  if (add) {
    const product = u256(amount * sqrtPX96);
    if (product / amount === sqrtPX96) {
      const denominator = u256(numerator1 + product);
      if (denominator >= numerator1) return mulDivRoundingUp(numerator1, sqrtPX96, denominator) & MAX_U160; // uint160(...): always fits
    }
    const s = numerator1 / sqrtPX96 + amount; req(s <= MAX_U256, 'add overflow'); // LowGasSafeMath.add
    return divRoundingUp(numerator1, s) & MAX_U160;
  }
  const product = u256(amount * sqrtPX96);
  req(product / amount === sqrtPX96 && numerator1 > product, 'amount0 out exceeds reserves');
  return toUint160(mulDivRoundingUp(numerator1, sqrtPX96, numerator1 - product));
}
function getNextSqrtPriceFromAmount1RoundingDown(sqrtPX96, liquidity, amount, add) {
  if (add) {
    const quotient = amount <= MAX_U160 ? (amount << 96n) / liquidity : mulDiv(amount, Q96, liquidity);
    const s = sqrtPX96 + quotient; req(s <= MAX_U256, 'add overflow');
    return toUint160(s);
  }
  const quotient = amount <= MAX_U160 ? divRoundingUp(amount << 96n, liquidity) : mulDivRoundingUp(amount, Q96, liquidity);
  req(sqrtPX96 > quotient, 'amount1 out exceeds reserves');
  return sqrtPX96 - quotient;
}
function getNextSqrtPriceFromInput(sqrtPX96, liquidity, amountIn, zeroForOne) {
  req(sqrtPX96 > 0n, 'price 0'); req(liquidity > 0n, 'liquidity 0');
  return zeroForOne ? getNextSqrtPriceFromAmount0RoundingUp(sqrtPX96, liquidity, amountIn, true) : getNextSqrtPriceFromAmount1RoundingDown(sqrtPX96, liquidity, amountIn, true);
}
function getNextSqrtPriceFromOutput(sqrtPX96, liquidity, amountOut, zeroForOne) {
  req(sqrtPX96 > 0n, 'price 0'); req(liquidity > 0n, 'liquidity 0');
  return zeroForOne ? getNextSqrtPriceFromAmount1RoundingDown(sqrtPX96, liquidity, amountOut, false) : getNextSqrtPriceFromAmount0RoundingUp(sqrtPX96, liquidity, amountOut, false);
}
function getAmount0Delta(a, b, liquidity, roundUp) {
  if (a > b) [a, b] = [b, a];
  const numerator1 = liquidity << 96n;
  const numerator2 = b - a;
  req(a > 0n, 'price 0');
  return roundUp ? divRoundingUp(mulDivRoundingUp(numerator1, numerator2, b), a) : mulDiv(numerator1, numerator2, b) / a;
}
function getAmount1Delta(a, b, liquidity, roundUp) {
  if (a > b) [a, b] = [b, a];
  return roundUp ? mulDivRoundingUp(liquidity, b - a, Q96) : mulDiv(liquidity, b - a, Q96);
}

// SwapMath.computeSwapStep (amountRemaining is int256: >= 0 exact in, < 0 exact out)
function computeSwapStep(current, target, liquidity, amountRemaining, feePips) {
  const fee = BigInt(feePips);
  const zeroForOne = current >= target;
  const exactIn = amountRemaining >= 0n;
  let next; let amountIn = 0n; let amountOut = 0n; let feeAmount;
  if (exactIn) {
    const lessFee = mulDiv(amountRemaining, 1000000n - fee, 1000000n);
    amountIn = zeroForOne ? getAmount0Delta(target, current, liquidity, true) : getAmount1Delta(current, target, liquidity, true);
    next = lessFee >= amountIn ? target : getNextSqrtPriceFromInput(current, liquidity, lessFee, zeroForOne);
  } else {
    amountOut = zeroForOne ? getAmount1Delta(target, current, liquidity, false) : getAmount0Delta(current, target, liquidity, false);
    next = -amountRemaining >= amountOut ? target : getNextSqrtPriceFromOutput(current, liquidity, -amountRemaining, zeroForOne);
  }
  const max = target === next;
  if (zeroForOne) {
    amountIn = max && exactIn ? amountIn : getAmount0Delta(next, current, liquidity, true);
    amountOut = max && !exactIn ? amountOut : getAmount1Delta(next, current, liquidity, false);
  } else {
    amountIn = max && exactIn ? amountIn : getAmount1Delta(current, next, liquidity, true);
    amountOut = max && !exactIn ? amountOut : getAmount0Delta(current, next, liquidity, false);
  }
  if (!exactIn && amountOut > -amountRemaining) amountOut = -amountRemaining;
  if (exactIn && next !== target) feeAmount = amountRemaining - amountIn;
  else feeAmount = mulDivRoundingUp(amountIn, fee, 1000000n - fee);
  return { sqrtRatioNextX96: next, amountIn, amountOut, feeAmount };
}

// LiquidityMath.addDelta (uint128 x, int128 y)
function addDelta(x, y) {
  if (y < 0n) { req(-y <= x, 'LS'); return x + y; }
  const z = x + y; req(z <= MAX_U128, 'LA'); return z;
}

// TickBitmap: Solidity int24 '/' truncates toward zero; position() = (tick >> 8, uint8(tick % 256))
const position = (t) => [t >> 8, t & 255];
function nextInitializedTickWithinOneWord(pool, tick, lte) {
  const sp = pool.tickSpacing;
  let compressed = Math.trunc(tick / sp);
  if (tick < 0 && tick % sp !== 0) compressed--; // round towards negative infinity
  if (lte) {
    const [w, bit] = position(compressed);
    req(pool.words.has(w), 'outside the loaded tick window');
    const b = BigInt(bit);
    const mask = (1n << b) - 1n + (1n << b);
    const masked = pool.words.get(w) & mask;
    const initialized = masked !== 0n;
    return { next: (initialized ? compressed - Number(b - msb(masked)) : compressed - bit) * sp, initialized };
  }
  const [w, bit] = position(compressed + 1);
  req(pool.words.has(w), 'outside the loaded tick window');
  const b = BigInt(bit);
  const mask = MAX_U256 ^ ((1n << b) - 1n); // ~((1 << bitPos) - 1)
  const masked = pool.words.get(w) & mask;
  const initialized = masked !== 0n;
  return { next: (initialized ? compressed + 1 + Number(lsb(masked) - b) : compressed + 1 + (255 - bit)) * sp, initialized };
}

// UniswapV3Pool.swap, exact input, read-only. Returns what the pool would pay; throws Miss where the pool would
// revert or where the loaded window is not enough to know.
function swapExactIn(pool, zeroForOne, amountIn, sqrtPriceLimitX96) {
  req(amountIn > 0n && amountIn <= MAX_I256, 'AS');
  const limit = sqrtPriceLimitX96 !== undefined && sqrtPriceLimitX96 !== null && sqrtPriceLimitX96 !== 0n ? sqrtPriceLimitX96 : (zeroForOne ? MIN_SQRT_RATIO + 1n : MAX_SQRT_RATIO - 1n); // QuoterV2's default
  req(zeroForOne ? limit < pool.sqrtPriceX96 && limit > MIN_SQRT_RATIO : limit > pool.sqrtPriceX96 && limit < MAX_SQRT_RATIO, 'SPL');
  const st = { remaining: amountIn, calculated: 0n, sqrtPriceX96: pool.sqrtPriceX96, tick: pool.tick, liquidity: pool.liquidity };
  let crossed = 0; let steps = 0;
  while (st.remaining !== 0n && st.sqrtPriceX96 !== limit) {
    req(++steps <= 100000, 'too many steps');
    const start = st.sqrtPriceX96;
    let { next: tickNext, initialized } = nextInitializedTickWithinOneWord(pool, st.tick, zeroForOne);
    if (tickNext < MIN_TICK) tickNext = MIN_TICK; else if (tickNext > MAX_TICK) tickNext = MAX_TICK;
    const sqrtNext = getSqrtRatioAtTick(tickNext);
    const s = computeSwapStep(st.sqrtPriceX96, (zeroForOne ? sqrtNext < limit : sqrtNext > limit) ? limit : sqrtNext, st.liquidity, st.remaining, pool.fee);
    st.sqrtPriceX96 = s.sqrtRatioNextX96;
    const used = s.amountIn + s.feeAmount; req(used <= MAX_I256 && s.amountOut <= MAX_I256, 'toInt256');
    st.remaining -= used;
    st.calculated -= s.amountOut; req(st.calculated >= -(1n << 255n), 'int256 underflow');
    if (st.sqrtPriceX96 === sqrtNext) {
      if (initialized) {
        const info = pool.ticks.get(tickNext);
        req(info, 'initialized tick ' + tickNext + ' not loaded');
        const net = zeroForOne ? -info.net : info.net;
        st.liquidity = addDelta(st.liquidity, net);
        crossed++;
      }
      st.tick = zeroForOne ? tickNext - 1 : tickNext;
    } else if (st.sqrtPriceX96 !== start) {
      st.tick = getTickAtSqrtRatio(st.sqrtPriceX96);
    }
  }
  return { amountOut: -st.calculated, amountInUsed: amountIn - st.remaining, sqrtPriceX96After: st.sqrtPriceX96, tickAfter: st.tick, liquidityAfter: st.liquidity, crossedTicks: crossed };
}

// ───────────────────────────── venues ─────────────────────────────
// V2 fee as an exact fraction (num/den), from the venue's own library source (cited at the top of this file).
const VENUES = {
  uniswap_v3: { kind: 'v3', flavor: 'uniswap' },
  sushi_v3: { kind: 'v3', flavor: 'uniswap' },
  pancake_v3: { kind: 'v3', flavor: 'pancake' },
  uniswap_v2: { kind: 'v2', feeNum: 997n, feeDen: 1000n },
  sushi_v2: { kind: 'v2', feeNum: 997n, feeDen: 1000n },
  pancake_v2: { kind: 'v2', feeNum: 9975n, feeDen: 10000n },
  camelot_v2: { kind: 'v2', camelot: true },
};

// UniswapV2Library.getAmountOut / CamelotPair._getAmountOut (volatile). SafeMath reverts → Miss.
function v2AmountOut(amountIn, reserveIn, reserveOut, feeNum, feeDen) {
  req(amountIn > 0n, 'INSUFFICIENT_INPUT_AMOUNT');
  req(reserveIn > 0n && reserveOut > 0n, 'INSUFFICIENT_LIQUIDITY');
  const withFee = amountIn * feeNum; req(withFee <= MAX_U256, 'mul overflow');
  const numerator = withFee * reserveOut; req(numerator <= MAX_U256, 'mul overflow');
  const denominator = reserveIn * feeDen + withFee; req(reserveIn * feeDen <= MAX_U256 && denominator <= MAX_U256, 'overflow');
  return numerator / denominator;
}

// ───────────────────────────── events ─────────────────────────────
const id = (s) => ethers.id(s);
const T = {
  sync: id('Sync(uint112,uint112)'),
  camelotFee: id('FeePercentUpdated(uint16,uint16)'),
  camelotStable: id('SetStableSwap(bool,bool)'),
  v3Swap: id('Swap(address,address,int256,int256,uint160,uint128,int24)'),
  pcsSwap: id('Swap(address,address,int256,int256,uint160,uint128,int24,uint128,uint128)'),
  mint: id('Mint(address,address,int24,int24,uint128,uint256,uint256)'),
  burn: id('Burn(address,int24,int24,uint128,uint256,uint256)'),
};
// logs that cannot change a quote (balances, LP tokens, fees owed, oracle size, protocol fee share)
const HARMLESS = {
  v2: new Set(['Swap(address,uint256,uint256,uint256,uint256,address)', 'Mint(address,uint256,uint256)', 'Burn(address,uint256,uint256,address)', 'Transfer(address,address,uint256)', 'Approval(address,address,uint256)', 'Skim()', 'DrainWrongToken(address,address)', 'SetPairTypeImmutable()'].map(id)),
  v3: new Set(['Collect(address,address,int24,int24,uint128,uint128)', 'CollectProtocol(address,address,uint128,uint128)', 'Flash(address,address,uint256,uint256,uint256,uint256)', 'IncreaseObservationCardinalityNext(uint16,uint16)', 'SetFeeProtocol(uint8,uint8,uint8,uint8)', 'SetFeeProtocol(uint32,uint32,uint32,uint32)', 'SetLmPoolEvent(address)'].map(id)),
};
/** topics a feed should subscribe to for these pools (one eth_getLogs / eth_subscribe filter covers all of them) */
const TOPICS = [T.sync, T.camelotFee, T.camelotStable, T.v3Swap, T.pcsSwap, T.mint, T.burn];
const coder = ethers.AbiCoder.defaultAbiCoder();
const logPos = (l) => [Number(l.blockNumber), Number(l.index !== undefined ? l.index : l.logIndex)];
const after = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
const int24Topic = (t) => Number(BigInt.asIntN(24, BigInt(t)));

function markStale(pool, why) { if (!pool.stale) pool.stale = why; return { applied: false, stale: why }; }

/**
 * Apply one log to the pool's state. Logs must come in chain order. Returns { applied, stale?, skipped? }.
 * A log already contained in the loaded state (its block <= the load block) is skipped; anything out of order,
 * removed (reorg), or unknown marks the pool stale until it is loaded again.
 */
function apply(pool, log) {
  if (String(log.address).toLowerCase() !== pool.address) return { applied: false, skipped: 'another address' };
  if (pool.stale) return { applied: false, stale: pool.stale };
  if (log.removed) return markStale(pool, 'reorg: a log was removed');
  const pos = logPos(log);
  if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) return markStale(pool, 'log without block number / index');
  if (pos[0] <= pool.loadedBlock) return { applied: false, skipped: 'already in the loaded state' };
  if (!after(pos, pool.cursor)) return markStale(pool, `out-of-order log ${pos.join(':')} after ${pool.cursor.join(':')}`);
  const t0 = log.topics[0];
  try {
    if (pool.kind === 'v2') {
      if (t0 === T.sync) { const [r0, r1] = coder.decode(['uint112', 'uint112'], log.data); pool.reserve0 = BigInt(r0); pool.reserve1 = BigInt(r1); }
      else if (pool.camelot && t0 === T.camelotFee) { const [f0, f1] = coder.decode(['uint16', 'uint16'], log.data); pool.fee0 = BigInt(f0); pool.fee1 = BigInt(f1); }
      else if (pool.camelot && t0 === T.camelotStable) { return markStale(pool, 'camelot pair switched curve (SetStableSwap)'); }
      else if (!HARMLESS.v2.has(t0)) return markStale(pool, 'unknown log ' + t0);
    } else {
      const swapTopic = pool.flavor === 'pancake' ? T.pcsSwap : T.v3Swap;
      if (t0 === swapTopic) {
        const d = coder.decode(['int256', 'int256', 'uint160', 'uint128', 'int24'], log.data);
        pool.sqrtPriceX96 = BigInt(d[2]); pool.liquidity = BigInt(d[3]); pool.tick = Number(d[4]);
      } else if (t0 === T.mint || t0 === T.burn) {
        const lower = int24Topic(log.topics[2]); const upper = int24Topic(log.topics[3]);
        const amount = BigInt(coder.decode(t0 === T.mint ? ['address', 'uint128'] : ['uint128'], log.data)[t0 === T.mint ? 1 : 0]);
        modifyPosition(pool, lower, upper, t0 === T.mint ? amount : -amount);
      } else if (!HARMLESS.v3.has(t0)) return markStale(pool, 'unknown log ' + t0);
    }
  } catch (e) { return markStale(pool, 'log could not be applied: ' + (e.why || e.message)); }
  pool.cursor = pos;
  return { applied: true };
}

// UniswapV3Pool._modifyPosition / _updatePosition / Tick.update, for the part a quote depends on
function modifyPosition(pool, lower, upper, delta) {
  if (delta === 0n) return; // a poke (Burn of 0) changes nothing a swap reads
  req(lower < upper && lower % pool.tickSpacing === 0 && upper % pool.tickSpacing === 0, 'position ticks not spaced');
  for (const [t, isUpper] of [[lower, false], [upper, true]]) {
    const [w, bit] = position(t / pool.tickSpacing);
    if (!pool.words.has(w)) continue; // outside the window: never read by a quote (a swap reaching it answers null)
    const info = pool.ticks.get(t) || { gross: 0n, net: 0n };
    const grossAfter = addDelta(info.gross, delta);
    const flipped = (grossAfter === 0n) !== (info.gross === 0n);
    const netAfter = isUpper ? info.net - delta : info.net + delta;
    if (flipped) pool.words.set(w, pool.words.get(w) ^ (1n << BigInt(bit)));
    if (grossAfter === 0n) pool.ticks.delete(t); else pool.ticks.set(t, { gross: grossAfter, net: netAfter });
  }
  if (pool.tick >= lower && pool.tick < upper) pool.liquidity = addDelta(pool.liquidity, delta);
}

/** Every log up to and including `block` has been applied (the feed calls this once per block, per pool). */
function advance(pool, block) {
  const b = Number(block);
  if (pool.stale) return false;
  if (b < pool.syncedBlock || pool.cursor[0] > b) { markStale(pool, `advance to ${b} behind ${pool.syncedBlock}/${pool.cursor[0]}`); return false; }
  pool.syncedBlock = b; pool.cursor = [b, Infinity];
  return true;
}

/**
 * True when the pool should be loaded again: stale, never loaded, or (V3) the current tick has moved to within
 * `margin` bitmap words of the edge of the loaded window (the window is fixed at load; logs move the price, not it).
 */
function needsRefresh(pool, margin = 1) {
  if (!pool || pool.unsupported) return !(pool && /not ported/.test(pool.unsupported));
  if (pool.stale) return true;
  if (pool.kind !== 'v3') return false;
  let c = Math.trunc(pool.tick / pool.tickSpacing); if (pool.tick < 0 && pool.tick % pool.tickSpacing !== 0) c--;
  const w = c >> 8;
  return w - margin < pool.window[0] || w + margin > pool.window[1];
}

// ───────────────────────────── quote ─────────────────────────────
/**
 * Why a quote can or cannot be given: { ok: true, amountOut, crossedTicks, sqrtPriceX96After } or { ok: false, why }.
 * atBlock (optional): the block the caller's scan describes; the state must be synced to exactly that block.
 */
function explain(pool, tokenIn, amountIn, atBlock) {
  try {
    req(pool && !pool.unsupported, pool && pool.unsupported ? pool.unsupported : 'no state');
    req(!pool.stale, 'stale: ' + pool.stale);
    if (atBlock !== undefined && atBlock !== null) req(pool.syncedBlock === Number(atBlock), `state is at block ${pool.syncedBlock}, asked ${atBlock}`);
    const a = BigInt(amountIn);
    const tin = String(tokenIn).toLowerCase();
    req(tin === pool.token0 || tin === pool.token1, 'token not in pool');
    const zeroForOne = tin === pool.token0;
    if (pool.kind === 'v2') {
      req(a <= MAX_U256, 'amount overflow');
      let num; let den;
      if (pool.camelot) { req(!pool.stableSwap, 'camelot stable pair: curve not ported'); num = 100000n - (zeroForOne ? pool.fee0 : pool.fee1); den = 100000n; }
      else { num = pool.feeNum; den = pool.feeDen; }
      const out = v2AmountOut(a, zeroForOne ? pool.reserve0 : pool.reserve1, zeroForOne ? pool.reserve1 : pool.reserve0, num, den);
      req(out > 0n, 'zero out');
      return { ok: true, amountOut: out, crossedTicks: 0 };
    }
    const r = swapExactIn(pool, zeroForOne, a);
    req(r.amountInUsed === a, 'price limit reached before the whole input was used');
    req(r.amountOut > 0n, 'zero out');
    return { ok: true, amountOut: r.amountOut, crossedTicks: r.crossedTicks, sqrtPriceX96After: r.sqrtPriceX96After };
  } catch (e) {
    if (e instanceof Miss) return { ok: false, why: e.why };
    return { ok: false, why: 'error: ' + e.message }; // anything unexpected is also "not sure"
  }
}
/** { amountOut, crossedTicks } or null when the engine is not sure (the caller then asks the chain) */
function quote(pool, tokenIn, amountIn, atBlock) {
  const r = explain(pool, tokenIn, amountIn, atBlock);
  return r.ok ? { amountOut: r.amountOut, crossedTicks: r.crossedTicks } : null;
}

// ───────────────────────────── state loading ─────────────────────────────
const MC = new ethers.Interface(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)']);
const PI = new ethers.Interface([
  'function getReserves() view returns (uint112, uint112)', 'function token0() view returns (address)', 'function token1() view returns (address)',
  'function stableSwap() view returns (bool)', 'function slot0() view returns (uint160, int24)', 'function liquidity() view returns (uint128)',
  'function tickSpacing() view returns (int24)', 'function fee() view returns (uint24)', 'function tickBitmap(int16) view returns (uint256)',
  'function ticks(int24) view returns (uint128, int128)',
]);
const enc = (fn, args = []) => PI.encodeFunctionData(fn, args);
const word = (data, i) => { const h = String(data).slice(2 + i * 64, 2 + (i + 1) * 64); if (h.length !== 64) throw new Miss('short return data'); return BigInt('0x' + h); };
const sword = (data, i, bits) => BigInt.asIntN(bits, word(data, i));
const addr = (data) => ethers.getAddress('0x' + String(data).slice(26, 66)).toLowerCase();

/** run calls through Multicall3 aggregate3 at one block, chunked; returns [{ ok, data }] */
async function multicall(provider, calls, blockTag, opts = {}) {
  const chunk = opts.chunk || 300; const mc = opts.multicall || MULTICALL3; const out = []; let rpc = 0;
  for (let i = 0; i < calls.length; i += chunk) {
    const part = calls.slice(i, i + chunk);
    const data = MC.encodeFunctionData('aggregate3', [part.map((c) => ({ target: c.to, allowFailure: true, callData: c.data }))]);
    const raw = await provider.call({ to: mc, data, blockTag }); rpc++;
    const [res] = MC.decodeFunctionResult('aggregate3', raw);
    for (const r of res) out.push({ ok: !!r.success, data: r.returnData });
  }
  if (opts.stats) opts.stats.rpc = (opts.stats.rpc || 0) + rpc;
  return out;
}

/**
 * Load the state of many pools at ONE block with three rounds of Multicall3 (headers, tick bitmap words around the
 * current tick, the initialized ticks found). markets: chain.cjs market objects ({ venueId, kind, address, ... }).
 * opts: { blockTag (number), radius (words each side, default 2), multicall, chunk, stats }.
 * Returns Map(address → state); a pool that could not be loaded or is not ported gets { unsupported: why }.
 */
async function loadPools(provider, markets, opts = {}) {
  // getBlock('latest'), not getBlockNumber(): ethers caches the block number briefly and the state would describe an older block
  const block = opts.blockTag !== undefined && opts.blockTag !== null ? Number(opts.blockTag) : (await provider.getBlock('latest')).number;
  if (opts.stats) opts.stats.rpc = (opts.stats.rpc || 0) + (opts.blockTag !== undefined && opts.blockTag !== null ? 0 : 1);
  const radius = opts.radius === undefined ? 2 : opts.radius;
  const out = new Map();
  const base = (m, v) => ({ address: String(m.address).toLowerCase(), id: m.id, venueId: m.venueId, kind: v ? v.kind : m.kind, loadedBlock: block, syncedBlock: block, cursor: [block, Infinity], stale: null });
  const calls = []; const plan = [];
  for (const m of markets) {
    const v = VENUES[m.venueId];
    const s = base(m, v);
    if (!v || v.kind !== m.kind) { s.unsupported = `venue ${m.venueId} (${m.kind}) not ported: eth_call`; out.set(s.address, s); continue; }
    const fns = v.kind === 'v2' ? ['getReserves', 'token0', 'token1', ...(v.camelot ? ['stableSwap'] : [])] : ['slot0', 'liquidity', 'tickSpacing', 'fee', 'token0', 'token1'];
    plan.push({ s, v, at: calls.length, n: fns.length });
    for (const f of fns) calls.push({ to: s.address, data: enc(f) });
  }
  const r1 = calls.length ? await multicall(provider, calls, block, opts) : [];
  const words = []; const v3 = [];
  for (const { s, v, at } of plan) {
    const g = (i) => { const r = r1[at + i]; if (!r || !r.ok) throw new Miss('read failed'); return r.data; };
    try {
      if (v.kind === 'v2') {
        const d = g(0); Object.assign(s, { reserve0: word(d, 0), reserve1: word(d, 1), token0: addr(g(1)), token1: addr(g(2)) });
        if (v.camelot) { Object.assign(s, { camelot: true, fee0: word(d, 2), fee1: word(d, 3), stableSwap: word(g(3), 0) !== 0n }); }
        else Object.assign(s, { feeNum: v.feeNum, feeDen: v.feeDen });
      } else {
        const d = g(0);
        Object.assign(s, { flavor: v.flavor, sqrtPriceX96: word(d, 0), tick: Number(sword(d, 1, 24)), liquidity: word(g(1), 0), tickSpacing: Number(sword(g(2), 0, 24)), fee: Number(word(g(3), 0)), token0: addr(g(4)), token1: addr(g(5)), words: new Map(), ticks: new Map() });
        if (!(s.tickSpacing > 0) || s.fee >= 1000000) throw new Miss('bad tickSpacing/fee');
        let c = Math.trunc(s.tick / s.tickSpacing); if (s.tick < 0 && s.tick % s.tickSpacing !== 0) c--;
        const w0 = c >> 8; const lo = w0 - radius; const hi = w0 + radius;
        s.window = [lo, hi];
        for (let w = lo; w <= hi; w++) words.push({ s, w, data: enc('tickBitmap', [w]) });
        v3.push(s);
      }
      out.set(s.address, s);
    } catch (e) { out.set(s.address, { ...base({ address: s.address, id: s.id, venueId: s.venueId, kind: s.kind }, v), unsupported: 'state read failed: ' + (e.why || e.message) }); }
  }
  const r2 = words.length ? await multicall(provider, words.map((x) => ({ to: x.s.address, data: x.data })), block, opts) : [];
  const tickCalls = [];
  words.forEach((x, i) => {
    if (x.s.unsupported) return;
    const r = r2[i];
    if (!r || !r.ok || String(r.data).length < 66) { x.s.unsupported = 'tickBitmap read failed'; return; }
    const bits = word(r.data, 0); x.s.words.set(x.w, bits);
    for (let b = bits, k = 0; b !== 0n; b >>= 1n, k++) if (b & 1n) tickCalls.push({ s: x.s, t: ((x.w << 8) + k) * x.s.tickSpacing });
  });
  const r3 = tickCalls.length ? await multicall(provider, tickCalls.map((x) => ({ to: x.s.address, data: enc('ticks', [x.t]) })), block, opts) : [];
  tickCalls.forEach((x, i) => {
    const r = r3[i];
    if (!r || !r.ok || String(r.data).length < 130) { x.s.unsupported = 'ticks read failed'; return; }
    x.s.ticks.set(x.t, { gross: word(r.data, 0), net: sword(r.data, 1, 128) });
  });
  for (const s of v3) if (s.unsupported) { s.words = new Map(); s.ticks = new Map(); }
  return out;
}
/** one pool (same three rounds) */
async function loadPool(provider, market, opts = {}) { return (await loadPools(provider, [market], opts)).get(String(market.address).toLowerCase()); }

// ───────────────────────────── verifier (the real counterpart) ─────────────────────────────
const QI = new ethers.Interface([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
  'function getAmountOut(uint256 amountIn, address tokenIn) view returns (uint256)',
]);
/**
 * Compare local quotes with the chain's own answer at the state's block: QuoterV2.quoteExactInputSingle (V3: amount
 * out AND the price after must be equal to the wei), the router's getAmountsOut (V2) or the Camelot pair's own
 * getAmountOut. market supplies quoter / router. amounts: [bigint] tried in both directions, or { tokenIn: [bigint] }.
 * Returns { ok, block, rows: [{ tokenIn, amountIn, local, real, match, why? }] }. ok needs ≥1 comparison and no mismatch;
 * opts.strict also fails when the local engine was unsure (null) where the chain answered.
 */
async function verify(provider, pool, amounts, market = {}, opts = {}) {
  const block = pool.syncedBlock; const rows = [];
  for (const [tin, tout] of [[pool.token0, pool.token1], [pool.token1, pool.token0]]) {
    const list = Array.isArray(amounts) ? amounts : amounts[tin] || amounts[ethers.getAddress(tin)] || []; // [..] or { token: [..] }
    for (const a of list) {
      const amountIn = BigInt(a);
      const loc = explain(pool, tin, amountIn, block);
      let real = null; let realSqrt = null; let err = null;
      try {
        if (pool.kind === 'v3') {
          const d = await provider.call({ to: market.quoter, data: QI.encodeFunctionData('quoteExactInputSingle', [{ tokenIn: tin, tokenOut: tout, amountIn, fee: pool.fee, sqrtPriceLimitX96: 0 }]), blockTag: block });
          const r = QI.decodeFunctionResult('quoteExactInputSingle', d); real = BigInt(r[0]); realSqrt = BigInt(r[1]);
        } else if (pool.camelot) {
          real = BigInt(QI.decodeFunctionResult('getAmountOut', await provider.call({ to: pool.address, data: QI.encodeFunctionData('getAmountOut', [amountIn, tin]), blockTag: block }))[0]);
        } else {
          const r = QI.decodeFunctionResult('getAmountsOut', await provider.call({ to: market.router, data: QI.encodeFunctionData('getAmountsOut', [amountIn, [tin, tout]]), blockTag: block }))[0];
          real = BigInt(r[r.length - 1]);
        }
      } catch (e) { err = String(e.shortMessage || e.message).slice(0, 120); }
      const row = { tokenIn: tin, amountIn, local: loc.ok ? loc.amountOut : null, real };
      if (err) { row.match = null; row.why = 'chain call failed: ' + err; }
      else if (!loc.ok) { row.match = null; row.why = 'local unsure: ' + loc.why; }
      else { row.match = loc.amountOut === real && (pool.kind !== 'v3' || loc.sqrtPriceX96After === realSqrt); if (pool.kind === 'v3') Object.assign(row, { sqrtLocal: loc.sqrtPriceX96After, sqrtReal: realSqrt }); }
      rows.push(row);
    }
  }
  const compared = rows.filter((r) => r.match !== null);
  const ok = compared.length > 0 && compared.every((r) => r.match) && (!opts.strict || rows.every((r) => r.match !== null || /chain call failed/.test(r.why)));
  return { ok, block, compared: compared.length, rows };
}

module.exports = {
  // math (exported for the vector tests)
  Miss, mulDiv, mulDivRoundingUp, divRoundingUp, getSqrtRatioAtTick, getTickAtSqrtRatio, getNextSqrtPriceFromInput, getNextSqrtPriceFromOutput,
  getAmount0Delta, getAmount1Delta, computeSwapStep, addDelta, nextInitializedTickWithinOneWord, swapExactIn, v2AmountOut,
  MIN_TICK, MAX_TICK, MIN_SQRT_RATIO, MAX_SQRT_RATIO, Q96,
  // state
  VENUES, TOPICS, T, loadPool, loadPools, multicall, apply, advance, needsRefresh, quote, explain, verify,
};
