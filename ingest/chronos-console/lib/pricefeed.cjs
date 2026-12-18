'use strict';
// Live price feeds behind the Aave V3 oracle (docs/PRICES.md). The Aave oracle's getAssetPrice() never says how old a
// price is, and for some reserves it returns a fixed number (MAI 0.953, LUSD / FRAX / GHO 1.00 on Arbitrum One in
// 2026-11). So every price the engine uses is checked against the Chainlink feed behind it, at startup and every scan:
//   chainlink  the oracle's source is a Chainlink feed (latestRoundData)
//   capped     a capped stable adapter (USDC, USDT, DAI): followed to its ASSET_TO_USD_AGGREGATOR feed
//   ratio      an LST ratio adapter (wstETH, rETH, weETH, ezETH, rsETH): checked through its BASE_TO_USD_AGGREGATOR
//              feed (ETH/USD)
//   fixed      a source with no Chainlink round data, or a constant answer (round 0): REFUSED, always
// A feed is fresh when answer > 0, its round is complete (answeredInRound >= roundId) and updatedAt is at most
// CHRONOS_PRICE_MAX_AGE_S old (default 90000 s: Chainlink's 24 h heartbeat + 1 h) at the block being priced.
// Every address is discovered from the oracle at run time (getSourceOfAsset, then the adapter's aggregator); none is
// written in this file. A refused asset gets price8 = 0n: it is never borrowed and never valued in USD, though it may
// still be a middle leg of a route.
const { ethers } = require('ethers');

const DEFAULT_MAX_AGE_S = 90000;
const IF = {
  oracle: new ethers.Interface(['function getSourceOfAsset(address) view returns (address)']),
  feed: new ethers.Interface(['function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)', 'function aggregator() view returns (address)']),
  capped: new ethers.Interface(['function ASSET_TO_USD_AGGREGATOR() view returns (address)']),
  ratio: new ethers.Interface(['function BASE_TO_USD_AGGREGATOR() view returns (address)']),
};

/** CHRONOS_PRICE_MAX_AGE_S from a settings reader, or the default; out of range (60 s – 48 h) → the default */
function maxAgeS(get = (k) => process.env[k]) {
  const v = get('CHRONOS_PRICE_MAX_AGE_S'); const n = Number(v);
  return v !== undefined && v !== '' && Number.isInteger(n) && n >= 60 && n <= 172800 ? n : DEFAULT_MAX_AGE_S;
}

/** one decoded call through a Batcher, or null when it reverted, returned nothing or does not decode */
async function read(b, to, iface, fn, args = []) {
  try {
    const r = await b.call(to, iface.encodeFunctionData(fn, args));
    if (!r || !r.ok || !r.data || r.data === '0x') return null;
    return iface.decodeFunctionResult(fn, r.data);
  } catch (_) { return null; }
}

/** Is this round fresh at nowSec? Pure. rd: [roundId, answer, startedAt, updatedAt, answeredInRound] → { ok, why, … } */
function judgeRound(rd, nowSec, maxAge) {
  if (!rd) return { ok: false, why: 'no Chainlink round data (fixed-price source)' };
  const roundId = BigInt(rd[0]), answer = BigInt(rd[1]), updatedAt = Number(BigInt(rd[3])), answeredInRound = BigInt(rd[4]);
  const ageS = Number(nowSec) - updatedAt;
  const base = { answer: answer.toString(), updatedAt, ageS, roundId: roundId.toString() };
  if (roundId === 0n || updatedAt === 0) return { ok: false, why: 'constant answer: no Chainlink round (fixed-price source)', ...base };
  if (answer <= 0n) return { ok: false, why: `answer ${answer} is not a price`, ...base };
  if (answeredInRound < roundId) return { ok: false, why: `round ${roundId} incomplete (answered in ${answeredInRound})`, ...base };
  if (ageS < -60) return { ok: false, why: `updated ${-ageS}s in the future`, ...base };
  if (!(Number.isFinite(maxAge) && maxAge > 0) || ageS > maxAge) return { ok: false, why: `stale: updated ${ageS}s ago (limit CHRONOS_PRICE_MAX_AGE_S ${maxAge}s)`, ...base };
  return { ok: true, why: null, ...base };
}

/** What kind of source is this, and which Chainlink feed stands behind it? → { kind, feed, aggregator } */
async function resolveSource(b, src) {
  if (!src || src === ethers.ZeroAddress) return { kind: 'none', feed: null };
  const rd = await read(b, src, IF.feed, 'latestRoundData');
  if (rd) { const ag = await read(b, src, IF.feed, 'aggregator'); return { kind: 'chainlink', feed: src, aggregator: ag ? String(ag[0]).toLowerCase() : null }; }
  const cap = await read(b, src, IF.capped, 'ASSET_TO_USD_AGGREGATOR');
  if (cap && cap[0] !== ethers.ZeroAddress) return { kind: 'capped', feed: String(cap[0]).toLowerCase() };
  const rat = await read(b, src, IF.ratio, 'BASE_TO_USD_AGGREGATOR');
  if (rat && rat[0] !== ethers.ZeroAddress) return { kind: 'ratio', feed: String(rat[0]).toLowerCase() };
  return { kind: 'fixed', feed: null };
}

/**
 * Check every asset's price source at one block. b: a Batcher pinned to that block · oracle: the Aave oracle address ·
 * assets: [{ address }] · nowSec: that block's timestamp · cache: Map(source → resolved, and asset:<address> → its last
 * good source) kept across scans; a source judged fixed is resolved again each scan, since a failed read looks fixed (a source
 * Aave governance replaces is resolved again). → Map(asset address → verdict { ok, why, kind, source, feed, … })
 */
async function check({ batcher: b, oracle, assets, nowSec, maxAge = maxAgeS(), cache = new Map() }) {
  const out = new Map();
  // A source read that fails (an RPC hiccup) is not "no source": try once more, then fall back to the source this
  // asset had at its last good read (the oracle changes a source only by Aave governance). The feed's round is still
  // read fresh at this block, so a price is never reused, only the address of the feed that gives it.
  const readSrc = async (a) => (await read(b, oracle, IF.oracle, 'getSourceOfAsset', [a.address])) || read(b, oracle, IF.oracle, 'getSourceOfAsset', [a.address]);
  const srcs = await Promise.all(assets.map(readSrc));
  const bySrc = new Map(); const unread = new Set();
  assets.forEach((a, i) => {
    const key = a.address.toLowerCase(); const memo = `asset:${key}`;
    let s = srcs[i] ? String(srcs[i][0]).toLowerCase() : null;
    if (s && s !== ethers.ZeroAddress.toLowerCase()) cache.set(memo, s);
    else if (!srcs[i]) { s = cache.get(memo) || null; if (!s) unread.add(key); }
    bySrc.set(key, s);
  });
  await Promise.all([...new Set([...bySrc.values()].filter(Boolean))].filter((s) => !cache.has(s) || cache.get(s).kind === 'fixed').map(async (s) => { cache.set(s, await resolveSource(b, s)); }));
  const feeds = [...new Set([...bySrc.values()].filter(Boolean).map((s) => cache.get(s)).filter((r) => r && r.feed).map((r) => r.feed))];
  const rounds = new Map(await Promise.all(feeds.map(async (f) => [f, (await read(b, f, IF.feed, 'latestRoundData')) || await read(b, f, IF.feed, 'latestRoundData')])));
  for (const [addr, s] of bySrc) {
    if (!s && unread.has(addr)) { out.set(addr, { ok: false, why: 'the oracle could not be read for its price source (RPC call failed twice)', kind: 'unread', source: null, feed: null }); continue; }
    if (!s || s === ethers.ZeroAddress.toLowerCase()) { out.set(addr, { ok: false, why: 'the oracle names no price source', kind: 'none', source: s, feed: null }); continue; }
    const r = cache.get(s) || { kind: 'fixed', feed: null };
    if (!r.feed) { out.set(addr, { ok: false, why: 'no Chainlink round data (fixed-price source)', kind: 'fixed', source: s, feed: null }); continue; }
    if (!rounds.get(r.feed)) { out.set(addr, { ok: false, why: 'the price feed could not be read (RPC call failed twice)', kind: 'unread', via: r.kind, source: s, feed: r.feed }); continue; }
    const j = judgeRound(rounds.get(r.feed), nowSec, maxAge);
    // a fixed source dressed as a feed: refused as fixed, not merely as stale
    const kind = j.why && /constant answer|no Chainlink round/.test(j.why) ? 'fixed' : r.kind;
    out.set(addr, { ...j, kind, via: r.kind, source: s, feed: r.feed });
  }
  return out;
}

/** Apply verdicts to assets in place: a refused price becomes 0n (never borrowed, never valued). → refused list */
function apply(assets, verdicts) {
  const refused = [];
  for (const a of assets) {
    if (a.decimals === null || a.decimals === undefined) continue;
    const v = verdicts.get(a.address.toLowerCase()) || { ok: false, why: 'price source not checked', kind: 'unknown' };
    a.feed = v; a.priceLive = !!v.ok;
    if (!v.ok) { a.price8 = 0n; a.priceRefused = v.why; refused.push({ address: a.address, symbol: a.symbol, kind: v.kind, why: v.why }); } else a.priceRefused = null;
  }
  return refused;
}

module.exports = { DEFAULT_MAX_AGE_S, IF, maxAgeS, judgeRound, resolveSource, check, apply };
