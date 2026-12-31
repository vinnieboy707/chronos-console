// PURPOSE: Dydx module or file in chronos-console.
'use strict';
// dYdX v4 market data, read-only, from the public indexer at indexer.dydx.trade.
//
// No key, no wallet, no signature: the indexer serves this to anyone, which is the point. dYdX v4 is its own Cosmos
// chain (not an EVM network), so nothing here touches the chain registry or the flash-loan path — it is market context,
// the same way a price feed is, and it is never treated as executable liquidity by this console.
//
// `fetch` is injectable so the parsing is tested without a network, and a failed indexer is an error, not an empty list.
const INDEXER = 'https://indexer.dydx.trade/v4';

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function normalise(markets, { limit = 25 } = {}) {
  return Object.entries(markets || {}).map(([ticker, m]) => ({
    ticker,
    status: m.status || 'UNKNOWN',
    price: num(m.oraclePrice),
    volume24hUsd: num(m.volume24H),
    openInterestUsd: num(m.openInterest),
    nextFundingRate: num(m.nextFundingRate),
    initialMarginFraction: num(m.initialMarginFraction),
    minOrderSize: num(m.minOrderSize ?? m.stepSize),
  }))
    .filter((m) => m.price !== null)
    .sort((a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0))
    .slice(0, limit);
}

/** Perpetual markets, largest 24 h volume first. Throws when the indexer refuses or answers garbage. */
async function markets({ fetch: f = globalThis.fetch, limit = 25, timeoutMs = 8000 } = {}) {
  if (typeof f !== 'function') throw new Error('no fetch available');
  const res = await f(`${INDEXER}/perpetualMarkets`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res || !res.ok) throw new Error(`dYdX indexer answered ${res ? res.status : 'nothing'}`);
  const body = await res.json();
  if (!body || typeof body !== 'object' || !body.markets) throw new Error('dYdX indexer returned no markets');
  return normalise(body.markets, { limit });
}

/** A funding/price snapshot for one market, straight from the same payload. */
async function market(ticker, opts = {}) {
  const all = await markets({ ...opts, limit: 1000 });
  const found = all.find((m) => m.ticker === String(ticker).toUpperCase());
  if (!found) throw new Error(`no dYdX market ${ticker}`);
  return found;
}

module.exports = { INDEXER, markets, market };
