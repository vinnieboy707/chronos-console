// PURPOSE: Backtest module or file in chronos-console.
'use strict';
// Dead-pool bench backtest — read-only audit of the depth bench (DEPTH_MIN_FILL / DEPTH_BENCH_HOURS).
//
// What it does: for every pool in ingest/chronos-console/data/live/deadpools.json it re-runs the engine's own
// depth probe (lib/chain.cjs makeQuoter through a block-pinned Batcher) at four blocks:
//   1. the bench block (the scan that benched them, from data/last_scan.json),
//   2-3. two past blocks (head-2000, head-200),
//   4. latest.
// For each pool and each direction it quotes a $1 dust probe (marginal rate er) and the engine's $10 depth
// probe, and recomputes fill = (probeOut/probeIn)/er — the exact formula lib/scan.cjs uses to bench.
//
// KEYLESS BY CONSTRUCTION: the only network endpoint is the keyless public Arbitrum One RPC. The script
// refuses to run if any engine key variable is present in the environment, and it never imports the engine's
// config/catalog/env modules — only chain math (chain.cjs, engine.cjs, batch.cjs) plus ethers for ABI coding.
// Nothing here can sign or send: eth_call / eth_chainId / eth_getBlockByNumber only.

const fs = require('fs');
const path = require('path');

const CONSOLE_ROOT = path.resolve(__dirname, '../../ingest/chronos-console');
const { ethers } = require(path.join(CONSOLE_ROOT, 'node_modules/ethers'));
const { Batcher } = require(path.join(CONSOLE_ROOT, 'lib/batch.cjs'));
const C = require(path.join(CONSOLE_ROOT, 'lib/chain.cjs'));
const E = require(path.join(CONSOLE_ROOT, 'lib/engine.cjs'));

const RPC_URL = 'https://arb1.arbitrum.io/rpc';
const BENCH_FILL = 0.5; // mirrors DEPTH_MIN_FILL default: under half the pool's own price = benched
const DUST_USD = 1;     // marginal-rate probe
const PROBE_USD = 10;   // mirrors SLIPPAGE_PROBE_USD default: the engine's depth probe
const CONCURRENCY = 6;
const SLEEP_BETWEEN_BLOCKS_MS = 300;

// Any of these in the environment means keys are in play: this audit runs without them, refuse instead.
const FORBIDDEN_ENV = ['ALCHEMY_API_KEY', 'ALCHEMY_KEY', 'ETHERSCAN_API_KEY', 'ONEINCH_API_KEY', 'OPENROUTER_API_KEY',
  'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'BYKARANTELI_API_KEY', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
for (const k of FORBIDDEN_ENV) {
  if (process.env[k] && String(process.env[k]).trim() !== '') {
    console.error(`REFUSED: ${k} is set. This backtest is keyless by design (public RPC only); unset it and re-run.`);
    process.exit(2);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (x) => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : (x * 100).toFixed(1) + '%');

async function main() {
  const bench = JSON.parse(fs.readFileSync(path.join(CONSOLE_ROOT, 'data/live/deadpools.json'), 'utf8'));
  const cache = JSON.parse(fs.readFileSync(path.join(CONSOLE_ROOT, 'data/markets_cache.json'), 'utf8'));
  const lastScan = JSON.parse(fs.readFileSync(path.join(CONSOLE_ROOT, 'data/last_scan.json'), 'utf8'));
  const byId = new Map(cache.markets.map((m) => [m.id, m]));
  const byIdLower = new Map(cache.markets.map((m) => [m.id.toLowerCase(), m]));
  const benchBlock = Number(lastScan.blockNumber);
  if (!Number.isInteger(benchBlock)) throw new Error('last_scan.json has no blockNumber; cannot locate the bench block');

  const provider = new ethers.JsonRpcProvider(RPC_URL, 42161, { staticNetwork: ethers.Network.from(42161) });
  const cid = BigInt(await provider.send('eth_chainId', []));
  if (cid !== 42161n) throw new Error(`RPC reports chain ${cid}, not Arbitrum One. Stopping.`);
  const head = Number(BigInt(await provider.send('eth_blockNumber', [])));
  const targets = [
    { name: 'bench', block: benchBlock },
    { name: 'head-2000', block: head - 2000 },
    { name: 'head-200', block: head - 200 },
    { name: 'latest', block: head },
  ];
  console.log(`head=${head} benchBlock=${benchBlock} pools=${Object.keys(bench).length} endpoint=PUBLIC keyless RPC (no keys loaded, none read)`);

  // per-target-block work: Aave prices at that block, then both-direction dust+$10 probes for every benched pool
  const perBlock = [];
  for (const t of targets) {
    const stats = { batches: 0, calls: 0, fallbacks: 0, rpc: 0 };
    const batcher = new Batcher(provider, { blockTag: t.block, multicall: true, size: 200, maxSize: 800, concurrency: CONCURRENCY, stats });
    const quote = C.makeQuoter(provider, { n: 0, fail: 0, cached: 0 }, batcher);
    let aave = null;
    try { aave = await C.readAave(provider, null, C.AAVE_POOL, new Batcher(provider, { blockTag: t.block, multicall: true, size: 200, maxSize: 800, concurrency: CONCURRENCY })) ; } catch (e) { console.log(`  [${t.name}] Aave read failed: ${String(e.message).slice(0, 80)}`); }
    const px = new Map((aave ? aave.assets : []).map((a) => [a.address.toLowerCase(), a]));
    const erc20 = new ethers.Interface(['function decimals() view returns (uint8)']);
    const decCache = new Map();
    const decimalsOf = async (addr) => {
      const k = addr.toLowerCase();
      if (px.has(k) && Number.isInteger(px.get(k).decimals)) return px.get(k).decimals;
      if (decCache.has(k)) return decCache.get(k);
      const r = await batcher.call(addr, erc20.encodeFunctionData('decimals'));
      let d = null;
      try { d = r.ok ? Number(erc20.decodeFunctionResult('decimals', r.data)[0]) : null; } catch (_) { d = null; }
      decCache.set(k, d);
      return d;
    };
    // size $X of tin at this block: Aave oracle price when listed, else $1-stable assumption (flagged)
    const sizeIt = async (tin, usd) => {
      const k = tin.toLowerCase();
      const a = px.get(k);
      if (a && a.price8 > 0n && Number.isInteger(a.decimals)) return { amount: E.usdToAsset(usd, a.price8, a.decimals), priced: true };
      const d = await decimalsOf(tin);
      if (!Number.isInteger(d)) return { amount: null, priced: false };
      return { amount: E.usdToAsset(usd, 100000000n, d), priced: false }; // assumes $1 peg; flagged in the report
    };
    const ids = Object.keys(bench);
    const rows = [];
    const lim = (fn) => fn(); // the Batcher already gates concurrency; fire all quotes, it packs them
    await Promise.all(ids.map(async (id) => {
      const m = byId.get(id) || byIdLower.get(String(id).toLowerCase());
      if (!m || m.kind === 'algebra') { rows.push({ id, skipped: !m ? 'not in markets_cache' : 'algebra: never quoted by the engine' }); return; }
      const [A, B] = m.pair;
      const out = { id, venue: m.venueId, kind: m.kind };
      for (const [tin, tout, dir] of [[A, B, 'A>B'], [B, A, 'B>A']]) {
        const dust = await sizeIt(tin, DUST_USD);
        const probe = await sizeIt(tin, PROBE_USD);
        if (!dust.amount || !probe.amount || dust.amount <= 0n || probe.amount <= 0n) { out[dir] = { error: 'could not size probe (no decimals)' }; continue; }
        const [dOut, pOut] = await Promise.all([lim(() => quote(m, tin, tout, dust.amount)), lim(() => quote(m, tin, tout, probe.amount))]);
        if (dOut === null || dOut === undefined || pOut === null || pOut === undefined) { out[dir] = { error: 'no quote at this block (unknown price — the engine never benches these)', dustPriced: dust.priced, probePriced: probe.priced }; continue; }
        const er = Number(dOut) / Number(dust.amount);
        const got = er > 0 ? (Number(pOut) / Number(probe.amount)) / er : null;
        out[dir] = { fill: got, dustPriced: dust.priced, probePriced: probe.priced };
      }
      rows.push(out);
    }));
    // drain the batcher: every quote above is awaited, so the queue is empty here
    perBlock.push({ ...t, rows, rpcCalls: stats.calls, rpcRequests: stats.rpc, fallbacks: stats.fallbacks });
    console.log(`  [${t.name} @${t.block}] ${rows.length} pools probed · RPC calls=${stats.calls} requests=${stats.rpc} fallbacks=${stats.fallbacks}`);
    await sleep(SLEEP_BETWEEN_BLOCKS_MS);
  }

  // verdicts use the worse of the two directions (a pool that cannot carry $10 either way is dead for routing)
  const worst = (row) => {
    const f = [row['A>B'] && row['A>B'].fill, row['B>A'] && row['B>A'].fill].filter((x) => typeof x === 'number');
    return f.length ? Math.min(...f) : null;
  };
  const at = (name) => perBlock.find((b) => b.name === name).rows;
  const byIdRows = (rows) => new Map(rows.map((r) => [r.id, r]));
  const [bBench, bOld, bMid, bNow] = [byIdRows(at('bench')), byIdRows(at('head-2000')), byIdRows(at('head-200')), byIdRows(at('latest'))];
  const report = [];
  for (const id of Object.keys(bench)) {
    const fills = { bench: worst(bBench.get(id) || {}), old: worst(bOld.get(id) || {}), mid: worst(bMid.get(id) || {}), now: worst(bNow.get(id) || {}) };
    const recorded = bench[id];
    let verdict = 'NO_QUOTE';
    if (fills.bench !== null && fills.now !== null) {
      if (fills.bench < BENCH_FILL && fills.now < BENCH_FILL) verdict = 'TRUE_POSITIVE';
      else if (fills.bench < BENCH_FILL && fills.now >= BENCH_FILL) verdict = 'RECOVERED';
      else if (fills.bench >= BENCH_FILL && fills.now >= BENCH_FILL) verdict = 'FALSE_POSITIVE?';
      else verdict = 'DRAINED_SINCE';
    } else if (fills.now !== null && fills.now >= BENCH_FILL) verdict = 'RECOVERED?';
    report.push({ id, venue: recorded.venue, recordedPair: recorded.pair, recordedFillPct: recorded.fillPct, fills, verdict,
      detail: { bench: bBench.get(id), now: bNow.get(id) } });
  }
  const tally = {};
  for (const r of report) tally[r.verdict] = (tally[r.verdict] || 0) + 1;
  const file = path.join(__dirname, `report-head-${head}.json`);
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), head, benchBlock, targets: targets.map((t) => t.block),
    method: 'engine makeQuoter + block-pinned Batcher; dust=$1 (marginal er), probe=$10; fill=(pOut/pIn)/er; verdict on worse direction; keyless public RPC only',
    tally, report }, null, 1));

  console.log('\npool                                                               bench    old     mid     now     verdict');
  for (const r of report.sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    console.log(`${String(r.id).padEnd(64)} ${String(pct(r.fills.bench)).padStart(7)} ${String(pct(r.fills.old)).padStart(7)} ${String(pct(r.fills.mid)).padStart(7)} ${String(pct(r.fills.now)).padStart(7)}  ${r.verdict}`);
  }
  console.log(`\ntally: ${JSON.stringify(tally)}`);
  const rpcTotal = perBlock.reduce((n, b) => n + b.rpcRequests, 0);
  console.log(`RPC total: ${rpcTotal} requests (public keyless endpoint, paced ${CONCURRENCY}-wide with ${SLEEP_BETWEEN_BLOCKS_MS}ms between blocks)`);
  console.log(`report: ${file}`);
}

main().catch((e) => { console.error('BACKTEST FAILED:', e.shortMessage || e.message); process.exit(1); });
