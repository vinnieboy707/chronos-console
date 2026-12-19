'use strict';
// ENDPOINTS: every free endpoint Chronos can read, per chain and per data type, in the order it is asked.
//
// This module adds no list of its own where one exists. The keyless nodes are lib/networks.cjs PUBLIC_RPCS (each with
// the eth_getLogs width it answered, its websocket, batch and published rate); a free-tier key you already set
// (ALCHEMY_API_KEY, INFURA_API_KEY) becomes a node on every chain it serves through lib/providers.cjs FREE_KEY_RPC; the
// explorers (Blockscout, Routescan, OKLink, Etherscan V2, and Helius on Solana) are lib/explorers.cjs. Pacing is
// lib/apipace.cjs (lib/components.cjs GAPS) and the daily budgets are lib/daycap.cjs. What this module owns is the
// ROUTING: which of those endpoints may answer which data type, best first, so a read is never sent to an endpoint that
// refuses it (eth_getLogs never goes to a node whose logsBlocks is 0, as PublicNode Arbitrum answered HTTP 403), and a
// send-only endpoint (the Arbitrum and Base sequencers) is never asked to read.
//
// Order per data type (fastest free first): your own node (ARB_RPC_URL, BASE_RPC_URL, ETH_RPC_URL), then a free-tier key
// you set (Alchemy, Infura), then the keyless nodes in lib/networks.cjs order, then the explorers in lib/explorers.cjs
// order (Etherscan last, POLICIES.md §3.8). A failure (HTTP 429, 403, 5xx, a JSON-RPC error, no answer in time, the day
// cap) moves to the next endpoint; it is not retried on the same one (attempts 1). When every endpoint has failed the
// read is FAILED and names each one: never zero, never empty.
//
// Read-only. This module sends no transaction: a send method is refused before any endpoint is chosen. Keys travel only
// in the request that needs them; rows, errors and listings carry setting NAMES and hosts, never a key or a keyed url.
const N = require('./networks.cjs');
const X = require('./explorers.cjs');
const PR = require('./providers.cjs');
const DC = require('./daycap.cjs');
const { gapFor } = require('./apipace.cjs');

const READ_DATE = '2026-12-19';
const CHAINS = {
  arbitrum: { id: 42161, name: 'Arbitrum One', role: 'live' },
  base: { id: 8453, name: 'Base', role: 'read-only' },
  ethereum: { id: 1, name: 'Ethereum', role: 'read-only' },
  solana: { id: X.SOLANA, name: 'Solana', role: 'read-only' },
};
const TYPES = ['logs', 'receipts', 'traces', 'source', 'balances', 'solhistory'];

// Send-only endpoints: listed so they are named, never asked to read (docs.arbitrum.io node-providers: the sequencer
// endpoint supports only eth_sendRawTransaction and eth_sendRawTransactionConditional; docs.base.org: "only to send
// transactions"). Chronos's own send path is lib/seqsubmit.cjs and is not changed here.
const SEND_ONLY = [
  { chain: 42161, name: 'Arbitrum sequencer (send-only)', url: 'https://arb1-sequencer.arbitrum.io/rpc', source: 'docs.arbitrum.io/build-decentralized-apps/reference/node-providers (read 2026-12-19)' },
  { chain: 8453, name: 'Base sequencer (send-only)', url: 'https://mainnet-sequencer.base.org', source: 'docs.base.org/base-chain/quickstart/connecting-to-base (read 2026-12-19)' },
];
const isSendOnly = (url) => SEND_ONLY.some((s) => s.url === String(url || '').replace(/\/+$/, '') || s.url === String(url || ''));

// Free keys: what each turns on, where to get it, and the one-line command that sets it (hidden prompt, saved to .env).
const FREE_KEYS = [
  { env: 'OKLINK_API_KEY', what: 'OKLink explorer on Ethereum, Arbitrum One and Base: the only free keyed reader on Base (1,000,000 calls, 3/s)', signup: 'oklink.com (API, free plan)', chains: [1, 42161, 8453] },
  { env: 'HELIUS_API_KEY', what: 'Helius on Solana: reads and address history first (1M credits a month, 10 req/s)', signup: 'helius.dev (free plan)', chains: [X.SOLANA] },
  { env: 'ETHERSCAN_API_KEY', what: 'Etherscan V2 on Ethereum and Arbitrum One (Base is paid there): 3/s, 100k a day', signup: 'etherscan.io/myapikey', chains: [1, 42161] },
  { env: 'BLOCKSCOUT_API_KEY', what: 'the Blockscout API on Ethereum and Arbitrum One (Base is paid there): 5/s, 100k credits a day', signup: 'dev.blockscout.com', chains: [1, 42161] },
  { env: 'ROUTESCAN_API_KEY', what: 'Routescan from the keyless 2/s and 10,000 a day to 5/s and 100k', signup: 'routescan.io', chains: [1, 42161, 8453], optional: true },
  { env: 'ALCHEMY_API_KEY', what: 'Alchemy free (30M CU a month) as a node on Arbitrum One, Base and Ethereum', signup: 'alchemy.com', chains: [1, 42161, 8453] },
  { env: 'INFURA_API_KEY', what: 'Infura free (3M credits a day across chains) as a node on Arbitrum One, Base and Ethereum', signup: 'infura.io', chains: [1, 42161, 8453] },
];
// Free-looking plans that are not free, so they are named and never wired (read 2026-12-19).
const NOT_FREE = [
  'QuickNode: a one-month trial (10M credits), not a free plan (chainstack.com/learn/compare/free-ethereum-rpc)',
  'Tenderly Node RPC: "The Free plan does not include Node RPC access" (docs.tenderly.co/node-rpc/pricing)',
  'Solscan Pro API: from $199 a month (docs.solscan.io)',
  'Blockscout API and Etherscan V2 on Base: paid plans only (lib/explorers.cjs)',
  'Ankr keyless: refuses calls without a key (-32000, 2026-12-05); its freemium needs ANKR_ARB_URL',
];

class EndpointError extends Error {
  constructor(message, tried = []) { super(message); this.name = 'EndpointError'; this.code = 'ENDPOINTS'; this.tried = tried; }
}

const hostOf = (u) => { try { return new URL(u).hostname; } catch (_) { return 'unknown host'; } };
const clip = (s, n = 90) => String(s == null ? '' : s).replace(/(apikey|api-key|api_key|key)=[^&\s"']+/gi, '$1=…').replace(/\/v[23]\/[A-Za-z0-9_-]{8,}/g, '/v…/…').replace(/\s+/g, ' ').slice(0, n);
const reader = (get) => (typeof get === 'function' ? get : (k) => (get || {})[k]);

/** a chain key, alias or id → its CHAINS entry (null when unknown: the caller refuses, never guesses) */
function chainOf(c) {
  const k = String(c == null ? 'arbitrum' : c).toLowerCase();
  if (CHAINS[k]) return { key: k, ...CHAINS[k] };
  const alias = { arb: 'arbitrum', 'arbitrum-one': 'arbitrum', eth: 'ethereum', mainnet: 'ethereum', sol: 'solana' }[k];
  if (alias) return { key: alias, ...CHAINS[alias] };
  const hit = Object.entries(CHAINS).find(([, v]) => String(v.id) === k);
  return hit ? { key: hit[0], ...hit[1] } : null;
}
const netOf = (key) => (key === 'ethereum' ? N.READ_CHAINS.ethereum : N.NETWORKS[key]);

/** the node rows of one EVM chain: your nodes, free keys, keyless, each with what it can do and how it is paced */
function rpcRows(key, get) {
  const net = netOf(key); const read = reader(get);
  return N.fallbackRpcs(net, read).filter((e) => !isSendOnly(e.url)).map((e) => {
    const yours = net.rpcEnv.includes(e.name); const host = hostOf(e.url); const cap = DC.rowFor(host);
    const keyless = !yours && !e.keyEnv;
    const limit = [e.perSec ? `${e.perSec} req/s` : null, e.perDay ? `${e.perDay} a day` : null].filter(Boolean).join(', ') || (yours ? 'your plan (chronos nodes)' : 'no published rate');
    return {
      kind: 'rpc', name: e.name, host, url: e.url, keyless, yours, keyEnv: e.keyEnv || (yours ? [e.name] : null),
      logsBlocks: e.logsBlocks, ws: !!e.ws, batch: e.batch || null, limit, gapMs: gapFor(e.url), dayCap: cap ? cap.cap : null,
      verified: yours ? 'your node' : e.measured ? `measured ${e.measured}` : 'unverified here: verify-real public-fallbacks on your device settles it',
      usable: e.answers !== false, why: e.answers === false ? `did not answer when measured (${clip(e.note, 60)})` : null,
      trace: !!(PR.P[PR.identify(e.url).id] && (PR.P[PR.identify(e.url).id].methods || {}).debug_traceCall),
    };
  });
}

// which lib/explorers.cjs reads each data type uses; OKLink serves head, receipt and logs only
const EXPLORER_OP = { logs: 'logs', receipts: 'receipt', balances: 'balance', source: 'abi', solhistory: 'history' };
const OKLINK_OPS = ['head', 'receipt', 'logs'];

function explorerRows(chainId, type, get) {
  const op = EXPLORER_OP[type]; if (!op) return [];
  return X.plan(chainId, reader(get)).filter((e) => !(e.style === 'oklink' && !OKLINK_OPS.includes(op))).map((e) => {
    const host = e.url ? hostOf(e.url) : null; const cap = host ? DC.rowFor(host) : null;
    return { kind: 'explorer', name: e.name, host, url: e.url, keyless: !e.keyEnv || /routescan|blockscout-instance|sol-/.test(e.id), keyEnv: e.keyEnv ? [e.keyEnv] : null, limit: e.limits, gapMs: e.url ? gapFor(e.url) : null, dayCap: cap ? cap.cap : null, verified: e.tier === 'unverified' ? 'coverage unverified: chronos explorers --probe settles it' : 'explorers check', usable: e.usable, why: e.why };
  });
}

/**
 * Every endpoint for one chain and data type, best first, each usable or not with why.
 * → { chain, type, rows: [{ kind, name, host, usable, why, limit, gapMs, dayCap, logsBlocks?, verified }], note }
 */
function plan(chain, type, get = (k) => process.env[k]) {
  const c = chainOf(chain); if (!c) throw new EndpointError(`unknown chain ${chain} (known: ${Object.keys(CHAINS).join(', ')})`);
  if (!TYPES.includes(type)) throw new EndpointError(`unknown data type ${type} (known: ${TYPES.join(', ')})`);
  if (c.key === 'solana') {
    if (!['solhistory', 'balances', 'receipts'].includes(type)) return { chain: c.key, type, rows: [], note: `${type} is not a Solana read here` };
    return { chain: c.key, type, rows: explorerRows(X.SOLANA, 'solhistory', get), note: type === 'solhistory' ? 'getSignaturesForAddress: 1 Helius credit a call' : null };
  }
  if (type === 'solhistory') return { chain: c.key, type, rows: [], note: 'Solana only' };
  const nodes = rpcRows(c.key, get);
  if (type === 'logs') return { chain: c.key, type, rows: [...nodes.filter((r) => r.logsBlocks > 0), ...explorerRows(c.id, type, get)], note: 'nodes whose eth_getLogs answer is refused (logsBlocks 0) are left out' };
  if (type === 'traces') {
    return { chain: c.key, type, rows: nodes.filter((r) => r.trace), note: 'no keyless endpoint serves traces (base.org has no debug/trace namespace; the Arbitrum public RPC publishes none): debug_traceCall on an Infura key you set; otherwise Tenderly (paid) or Phalcon (web UI) for a reverted trade' };
  }
  if (type === 'source') return { chain: c.key, type, rows: explorerRows(c.id, type, get), note: 'verified source and ABI come from explorers only (OKLink publishes no ABI read in the docs read)' };
  return { chain: c.key, type, rows: [...nodes, ...explorerRows(c.id, type, get)], note: null };
}

/** the usable rows only, in order */
function route(chain, type, get) { return plan(chain, type, get).rows.filter((r) => r.usable); }

/** free keys not set, each with the one-line owner command (names only) */
function missingKeys(get = (k) => process.env[k]) {
  const read = reader(get);
  return FREE_KEYS.filter((k) => !String(read(k.env) || '').trim()).map((k) => ({ ...k, command: `chronos set ${k.env}` }));
}

const SEND_RE = /^(eth_send|eth_sign|personal_|eth_sendRawTransaction)/;
const widthOf = (q) => { try { return Number(BigInt(q.toBlock) - BigInt(q.fromBlock)) + 1; } catch (_) { return null; } };

class EndpointReader {
  /** get: settings reader · fetchImpl: fetch (tests pass a fake) · cap: lib/daycap.cjs counter · pacer: ApiPacer */
  constructor({ get = (k) => process.env[k], fetchImpl = fetch, cap = null, pacer = null, wait = null, timeoutMs = 10000 } = {}) {
    this.get = reader(get); this.fetch = fetchImpl; this.cap = cap; this.pacer = pacer; this.timeoutMs = timeoutMs;
    this.wait = wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async _post(row, body, label) {
    (this.cap || DC.shared()).take(row.url);
    if (this.pacer) await this.pacer.pace(row.url, label); else await this.wait(row.gapMs || gapFor(row.url));
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      const r = await this.fetch(row.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: ac.signal });
      if (r.status === 429) throw new Error('HTTP 429 rate limit');
      if (r.status === 403) throw new Error('HTTP 403 refused');
      if (r.status >= 500) throw new Error(`HTTP ${r.status}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (j && j.error) throw new Error(clip(j.error.message || j.error.code || 'error'));
      if (!j || j.result === undefined) throw new Error('no result');
      return j.result;
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error(`no answer in ${Math.round(this.timeoutMs / 1000)} s`);
      throw e;
    } finally { clearTimeout(t); }
  }

  /**
   * one JSON-RPC read on an EVM chain, routed by data type → { value, by, tried }. eth_getLogs is sent only to a node
   * whose logsBlocks covers the range asked; a send method is refused outright.
   */
  async rpc(chain, type, method, params = []) {
    if (SEND_RE.test(String(method))) throw new EndpointError(`refused: ${method} sends; this reader is read-only`);
    const c = chainOf(chain); if (!c || c.key === 'solana') throw new EndpointError(`rpc() reads EVM chains only, not ${chain}`);
    const rows = route(c.key, type, this.get).filter((r) => r.kind === 'rpc'); const tried = [];
    const width = method === 'eth_getLogs' ? widthOf((params && params[0]) || {}) : null;
    for (const row of rows) {
      if (method === 'eth_getLogs' && !(width > 0 && width <= row.logsBlocks)) { tried.push(`${row.name} (${row.host}): range ${width} wider than its ${row.logsBlocks} blocks`); continue; }
      try { const value = await this._post(row, { jsonrpc: '2.0', id: 1, method, params }, method); return { value, by: row.name, tried }; }
      catch (err) { if (err instanceof EndpointError) throw err; tried.push(`${row.name} (${row.host}): ${err && err.code === 'DAY_CAP' ? 'day cap reached' : clip(err && err.message)}`); }
    }
    throw new EndpointError(`FAILED: no ${c.name} node answered ${method} for ${type}: ${tried.join(' · ') || 'none configured'}`, tried);
  }

  /** an explorer read (lib/explorers.cjs ask) on the chain: receipts, logs, balances, source, Solana history */
  async explorer(chain, op, ...args) {
    const c = chainOf(chain); if (!c) throw new EndpointError(`unknown chain ${chain}`);
    return new X.Explorers({ chain: c.id, get: this.get, fetchImpl: this.fetch, cap: this.cap, pacer: this.pacer, wait: this.wait, timeoutMs: this.timeoutMs }).ask(op, ...args);
  }

  /** one node: its chain id and its latest block's number and age → { ok, chainId, head, ageSec, why } */
  async probeNode(row, wantId, nowSec = Math.floor(Date.now() / 1000)) {
    try {
      const id = Number(BigInt(await this._post(row, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, 'eth_chainId')));
      if (id !== wantId) return { ok: false, chainId: id, why: `answers chain ${id}, not ${wantId}` };
      const b = await this._post(row, { jsonrpc: '2.0', id: 2, method: 'eth_getBlockByNumber', params: ['latest', false] }, 'eth_getBlockByNumber');
      const head = Number(BigInt(b.number)); const ageSec = nowSec - Number(BigInt(b.timestamp));
      if (ageSec > 300) return { ok: false, chainId: id, head, ageSec, why: `stale: latest block is ${ageSec} s old` };
      return { ok: true, chainId: id, head, ageSec };
    } catch (e) { return { ok: false, why: e && e.code === 'DAY_CAP' ? 'day cap reached' : clip(e && e.message) }; }
  }
}

/** the text for chronos endpoints: per chain and data type, configured and paced endpoints, then the missing keys */
function describe(get = (k) => process.env[k], chains = Object.keys(CHAINS)) {
  const out = [];
  for (const key of chains) {
    const c = chainOf(key); out.push(`  ${c.name} (${c.key === 'solana' ? 'solana' : c.id}) · ${c.role}`);
    for (const type of TYPES) {
      const p = plan(c.key, type, get); if (!p.rows.length && /only|not a Solana/.test(p.note || '')) continue;
      out.push(`    ${type}`);
      if (!p.rows.length) out.push('      · none free');
      for (const r of p.rows) {
        const pace = [r.gapMs ? `paced ${r.gapMs} ms` : null, r.dayCap ? `day cap ${r.dayCap}` : null, r.kind === 'rpc' && type === 'logs' ? `logs ≤ ${r.logsBlocks} blocks` : null].filter(Boolean).join(', ');
        out.push(`      ${r.usable ? '✓' : '·'} ${r.name.padEnd(28)} ${r.usable ? `${r.keyless ? 'keyless' : 'key'} · ${r.limit}${pace ? ' · ' + pace : ''}` : r.why}`);
      }
      if (p.note) out.push(`      note: ${p.note}`);
    }
    for (const s of SEND_ONLY.filter((x) => x.chain === c.id)) out.push(`    send-only (never read): ${s.name} ${hostOf(s.url)}`);
  }
  const miss = missingKeys(get);
  out.push('', miss.length ? '  free keys not set (each turns on what it says; the value is asked in a hidden prompt):' : '  every free key is set');
  for (const k of miss) out.push(`    ${k.command.padEnd(32)} ${k.optional ? '(optional) ' : ''}${k.what} · ${k.signup}`);
  out.push('', '  not free, so not wired:'); for (const n of NOT_FREE) out.push(`    · ${n}`);
  return out.join('\n');
}

module.exports = { CHAINS, TYPES, SEND_ONLY, FREE_KEYS, NOT_FREE, READ_DATE, EndpointError, EndpointReader, chainOf, plan, route, missingKeys, describe, isSendOnly };
