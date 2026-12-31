// PURPOSE: Dromos census module or file in chronos-console.
'use strict';
// INPUT: Dromos CLFactory 0x88a6 on Arbitrum One via public RPC (keyless, read-only).
// OUTPUT: tooling/chain-history/dromos-census.json (every pool: tokens, tickSpacing, fee, liquidity,
//   slot0 price) + console summary. No writes anywhere.
// OWNER: scout. REVIEWER: auditor (re-run + compare pool count to allPoolsLength).
// POLICY: paced (concurrency 4, small batches) to respect the public endpoint.

const { ethers } = require('../../ingest/chronos-console/node_modules/ethers');
const fs = require('fs');
const path = require('path');

const RPC = 'https://arb1.arbitrum.io/rpc';
const FACTORY = '0x88a60ee77392577c355C0acb2A8d476D5a4EC03a';
const OUT = path.join(__dirname, 'dromos-census.json');
const CONC = 4;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function mapPool(items, fn) {
  const out = new Array(items.length);
  for (let i = 0; i < items.length; i += CONC) {
    const chunk = items.slice(i, i + CONC);
    const res = await Promise.all(chunk.map((x) => fn(x).catch((e) => ({ __error: (e.shortMessage || e.message || '').slice(0, 80) }))));
    res.forEach((r, j) => { out[i + j] = r; });
    await sleep(150);
  }
  return out;
}

(async () => {
  const provider = new ethers.JsonRpcProvider(RPC);
  const fc = new ethers.Contract(FACTORY, [
    'function allPoolsLength() view returns (uint256)',
    'function allPools(uint256) view returns (address)',
    'function tickSpacings() view returns (int24[])',
    'function tickSpacingToFee(int24) view returns (uint24)',
    'function getPool(address,address,uint24) view returns (address)',
  ], provider);
  const n = Number(await fc.allPoolsLength());
  const spacings = (await fc.tickSpacings()).map(Number);
  const fees = {};
  for (const s of spacings) fees[s] = Number(await fc.tickSpacingToFee(s));
  console.log(`factory pools: ${n}; tickSpacings: ${spacings.join(',')}; fees: ${Object.entries(fees).map(([k, v]) => `${k}->${v}`).join(',')}`);

  const addrs = await mapPool([...Array(n).keys()], (i) => fc.allPools(i));
  const poolAbi = [
    'function token0() view returns (address)', 'function token1() view returns (address)',
    'function liquidity() view returns (uint128)', 'function factory() view returns (address)',
    'function slot0() view returns (uint160,int24,uint16,uint16,uint16,bool)',
    'function tickSpacing() view returns (int24)',
  ];
  const details = await mapPool(addrs, async (a) => {
    const c = new ethers.Contract(a, poolAbi, provider);
    const [t0, t1, liq, f, s0] = await Promise.all([c.token0(), c.token1(), c.liquidity(), c.factory(), c.slot0()]);
    let ts = null;
    try { ts = Number(await c.tickSpacing()); } catch (_) {
      for (const s of spacings) {
        try {
          const g = await fc.getPool(t0, t1, s);
          if (g.toLowerCase() === a.toLowerCase()) { ts = s; break; }
        } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* next spacing */ }
      }
    }
    return { address: ethers.getAddress(a), token0: ethers.getAddress(t0), token1: ethers.getAddress(t1), tickSpacing: ts, fee: (ts === null || ts === undefined) ? null : (fees[ts] ?? null), liquidity: liq.toString(), factoryOk: f.toLowerCase() === FACTORY.toLowerCase(), sqrtPriceX96: s0[0].toString() };
  });

  const tokens = [...new Set(details.flatMap((d) => (d.__error ? [] : [d.token0, d.token1])))];
  const meta = {};
  await mapPool(tokens, async (t) => {
    const c = new ethers.Contract(t, ['function symbol() view returns (string)', 'function decimals() view returns (uint8)'], provider);
    try {
      const [s, d] = await Promise.all([c.symbol(), c.decimals()]);
      meta[t] = { symbol: s, decimals: Number(d) };
    } catch (e) { meta[t] = { symbol: '?', decimals: null, error: 'unreadable' }; }
  });

  // implied price token1 per token0 (decimal-adjusted) where both decimals known
  for (const d of details) {
    if (d.__error) continue;
    const m0 = meta[d.token0], m1 = meta[d.token1];
    if (m0 && m1 && (m0.decimals !== null && m0.decimals !== undefined) && (m1.decimals !== null && m1.decimals !== undefined)) {
      const px = (Number(BigInt(d.sqrtPriceX96)) / 2 ** 96) ** 2;
      d.price1per0 = px * 10 ** (m0.decimals - m1.decimals);
    }
  }
  const doc = { at: new Date().toISOString(), factory: FACTORY, poolCount: n, tickSpacings: spacings, fees, pools: details, tokens: meta };
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n');
  const ok = details.filter((d) => !d.__error);
  const withLiq = ok.filter((d) => BigInt(d.liquidity) > 0n);
  console.log(`pools read: ${ok.length}/${n} (${n - ok.length} errors); with liquidity: ${withLiq.length}`);
  console.log('wrote ' + OUT);
})().catch((e) => { console.error('CENSUS FAILED:', e.message); process.exit(1); });
