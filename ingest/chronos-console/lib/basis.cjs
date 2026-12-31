// PURPOSE: Basis module or file in chronos-console.
'use strict';
// Cross-system basis: what a dYdX v4 perpetual is priced at against Arbitrum spot.
//
// The two systems share no infrastructure. dYdX v4 is its own Cosmos chain: its market data comes from a public
// indexer with no key and no gas, and no EVM arbitrage bot watching Arbitrum reads it. Arbitrum spot here is the Aave
// oracle the scanner already trusts for every size and every cap. Putting them side by side yields two measured
// numbers per asset:
//
//   basisBps        (perp − spot) / spot × 10,000 at this moment
//   fundingBpsPerDay  the funding rate the perp pays, × the 3 funding periods a day
//
// and their sum in absolute value, dislocationBps, is how much disagreement the two systems currently price in. That
// is all it is: a magnitude, not an expected return, and not an edge. It ranks where to look first; it never sizes a
// trade, never approves one, and never touches the flash-loan path. A perp premium with positive funding says the
// derivative is crowded long and longs are paying to hold it — a reason to look at that asset's on-chain pools now,
// not a promise that a spread exists there.
//
// Every ticker maps to a token this repository already carries (WETH from lib/live.cjs, ARB and LINK from the pools in
// venues.json). Nothing is invented: a dYdX market with no Arbitrum counterpart is reported as unmapped, not guessed.
const { ethers } = require('ethers');

const PAIRS = Object.freeze({
  'ETH-USD': { symbol: 'WETH', address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', decimals: 18, where: 'lib/live.cjs WETH' },
  'ARB-USD': { symbol: 'ARB', address: '0x912CE59144191C1204E64559FE8253a0e49E6548', decimals: 18, where: 'venues.json WETH/ARB pool' },
  'LINK-USD': { symbol: 'LINK', address: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', decimals: 18, where: 'venues.json LINK/WETH pool' },
});

const POOL_ABI = new ethers.Interface(['function ADDRESSES_PROVIDER() view returns (address)']);
const PROVIDER_ABI = new ethers.Interface(['function getPriceOracle() view returns (address)']);
const ORACLE_ABI = new ethers.Interface(['function getAssetPrice(address) view returns (uint256)']);

const FLAT_BPS = 1;

/** (perp − spot) / spot in bps, rounded to 0.01. Null when either side is not a positive price — never 0 in its place. */
function basisBps(perp, spot) {
  const p = Number(perp), s = Number(spot);
  if (!(p > 0) || !(s > 0)) return null;
  return Math.round(((p - s) / s) * 1e4 * 100) / 100;
}

/** A funding rate (fraction per funding period) as bps per day: 3 periods a day on dYdX v4. */
function fundingBpsPerDay(rate, periodsPerDay = 3) {
  // Number(null) is 0: a missing funding rate must stay missing, not become a measured zero
  if (rate === null || rate === undefined || rate === '') return null;
  const r = Number(rate);
  if (!Number.isFinite(r)) return null;
  const p = Number(periodsPerDay);
  return Math.round(r * (Number.isFinite(p) && p > 0 ? p : 3) * 1e4 * 100) / 100;
}

/** One asset's row: both measured numbers, plus how far apart the two systems are in total. */
function row({ ticker, perp, spot = null, fundingRate = null, openInterestUsd = null, volume24hUsd = null }) {
  const basis = basisBps(perp, spot);
  const carry = fundingBpsPerDay(fundingRate);
  const side = basis === null ? null : basis > FLAT_BPS ? 'perp premium' : basis < -FLAT_BPS ? 'perp discount' : 'flat';
  return {
    ticker, perp: Number(perp) || null, spot: Number(spot) || null, basisBps: basis,
    fundingRate: Number.isFinite(Number(fundingRate)) ? Number(fundingRate) : null, fundingBpsPerDay: carry,
    openInterestUsd: Number.isFinite(Number(openInterestUsd)) ? Number(openInterestUsd) : null,
    volume24hUsd: Number.isFinite(Number(volume24hUsd)) ? Number(volume24hUsd) : null,
    side, dislocationBps: basis === null ? (carry === null ? null : Math.abs(carry)) : Math.round((Math.abs(basis) + Math.abs(carry || 0)) * 100) / 100,
  };
}

/** Largest dislocation first. Ordering only: the caller may quote in this order; it may not size or approve on it. */
function order(rows) {
  return [...(rows || [])].sort((a, b) => (b.dislocationBps || 0) - (a.dislocationBps || 0));
}

/** ticker → dislocationBps, for a caller that wants a lookup rather than a sorted list. */
function prior(rows) {
  const m = new Map();
  for (const r of rows || []) if (Number.isFinite(r.dislocationBps)) m.set(r.ticker, r.dislocationBps);
  return m;
}

async function call(provider, to, iface, fn, args = []) {
  const out = await provider.call({ to, data: iface.encodeFunctionData(fn, args) });
  return iface.decodeFunctionResult(fn, out)[0];
}

/**
 * Arbitrum spot from the Aave oracle, resolved from the pool itself (pool → addresses provider → price oracle), so no
 * oracle address is written down here and a wrong one cannot be used. Returns 8-decimal USD prices per ticker.
 */
async function spot({ provider, pool, tickers = Object.keys(PAIRS) } = {}) {
  if (!provider) throw new Error('spot prices need a provider');
  const aavePool = pool || require('./networks.cjs').NETWORKS.arbitrum.aavePool;
  const addressesProvider = await call(provider, aavePool, POOL_ABI, 'ADDRESSES_PROVIDER');
  const oracle = await call(provider, addressesProvider, PROVIDER_ABI, 'getPriceOracle');
  const prices = {}, errors = {};
  for (const t of tickers) {
    const p = PAIRS[t];
    if (!p) { errors[t] = 'no Arbitrum token mapped for this ticker'; continue; }
    try {
      const raw = await call(provider, oracle, ORACLE_ABI, 'getAssetPrice', [p.address]);
      const usd = Number(raw) / 1e8;
      if (usd > 0) prices[t] = usd; else errors[t] = 'the oracle returned 0 for this asset (not in its universe?)';
    } catch (e) {
      errors[t] = `the oracle refused: ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 90)}`;
    }
  }
  return { oracle, pool: aavePool, prices, errors };
}

/**
 * The whole table: dYdX markets, their Arbitrum spot, and the basis between them. The indexer failing is an error,
 * never an empty table; a missing spot is reported per row with its reason.
 */
async function table({ fetch: f = globalThis.fetch, provider = null, pool = null, limit = 1000, tickers = Object.keys(PAIRS) } = {}) {
  const perps = await require('./dydx.cjs').markets({ fetch: f, limit });
  const byTicker = new Map(perps.map((m) => [m.ticker, m]));
  const wanted = tickers.filter((t) => byTicker.has(t));
  const sp = provider ? await spot({ provider, pool, tickers: wanted }) : { prices: {}, errors: {}, oracle: null, pool: null };
  const rows = wanted.map((t) => {
    const m = byTicker.get(t);
    return row({ ticker: t, perp: m.price, spot: sp.prices[t] ?? null, fundingRate: m.nextFundingRate, openInterestUsd: m.openInterestUsd, volume24hUsd: m.volume24hUsd });
  });
  return { at: new Date().toISOString(), oracle: sp.oracle, pool: sp.pool, rows: order(rows), unmapped: Object.keys(PAIRS).filter((t) => !byTicker.has(t)), spotErrors: sp.errors, prior: prior(rows) };
}

const f = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d }) : '—');

/** The table as terminal lines, with the limit of what it means said out loud. */
function lines(t) {
  const out = [`◆ dYdX v4 perp against Arbitrum spot · ${t.rows.length} mapped market(s) · spot: Aave oracle ${t.oracle || 'not read'}`];
  out.push('  ' + 'market'.padEnd(10) + 'perp'.padStart(12) + 'spot'.padStart(12) + 'basis'.padStart(9) + 'carry/day'.padStart(11) + 'dislocation'.padStart(12) + '  side');
  for (const r of t.rows) {
    out.push('  ' + r.ticker.padEnd(10) + f(r.perp).padStart(12) + f(r.spot).padStart(12)
      + (r.basisBps === null ? '—' : `${r.basisBps}`).padStart(9) + (r.fundingBpsPerDay === null ? '—' : `${r.fundingBpsPerDay}`).padStart(11)
      + (r.dislocationBps === null ? '—' : `${r.dislocationBps}`).padStart(12) + `  ${r.side || 'no spot'}`);
  }
  for (const [ticker, why] of Object.entries(t.spotErrors || {})) out.push(`  · ${ticker}: ${why}`);
  if (t.unmapped.length) out.push(`  · no dYdX market right now: ${t.unmapped.join(', ')}`);
  out.push('  basis = (perp − spot) / spot in bps; carry = funding × 3 periods a day, in bps; dislocation = |basis| + |carry|.');
  out.push('  This ranks where to look. It is a magnitude, not an expected return: it cannot size, approve or send anything.');
  return out;
}

module.exports = { PAIRS, FLAT_BPS, basisBps, fundingBpsPerDay, row, order, prior, spot, table, lines };
