// PURPOSE: Cloud engine loop — one bounded, read-only scan pass on Arbitrum One for the scheduled Supabase tick.
// Cloud engine loop — one bounded, read-only scan pass on Arbitrum One for the scheduled Supabase tick.
//
// The full engine (lib/daemon.cjs) needs a long-lived Node process, its libraries and a local data folder, so it
// cannot run inside a Supabase Edge Function. This module is the part that can run there: on every tick it reads the
// chain at one pinned block, quotes a real USDC -> WETH -> USDC cycle across the three V3 venues with a working
// QuoterV2, prices each route with the Aave flash premium and gas, writes the heartbeat row (public.heartbeats,
// service `chronos-engine@supabase-cloud`), one scan row (public.cloud_scans) and every route with a positive net
// after fees and gas (public.opportunities). It holds no key, signs nothing and sends nothing: mode is SHADOW and
// `sends` is false. A failed chain read or a tick where no quote answers writes NO heartbeat, so the pg_cron watchdog
// (`public.chronos_cloud_watch`) reports it loudly and posts to ntfy.
//
// Every address and selector here was read from this repository (venues.json, .env, server/schema.sql) or read from
// Arbitrum One on 2026-12-27: Aave V3 oracle 0xb56c2F0B653B2e0b10C9b928C8580Ac5Df02C7C7 through the addresses
// provider 0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb, and FLASHLOAN_PREMIUM_TOTAL() = 5 bps.
export const SERVICE = 'chronos-engine@supabase-cloud';
export const STALE_SEC = 300;
export const CHAIN_ID = 42161;
export const CONTRACT = '0x31837899Aa8e17a5EF802A17e86149216545D076';

// Public Arbitrum One endpoints in order; the same idea as deploy/worker.js. A transport only, never a key.
export const RPC_URLS = [
  'https://arb1.arbitrum.io/rpc',
  'https://arbitrum-one-rpc.publicnode.com',
  'https://arbitrum-one.public.blastapi.io',
];

const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const AAVE_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const AAVE_ORACLE = '0xb56c2F0B653B2e0b10C9b928C8580Ac5Df02C7C7';
// The three V3 venues in venues.json whose QuoterV2 answered a 1000 USDC WETH/USDC 500 quote on 2026-12-27.
export const VENUES = [
  { id: 'uniswap_v3', quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e' },
  { id: 'pancake_v3', quoter: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997' },
  { id: 'sushi_v3', quoter: '0x0524E833cCD057e4d7A296e3aaAb9f7675964Ce1' },
];
const FEE = 500; // 0.05% WETH/USDC tier on all three venues (venues.json feeTiers)
export const SIZE_USD = 200; // first rung of SIZE_LADDER_USD; a size, not a price
export const SIZE_USDC_RAW = 200_000_000n; // 200 USDC at 6 decimals
const GAS_UNITS = 900000n; // GAS_UNITS_ASSUMED documented default in .env and docs/CONFIGURATION.md

// Function selectors, computed with ethers Interface over the exact signatures on 2026-12-27.
const SEL_OWNER = '0x8da5cb5b'; // owner()
const SEL_PAUSED = '0x5c975abb'; // paused()
const SEL_PREMIUM = '0x074b2e43'; // FLASHLOAN_PREMIUM_TOTAL() on the Aave V3 pool
const SEL_PRICE = '0xb3596f07'; // getAssetPrice(address) on the Aave V3 oracle
const SEL_QUOTE = '0xc6a5026a'; // quoteExactInputSingle((address,address,uint256,uint24,uint160)) on QuoterV2

const why = (e) => String((e && e.message) || e || 'unknown error').slice(0, 200);
const iso = (ms) => new Date(ms).toISOString();
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const isHex = (v, min = 2) => typeof v === 'string' && /^0x[0-9a-fA-F]*$/.test(v) && v.length >= min;
const word = (v) => {
  const h = BigInt(v).toString(16);
  if (h.length > 64) throw new Error('ABI word overflow');
  return h.padStart(64, '0');
};
const padAddr = (a) => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(a))) throw new Error('not an address: ' + String(a).slice(0, 42));
  return '0'.repeat(24) + String(a).slice(2).toLowerCase();
};
const wordToBig = (hex) => {
  if (!isHex(hex, 3)) throw new Error('expected a hex quantity, got ' + String(hex).slice(0, 24));
  return BigInt(hex);
};
export const quoteData = (tin, tout, amountIn, fee) => '0x' + SEL_QUOTE.slice(2) + padAddr(tin) + padAddr(tout) + word(amountIn) + word(fee) + word(0n);
// QuoterV2 returns four 32-byte words: amountOut, sqrtPriceX96After, initializedTicksCrossed, gasEstimate.
export const decodeAmountOut = (hex) => {
  if (!isHex(hex, 2 + 64 * 4) || hex.length !== 2 + 64 * 4) throw new Error('quote result is not four words (got ' + String(hex).length + ' chars)');
  return BigInt('0x' + hex.slice(2, 66));
};

/** One JSON-RPC batch, trying each endpoint in order. Throws when no endpoint answered a full, shaped batch. */
async function rpcTransport(urls, calls, fetchImpl, timeoutMs) {
  const body = calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, method: c.method, params: c.params }));
  let last = null;
  for (const url of urls) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: ac.signal });
      if (!r.ok) { last = new Error(`HTTP ${r.status}`); continue; }
      const json = await r.json();
      const rows = Array.isArray(json) ? json : [json];
      if (rows.length !== calls.length) throw new Error(`short answer: ${rows.length} of ${calls.length} calls`);
      const by = new Map(rows.map((row) => [row && row.id, row]));
      return calls.map((c, i) => {
        const row = by.get(i + 1);
        if (!row) throw new Error(`no answer for call ${i + 1} (${c.method})`);
        return row;
      });
    } catch (e) {
      last = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${urls.length} RPC endpoint(s) failed; last: ${why(last)}`);
}

/** Strict batch: any row error fails the whole required read. */
async function rpcStrict(urls, calls, fetchImpl, timeoutMs) {
  const rows = await rpcTransport(urls, calls, fetchImpl, timeoutMs);
  return rows.map((row, i) => {
    if (row.error) throw new Error(`${calls[i].method}: ${String(row.error.message || 'RPC error').slice(0, 120)}`);
    return row.result;
  });
}

/** Loose batch: each quote may revert (no pool, no liquidity) and is reported as failed, not as zero. */
async function rpcLoose(urls, calls, fetchImpl, timeoutMs) {
  const rows = await rpcTransport(urls, calls, fetchImpl, timeoutMs);
  return rows.map((row) => (row.error ? { ok: false, why: String(row.error.message || 'RPC error').slice(0, 120) } : { ok: true, result: row.result }));
}

/**
 * One cloud pass. Resolves an object and never throws:
 *   { ok: true, status: 200, pass, block, scan: { best, opportunities, routesQuoted, routesFailed }, loop }
 *   { ok: false, status: 502|503, why }   — no heartbeat was written
 */
export async function runCloudPass({ fetchImpl = globalThis.fetch, now = Date.now(), supabaseUrl, serviceKey, version = null, rpcUrls = RPC_URLS, timeoutMs = 8000 } = {}) {
  const fail = (status, whyText) => ({ ok: false, status, why: whyText });
  if (typeof fetchImpl !== 'function') return fail(503, 'no fetch implementation');
  if (!supabaseUrl || !serviceKey) return fail(503, 'SUPABASE_URL or the service key is not set on this function');
  const base = String(supabaseUrl).replace(/\/+$/, '');
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 8000;
  const urls = Array.isArray(rpcUrls) && rpcUrls.length ? rpcUrls : RPC_URLS;

  // 1. Chain head and contract state at one pinned block. Any failure fails the pass: no heartbeat.
  let block, gasPriceWei, chainId, owner, paused, premiumBps, ethUsd;
  let firstLeg, pairs, secondOut;
  try {
    const [chainHex, blockHex, gasHex] = await rpcStrict(urls, [
      { method: 'eth_chainId', params: [] },
      { method: 'eth_blockNumber', params: [] },
      { method: 'eth_gasPrice', params: [] },
    ], fetchImpl, timeout);
    chainId = Number(wordToBig(chainHex));
    if (chainId !== CHAIN_ID) throw new Error(`this RPC is chain ${chainId}, not Arbitrum One (42161)`);
    block = Number(wordToBig(blockHex));
    if (!Number.isSafeInteger(block) || block <= 0) throw new Error('block number is not a positive integer');
    gasPriceWei = wordToBig(gasHex);
    if (gasPriceWei <= 0n) throw new Error('gas price is zero');
    const tag = '0x' + block.toString(16);
    const [ownerHex, pausedHex, premiumHex] = await rpcStrict(urls, [
      { method: 'eth_call', params: [{ to: CONTRACT, data: SEL_OWNER }, tag] },
      { method: 'eth_call', params: [{ to: CONTRACT, data: SEL_PAUSED }, tag] },
      { method: 'eth_call', params: [{ to: AAVE_POOL, data: SEL_PREMIUM }, tag] },
    ], fetchImpl, timeout);
    owner = '0x' + wordToBig(ownerHex).toString(16).padStart(40, '0');
    paused = wordToBig(pausedHex) !== 0n;
    premiumBps = Number(wordToBig(premiumHex));
    if (!Number.isFinite(premiumBps) || premiumBps < 0 || premiumBps > 1000) throw new Error(`flash premium is not a sane bps value: ${premiumBps}`);
    const [ethUsdHex] = await rpcStrict(urls, [
      { method: 'eth_call', params: [{ to: AAVE_ORACLE, data: SEL_PRICE + padAddr(WETH) }, tag] },
    ], fetchImpl, timeout);
    ethUsd = Number(wordToBig(ethUsdHex)) / 1e8;
    if (!Number.isFinite(ethUsd) || ethUsd <= 0) throw new Error('Aave ETH price is not positive');

    // 2. Real quotes: USDC -> WETH on each venue, then WETH -> USDC on every other venue, all at the pinned block.
    const firstRes = await rpcLoose(urls, VENUES.map((v) => ({ method: 'eth_call', params: [{ to: v.quoter, data: quoteData(USDC, WETH, SIZE_USDC_RAW, FEE) }, tag] })), fetchImpl, timeout);
    firstLeg = VENUES.map((v, i) => {
      if (!firstRes[i].ok) return { venue: v.id, quoter: v.quoter, out: null, why: firstRes[i].why };
      try {
        const out = decodeAmountOut(firstRes[i].result);
        return out > 0n ? { venue: v.id, quoter: v.quoter, out, why: null } : { venue: v.id, quoter: v.quoter, out: null, why: 'quote returned zero' };
      } catch (e) {
        return { venue: v.id, quoter: v.quoter, out: null, why: why(e) };
      }
    });
    pairs = [];
    for (const a of firstLeg) {
      for (const v of VENUES) {
        if (a.venue !== v.id && a.out !== null) pairs.push({ from: a.venue, to: v.id, toQuoter: v.quoter, wethRaw: a.out });
      }
    }
    const secondRes = pairs.length
      ? await rpcLoose(urls, pairs.map((p) => ({ method: 'eth_call', params: [{ to: p.toQuoter, data: quoteData(WETH, USDC, p.wethRaw, FEE) }, tag] })), fetchImpl, timeout)
      : [];
    secondOut = secondRes;
  } catch (e) {
    return fail(503, 'chain or quote read failed: ' + why(e));
  }

  // 3. Price every measured route. Failed quotes are counted and shown, never treated as a zero output.
  const routes = [];
  let routesQuoted = 0;
  let routesFailed = firstLeg.filter((f) => f.out === null).length;
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    const r = secondOut[i];
    if (!r || !r.ok) { routesFailed++; routes.push({ route: `${p.from}>${p.to}`, netUsd: null, error: (r && r.why) || 'no quote answer' }); continue; }
    let outRaw;
    try {
      outRaw = decodeAmountOut(r.result);
    } catch (e) {
      routesFailed++;
      routes.push({ route: `${p.from}>${p.to}`, netUsd: null, error: why(e) });
      continue;
    }
    if (outRaw <= 0n) { routesFailed++; routes.push({ route: `${p.from}>${p.to}`, netUsd: null, error: 'quote returned zero' }); continue; }
    routesQuoted++;
    const grossUsd = round6(Number(outRaw - SIZE_USDC_RAW) / 1e6);
    const premiumUsd = round6(Number(SIZE_USDC_RAW) * premiumBps / 1e4 / 1e6);
    const gasUsd = round6(Number(gasPriceWei) * Number(GAS_UNITS) / 1e18 * ethUsd);
    const netUsd = round6(grossUsd - premiumUsd - gasUsd);
    routes.push({
      route: `${p.from}>${p.to}`,
      legs: [{ venue: p.from, from: 'USDC', to: 'WETH', fee: FEE }, { venue: p.to, from: 'WETH', to: 'USDC', fee: FEE }],
      sizeUsd: SIZE_USD, amountRaw: SIZE_USDC_RAW.toString(), outRaw: outRaw.toString(),
      grossUsd, premiumUsd, gasUsd, netUsd, error: null,
    });
  }
  const priced = routes.filter((r) => typeof r.netUsd === 'number').sort((a, b) => b.netUsd - a.netUsd);
  if (!priced.length) {
    const whyQuotes = firstLeg.map((f) => `${f.venue}: ${f.why || 'second leg failed'}`).join('; ');
    return fail(503, 'every cloud quote failed: ' + whyQuotes);
  }
  const best = priced[0];
  const winners = priced.filter((r) => r.netUsd > 0);
  const gasGwei = round6(Number(gasPriceWei) / 1e9);

  // 4. Writes: scan row, then opportunities (only positive net after premium and gas), then the heartbeat.
  const dbHeaders = { apikey: serviceKey, authorization: 'Bearer ' + serviceKey, 'content-type': 'application/json' };
  const rest = async (path, opts = {}) => {
    const r = await fetchImpl(base + '/rest/v1/' + path, { ...opts, headers: { ...dbHeaders, ...(opts.headers || {}) } });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error('HTTP ' + r.status + ' ' + String(text).slice(0, 140));
    }
    return r;
  };
  let pass = 1;
  try {
    const prev = await rest('heartbeats?service=eq.' + encodeURIComponent(SERVICE) + '&select=detail', { method: 'GET' });
    const rows = await prev.json();
    if (!Array.isArray(rows)) throw new Error('the previous heartbeat read was not a list');
    const prevPass = rows.length && rows[0] && rows[0].detail && Number(rows[0].detail.pass);
    pass = Number.isFinite(prevPass) && prevPass > 0 ? prevPass + 1 : 1;
  } catch (e) {
    return fail(502, 'cannot read the previous heartbeat row: ' + why(e));
  }

  const scanAt = iso(now);
  try {
    await rest('cloud_scans', {
      method: 'POST',
      headers: { prefer: 'return=minimal' },
      body: JSON.stringify([{
        ts: scanAt, block, gas_gwei: gasGwei, eth_usd: round6(ethUsd), premium_bps: premiumBps,
        routes: priced.map((r) => ({ route: r.route, grossUsd: r.grossUsd, premiumUsd: r.premiumUsd, gasUsd: r.gasUsd, netUsd: r.netUsd })),
        best_net_usd: best.netUsd, opportunities: winners.length,
      }]),
    });
    if (winners.length) {
      const oppRows = winners.map((r) => ({
        scanned_at: scanAt, block, route_key: `cloud:usdc-weth-${FEE}:${r.route}:${SIZE_USD}`,
        asset: USDC, amount_raw: SIZE_USDC_RAW.toString(), legs: r.legs,
        gross_usd: r.grossUsd, gas_usd: r.gasUsd, premium_usd: r.premiumUsd, net_usd: r.netUsd,
      }));
      await rest('opportunities?on_conflict=block,route_key', {
        method: 'POST',
        headers: { prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify(oppRows),
      });
    }
    const detail = {
      pass, lastBlock: block, role: 'primary', acting: 'primary', cloud: true, sends: false, chainId,
      gasGwei, ethUsd: round6(ethUsd), contract: { address: CONTRACT, owner, paused },
      scan: {
        at: scanAt, ok: true, block, sizeUsd: SIZE_USD, premiumBps, gasUnits: Number(GAS_UNITS),
        routesQuoted, routesFailed, routes: priced.map((r) => ({ route: r.route, grossUsd: r.grossUsd, premiumUsd: r.premiumUsd, gasUsd: r.gasUsd, netUsd: r.netUsd })),
        best: { route: best.route, grossUsd: best.grossUsd, premiumUsd: best.premiumUsd, gasUsd: best.gasUsd, netUsd: best.netUsd },
        opportunities: winners.length,
      },
      beat: 'pg_cron every minute (chronos-cloud-engine)',
    };
    await rest('heartbeats?on_conflict=service', {
      method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ service: SERVICE, ts: scanAt, mode: 'SHADOW', version: version || null, detail }]),
    });
  } catch (e) {
    return fail(502, 'database write failed: ' + why(e));
  }

  // 5. Project loop event (the loop health reads project_events kind heartbeat). A failed mirror is reported in the
  //    answer, never hidden; the heartbeat is already written and the next tick tries again.
  let loop = { ok: true, why: null };
  try {
    await rest('rpc/loop_event_write', {
      method: 'POST',
      body: JSON.stringify({
        p_project: 'chronos', p_kind: 'heartbeat', p_severity: 'info', p_mode: 'shadow',
        p_subject: `cloud pass ${pass}`,
        p_payload: { service: SERVICE, engineMode: 'SHADOW', pass, role: 'primary', acting: 'primary', lastBlock: block, version: version || null, cloud: true, bestNetUsd: best.netUsd, opportunities: winners.length },
        p_correlation_id: null, p_idempotency_key: `hb:${SERVICE}:${pass}`,
      }),
    });
  } catch (e) {
    loop = { ok: false, why: why(e) };
  }

  return {
    ok: true, status: 200, service: SERVICE, pass, ts: scanAt, mode: 'SHADOW', block, chainId,
    gasGwei, ethUsd: round6(ethUsd), premiumBps,
    scan: { ok: true, routesQuoted, routesFailed, best: { route: best.route, grossUsd: best.grossUsd, premiumUsd: best.premiumUsd, gasUsd: best.gasUsd, netUsd: best.netUsd }, opportunities: winners.length },
    loop,
  };
}
