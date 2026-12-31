// PURPOSE: Study module or file in chronos-console.
'use strict';
// chronos study (2.9.19 cell K): a read-only historical study of the arbitrage that landed on Arbitrum One, through
// Etherscan API V2 with your ETHERSCAN_API_KEY (the free plan is enough). It answers one go/no-go question: what share
// of the winning arbitrage could we reach with the pools in our own venues.json?
// Method: each history day is cut into N equal block strata and one random window of W blocks is drawn in each
// (seeded, so --resume draws the same windows). In each window every swap log of every venue family in
// research.SWAPS is read (1,000 a page; a full page is split in two until none is full); a transaction that touched
// two or more pools is a candidate; its receipt is classified by research.analyze; the arbitrages then get their
// transaction (tip, calldata), their block's base fee (once per block) and their pools' factory() (once per pool,
// cached on disk). Each day file is written after every window, so a stop loses nothing.
// Prices: Etherscan's eth_call answers only at the latest block (docs.etherscan.io/api-reference/endpoint/ethcall,
// read 2026-11-28), so an Aave oracle price AT a past block cannot be read with eth_call. Instead the Aave oracle's own
// source for the token is found with eth_call now, and its price at each block is read from that Chainlink feed's
// AnswerUpdated logs (the round Aave's oracle would have returned then). A token whose Aave source is not such a feed,
// or whose feed does not match Aave's price now, is "unpriced": its rows carry no USD value. No price is ever assumed.
// Nothing is signed or sent: only GET requests to api.etherscan.io.
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const R = require('./research.cjs');
const L = require('./liquidations.cjs');
const { redact } = require('./safety.cjs');

// Etherscan's documented limits (https://docs.etherscan.io/rate-limits, re-read 2026-12-14 from the owner's copy): Free plan
// 3 calls a second, up to 100,000 calls a day, blocked at the cap (no overage on Free). Arbitrum One (42161) is
// "Free Tier Available" on https://docs.etherscan.io/supported-chains (fetched 2026-11-28).
const DOCS = { perSecond: 3, dailyCap: 100000, fetched: '2026-11-28', rateUrl: 'https://docs.etherscan.io/rate-limits', errorsUrl: 'https://docs.etherscan.io/common-error-messages', chainsUrl: 'https://docs.etherscan.io/supported-chains' };
const DEFAULTS = { days: 30, windows: 24, windowBlocks: 240, budget: Math.min(20000, Math.floor(DOCS.dailyCap * 0.2)), gapMs: 350, timeoutMs: 20000 };
const CALLS_PER_DAY = 3200; // the research cell's estimate for 24 windows of 240 blocks
const GATE = { reachablePerDay: 50, medianNetUsd: 0.10 };
const AAVE_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const BALANCER_VAULT = '0xba12222222228d8ba445958a75a0704d566bf2c8';
const MORPHO = '0x6c247b1f6182318877311737bac0844baa518f5e';
const WETH = R.WETH;
const ANSWER_UPDATED = ethers.id('AnswerUpdated(int256,uint256,uint256)');
const FEED_LOOKBACK = 345600; // one day of Arbitrum blocks: Chainlink feeds update at least once a day (heartbeat)
const SOURCE_TX = '0xd3248f32286e6fff948db782542f76d9db1a9410716a92e637a6f6982eabb00f';
const IF = new ethers.Interface([
  'function factory() view returns (address)', 'function ADDRESSES_PROVIDER() view returns (address)', 'function getPriceOracle() view returns (address)',
  'function getSourceOfAsset(address) view returns (address)', 'function getAssetPrice(address) view returns (uint256)', 'function decimals() view returns (uint8)',
  'function aggregator() view returns (address)', 'function ASSET_TO_USD_AGGREGATOR() view returns (address)', 'function getPriceCap() view returns (int256)', 'function latestAnswer() view returns (int256)',
]);
const realSleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const hexN = (h) => (h === null || h === undefined ? null : Number(BigInt(h)));
const med = (xs) => { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const scrub = (s) => redact(String(s ?? '').replace(/apikey=[^&\s]*/gi, 'apikey=[redacted]'));

// ---- stops: every limit or refusal ends the run cleanly, with its fix ----
const FIX = {
  plan: `Etherscan says your key's plan does not cover Arbitrum One. Its docs (${DOCS.chainsUrl}, read ${DOCS.fetched}) list Arbitrum One as "Free Tier Available", so check the key is an Etherscan key (not Arbiscan's old one): chronos set ETHERSCAN_API_KEY. If Etherscan moved Arbitrum to paid plans, a Lite plan covers it. Progress is saved: chronos study --winners --resume`,
  daily: `Etherscan's daily cap for your key is used up (Free: ${DOCS.dailyCap.toLocaleString('en-US')} calls a day, ${DOCS.rateUrl}). It resets at 00:00 UTC; then: chronos study --winners --resume`,
  rate: 'Etherscan refused for going over 3 calls a second twice in a row: another program is probably using the same key. Stop it (or wait a minute), then: chronos study --winners --resume',
  chain: 'Etherscan says the chainid is missing or not supported (one chain per call, docs.etherscan.io/common-error-messages). This is a Chronos bug, not your key: run chronos assist and send the report',
  throttle: 'Etherscan briefly throttles an address after more than 5 invalid-key attempts in 30 s (docs.etherscan.io/common-error-messages). Wait one minute, check the key with chronos set ETHERSCAN_API_KEY, then: chronos study --winners --resume',
  key: 'Etherscan rejected the key: chronos set ETHERSCAN_API_KEY (a new key can take a few minutes to start working), then chronos study --winners --resume',
  network: 'Etherscan did not answer (twice). Check this phone\'s connection, then: chronos study --winners --resume',
  daycap: 'This device\'s Etherscan day cap (lib/daycap.cjs, shared by every Etherscan caller) is used up. It resets at 00:00 UTC; then: chronos study --winners --resume. To allow more, set CHRONOS_ETHERSCAN_DAY_CAP (at most the documented 100,000 a day)',
  budget: 'Today\'s study budget is spent. Tomorrow (UTC): chronos study --winners --resume; or allow more today with --budget N (at most the documented daily cap)',
  other: 'Run chronos study --winners --resume; if the same message comes back, run chronos assist',
};
class Stop extends Error { constructor(kind, message, fix = FIX[kind] || FIX.other) { super(scrub(message)); this.kind = kind; this.fix = fix; } }
/** an Etherscan message → the stop it means (null when it is not a limit or refusal) */
function classify(text) {
  const t = String(text || '');
  if (/Free API access is not supported/i.test(t)) return new Stop('plan', 'Etherscan: Free API access is not supported for this chain');
  if (/daily|per day|Community Free API limit/i.test(t)) return new Stop('daily', 'Etherscan: daily limit reached');
  if (/rate limit|calls per sec|max calls/i.test(t)) return new Stop('rate', 'Etherscan: rate limit reached');
  if (/too many invalid api key attempts/i.test(t)) return new Stop('throttle', 'Etherscan: too many invalid API key attempts (30 s throttle)'); // before 'invalid api key': a throttle, not a bad key
  if (/invalid api key|missing\/invalid api key/i.test(t)) return new Stop('key', 'Etherscan: invalid API key');
  if (/missing or unsupported chainid/i.test(t)) return new Stop('chain', 'Etherscan: missing or unsupported chainid');
  return null;
}

// ---- the calls budget, per UTC day, kept on disk ----
class Budget {
  constructor(file, limit, { today = () => new Date().toISOString().slice(0, 10) } = {}) {
    this.file = file; this.limit = limit; this.today = today; this.ledger = {};
    if (file) { try { this.ledger = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { this.ledger = {}; } }
  }
  used() { return this.ledger[this.today()] || 0; }
  left() { return Math.max(0, this.limit - this.used()); }
  take() {
    const d = this.today(); const u = this.ledger[d] || 0;
    if (u >= this.limit) throw new Stop('budget', `today's study budget of ${this.limit.toLocaleString('en-US')} Etherscan calls is spent`);
    this.ledger[d] = u + 1; if ((u + 1) % 25 === 0) this.save();
  }
  save() { if (!this.file) return; try { writeJson(this.file, this.ledger); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* best effort: the ledger is a guard, not data */ } }
}

// ---- the Etherscan client: liquidations' EtherscanV2 (its split paging), with a timeout, a budget and stops ----
class StudyClient extends L.EtherscanV2 {
  constructor(key, { fetchImpl = fetch, gapMs = DEFAULTS.gapMs, timeoutMs = DEFAULTS.timeoutMs, budget = null, sleep = realSleep, retryMs = 2000, cap = null } = {}) {
    super(key, 42161, { fetchImpl, gapMs, cap });
    this.timeoutMs = timeoutMs; this.budget = budget; this.sleep = sleep; this.retryMs = retryMs; this.last = 0; this.truncated = 0;
  }
  async once(params) {
    const wait = this.last + this.gapMs - Date.now(); if (this.calls && wait > 0) await this.sleep(wait); // at most one call per gapMs
    if (this.budget) this.budget.take();
    // main's per-host day cap (lib/daycap.cjs), shared with every other Etherscan caller on this device: at the cap the
    // study stops cleanly with its fix, and nothing is sent
    try { (this.cap || require('./daycap.cjs').shared()).take('https://api.etherscan.io/v2/api'); } catch (e) { if (e && e.code === 'DAY_CAP') throw new Stop('daycap', e.message); throw e; }
    this.calls++; this.last = Date.now();
    const q = new URLSearchParams({ chainid: String(this.chainId) });
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) q.set(k, String(v));
    q.set('apikey', this.key);
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      const r = await this.fetch('https://api.etherscan.io/v2/api?' + q.toString(), { signal: ac.signal, headers: { accept: 'application/json' } });
      if (r.status === 429) throw new Stop('rate', 'Etherscan HTTP 429 (rate limit)');
      if (!r.ok) throw Object.assign(new Error(`Etherscan HTTP ${r.status}`), { retry: r.status >= 500 });
      return await r.json();
    } catch (e) {
      if (e instanceof Stop || e.retry !== undefined) throw e;
      if (ac.signal.aborted) throw Object.assign(new Error(`Etherscan did not answer within ${Math.round(this.timeoutMs / 1000)} s`), { retry: true });
      throw Object.assign(new Error('Etherscan unreachable: ' + scrub(e.message).slice(0, 80)), { retry: true });
    } finally { clearTimeout(timer); }
  }
  parse(params, j) {
    const text = [j && typeof j.result === 'string' ? j.result : '', j && j.message, j && j.error && j.error.message].filter(Boolean).join(' ');
    const stop = classify(text); if (stop) throw stop;
    if (/server too busy|unexpected err/i.test(text)) throw Object.assign(new Error('Etherscan: ' + text.slice(0, 80)), { retry: true });
    if (/query timeout/i.test(text)) throw Object.assign(new Error('Etherscan: query timeout'), { queryTimeout: true });
    if (params.module === 'proxy') {
      if (j && j.error) throw new Error('Etherscan: ' + scrub(j.error.message).slice(0, 100));
      if (j && j.jsonrpc && 'result' in j) return j.result; // a hex string, an object, or null (not found)
      throw new Error('Etherscan: ' + scrub(text || 'no result').slice(0, 100));
    }
    if (j && j.status === '1') return j.result;
    if (j && /no records found|no transactions found/i.test(String(j.message))) return [];
    throw new Error('Etherscan: ' + scrub(text || 'no result').slice(0, 100));
  }
  /** one request: a limit or refusal stops; a timeout, a busy server or a per-second limit is tried once more */
  async get(params) {
    for (let attempt = 0; ; attempt++) {
      try { return this.parse(params, await this.once(params)); }
      catch (e) {
        const again = (e instanceof Stop && e.kind === 'rate') || e.retry === true;
        if (!again) throw e;
        if (attempt >= 1) throw e instanceof Stop ? e : new Stop('network', e.message);
        await this.sleep(this.retryMs);
      }
    }
  }
  /** every log in [from, to]: liquidations' paging (a full page of 1,000 is split), and a query timeout splits too */
  async logs(address, topic0, from, to, depth = 0) {
    try {
      const page = await super.logs(address, topic0, from, to, depth);
      if (from >= to && page.length >= 1000) this.truncated++; // one block with over 1,000 such logs: noted, not hidden
      return page;
    } catch (e) {
      if (!e.queryTimeout || from >= to || depth > 24) throw e;
      const mid = Math.floor((from + to) / 2);
      return [...(await this.logs(address, topic0, from, mid, depth + 1)), ...(await this.logs(address, topic0, mid + 1, to, depth + 1))];
    }
  }
  proxy(action, params = {}) { return this.get({ module: 'proxy', action, ...params }); }
  callLatest(to, data) { return this.proxy('eth_call', { to, data, tag: 'latest' }); }
  async blockAt(ts) { return Number(await this.get({ module: 'block', action: 'getblocknobytime', timestamp: String(ts), closest: 'after' })); }
}

// ---- windows: N strata a day, one seeded random window in each ----
function hash32(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const seedFor = (day, windows, windowBlocks) => hash32(`chronos-study:${day}:${windows}:${windowBlocks}`);
function windowsFor({ from, to, windows, windowBlocks, seed }) {
  const r = rng(seed); const span = to - from + 1; const out = [];
  for (let i = 0; i < windows; i++) {
    const s = from + Math.floor((i * span) / windows), e = from + Math.floor(((i + 1) * span) / windows) - 1;
    const room = Math.max(1, e - s + 1 - windowBlocks + 1);
    const a = s + Math.floor(r() * room);
    out.push({ i, from: a, to: Math.min(e, a + windowBlocks - 1) });
  }
  return out;
}

// ---- one transaction: receipt → arbitrage or not; then its tip, calldata, base fee and pools ----
const normLog = (l) => ({ address: String(l.address).toLowerCase(), topics: (l.topics || []).filter((t) => t), data: l.data || '0x' });
function toReceipt(r, baseFee = null) {
  return { status: hexN(r.status), gasUsed: BigInt(r.gasUsed), effectiveGasPrice: (r.effectiveGasPrice ?? r.gasPrice) === undefined || (r.effectiveGasPrice ?? r.gasPrice) === null ? null : BigInt(r.effectiveGasPrice ?? r.gasPrice), from: r.from, to: r.to, index: hexN(r.transactionIndex), blockNumber: hexN(r.blockNumber), baseFee, logs: (r.logs || []).map(normLog) };
}
/** the lender, when the transaction borrowed: Aave, Balancer, Morpho or a V3 pool's flash() (with its receiver) */
function flashOf(logs) {
  const t = (x) => ethers.getAddress('0x' + x.slice(26)).toLowerCase();
  for (const l of logs) {
    const a = l.address, k = l.topics[0];
    if (k === R.T.aaveFlash && a === AAVE_POOL.toLowerCase() && l.topics[1]) return { lender: 'aave_v3', receiver: t(l.topics[1]) };
    if (k === R.T.balFlash && a === BALANCER_VAULT && l.topics[1]) return { lender: 'balancer_v2', receiver: t(l.topics[1]) };
    if (k === R.T.morphoFlash && a === MORPHO && l.topics[1]) return { lender: 'morpho_blue', receiver: t(l.topics[1]) };
    if (k === R.T.v3Flash && l.topics[2]) return { lender: 'v3 pool flash', receiver: t(l.topics[2]) };
  }
  return null;
}
/** the largest single token amount the trader sent out (the trade's size), raw */
function sizeOf(rc, keep) {
  const out = []; // [token, amount] the trader sent to someone outside it (a WETH burn is an unwrap, not a trade)
  for (const l of rc.logs) {
    if (l.topics[0] !== R.T.transfer || l.topics.length !== 3) continue;
    const f = ('0x' + l.topics[1].slice(26)).toLowerCase(), to = ('0x' + l.topics[2].slice(26)).toLowerCase();
    if (!keep.has(f) || keep.has(to) || to === R.WETH || /^0x0{40}$/.test(to)) continue; let amt; try { amt = BigInt(l.data); } catch (_) { continue; }
    out.push([l.address, amt]);
  }
  if (!out.length) return null;
  const tok = out.some(([t]) => t === WETH) ? WETH : out[0][0]; // WETH first: it is always priced
  const amount = out.filter(([t]) => t === tok).reduce((m, [, a]) => (a > m ? a : m), 0n);
  return { token: tok, amount: amount.toString() };
}
function classifyReceipt(hash, rc, block) {
  const fl = flashOf(rc.logs);
  const ev = [{ source: fl ? fl.lender : 'own capital', tx: hash, block, index: rc.index, receiver: fl ? fl.receiver : null }];
  const res = R.analyze({ events: ev, receipts: new Map([[hash, rc]]), factoryOf: new Map(), venueOf: new Map(), price: () => null, ethPrice8: null }); // classification only: gas is valued later from the feed round in force
  return res.rows.length ? { row: res.rows[0], flash: fl } : null;
}
/** a candidate → a compact study row (null when it is not an arbitrage). ctx: { factories: Map, baseFees: Map, registryPools: Set } */
async function readTx(es, hash, block, ctx) {
  const raw = await es.proxy('eth_getTransactionReceipt', { txhash: hash });
  if (!raw) return { skipped: 'no receipt' };
  const first = classifyReceipt(hash, toReceipt(raw), block);
  if (!first) return { row: null };
  const tx = await es.proxy('eth_getTransactionByHash', { txhash: hash });
  const bn = hexN(raw.blockNumber);
  if (!ctx.baseFees.has(bn)) { const b = await es.proxy('eth_getBlockByNumber', { tag: '0x' + bn.toString(16), boolean: 'false' }); ctx.baseFees.set(bn, b && b.baseFeePerGas ? BigInt(b.baseFeePerGas).toString() : null); }
  const bf = ctx.baseFees.get(bn);
  const rc = toReceipt(raw, bf === null ? null : BigInt(bf));
  const { row: a, flash } = classifyReceipt(hash, rc, bn);
  const swaps = rc.logs.filter(R.isSwap); const pools = [...new Set(swaps.map(R.poolOf))];
  const families = pools.map((p) => R.SWAPS[swaps.find((s) => R.poolOf(s) === p).topics[0]]);
  const factories = [];
  for (const p of pools) {
    if (p.startsWith('v4:')) { factories.push(R.POOL_MANAGER); continue; }
    if (ctx.registryPools.has(p)) { factories.push(null); continue; }
    if (!ctx.factories.has(p)) {
      try { ctx.factories.set(p, IF.decodeFunctionResult('factory', await es.callLatest(p, IF.encodeFunctionData('factory')))[0].toLowerCase()); }
      catch (e) { if (e instanceof Stop) throw e; ctx.factories.set(p, null); } // no factory() (Balancer's vault, most Curve pools)
      ctx.newFactories = true;
    }
    factories.push(ctx.factories.get(p));
  }
  const keep = new Set([rc.from.toLowerCase(), String(rc.to || '').toLowerCase(), ...(flash ? [flash.receiver] : [])]);
  const input = tx && typeof tx.input === 'string' ? tx.input : null;
  return { row: {
    tx: hash, block: bn, txIndex: a.txIndex, contract: a.contract, sender: a.sender, capital: flash ? 'flash loan' : 'own capital', lender: flash ? flash.lender : null,
    legs: a.legs, pools, families, factories, keptRaw: a.keptRaw, unwrappedWei: a.unwrappedWei, gasWei: rc.effectiveGasPrice === null ? null : (rc.gasUsed * rc.effectiveGasPrice).toString(), gas: a.gas,
    tipGwei: a.tipGwei, baseFeeGwei: a.baseFeeGwei, maxPriorityGwei: tx && tx.maxPriorityFeePerGas ? Number(BigInt(tx.maxPriorityFeePerGas)) / 1e9 : null,
    calldataBytes: input === null ? null : Math.max(0, (input.length - 2) / 2), emptyCalldata: input === null ? null : input === '0x', size: sizeOf(rc, keep),
  } };
}

/** one window: every swap log of every family, grouped by transaction; candidates read one by one */
async function studyWindow(es, w, ctx, log = () => {}) {
  const byTx = new Map(); let n = 0;
  for (const topic of Object.keys(R.SWAPS)) {
    const logs = await es.logs(undefined, topic, w.from, w.to);
    for (const l0 of logs) {
      const l = normLog(l0); if (!R.isSwap(l)) continue; n++;
      const h = String(l0.transactionHash).toLowerCase();
      if (!byTx.has(h)) byTx.set(h, { block: hexN(l0.blockNumber), pools: new Set() });
      byTx.get(h).pools.add(R.poolOf(l));
    }
  }
  const cands = [...byTx].filter(([, x]) => x.pools.size >= 2);
  const rows = []; let skipped = 0;
  for (const [h, x] of cands) {
    try { const r = await readTx(es, h, x.block, ctx); if (r.row) rows.push(r.row); else if (r.skipped) skipped++; }
    catch (e) { if (e instanceof Stop) throw e; skipped++; log(`tx ${h.slice(0, 10)}…: ${scrub(e.message).slice(0, 60)} (skipped)`); }
  }
  return { i: w.i, from: w.from, to: w.to, swapLogs: n, candidates: cands.length, arbitrages: rows.length, skipped, done: true, rows };
}

// ---- prices at a block, from the Aave oracle's own Chainlink source ----
/** Aave's source for a token, read now: { kind: 'feed', aggregator, cap, decimals } or { kind: 'none', why } (cached by caller) */
async function priceSource(es, token, ctx) {
  const dec = (fn, r) => IF.decodeFunctionResult(fn, r)[0];
  const call = async (to, fn, args = []) => dec(fn, await es.callLatest(to, IF.encodeFunctionData(fn, args)));
  const soft = async (to, fn, args = []) => { try { return await call(to, fn, args); } catch (e) { if (e instanceof Stop) throw e; return null; } };
  if (!ctx.oracle) { const prov = await call(AAVE_POOL, 'ADDRESSES_PROVIDER'); ctx.oracle = String(await call(prov, 'getPriceOracle')).toLowerCase(); }
  const src = await soft(ctx.oracle, 'getSourceOfAsset', [token]);
  if (!src || src === ethers.ZeroAddress) return { kind: 'none', why: 'not priced by Aave' };
  const now = await soft(ctx.oracle, 'getAssetPrice', [token]); const decimals = await soft(token, 'decimals');
  if (!now || decimals === null) return { kind: 'none', why: 'Aave gives no price now' };
  let agg = await soft(src, 'aggregator'); let cap = null;
  if (!agg) { const base = await soft(src, 'ASSET_TO_USD_AGGREGATOR'); if (base) { agg = await soft(base, 'aggregator'); const c = await soft(src, 'getPriceCap'); cap = c === null ? null : BigInt(c); } }
  if (!agg) return { kind: 'none', why: 'Aave prices it through an adapter whose history this study cannot read' };
  const last = await soft(agg, 'latestAnswer');
  if (last === null) return { kind: 'none', why: 'its Chainlink feed does not answer' };
  let model = BigInt(last); if (cap !== null && model > cap) model = cap;
  const diff = Number(model > BigInt(now) ? model - BigInt(now) : BigInt(now) - model) / Number(BigInt(now));
  if (diff > 0.01) return { kind: 'none', why: `its Chainlink feed (${model}) does not match Aave's price now (${now})` };
  return { kind: 'feed', aggregator: String(agg).toLowerCase(), cap: cap === null ? null : cap.toString(), decimals: Number(decimals) };
}
/** a feed's answers over [from, to] (with a day before, for the round in force at the first block) → [[block, answer]] */
async function pricePath(es, src, from, to) {
  const logs = await es.logs(src.aggregator, ANSWER_UPDATED, Math.max(0, from - FEED_LOOKBACK), to);
  return logs.filter((l) => l.topics && l.topics[1]).map((l) => [hexN(l.blockNumber), BigInt.asIntN(256, BigInt(l.topics[1])).toString()]).sort((a, b) => a[0] - b[0]);
}
/** prices from a day's stored paths: (token, block) → { price8, decimals } or null (the round in force before that block) */
function pricer(prices) {
  return (token, block) => {
    const p = prices && prices[String(token).toLowerCase()]; if (!p || p.kind !== 'feed' || !p.points || !p.points.length) return null;
    let lo = 0, hi = p.points.length - 1, at = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (p.points[m][0] < block) { at = m; lo = m + 1; } else hi = m - 1; }
    if (at < 0) return null;
    let v = BigInt(p.points[at][1]); if (p.cap !== null && p.cap !== undefined && v > BigInt(p.cap)) v = BigInt(p.cap);
    return v > 0n ? { price8: v, decimals: p.decimals } : null;
  };
}

// ---- files ----
function writeJson(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 1), { mode: 0o600 }); fs.renameSync(tmp, file); }
function readJson(file, dflt) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return dflt; } }
const dayList = (days, now) => { const t0 = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()); const out = []; for (let k = days; k >= 1; k--) out.push(new Date(t0 - k * 86400000).toISOString().slice(0, 10)); return out; };

/** the plan, before any call: calls, time, the share of today's budget, calendar days */
function plan({ days, windows, windowBlocks, budget, dir, now = Date.now(), gapMs = DEFAULTS.gapMs, budgetUsed = 0 }) {
  const list = dayList(days, now); const perWindow = (CALLS_PER_DAY / 24) * (windowBlocks / 240);
  let left = 0, done = 0, complete = 0;
  for (const d of list) {
    const f = readJson(path.join(dir, d + '.json'), null);
    const ok = f && f.windowsPlanned === windows && f.windowBlocks === windowBlocks ? f : null;
    const w = ok ? (ok.windows || []).filter((x) => x.done).length : 0; done += w; if (ok && ok.status === 'complete') complete++;
    left += (windows - w) * perWindow + (ok && ok.from ? 0 : 1) + (ok && ok.status === 'complete' ? 0 : 12); // + day range, + prices
  }
  const calls = Math.ceil(left + 40 + (complete === list.length ? 0 : 10)); // + revert reads, + the oracle sources once
  const room = Math.max(0, budget - budgetUsed);
  return { days: list, windows, windowBlocks, calls, seconds: Math.round(calls * Math.max(gapMs / 1000, 0.35) + calls * 0.15), budget, budgetUsed, todayShare: room ? Math.min(1, calls / room) : 1,
    calendarDays: Math.max(1, Math.ceil((calls - room) / budget) + (calls > room ? 1 : 0)), windowsDone: done, daysComplete: complete, perDayCalls: Math.round(windows * perWindow + 13) };
}

// ---- the report (pure) ----
function registryOf(venues) {
  const factories = new Map(), pools = new Map(), exec = new Map();
  for (const v of venues || []) {
    if (typeof v.factory === 'string') factories.set(v.factory.toLowerCase(), v.id);
    for (const x of v.pools || []) { const a = String(x.address || x).toLowerCase(); if (/^0x[0-9a-f]{40}$/.test(a)) pools.set(a, v.id); }
    exec.set(v.id, !!v.executable);
  }
  return { factories, pools, exec };
}
const venueOfPool = (reg, p, f, family) => reg.pools.get(p) || (f && reg.factories.get(f)) || (f === R.POOL_MANAGER ? 'uniswap_v4 (not in venues.json)' : f ? `factory ${f}` : family);
const ours = (reg, p, f) => reg.pools.has(p) || (!!f && reg.factories.has(f));

/** values one stored row with its day's prices */
function value(row, price) {
  const eth = price(WETH, row.block); let kept = 0, priced = true;
  for (const [t, d] of Object.entries(row.keptRaw || {})) { const p = price(t, row.block); if (!p) { priced = false; continue; } kept += Number((BigInt(d) * p.price8) / 10n ** BigInt(p.decimals)) / 1e8; }
  const gasUsd = eth && row.gasWei !== null && row.gasWei !== undefined ? Number((BigInt(row.gasWei) * eth.price8) / 10n ** 18n) / 1e8 : null;
  const keptUsd = priced ? kept : null; const netUsd = keptUsd !== null && gasUsd !== null ? keptUsd - gasUsd : null;
  let sizeUsd = null; if (row.size) { const p = price(row.size.token, row.block); if (p) sizeUsd = Number((BigInt(row.size.amount) * p.price8) / 10n ** BigInt(p.decimals)) / 1e8; }
  return { keptUsd, gasUsd, netUsd, sizeUsd, unpriced: netUsd === null, winner: netUsd !== null && netUsd > 0 };
}

/** every stored day → the report: contracts, missing venues, reachable share, daily totals, verdict */
function aggregate(dayFiles, { venues, reverts = {}, top = 20 } = {}) {
  const reg = registryOf(venues); const all = []; const daily = [];
  for (const d of dayFiles) {
    const price = pricer(d.prices); const done = (d.windows || []).filter((w) => w.done);
    const sampled = done.reduce((s, w) => s + (w.to - w.from + 1), 0); const blocks = d.from && d.to ? d.to - d.from + 1 : 0;
    const rows = done.flatMap((w) => w.rows || []).map((r) => { const v = value(r, price); const reach = r.pools.every((p, i) => ours(reg, p, r.factories[i])); return { ...r, ...v, day: d.day, reachable: reach }; });
    all.push(...rows);
    const win = rows.filter((r) => r.winner), rw = win.filter((r) => r.reachable); const scale = sampled ? blocks / sampled : 0;
    daily.push({ day: d.day, status: d.status || 'in progress', windows: done.length, windowsPlanned: d.windowsPlanned, blocks, sampled, candidates: done.reduce((s, w) => s + w.candidates, 0), arbitrages: rows.length, winners: win.length, reachableWinners: rw.length, unpriced: rows.filter((r) => r.unpriced).length,
      keptUsd: win.reduce((s, r) => s + r.keptUsd, 0), netUsd: win.reduce((s, r) => s + r.netUsd, 0), reachableNetUsd: rw.reduce((s, r) => s + r.netUsd, 0),
      perDay: { arbitrages: rows.length * scale, winners: win.length * scale, reachableWinners: rw.length * scale, netUsd: win.reduce((s, r) => s + r.netUsd, 0) * scale } });
  }
  const sampledAll = daily.reduce((s, d) => s + d.sampled, 0), blocksAll = daily.filter((d) => d.sampled).reduce((s, d) => s + d.blocks, 0), nDays = daily.filter((d) => d.sampled).length;
  const perDay = (n) => (sampledAll && nDays ? (n / sampledAll) * (blocksAll / nDays) : 0); // pooled: count per sampled block × blocks a day
  const winners = all.filter((r) => r.winner), reach = winners.filter((r) => r.reachable);
  // contracts
  const by = new Map(); for (const r of all) { if (!by.has(r.contract)) by.set(r.contract, []); by.get(r.contract).push(r); }
  const contracts = [...by].map(([c, rs]) => {
    const w = rs.filter((r) => r.winner); const vs = {}; for (const r of rs) r.pools.forEach((p, i) => { const n = venueOfPool(reg, p, r.factories[i], r.families[i]); vs[n] = (vs[n] || 0) + 1; });
    const ce = rs.filter((r) => r.emptyCalldata !== null); const rv = reverts[c];
    return { contract: c, arbitrages: rs.length, perDay: perDay(rs.length), winners: w.length, keptUsd: w.reduce((s, r) => s + r.keptUsd, 0), netUsd: w.reduce((s, r) => s + r.netUsd, 0), unpriced: rs.filter((r) => r.unpriced).length,
      successPct: rv && rv.total ? Math.round((1 - rv.reverted / rv.total) * 1000) / 10 : null, revertSample: rv ? rv.total : null,
      medianSizeUsd: med(rs.map((r) => r.sizeUsd)), medianNetUsd: med(rs.map((r) => r.netUsd)), medianLegs: med(rs.map((r) => r.legs)), venues: Object.entries(vs).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([v]) => v),
      medianTxIndex: med(rs.map((r) => r.txIndex)), medianTipGwei: med(rs.map((r) => r.tipGwei)), emptyCalldataPct: ce.length ? Math.round((ce.filter((r) => r.emptyCalldata).length / ce.length) * 100) : null,
      flashPct: Math.round((rs.filter((r) => r.capital === 'flash loan').length / rs.length) * 100), activeDays: new Set(rs.map((r) => r.day)).size };
  });
  const byProfit = [...contracts].sort((a, b) => b.keptUsd - a.keptUsd || b.arbitrages - a.arbitrages).slice(0, top);
  const byCount = [...contracts].sort((a, b) => b.arbitrages - a.arbitrages || b.keptUsd - a.keptUsd).slice(0, top);
  // venues the winners use that venues.json lacks
  const lack = new Map();
  for (const r of winners) { const seen = new Set(); r.pools.forEach((p, i) => { const f = r.factories[i]; if (ours(reg, p, f)) return; const n = venueOfPool(reg, p, f, r.families[i]); const x = lack.get(n) || { venue: n, swaps: 0, txs: 0, keptUsd: 0 }; x.swaps++; if (!seen.has(n)) { x.txs++; x.keptUsd += r.keptUsd; seen.add(n); } lack.set(n, x); }); }
  const keptW = winners.reduce((s, r) => s + r.keptUsd, 0), keptR = reach.reduce((s, r) => s + r.keptUsd, 0);
  const reachable = { winners: winners.length, reachable: reach.length, sharePct: winners.length ? Math.round((reach.length / winners.length) * 1000) / 10 : null, keptUsd: keptR, keptSharePct: keptW > 0 ? Math.round((keptR / keptW) * 1000) / 10 : null,
    perDay: perDay(reach.length), medianNetUsd: med(reach.map((r) => r.netUsd)), executableOnly: reach.filter((r) => r.pools.every((p, i) => reg.exec.get(reg.pools.get(p) || reg.factories.get(r.factories[i])))).length };
  const unpriced = all.filter((r) => r.unpriced).length;
  return { arbitrages: all.length, winners: winners.length, unpriced, perDayWinners: perDay(winners.length), byProfit, byCount, venuesLacking: [...lack.values()].sort((a, b) => b.keptUsd - a.keptUsd || b.txs - a.txs), reachable, daily,
    verdict: verdict(reachable, { unpriced, arbitrages: all.length, complete: daily.length > 0 && daily.every((d) => d.status === 'complete'), sampled: sampledAll }) };
}

/** GO if at least 50 winning arbitrages a day were reachable at a median of at least $0.10 net; else NO-GO with the numbers */
function verdict(reach, { unpriced = 0, arbitrages = 0, complete = true, sampled = 1 } = {}) {
  const n = Math.round(reach.perDay * 10) / 10, m = reach.medianNetUsd;
  const go = sampled > 0 && reach.perDay >= GATE.reachablePerDay && Number.isFinite(m) && m >= GATE.medianNetUsd;
  const ms = Number.isFinite(m) ? '$' + m.toFixed(m < 0.1 ? 4 : 2) : 'none';
  if (!sampled) return { go: false, line: 'NO VERDICT YET: no window has been studied (chronos study --winners --resume)', gate: GATE, reachablePerDay: 0, medianNetUsd: null, provisional: true };
  const notes = [];
  if (!complete) notes.push('provisional: not every day is finished (chronos study --winners --resume)');
  if (unpriced) notes.push(`${unpriced} of ${arbitrages} arbitrages unpriced (left out, never guessed)`);
  const line = go ? `GO: ${n} winning arbitrages a day were reachable with our pools, at a median of ${ms} net (gate: ${GATE.reachablePerDay} a day at $${GATE.medianNetUsd.toFixed(2)})`
    : `NO-GO: ${n} winning arbitrages a day were reachable with our pools (gate ${GATE.reachablePerDay}), at a median of ${ms} net (gate $${GATE.medianNetUsd.toFixed(2)}); ${reach.reachable} of ${reach.winners} winners seen (${reach.sharePct ?? 0}%) used only our pools`;
  return { go, line: line + (notes.length ? ' · ' + notes.join(' · ') : ''), gate: GATE, reachablePerDay: reach.perDay, medianNetUsd: m, provisional: !complete };
}

// ---- the run ----
/**
 * days, windows, windowBlocks, budget, resume; dataDir (files go to dataDir/study); venues (venues.json's list).
 * Returns { plan, report, stopped: null | { kind, message, fix }, files }. Never throws for a limit, a refusal or a
 * network failure: it stops, saves and says why.
 */
async function run({ key, days = DEFAULTS.days, windows = DEFAULTS.windows, windowBlocks = DEFAULTS.windowBlocks, budget = DEFAULTS.budget, resume = false, dataDir, venues = [], fetchImpl = fetch, gapMs = DEFAULTS.gapMs, timeoutMs = DEFAULTS.timeoutMs, now = Date.now(), today, sleep = realSleep, log = () => {} }) {
  const dir = path.join(dataDir, 'study'); fs.mkdirSync(dir, { recursive: true });
  const ledger = new Budget(path.join(dir, 'budget.json'), budget, today ? { today } : {});
  const list = dayList(days, now); const files = list.map((d) => path.join(dir, d + '.json'));
  const loadDays = () => files.map((f, i) => readJson(f, null) || { day: list[i], windows: [], windowsPlanned: windows, windowBlocks, status: 'not started' });
  const finish = (stopped) => { ledger.save(); const reverts = readJson(path.join(dir, 'reverts.json'), {}); const ds = loadDays(); return { report: aggregate(ds, { venues, reverts: reverts.contracts || {} }), stopped, files: files.filter((f) => fs.existsSync(f)), dir, callsToday: ledger.used() }; };
  if (!key) return finish({ kind: 'key', message: 'no ETHERSCAN_API_KEY', fix: 'chronos set ETHERSCAN_API_KEY (a free key from etherscan.io/myapikey), then chronos study --winners' });
  if (!resume) {
    const had = files.filter((f) => { const x = readJson(f, null); return x && (x.windows || []).some((w) => w.done); });
    if (had.length) return finish({ kind: 'exists', message: `progress already saved for ${had.length} of these days`, fix: 'chronos study --winners --resume continues it (same windows); to start over, move the data/study folder aside first' });
  }
  const es = new StudyClient(key, { fetchImpl, gapMs, timeoutMs, budget: ledger, sleep });
  const cacheF = path.join(dir, 'cache.json'); const cache = readJson(cacheF, { factories: {}, sources: {}, blocks: {} });
  const ctx = { factories: new Map(Object.entries(cache.factories || {})), baseFees: new Map(), registryPools: registryOf(venues).pools, oracle: cache.oracle || null };
  const saveCache = () => writeJson(cacheF, { ...cache, oracle: ctx.oracle, factories: Object.fromEntries(ctx.factories) });
  let current = null;
  try {
    for (let k = 0; k < list.length; k++) {
      const day = list[k]; const f = files[k];
      let d = readJson(f, null);
      if (d && (d.windowsPlanned !== windows || d.windowBlocks !== windowBlocks)) throw new Stop('other', `${day} was studied with ${d.windowsPlanned} windows of ${d.windowBlocks} blocks`, `run with --windows ${d.windowsPlanned} --window-blocks ${d.windowBlocks} to continue it, or move data/study aside to start over`);
      if (d && d.status === 'complete') continue;
      d = d || { v: 1, day, windowsPlanned: windows, windowBlocks, seed: seedFor(day, windows, windowBlocks), windows: [], prices: null, status: 'in progress' };
      current = { d, f };
      if (!d.from) {
        const t = Date.parse(day + 'T00:00:00Z') / 1000;
        const b = async (ts) => { if (cache.blocks[ts] === undefined) { cache.blocks[ts] = await es.blockAt(ts); saveCache(); } return cache.blocks[ts]; };
        d.from = await b(t); d.to = (await b(t + 86400)) - 1; d.status = 'in progress'; writeJson(f, d);
      }
      const plannedW = windowsFor({ from: d.from, to: d.to, windows, windowBlocks, seed: d.seed });
      for (const w of plannedW) {
        if (d.windows.some((x) => x.i === w.i && x.done)) continue;
        const res = await studyWindow(es, w, ctx, log);
        d.windows = d.windows.filter((x) => x.i !== w.i).concat([res]).sort((a, b) => a.i - b.i);
        if (es.truncated) { d.truncatedBlocks = (d.truncatedBlocks || 0) + es.truncated; es.truncated = 0; }
        writeJson(f, d); if (ctx.newFactories) { saveCache(); ctx.newFactories = false; }
        log(`${day} window ${w.i + 1}/${windows} (blocks ${w.from}–${w.to}): ${res.candidates} multi-pool, ${res.arbitrages} arbitrage · ${ledger.used()} calls today`);
      }
      // prices for every token this day's arbitrages kept or traded, and WETH (gas)
      const tokens = new Set([WETH]); for (const w of d.windows) for (const r of w.rows) { for (const t of Object.keys(r.keptRaw || {})) tokens.add(t); if (r.size) tokens.add(r.size.token); }
      d.prices = d.prices || {};
      for (const t of tokens) {
        if (d.prices[t]) continue;
        if (!cache.sources[t]) { cache.sources[t] = await priceSource(es, t, ctx); saveCache(); }
        const src = cache.sources[t];
        d.prices[t] = src.kind === 'feed' ? { ...src, points: await pricePath(es, src, d.from, d.to) } : src;
        writeJson(f, d);
      }
      d.status = 'complete'; delete d.stop; writeJson(f, d); current = null;
      log(`${day}: complete`);
    }
    // revert rates of the top contracts: one account txlist call each, over the whole study span (cached)
    const ds = loadDays(); const rep = aggregate(ds, { venues });
    const span = { from: Math.min(...ds.map((d) => d.from)), to: Math.max(...ds.map((d) => d.to)) };
    const rf = path.join(dir, 'reverts.json'); const rv = readJson(rf, { span, contracts: {} });
    if (rv.span.from !== span.from || rv.span.to !== span.to) { rv.span = span; rv.contracts = {}; }
    const want = [...new Set([...rep.byProfit, ...rep.byCount].map((c) => c.contract))].filter((c) => /^0x[0-9a-f]{40}$/.test(c));
    for (const c of want) {
      if (rv.contracts[c]) continue;
      const txs = await es.get({ module: 'account', action: 'txlist', address: c, startblock: String(span.from), endblock: String(span.to), page: '1', offset: '1000', sort: 'desc' });
      const to = (Array.isArray(txs) ? txs : []).filter((t) => String(t.to).toLowerCase() === c);
      rv.contracts[c] = { total: to.length, reverted: to.filter((t) => String(t.isError) === '1').length };
      writeJson(rf, rv);
    }
    saveCache();
    return finish(null);
  } catch (e0) {
    const e = e0 instanceof Stop ? e0 : new Stop('other', scrub(e0 && (e0.shortMessage || e0.message) || String(e0)));
    if (current) { current.d.status = 'stopped'; current.d.stop = { kind: e.kind, message: e.message, fix: e.fix, at: new Date().toISOString() }; try { writeJson(current.f, current.d); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* reported below */ } }
    try { saveCache(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* best effort */ }
    return finish({ kind: e.kind, message: e.message, fix: e.fix });
  }
}

/** verify-real: the real winner 0xd3248f read through Etherscan, classified; and WETH's Aave price feed read */
async function sourceCheck({ key, fetchImpl = fetch, venues = [] }) {
  const es = new StudyClient(key, { fetchImpl, budget: null });
  const ctx = { factories: new Map(), baseFees: new Map(), registryPools: registryOf(venues).pools, oracle: null };
  const r = await readTx(es, SOURCE_TX, 528356999, ctx);
  if (!r.row) return { ok: false, detail: r.skipped ? 'Etherscan has no receipt for 0xd3248f…' : 'research.analyze did not classify 0xd3248f… as arbitrage' };
  const row = r.row; const parts = [`0xd3248f… is an arbitrage by ${row.contract.slice(0, 10)}… (${row.legs} legs, position ${row.txIndex}, tip ${row.tipGwei} gwei)`];
  let ok = row.contract === '0x8a1ba3d5b7864621a6214627a85a3f252b2e6180' && row.keptRaw[WETH] === '9456656665181';
  if (!ok) parts.push('but not with the recorded contract and WETH kept');
  try {
    const src = await priceSource(es, WETH, ctx);
    if (src.kind !== 'feed') { ok = false; parts.push(`WETH's Aave price history cannot be read: ${src.why}`); }
    else { const head = Number(BigInt(await es.proxy('eth_blockNumber'))); const pts = await pricePath(es, src, head - 1000, head); parts.push(pts.length ? `WETH priced at a block from Aave's feed ${src.aggregator.slice(0, 10)}… (${pts.length} rounds in the last day)` : 'WETH feed found but no rounds in the last day'); if (!pts.length) ok = false; }
  } catch (e) { ok = false; parts.push('price feed: ' + scrub(e.message).slice(0, 80)); }
  return { ok, detail: parts.join(' · ') };
}

module.exports = { DOCS, DEFAULTS, GATE, CALLS_PER_DAY, FIX, Stop, classify, Budget, StudyClient, seedFor, windowsFor, rng, toReceipt, flashOf, classifyReceipt, readTx, studyWindow, priceSource, pricePath, pricer, value, aggregate, verdict, registryOf, plan, run, sourceCheck, dayList, SOURCE_TX, ANSWER_UPDATED };
