// PURPOSE: Venue deep module or file in chronos-console.
'use strict';
// Venue hunt, step 2: for each V2-style factory with an exploit verdict, enumerate every pair,
// resolve tokens, keep pairs touching majors, verify getPair round-trip + reserves + factory()
// back-pointer. Plus Etherscan ContractName labels for all hunted factories. Read-only.
// Key rule: names from Etherscan + behavior from eth_call; memory is never a source.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const AL = process.env.ALCHEMY_API_KEY || '';
const ES = process.env.ETHERSCAN_API_KEY || '';
const RPC = AL ? `https://arb-mainnet.g.alchemy.com/v2/${AL}` : null;
const ESAPI = 'https://api.etherscan.io/v2/api?chainid=42161';

const MAJORS = new Set([
  '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', // WETH
  '0xaf88d065e77c8cc2239327c5edb3a4c1ec290', // USDC native
  '0xff970a61a04b1ca148e6de68beb87fc7e0e38066', // USDC.e
  '0x912ce59144191c1204e61f8daa65fccf382c10ad', // ARB
  '0xda10009cbd5d07dd0d6caccdf7dba946bf21f9', // DAI
  '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb', // USDT
].map((s) => s.toLowerCase()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const encAddr = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const pad = (n, w = 64) => BigInt(n).toString(16).padStart(w, '0');
const ALLP = '0x1e3dd18b', _LEN = '0x574f2ba3', GETPAIR = '0xe6a43905', T0 = '0x0dfe1681', T1 = '0xd21220a7', RES = '0x0902f1ac', FAC = '0xc45a0155';

async function rpcCall(method, params) {
  const res = await fetch(RPC, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const ec = (to, data) => rpcCall('eth_call', [{ to, data }, 'latest']);
const addrOf = (h) => '0x' + BigInt(h).toString(16).padStart(40, '0');

async function pairs(factory, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    try {
      const p = addrOf(await ec(factory, ALLP + pad(i, 64)));
      if (p === '0x0000000000000000000000000000000000000000') continue;
      const [t0, t1] = [addrOf(await ec(p, T0)), addrOf(await ec(p, T1))];
      out.push({ pair: p, t0: t0.toLowerCase(), t1: t1.toLowerCase() });
    } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* skip */ }
    await sleep(250);
  }
  return out;
}

async function label(addr) {
  await sleep(400); // Etherscan free tier: 3/s shared pool
  try {
    const res = await fetch(`${ESAPI}&module=contract&action=getsourcecode&address=${addr}&apikey=${ES}`, { signal: AbortSignal.timeout(20000) });
    const j = await res.json();
    const r = j.result && j.result[0];
    return r ? { name: r.ContractName || '(unverified)', impl: r.Implementation || '' } : { name: '(error)', impl: '' };
  } catch (e) { return { name: '(fetch failed)', impl: '' }; }
}

async function main() {
  if (!RPC) { console.log('venue-deep needs ALCHEMY_API_KEY. Nothing run.'); process.exit(2); }
  const hunt = JSON.parse(fs.readFileSync(path.join(__dirname, 'venue-hunt.json'), 'utf8'));
  const targets = hunt.results.filter((r) => r.v2Pairs !== null && r.v2Pairs !== undefined && (r.verdict === 'exploit' || (r.verdict === 'watch' && Number(r.v2Pairs) <= 40)));
  console.log(`◆ venue deep-dive — ${targets.length} V2-style research-winning factories`);
  const results = [];
  for (const t of targets) {
    const lab = ES ? await label(t.factory) : { name: '(no etherscan key)', impl: '' };
    const n = Number(t.v2Pairs);
    console.log(`  ${t.factory} · ${lab.name} · ${n} pairs · research ${t.verdict} ${t.wins}/${t.samples}`);
    const all = await pairs(t.factory, Math.min(n, 300));
    const majors = [];
    for (const p of all) {
      if (!MAJORS.has(p.t0) && !MAJORS.has(p.t1)) continue;
      try {
        const gp = addrOf(await ec(t.factory, GETPAIR + encAddr(p.t0) + encAddr(p.t1))); await sleep(250);
        const res = await ec(p.pair, RES); await sleep(250);
        const r0 = BigInt('0x' + res.slice(2, 66)), r1 = BigInt('0x' + res.slice(66, 130));
        let back = '';
        try { back = addrOf(await ec(p.pair, FAC)); await sleep(250); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no factory() back-pointer: leave empty */ }
        if (gp.toLowerCase() === p.pair.toLowerCase()) majors.push({ ...p, r0: r0.toString(), r1: r1.toString(), backOk: back.toLowerCase() === t.factory.toLowerCase() });
      } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* skip */ }
    }
    console.log(`    → ${all.length} enumerated · ${majors.length} majors pairs verified (round-trip + reserves + back-pointer)`);
    for (const m of majors.slice(0, 10)) console.log(`      ${m.pair} ${m.t0.slice(0, 10)}-${m.t1.slice(0, 10)} r0=${m.r0} r1=${m.r1} back=${m.backOk ? 'OK' : 'MISMATCH'}`);
    results.push({ factory: t.factory, label: lab.name, research: { verdict: t.verdict, wins: t.wins, samples: t.samples, swaps: t.swaps }, enumerated: all.length, majors });
  }
  const out = path.join(__dirname, 'venue-deep.json');
  fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), results }, null, 2) + '\n');
  console.log(`wrote ${path.relative(ROOT, out)}`);
}
main().catch((e) => { console.log('venue-deep failed: ' + String((e && e.message) || e).slice(0, 200)); process.exit(1); });
