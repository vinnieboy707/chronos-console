// PURPOSE: Live price gate module or file in chronos-console.
'use strict';
// Live price gate (Arbitrum One): before a scan decides anything, are the prices it is about to use live, fresh and sane?
// Read-only: it only makes eth_call reads through an injected call(to, data) -> Promise<hexString> (and, on an overridden
// test chain, one eth_getCode), so it has no ethers dependency, needs no key and sends nothing.
//
// check() -> { ok, reasons[] }. ok is true only when EVERY rule passes AND the caller declared the data source live.
// Nothing is skipped; an unreadable source is a failure (fail-closed), never a pass.
//
// Rules (sources: Chainlink's price-feed and L2 sequencer pages, Uniswap V3 oracle docs):
//   1. sequencer   Chainlink L2 Sequencer Uptime Feed: answer 0 = up, 1 = down; startedAt 0 = feed not initialised
//                  (Arbitrum only); after it comes back up, wait GRACE_PERIOD (Chainlink's example: 3600 s).
//   2. feed        each Chainlink feed: right contract (description), right decimals, answer > 0, updatedAt != 0
//                  (0 = round not complete), updatedAt not in the future, age <= heartbeat + buffer.
//   3. peg         USDC/USD within PEG_MAX_BPS of $1 (the cross-check below prices ETH in USDC).
//   4. cross-check Chainlink ETH/USD vs the Uniswap V3 WETH/USDC 0.05% pool TWAP (x USDC/USD) within MAX_DIVERGENCE_BPS.
//   5. provenance  the caller must declare provenance 'live'. 'simulated', 'recorded', 'stand-in' or anything else -> ok:false.
//                  (Self-declared: only enforce(), on a real RPC-backed call, declares 'live'.)
// enforce() is the trade-decision hook (lib/live.cjs snapshot()): it runs check() at the scan's own block, also compares
// the Aave oracle's WETH price (the price the engine trades on) with Chainlink ETH/USD, and THROWS (code PRICE_GATE) when
// the gate fails, so no trade decision is made on prices that are stale, unsure or unchecked. It costs 8 eth_calls
// (sequencer 1, ETH/USD 3, USDC/USD 3, TWAP 1), queued on the scan's block-pinned batcher in the same tick as the
// oracle reads, so they ride in the Multicall3 eth_call that already carries those.
// It is skipped (provenance 'simulated', no throw) only on a local test chain: the console's Aave pool or WETH address
// overridden AND eth_getCode at the scan block showing no code at the real Chainlink ETH/USD feed. An env setting alone
// never switches it off.

// --- Arbitrum One addresses (docs.chain.link price-feed addresses page, network=arbitrum; read 2026-11-27) ---
const FEEDS = {
  'ETH/USD': { address: '0x639Fe6ab55C921f74e7fac1ee960C0B6293ba612', description: 'ETH / USD', decimals: 8, heartbeatSec: 1755, deviationBps: 5 },
  'USDC/USD': { address: '0x50834F3163758fcC1Df9973b6e91f0F0F0434aD3', description: 'USDC / USD', decimals: 8, heartbeatSec: 255, deviationBps: 10 },
};
const SEQUENCER = '0xFdB631F5EE196F0ed6FAa767959853A9F217697D'; // docs.chain.link/data-feeds/l2-sequencer-feeds
// Uniswap V3 WETH/USDC(native) 0.05% pool = UniswapV3Factory.getPool(WETH, USDC, 500) on Arbitrum (read on chain).
// token0 = WETH (18 dec), token1 = USDC (6 dec), so 1.0001^tick * 10^(18-6) = USDC per WETH.
const TWAP_POOL = { address: '0xC6962004f452bE9203591991D15f6b388e09E8D0', dec0: 18, dec1: 6, baseIsToken0: true };

const DEFAULTS = {
  staleBufferSec: 60,        // allowance on top of the documented heartbeat (block time, update tx inclusion)
  futureSkewSec: 60,         // an updatedAt more than this ahead of "now" means our clock or the data is wrong
  sequencerGraceSec: 3600,   // Chainlink's L2 sequencer example GRACE_PERIOD_TIME
  pegMaxBps: 200,            // USDC more than 2% off $1: stop (judgment; the feed's own bound is $1.05 upper)
  twapWindowSec: 1800,       // 30-minute TWAP
  maxDivergenceBps: 100,     // 1% Chainlink vs DEX TWAP (judgment; see research note for the budget)
};

// --- selectors (verified against keccak256 in test/livepricegate.test.cjs) ---
const SEL = { latestRoundData: '0xfeaf968c', decimals: '0x313ce567', description: '0x7284e416', observe: '0x883bdbfd' };

const TWO256 = 1n << 256n, TWO255 = 1n << 255n;
const strip = (h) => (typeof h === 'string' && h.startsWith('0x') ? h.slice(2) : String(h || ''));
function word(hex, i) {
  const h = strip(hex); const s = h.slice(64 * i, 64 * (i + 1));
  if (s.length !== 64) throw new Error(`short return data (word ${i})`);
  return BigInt('0x' + s);
}
const toInt = (x) => (x >= TWO255 ? x - TWO256 : x);
const pad = (n) => BigInt(n).toString(16).padStart(64, '0');

function decodeRound(hex) {
  return { roundId: word(hex, 0), answer: toInt(word(hex, 1)), startedAt: word(hex, 2), updatedAt: word(hex, 3), answeredInRound: word(hex, 4) };
}
function decodeString(hex) {
  const off = Number(word(hex, 0)) / 32; const len = Number(word(hex, off));
  const h = strip(hex).slice(64 * (off + 1), 64 * (off + 1) + len * 2);
  return Buffer.from(h, 'hex').toString('utf8');
}
function encodeObserve(secondsAgos) {
  return SEL.observe + pad(32) + pad(secondsAgos.length) + secondsAgos.map(pad).join('');
}
function decodeObserve(hex) {
  const off = Number(word(hex, 0)) / 32; const len = Number(word(hex, off));
  const out = []; for (let i = 0; i < len; i++) out.push(toInt(word(hex, off + 1 + i)));
  return out; // tickCumulatives (int56, sign-extended)
}

/** USD per base token from two tick cumulatives `windowSec` apart (Uniswap: average tick -> 1.0001^tick). */
function twapPrice(tickCumOld, tickCumNew, windowSec, pool = TWAP_POOL) {
  const avgTick = Number(tickCumNew - tickCumOld) / windowSec;
  const p = Math.pow(1.0001, avgTick) * Math.pow(10, pool.dec0 - pool.dec1); // token1 per token0
  return { avgTick, price: pool.baseIsToken0 ? p : 1 / p };
}
const bps = (a, b) => (Math.abs(a - b) / b) * 10000;

async function safe(call, to, data) {
  try { const r = await call(to, data); if (typeof r !== 'string' || strip(r).length === 0) throw new Error('empty return'); return { ok: true, data: r }; }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
}

async function readFeed(call, name, f, now, cfg, reasons) {
  const [desc, dec, rd] = await Promise.all([safe(call, f.address, SEL.description), safe(call, f.address, SEL.decimals), safe(call, f.address, SEL.latestRoundData)]);
  if (!rd.ok) { reasons.push(`unreadable:${name} latestRoundData failed`); return null; }
  try {
    if (!desc.ok || decodeString(desc.data) !== f.description) reasons.push(`wrong-feed:${name} description is not "${f.description}"`);
    if (!dec.ok || Number(word(dec.data, 0)) !== f.decimals) reasons.push(`decimals-mismatch:${name} expected ${f.decimals}`);
    const r = decodeRound(rd.data);
    const updatedAt = Number(r.updatedAt); const ageSec = now - updatedAt; const maxAgeSec = f.heartbeatSec + cfg.staleBufferSec;
    if (r.answer <= 0n) reasons.push(`bad-answer:${name} answer ${r.answer} <= 0`);
    if (updatedAt === 0) reasons.push(`incomplete-round:${name} updatedAt is 0`);
    else if (updatedAt > now + cfg.futureSkewSec) reasons.push(`future-timestamp:${name} updatedAt ${updatedAt} is ${updatedAt - now}s ahead of now`);
    else if (ageSec > maxAgeSec) reasons.push(`stale:${name} age ${ageSec}s > max ${maxAgeSec}s (heartbeat ${f.heartbeatSec}s)`);
    return { price: Number(r.answer) / 10 ** f.decimals, updatedAt, ageSec, maxAgeSec, roundId: r.roundId.toString(), source: `chainlink:${f.address}` };
  } catch (e) { reasons.push(`unreadable:${name} ${e.message}`); return null; }
}

async function readSequencer(call, now, cfg, reasons) {
  const r = await safe(call, SEQUENCER, SEL.latestRoundData);
  if (!r.ok) { reasons.push('unreadable:sequencer uptime feed failed'); return null; }
  try {
    const d = decodeRound(r.data); const startedAt = Number(d.startedAt); const up = d.answer === 0n;
    if (!up) reasons.push(`sequencer-down:answer ${d.answer}`);
    if (startedAt === 0) reasons.push('sequencer-uninitialized:startedAt is 0');
    else if (up && now - startedAt <= cfg.sequencerGraceSec) reasons.push(`sequencer-grace:up for ${now - startedAt}s <= ${cfg.sequencerGraceSec}s`);
    return { up, startedAt, upForSec: startedAt ? now - startedAt : null };
  } catch (e) { reasons.push(`unreadable:sequencer ${e.message}`); return null; }
}

async function readTwap(call, cfg, reasons) {
  const r = await safe(call, TWAP_POOL.address, encodeObserve([cfg.twapWindowSec, 0]));
  if (!r.ok) { reasons.push(`twap-unavailable:observe failed (${r.error})`); return null; }
  try {
    const [c0, c1] = decodeObserve(r.data);
    if (c0 === undefined || c1 === undefined) throw new Error('observe returned fewer than 2 values');
    return { ...twapPrice(c0, c1, cfg.twapWindowSec), windowSec: cfg.twapWindowSec, source: `uniswap-v3-twap:${TWAP_POOL.address}` };
  } catch (e) { reasons.push(`twap-unavailable:${e.message}`); return null; }
}

/**
 * check(call, opts) -> { ok, rulesOk, reasons[], provenance, nowSec, sequencer, prices, twap, divergenceBps }
 * opts.provenance: 'live' | 'simulated' | 'recorded' | 'stand-in' (anything but 'live' makes ok false)
 * opts.nowSec: the reference time; pass the latest block's timestamp. Defaults to the local clock.
 * opts.thresholds: overrides of DEFAULTS.
 */
async function check(call, opts = {}) {
  if (typeof call !== 'function') throw new TypeError('check(call): call(to, data) is required');
  const cfg = { ...DEFAULTS, ...(opts.thresholds || {}) };
  const now = Number.isFinite(opts.nowSec) ? Math.floor(opts.nowSec) : Math.floor(Date.now() / 1000);
  const provenance = opts.provenance || 'unknown';
  const reasons = [];
  const [sequencer, eth, usdc, twap] = await Promise.all([
    readSequencer(call, now, cfg, reasons),
    readFeed(call, 'ETH/USD', FEEDS['ETH/USD'], now, cfg, reasons),
    readFeed(call, 'USDC/USD', FEEDS['USDC/USD'], now, cfg, reasons),
    readTwap(call, cfg, reasons),
  ]);
  if (usdc && bps(usdc.price, 1) > cfg.pegMaxBps) reasons.push(`depeg:USDC/USD ${usdc.price} is ${bps(usdc.price, 1).toFixed(1)} bps from $1 (max ${cfg.pegMaxBps})`);
  let divergenceBps = null;
  if (eth && usdc && twap) {
    const dexUsd = twap.price * usdc.price; divergenceBps = bps(dexUsd, eth.price); twap.usd = dexUsd;
    if (!(divergenceBps <= cfg.maxDivergenceBps)) reasons.push(`divergence:ETH/USD chainlink ${eth.price} vs dex twap ${dexUsd.toFixed(2)} = ${divergenceBps.toFixed(1)} bps > ${cfg.maxDivergenceBps}`);
  } else if (twap === null || eth === null || usdc === null) {
    reasons.push('divergence:cross-check could not run (a source is missing)');
  }
  const rulesOk = reasons.length === 0;
  if (provenance !== 'live') reasons.push(`not-live:provenance is "${provenance}"; only live data can pass the gate`);
  return { ok: rulesOk && provenance === 'live', rulesOk, reasons, provenance, nowSec: now, thresholds: cfg, sequencer, prices: { 'ETH/USD': eth, 'USDC/USD': usdc }, twap, divergenceBps };
}

/**
 * enforce({ call, block, addressOverride, getCode, aaveEthUsd }) -> the gate result; throws (code PRICE_GATE) when it fails.
 * call(to, data): an eth_call on the real RPC pinned to `block` (lib/live.cjs passes its scan-block batcher). Without an
 *   override the 8 reads are queued synchronously, before enforce first awaits, so a caller that starts enforce() in the
 *   same tick as other batcher reads gets them into the same Multicall3 eth_call.
 * block: { number, timestamp } of the scan; nowSec is the block's time, so every rule is judged at that block.
 * addressOverride: true when CHRONOS_AAVE_POOL or CHRONOS_WETH points the console away from the mainnet address. An env
 *   setting alone never switches the gate off: getCode(address, blockNumber) (eth_getCode on the same node, at the scan
 *   block) must also show that the real Chainlink ETH/USD feed has no code there ('0x'). Only then is it a local test
 *   chain: the gate is not run and the result is provenance 'simulated', ok false, never 'live'. If the feed has code
 *   (Arbitrum One, or a fork of it), the full gate runs and fails closed exactly as without the override; a getCode that
 *   fails or answers anything but '0x' also means the full gate.
 * aaveEthUsd: the Aave oracle's WETH price for this scan (USD), or a promise of it (awaited after the gate's reads are
 *   queued); more than maxDivergenceBps from Chainlink ETH/USD fails. null: not compared.
 */
const noCode = (code) => typeof code === 'string' && code.toLowerCase() === '0x';

async function enforce({ call, block, addressOverride = false, getCode = null, aaveEthUsd = null, thresholds = undefined, gate = check } = {}) {
  if (typeof call !== 'function' || !block) throw new TypeError('enforce: call and the scan block are required');
  if (addressOverride) {
    if (typeof getCode !== 'function') throw new TypeError('enforce: getCode is required when the Aave pool or WETH is overridden (the feed must be shown absent)');
    const feed = FEEDS['ETH/USD'].address;
    const code = await getCode(feed, block.number); // a failing read throws: fail closed, never "test chain"
    if (noCode(code)) return { ok: false, rulesOk: false, testChain: true, provenance: 'simulated', blockNumber: block.number, reasons: [`not-live:local test chain (address override and no Chainlink ETH/USD feed code at ${feed} in block ${block.number})`] };
    // the real feed is deployed here: this is Arbitrum One (or a fork of it) whatever the override says: full gate
  }
  const pending = gate(call, { nowSec: Number(block.timestamp), provenance: 'live', thresholds }); // reads queued now
  const aaveUsd = await aaveEthUsd;
  const r = await pending;
  const eth = r.prices && r.prices['ETH/USD'];
  if (aaveUsd !== null && aaveUsd !== undefined && eth) {
    const d = bps(Number(aaveUsd), eth.price); r.aaveDivergenceBps = d;
    if (!(d <= r.thresholds.maxDivergenceBps)) { r.reasons.push(`aave-divergence:Aave oracle WETH ${Number(aaveUsd).toFixed(2)} vs chainlink ETH/USD ${eth.price} = ${Number.isFinite(d) ? d.toFixed(1) : d} bps > ${r.thresholds.maxDivergenceBps}`); r.ok = false; r.rulesOk = false; }
  }
  r.blockNumber = block.number;
  if (!r.ok) throw Object.assign(new Error('live price gate: ' + r.reasons.join('; ') + ' (fail-closed: no trade decision on these prices)'), { code: 'PRICE_GATE', gate: r });
  return r;
}

module.exports = { check, enforce, noCode, FEEDS, SEQUENCER, TWAP_POOL, DEFAULTS, SEL, decodeRound, decodeString, encodeObserve, decodeObserve, twapPrice, pad };
