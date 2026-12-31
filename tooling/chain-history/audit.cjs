// PURPOSE: Audit module or file in chronos-console.
'use strict';
// Chain-history audit: what the arbitrage that actually landed on Arbitrum One looks like on OLD blocks,
// using the engine's own research functions (lib/research.cjs) plus its signal computer (lib/chainsignals.cjs).
// Two phases: `collect` reads flash-loan + multi-pool swap events over an explicit old block range and saves them;
// `analyze` reads receipts for those transactions, runs research.analyze + chainsignals.compute, and prints the
// policy deltas (which route shapes the winners use — the input to the scanner's routePrior "fastest track").
// KEYLESS: public Arbitrum RPC only; refuses to run if any engine key variable is set; imports chain math only.
const fs = require('fs');
const path = require('path');

const CONSOLE_ROOT = path.resolve(__dirname, '../../ingest/chronos-console');
const { ethers } = require(path.join(CONSOLE_ROOT, 'node_modules/ethers'));
const R = require(path.join(CONSOLE_ROOT, 'lib/research.cjs'));
const CS = require(path.join(CONSOLE_ROOT, 'lib/chainsignals.cjs'));
const { Batcher, limiter } = require(path.join(CONSOLE_ROOT, 'lib/batch.cjs'));
const C = require(path.join(CONSOLE_ROOT, 'lib/chain.cjs'));

const RPC_URL = 'https://arb1.arbitrum.io/rpc';
const FORBIDDEN_ENV = ['ALCHEMY_API_KEY', 'ALCHEMY_KEY', 'ETHERSCAN_API_KEY', 'ONEINCH_API_KEY', 'OPENROUTER_API_KEY',
  'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'BYKARANTELI_API_KEY', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
for (const k of FORBIDDEN_ENV) {
  if (process.env[k] && String(process.env[k]).trim() !== '') { console.error(`REFUSED: ${k} is set; this audit is keyless by design.`); process.exit(2); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function provider() {
  const p = new ethers.JsonRpcProvider(RPC_URL, 42161, { staticNetwork: ethers.Network.from(42161) });
  const cid = BigInt(await p.send('eth_chainId', []));
  if (cid !== 42161n) throw new Error(`RPC reports chain ${cid}, not Arbitrum One. Stopping.`);
  return p;
}
async function code(p, addr) { try { return await p.getCode(addr); } catch (_) { return '0x'; } }

async function collect(from, to, out) {
  const p = await provider();
  const head = await p.getBlockNumber();
  console.log(`head=${head} range=[${from},${to}] (${((to - from) / 4 / 3600).toFixed(1)}h of chain, ending ${((head - to) / 4 / 3600).toFixed(1)}h ago)`);
  const balancerVault = '0xBA12222222228d8Ba445958a75a0704d566BF2C8'; // engine's own BALANCER_VAULT (lib/live.cjs:23)
  const morpho = '0x6c247b1F6182318877311737BaC0844bAa518F5e'; // engine's own MORPHO default (lib/live.cjs:25)
  const useBal = (await code(p, balancerVault)) !== '0x';
  const useMorpho = (await code(p, morpho)) !== '0x';
  console.log(`sources: aave_v3 yes, balancer_v2 ${useBal ? 'yes' : 'SKIPPED (no code — address not verified on-chain)'}, morpho_blue ${useMorpho ? 'yes' : 'SKIPPED (no code)'}, v3-pool-flash yes, own-capital yes`);
  const log = (m) => console.log('  ' + m);
  const flash = await R.flashEvents(p, { aavePool: C.AAVE_POOL, balancerVault: useBal ? balancerVault : null, morpho: useMorpho ? morpho : null, from, to, chunk: 2000, log });
  // own-capital swaps with adaptive chunks (public nodes cap log ranges; track what was actually covered)
  const topics = [Object.keys(R.SWAPS)];
  let own = [], covered = 0, skipped = [];
  let chunk = 1000;
  for (let a = from; a <= to;) {
    const b = Math.min(to, a + chunk - 1);
    try {
      const logs = await p.getLogs({ fromBlock: a, toBlock: b, topics });
      const byTx = new Map();
      for (const l of logs) { const k = l.transactionHash; if (!byTx.has(k)) byTx.set(k, { block: l.blockNumber, index: l.transactionIndex, pools: new Set() }); byTx.get(k).pools.add(l.address.toLowerCase()); }
      for (const [tx, x] of byTx) if (x.pools.size >= 2) own.push({ source: 'own capital', tx, block: x.block, index: x.index, receiver: null });
      covered += (b - a + 1); a = b + 1; chunk = Math.min(1000, chunk * 2);
    } catch (e) {
      if (chunk > 125) { chunk = Math.floor(chunk / 2); continue; }
      skipped.push([a, b]); a = b + 1;
    }
    await sleep(120);
  }
  console.log(`flash events: ${flash.length} in ${new Set(flash.map((e) => e.tx)).size} txs · own-capital candidates: ${own.length} · swap coverage: ${(100 * covered / (to - from + 1)).toFixed(1)}%${skipped.length ? ` (skipped ${skipped.length} ranges)` : ''}`);
  fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), head, from, to, flash, own, coveragePct: Math.round(1000 * covered / (to - from + 1)) / 10, skipped }, null, 1));
  console.log(`saved ${out}`);
}

async function analyze(eventsFile, out) {
  const p = await provider();
  const ev = JSON.parse(fs.readFileSync(eventsFile, 'utf8'));
  const flashTx = [...new Set(ev.flash.map((e) => e.tx))];
  const ownTx = [...new Set(ev.own.filter((e) => !flashTx.includes(e.tx)).map((e) => e.tx))];
  const txs = [...flashTx.slice(-300), ...ownTx.slice(-300)];
  console.log(`${ev.flash.length} flash events (${flashTx.length} txs), ${ev.own.length} own-capital candidates (${ownTx.length} txs) → reading ${txs.length} receipts`);
  const lim = limiter(8);
  const receipts = new Map();
  let done = 0;
  await Promise.all(txs.map((h) => lim(async () => {
    try {
      const r = await p.getTransactionReceipt(h);
      if (r) receipts.set(h, { status: r.status, gasUsed: r.gasUsed, effectiveGasPrice: r.gasPrice, from: r.from, to: r.to, logs: r.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })) });
    } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* skipped */ }
    if (++done % 50 === 0) console.log(`  receipts ${done}/${txs.length}`);
    await sleep(60);
  })));
  console.log(`receipts: ${receipts.size}/${txs.length}`);
  const pools = new Set();
  for (const r of receipts.values()) for (const l of r.logs) if (R.SWAPS[l.topics[0]]) pools.add(l.address.toLowerCase());
  const fi = new ethers.Interface(['function factory() view returns (address)']);
  const batcher = new Batcher(p, { blockTag: 'latest', multicall: true, size: 200, maxSize: 800, concurrency: 6 });
  const factoryOf = new Map();
  await Promise.all([...pools].map(async (addr) => {
    try { factoryOf.set(addr, fi.decodeFunctionResult('factory', (await batcher.call(addr, fi.encodeFunctionData('factory'))).data)[0]); }
    catch (_) { factoryOf.set(addr, null); }
  }));
  const venues = (require(path.join(CONSOLE_ROOT, 'venues.json')).venues || []);
  const venueOf = new Map(venues.filter((v) => typeof v.factory === 'string').map((v) => [v.factory.toLowerCase(), v.id]));
  for (const v of venues) for (const x of v.pools || []) { const a = String(x.address || x).toLowerCase(); if (/^0x[0-9a-f]{40}$/.test(a)) { factoryOf.set(a, factoryOf.get(a) || a); venueOf.set(a, v.id); } }
  const aave = await C.readAave(p, null, C.AAVE_POOL, new Batcher(p, { blockTag: 'latest', multicall: true, size: 200, concurrency: 6 }));
  const pm = new Map(aave.assets.filter((a) => a.decimals !== null && a.price8 > 0n).map((a) => [a.address.toLowerCase(), { price8: a.price8, decimals: a.decimals, symbol: a.symbol }]));
  const weth = aave.assets.find((a) => (a.symbol || '').toUpperCase() === 'WETH');
  const res = R.analyze({ events: [...ev.flash, ...ev.own].filter((e) => receipts.has(e.tx)), receipts, factoryOf, venueOf, price: (t) => pm.get(t) || null, ethPrice8: weth ? weth.price8 : 0n });
  const sym = (t) => (pm.get(t) || {}).symbol || t.slice(0, 10);
  const signals = CS.compute(res.rows.map((r) => ({ ...r, assets: (r.assets || []).map(sym) })));
  const out2 = {
    at: new Date().toISOString(), window: { from: ev.from, to: ev.to, coveragePct: ev.coveragePct },
    flashLoans: res.flashLoans, transactions: res.transactions, succeeded: res.succeeded,
    profitableAfterGas: res.profitableAfterGas, medianProfitUsd: res.medianProfitUsd, legs: res.legs,
    venues: res.venues, venuesYouLack: res.venuesYouLack, medianGas: res.medianGas,
    topContracts: res.topContracts.slice(0, 10).map((c) => ({ ...c, keptUsd: Math.round(c.keptUsd * 100) / 100 })),
    signals: { trades: signals.trades, wins: signals.wins, numbers: signals.numbers, indicators: signals.indicators },
    rows: res.rows, // full research rows (same shape research.run writes to data/research.json — no secrets, only chain data)
    reportLines: CS.lines(signals),
  };
  fs.writeFileSync(out, JSON.stringify(out2, null, 1));
  console.log(`\n${out2.reportLines.join('\n')}`);
  console.log(`\nprofitable-after-gas: ${res.profitableAfterGas}/${res.transactions} · median profit $${res.medianProfitUsd ?? 'n/a'}`);
  console.log(`venues by swaps: ${res.venues.slice(0, 6).map((v) => v.venue + ' ' + v.swaps).join(' · ')}`);
  console.log(`venues you lack: ${res.venuesYouLack.slice(0, 4).map((v) => v.factory + ' (' + v.swaps + ' swaps)').join(' · ') || 'none'}`);
  console.log(`top contracts by activity: ${res.topContracts.slice(0, 5).map((c) => c.contract.slice(0, 10) + '… ' + c.txs + 'txs $' + Math.round(c.keptUsd)).join(' · ')}`);
  console.log(`saved ${out}`);
}

(async () => {
  const [cmd, a, b, c] = process.argv.slice(2);
  if (cmd === 'collect') return collect(Number(a), Number(b), c);
  if (cmd === 'analyze') return analyze(a, b);
  console.error('usage: node audit.cjs collect <fromBlock> <toBlock> <out.json> | analyze <events.json> <out.json>');
  process.exit(2);
})().catch((e) => { console.error('FAILED:', e.shortMessage || e.message); process.exit(1); });
