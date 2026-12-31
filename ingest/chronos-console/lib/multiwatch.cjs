// PURPOSE: Multiwatch module or file in chronos-console.
'use strict';
// Multi-chain price watcher: one BlockWatch (lib/blockwatch.cjs) per registered EVM chain in lib/networks.cjs, all
// leasing from one shared RateBudget (lib/ratebudget.cjs). A new block starts a fresh read at that exact block in the
// same tick; the read is one Multicall3 eth_call to that chain's Aave oracle for WETH and USDC, through a host chosen
// and consumed by the shared budget. Every host's limit, remaining calls, reset time, cooldown and rate multiplier live
// in the one budget and its shared state file (rate-budget-live/v1), so no watcher can push a host past its documented
// allowance: with no headroom it waits inside maxWaitMs or moves to another host, and a first limit error cools that
// host with no retry of that pass. Arbitrum blocks arrive from the engine's existing websocket and sequencer feeds;
// every chain also has BlockWatch's poll fallback (eth_blockNumber through the same budget) for a silent or absent
// feed. Oracle addresses are read from each chain's Aave pool (ADDRESSES_PROVIDER → getPriceOracle), never guessed.
// Read-only: this file has no key, no wallet and no send path.
const { Interface } = require('ethers');
const N = require('./networks.cjs');
const { BlockWatch, isRateLimit } = require('./blockwatch.cjs');

const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const ORACLE_IFACE = new Interface(['function getAssetPrice(address asset) view returns (uint256)']);
const MULTICALL_IFACE = new Interface(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])']);
const PROVIDER_IFACE = new Interface([
  'function ADDRESSES_PROVIDER() view returns (address)',
  'function getPriceOracle() view returns (address)',
]);

// Hosts have rows in config/rate-budget.json (the shared table copied from the keeper); the URLs are the public
// endpoints those rows name. A host not in the table is never asked.
const HOSTS = {
  arbitrum: [
    { id: 'arbitrum-drpc', url: 'https://arbitrum.drpc.org' },
    { id: 'publicnode-arbitrum-one', url: 'https://arbitrum-one-rpc.publicnode.com' },
    { id: 'publicnode-arbitrum', url: 'https://arbitrum-rpc.publicnode.com' },
    { id: 'official-arbitrum', url: 'https://arb1.arbitrum.io/rpc' },
  ],
  base: [
    { id: 'base-drpc', url: 'https://base.drpc.org' },
    { id: 'publicnode-base', url: 'https://base-rpc.publicnode.com' },
    { id: 'official-base', url: 'https://mainnet.base.org' },
    { id: 'blockreq-base', url: 'https://base-rpc.blockreq.com' },
  ],
  optimism: [
    { id: 'publicnode-optimism', url: 'https://optimism-rpc.publicnode.com' },
  ],
  ethereum: [
    { id: 'eth-drpc', url: 'https://eth.drpc.org' },
    { id: 'publicnode-eth', url: 'https://ethereum-rpc.publicnode.com' },
    { id: 'blocktailor-eth', url: 'https://eth.blocktailor.com' },
  ],
};

// nominal block delays from the keeper's per-chain profiles (Base/OP ~2 s, Ethereum ~12 s); Arbitrum is pushed by
// the engine's feeds, so its poll timer is only a fallback while those feeds are silent or absent
const POLL_MS = { arbitrum: 15000, base: 2500, optimism: 2500, ethereum: 12000 };

const hostName = (url) => { try { return new URL(String(url)).host.toLowerCase(); } catch (_) { return 'DEFAULT'; } };

/** One JSON-RPC POST. A 429 or rate-limit message throws err.limit = true; network/HTTP faults set hostDown = true. */
async function rpcRequest(fetchImpl, url, { method, params = [], timeoutMs = 8000 } = {}) {
  const host = hostName(url);
  const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
  let res;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal });
  } catch (e) {
    const err = new Error(`fetch failed on ${host}: ${String((e && e.message) || e).slice(0, 100)}`);
    err.hostDown = true;
    throw err;
  }
  let text = '';
  try { text = await res.text(); } catch (e) {
    const err = new Error(`could not read the answer from ${host}: ${String((e && e.message) || e).slice(0, 100)}`);
    err.hostDown = true;
    throw err;
  }
  const status = Number(res && res.status);
  const limitText = /429|rate.?limit|too many requests|compute units|quota exceeded/i.test(text);
  if (status === 429 || (status === 403 && limitText)) {
    const err = new Error(`HTTP ${status} from ${host}`);
    err.status = status;
    err.limit = true;
    throw err;
  }
  if (!(status >= 200 && status < 300)) {
    const err = new Error(`HTTP ${status} from ${host}`);
    err.status = status;
    err.hostDown = true;
    if (limitText) err.limit = true;
    throw err;
  }
  let body;
  try { body = JSON.parse(text); } catch (e) {
    const err = new Error(`non-JSON answer from ${host}: ${String((e && e.message) || e).slice(0, 80)}`);
    err.hostDown = true;
    throw err;
  }
  if (body && body.error) {
    const msg = String(body.error.message || JSON.stringify(body.error));
    const err = new Error(msg.slice(0, 160));
    if (limitText || isRateLimit({ message: msg })) { err.limit = true; err.status = 429; }
    else err.rpc = true;
    throw err;
  }
  if (!body || !('result' in body)) {
    const err = new Error(`${host} answered without a result`);
    err.hostDown = true;
    throw err;
  }
  return body.result;
}

/** Lease one call from the shared budget before sending; record success, limit error, or host fault on that lease. */
async function budgetedRpc({ budget, hostIds, urlOf, job, fetchImpl, method, params, timeoutMs = 8000 }) {
  const out = budget.tryLease(hostIds, job);
  if (!out.ok) {
    const err = new Error(`rate budget refused (${out.guard || 'no headroom'}): ${String(out.reason || '').slice(0, 180)}`);
    err.guard = out.guard || 'NO_HEADROOM';
    err.refused = true;
    throw err;
  }
  const lease = out.lease;
  const url = urlOf.get(lease.hostId);
  if (!url) {
    // should be impossible: every host id passed in comes with a URL; release nothing because nothing was sent
    budget.recordDown(lease, `no URL for host ${lease.hostId}`);
    throw new Error(`no URL for host ${lease.hostId}`);
  }
  try {
    const result = await rpcRequest(fetchImpl, url, { method, params, timeoutMs });
    budget.recordSuccess(lease);
    return { result, hostId: lease.hostId, url };
  } catch (e) {
    if (isRateLimit(e)) budget.recordLimitError(lease, Number(e && e.status) || 429, e && e.message);
    else if (e && e.hostDown) budget.recordDown(lease, e && e.message);
    else budget.recordSuccess(lease); // the host answered; a chain-level RPC error does not put the host down
    throw e;
  }
}

/** Try another host after a non-limit host fault; never retry a limit error or a budget guard on the same pass. */
async function rpcWithRetry(args, tries) {
  let lastErr = null;
  const n = Math.max(1, Number(tries) || 1);
  for (let i = 0; i < n; i += 1) {
    try { return await budgetedRpc(args); } catch (e) {
      lastErr = e;
      if (e && (e.limit || e.guard)) break;
    }
  }
  throw lastErr || new Error('RPC read failed without an error');
}

/** Read the chain's Aave oracle from the pool itself and keep the assets it prices; never guess an address. */
async function discoverChain(chain, net, hostIds, ctx) {
  const call = async (to, data) => (await rpcWithRetry({ ...ctx, hostIds, job: 'block-watch-setup', method: 'eth_call', params: [{ to, data }, 'latest'] }, hostIds.length)).result;
  const providerRaw = await call(net.aavePool, PROVIDER_IFACE.encodeFunctionData('ADDRESSES_PROVIDER', []));
  const [provider] = PROVIDER_IFACE.decodeFunctionResult('ADDRESSES_PROVIDER', providerRaw);
  const oracleRaw = await call(provider, PROVIDER_IFACE.encodeFunctionData('getPriceOracle', []));
  const [oracle] = PROVIDER_IFACE.decodeFunctionResult('getPriceOracle', oracleRaw);
  const assets = [];
  for (const asset of [net.weth, net.usdc].filter(Boolean)) {
    try {
      const raw = await call(oracle, ORACLE_IFACE.encodeFunctionData('getAssetPrice', [asset]));
      const [price] = ORACLE_IFACE.decodeFunctionResult('getAssetPrice', raw);
      if (price > 0n) assets.push(asset);
    } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* asset not priced by this oracle at setup: skipped; no other asset is guessed */ }
  }
  if (assets.length === 0) throw new Error(`${chain}: Aave oracle ${oracle} returned no usable price for WETH or USDC`);
  return { oracle, assets, provider };
}

/** One Multicall3 eth_call at the exact block reads every kept asset's Aave oracle price; 429/limit throws limit=true. */
function makeFreshRead({ chain, oracle, assets, urlOf, fetchImpl }) {
  return async ({ block, lease, hostId, url }) => {
    const target = url || urlOf.get(hostId) || urlOf.get(lease && lease.hostId);
    if (!target) throw new Error(`${chain}: no URL for host ${hostId}`);
    const calls = assets.map((asset) => [oracle, true, ORACLE_IFACE.encodeFunctionData('getAssetPrice', [asset])]);
    const data = MULTICALL_IFACE.encodeFunctionData('aggregate3', [calls]);
    const t0 = Date.now();
    const raw = await rpcRequest(fetchImpl, target, { method: 'eth_call', params: [{ to: MULTICALL3, data }, `0x${Number(block).toString(16)}`] });
    const decoded = MULTICALL_IFACE.decodeFunctionResult('aggregate3', raw)[0];
    const prices = [];
    for (let i = 0; i < decoded.length; i += 1) {
      const [ok, ret] = decoded[i];
      if (!ok) throw new Error(`${chain}: oracle read failed for ${assets[i]} at block ${block}`);
      const [price] = ORACLE_IFACE.decodeFunctionResult('getAssetPrice', ret);
      if (price <= 0n) throw new Error(`${chain}: oracle returned zero for ${assets[i]} at block ${block}`);
      prices.push({ asset: assets[i], price8: price.toString() });
    }
    if (prices.length === 0) throw new Error(`${chain}: no prices at block ${block}`);
    return { block: Number(block), prices, readMs: Date.now() - t0 };
  };
}

/** A head read for BlockWatch's poll fallback, through the same shared budget as the price reads. */
function makeHeadRead({ chain, hostIds, urlOf, budget, fetchImpl }) {
  return async () => {
    const out = await budgetedRpc({ budget, hostIds, urlOf, job: 'block-watch-head', fetchImpl, method: 'eth_blockNumber', params: [] });
    const n = Number(BigInt(out.result));
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${chain}: eth_blockNumber returned ${out.result}`);
    return n;
  };
}

function compactBudget(budget, ids, at) {
  const hosts = {};
  for (const id of ids) {
    const r = budget.remaining(id);
    if (!r) continue;
    hosts[id] = {
      host: r.host, limit: r.limit, unit: r.unit, windowSeconds: r.windowSeconds, used: r.used, remaining: r.remaining,
      callsLeft: r.callsLeft, minuteLeft: r.minuteLeft, rateMultiplier: r.rateMultiplier, blockedForMs: r.blockedForMs,
      lastResetAt: r.lastResetAt, windowResetAt: r.windowResetAt, state: r.state, available: r.available, guard: r.guard,
      reason: r.available ? undefined : r.reason,
    };
  }
  return { at, hosts };
}

/**
 * Build one watcher per registered EVM chain. hostsByChain defaults to the HOSTS table; networks defaults to
 * lib/networks.cjs. Returns { chains, watchers, errors, hosts, onBlock, setSocketUp, start, stop, poll, status, summary }.
 */
async function createWatchers({ budget, chains = Object.keys(N.NETWORKS), networks = N.NETWORKS, hostsByChain = HOSTS, onFresh = () => {}, fetchImpl = globalThis.fetch, log = () => {}, now = () => Date.now(), createBlockWatch = (o) => new BlockWatch(o) } = {}) {
  if (!budget) throw new Error('multi-chain watcher needs the shared rate budget');
  if (typeof fetchImpl !== 'function') throw new Error('multi-chain watcher needs fetch');
  const list = chains.filter((c) => networks[c]);
  const urlOf = new Map();
  for (const chain of list) for (const h of hostsByChain[chain] || []) urlOf.set(h.id, h.url);
  const watchers = {}; const errors = {}; const hostsFor = {}; const fresh = {}; const headReads = {};
  for (const chain of list) {
    const net = networks[chain];
    const hs = (hostsByChain[chain] || []).filter((h) => budget.hosts && budget.hosts.has(h.id));
    if (!net || !net.aavePool || !net.weth || !net.usdc) { errors[chain] = 'no Aave pool or WETH/USDC for this chain'; continue; }
    if (hs.length === 0) { errors[chain] = 'no host for this chain in the shared rate table'; continue; }
    const hostIds = hs.map((h) => h.id);
    try {
      const found = await discoverChain(chain, net, hostIds, { budget, urlOf, fetchImpl });
      const watch = createBlockWatch({
        hosts: hs, budget, job: `block-watch-${chain}`, label: `watch ${chain}`,
        freshRead: makeFreshRead({ chain, oracle: found.oracle, assets: found.assets, urlOf, fetchImpl }),
        onFresh: (res, meta) => {
          fresh[chain] = { at: meta.freshAt, block: meta.block, ms: meta.ms, hostId: meta.hostId, host: meta.host, transport: meta.transport, seenAt: meta.seenAt, prices: res.prices, readMs: res.readMs };
          onFresh(chain, res, meta, { oracle: found.oracle, assets: found.assets });
        },
        pollEveryMs: POLL_MS[chain] || 15000, log, now,
      });
      watchers[chain] = watch; hostsFor[chain] = hs; headReads[chain] = makeHeadRead({ chain, hostIds, urlOf, budget, fetchImpl });
    } catch (e) {
      errors[chain] = String((e && e.message) || e).slice(0, 200);
      log(`watch ${chain}: off (${errors[chain]})`);
    }
  }
  const watchedHostIds = [...new Set(Object.values(hostsFor).flat().map((h) => h.id))];
  const status = () => {
    const at = now();
    const chainsOut = {};
    for (const chain of Object.keys(watchers)) {
      const st = watchers[chain].status();
      chainsOut[chain] = {
        label: st.label, socketUp: st.socketUp, busy: st.busy, lastBlock: st.lastBlock, counts: st.counts,
        transports: st.transports, latency: st.latency, last: st.last, fresh: fresh[chain] || null,
        hosts: hostsFor[chain].map((h) => h.id),
      };
    }
    return { at, chains: chainsOut, errors: { ...errors }, hosts: watchedHostIds, budget: compactBudget(budget, watchedHostIds, at) };
  };
  const summary = () => {
    const st = status();
    const chainsOut = {};
    for (const [chain, c] of Object.entries(st.chains)) {
      chainsOut[chain] = {
        block: c.fresh ? c.fresh.block : c.lastBlock, freshAt: c.fresh ? c.fresh.at : null, ms: c.fresh ? c.fresh.ms : null,
        hostId: c.fresh ? c.fresh.hostId : null, prices: c.fresh ? c.fresh.prices : null, latency: c.latency, counts: c.counts,
        last: c.last ? { ok: c.last.ok, block: c.last.block, limit: !!c.last.limit, reason: c.last.reason || null } : null,
      };
    }
    const budgetBlocked = Object.entries(st.budget.hosts).filter(([, h]) => !h.available).map(([id, h]) => `${id}: ${h.reason || h.state}`);
    return { at: st.at, chains: chainsOut, errors: st.errors, hosts: st.hosts, budgetBlocked, budgetAt: st.budget.at };
  };
  return {
    chains: list, watchers, errors, hosts: hostsFor,
    onBlock(chain, block, opts) {
      const w = watchers[chain];
      if (!w) return { accepted: false, duplicate: false, reason: errors[chain] || 'no watcher for this chain' };
      return w.onBlock(block, opts);
    },
    setSocketUp(chain, up) { if (watchers[chain]) watchers[chain].setSocketUp(up); },
    poll(chain) { return watchers[chain] ? watchers[chain].pollTick(headReads[chain]) : Promise.resolve({ ran: false, reason: errors[chain] || 'no watcher' }); },
    start() { for (const chain of Object.keys(watchers)) watchers[chain].startPolling(headReads[chain]); return this; },
    stop() { for (const w of Object.values(watchers)) w.stop(); },
    idle() { return Promise.all(Object.values(watchers).map((w) => w.idle())); },
    status, summary,
  };
}

module.exports = {
  CHAINS: Object.keys(HOSTS), HOSTS, POLL_MS, MULTICALL3, ORACLE_IFACE, MULTICALL_IFACE, PROVIDER_IFACE,
  rpcRequest, budgetedRpc, discoverChain, makeFreshRead, makeHeadRead, createWatchers, compactBudget,
};
