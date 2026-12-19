'use strict';
// EXPLORERS: every block explorer Chronos can ask, per chain, behind one reader that falls back when one refuses.
//
// Until 2.13 the console had two explorers, each wired by hand and each for one job: Blockscout (lib/blockscout.cjs)
// and Etherscan V2 (lib/etherscan.cjs), both for Arbitrum One. This module is the catalog and the fallback reader for
// all of them, on every chain the console knows: Arbitrum One (42161), Ethereum (1), Base (8453), OP Mainnet (10) and
// Solana. It does not replace the node: POLICIES.md §3.8 keeps one chain-read path per question (your node first, then
// Blockscout, then Etherscan last). Explorers are the index behind the node: contracts, balances, receipts, logs, ABIs.
//
// Every EVM explorer here answers the same Etherscan-style query (?module=&action=), so one parser serves all four:
// the keyed Blockscout API, the keyless Blockscout instances, Routescan and Etherscan V2. Solana has no free indexed
// explorer API left (Solscan Pro is paid, SolanaFM's API docs answer "Not Yet Active"), so Solana is read through
// JSON-RPC: your SOL_RPC_URL first (a Helius or other keyed node goes there), then the public node.
//
// Terms, as read on each provider's own page on 2026-12-18 (cell R-explorers):
//   · Blockscout API      https://api.blockscout.com/{chainId}/api, key BLOCKSCOUT_API_KEY (proapi_…), 5 req/s,
//                         100k credits/day; Base is paid-plan only (docs.blockscout.com/devs/apis).
//   · Blockscout instance https://{chain}.blockscout.com/api, keyless, 300 req/min per IP; Blockscout calls per-instance
//                         API support deprecated, and on 2026-12-05 Cloudflare challenged non-browser clients
//                         (lib/blockscout.cjs). Kept because it is the only free Base explorer.
//   · Routescan           https://api.routescan.io/v2/network/mainnet/evm/{chainId}/etherscan/api, keyless 2 req/s and
//                         10,000 calls/day per IP; a free ROUTESCAN_API_KEY (sent in the apikey header) gives 5/s and
//                         100k/day (docs.routescan.io/plans-and-limits/rate-limits). Ethereum is confirmed in its docs;
//                         whether Arbitrum, Base and OP are among its 20 public chains was not read, so they are marked
//                         unverified and the probe (chronos explorers --probe) settles it.
//   · Etherscan V2        https://api.etherscan.io/v2/api?chainid=, key ETHERSCAN_API_KEY, 3 calls/s, 100k calls/day
//                         and blocked at the cap from 2026-11-03; Base and OP are paid-plan only. Shown data needs
//                         "Powered by Etherscan.io APIs" (lib/etherscan.cjs).
//   · OKLink (2.17.x)     https://www.oklink.com/api/v5/explorer/, key OKLINK_API_KEY in the Ok-Access-Key header,
//                         free plan 1,000,000 calls at 3 calls/s (oklink.com/docs/en, read 2026-12-19). Ethereum (ETH),
//                         Arbitrum One (ARBITRUM) and Base (BASE): the only free keyed reader on Base. Its own query
//                         style (not Etherscan's): head, receipt and logs only; no ABI or code read was found in its docs,
//                         so those reads skip it rather than fail on it.
//   · Helius (2.17.x)     https://mainnet.helius-rpc.com/?api-key=, key HELIUS_API_KEY, free plan 1M credits a month,
//                         RPC 10 req/s, 1 credit per standard call incl. getSignaturesForAddress and getTransaction
//                         (helius.dev/docs/billing/plans-and-rate-limits and /credits, read 2026-12-19). Asked first on
//                         Solana; the key is added to the request only, never to a url this module returns.
//   · Solana              SOL_RPC_URL, then https://api.mainnet-beta.solana.com (keyless, 100 req/10 s per IP, "not for
//                         production").
//
// Rules this module keeps: a key travels only in the request it signs, never in a message, a log line or a result
// (errors name the explorer and the host, nothing else); every call is counted by the day cap (lib/daycap.cjs) and
// paced per host (lib/apipace.cjs GAPS) before it is sent; a failed read is FAILED, never zero or empty; a failure
// moves to the next explorer, it is not retried on the same one (§3.8, attempts 1); a refusal at the day cap moves on
// at once. ask() returns the first answer; confirm() asks a second explorer and says whether the two agree.
const DC = require('./daycap.cjs');
const BS = require('./blockscout.cjs');
const { gapFor } = require('./apipace.cjs');

const UA = { accept: 'application/json', 'user-agent': 'chronos-console/2.13 (read-only explorer reader)' };
const CHAINS = { 42161: 'Arbitrum One', 1: 'Ethereum', 8453: 'Base', 10: 'OP Mainnet' };
const SOLANA = 'solana';
const SOLANA_PUBLIC = 'https://api.mainnet-beta.solana.com';
const OKLINK = 'https://www.oklink.com/api/v5/explorer';
const OKLINK_CHAIN = { 1: 'ETH', 42161: 'ARBITRUM', 8453: 'BASE' };
const HELIUS = 'https://mainnet.helius-rpc.com/';

// One row per EVM explorer, in the order they are asked. `chains` says what each chain costs there: free, paid (never
// asked: the free key would be refused), or unverified (asked; the probe records whether it answers).
const EVM = [
  {
    id: 'blockscout-api', name: 'Blockscout API', keyEnv: 'BLOCKSCOUT_API_KEY', keyRequired: true, keyIn: 'query',
    url: (chainId) => `${BS.API}/${chainId}/api`, chainParam: null,
    chains: { 42161: 'free', 1: 'free', 10: 'free', 8453: 'paid' },
    limits: '5 req/s, 100k credits/day', source: 'https://docs.blockscout.com/devs/apis',
  },
  {
    id: 'blockscout-instance', name: 'Blockscout instance', keyEnv: null, keyRequired: false, keyIn: null,
    url: (chainId, get) => { const b = BS.baseUrl(get, chainId); return b ? `${b}/api` : null; }, chainParam: null,
    chains: { 42161: 'free', 1: 'free', 10: 'free', 8453: 'free' },
    limits: '300 req/min per IP, no daily figure (deprecated by Blockscout)', source: 'https://docs.blockscout.com/devs/apis/requests-and-limits',
  },
  {
    id: 'routescan', name: 'Routescan', keyEnv: 'ROUTESCAN_API_KEY', keyRequired: false, keyIn: 'header',
    url: (chainId) => `https://api.routescan.io/v2/network/mainnet/evm/${chainId}/etherscan/api`, chainParam: null,
    chains: { 1: 'free', 42161: 'unverified', 8453: 'unverified', 10: 'unverified' },
    limits: 'keyless 2 req/s and 10,000/day per IP; with a free key 5 req/s and 100k/day', source: 'https://docs.routescan.io/plans-and-limits/rate-limits',
  },
  {
    id: 'oklink', name: 'OKLink', keyEnv: 'OKLINK_API_KEY', keyRequired: true, keyIn: 'header', style: 'oklink',
    url: (chainId) => (OKLINK_CHAIN[chainId] ? OKLINK : null), chainParam: null,
    chains: { 1: 'free', 42161: 'free', 8453: 'free' },
    limits: '3 calls/s, 1,000,000 free calls', source: 'https://oklink.com/docs/en',
  },
  {
    id: 'etherscan', name: 'Etherscan V2', keyEnv: 'ETHERSCAN_API_KEY', keyRequired: true, keyIn: 'query',
    url: () => 'https://api.etherscan.io/v2/api', chainParam: 'chainid',
    chains: { 42161: 'free', 1: 'free', 8453: 'paid', 10: 'paid' },
    limits: '3 calls/s, 100k calls/day (blocked at the cap)', source: 'https://docs.etherscan.io/rate-limits',
    attribution: 'Powered by Etherscan.io APIs',
  },
];

const SOL = [
  // the key rides in the request only (_sol adds ?api-key=); the url here never holds it
  { id: 'helius', name: 'Helius', keyEnv: 'HELIUS_API_KEY', keyIn: 'query', url: (get) => (String(get('HELIUS_API_KEY') || '').trim() ? HELIUS : null), limits: '10 req/s, 1M credits a month (1 per call)', needs: 'HELIUS_API_KEY is not set (free at helius.dev): chronos set HELIUS_API_KEY' },
  { id: 'sol-rpc', name: 'Your Solana RPC', keyEnv: null, url: (get) => { const v = String(get('SOL_RPC_URL') || '').trim(); return /^https:\/\//.test(v) ? v : null; }, limits: 'your node plan' },
  { id: 'sol-public', name: 'Solana public RPC', keyEnv: null, url: () => SOLANA_PUBLIC, limits: '100 req/10 s per IP, not for production' },
];

class ExplorerError extends Error {
  constructor(message, tried = []) { super(message); this.name = 'ExplorerError'; this.code = 'EXPLORER'; this.tried = tried; }
}

const hostOf = (u) => { try { return new URL(u).hostname; } catch (_) { return 'unknown host'; } };
// a reason is clipped and any apikey=… is masked, so a provider that echoes the request url cannot leak the key
const clip = (s, n = 90) => String(s == null ? '' : s).replace(/(apikey|api-key|api_key)=[^&\s"']+/gi, '$1=…').replace(/\s+/g, ' ').slice(0, n);
const isHash = (h) => /^0x[0-9a-fA-F]{64}$/.test(String(h));
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a));

function defaultGet(k) { return process.env[k]; }

/**
 * The explorers for one chain, best first, each with whether it will be asked and why not.
 * → [{ id, name, url, usable, why, tier, limits, source }]. A key value never appears here: only its setting's name.
 */
function plan(chain = 42161, get = defaultGet) {
  if (chain === SOLANA) {
    return SOL.map((e) => { const url = e.url(get); return { id: e.id, name: e.name, url, usable: !!url, why: url ? null : (e.needs || 'SOL_RPC_URL is not set'), tier: 'free', limits: e.limits, source: null, keyEnv: e.keyEnv || null }; });
  }
  const id = Number(chain);
  if (!CHAINS[id]) throw new ExplorerError(`no explorers known for chain ${chain} (known: ${Object.keys(CHAINS).join(', ')}, solana)`);
  return EVM.map((e) => {
    const tier = e.chains[id] || 'none'; const url = e.url(id, get);
    let why = null;
    if (tier === 'none') why = `does not serve ${CHAINS[id]}`;
    else if (tier === 'paid') why = `${CHAINS[id]} is paid-plan only there`;
    else if (!url) why = 'switched off (CHRONOS_BLOCKSCOUT_URL=off)';
    else if (e.keyRequired && !String(get(e.keyEnv) || '').trim()) why = `needs ${e.keyEnv}`;
    return { id: e.id, name: e.name, url, usable: !why, why, tier, limits: e.limits, source: e.source, keyEnv: e.keyEnv, style: e.style || 'etherscan' };
  });
}

/** An Etherscan-style answer → its result, or a thrown reason. 'No records found' is an empty answer, not a failure. */
function parseEtherscan(j) {
  if (!j || typeof j !== 'object') throw new Error('not JSON');
  if (j.error) { const e = j.error; throw new Error(typeof e === 'object' ? clip(e.message || e.code) : clip(e)); }
  if ('jsonrpc' in j) return j.result === undefined ? null : j.result;
  if (String(j.status) === '1') return j.result;
  const msg = clip(typeof j.result === 'string' ? j.result : j.message);
  if (/no (records|transactions|logs?) found/i.test(String(j.message) + ' ' + msg)) return [];
  throw new Error(msg || 'refused');
}

class Explorers {
  /**
   * chain: 42161 | 1 | 8453 | 10 | 'solana' · get: settings reader · fetchImpl: fetch (tests pass a fake)
   * pacer: lib/apipace.cjs ApiPacer (without one, a 220 ms gap per call) · cap: lib/daycap.cjs counter (default shared)
   */
  constructor({ chain = 42161, get = defaultGet, fetchImpl = fetch, timeoutMs = 10000, pacer = null, cap = null, wait = null } = {}) {
    this.chain = chain === SOLANA ? SOLANA : Number(chain); this.get = get; this.fetch = fetchImpl; this.timeoutMs = timeoutMs;
    this.pacer = pacer; this.cap = cap; this.wait = wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.list = plan(this.chain, get);
  }

  usable() { return this.list.filter((e) => e.usable); }

  async _send(url, init, label) {
    (this.cap || DC.shared()).take(url);
    if (this.pacer) await this.pacer.pace(url, label); else await this.wait(gapFor(url));
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      const r = await this.fetch(url, { ...init, signal: ac.signal });
      if (r.status === 429) throw new Error('HTTP 429 rate limit');
      if (r.status === 402) throw new Error('HTTP 402: needs a key or a paid plan');
      if (r.status === 403) throw new Error('HTTP 403 (refused; a Cloudflare challenge looks like this)');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error(`no answer in ${Math.round(this.timeoutMs / 1000)} s`);
      throw e;
    } finally { clearTimeout(t); }
  }

  /** one Etherscan-style request to one explorer; the key, when there is one, rides only in this request */
  async _evm(e, params) {
    const row = EVM.find((x) => x.id === e.id);
    const q = new URLSearchParams(params);
    if (row.chainParam) q.set(row.chainParam, String(this.chain));
    const headers = { ...UA }; const key = row.keyEnv ? String(this.get(row.keyEnv) || '').trim() : '';
    if (key && row.keyIn === 'query') q.set('apikey', key);
    if (key && row.keyIn === 'header') headers.apikey = key;
    try { return parseEtherscan(await this._send(`${e.url}?${q.toString()}`, { headers }, `${params.module}.${params.action}`)); }
    catch (err) { if (key && err && typeof err.message === 'string') err.message = err.message.split(key).join('…'); throw err; }
  }

  /** one OKLink request: its own paths, the key in the Ok-Access-Key header only → data (an array) or a thrown reason */
  async _oklink(e, p, params) {
    const key = String(this.get('OKLINK_API_KEY') || '').trim();
    const q = new URLSearchParams({ chainShortName: OKLINK_CHAIN[this.chain], ...params });
    try {
      const j = await this._send(`${e.url}/${p}?${q.toString()}`, { headers: { ...UA, 'Ok-Access-Key': key } }, p);
      if (!j || typeof j !== 'object') throw new Error('not JSON');
      if (String(j.code) !== '0') throw new Error(clip(j.msg || `code ${j.code}`) || 'refused');
      if (!Array.isArray(j.data)) throw new Error('data not a list');
      return j.data;
    } catch (err) { if (key && err && typeof err.message === 'string') err.message = err.message.split(key).join('…'); throw err; }
  }

  async _sol(e, method, params = []) {
    const row = SOL.find((x) => x.id === e.id); const key = row && row.keyEnv ? String(this.get(row.keyEnv) || '').trim() : '';
    if (key) { try { return await this._solAt(`${e.url}?api-key=${encodeURIComponent(key)}`, method, params); } catch (err) { if (err && typeof err.message === 'string') err.message = err.message.split(key).join('…').split(encodeURIComponent(key)).join('…'); throw err; } }
    return this._solAt(e.url, method, params);
  }

  async _solAt(url, method, params) {
    const j = await this._send(url, { method: 'POST', headers: { ...UA, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, method);
    if (j && j.error) throw new Error(clip(j.error.message || j.error.code));
    if (!j || !('result' in j)) throw new Error('no result');
    return j.result;
  }

  /** run one read through each usable explorer in turn until one answers → { value, by, tried } */
  async ask(op, ...args) {
    const fn = OPS[op]; if (!fn) throw new ExplorerError(`unknown read: ${op}`);
    const family = this.chain === SOLANA ? 'sol' : 'evm';
    if (!fn[family]) throw new ExplorerError(`${op} is not a read on ${this.chain === SOLANA ? 'Solana' : CHAINS[this.chain]}`);
    const list = this.usable(); const tried = [];
    if (!list.length) throw new ExplorerError(`no explorer can be asked on ${this.chain === SOLANA ? 'Solana' : CHAINS[this.chain]}: ${this.list.map((e) => `${e.name} ${e.why}`).join('; ')}`, tried);
    for (const e of list) {
      const f = fnFor(op, family, e); if (!f) { tried.push(`${e.name}: does not serve ${op}`); continue; }
      try { const value = await f(this, e, ...args); return { value, by: e.name, tried }; }
      catch (err) { if (err instanceof ExplorerError) throw err; tried.push(`${e.name} (${hostOf(e.url)}): ${err && err.code === 'DAY_CAP' ? 'day cap reached' : clip(err && err.message)}`); }
    }
    throw new ExplorerError(`FAILED: no explorer answered ${op}: ${tried.join(' · ')}`, tried);
  }

  /**
   * the same read from two different explorers (the second route). → { value, by: [a, b], agree, detail }
   * agree is null when only one answered: one answer is reported, never called confirmed. A head may differ by
   * `headTolerance` blocks (indexers trail the chain by a few seconds).
   */
  async confirm(op, args = [], { headTolerance = 240 } = {}) {
    const fn = OPS[op]; const family = this.chain === SOLANA ? 'sol' : 'evm';
    if (!fn || !fn[family]) throw new ExplorerError(`unknown read: ${op}`);
    const got = []; const tried = [];
    for (const e of this.usable()) {
      if (got.length === 2) break;
      const f = fnFor(op, family, e); if (!f) continue;
      try { got.push({ by: e.name, value: await f(this, e, ...args) }); }
      catch (err) { if (err instanceof ExplorerError) throw err; tried.push(`${e.name} (${hostOf(e.url)}): ${err && err.code === 'DAY_CAP' ? 'day cap reached' : clip(err && err.message)}`); }
    }
    if (!got.length) throw new ExplorerError(`FAILED: no explorer answered ${op}: ${tried.join(' · ')}`, tried);
    if (got.length === 1) return { value: got[0].value, by: [got[0].by], agree: null, detail: `only ${got[0].by} answered${tried.length ? ': ' + tried.join(' · ') : ''}`, tried };
    const [a, b] = got;
    const agree = (op === 'head') ? Math.abs(Number(a.value) - Number(b.value)) <= headTolerance : same(a.value, b.value);
    return { value: a.value, by: [a.by, b.by], agree, detail: agree ? `${a.by} and ${b.by} agree` : `${a.by} says ${show(a.value)}, ${b.by} says ${show(b.value)}`, tried };
  }

  /** one head read from every usable explorer, for chronos explorers --probe and verify-real → rows */
  async probe() {
    const rows = [];
    for (const e of this.list) {
      if (!e.usable) { rows.push({ id: e.id, name: e.name, asked: false, ok: false, why: e.why }); continue; }
      const t0 = Date.now();
      try { const head = await fnFor('head', this.chain === SOLANA ? 'sol' : 'evm', e)(this, e); rows.push({ id: e.id, name: e.name, host: hostOf(e.url), asked: true, ok: true, head, ms: Date.now() - t0 }); }
      catch (err) { rows.push({ id: e.id, name: e.name, host: hostOf(e.url), asked: true, ok: false, why: err && err.code === 'DAY_CAP' ? 'day cap reached' : clip(err && err.message), ms: Date.now() - t0 }); }
    }
    return rows;
  }

  head() { return this.ask('head'); }
  balance(a) { return this.ask('balance', a); }
  isContract(a) { return this.ask('isContract', a); }
  receipt(h) { return this.ask('receipt', h); }
  logs(q) { return this.ask('logs', q); }
  abi(a) { return this.ask('abi', a); }
  history(a, limit) { return this.ask('history', a, limit); }
}

const same = (a, b) => JSON.stringify(a, (k, v) => (typeof v === 'bigint' ? v.toString() : v)) === JSON.stringify(b, (k, v) => (typeof v === 'bigint' ? v.toString() : v));
const show = (v) => clip(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x)), 60);
const hexNum = (h, what) => { if (typeof h !== 'string' || !/^0x[0-9a-f]+$/i.test(h)) throw new Error(`${what} not a hex number`); return Number(BigInt(h)); };

// Each read, once per family. A value that cannot be parsed is a failure (the next explorer is asked), never a default.
// the read for one explorer: OKLink has its own style; an explorer with no such read is skipped, never failed
const fnFor = (op, family, e) => (family === 'evm' && e.style === 'oklink' ? (OPS[op].oklink || null) : OPS[op][family]);

const OPS = {
  head: {
    evm: async (x, e) => hexNum(await x._evm(e, { module: 'proxy', action: 'eth_blockNumber' }), 'block number'),
    sol: async (x, e) => { const s = await x._sol(e, 'getSlot', [{ commitment: 'confirmed' }]); if (!Number.isInteger(s)) throw new Error('slot not a number'); return s; },
    oklink: async (x, e) => { const d = await x._oklink(e, 'blockchain/info', {}); const h = d[0] && d[0].lastHeight; if (!/^\d+$/.test(String(h))) throw new Error('lastHeight not a number'); return Number(h); },
  },
  balance: {
    evm: async (x, e, a) => {
      if (!isAddr(a)) throw new ExplorerError('not an address');
      const r = await x._evm(e, { module: 'account', action: 'balance', address: a, tag: 'latest' });
      if (!/^\d+$/.test(String(r))) throw new Error('balance not a number'); return BigInt(r);
    },
    sol: async (x, e, a) => { const r = await x._sol(e, 'getBalance', [String(a), { commitment: 'confirmed' }]); const v = r && r.value; if (!Number.isInteger(v)) throw new Error('balance not a number'); return BigInt(v); },
  },
  isContract: {
    evm: async (x, e, a) => {
      if (!isAddr(a)) throw new ExplorerError('not an address');
      const code = await x._evm(e, { module: 'proxy', action: 'eth_getCode', address: a, tag: 'latest' });
      if (typeof code !== 'string' || !/^0x[0-9a-f]*$/i.test(code)) throw new Error('code not hex'); return code.length > 2;
    },
    // a Solana program account is marked executable; a wallet, a data account or no account at all is not
    sol: async (x, e, a) => { const r = await x._sol(e, 'getAccountInfo', [String(a), { encoding: 'base64', commitment: 'confirmed' }]); return r && r.value ? !!r.value.executable : false; },
  },
  receipt: {
    // → { ok, block } or null when the explorer does not know the transaction (yet)
    evm: async (x, e, h) => {
      if (!isHash(h)) throw new ExplorerError('not a transaction hash');
      const r = await x._evm(e, { module: 'proxy', action: 'eth_getTransactionReceipt', txhash: h });
      if (r === null || (Array.isArray(r) && !r.length)) return null;
      if (!r || typeof r !== 'object' || typeof r.status !== 'string') throw new Error('receipt without a status');
      return { ok: r.status === '0x1', block: hexNum(r.blockNumber, 'receipt block') };
    },
    sol: async (x, e, sig) => {
      const r = await x._sol(e, 'getSignatureStatuses', [[String(sig)], { searchTransactionHistory: true }]);
      const s = r && Array.isArray(r.value) ? r.value[0] : undefined;
      if (s === undefined) throw new Error('no status list'); if (s === null) return null;
      return { ok: s.err === null, block: Number(s.slot) };
    },
    oklink: async (x, e, h) => {
      if (!isHash(h)) throw new ExplorerError('not a transaction hash');
      const d = await x._oklink(e, 'transaction/transaction-fills', { txid: h });
      if (!d.length) return null;
      const st = d[0].state; if (st === 'pending') return null;
      if (st !== 'success' && st !== 'fail') throw new Error('receipt without a state');
      if (!/^\d+$/.test(String(d[0].height))) throw new Error('receipt block not a number');
      return { ok: st === 'success', block: Number(d[0].height) };
    },
  },
  logs: {
    // { address, fromBlock, toBlock, topic0 } → [{ block, tx, topics, data }]; responses cap at 1,000 records: narrow the range
    evm: async (x, e, q = {}) => {
      if (!isAddr(q.address)) throw new ExplorerError('logs need a contract address');
      const p = { module: 'logs', action: 'getLogs', address: q.address, fromBlock: String(q.fromBlock ?? 0), toBlock: String(q.toBlock ?? 'latest') };
      if (q.topic0) p.topic0 = q.topic0;
      const r = await x._evm(e, p);
      if (!Array.isArray(r)) throw new Error('logs not a list');
      return r.map((l) => ({ block: hexNum(l.blockNumber, 'log block'), tx: String(l.transactionHash || '').toLowerCase(), topics: l.topics || [], data: l.data || '0x' }));
    },
    // OKLink answers at most ~1,000 logs a query and needs both ends of the range; topic0 is filtered here, not there
    oklink: async (x, e, q = {}) => {
      if (!isAddr(q.address)) throw new ExplorerError('logs need a contract address');
      if (!/^\d+$/.test(String(q.fromBlock)) || !/^\d+$/.test(String(q.toBlock))) throw new ExplorerError('OKLink logs need numeric fromBlock and toBlock');
      const d = await x._oklink(e, 'log/by-block-and-address', { startBlockHeight: String(q.fromBlock), endBlockHeight: String(q.toBlock), address: q.address });
      return d.filter((l) => !q.topic0 || (Array.isArray(l.topics) && String(l.topics[0]).toLowerCase() === String(q.topic0).toLowerCase())).map((l) => {
        if (!/^\d+$/.test(String(l.height)) || !Array.isArray(l.topics)) throw new Error('log without a height or topics');
        return { block: Number(l.height), tx: String(l.txId || '').toLowerCase(), topics: l.topics, data: l.data || '0x' };
      });
    },
  },
  history: {
    // Solana address history, newest first: getSignaturesForAddress (1 Helius credit a call) → [{ sig, slot, ok }]
    sol: async (x, e, a, limit = 25) => {
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(a))) throw new ExplorerError('not a Solana address');
      const r = await x._sol(e, 'getSignaturesForAddress', [String(a), { limit: Math.max(1, Math.min(1000, Number(limit) || 25)), commitment: 'confirmed' }]);
      if (!Array.isArray(r)) throw new Error('history not a list');
      return r.map((s) => { if (typeof s.signature !== 'string' || !Number.isInteger(s.slot)) throw new Error('history entry without a signature or slot'); return { sig: s.signature, slot: s.slot, ok: s.err === null }; });
    },
  },
  abi: {
    // → the ABI array, or null when the contract is not verified there
    evm: async (x, e, a) => {
      if (!isAddr(a)) throw new ExplorerError('not an address');
      let r; try { r = await x._evm(e, { module: 'contract', action: 'getabi', address: a }); }
      catch (err) { if (/not verified/i.test(String(err && err.message))) return null; throw err; }
      const abi = typeof r === 'string' ? JSON.parse(r) : r; if (!Array.isArray(abi)) throw new Error('ABI not a list'); return abi;
    },
  },
};

/** the catalog as text, for chronos explorers (names of settings only, never a value) */
function describe(get = defaultGet) {
  const out = [];
  for (const chain of [42161, 1, 8453, 10, SOLANA]) {
    out.push(`  ${chain === SOLANA ? 'Solana' : `${CHAINS[chain]} (${chain})`}`);
    for (const e of plan(chain, get)) out.push(`    ${e.usable ? '✓' : '·'} ${e.name.padEnd(20)} ${e.usable ? (e.tier === 'unverified' ? 'asked (coverage not confirmed: --probe settles it)' : 'asked') : e.why}  ·  ${e.limits}`);
  }
  return out.join('\n');
}

module.exports = { Explorers, ExplorerError, plan, describe, parseEtherscan, EVM, SOL, CHAINS, SOLANA, SOLANA_PUBLIC, OKLINK, OKLINK_CHAIN, HELIUS };
