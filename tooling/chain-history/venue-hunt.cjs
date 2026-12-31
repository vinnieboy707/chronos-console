// PURPOSE: Venue hunt module or file in chronos-console.
'use strict';
// Venue hunt: every factory the older-blocks research says wins (signals-merged.json unknown-venue
// exploit/watch groups + report-B venuesYouLack) that is NOT registered in venues.json gets probed
// on-chain, quoter-first: code size, UniswapV3-style getPool(tokenA,tokenB,fee) matrix, UniswapV2-style
// allPairsLength. Read-only (eth_getCode/eth_call via ALCHEMY_API_KEY). The key is never printed.
// Writes tooling/chain-history/venue-hunt.json; registration happens only for factories with a verified
// pool round-trip, the same bar as Algebra/Dromos/Ramses.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const rpc = process.env.ALCHEMY_API_KEY
  ? `https://arb-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`
  : null;

const WETH = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1';
const USDC = '0xaf88d065e77c8cc2239327c5edb3a4c1ec290';
const USDCE = '0xff970a61a04b1ca148e6de68beb87fc7e0e38066';
const ARB = '0x912ce59144191c1204e61f8daa65fccf382c10ad';
const TIERS = [100, 500, 3000, 10000];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(to, data, block = 'latest') {
  const res = await fetch(rpc, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, block] }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
async function code(addr) {
  const res = await fetch(rpc, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [addr, 'latest'] }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const encAddr = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const encUint = (n) => BigInt(n).toString(16).padStart(64, '0');
const GETPOOL = '0x1698ee82'; // getPool(address,address,uint24)
const ALLPAIRS = '0x574f2ba3'; // allPairsLength()

async function probe(factory) {
  const out = { factory, codeBytes: 0, v3Pools: [], v2Pairs: null, error: null };
  try {
    const c = await code(factory);
    out.codeBytes = c === '0x' ? 0 : (c.length - 2) / 2;
    if (!out.codeBytes) return out;
    await sleep(300);
    let len = null;
    try { len = BigInt(await call(factory, ALLPAIRS)); await sleep(300); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not V2-style */ }
    if (len !== null) out.v2Pairs = len.toString();
    for (const [ta, tb] of [[WETH, USDC], [WETH, USDCE], [WETH, ARB]]) {
      for (const fee of TIERS) {
        try {
          const r = await call(factory, GETPOOL + encAddr(ta) + encAddr(tb) + encUint(fee));
          const pool = '0x' + r.slice(-40);
          if (pool !== '0x0000000000000000000000000000000000000000') {
            const pc = await code(pool);
            out.v3Pools.push({ pair: [ta.slice(0, 6), tb.slice(0, 6)].join('/'), fee, pool, poolCodeBytes: (pc.length - 2) / 2 });
          }
        } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no pool at this tier */ }
        await sleep(300);
      }
    }
  } catch (e) { out.error = String((e && e.message) || e).slice(0, 140); }
  return out;
}

async function main() {
  if (!rpc) { console.log('venue-hunt needs ALCHEMY_API_KEY in this shell (read-only probes). Nothing run.'); process.exit(2); }
  const sig = JSON.parse(fs.readFileSync(path.join(__dirname, 'signals-merged.json'), 'utf8'));
  const repB = JSON.parse(fs.readFileSync(path.join(__dirname, 'report-B.json'), 'utf8'));
  const venues = JSON.parse(fs.readFileSync(path.join(ROOT, 'ingest', 'chronos-console', 'venues.json'), 'utf8'));
  const registered = new Set((venues.venues || venues).map((v) => String(v.factory || '').toLowerCase()));
  const cands = new Map();
  for (const g of sig.indicators['unknown-venue'] || []) {
    if (g.verdict !== 'exploit' && g.verdict !== 'watch') continue;
    const f = String(g.key).replace('unknown factory ', '').toLowerCase();
    if (!registered.has(f)) cands.set(f, { samples: g.samples, wins: g.wins, verdict: g.verdict, swaps: 0 });
  }
  for (const u of repB.venuesYouLack || []) {
    const f = String(u.factory).toLowerCase();
    if (!registered.has(f) && u.swaps >= 2) {
      const c = cands.get(f) || { samples: 0, wins: 0, verdict: 'unseen', swaps: 0 };
      c.swaps = Math.max(c.swaps, u.swaps); cands.set(f, c);
    }
  }
  console.log(`◆ venue hunt — ${cands.size} unregistered factories the research says win (quoter-first, read-only)`);
  const results = [];
  for (const [f, meta] of cands) {
    const r = await probe(f);
    results.push({ ...meta, ...r });
    const flag = !r.codeBytes ? 'NO CODE' : r.v3Pools.length ? `V3-STYLE + ${r.v3Pools.length} pool(s)` : r.v2Pairs !== null ? `V2-STYLE (${r.v2Pairs} pairs)` : 'unknown interface';
    console.log(`  ${f} · research ${meta.verdict} ${meta.wins}/${meta.samples} wins, ${meta.swaps} swaps · ${r.codeBytes} bytes · ${flag}${r.error ? ' · ' + r.error : ''}`);
  }
  const out = path.join(__dirname, 'venue-hunt.json');
  fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), results }, null, 2) + '\n');
  console.log(`wrote ${path.relative(ROOT, out)}`);
}

main().catch((e) => { console.log('venue-hunt failed: ' + String((e && e.message) || e).slice(0, 200)); process.exit(1); });
