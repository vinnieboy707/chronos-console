// PURPOSE: Indicators module or file in chronos-console.
'use strict';
// EDGE EVIDENCE — do the candidate indicators fire on winner blocks and stay quiet on the rest?
//
// A signal that fires everywhere is not a signal. This samples blocks where a candidate arbitrage actually
// executed (multi-venue flash loans) and the same number of control blocks drawn from the same window that
// carried no flash loan at all, computes each indicator on both, and reports the two fire rates side by side.
//
// INPUT:  keyless Arbitrum One RPC, tooling/chain-history/edge-evidence/csv/flashloans.csv, cache pools/meta
// OUTPUT: tooling/chain-history/edge-evidence/csv/indicators.csv (one row per sample block) and a printed comparison
// OWNER: scout. REVIEWER: auditor (recompute a divergence from two slot0 reads).
// POLICY: read-only eth_call/eth_getLogs. Nothing can sign or send.

const fs = require('fs');
const path = require('path');
const { ethers } = require(path.join(__dirname, '../../../ingest/chronos-console/node_modules/ethers'));

const CSV = path.join(__dirname, 'csv');
const WINDOW = { from: 530719000, to: 531079000 };
const CACHE = path.join(__dirname, 'cache', `${WINDOW.from}-${WINDOW.to}`);
const RPC = 'https://arb1.arbitrum.io/rpc';
const RATE = Number(process.argv.find((a) => a.startsWith('--rate='))?.split('=')[1] || 7);
const SAMPLES = Number(process.argv.find((a) => a.startsWith('--samples='))?.split('=')[1] || 120);
const RUNUP = 25;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hx = (n) => '0x' + Number(n).toString(16);
let nextSlot = 0, CALLS = 0, HITS = 0;
async function takeSlot() {
  const at = Math.max(Date.now(), nextSlot);
  nextSlot = at + 1000 / RATE;
  if (at > Date.now()) await sleep(at - Date.now());
}
async function rpc(method, params, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try {
      await takeSlot();
      const r = await fetch(RPC, {
        method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'chronos-edge-evidence/1.0' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000),
      });
      const txt = await r.text();
      const j = JSON.parse(txt);
      if (j.error) {
        if (/rate|limit|too many|capacity|429/i.test(String(j.error.message))) { HITS++; if (i < tries - 1) { await sleep(1500 * 2 ** i); continue; } }
        throw new Error(String(j.error.message).slice(0, 120));
      }
      CALLS++;
      return j.result;
    } catch (e) {
      if (i === tries - 1) throw new Error(String(e.message).slice(0, 120));
      await sleep(800 * 2 ** i);
    }
  }
}
async function rpcBatch(calls, tries = 5) {
  for (let i = 0; i < tries; i++) {
    try {
      await takeSlot();
      const body = calls.map((c, id) => ({ jsonrpc: '2.0', id, method: c.method, params: c.params }));
      const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
      const j = JSON.parse(await r.text());
      if (!Array.isArray(j)) { HITS++; if (i < tries - 1) { await sleep(1500 * 2 ** i); continue; } throw new Error('batch refused: ' + JSON.stringify(j).slice(0, 100)); }
      const byId = new Map(j.map((x) => [x.id, x]));
      return calls.map((c, id) => { const x = byId.get(id); if (!x || x.error) return null; CALLS++; return x.result; });
    } catch (e) { if (i === tries - 1) return calls.map(() => null); await sleep(600 * 2 ** i); }
  }
}

function parse(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const hdr = rows.shift();
  return rows.filter((r) => r.length === hdr.length).map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]])));
}
const quantiles = (vec) => {
  const a = vec.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const at = (p) => { const h = (a.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h); return +(a[lo] + (a[hi] - a[lo]) * (h - lo)).toFixed(3); };
  return { n: a.length, p25: at(0.25), median: at(0.5), p75: at(0.75), p90: at(0.9), max: a[a.length - 1] };
};

const ABI = new ethers.Interface(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,bool)']);
const SEL = ABI.encodeFunctionData('slot0');

(async () => {
  const pools = JSON.parse(fs.readFileSync(path.join(CACHE, 'pools.json'), 'utf8'));
  const meta = JSON.parse(fs.readFileSync(path.join(CACHE, 'meta.json'), 'utf8'));
  const rows = parse(fs.readFileSync(path.join(CSV, 'flashloans.csv'), 'utf8'));

  const venueTimed = (t) => t.venues.split(' ').filter(Boolean);
  const multi = rows.filter((t) => venueTimed(t).length >= 2 && t.priced === '1');

  // reference pairs: both tokens priced, at least two pools, most used first
  const pairOf = new Map();
  for (const p of Object.values(pools)) {
    if (!p.token0 || !p.token1) continue;
    const pr0 = meta.prices[p.token0], pr1 = meta.prices[p.token1];
    if (!pr0 || (pr0.usd === null || pr0.usd === undefined) || !pr1 || (pr1.usd === null || pr1.usd === undefined)) continue;
    const k = [p.token0, p.token1].sort().join('|');
    if (!pairOf.has(k)) pairOf.set(k, []);
    pairOf.get(k).push(p);
  }
  const pairs = [...pairOf.entries()].filter(([, v]) => v.length >= 2).sort((a, b) => b[1].length - a[1].length);
  const symOf = (t) => meta.tokens[t]?.symbol || t.slice(0, 8);
  console.log(`reference pairs with 2+ priced pools: ${pairs.map(([k, v]) => `${k.split('|').map(symOf).join('/')}(${v.length})`).join(', ')}`);
  const target = pairs[0];
  if (!target) throw new Error('no pair has two priced pools in the cache; cannot measure divergence');
  const [pairKey, poolList] = target;
  console.log(`using ${pairKey.split('|').map(symOf).join('/')} across ${poolList.length} pools`);

  // blocks where a candidate arbitrage executed
  const winnerBlocks = [...new Set(multi.map((t) => Number(t.block)))].sort((a, b) => a - b);
  // control blocks: same window, no flash loan at all
  const flashBlocks = new Set(rows.map((t) => Number(t.block)));
  const controls = [];
  for (let i = 0; i < SAMPLES * 3 && controls.length < SAMPLES; i++) {
    const b = WINDOW.from + Math.floor(Math.random() * (WINDOW.to - WINDOW.from));
    if (!flashBlocks.has(b)) controls.push(b);
  }
  const sampleWinners = winnerBlocks.slice(-SAMPLES);
  console.log(`sample: ${sampleWinners.length} winner blocks, ${controls.length} control blocks`);

  // A pool gives token1 per token0. Two pools of the same pair may order the tokens either way, so every price is
  // turned into "canonical token in units of the other canonical token" before the pools are compared.
  const canonical = pairKey.split('|')[0];
  const decOf = (t) => meta.tokens[t]?.decimals ?? 18;
  const midOf = (raw, pool) => {
    const [sqrtP] = ABI.decodeFunctionResult('slot0', raw);
    const s = Number(sqrtP) / 2 ** 96;
    const raw1per0 = s * s; // in base units
    let human = raw1per0 * 10 ** (decOf(pool.token0) - decOf(pool.token1));
    if (pool.token0 !== canonical) human = 1 / human;
    return human;
  };

  async function measure(block, kind) {
    const reqs = poolList.map((p) => ({ method: 'eth_call', params: [{ to: p.address, data: SEL }, hx(block - 1)] }));
    const res = await rpcBatch(reqs);
    const mids = res.map((x, i) => { try { return x ? midOf(x, poolList[i]) : null; } catch { return null; } }).filter((x) => x && Number.isFinite(x) && x > 0);
    let divBps = 0;
    for (let i = 0; i < mids.length; i++) for (let j = i + 1; j < mids.length; j++) {
      const a = Math.max(mids[i], mids[j]), b = Math.min(mids[i], mids[j]);
      divBps = Math.max(divBps, (10000 * (a - b)) / b);
    }
    // freshness: swaps in this pair's pools over the previous RUNUP blocks
    const logs = await rpc('eth_getLogs', [{
      fromBlock: hx(block - RUNUP), toBlock: hx(block - 1),
      address: poolList.map((p) => p.address),
      topics: [[ethers.id('Swap(address,address,int256,int256,uint160,uint128,int24)'), ethers.id('Swap(address,uint256,uint256,uint256,uint256,address)')]],
    }]).catch(() => []);
    const lastBlock = logs.length ? Math.max(...logs.map((l) => parseInt(l.blockNumber, 16))) : null;
    return { block, kind, pools_read: mids.length, divergence_bps: +divBps.toFixed(2), swaps_in_runup: logs.length, blocks_since_last_swap: (lastBlock === null || lastBlock === undefined) ? '' : block - lastBlock };
  }

  const out = [];
  for (const b of sampleWinners) out.push(await measure(b, 'winner'));
  for (const b of controls) out.push(await measure(b, 'control'));

  fs.writeFileSync(path.join(CSV, 'indicators.csv'), [Object.keys(out[0]).join(','), ...out.map((r) => Object.values(r).join(','))].join('\n') + '\n');

  const W = out.filter((r) => r.kind === 'winner'), C = out.filter((r) => r.kind === 'control');
  const fire = (set, f) => `${set.filter(f).length} of ${set.length} (${((100 * set.filter(f).length) / set.length).toFixed(0)}%)`;
  console.log(`\ndivergence on ${pairKey.split('|').map(symOf).join('/')} at block-1:`);
  console.log(`  winner  ${JSON.stringify(quantiles(W.map((r) => r.divergence_bps)))}`);
  console.log(`  control ${JSON.stringify(quantiles(C.map((r) => r.divergence_bps)))}`);
  for (const th of [5, 10, 25, 50]) console.log(`  fire >= ${th} bps: winner ${fire(W, (r) => r.divergence_bps >= th)} | control ${fire(C, (r) => r.divergence_bps >= th)}`);
  console.log(`\nswaps in the previous ${RUNUP} blocks (~6 s):`);
  console.log(`  any swap:   winner ${fire(W, (r) => r.swaps_in_runup > 0)} | control ${fire(C, (r) => r.swaps_in_runup > 0)}`);
  console.log(`  5+ swaps:   winner ${fire(W, (r) => r.swaps_in_runup >= 5)} | control ${fire(C, (r) => r.swaps_in_runup >= 5)}`);
  console.log(`  blocks since last swap: winner ${JSON.stringify(quantiles(W.map((r) => Number(r.blocks_since_last_swap))))} | control ${JSON.stringify(quantiles(C.map((r) => Number(r.blocks_since_last_swap))))}`);
  const disc = (th) => {
    const w = W.filter((r) => r.divergence_bps >= th).length / Math.max(1, W.length);
    const c = C.filter((r) => r.divergence_bps >= th).length / Math.max(1, C.length);
    return c > 0 ? +(w / c).toFixed(2) : null;
  };
  console.log(`\nlift (winner fire rate / control fire rate): 5bps ${disc(5)}x  10bps ${disc(10)}x  25bps ${disc(25)}x`);
  console.log(`rpc calls ${CALLS}, rate-limit retries ${HITS}`);
})().catch((e) => { console.error('FAILED:', e.message); console.error(e.stack); process.exit(1); });
