// PURPOSE: Frontier module or file in chronos-console.
'use strict';
// Frontier: the pools the scanner cannot value, priced from their own contracts.
//
// The scan builds its universe from Aave's reserves (20 tokens), so a pool priced in an asset Aave's oracle does not
// quote is not just unquoted by us — it is invisible to every bot that gates on that oracle. Those pools are not
// hidden: their price is public. It needs a second reference (a vault's own convertToAssets, a pool's own spot) instead
// of an oracle lookup, and that is the whole barrier.
//
// Read-only by construction: it reads a public pool list (GeckoTerminal, no key), reads each outside pool's base token
// contract over your own RPC, and prints a ranked report. It never quotes, never signs and never touches the engine's
// scan. Nothing here is a recommendation: a wide gap on a thin pool is a trap, not a trade, which is why the depth
// floor is part of the filter and not a suggestion.
const { ethers } = require('ethers');

const GECKO = 'https://api.geckoterminal.com/api/v2/networks/arbitrum/pools';
const MIN_RESERVE_USD = 250000; // below this, a 20% "gap" is one wallet moving and back
const PAGES = 3;               // top pools by 24 h volume; the tail below this is thinner than one trade
const STABLE = new Set(['usdc', 'usdt', 'dai', 'usdc.e', 'usds', 'usde', 'pyusd', 'frax', 'lusd', 'gho', 'usdai', 'usdg', 'rlusd', 'usd+']);
const ABI = {
  erc4626: ['function convertToAssets(uint256 shares) view returns (uint256)', 'function asset() view returns (address)', 'function decimals() view returns (uint8)'],
  erc20: ['function decimals() view returns (uint8)', 'function symbol() view returns (string)'],
};

/** GeckoTerminal ids look like `arbitrum_0xabc…`; the cache and the chain use bare addresses. */
function idOf(x) { return String(x || '').replace(/^arbitrum_/i, '').toLowerCase(); }

/** True when at least one side of the pair is outside the universe this console can price from Aave. */
function outside(pair, known) {
  if (!Array.isArray(pair) || pair.length !== 2) return false;
  return !(known.has(String(pair[0]).toLowerCase()) && known.has(String(pair[1]).toLowerCase()));
}

/** Market price of one share against the vault's own NAV, in bps. Positive = the market pays more than the vault holds. */
function dislocationBps(priceUsd, navUsd) {
  if (!(priceUsd > 0) || !(navUsd > 0)) return null;
  return Math.round((priceUsd / navUsd - 1) * 10000);
}

/** Widest gap first; pools we could not price last, then the deepest. Never hides an unpriceable pool. */
function rank(rows) {
  return [...rows].sort((a, b) => {
    const x = a.dislocationBps === null || a.dislocationBps === undefined ? -1 : Math.abs(a.dislocationBps);
    const y = b.dislocationBps === null || b.dislocationBps === undefined ? -1 : Math.abs(b.dislocationBps);
    return y - x || b.reserveUsd - a.reserveUsd;
  });
}

function summarize(rows) {
  return {
    outside: rows.length,
    priced: rows.filter((r) => r.dislocationBps !== null && r.dislocationBps !== undefined).length,
    reserveUsd: Math.round(rows.reduce((s, r) => s + (r.reserveUsd || 0), 0)),
    widestBps: rows.reduce((m, r) => (r.dislocationBps !== null && Math.abs(r.dislocationBps) > Math.abs(m) ? r.dislocationBps : m), 0),
    minReserveUsd: MIN_RESERVE_USD,
  };
}

/** Top pools by 24 h volume, as { name, address, pair, reserveUsd, priceUsd, baseId, baseSymbol, quoteSymbol }. */
async function discover({ fetchImpl = globalThis.fetch, pages = PAGES, log = () => {} } = {}) {
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const r = await fetchImpl(`${GECKO}?page=${page}&sort=h24_volume_usd_desc`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (r.status === 429) { log(`page ${page}: rate-limited by the public pool list (stopped after ${out.length} pools)`); break; }
    if (!r.ok) throw new Error(`pool list answered HTTP ${r.status}`);
    const j = await r.json();
    for (const p of j.data || []) {
      const a = p.attributes || {}; const rel = p.relationships || {};
      const base = rel.base_token && rel.base_token.data ? rel.base_token.data.id : null;
      const quote = rel.quote_token && rel.quote_token.data ? rel.quote_token.data.id : null;
      const parts = String(a.name || '').split(' / ');
      out.push({
        name: a.name, address: String(a.address || '').toLowerCase(),
        pair: [idOf(base), idOf(quote)], baseId: idOf(base),
        baseSymbol: parts[0] || '', quoteSymbol: parts[1] || '',
        reserveUsd: Number(a.reserve_in_usd) || 0,
        priceUsd: Number(a.base_token_price_usd) || 0,
        vol24Usd: Number((a.volume_usd || {}).h24) || 0,
      });
    }
  }
  return out;
}

/**
 * The vault's own NAV per share, in USD, when the base token is an ERC-4626 share and its asset is a dollar.
 * Returns null when the token is not a vault (convertToAssets reverts) or the asset is not a stable we can value.
 */
async function navOf(provider, token) {
  const c = new ethers.Contract(token, ABI.erc4626, provider);
  const dec = Number(await c.decimals());
  const raw = await c.convertToAssets(10n ** BigInt(dec));
  const assetAddr = await c.asset();
  const asset = new ethers.Contract(assetAddr, ABI.erc20, provider);
  const [aDec, aSym] = await Promise.all([asset.decimals(), asset.symbol()]);
  const units = Number(ethers.formatUnits(raw, Number(aDec)));
  const sym = String(aSym).toLowerCase();
  return STABLE.has(sym) ? { navUsd: units, assetSymbol: aSym, shareDecimals: dec } : { navUsd: null, assetSymbol: aSym, shareDecimals: dec };
}

/** A dollar-pegged asset's reference is exactly $1 by definition; the gap then measures its depeg, not a NAV. */
function assumedNav(symbol) { return STABLE.has(String(symbol || '').toLowerCase()) ? 1 : null; }

/** Symbol and decimals straight from the token, so the report never trusts the pool list's label. */
async function metaOf(provider, token) {
  const c = new ethers.Contract(token, ABI.erc20, provider);
  const [dec, sym] = await Promise.all([c.decimals(), c.symbol()]);
  return { decimals: Number(dec), symbol: String(sym) };
}

/** Read-only run: known universe from the last scan, outside pools from the public list, NAV from each token's contract. */
async function run({ dataDir, rpcUrl, log = () => {}, fetchImpl = globalThis.fetch, pages = PAGES } = {}) {
  const fs = require('fs'); const path = require('path');
  const known = new Set();
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dataDir, 'markets_cache.json'), 'utf8'));
    for (const m of c.markets || []) for (const t of m.pair) known.add(String(t).toLowerCase());
  } catch (_) {
    throw new Error('no market cache: run chronos scan once so the universe this console can price is measured');
  }
  if (!known.size) throw new Error('the market cache holds no tokens: run chronos scan again');
  log(`known universe: ${known.size} tokens (Aave reserves)`);

  const pools = await discover({ fetchImpl, pages, log });
  log(`public pool list: ${pools.length} pools by 24 h volume`);
  const rows = pools
    .filter((p) => outside(p.pair, known) && p.reserveUsd >= MIN_RESERVE_USD)
    .map((p) => ({ ...p, navUsd: null, dislocationBps: null, priceable: false, why: 'not an ERC-4626 share of a dollar' }));

  if (rpcUrl && rows.length) {
    const provider = new ethers.JsonRpcProvider(rpcUrl, 42161, { staticNetwork: ethers.Network.from(42161) });
    for (const row of rows) {
      try {
        const n = await navOf(provider, row.baseId);
        if (n.navUsd) {
          row.navUsd = n.navUsd; row.priceable = true;
          row.dislocationBps = dislocationBps(row.priceUsd, n.navUsd);
          row.why = `NAV ${n.navUsd.toFixed(6)} ${n.assetSymbol} per share`;
        } else {
          row.why = `vault asset ${n.assetSymbol} is not a dollar we can value`;
        }
      } catch (_) {
        // not a vault: a dollar-pegged token still has a reference (its peg), which is what a depeg is measured against
        try {
          const m = await metaOf(provider, row.baseId);
          const nav = assumedNav(m.symbol);
          if (nav) { row.navUsd = nav; row.priceable = true; row.dislocationBps = dislocationBps(row.priceUsd, nav); row.why = `pegged dollar ${m.symbol} (assumed $1)`; }
        } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not a token we can read: reported, unpriceable, never dropped */ }
      }
    }
  } else if (!rpcUrl) {
    log('no ARB_RPC_URL: pools reported, NAV not read');
  }

  const ranked = rank(rows);
  const s = summarize(ranked);
  log('');
  log(`outside the priced universe: ${s.outside} pools · reserve $${(s.reserveUsd / 1e6).toFixed(1)}M · priced from their own contracts: ${s.priced}`);
  log('  RANK  POOL                                   RESERVE$      PRICE$      NAV$   GAP BPS  NOTE');
  ranked.forEach((r, i) => {
    const gap = r.dislocationBps === null || r.dislocationBps === undefined ? '—' : String(r.dislocationBps);
    log(`  ${String(i + 1).padStart(4)}  ${String(r.name).slice(0, 36).padEnd(36)} ${String(Math.round(r.reserveUsd)).padStart(10)} ${r.priceUsd ? r.priceUsd.toFixed(4).padStart(11) : '—'.padStart(11)} ${r.navUsd ? r.navUsd.toFixed(4).padStart(9) : '—'.padStart(9)} ${gap.padStart(8)}  ${r.why}`);
  });
  log('');
  log('A gap is a measurement, not a trade: depth, path into the contract and transfer behaviour decide whether it is real.');
  log('Nothing was sent. This command is read-only.');

  try {
    const d = path.join(dataDir); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'frontier.json'), JSON.stringify({ at: new Date().toISOString(), minReserveUsd: MIN_RESERVE_USD, summary: s, rows: ranked }, null, 2) + '\n');
    log(`saved: ${path.join(d, 'frontier.json')}`);
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* data dir not writable: the report was printed */ }
  return { summary: s, rows: ranked };
}

module.exports = { run, discover, assumedNav, outside, dislocationBps, rank, summarize, MIN_RESERVE_USD, PAGES, STABLE };
