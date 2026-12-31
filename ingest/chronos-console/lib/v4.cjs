// PURPOSE: V4 module or file in chronos-console.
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
// The official V4Quoter (0x8928074C…, the Arbitrum One address on Uniswap's v4 deployments page) answers from ANY
// account by eth_call. The 2026-12-07 note here said every quote reverted with empty data from an empty account; the
// cause was this file's calldata, not the quoter: it encoded the pre-release 4-argument shape (key, zeroForOne,
// amount, sqrtPriceLimitX96), whose selector V4Quoter does not have, so its fallback reverted with no data. The
// released IV4Quoter takes ONE struct, QuoteExactSingleParams{ poolKey, zeroForOne, uint128 exactAmount, bytes hookData }
// (github.com/uniswap/v4-periphery). Measured 2026-12-18 through Blockscout's read_contract on Arbitrum One: the struct
// call answered 0.01 WETH -> 15004444 USDC (gas estimate 42717) for WETH/USDC 0.05%, and the old 4-argument call
// reverted with '0x'. The listed (executable) pools keep the slot0 + liquidity math below; the pools found from
// Initialize logs are QUOTE-ONLY and are quoted by V4Quoter through eth_call (never sent): see "Quote-only" at the end.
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
  const id = keyHash({ currency0: a, currency1: b, fee, tickSpacing, hooks });
  if (!id) throw new Error('v4 poolId: tickSpacing does not fit an int24');
  return id;
}

/**
 * The PoolManager's own hash of a key exactly as given (PoolIdLibrary.toId: keccak256 of the five words), with no
 * sorting and no validity check. Only for checking an id a log already names: an Initialize log may carry a key this
 * engine refuses (a dynamic fee 0x800000, a hook), and the chain still hashed it. Never use it to BUILD a pool id:
 * poolId() is the strict one. → lower-case hex, or null when a field does not fit its word (uint24 fee, int24 spacing).
 */
function keyHash(k) {
  try {
    return ethers.keccak256(coder.encode(['address', 'address', 'uint24', 'int24', 'address'], [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks]));
  } catch (_) { return null; }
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
 * The official quoter by eth_call (never sent): IV4Quoter.quoteExactInputSingle(QuoteExactSingleParams). Returns the
 * amount out, or null on a revert or an answer that does not decode. The currencies are sorted here, so a caller can
 * pass them in any order; zeroForOne is relative to the sorted key.
 */
async function quoteWithQuoter(call, quoter, poolKey, zeroForOne, amountIn) {
  const [c0, c1] = [poolKey.currency0, poolKey.currency1].sort(SORT);
  const data = QI.encodeFunctionData('quoteExactInputSingle', [[[c0, c1, poolKey.fee, poolKey.tickSpacing, poolKey.hooks || ZERO], !!zeroForOne, BigInt(amountIn), '0x']]);
  const r = await call(quoter, data);
  const hex = typeof r === 'string' ? r : (r && r.ok ? r.data : null);
  if (!hex || hex === '0x' || hex.length < 130) return null;
  return decodeQuote(hex);
}


// ---------------------------------------------------------------------------------------------------------------------
// Quote-only (shadow) V4 pools, found from the PoolManager's own Initialize logs.
//
// The listed pools above are the ones a deployed ChronosFlashArbV3 can send (legMode 'pool'). Every other V4 pool is
// QUOTE-ONLY here: it is found, priced and quoted so the engine can say what a route through it would have paid, and it
// is never approved, encoded or sent (executable:false, quoteOnly:true; contractinfo.legMode, engine.buildRunParams and
// encode.cjs each refuse it on their own). Only pools the contract family could one day trade are kept: hookless
// (hooks == address(0)), static fee (no 0x800000 dynamic-fee flag) and ERC-20 on both sides, between tokens the scan
// already watches. Everything else is refused with its reason, never counted.
//
// Sources: Initialize(PoolId indexed id, Currency indexed currency0, Currency indexed currency1, uint24 fee, int24
// tickSpacing, IHooks hooks, uint160 sqrtPriceX96, int24 tick), LPFeeLibrary (DYNAMIC_FEE_FLAG 0x800000, MAX_LP_FEE
// 1e6) and ProtocolFeeLibrary.calculateSwapFee: github.com/uniswap/v4-core. StateView getSlot0 / getLiquidity / poolManager
// and IV4Quoter.quoteExactInputSingle(QuoteExactSingleParams): github.com/uniswap/v4-periphery. Arbitrum One addresses
// (PoolManager 0x360E68fa…9FB32, StateView 0x76Fd297e…e9990, V4Quoter 0x8928074C…C5219) from Uniswap's v4 deployments page
// (docs.uniswap.org/contracts/v4/deployments redirects to developers.uniswap.org/docs/protocols/v4/deployments; read
// 2026-12-18). They are NOT trusted from the page alone: checkAddresses() asks the chain (code at all three, and both
// back-pointers StateView.poolManager() and V4Quoter.poolManager() equal to the PoolManager) before any discovery, and
// the realcheck `v4-quote` does the same plus a real quote. The PoolManager was created in block 297842872
// (tx 0x6ef4f5c1…, 2025-01-21, read through Blockscout 2026-12-18), so no Initialize log can be older.
const DYNAMIC_FEE_FLAG = 0x800000;
const MAX_LP_FEE = 1000000;
const MAX_TICK_SPACING = 32767;             // v4-core TickMath: tickSpacing in [1, type(int16).max]
const MAX_U128 = (1n << 128n) - 1n;         // V4Quoter exactAmount is uint128
const QI = new ethers.Interface([
  'function poolManager() view returns (address)',
  'function quoteExactInputSingle(((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)',
]);
const SV = new ethers.Interface([
  'function poolManager() view returns (address)',
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128)',
]);
// PoolId / Currency / IHooks are bytes32- and address-sized, so this gives the same topic as IPoolManager.Initialize
const PMI = new ethers.Interface(['event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)']);
const INITIALIZE_TOPIC = PMI.getEvent('Initialize').topicHash;
const low = (a) => String(a || '').toLowerCase();
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ''));
const hexOf = (r) => (typeof r === 'string' ? r : (r && r.ok ? r.data : null));

/** Why this key cannot be a quote-only V4 market (the contract family's own refusals), or null when it can. */
function refuseKey(k) {
  if (!k || !isAddr(k.currency0) || !isAddr(k.currency1) || !isAddr(k.hooks)) return 'no readable pool key';
  if (low(k.hooks) !== ZERO) return `hooked pool (hooks ${low(k.hooks)}): a hook can change the amount, and ChronosFlashArbV3 refuses any leg with a hook`;
  if ((Number(k.fee) & DYNAMIC_FEE_FLAG) !== 0) return 'dynamic-fee pool (fee flag 0x800000): the fee is set per swap, so no static quote holds';
  if (!(Number.isInteger(k.fee) && k.fee >= 0 && k.fee < MAX_LP_FEE)) return `invalid static fee ${k.fee} (a V4 fee is 0..999999 pips)`;
  if (!(Number.isInteger(k.tickSpacing) && k.tickSpacing >= 1 && k.tickSpacing <= MAX_TICK_SPACING)) return `invalid tickSpacing ${k.tickSpacing} (1..32767)`;
  if (low(k.currency0) === ZERO || low(k.currency1) === ZERO) return 'native-ETH pool (currency address(0)): not an ERC-20, and V4 treats ETH and WETH as different currencies';
  if (!(BigInt(k.currency0) < BigInt(k.currency1))) return 'currencies not sorted (currency0 must be below currency1)';
  return null;
}

/** an Initialize log → { poolId, key, sqrtPriceX96, tick, block }; throws on a log that is not one */
function decodeInitialize(log) {
  if (!log || !Array.isArray(log.topics) || low(log.topics[0]) !== INITIALIZE_TOPIC) throw new Error('not a PoolManager Initialize log');
  const e = PMI.parseLog({ topics: log.topics, data: log.data });
  const key = { currency0: ethers.getAddress(e.args.currency0), currency1: ethers.getAddress(e.args.currency1), fee: Number(e.args.fee), tickSpacing: Number(e.args.tickSpacing), hooks: ethers.getAddress(e.args.hooks) };
  return { poolId: low(e.args.id), key, sqrtPriceX96: BigInt(e.args.sqrtPriceX96), tick: Number(e.args.tick), block: Number(log.blockNumber) };
}

/**
 * Initialize logs → { kept, refused }. A log whose id is not the hash of its own key is refused (it would name a pool
 * that does not exist). tokens (optional): only pools whose two currencies are both scan tokens are considered at all.
 */
function classifyInitLogs(logs, tokens = null) {
  const set = tokens ? new Set(tokens.map(low)) : null; const kept = [], refused = [];
  for (const l of logs || []) {
    let d; try { d = decodeInitialize(l); } catch (e) { refused.push({ poolId: null, key: null, why: 'unreadable log: ' + String(e.message).slice(0, 60) }); continue; }
    if (set && !(set.has(low(d.key.currency0)) && set.has(low(d.key.currency1)))) continue;
    // keyHash, not poolId: a dynamic-fee (or otherwise refused) key is a real pool the chain hashed, and must be refused
    // with its own reason, not throw out of the whole discovery
    const why = keyHash(d.key) !== d.poolId ? 'the logged poolId is not the hash of the logged key' : refuseKey(d.key);
    (why ? refused : kept).push(why ? { poolId: d.poolId, key: d.key, why } : d);
  }
  return { kept, refused };
}

/** the eth_getLogs filter: Initialize logs of this PoolManager whose currency0 AND currency1 are both scan tokens */
function initLogFilter(poolManager, tokens) {
  const t = [...new Set((tokens || []).filter(isAddr).map(low).filter((a) => a !== ZERO))].sort().map((a) => '0x' + a.slice(2).padStart(64, '0'));
  if (!isAddr(poolManager)) throw new Error('v4 Initialize filter: the PoolManager is not an address');
  if (t.length < 2) throw new Error('v4 Initialize filter: fewer than two scan tokens');
  return { address: poolManager, topics: [INITIALIZE_TOPIC, null, t, t] };
}

/**
 * Reads Initialize logs in block windows from `fromBlock` to `toBlock`. A window the node refuses is halved (down to
 * minSpan); below that the read stops and says why. At most maxChunks windows per call, so a first backfill is spread
 * over several discoveries instead of spent at once. A failed window is FAILED, never an empty one: scannedTo only
 * advances past windows that answered. → { logs, scannedTo, complete, calls, span, stopped }
 */
async function scanInitLogs({ getLogs, filter, fromBlock, toBlock, span = 2000000, minSpan = 10000, maxChunks = 6 }) {
  if (!(Number.isInteger(fromBlock) && Number.isInteger(toBlock))) throw new Error('v4 Initialize scan: fromBlock and toBlock must be block numbers');
  const logs = []; let from = fromBlock, chunks = 0, calls = 0, stopped = null; let w = Math.max(1, Math.floor(span));
  while (from <= toBlock && chunks < maxChunks) {
    const to = Math.min(from + w - 1, toBlock);
    calls++;
    try {
      const got = await getLogs({ ...filter, fromBlock: from, toBlock: to });
      if (!Array.isArray(got)) throw new Error('the node answered something that is not a list of logs');
      logs.push(...got); from = to + 1; chunks++;
    } catch (e) {
      const half = Math.floor(w / 2);
      if (half >= minSpan) { w = half; continue; }
      stopped = `eth_getLogs refused a ${w}-block window at block ${from} (${String((e && (e.shortMessage || e.message)) || e).slice(0, 80)})`;
      break;
    }
  }
  return { logs, scannedTo: from - 1, complete: from > toBlock, calls, span: w, stopped };
}

/** the swap fee V4 charges in one direction: ProtocolFeeLibrary.calculateSwapFee(protocolFee, lpFee) */
function swapFeePips(protocolFee, lpFee, zeroForOne) {
  const p = zeroForOne ? Number(protocolFee) & 0xfff : Number(protocolFee) >> 12;
  return p === 0 ? Number(lpFee) : p + Number(lpFee) - Math.floor((p * Number(lpFee)) / 1e6);
}

/** StateView.getSlot0 + getLiquidity through `call` (the batcher: one block) → { sqrtPriceX96, tick, protocolFee, lpFee, liquidity } or null */
async function readStateView(call, stateView, id) {
  const [r0, rl] = await Promise.all([call(stateView, SV.encodeFunctionData('getSlot0', [id])), call(stateView, SV.encodeFunctionData('getLiquidity', [id]))]);
  const h0 = hexOf(r0), hl = hexOf(rl);
  if (!h0 || !hl) return null;
  try {
    const s = SV.decodeFunctionResult('getSlot0', h0);
    return { sqrtPriceX96: BigInt(s[0]), tick: Number(s[1]), protocolFee: Number(s[2]), lpFee: Number(s[3]), liquidity: BigInt(SV.decodeFunctionResult('getLiquidity', hl)[0]) };
  } catch (_) { return null; }
}

/**
 * The venue's three addresses, asked on chain: code at each, and StateView.poolManager() and V4Quoter.poolManager()
 * both equal to the PoolManager. → { ok, why? }. `provider` needs getCode(addr) and call({ to, data }).
 */
async function checkAddresses(provider, v) {
  for (const k of ['poolManager', 'stateView', 'quoter']) if (!isAddr(v && v[k])) return { ok: false, why: `${k} missing or not an address in venues.json` };
  const codes = await Promise.all([v.poolManager, v.stateView, v.quoter].map((a) => provider.getCode(a)));
  const i = codes.findIndex((c) => !c || c === '0x');
  if (i >= 0) return { ok: false, why: 'no code at ' + [v.poolManager, v.stateView, v.quoter][i] };
  const back = async (to) => { try { return low(SV.decodeFunctionResult('poolManager', await provider.call({ to, data: SV.encodeFunctionData('poolManager') }))[0]); } catch (_) { return null; } };
  const [sv, q] = await Promise.all([back(v.stateView), back(v.quoter)]);
  if (sv !== low(v.poolManager)) return { ok: false, why: `StateView.poolManager() is ${sv || 'unreadable'}, not the configured PoolManager ${low(v.poolManager)}` };
  if (q !== low(v.poolManager)) return { ok: false, why: `V4Quoter.poolManager() is ${q || 'unreadable'}, not the configured PoolManager ${low(v.poolManager)}` };
  return { ok: true };
}

/** the key of a quote-only market, from its own fields (currencies sorted, hooks pinned to zero) */
function keyOf(m) {
  const [c0, c1] = [m.pair[0], m.pair[1]].sort(SORT);
  return { currency0: c0, currency1: c1, fee: Number(m.fee), tickSpacing: Number(m.tickSpacing), hooks: m.hooks || ZERO };
}

/** calldata for one V4Quoter quote on a quote-only market, or null when the market or the swap is not one it can quote */
function quoteCall(market, tokenIn, tokenOut, amountIn) {
  if (!market || market.kind !== 'v4' || !market.quoteOnly || !Array.isArray(market.pair)) return null;
  const k = keyOf(market);
  if (refuseKey(k) || poolId(k) !== low(market.poolId)) return null;
  const a = BigInt(amountIn);
  if (!(a > 0n) || a > MAX_U128) return null;
  const [i, o, c0, c1] = [low(tokenIn), low(tokenOut), low(k.currency0), low(k.currency1)];
  if (!((i === c0 && o === c1) || (i === c1 && o === c0))) return null;
  return QI.encodeFunctionData('quoteExactInputSingle', [[[k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks], i === c0, a, '0x']]);
}
/** amountOut from a quoteExactInputSingle answer (null when it is not one, or zero) */
function decodeQuote(data) {
  try { const out = BigInt(QI.decodeFunctionResult('quoteExactInputSingle', data)[0]); return out > 0n ? out : null; } catch (_) { return null; }
}

/** exact-input amount out from StateView state, inside one tick range, with the direction's full swap fee (lp + protocol); no margin */
function localQuote(st, zeroForOne, amountIn) {
  if (!st || !(st.liquidity > 0n) || !(st.sqrtPriceX96 > 0n)) return null;
  const q = quoteExactIn({ amountIn, sqrtPriceX96: st.sqrtPriceX96, liquidity: st.liquidity, lpFeePips: swapFeePips(st.protocolFee, st.lpFee, zeroForOne), zeroForOne });
  return q && !q.crossed ? q.amountOutRaw : null;
}

/** a real quote and a local estimate agree when they differ by no more than the pool's own fee (pips) on the real amount */
function withinFee(local, real, feePips) {
  if (local === null || local === undefined || real === null || real === undefined || !(BigInt(real) > 0n)) return false;
  const d = BigInt(local) > BigInt(real) ? BigInt(local) - BigInt(real) : BigInt(real) - BigInt(local);
  return d * 1000000n <= BigInt(real) * BigInt(Math.max(0, Number(feePips)));
}

let lastStatus = null;
/** what the last quote-only discovery did (shown in the scan's indicators), or null before the first */
function status() { return lastStatus; }

/**
 * Quote-only V4 markets between the scan's tokens. Addresses are checked on chain first; Initialize logs are read
 * incrementally (the cursor and every kept key live in cacheFile, so each discovery reads only new blocks); each kept
 * pool's state is read through StateView with `call` (the discovery batcher: one block, Multicall3), and a pool becomes
 * a market only when it has a price, holds liquidity now and its live lpFee equals its key's fee. Listed pools
 * (`exclude`, their poolIds) stay with the listed path. → { markets, refused, logs: { scannedTo, complete, calls, stopped } }
 */
async function discoverQuoteOnly({ provider, call, venue, tokens, cacheFile = null, exclude = new Set(), toBlock = null }) {
  const v = venue;
  const fromBlock = Number(v.initFromBlock);
  if (!Number.isInteger(fromBlock) || fromBlock <= 0) throw new Error('uniswap_v4: initFromBlock (the PoolManager creation block) is missing from venues.json');
  const chk = await checkAddresses(provider, v);
  if (!chk.ok) { lastStatus = { ok: false, why: chk.why }; throw new Error('uniswap_v4 quote-only discovery refused: ' + chk.why); }
  const filter = initLogFilter(v.poolManager, tokens);
  const fkey = `${low(v.poolManager)}|${filter.topics[2].join(',')}`;
  let cache = null;
  if (cacheFile) { try { cache = JSON.parse(require('fs').readFileSync(cacheFile, 'utf8')); } catch (_) { cache = null; } }
  if (!cache || cache.filter !== fkey || !Number.isInteger(cache.scannedTo)) cache = { filter: fkey, scannedTo: fromBlock - 1, kept: [], refused: 0 };
  const head = toBlock === null ? Number(await provider.getBlockNumber()) : Number(toBlock);
  const got = cache.scannedTo < head
    ? await scanInitLogs({ getLogs: (f) => provider.getLogs(f), filter, fromBlock: cache.scannedTo + 1, toBlock: head, span: Number(v.initLogSpan) || undefined, minSpan: Number(v.initLogMinSpan) || undefined, maxChunks: Number(v.initLogChunks) || undefined })
    : { logs: [], scannedTo: cache.scannedTo, complete: true, calls: 0, stopped: null };
  const c = classifyInitLogs(got.logs, tokens);
  const byId = new Map(cache.kept.map((k) => [k.poolId, k]));
  for (const k of c.kept) byId.set(k.poolId, { poolId: k.poolId, key: k.key, block: k.block });
  cache = { filter: fkey, scannedTo: got.scannedTo, kept: [...byId.values()], refused: (cache.refused || 0) + c.refused.length };
  if (cacheFile) { try { require('fs').mkdirSync(require('path').dirname(cacheFile), { recursive: true }); require('fs').writeFileSync(cacheFile, JSON.stringify(cache)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the cursor is optional: the next discovery reads again */ } }
  const tok = (a) => tokens.find((t) => low(t) === low(a));
  const markets = []; const refused = c.refused.slice();
  await Promise.all(cache.kept.filter((k) => !exclude.has(low(k.poolId))).map(async (k) => {
    const st = await readStateView(call, v.stateView, k.poolId);
    if (!st || st.sqrtPriceX96 === 0n || st.liquidity === 0n) return; // unread, not initialized or empty now: not a market
    if (st.lpFee !== k.key.fee) { refused.push({ poolId: k.poolId, key: k.key, why: `live lpFee ${st.lpFee} differs from the key's fee ${k.key.fee}` }); return; }
    markets.push({ id: `${v.id}:q:${k.poolId.slice(0, 10)}`, venueId: v.id, kind: 'v4', fee: k.key.fee, tickSpacing: k.key.tickSpacing, hooks: ZERO, poolId: k.poolId,
      pair: [tok(k.key.currency0), tok(k.key.currency1)], address: low(v.poolManager), poolManager: v.poolManager, stateView: v.stateView, quoter: v.quoter,
      executable: false, quoteOnly: true, router: null, factory: null });
  }));
  markets.sort((x, y) => (x.id < y.id ? -1 : 1));
  const logs = { scannedTo: got.scannedTo, head, complete: got.scannedTo >= head, calls: got.calls, stopped: got.stopped };
  lastStatus = { ok: true, markets: markets.length, keys: cache.kept.length, refused: cache.refused, ...logs };
  return { markets, refused, logs };
}

/** discovery failed: recorded for the indicators (the listed pools are unaffected) */
function noteFailure(e) { lastStatus = { ok: false, why: String((e && (e.shortMessage || e.message)) || e).slice(0, 160) }; }

/**
 * The real comparison the realcheck `v4-quote` makes: at ONE block (`call` is a batcher pinned to it), StateView's
 * state and V4Quoter's quote for each direction. → [{ zeroForOne, amountIn, real, local, feePips, ok }]
 */
async function quoteVsState({ call, venue, key, amounts }) {
  const id = poolId(key);
  const [st, ...reals] = await Promise.all([readStateView(call, venue.stateView, id), ...amounts.map((a) => quoteWithQuoter(call, venue.quoter, key, a.zeroForOne, a.amountIn))]);
  return amounts.map((a, i) => {
    const feePips = st ? swapFeePips(st.protocolFee, st.lpFee, a.zeroForOne) : null;
    const local = st ? localQuote(st, a.zeroForOne, a.amountIn) : null;
    return { zeroForOne: a.zeroForOne, amountIn: BigInt(a.amountIn), real: reals[i], local, feePips, ok: st !== null && withinFee(local, reals[i], feePips) };
  });
}

module.exports = { MARGIN_BPS, POOLS_SLOT, LIQUIDITY_OFFSET, EXTSLOAD, ZERO, Q96, MIN_SQRT_PRICE, MAX_SQRT_PRICE, poolId, keyHash, slotOf, decodeSlot0, decodeLiquidity, priceFromSqrt, rateAfterFee, swapLimit, quoteExactIn, readPool, quoteWithQuoter,
  DYNAMIC_FEE_FLAG, MAX_LP_FEE, MAX_U128, INITIALIZE_TOPIC, refuseKey, decodeInitialize, classifyInitLogs, initLogFilter, scanInitLogs, swapFeePips, readStateView, checkAddresses, keyOf, quoteCall, decodeQuote, localQuote, withinFee, discoverQuoteOnly, quoteVsState, status, noteFailure };
