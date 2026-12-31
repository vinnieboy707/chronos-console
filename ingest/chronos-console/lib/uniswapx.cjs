// PURPOSE: Uniswapx module or file in chronos-console.
'use strict';
// chronos uniswapx (unreleased): a READ-ONLY measurement of whether filling UniswapX orders on Arbitrum One would pay
// Chronos. Nothing is signed, sent or deployed: GET requests to Uniswap's Trading API and Etherscan, and eth_calls.
//
// Sources (read 2026-12-14):
//  · Orders: Trading API "Get gasless order status", GET https://trade-api.gateway.uniswap.org/v1/orders, header x-api-key
//    (developers.uniswap.org/docs/api-reference/get_order and its openapi.json). It has NO chainId parameter: every
//    order carries chainId, so orders not on 42161 are dropped here. Response GetOrdersResponse { requestId, orders,
//    cursor }; each UniswapXOrder requires encodedOrder, signature, nonce, orderId, orderStatus, chainId, type.
//  · Order type on Arbitrum One: Dutch_V3 ("Filling on Dutch V3 chains": Arbitrum, Arc, Avalanche, Base, BNB, Ink,
//    Monad, Robinhood Chain, Tempo, Unichain; Ethereum uses Dutch V2; Priority orders run on Base/Unichain only).
//  · Reactor: V3DutchOrderReactor 0xB274d5F4b833b61B340b654d600A864fB604a87c on Arbitrum (github.com/Uniswap/UniswapX
//    README, commit 4003bedf, 2026-12-08); confirmed a second way on Blockscout (verified as V3DutchOrderReactor,
//    emitting Fill logs). Every order's encodedOrder names its reactor; an order naming another one is refused.
//  · Resolution, ported line by line from src/reactors/V3DutchOrderReactor.sol, src/lib/NonlinearDutchDecayLib.sol,
//    src/lib/ExclusivityLib.sol, src/lib/MathExt.sol (same commit): cosigner overrides → gas adjustment → block decay
//    (piecewise-linear curve of ≤16 points, relativeBlocks packed as uint16s, rounding in the swapper's favour) →
//    exclusivity (exclusive filler until decayStartBlock; others only with exclusivityOverrideBps > 0, paying each
//    output × (10000 + bps) / 10000 rounded up). On Arbitrum the block is ArbSys.arbBlockNumber() (BlockNumberish.sol),
//    i.e. the L2 block number that eth_blockNumber returns.
//  · Fill event: Fill(bytes32 indexed orderHash, address indexed filler, address indexed swapper, uint256 nonce)
//    (src/base/ReactorEvents.sol). `filler` is msg.sender of the reactor: the filler's contract.
//  · Protocol fee: BaseReactor injects fee outputs when feeController is set, each at most MAX_FEE_BPS = 5
//    (src/base/ProtocolFees.sol). When it is set, the most it can take is charged (a bound, never a guess).
// Prices: the Aave oracle's prices at one block (lib/chain.cjs readAave), and only after the live price gate passes at
// that block (lib/livePriceGate.cjs: Chainlink fresh, sequencer up, TWAP and the Aave WETH price agree). A token Aave
// does not price is unpriced: its order is left out, never estimated. Gas: GAS_UNITS_ASSUMED × the node's gas price ×
// WETH's price. Every expected net here is a calculation at one block (netExpected, VOCABULARY.md §5), never a fill.
// History goes through the same Etherscan V2 reader as chronos liquidations (lib/liquidations.cjs EtherscanV2): its
// pacing (3 calls a second), its range splitting past 1,000 logs, and the shared per-host day cap (lib/daycap.cjs).
const { ethers } = require('ethers');
const { redact } = require('./safety.cjs');

const CHAIN_ID = 42161;
const API = 'https://trade-api.gateway.uniswap.org/v1/orders';
const REACTOR = '0xB274d5F4b833b61B340b654d600A864fB604a87c';
const FILL_TOPIC = ethers.id('Fill(bytes32,address,address,uint256)');
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const NATIVE = ethers.ZeroAddress; // CurrencyLibrary.NATIVE: an output in ETH (the filler unwraps WETH)
const MAX_FEE_BPS = 5n;
const BPS = 10000n;
const U256_MAX = (1n << 256n) - 1n;
const DOCS = {
  read: '2026-12-14', api: 'https://developers.uniswap.org/docs/api-reference/get_order', chains: 'https://developers.uniswap.org/docs/liquidity/uniswapx/filling/dutch-v3-chains/filling-on-dutch-v3-chains',
  repo: 'https://github.com/Uniswap/UniswapX (commit 4003bedf)', gapMs: 250, // 4 requests a second: under the 4/s the filler docs allow and the 6/s of the key
};
const DEFAULTS = { pages: 5, limit: 50, days: 7, timeoutMs: 20000 };
const GATE = { positiveSharePct: 10, medianNetExpectedUsd: 0.10, minPriced: 10 };
const REQUIRED = ['encodedOrder', 'signature', 'nonce', 'orderId', 'orderStatus', 'chainId', 'type'];

const ORDER_T = 'tuple(tuple(address reactor,address swapper,uint256 nonce,uint256 deadline,address additionalValidationContract,bytes additionalValidationData) info,address cosigner,uint256 startingBaseFee,'
  + 'tuple(address token,uint256 startAmount,tuple(uint256 relativeBlocks,int256[] relativeAmounts) curve,uint256 maxAmount,uint256 adjustmentPerGweiBaseFee) baseInput,'
  + 'tuple(address token,uint256 startAmount,tuple(uint256 relativeBlocks,int256[] relativeAmounts) curve,address recipient,uint256 minAmount,uint256 adjustmentPerGweiBaseFee)[] baseOutputs,'
  + 'tuple(uint256 decayStartBlock,address exclusiveFiller,uint256 exclusivityOverrideBps,uint256 inputAmount,uint256[] outputAmounts) cosignerData,bytes cosignature)';

class Refusal extends Error { constructor(kind, message, fix) { super(redact(message)); this.kind = kind; this.fix = fix; } }

// ---- math (MathExt.sol, solmate FixedPointMathLib) ----
const mulDivDown = (a, b, d) => (a * b) / d;
const mulDivUp = (a, b, d) => (a * b === 0n ? 0n : (a * b - 1n) / d + 1n);
const bound = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** MathExt.boundedSub: a − b (b signed), clamped to [min, max]; an overflow gives max, an underflow min */
function boundedSub(a, b, min, max) {
  let r;
  if (b < 0n) { const abs = -b; if (U256_MAX - abs < a) return max; r = a + abs; } else { if (a < b) return min; r = a - b; }
  return bound(r, min, max);
}
const boundedAdd = (a, b, min, max) => boundedSub(a, -b, min, max);

// ---- decay (NonlinearDutchDecayLib.sol) ----
function element(packed, n) { if (n >= 16) throw new Error('IndexOutOfBounds'); return Number((BigInt(packed) >> BigInt(n * 16)) & 0xffffn); }
function locate(curve, cur) {
  const amts = curve.relativeAmounts;
  if (element(curve.relativeBlocks, 0) >= cur) return [0, element(curve.relativeBlocks, 0), 0n, BigInt(amts[0])];
  const last = amts.length - 1;
  for (let i = 1; i <= last; i++) if (element(curve.relativeBlocks, i) >= cur) return [element(curve.relativeBlocks, i - 1), element(curve.relativeBlocks, i), BigInt(amts[i - 1]), BigInt(amts[i])];
  return [element(curve.relativeBlocks, last), element(curve.relativeBlocks, last), BigInt(amts[last]), BigInt(amts[last])];
}
function linear(kind) {
  // input: round so startAmount + delta is largest (swapper pays less); output: smallest (swapper receives more)
  return (sp, ep, cp, sa, ea) => {
    if (cp >= ep) return ea;
    if (cp < sp || ep <= sp) throw new Error('InvalidDecayCurve'); // Solidity reverts (underflow / division by zero)
    const el = BigInt(cp - sp), du = BigInt(ep - sp);
    if (ea < sa) return sa - (kind === 'input' ? mulDivDown(sa - ea, el, du) : mulDivUp(sa - ea, el, du));
    return sa + (kind === 'input' ? mulDivUp(ea - sa, el, du) : mulDivDown(ea - sa, el, du));
  };
}
/** decayed amount at blockNumberish: { curve, startAmount, decayStartBlock, block, min, max, kind: 'input'|'output' } */
function decay({ curve, startAmount, decayStartBlock, block, min, max, kind }) {
  if (curve.relativeAmounts.length > 16) throw new Error('InvalidDecayCurve');
  const s = BigInt(startAmount), d0 = BigInt(decayStartBlock), b = BigInt(block);
  if (d0 >= b || curve.relativeAmounts.length === 0) return bound(s, min, max);
  const delta = Number(b - d0 > 65535n ? 65535n : b - d0);
  const [sp, ep, sa, ea] = locate(curve, delta);
  return boundedSub(s, linear(kind)(sp, ep, delta, sa, ea), min, max);
}

// ---- the order ----
function decodeOrder(encoded) {
  const [o] = ethers.AbiCoder.defaultAbiCoder().decode([ORDER_T], encoded);
  const curve = (c) => ({ relativeBlocks: BigInt(c.relativeBlocks), relativeAmounts: c.relativeAmounts.map((x) => BigInt(x)) });
  return {
    info: { reactor: o.info.reactor, swapper: o.info.swapper, nonce: BigInt(o.info.nonce), deadline: BigInt(o.info.deadline), additionalValidationContract: o.info.additionalValidationContract },
    cosigner: o.cosigner, startingBaseFee: BigInt(o.startingBaseFee),
    baseInput: { token: o.baseInput.token, startAmount: BigInt(o.baseInput.startAmount), curve: curve(o.baseInput.curve), maxAmount: BigInt(o.baseInput.maxAmount), adjustmentPerGweiBaseFee: BigInt(o.baseInput.adjustmentPerGweiBaseFee) },
    baseOutputs: o.baseOutputs.map((x) => ({ token: x.token, startAmount: BigInt(x.startAmount), curve: curve(x.curve), recipient: x.recipient, minAmount: BigInt(x.minAmount), adjustmentPerGweiBaseFee: BigInt(x.adjustmentPerGweiBaseFee) })),
    cosignerData: { decayStartBlock: BigInt(o.cosignerData.decayStartBlock), exclusiveFiller: o.cosignerData.exclusiveFiller, exclusivityOverrideBps: BigInt(o.cosignerData.exclusivityOverrideBps), inputAmount: BigInt(o.cosignerData.inputAmount), outputAmounts: o.cosignerData.outputAmounts.map((x) => BigInt(x)) },
  };
}
const computeDelta = (adj, gasDeltaWei) => (gasDeltaWei >= 0n ? mulDivDown(adj, gasDeltaWei, 10n ** 9n) : -mulDivUp(adj, -gasDeltaWei, 10n ** 9n));

/**
 * What the reactor would resolve at `block` (V3DutchOrderReactor._resolve), for a filler at `filler` (null: not the
 * exclusive one). Throws with the reactor's own error name where it would revert.
 * → { input: { token, amount }, outputs: [{ token, amount, recipient }], exclusivity: { filler, untilBlock, overrideBps, state } }
 *   state: 'none' (no exclusive filler), 'ended', 'ours', 'override' (others pay +bps), 'strict' (only that filler).
 */
function resolve(order, { block, baseFee, timestamp, filler = null }) {
  if (timestamp !== undefined && order.info.deadline < BigInt(timestamp)) throw new Error('DeadlineReached');
  const o = JSON.parse(JSON.stringify(order, (k, v) => (typeof v === 'bigint' ? 'n' + v : v)), (k, v) => (typeof v === 'string' && /^n-?\d+$/.test(v) ? BigInt(v.slice(1)) : v)); // a deep copy (the reactor edits a memory copy)
  const cd = o.cosignerData;
  // _updateWithCosignerAmounts
  if (cd.inputAmount !== 0n) { if (cd.inputAmount > o.baseInput.startAmount) throw new Error('InvalidCosignerInput'); o.baseInput.startAmount = cd.inputAmount; }
  if (cd.outputAmounts.length !== o.baseOutputs.length) throw new Error('InvalidCosignerOutput');
  o.baseOutputs.forEach((x, i) => { const a = cd.outputAmounts[i]; if (a !== 0n) { if (a < x.startAmount) throw new Error('InvalidCosignerOutput'); x.startAmount = a; } });
  // _updateWithGasAdjustment: a higher base fee raises the input and lowers each output
  const gasDeltaWei = BigInt(baseFee) - o.startingBaseFee;
  if (o.baseInput.adjustmentPerGweiBaseFee !== 0n) o.baseInput.startAmount = boundedAdd(o.baseInput.startAmount, computeDelta(o.baseInput.adjustmentPerGweiBaseFee, gasDeltaWei), 0n, o.baseInput.maxAmount);
  for (const x of o.baseOutputs) if (x.adjustmentPerGweiBaseFee !== 0n) x.startAmount = boundedSub(x.startAmount, computeDelta(x.adjustmentPerGweiBaseFee, gasDeltaWei), x.minAmount, U256_MAX);
  const input = { token: o.baseInput.token, amount: decay({ curve: o.baseInput.curve, startAmount: o.baseInput.startAmount, decayStartBlock: cd.decayStartBlock, block, min: 0n, max: o.baseInput.maxAmount, kind: 'input' }) };
  const outputs = o.baseOutputs.map((x) => ({ token: x.token, recipient: x.recipient, amount: decay({ curve: x.curve, startAmount: x.startAmount, decayStartBlock: cd.decayStartBlock, block, min: x.minAmount, max: U256_MAX, kind: 'output' }) }));
  // ExclusivityLib.handleExclusiveOverrideBlock(order, exclusiveFiller, decayStartBlock, overrideBps, block)
  const ex = cd.exclusiveFiller; const none = ex === ethers.ZeroAddress;
  let state;
  if (none) state = 'none';
  else if (BigInt(block) > cd.decayStartBlock) state = 'ended';
  else if (filler && ex.toLowerCase() === String(filler).toLowerCase()) state = 'ours';
  else if (cd.exclusivityOverrideBps === 0n) state = 'strict';
  else { state = 'override'; for (const x of outputs) x.amount = mulDivUp(x.amount, BPS + cd.exclusivityOverrideBps, BPS); }
  return { input, outputs, exclusivity: { filler: none ? null : ex, untilBlock: cd.decayStartBlock, overrideBps: cd.exclusivityOverrideBps, state } };
}

// ---- the Trading API ----
const scrubKey = (s, key) => redact(key ? String(s).split(key).join('[key]') : String(s));
/** every open Dutch_V3 order on Arbitrum One, page by page (cursor), at most `pages` requests. Throws Refusal. */
async function fetchOpen({ key, fetchImpl = fetch, pages = DEFAULTS.pages, limit = DEFAULTS.limit, timeoutMs = DEFAULTS.timeoutMs, sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }), gapMs = DOCS.gapMs }) {
  if (!key) throw new Refusal('key', 'no UNISWAP_API_KEY on this device', 'chronos set UNISWAP_API_KEY (your Trading API key from developers.uniswap.org/dashboard), then chronos uniswapx');
  const out = { orders: [], seen: 0, otherChain: 0, otherType: 0, malformed: [], requests: 0, requestIds: [] };
  let cursor = null;
  for (let p = 0; p < pages; p++) {
    if (p) await sleep(gapMs);
    const q = new URLSearchParams({ orderStatus: 'open', orderType: 'Dutch_V3', limit: String(limit) }); if (cursor) q.set('cursor', cursor);
    let j = null;
    for (let attempt = 0; ; attempt++) {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
      let r;
      try { out.requests++; r = await fetchImpl(`${API}?${q}`, { headers: { 'x-api-key': key, accept: 'application/json' }, signal: ac.signal }); }
      catch (e) { clearTimeout(t); if (attempt < 1) { await sleep(1000); continue; } throw new Refusal('network', `Uniswap's Trading API did not answer: ${scrubKey(e.message, key).slice(0, 80)}`, 'check this phone\'s connection, then chronos uniswapx again'); }
      clearTimeout(t);
      if (r.status === 401 || r.status === 403) throw new Refusal('key', `Uniswap's Trading API refused the key (HTTP ${r.status})`, 'chronos set UNISWAP_API_KEY (check it at developers.uniswap.org/dashboard), then chronos uniswapx');
      if (r.status === 429) { if (attempt < 1) { await sleep(1000); continue; } throw new Refusal('rate', 'Uniswap\'s Trading API: too many requests (HTTP 429), twice', 'another program may be using the same key: wait a minute, then chronos uniswapx'); }
      if (!r.ok) { if (r.status >= 500 && attempt < 1) { await sleep(1000); continue; } throw new Refusal('api', `Uniswap's Trading API answered HTTP ${r.status}`, 'try again in a few minutes; if it persists run chronos assist'); }
      try { j = await r.json(); } catch (_) { throw new Refusal('schema', 'Uniswap\'s Trading API answered something that is not JSON', 'the API changed or a proxy answered: run chronos verify-real --only uniswapx-orders, then chronos assist'); }
      break;
    }
    if (!j || !Array.isArray(j.orders) || typeof j.requestId !== 'string') throw new Refusal('schema', 'Uniswap\'s answer lacks the documented orders and requestId', `the API no longer matches its docs (${DOCS.api}): nothing is priced from it. Run chronos assist`);
    out.requestIds.push(j.requestId);
    for (const x of j.orders) {
      out.seen++;
      const miss = REQUIRED.filter((f) => x[f] === undefined || x[f] === null);
      if (miss.length) { out.malformed.push({ orderId: x && x.orderId, why: 'missing ' + miss.join(', ') }); continue; }
      if (Number(x.chainId) !== CHAIN_ID) { out.otherChain++; continue; }
      if (x.type !== 'Dutch_V3') { out.otherType++; continue; }
      if (x.orderStatus !== 'open') continue;
      out.orders.push(x);
    }
    cursor = typeof j.cursor === 'string' && j.cursor ? j.cursor : null;
    if (!cursor || !j.orders.length) break;
  }
  return out;
}

/** an API order → its decoded order, or { skip } when it cannot be trusted (wrong reactor, disagreement with the JSON) */
function checkOrder(x) {
  let o; try { o = decodeOrder(x.encodedOrder); } catch (_) { return { skip: 'encodedOrder does not decode as a V3DutchOrder' }; }
  if (o.info.reactor.toLowerCase() !== REACTOR.toLowerCase()) return { skip: `names reactor ${o.info.reactor}, not the documented ${REACTOR}` };
  if (x.input && x.input.token && x.input.token.toLowerCase() !== o.baseInput.token.toLowerCase()) return { skip: 'the API\'s input token differs from the signed order' };
  if (Array.isArray(x.outputs) && x.outputs.length && x.outputs.length !== o.baseOutputs.length) return { skip: 'the API\'s outputs differ from the signed order' };
  if (o.baseInput.token === NATIVE) return { skip: 'native ETH input (not a V3 Dutch input)' };
  return { order: o };
}

// ---- pricing (pure) ----
const usd = (raw, p) => (p ? Number((BigInt(raw) * p.price8 * 10000n) / 10n ** BigInt(p.decimals)) / 1e12 : null);
const keyOf = (t) => (String(t).toLowerCase() === NATIVE ? WETH.toLowerCase() : String(t).toLowerCase());

/**
 * One order → its row. ctx: { block, baseFee, timestamp, filler, price(token) → { price8, decimals } | null,
 * bestOut(tokenIn, tokenOut, amountIn) → Promise<{ amountOut, route } | null>, gasUsd (number|null), premiumBps,
 * feeController (bool) }. Rows: status 'expired' | 'exclusive' | 'unsupported' | 'unpriced' | 'no route' | 'priced'.
 */
async function priceOrder(x, decoded, ctx) {
  const base = { orderId: x.orderId, input: decoded.baseInput.token };
  let r; try { r = resolve(decoded, { block: ctx.block, baseFee: ctx.baseFee, timestamp: ctx.timestamp, filler: ctx.filler }); }
  catch (e) { return { ...base, status: e.message === 'DeadlineReached' ? 'expired' : 'unsupported', why: e.message }; }
  const ex = r.exclusivity;
  if (ex.state === 'strict' || ex.state === 'override') return { ...base, status: 'exclusive', exclusiveFiller: ex.filler, untilBlock: ex.untilBlock.toString(), overrideBps: Number(ex.overrideBps), blocksLeft: Number(ex.untilBlock - BigInt(ctx.block)) + 1 };
  const outTokens = [...new Set(r.outputs.map((o) => keyOf(o.token)))];
  if (outTokens.length !== 1) return { ...base, status: 'unsupported', why: `${outTokens.length} output tokens (only one is priced per order)` };
  const out = outTokens[0]; const required = r.outputs.reduce((s, o) => s + o.amount, 0n);
  const row = { ...base, output: out, inputAmount: r.input.amount.toString(), required: required.toString(), native: r.outputs.some((o) => o.token === NATIVE) };
  const pIn = ctx.price(keyOf(r.input.token)), pOut = ctx.price(out), pEth = ctx.price(WETH.toLowerCase());
  if (!pIn || !pOut || !pEth || ctx.gasUsd === null || ctx.gasUsd === undefined) return { ...row, status: 'unpriced', why: [!pIn && 'input token', !pOut && 'output token', (!pEth || ctx.gasUsd === null || ctx.gasUsd === undefined) && 'gas'].filter(Boolean).join(', ') + ' has no checked price' };
  if (keyOf(r.input.token) === out) return { ...row, status: 'unsupported', why: 'input and output are the same token' };
  const q = await ctx.bestOut(keyOf(r.input.token), out, r.input.amount);
  if (!q || !(q.amountOut > 0n)) return { ...row, status: 'no route', why: 'no executable pool of ours quotes this pair' };
  const inUsd = usd(r.input.amount, pIn), reqUsd = usd(required, pOut);
  const diff = q.amountOut - required; const surplusUsd = diff < 0n ? -usd(-diff, pOut) : usd(diff, pOut);
  const flashFeeUsd = (inUsd * Number(ctx.premiumBps || 0)) / 1e4;
  const protocolFeeUsd = ctx.feeController ? (Math.max(inUsd, reqUsd) * Number(MAX_FEE_BPS)) / 1e4 : 0;
  const netExpectedUsd = surplusUsd - ctx.gasUsd - flashFeeUsd - protocolFeeUsd;
  return { ...row, status: 'priced', route: q.route, quotedOut: q.amountOut.toString(), inputUsd: inUsd, requiredUsd: reqUsd, surplusUsd, gasUsd: ctx.gasUsd, flashFeeUsd, protocolFeeUsd, netExpectedUsd, positive: netExpectedUsd > 0 };
}

const med = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
/** rows → counts, expected net per order, the share with a positive expected net after every cost, the exclusive ones apart */
function summarize(rows) {
  const by = (s) => rows.filter((r) => r.status === s);
  const priced = by('priced'), win = priced.filter((r) => r.positive);
  return { orders: rows.length, priced: priced.length, positive: win.length, sharePct: priced.length ? Math.round((win.length / priced.length) * 1000) / 10 : null,
    medianNetExpectedUsd: med(priced.map((r) => r.netExpectedUsd)), medianWinNetExpectedUsd: med(win.map((r) => r.netExpectedUsd)), totalWinNetExpectedUsd: win.reduce((s, r) => s + r.netExpectedUsd, 0),
    exclusive: by('exclusive').length, unpriced: by('unpriced').length, noRoute: by('no route').length, expired: by('expired').length, unsupported: by('unsupported').length };
}

// ---- history: the reactor's Fill logs (Etherscan V2 through chronos liquidations' reader: its pacing, paging and day cap) ----
function fillsOf(logs) {
  const fills = []; const seen = new Set();
  for (const l of logs || []) {
    if (!l || String(l.address).toLowerCase() !== REACTOR.toLowerCase() || !l.topics || l.topics[0] !== FILL_TOPIC || l.topics.length < 4) continue;
    const id = `${l.transactionHash}:${l.logIndex}`; if (seen.has(id)) continue; seen.add(id);
    fills.push({ orderHash: l.topics[1], filler: ethers.getAddress('0x' + l.topics[2].slice(26)).toLowerCase(), swapper: ethers.getAddress('0x' + l.topics[3].slice(26)).toLowerCase(), block: Number(BigInt(l.blockNumber)), tx: l.transactionHash });
  }
  return fills;
}
function competition(fills, { days = null, top = 5 } = {}) {
  const n = new Map(); for (const f of fills) n.set(f.filler, (n.get(f.filler) || 0) + 1);
  const ranked = [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([filler, count]) => ({ filler, count, sharePct: Math.round((count / fills.length) * 1000) / 10 }));
  const hhi = fills.length ? Math.round(ranked.reduce((s, r) => s + (r.count / fills.length) ** 2, 0) * 10000) : null;
  return { fills: fills.length, fillers: ranked.length, perDay: days ? Math.round((fills.length / days) * 10) / 10 : null, top: ranked.slice(0, top), top3SharePct: ranked.slice(0, 3).reduce((s, r) => s + r.sharePct, 0), hhi };
}
/** an error from the Etherscan reader → a Refusal with its own fix (the words are Etherscan's, read 2026-12-14) */
function etherscanRefusal(e) {
  const DC = require('./daycap.cjs');
  if (e instanceof DC.DayCapError) return new Refusal('budget', e.message, `wait for 00:00 UTC, or raise ${e.env} in your .env; then chronos uniswapx --history-only`);
  const t = String((e && e.message) || e);
  if (/too many invalid api key attempts/i.test(t)) return new Refusal('throttle', 'Etherscan: too many invalid API key attempts (a 30-second throttle on your address)', 'wait a minute, then chronos uniswapx');
  if (/invalid api key|missing\/invalid api key/i.test(t)) return new Refusal('key', 'Etherscan refused the key (Invalid API Key)', 'chronos set ETHERSCAN_API_KEY (a working key from etherscan.io/myapikey), then chronos uniswapx');
  if (/rate limit|HTTP 429/i.test(t)) return new Refusal('rate', 'Etherscan: rate limit reached', 'another program may be using the same key: wait a minute, then chronos uniswapx');
  return new Refusal('other', `Etherscan: ${redact(t).slice(0, 100)}`, 'run chronos uniswapx again; if it persists run chronos assist');
}
/**
 * The reactor's Fill logs over the last `days` through Etherscan V2 (chainid 42161) → competition. The reader is
 * chronos liquidations' (pacing, splitting a range that fills a 1,000-log page, the shared day cap: `cap`, default the
 * process-wide one). Throws Refusal; never sends anything.
 */
async function history({ key, days = DEFAULTS.days, fetchImpl = fetch, gapMs = 350, cap = null } = {}) {
  if (!key) throw new Refusal('key', 'no ETHERSCAN_API_KEY on this device', 'chronos set ETHERSCAN_API_KEY (a free key from etherscan.io/myapikey), then chronos uniswapx');
  const L = require('./liquidations.cjs');
  const es = new L.EtherscanV2(key, CHAIN_ID, { fetchImpl, gapMs, cap });
  try {
    const to = await es.head();
    const from = Math.max(0, to - Math.round(days * L.CHAINS.arbitrum.blocksPerDay));
    const logs = await es.logs(REACTOR, FILL_TOPIC, from, to);
    return { from, to, days, calls: es.calls, via: es.via, ...competition(fillsOf(logs), { days }) };
  } catch (e) { throw etherscanRefusal(e); }
}

/** GO only when enough fillable orders were priced, ≥10% of them have a positive expected net after every cost, at a median of ≥ $0.10 */
function verdict(sum, hist) {
  const notes = [];
  if (hist) notes.push(`competition: ${hist.fills} fills by ${hist.fillers} fillers in ${hist.days} days, top 3 took ${hist.top3SharePct.toFixed(1)}%`);
  if (sum && sum.unpriced) notes.push(`${sum.unpriced} order(s) unpriced (left out, never guessed)`);
  if (sum && sum.exclusive) notes.push(`${sum.exclusive} order(s) exclusive to another filler (counted apart)`);
  const tail = notes.length ? ' · ' + notes.join(' · ') : '';
  if (!sum) return { go: false, provisional: true, line: `NO VERDICT: open orders were not read${hist ? ' (history only)' : ''}` + tail };
  if (sum.priced < GATE.minPriced) return { go: false, provisional: true, line: `NO VERDICT YET: ${sum.priced} fillable order(s) priced, the gate needs ${GATE.minPriced}; run chronos uniswapx again later${tail}` };
  const m = sum.medianWinNetExpectedUsd;
  const go = sum.sharePct >= GATE.positiveSharePct && Number.isFinite(m) && m >= GATE.medianNetExpectedUsd;
  const ms = Number.isFinite(m) ? '$' + m.toFixed(2) : 'none';
  const line = `${go ? 'GO' : 'NO-GO'}: ${sum.positive} of ${sum.priced} fillable orders (${sum.sharePct}%) have a positive expected net (one block, a calculation, not a fill) after gas, the flash fee and any protocol fee, at a median expected net of ${ms} (gate: ${GATE.positiveSharePct}% at $${GATE.medianNetExpectedUsd.toFixed(2)})`;
  return { go, provisional: false, line: line + tail, gate: GATE };
}

// ---- the chain side, on the phone (read-only: eth_call and reads only) ----
async function chainContext({ get, venues, gasUnits }) {
  const C = require('./chain.cjs'); const { Batcher, multicallAvailable } = require('./batch.cjs'); const { RPC_KEYS } = require('./config.cjs');
  const rk = RPC_KEYS.find((k) => get(k)); if (!rk) throw new Refusal('rpc', 'no Arbitrum node in .env', 'chronos setup (or chronos set ARB_RPC_URL), then chronos uniswapx');
  const rpcUrl = get(rk);
  const provider = await C.connect({ rpcUrl, rpcBatchMax: require('./providers.cjs').batchMax(rpcUrl, get), envGet: get });
  const multicall = await multicallAvailable(provider); const lim = C.limiter(8);
  const head = await provider.getBlock('latest');
  const aave = await C.readAave(provider, lim, await C.resolveAavePool(provider), new Batcher(provider, { blockTag: head.number, multicall }));
  const prices = new Map(); for (const a of aave.assets) if (a.decimals !== null && a.price8 > 0n) prices.set(a.address, { price8: a.price8, decimals: a.decimals });
  // the live price gate at the same block: Chainlink fresh, sequencer up, TWAP agrees, the Aave WETH price within bounds.
  // It throws (fail closed) when any rule fails: nothing is priced on prices that are stale, unsure or unchecked.
  const wethP = prices.get(WETH.toLowerCase());
  const gateB = new Batcher(provider, { blockTag: head.number, multicall });
  try { await require('./livePriceGate.cjs').enforce({ call: async (to, data) => { const r = await gateB.call(to, data); if (!r.ok) throw new Error('eth_call reverted'); return r.data; }, block: head, aaveEthUsd: wethP ? Number(wethP.price8) / 1e8 : null }); }
  catch (e) { throw new Refusal('prices', redact(e.message).slice(0, 200), 'nothing is priced on unchecked prices: run chronos verify-real --only live-price-gate, then chronos uniswapx again'); }
  const { good } = await C.validateVenues(provider, { venues });
  const exec = good.filter((v) => v.executable);
  const R = new ethers.Contract(REACTOR, ['function feeController() view returns (address)'], provider);
  const fc = await R.feeController({ blockTag: head.number });
  const gasPrice = BigInt(await provider.send('eth_gasPrice', []));
  const eth = prices.get(WETH.toLowerCase());
  const gasUsd = eth && gasUnits > 0 ? usd(BigInt(Math.round(gasUnits)) * gasPrice, { price8: eth.price8, decimals: 18 }) : null;
  const batcher = new Batcher(provider, { blockTag: head.number, multicall, size: 200 }); const counter = { n: 0, fail: 0 };
  const quote = C.makeQuoter(provider, counter, batcher);
  const marketsFor = new Map();
  const markets = async (tokens) => {
    const k = tokens.slice().sort().join(','); if (!marketsFor.has(k)) marketsFor.set(k, C.discoverMarkets(provider, exec, tokens, lim, null, 0, new Batcher(provider, { blockTag: head.number, multicall, size: 400 })));
    return (await marketsFor.get(k)).filter((m) => m.executable && m.kind !== 'algebra' && m.routerUsable !== false);
  };
  /** the best amount out on our executable pools: direct, or through WETH or USDC (each leg quoted for real) */
  async function bestOut(tin, tout, amountIn) {
    const hubs = [WETH, USDC].map((h) => h.toLowerCase()).filter((h) => h !== tin && h !== tout);
    const ms = await markets([...new Set([tin, tout, ...hubs])].map((t) => ethers.getAddress(t)));
    const lc = (m) => m.pair.map((t) => t.toLowerCase());
    const on = (a, b) => ms.filter((m) => { const p = lc(m); return p.includes(a) && p.includes(b); });
    const tok = (t) => ethers.getAddress(t);
    const best = async (a, b, amt) => { let top = null; for (const m of on(a, b)) { const o = await quote(m, tok(a), tok(b), amt); if (o && (!top || o > top.out)) top = { out: o, m }; } return top; };
    let pick = null; const d = await best(tin, tout, amountIn); if (d) pick = { amountOut: d.out, route: [d.m.id] };
    for (const h of hubs) { const a = await best(tin, h, amountIn); if (!a) continue; const b = await best(h, tout, a.out); if (b && (!pick || b.out > pick.amountOut)) pick = { amountOut: b.out, route: [a.m.id, b.m.id] }; }
    return pick;
  }
  return { block: head.number + 1, headBlock: head.number, baseFee: head.baseFeePerGas || 0n, timestamp: head.timestamp, filler: null, price: (t) => prices.get(String(t).toLowerCase()) || null, bestOut, gasUsd, gasPriceGwei: Number(gasPrice) / 1e9, gasUnits, premiumBps: aave.premiumBps, feeController: fc !== ethers.ZeroAddress, venues: exec.map((v) => v.id), counter };
}

/**
 * The whole run. live: needs UNISWAP_API_KEY (+ your node); history: needs ETHERSCAN_API_KEY. Either part refuses on its
 * own with its fix; neither ever sends anything. → { live: { summary, rows, ... } | null, liveRefused, history | null,
 * historyRefused, verdict }
 */
async function run({ get, venues = [], days = DEFAULTS.days, pages = DEFAULTS.pages, historyOnly = false, fetchImpl = fetch, chain = chainContext, sleep, gapMs, cap = null } = {}) {
  const res = { live: null, liveRefused: null, history: null, historyRefused: null };
  if (!historyOnly) {
    try {
      const api = await fetchOpen({ key: get('UNISWAP_API_KEY'), fetchImpl, pages, ...(sleep ? { sleep } : {}) });
      const gasUnits = Number(get('GAS_UNITS_ASSUMED'));
      if (!(gasUnits > 0)) throw new Refusal('setting', 'GAS_UNITS_ASSUMED is not set: a fill\'s gas cannot be costed', 'chronos set GAS_UNITS_ASSUMED (your calibrated gas units; calibrate_gas.cjs), then chronos uniswapx');
      const checked = api.orders.map((x) => ({ x, ...checkOrder(x) }));
      const ctx = checked.some((c) => c.order) ? await chain({ get, venues, gasUnits }) : null;
      const rows = [];
      for (const c of checked) rows.push(c.skip ? { orderId: c.x.orderId, status: 'unsupported', why: c.skip } : await priceOrder(c.x, c.order, ctx));
      res.live = { at: ctx ? ctx.block : null, api: { requests: api.requests, seen: api.seen, arbitrum: api.orders.length, otherChain: api.otherChain, otherType: api.otherType, malformed: api.malformed }, ctx: ctx && { headBlock: ctx.headBlock, gasPriceGwei: ctx.gasPriceGwei, gasUnits, gasUsd: ctx.gasUsd, premiumBps: ctx.premiumBps, feeController: ctx.feeController, venues: ctx.venues }, rows, summary: summarize(rows) };
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      res.liveRefused = { kind: e.kind, message: e.message, fix: e.fix };
    }
  }
  try { res.history = await history({ key: get('ETHERSCAN_API_KEY'), days, fetchImpl, cap, ...(gapMs !== undefined ? { gapMs } : {}) }); }
  catch (e) { if (!(e instanceof Refusal)) throw e; res.historyRefused = { kind: e.kind, message: e.message, fix: e.fix }; }
  res.verdict = verdict(res.live && res.live.summary, res.history);
  return res;
}

module.exports = { CHAIN_ID, API, REACTOR, FILL_TOPIC, WETH, USDC, NATIVE, DOCS, DEFAULTS, GATE, ORDER_T, REQUIRED, Refusal, mulDivDown, mulDivUp, boundedSub, element, locate, decay, decodeOrder, resolve, fetchOpen, checkOrder, priceOrder, summarize, fillsOf, competition, etherscanRefusal, history, verdict, chainContext, run };
