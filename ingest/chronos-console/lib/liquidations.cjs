'use strict';
// chronos liquidations (2.9.18): a read-only measurement of Aave V3 liquidations on Arbitrum One and Base, before
// anything is built for them (research, 2026-11-26: liquidations are the only flow with published evidence of more
// than $1 net per event). Through Etherscan API V2 with your ETHERSCAN_API_KEY (one key, both chains); nothing is sent.
// For every LiquidationCall in the window: debt repaid and collateral seized in USD, the liquidator's gross bonus,
// gas paid, and whether the transaction went through Chainlink SVR's Atlas auction (Aave on Arbitrum and Base since
// March 2026), where the winner also paid a bid that this measurement cannot see yet. The verdict uses the research's
// build gates: median kept above $1, at least 10 distinct winners, at least 5 events a day.
// Prices are Aave's oracle prices NOW (Etherscan's eth_call reads the latest block): fine for the bonus (both legs at
// the same prices), approximate for USD totals; the report says so.
// Base without a paid Etherscan plan: Etherscan's free plan refuses Base ("Free API access is not supported for this
// chain"), recognised as its own outcome (EtherscanPlanError). Base is then read straight from a Base node (RpcLogs):
// your BASE_RPC_URL if set, else Base's public endpoint https://mainnet.base.org (docs.base.org: free, rate limited,
// best effort; eth_getLogs ranges under 2,000 blocks). Logs are read in ranges of at most 2,000 blocks; a range the
// node refuses or times out on is halved and read again. Gas (with Base's L1 data fee) and the SVR auction come from
// each liquidation's receipt, the time from its block. Each pool must answer with Aave's own addresses provider.
const { ethers } = require('ethers');

const TOPIC = ethers.id('LiquidationCall(address,address,address,uint256,uint256,address,bool)');
const ATLAS = '0x8ad1aE9D97C79aA68A0a151E83ff3942f68F86C1'; // Chainlink SVR / Atlas (Chainlink searcher docs)
// pool and addresses provider: Aave's address book (@bgd-labs/aave-address-book AaveV3Arbitrum / AaveV3Base); the
// provider is checked on chain on every run (Pool.ADDRESSES_PROVIDER()), so a wrong pool address stops the measurement
const CHAINS = {
  arbitrum: { id: 42161, name: 'Arbitrum One', pool: '0x794a61358D6845594F94dc1DB02A252b5b4814aD', provider: '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb', weth: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', blocksPerDay: 345600 },
  base: { id: 8453, name: 'Base', pool: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5', provider: '0xe20fCBdBfFC4Dd138cE8b2E6FBb6CB49777ad64D', weth: '0x4200000000000000000000000000000000000006', blocksPerDay: 43200,
    rpcKey: 'BASE_RPC_URL', publicRpc: 'https://mainnet.base.org', logsRange: 2000, optional: true },
};
const PLAN_REFUSED = /free api access is not supported for this chain/i;
const BASE_FIX = 'chronos set BASE_RPC_URL (any Base node; Base\'s public https://mainnet.base.org is tried by itself), or upgrade your Etherscan plan to one that covers Base';
/** Etherscan's own answer that your plan does not cover this chain: not a fault, a plan limit */
class EtherscanPlanError extends Error { constructor(chainId, msg) { super(`Etherscan's free plan does not cover chain ${chainId} (${String(msg).slice(0, 60)})`); this.code = 'ETHERSCAN_PLAN'; this.chainId = chainId; } }
const isPlanRefusal = (e) => !!e && (e.code === 'ETHERSCAN_PLAN' || PLAN_REFUSED.test(String(e.message || e)));
const GATES = { medianKeptUsd: 1, winners: 10, eventsPerDay: 5 };
const IF = new ethers.Interface([
  'function ADDRESSES_PROVIDER() view returns (address)', 'function getPriceOracle() view returns (address)',
  'function getAssetPrice(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)',
]);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

class EtherscanV2 {
  constructor(key, chainId, { fetchImpl = fetch, gapMs = 350, timeoutMs = 30000 } = {}) { this.key = key; this.chainId = chainId; this.fetch = fetchImpl; this.gapMs = gapMs; this.timeoutMs = timeoutMs; this.calls = 0; this.label = 'Etherscan API V2'; }
  async get(params) {
    if (this.calls++) await sleep(this.gapMs); // the free plan: 3 calls a second
    const q = new URLSearchParams({ chainid: String(this.chainId), ...params, apikey: this.key });
    // every call gives up after timeoutMs: an Etherscan that stops answering used to hold the study for minutes (2.10.1)
    const r = await this.fetch('https://api.etherscan.io/v2/api?' + q.toString(), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(this.timeoutMs) });
    if (!r.ok) throw new Error(`Etherscan HTTP ${r.status}`);
    const j = await r.json();
    const said = String((j && ((j.error && j.error.message) || j.result || j.message)) || '');
    if (PLAN_REFUSED.test(said)) throw new EtherscanPlanError(this.chainId, said);
    if (params.module === 'proxy') { if (j && typeof j.result === 'string' && /^0x/.test(j.result)) return j.result; throw new Error('Etherscan: ' + String((j && (j.error && j.error.message)) || (j && j.result) || 'no result').slice(0, 100)); }
    if (j && j.status === '1' && Array.isArray(j.result)) return j.result;
    if (j && /no records found/i.test(String(j.message))) return [];
    throw new Error('Etherscan: ' + String((j && (j.result || j.message)) || 'no result').slice(0, 100));
  }
  head() { return this.get({ module: 'proxy', action: 'eth_blockNumber' }).then((h) => Number(BigInt(h))); }
  call(to, data) { return this.get({ module: 'proxy', action: 'eth_call', to, data, tag: 'latest' }); }
  /** every log in [from, to]: a range that fills a page (1,000) is split in two until none does */
  async logs(address, topic0, from, to, depth = 0) {
    const page = await this.get({ module: 'logs', action: 'getLogs', address, ...(topic0 ? { topic0 } : {}), fromBlock: String(from), toBlock: String(to), page: '1', offset: '1000' });
    if (page.length < 1000 || from >= to || depth > 24) return page;
    const mid = Math.floor((from + to) / 2);
    return [...(await this.logs(address, topic0, from, mid, depth + 1)), ...(await this.logs(address, topic0, mid + 1, to, depth + 1))];
  }
}

const hexN = (h) => Number(BigInt(h || '0x0'));

const RANGE_REFUSED = /range|too many (results|logs)|more than \d+|response size|too large|exceed|limit exceeded|query timeout|timed? ?out|10000 results|-32005|-32602/i;
const RATE_LIMITED = /rate.?limit|too many requests|over (the|your) (rate|request)|capacity|throttl/i;
const hostOf = (u) => { try { return new URL(u).host; } catch (_) { return 'node'; } };
/** a Base (or any chain's) JSON-RPC node, read-only: the same head / call / logs as EtherscanV2, plus receipts */
class RpcLogs {
  constructor(url, chainId, { fetchImpl = fetch, gapMs = 250, timeoutMs = 15000, maxRange = 2000, minRange = 1, retries = 5, backoffMs = 1000, label, log = () => {} } = {}) {
    if (!/^https:\/\//.test(url || '')) throw new Error('the Base node url must start with https://');
    Object.assign(this, { url, chainId, fetch: fetchImpl, gapMs, timeoutMs, range: maxRange, minRange, retries, backoffMs, log, calls: 0, shrinks: 0, checked: false });
    this.label = label || `node ${hostOf(url)}`;
  }
  async rpc(method, params, attempt = 0) {
    if (this.calls++) await sleep(this.gapMs);
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), this.timeoutMs);
    let r, j;
    try {
      r = await this.fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: this.calls, method, params }), signal: ac.signal });
      j = await r.json().catch(() => null);
    } catch (e) {
      if (e.name !== 'AbortError') throw new Error(`${this.label}: not reachable (${String(e.message).slice(0, 50)})`);
      const err = new Error(`${this.label}: no answer to ${method} within ${Math.round(this.timeoutMs / 1000)} s`); err.code = 'TIMEOUT'; throw err;
    } finally { clearTimeout(t); }
    const msg = String((j && j.error && (j.error.message || j.error.code)) || '');
    if (r.status === 429 || RATE_LIMITED.test(msg)) {
      if (attempt >= this.retries) { const err = new Error(`${this.label}: rate-limited (${r.status === 429 ? 'HTTP 429' : msg.slice(0, 60)}) after ${attempt + 1} tries`); err.code = 'RATE'; throw err; }
      await sleep(this.backoffMs * 2 ** attempt); return this.rpc(method, params, attempt + 1);
    }
    if (j && j.error) { const err = new Error(`${this.label}: ${method}: ${msg.slice(0, 100)}${j.error.code ? ` (${j.error.code})` : ''}`); err.rpcCode = j.error.code; throw err; }
    if (!r.ok || !j || !('result' in j)) throw new Error(`${this.label}: ${method}: HTTP ${r.status}`);
    return j.result;
  }
  /** the node must be the chain it is meant to be (a BASE_RPC_URL pointing at Arbitrum would measure the wrong chain) */
  async ready() { if (this.checked) return; const id = Number(BigInt(await this.rpc('eth_chainId', []))); if (id !== this.chainId) throw new Error(`${this.label} answers as chain ${id}, not ${this.chainId}`); this.checked = true; }
  async head() { await this.ready(); return Number(BigInt(await this.rpc('eth_blockNumber', []))); }
  async call(to, data) { await this.ready(); const r = await this.rpc('eth_call', [{ to, data }, 'latest']); if (typeof r !== 'string' || !/^0x/.test(r)) throw new Error(`${this.label}: eth_call gave no result`); return r; }
  /** every log in [from, to], in ranges of at most `range` blocks; a range the node refuses (too wide, too many
   *  results, timed out) is halved and read again, down to minRange; the smaller size is kept for the rest */
  async logs(address, topic0, from, to) {
    await this.ready(); const out = []; let cur = from;
    while (cur <= to) {
      const end = Math.min(to, cur + this.range - 1);
      try {
        const page = await this.rpc('eth_getLogs', [{ address, ...(topic0 ? { topics: [topic0] } : {}), fromBlock: '0x' + cur.toString(16), toBlock: '0x' + end.toString(16) }]);
        if (!Array.isArray(page)) throw new Error(`${this.label}: eth_getLogs gave no list`);
        out.push(...page); cur = end + 1;
      } catch (e) {
        const refused = e.code === 'TIMEOUT' || (e.code !== 'RATE' && RANGE_REFUSED.test(String(e.message)));
        if (!refused || this.range <= this.minRange) throw e;
        this.range = Math.max(this.minRange, Math.floor(this.range / 2)); this.shrinks++;
        this.log(`${this.label} refused blocks ${cur}–${end} (${String(e.message).slice(0, 60)}): reading ${this.range} blocks at a time`);
      }
    }
    return out;
  }
  /** gas (execution + Base's L1 data fee) and the SVR auction from each receipt, the time from each block; returns
   *  the transactions that went through `auction` (a log of that contract in the same transaction) */
  async enrich(logs, auction) {
    const receipts = new Map(), blocks = new Map(), via = [];
    for (const l of logs) {
      const h = l.transactionHash.toLowerCase();
      if (!receipts.has(h)) {
        const rc = await this.rpc('eth_getTransactionReceipt', [l.transactionHash]); if (!rc) throw new Error(`${this.label}: no receipt for ${h.slice(0, 10)}…`);
        receipts.set(h, rc); if (auction && (rc.logs || []).some((x) => String(x.address).toLowerCase() === auction.toLowerCase())) via.push({ transactionHash: h });
      }
      const rc = receipts.get(h);
      const paid = rc.effectiveGasPrice || rc.gasPrice; if (!paid || !rc.gasUsed) throw new Error(`${this.label}: the receipt of ${h.slice(0, 10)}… has no gas price`);
      l.gasUsed = rc.gasUsed; l.gasPrice = paid; if (rc.l1Fee) l.l1FeeWei = rc.l1Fee; // Base (OP Stack) receipts carry the L1 data fee
      if (l.blockTimestamp) l.timeStamp = l.blockTimestamp;
      else {
        const b = hexN(l.blockNumber);
        if (!blocks.has(b)) { const blk = await this.rpc('eth_getBlockByNumber', ['0x' + b.toString(16), false]); if (!blk) throw new Error(`${this.label}: no block ${b}`); blocks.set(b, blk.timestamp); }
        l.timeStamp = blocks.get(b);
      }
    }
    return via;
  }
}
const med = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** one chain's liquidations → { chain, events: [...], summary } */
async function measureChain(es, chain, days, log = () => {}) {
  const head = await es.head(); const from = Math.max(0, head - Math.round(days * chain.blocksPerDay));
  log(`${chain.name}: Aave liquidations in blocks ${from.toLocaleString('en-US')}–${head.toLocaleString('en-US')} (~${days} days)`);
  let liq, atlas;
  if (es.enrich) { liq = await es.logs(chain.pool, TOPIC, from, head); log(`${chain.name}: ${liq.length} liquidations found through ${es.label}; reading their receipts and blocks`); atlas = await es.enrich(liq, ATLAS); }
  else [liq, atlas] = await Promise.all([es.logs(chain.pool, TOPIC, from, head), es.logs(ATLAS, null, from, head).catch((e) => { if (isPlanRefusal(e)) throw e; log(`${chain.name}: Atlas logs not read (${e.message}): auction share unknown`); return null; })]);
  const viaAtlas = atlas ? new Set(atlas.map((l) => l.transactionHash.toLowerCase())) : null;
  // prices and decimals: Aave's own oracle on that chain (found through the pool, so a wrong pool address shows here)
  const dec = (r) => IF.decodeFunctionResult(r[0], r[1]);
  const prov = await checkPool(es, chain);
  const oracle = dec(['getPriceOracle', await es.call(prov, IF.encodeFunctionData('getPriceOracle'))])[0];
  const tokens = [...new Set(liq.flatMap((l) => [l.topics[1], l.topics[2]]).map((t) => ethers.getAddress('0x' + t.slice(26))).concat([ethers.getAddress(chain.weth)]))];
  const info = new Map();
  for (const t of tokens) {
    try {
      const price8 = BigInt(dec(['getAssetPrice', await es.call(oracle, IF.encodeFunctionData('getAssetPrice', [t]))])[0]);
      const decimals = Number(dec(['decimals', await es.call(t, IF.encodeFunctionData('decimals'))])[0]);
      let symbol = t.slice(0, 8); try { symbol = dec(['symbol', await es.call(t, IF.encodeFunctionData('symbol'))])[0]; } catch (_) { /* bytes32 symbol */ }
      info.set(t.toLowerCase(), { price8, decimals, symbol });
    } catch (e) { log(`${chain.name}: no price for ${t} (${e.message})`); }
  }
  const usd = (t, amt) => { const i = info.get(t.toLowerCase()); return i ? Number((BigInt(amt) * i.price8) / 10n ** BigInt(i.decimals)) / 1e8 : null; };
  const eth = info.get(chain.weth.toLowerCase());
  const events = liq.map((l) => {
    const coll = ethers.getAddress('0x' + l.topics[1].slice(26)), debt = ethers.getAddress('0x' + l.topics[2].slice(26));
    const [debtToCover, seized, liquidator] = ethers.AbiCoder.defaultAbiCoder().decode(['uint256', 'uint256', 'address', 'bool'], l.data);
    const debtUsd = usd(debt, debtToCover), collUsd = usd(coll, seized);
    const feeWei = BigInt(hexN(l.gasUsed)) * BigInt(hexN(l.gasPrice)) + BigInt(l.l1FeeWei || '0x0'); // l1FeeWei: Base's L1 data fee (receipts)
    const gasUsd = eth ? Number((feeWei * eth.price8) / 10n ** 18n) / 1e8 : null;
    const grossUsd = debtUsd !== null && collUsd !== null ? collUsd - debtUsd : null;
    return { tx: l.transactionHash.toLowerCase(), block: hexN(l.blockNumber), at: hexN(l.timeStamp) * 1000, liquidator: liquidator.toLowerCase(), collateral: (info.get(coll.toLowerCase()) || {}).symbol || coll, debt: (info.get(debt.toLowerCase()) || {}).symbol || debt,
      debtUsd, collUsd, grossUsd, bonusPct: debtUsd ? (grossUsd / debtUsd) * 100 : null, gasUsd, keptUsd: grossUsd !== null && gasUsd !== null ? grossUsd - gasUsd : null, viaAtlas: viaAtlas ? viaAtlas.has(l.transactionHash.toLowerCase()) : null };
  });
  return { chain: chain.name, source: es.label, from, to: head, days, events, summary: summarize(events, days), ...(es.shrinks ? { rangeShrinks: es.shrinks, rangeBlocks: es.range } : {}) };
}

/** Pool.ADDRESSES_PROVIDER() through this source, and it must be Aave's own provider for that chain */
async function checkPool(es, chain) {
  const prov = IF.decodeFunctionResult('ADDRESSES_PROVIDER', await es.call(chain.pool, IF.encodeFunctionData('ADDRESSES_PROVIDER')))[0];
  if (prov === ethers.ZeroAddress) throw new Error(`${chain.name}: the pool ${chain.pool} gave no addresses provider`);
  if (chain.provider && prov.toLowerCase() !== chain.provider.toLowerCase()) { const e = new Error(`${chain.name}: the pool ${chain.pool} answers with provider ${prov}, not Aave's ${chain.provider}: wrong pool address`); e.code = 'WRONG_POOL'; throw e; }
  return prov;
}

/** where to read a chain, in order: your node for it (BASE_RPC_URL) if set; else Etherscan, and when Etherscan
 *  cannot (its free plan refuses the chain, or it fails), the chain's public endpoint */
function sourcesFor(c, { key, rpcUrls = {}, fetchImpl = fetch, gapMs = 350, rpcOpts = {}, log = () => {} }) {
  const ch = CHAINS[c]; const own = ch.rpcKey && rpcUrls[c];
  if (own) return [{ kind: 'rpc', make: () => new RpcLogs(own, ch.id, { fetchImpl, gapMs: 50, maxRange: ch.logsRange || 2000, label: `your ${ch.rpcKey} (${hostOf(own)})`, log, ...rpcOpts }) }];
  const out = [];
  if (key) out.push({ kind: 'etherscan', make: () => new EtherscanV2(key, ch.id, { fetchImpl, gapMs }) });
  if (ch.publicRpc) out.push({ kind: 'rpc', make: () => new RpcLogs(ch.publicRpc, ch.id, { fetchImpl, gapMs: 250, maxRange: ch.logsRange || 2000, label: `${ch.name}'s public node (${hostOf(ch.publicRpc)})`, log, ...rpcOpts }) });
  return out;
}

/** runs fn(source) on each source in turn until one works; a wrong pool address stops at once (no other source fixes it) */
async function firstWorking(c, opts, fn) {
  const ch = CHAINS[c]; const tried = []; let refused = false;
  for (const s of sourcesFor(c, opts)) {
    let src; try { src = s.make(); return { ok: true, value: await fn(src), source: src.label, refused, tried }; }
    catch (e) {
      if (e.code === 'WRONG_POOL') return { ok: false, wrongPool: true, error: e.message, refused, tried };
      if (isPlanRefusal(e)) { refused = true; tried.push(`Etherscan: free plan does not cover ${ch.name}`); (opts.log || (() => {}))(`${ch.name}: Etherscan's free plan does not cover it; reading it from a ${ch.name} node instead`); }
      else { const m = String(e.message); tried.push((src && m.startsWith(src.label) ? m : `${src ? src.label : s.kind}: ${m}`).slice(0, 140)); }
    }
  }
  return { ok: false, refused, tried, error: tried.join(' · ') || 'no source to read it from', fix: ch.rpcKey ? BASE_FIX : (opts.key ? 'check your ETHERSCAN_API_KEY (chronos verify-real data-apis)' : 'chronos set ETHERSCAN_API_KEY') };
}

/** verify-real: each pool answers with Aave's provider through the source chronos liquidations would use; for a node
 *  also one eth_getLogs over the last 100 blocks. Base, when no source reaches it, is "not run" (with its fix), never a pass */
async function probe({ key, rpcUrls = {}, fetchImpl = fetch, chains = Object.keys(CHAINS), rpcOpts = {} }) {
  const parts = [];
  for (const c of chains) {
    const ch = CHAINS[c];
    const r = await firstWorking(c, { key, rpcUrls, fetchImpl, gapMs: 350, rpcOpts }, async (src) => {
      const prov = await checkPool(src, ch);
      if (src.enrich) { const h = await src.head(); await src.logs(ch.pool, TOPIC, Math.max(0, h - 99), h); }
      return prov;
    });
    if (r.ok) parts.push({ chain: ch.name, status: 'pass', detail: `${ch.name} pool answers (provider ${r.value.slice(0, 8)}…) through ${r.source}${r.refused ? ' (Etherscan\'s free plan refuses ' + ch.name + ')' : ''}` });
    else if (r.wrongPool || !ch.optional) parts.push({ chain: ch.name, status: 'fail', detail: r.error.slice(0, 200), fix: r.fix });
    else parts.push({ chain: ch.name, status: 'not run', detail: `${ch.name}: not run (${r.error.slice(0, 160)})`, fix: r.fix });
  }
  return parts;
}

function summarize(events, days) {
  const winners = new Map(); for (const e of events) winners.set(e.liquidator, (winners.get(e.liquidator) || 0) + 1);
  const top = [...winners].sort((a, b) => b[1] - a[1]);
  const direct = events.filter((e) => e.viaAtlas === false), auction = events.filter((e) => e.viaAtlas === true);
  const kept = events.map((e) => e.keptUsd);
  return {
    events: events.length, perDay: days ? Math.round((events.length / days) * 10) / 10 : null, winners: winners.size,
    top3SharePct: events.length ? Math.round((top.slice(0, 3).reduce((s, x) => s + x[1], 0) / events.length) * 100) : null,
    viaAuctionPct: events.some((e) => e.viaAtlas !== null) ? Math.round((auction.length / Math.max(1, events.length)) * 100) : null,
    repaidUsd: Math.round(events.reduce((s, e) => s + (e.debtUsd || 0), 0)), grossUsd: Math.round(events.reduce((s, e) => s + (e.grossUsd || 0), 0)),
    medianBonusPct: med(events.map((e) => e.bonusPct)), medianGrossUsd: med(events.map((e) => e.grossUsd)), medianKeptUsd: med(kept),
    medianKeptDirectUsd: med(direct.map((e) => e.keptUsd)), medianKeptAuctionBeforeBidUsd: med(auction.map((e) => e.keptUsd)),
    topLiquidators: top.slice(0, 5).map(([a, n]) => ({ liquidator: a, events: n })),
  };
}

/** both gates and the verdict, in words */
function verdict(sums) {
  const all = sums.flatMap((s) => s.events); const days = sums.length ? Math.max(...sums.map((s) => s.days)) : 0;
  const S = summarize(all, days);
  // the auction winners' bids are not visible yet: use the direct (non-auction) liquidations for "kept" when there are
  // enough of them, else the auction ones before their bid, flagged
  const kept = S.medianKeptDirectUsd ?? S.medianKeptAuctionBeforeBidUsd;
  const gates = [
    { gate: `median kept per liquidation above $${GATES.medianKeptUsd}`, value: kept, pass: Number.isFinite(kept) && kept > GATES.medianKeptUsd, note: S.medianKeptDirectUsd === null ? 'auction trades only, BEFORE their bid (their real kept is lower)' : 'liquidations outside the auction' },
    { gate: `at least ${GATES.winners} distinct winners`, value: S.winners, pass: S.winners >= GATES.winners },
    { gate: `at least ${GATES.eventsPerDay} events a day`, value: S.perDay, pass: S.perDay >= GATES.eventsPerDay },
  ];
  return { all: S, gates, build: gates.every((g) => g.pass) };
}

async function run({ key, days = 14, chains = ['arbitrum', 'base'], fetchImpl = fetch, log = () => {}, gapMs = 350, rpcUrls = {}, rpcOpts = {} }) {
  if (!key && chains.some((c) => CHAINS[c] && !CHAINS[c].publicRpc && !(CHAINS[c].rpcKey && rpcUrls[c]))) throw new Error('no ETHERSCAN_API_KEY: chronos set ETHERSCAN_API_KEY');
  const out = [];
  for (const c of chains) {
    const ch = CHAINS[c]; if (!ch) continue;
    const r = await firstWorking(c, { key, rpcUrls, fetchImpl, gapMs, rpcOpts, log }, (src) => measureChain(src, ch, days, log));
    if (r.ok) out.push({ ...r.value, ...(r.refused ? { etherscanRefused: true } : {}) });
    else { log(`${ch.name}: ${r.error}`); out.push({ chain: ch.name, error: r.error, fix: r.wrongPool ? null : r.fix, etherscanRefused: r.refused, days, events: [], summary: summarize([], days) }); }
  }
  return { at: new Date().toISOString(), days, chains: out, verdict: verdict(out.filter((x) => !x.error)) };
}

module.exports = { run, measureChain, summarize, verdict, probe, sourcesFor, checkPool, isPlanRefusal, EtherscanPlanError, RpcLogs, BASE_FIX, EtherscanV2, TOPIC, ATLAS, CHAINS, GATES };
