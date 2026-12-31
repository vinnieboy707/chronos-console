#!/usr/bin/env node
// PURPOSE: Live measurement: block → fresh Aave oracle prices on Arbitrum One, before and after the block-triggered watcher.
// Live measurement: block → fresh Aave oracle prices on Arbitrum One, before and after the block-triggered watcher.
//   node tools/watch-latency.mjs [--before-seconds 40] [--after-seconds 30] [--out /tmp/watch-latency.json]
//
// Source: newHeads over a public Arbitrum websocket (default wss://arbitrum-one-rpc.publicnode.com) for block arrival,
// the same trigger the keeper's scout/radar side and Chronos' wss BlockFeed use, and one Multicall3
// eth_call to the Aave oracle getAssetPrice(WETH, USDC) at the block read over the public RPC hosts in the shared rate
// table (config/rate-budget.json, 20% headroom, spread across hosts, first limit error backs off with no retry).
// Before: the old fast-lane rule (lib/fastgate.cjs at 41cebd2e): a block kick waits for HOT_SCAN_MS (3000 ms) after the
// last re-check started and for the daemon's 250 ms loop pause, then fresh prices are read. After: lib/blockwatch.cjs
// starts the fresh read in the same tick as the block and hands the prices to the next stage. Each phase gets a fresh
// rate budget; window, n, source and the California-time read time are reported. Read-only: no key, no send, no
// transaction; URLs and host names only are printed.

import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Interface } = require('ethers');
const { RateBudget, loadConfig } = require('../lib/ratebudget.cjs');
const { BlockWatch, summarize } = require('../lib/blockwatch.cjs');
const WebSocket = require('ws');

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt; };
const BEFORE_SECONDS = Number(arg('before-seconds', 40));
const AFTER_SECONDS = Number(arg('after-seconds', 30));
const OUT = arg('out', '/tmp/watch-latency.json');
const HEADS_URL = arg('heads', process.env.CHRONOS_HEADS_WSS_URL || 'wss://arbitrum-one-rpc.publicnode.com');
const HOT_MS = 3000; // old fastgate: nextHot = lastFastStart + HOT_SCAN_MS (HOT_SCAN_MS default)
const LOOP_MS = 250; // daemon loop pause: await nap.sleep(250)
const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const AAVE_PROVIDER = '0xa97684ead0e402dc232d5a977953df7ecbab3cdb';
const WETH = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1';
const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';

const HOST_URLS = {
  'arbitrum.drpc.org': 'https://arbitrum.drpc.org',
  'arb1.arbitrum.io': 'https://arb1.arbitrum.io/rpc',
  'arbitrum-one-rpc.publicnode.com': 'https://arbitrum-one-rpc.publicnode.com',
  'arbitrum-rpc.publicnode.com': 'https://arbitrum-rpc.publicnode.com',
};

const oracleIface = new Interface(['function getAssetPrice(address asset) view returns (uint256)']);
const multicallIface = new Interface(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])']);
const providerIface = new Interface(['function getPriceOracle() view returns (address)']);

function nowPt(iso) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(iso || Date.now()));
}

async function ethCall(url, to, data) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(10000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  const body = JSON.parse(text);
  if (body.error) throw new Error(String(body.error.message || 'rpc error').slice(0, 120));
  return body.result;
}

/** One Multicall3 eth_call at the exact block reads every asset's Aave oracle price; 429/rate-limit throws limit=true. */
function makeFreshRead({ oracle, assets, urlOf }) {
  return async ({ block, url, hostId }) => {
    const target = url || urlOf.get(hostId);
    const calls = assets.map((asset) => [oracle, false, oracleIface.encodeFunctionData('getAssetPrice', [asset])]);
    const data = multicallIface.encodeFunctionData('aggregate3', [calls]);
    const t0 = Date.now();
    let res;
    try {
      res = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: MULTICALL3, data }, '0x' + Number(block).toString(16)] }), signal: AbortSignal.timeout(8000) });
    } catch (e) {
      const err = new Error(`fetch failed on ${hostId}: ${e.message}`); throw err;
    }
    const text = await res.text();
    if (res.status === 429) { const err = new Error(`HTTP 429 from ${hostId}`); err.status = 429; err.limit = true; throw err; }
    if (!res.ok) { const err = new Error(`HTTP ${res.status} from ${hostId}`); err.status = res.status; if (/rate|too many|limit|quota/i.test(text)) err.limit = true; throw err; }
    let body;
    try { body = JSON.parse(text); } catch (_) { throw new Error(`RPC ${hostId} returned non-JSON`); }
    if (body.error) {
      const msg = String(body.error.message || JSON.stringify(body.error));
      const err = new Error(msg.slice(0, 160));
      if (/rate|limit|429|too many|compute units|quota/i.test(msg)) err.limit = true;
      throw err;
    }
    const decoded = multicallIface.decodeFunctionResult('aggregate3', body.result)[0];
    const prices = [];
    for (let i = 0; i < decoded.length; i += 1) {
      const [ok, ret] = decoded[i];
      if (!ok) throw new Error(`oracle read failed for ${assets[i]} at block ${block}`);
      const [p] = oracleIface.decodeFunctionResult('getAssetPrice', ret);
      if (p <= 0n) throw new Error(`oracle returned zero for ${assets[i]} at block ${block}`);
      prices.push({ asset: assets[i], price8: p.toString() });
    }
    if (prices.length === 0) throw new Error('no prices returned');
    return { block: Number(block), prices, readMs: Date.now() - t0 };
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** newHeads subscription over a public Arbitrum websocket: onHead(blockNumber, arrivalMs) for every head. */
function subscribeHeads(url, onHead) {
  let ws = null; let closed = false;
  const open = () => {
    if (closed) return;
    ws = new WebSocket(url, { handshakeTimeout: 10000 });
    ws.on('open', () => { if (ws.readyState === 1) ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_subscribe', params: ['newHeads'] })); });
    ws.on('message', (d) => {
      try {
        const j = JSON.parse(d.toString());
        const r = j && j.params && j.params.result;
        if (j && j.method === 'eth_subscription' && r && r.number) onHead(parseInt(r.number, 16), Date.now());
      } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not a head frame */ }
    });
    ws.on('error', () => { /* close follows; the reconnect below runs */ });
    ws.on('close', () => { if (!closed) setTimeout(open, 1000); });
  };
  open();
  return { close() { closed = true; try { if (ws) ws.close(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* closing */ } } };
}

async function runBefore({ seconds, hosts, freshRead, config, urlOf }) {
  const budget = new RateBudget({ config, now: () => Date.now() });
  let pending = null, nextHot = 0, running = false, stopped = false, firstHead = 0;
  const samples = []; const refusals = []; const errors = [];
  let handler = () => {};
  const heads = subscribeHeads(HEADS_URL, (n, at) => { if (!firstHead) firstHead = at; handler(n, at); });
  const t = Date.now();
  while (!firstHead && Date.now() - t < 15000) await wait(50);
  if (!firstHead) { heads.close(); throw new Error(`newHeads websocket ${new URL(HEADS_URL).host} gave no head; cannot measure`); }
  // the old code sets blockKick=true on the first block after a pass and leaves it true until the gate opens; the
  // pass then reads the newest block. So latency runs from that first pending block's arrival to fresh prices.
  handler = (n, at) => { if (!pending) pending = { block: n, at }; else { pending.block = n; } };
  // the old loop: every 250 ms pause wakes, a pending block kick waits for HOT_MS since the last start
  const timer = setInterval(() => {
    if (stopped || running || !pending) return;
    const now = Date.now();
    if (now < nextHot) return;
    const p = pending; pending = null;
    const start = Date.now();
    nextHot = start + HOT_MS;
    running = true;
    const leaseOut = budget.tryLease(hosts.map((h) => h.id), 'watch-latency-before');
    if (!leaseOut.ok) { refusals.push(leaseOut.reason); running = false; return; }
    const lease = leaseOut.lease;
    Promise.resolve()
      .then(() => freshRead({ block: p.block, hostId: lease.hostId, url: urlOf.get(lease.hostId), transport: 'poll', seenAt: p.at }))
      .then((res) => {
        budget.recordSuccess(lease);
        const done = Date.now();
        samples.push({ block: res.block, ms: done - p.at, startDelayMs: start - p.at, readMs: res.readMs, hostId: lease.hostId });
      }, (e) => {
        if (e && (e.limit === true || e.status === 429)) { budget.recordLimitError(lease, e.status || 429, e.message); refusals.push(`rate limit ${lease.hostId}: ${e.message}`); }
        else { budget.recordDown(lease, e && e.message); errors.push(String((e && e.message) || e).slice(0, 120)); }
      })
      .finally(() => { running = false; });
  }, LOOP_MS);
  await wait(seconds * 1000);
  stopped = true; clearInterval(timer);
  while (running) await wait(20);
  heads.close();
  return { phase: 'before', rule: 'HOT_SCAN_MS 3000 ms gate + 250 ms loop pause after the first block that set the pending kick, then fresh read at the newest block', n: samples.length, windowSeconds: seconds, latency: summarize(samples), samples: samples.slice(-20), refused: refusals.length, refusalExamples: refusals.slice(0, 3), errors: errors.slice(0, 3), hosts: hosts.map((h) => h.id), budget: budget.snapshot() };
}

async function runAfter({ seconds, hosts, freshRead, config }) {
  const budget = new RateBudget({ config, now: () => Date.now() });
  let handed = 0; let lastHandoff = null;
  const watch = new BlockWatch({
    hosts, budget, freshRead, job: 'watch-latency-after', pollEveryMs: 60000, label: 'watch-latency', log: () => {},
    onFresh: (res, meta) => { handed += 1; lastHandoff = { block: meta.block, ms: meta.ms, hostId: meta.hostId, prices: res.prices, freshAt: meta.freshAt }; },
  });
  let firstHead = 0;
  const heads = subscribeHeads(HEADS_URL, (n, at) => { firstHead = 1; watch.onBlock(n, { at, transport: 'ws' }); });
  const t = Date.now();
  while (!firstHead && Date.now() - t < 15000) await wait(50);
  if (!firstHead) { heads.close(); throw new Error(`newHeads websocket ${new URL(HEADS_URL).host} gave no head; cannot measure`); }
  await wait(seconds * 1000);
  heads.close();
  await watch.idle();
  const st = watch.status();
  return { phase: 'after', rule: 'block kick starts the fresh read in the same tick (lib/blockwatch.cjs)', n: st.latency.n, windowSeconds: seconds, latency: st.latency, counts: st.counts, transports: st.transports, handoffs: handed, lastHandoff, hosts: hosts.map((h) => h.id), budget: st.budget };
}

async function main() {
  const config = loadConfig();
  const hosts = Object.entries(HOST_URLS).map(([host, url]) => {
    const id = config.hosts.find((h) => h.host === host)?.id;
    if (!id) throw new Error(`host ${host} is not in the rate budget table`);
    return { id, host, url };
  });
  const urlOf = new Map(hosts.map((h) => [h.id, h.url]));
  const firstUrl = urlOf.get(hosts[0].id);
  // setup read: resolve the Aave oracle through the pool's address provider, then check the two assets once (outside the measured phases)
  const oracleRaw = await ethCall(firstUrl, AAVE_PROVIDER, providerIface.encodeFunctionData('getPriceOracle', []));
  const [oracle] = providerIface.decodeFunctionResult('getPriceOracle', oracleRaw);
  const assets = [];
  for (const asset of [WETH, USDC]) {
    try {
      const raw = await ethCall(firstUrl, oracle, oracleIface.encodeFunctionData('getAssetPrice', [asset]));
      const [p] = oracleIface.decodeFunctionResult('getAssetPrice', raw);
      if (p > 0n) assets.push(asset);
    } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* asset not priced by this oracle: left out */ }
  }
  if (assets.length === 0) throw new Error('the Aave oracle returned no usable price for WETH or USDC; cannot measure');
  const freshRead = makeFreshRead({ oracle, assets, urlOf });
  const readAtPtStart = nowPt();
  const before = await runBefore({ seconds: BEFORE_SECONDS, hosts, freshRead, config, urlOf });
  const after = await runAfter({ seconds: AFTER_SECONDS, hosts, freshRead, config });
  const result = {
    source: { blocks: 'Arbitrum newHeads over ' + HEADS_URL, prices: `Aave oracle ${oracle} getAssetPrice(${assets.join(', ')}) via Multicall3 ${MULTICALL3} at the block`, hosts: hosts.map((h) => h.id + ' ' + h.url) },
    readAtPt: readAtPtStart,
    readAtPtEnd: nowPt(),
    readAtUtc: new Date().toISOString(),
    assets,
    before, after,
  };
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n');
  const line = (p) => `${p.phase}: n=${p.n} window=${p.windowSeconds}s p50=${p.latency.p50 ?? '-'} ms p95=${p.latency.p95 ?? '-'} ms min=${p.latency.min ?? '-'} max=${p.latency.max ?? '-'} mean=${p.latency.mean ?? '-'} ms${p.phase === 'before' ? ` refused=${p.refused}` : ` refused=${p.counts.refused} limitErrors=${p.counts.limitErrors} handoffs=${p.handoffs}`}`;
  console.log('watch latency (block → fresh Aave oracle prices) · read at ' + readAtPtStart + ' PT');
  console.log('source: ' + result.source.blocks + ' · ' + result.source.prices);
  console.log(line(before));
  console.log(line(after));
  console.log('wrote ' + OUT);
  if (before.n === 0 || after.n === 0 || after.handoffs === 0) process.exitCode = 1;
}

main().catch((e) => { console.error('watch-latency FAILED: ' + (e && e.message ? e.message : e)); process.exitCode = 1; });
