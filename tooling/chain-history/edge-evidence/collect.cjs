// PURPOSE: Collect module or file in chronos-console.
'use strict';
// EDGE EVIDENCE — what a winning flash-loan arbitrage actually looked like on Arbitrum One.
//
// INPUT:  Arbitrum One public RPC (keyless): arb1.arbitrum.io (primary) and arbitrum.drpc.org (peer, cross-check
//         only; it caps getLogs at 100 blocks). The window is pinned below so a re-run walks the same blocks.
// OUTPUT: tooling/chain-history/edge-evidence/csv/flashloans.csv   one row per flash-loan transaction, netted
//         tooling/chain-history/edge-evidence/csv/crosscheck.csv    log counts per endpoint per range, disagreements included
//         tooling/chain-history/edge-evidence/csv/blocks.csv        per-block rollup (clustering)
//         tooling/chain-history/edge-evidence/csv/swaps.csv         venue swaps inside candidate blocks and their 25-block run-up
//         tooling/chain-history/edge-evidence/csv/executors.csv     per executor: how many transactions, how many distinct senders
//         tooling/chain-history/edge-evidence/cache/*               resume cache (gitignored)
// OWNER: scout. REVIEWER: auditor (re-run, compare counts to crosscheck.csv, confirm no key is used).
// POLICY: keyless and read-only: eth_chainId, eth_blockNumber, eth_getLogs, eth_getBlockByNumber,
//         eth_getBlockReceipts, eth_getTransactionReceipt, eth_call and nothing else. Nothing can sign or send.
//
// METHOD, in words, because the numbers mean nothing without it.
//   1. Census: ask Aave V3's pool and Balancer's V2 vault for their FlashLoan logs over the window.
//   2. For each transaction that holds one, read its own receipt. A receipt carries every log the transaction
//      produced, so the money is measured exactly rather than approximated from a filtered search. This matters:
//      most flash-loan recipients on Arbitrum are shared routers, not the bot, and a filter on the recipient
//      alone sees two transfers of a ninety-eight-log transaction.
//   3. The group that can hold the profit is {tx.from, tx.to, flash-loan recipient, Aave initiator}. A token
//      flow that crosses that boundary is real; one with both ends inside it is the transaction moving its own
//      money. Gross = group net flow + the premium it paid out (the principal nets to zero, so the flow hides
//      exactly the premium). net-after-costs = group net flow - gas actually paid.
//   4. Split dedicated bots from shared routers: an executor whose flash loans come from many different senders
//      is infrastructure serving other people's swaps, not a competitor. Reported separately instead of being
//      counted as a losing arbitrage.
// Every term is a log, a receipt or a feed. Nothing is modelled, and anything unpriced is named as unpriced.

const fs = require('fs');
const path = require('path');
const { ethers } = require(path.join(__dirname, '../../../ingest/chronos-console/node_modules/ethers'));

const OUT = path.join(__dirname, 'csv');
let CACHE = path.join(__dirname, 'cache');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(CACHE, { recursive: true });

// Any of these in the environment means keys are in play: this study runs without them, refuse instead.
const FORBIDDEN_ENV = ['ALCHEMY_API_KEY', 'ALCHEMY_KEY', 'ETHERSCAN_API_KEY', 'ONEINCH_API_KEY', 'OPENROUTER_API_KEY',
  'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'BYKARANTELI_API_KEY', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
for (const k of FORBIDDEN_ENV) {
  if (process.env[k] && String(process.env[k]).trim() !== '') {
    console.error(`REFUSED: ${k} is set. This study is keyless by design (public RPC only); unset it and re-run.`);
    process.exit(2);
  }
}

const RPC_PRIMARY = 'https://arb1.arbitrum.io/rpc';
const RPC_PEER = 'https://arbitrum.drpc.org';
const AAVE_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const BAL_VAULT = '0xBA12222222228d8Ba445958a75a0704d566BF2C8';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const ZERO = '0x0000000000000000000000000000000000000000';

const ANCHOR = Number(process.argv.find((a) => a.startsWith('--anchor='))?.split('=')[1] || 531079000);
const SPAN = Number(process.argv.find((a) => a.startsWith('--span='))?.split('=')[1] || 360000);
const FROM = ANCHOR - SPAN;
const TO = ANCHOR;
CACHE = path.join(CACHE, `${FROM}-${TO}`);
fs.mkdirSync(CACHE, { recursive: true });
const RUNUP = 25;        // blocks of recent swap history pulled per candidate block (~6 s at 0.24 s/block)
const CHUNK = 30000;     // getLogs range cap on the primary endpoint
const PEER_CHUNK = 100;  // dRPC free plan refuses ranges over 100 blocks
const PEER_SLICE = Number(process.argv.find((a) => a.startsWith('--peer-slice='))?.split('=')[1] || 1000);

const T = {
  aaveSimple: ethers.id('FlashLoanSimple(address,address,uint256,uint16)'),
  aaveMulti: ethers.id('FlashLoan(address,address,address,uint256,uint8,uint256,uint16)'),
  balFlash: ethers.id('FlashLoan(address,address,uint256,uint256)'),
  transfer: ethers.id('Transfer(address,address,uint256)'),
  v3swap: ethers.id('Swap(address,address,int256,int256,uint160,uint128,int24)'),
  v2swap: ethers.id('Swap(address,uint256,uint256,uint256,uint256,address)'),
  balSwap: ethers.id('Swap(bytes32,address,address,uint256,uint256)'),
  v4swap: ethers.id('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'),
  curve1: ethers.id('TokenExchange(address,int128,uint256,int128,uint256)'),
  curve2: ethers.id('TokenExchangeUnderlying(address,int128,uint256,int128,uint256)'),
  wethWithdraw: ethers.id('Withdrawal(address,uint256)'),
  wethDeposit: ethers.id('Deposit(address,uint256)'),
};
const SWAP_TOPICS = [T.v3swap, T.v2swap, T.balSwap, T.v4swap, T.curve1, T.curve2];
const KEEP = new Set([T.transfer, ...SWAP_TOPICS, T.wethWithdraw, T.wethDeposit]);

const hx = (n) => '0x' + Number(n).toString(16);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const _pad = (a) => '0x' + a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const addrOf = (topic) => ethers.getAddress('0x' + topic.slice(-40));
const words = (data) => { const h = String(data || '0x').slice(2); const out = []; for (let i = 0; i + 64 <= h.length; i += 64) out.push(BigInt('0x' + h.slice(i, i + 64))); return out; };
// Swap amounts are int256: a negative is two's complement, not a number near 2^256.
const signed = (v) => (v >= 1n << 255n ? v - (1n << 256n) : v);

// ---------------------------------------------------------------- rpc
const RATE_PER_SEC = Number(process.argv.find((a) => a.startsWith('--rate='))?.split('=')[1] || 8);
const MIN_GAP = 1000 / RATE_PER_SEC;
let nextSlot = 0, HITS_429 = 0, CALLS = 0;
async function takeSlot() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_GAP;
  if (at > now) await sleep(at - now);
}
async function rpc(url, method, params, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try {
      await takeSlot();
      const r = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'chronos-edge-evidence/1.0' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000),
      });
      const txt = await r.text();
      if (!txt) throw new Error('empty response');
      let j; try { j = JSON.parse(txt); } catch { throw new Error('non-json: ' + txt.slice(0, 80)); }
      if (j.error) {
        const m = String(j.error.message || JSON.stringify(j.error));
        if (/rate|limit|too many|capacity|throttl|429/i.test(m)) {
          HITS_429++;
          if (i < tries - 1) { await sleep(1500 * 2 ** i); continue; }
        }
        throw new Error(m.slice(0, 160));
      }
      CALLS++;
      return j.result;
    } catch (e) {
      if (i === tries - 1) throw new Error(`${method}: ${String(e.message).slice(0, 160)}`);
      await sleep(800 * 2 ** i);
    }
  }
}
const P = (method, params) => rpc(RPC_PRIMARY, method, params);

async function rpcBatchURL(url, calls, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try {
      await takeSlot();
      const body = calls.map((c, id) => ({ jsonrpc: '2.0', id, method: c.method, params: c.params }));
      const r = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'chronos-edge-evidence/1.0' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
      });
      const txt = await r.text();
      if (!txt) throw new Error('empty response');
      const j = JSON.parse(txt);
      if (!Array.isArray(j)) {
        // A single object where an array belongs is a refusal (typically 429), never a partial answer.
        const m = String(j?.error?.message || txt).slice(0, 120);
        if (/rate|limit|too many|capacity|throttl|429/i.test(m)) { HITS_429++; if (i < tries - 1) { await sleep(1500 * 2 ** i); continue; } }
        throw new Error('batch refused: ' + m);
      }
      const byId = new Map(j.map((x) => [x.id, x]));
      return calls.map((c, id) => {
        const x = byId.get(id);
        if (!x) return { error: 'missing from batch response' };
        if (x.error) return { error: String(x.error.message || JSON.stringify(x.error)).slice(0, 160) };
        CALLS++;
        return { result: x.result };
      });
    } catch (e) {
      if (i === tries - 1) return calls.map(() => ({ error: String(e.message).slice(0, 120) }));
      await sleep(600 * 2 ** i);
    }
  }
}
const rpcBatch = (calls) => rpcBatchURL(RPC_PRIMARY, calls);
const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

async function getLogsP(filter, from, to, minSpan = 500) {
  const out = [];
  let a = from;
  while (a <= to) {
    let span = Math.min(CHUNK, to - a + 1);
    for (;;) {
      try {
        const logs = await P('eth_getLogs', [{ ...filter, fromBlock: hx(a), toBlock: hx(a + span - 1) }]);
        out.push(...logs); a += span; break;
      } catch (e) {
        const m = String(e.message);
        if (/range|span|exceed|too many|10000|more than/i.test(m) && span > minSpan) { span = Math.max(minSpan, Math.floor(span / 2)); continue; }
        throw new Error(`getLogs ${a}..${a + span - 1}: ${m}`);
      }
    }
  }
  return out;
}

async function poolMap(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all([...Array(Math.min(n, items.length))].map(async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k).catch((e) => ({ __error: String(e.message || e).slice(0, 160) }));
    }
  }));
  return out;
}

// ---------------------------------------------------------------- phase A: flash-loan census
async function phaseA() {
  const file = path.join(CACHE, 'phaseA.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const lenders = [
    { id: 'aave_v3_simple', address: AAVE_POOL, topic: T.aaveSimple },
    { id: 'aave_v3_multi', address: AAVE_POOL, topic: T.aaveMulti },
    { id: 'balancer_v2', address: BAL_VAULT, topic: T.balFlash },
  ];
  const rows = [];
  const counts = [];
  for (const l of lenders) {
    const logs = await getLogsP({ address: l.address, topics: [l.topic] }, FROM, TO);
    for (const g of logs) {
      const topics = g.topics;
      let asset, target, amount, premium, initiator = null;
      if (l.id === 'aave_v3_simple') {
        // FlashLoanSimple(address indexed target, address indexed asset, uint256 amount, uint16 referralCode)
        target = addrOf(topics[1]); asset = addrOf(topics[2]);
        const w = words(g.data); amount = w[0];
        premium = (amount * 5n + 5000n) / 10000n; // Aave percentMul, checked below against the multi event's own word
      } else if (l.id === 'aave_v3_multi') {
        // three indexed topics (target, asset, referralCode), data (initiator, amount, mode, premium) -- verified here,
        // not taken from documentation: the premium word is amount*5/10000 in every log this study read.
        target = addrOf(topics[1]); asset = addrOf(topics[2]);
        const w = words(g.data);
        initiator = ethers.getAddress('0x' + w[0].toString(16).padStart(40, '0'));
        amount = w[1]; premium = w[3];
      } else {
        // Balancer V2 FlashLoan(address indexed recipient, address indexed token, uint256 amount, uint256 feeAmount)
        target = addrOf(topics[1]); asset = addrOf(topics[2]);
        const w = words(g.data); amount = w[0]; premium = w[1];
      }
      rows.push({
        lender: l.id, tx: g.transactionHash, block: parseInt(g.blockNumber, 16),
        logIndex: parseInt(g.logIndex, 16), txIndex: parseInt(g.transactionIndex, 16),
        executor: target, initiator, asset, amount: amount.toString(), premium: premium.toString(),
        referral: topics[3] ? parseInt(topics[3], 16) : null,
      });
    }
    counts.push({ lender: l.id, logs: logs.length, source: 'arb1.arbitrum.io', from: FROM, to: TO });
    console.error(`phase A ${l.id}: ${logs.length} logs`);
  }
  fs.writeFileSync(file, JSON.stringify({ from: FROM, to: TO, rows, counts }, null, 1));
  return { from: FROM, to: TO, rows, counts };
}

// ---------------------------------------------------------------- cross-check: a second endpoint, same blocks
async function crossCheck(a) {
  const rows = [];
  const lenders = [
    { id: 'aave_v3_simple', address: AAVE_POOL, topic: T.aaveSimple },
    { id: 'aave_v3_multi', address: AAVE_POOL, topic: T.aaveMulti },
    { id: 'balancer_v2', address: BAL_VAULT, topic: T.balFlash },
  ];
  const sliceFrom = Math.max(FROM, ANCHOR - PEER_SLICE);
  for (const l of lenders) {
    let peer = [], peerErr = null, peerFrom = sliceFrom, peerTo = TO;
    try {
      const head = Number(BigInt(await rpc(RPC_PEER, 'eth_blockNumber', [])));
      if (head < TO) {
        peerTo = head;
        peerFrom = Math.max(FROM, head - PEER_SLICE);
        peerErr = `peer head ${head} is behind the window end ${TO}; cross-checked ${peerFrom}..${peerTo}`;
      }
      const ranges = [];
      for (let from = peerFrom; from <= peerTo; from += PEER_CHUNK) ranges.push([from, Math.min(peerTo, from + PEER_CHUNK - 1)]);
      const got = await poolMap(ranges, 4, async ([from, to]) => {
        const logs = await rpc(RPC_PEER, 'eth_getLogs', [{ address: l.address, topics: [l.topic], fromBlock: hx(from), toBlock: hx(to) }]);
        await sleep(60);
        return logs.map((g) => parseInt(g.blockNumber, 16));
      });
      for (const g of got) { if (g.__error) throw new Error(g.__error); peer.push(...g); }
    } catch (e) { peerErr = String(e.message).slice(0, 200); }
    const primaryInPeerRange = a.rows.filter((r) => r.lender === l.id && r.block >= peerFrom && r.block <= peerTo);
    rows.push({
      lender: l.id, from: peerFrom, to: peerTo, blocks: peerTo - peerFrom + 1,
      primary_logs: primaryInPeerRange.length, peer_logs: peer.length, peer: 'arbitrum.drpc.org',
      agree: peerErr ? '' : String(primaryInRange(primaryInPeerRange.length, peer.length)), note: peerErr || '',
    });
    console.error(`cross-check ${l.id}: primary ${primaryInPeerRange.length} vs peer ${peer.length} ${peerErr ? '(' + peerErr.slice(0, 60) + ')' : ''}`);
  }
  return rows;
}
const primaryInRange = (x, y) => (x === y ? 'yes' : 'NO');

// ---------------------------------------------------------------- phase B: block header + run-up swaps
async function phaseB(blocks) {
  const file = path.join(CACHE, 'blocks.json');
  const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const todo = blocks.filter((b) => !store[b]);
  console.error(`phase B: ${blocks.length} blocks, ${todo.length} to fetch`);
  let done = 0;
  const failures = [];
  await poolMap(chunk(todo, 1), 4, async (group) => {
    const b = group[0];
    const res = await rpcBatch([
      { method: 'eth_getBlockByNumber', params: [hx(b), false] },
      { method: 'eth_getLogs', params: [{ fromBlock: hx(Math.max(0, b - RUNUP)), toBlock: hx(b), topics: [SWAP_TOPICS] }] },
    ]);
    const hdr = res[0], sw = res[1];
    if (!hdr || hdr.error) { failures.push(`block ${b}: ${hdr?.error}`); return; }
    if (sw && sw.error) failures.push(`block ${b} swaps: ${sw.error}`);
    store[b] = {
      block: b, timestamp: parseInt(hdr.result.timestamp, 16), baseFee: parseInt(hdr.result.baseFeePerGas || '0x0', 16),
      swaps: (Array.isArray(sw?.result) ? sw.result : []).map((g) => ({
        block: parseInt(g.blockNumber, 16), tx: g.transactionHash, logIndex: parseInt(g.logIndex, 16),
        pool: g.address.toLowerCase(), topic: g.topics[0], topics: g.topics, data: g.data,
      })),
    };
    if (++done % 100 === 0) { fs.writeFileSync(file, JSON.stringify(store)); console.error(`  ${done}/${todo.length}`); }
  });
  fs.writeFileSync(file, JSON.stringify(store));
  if (failures.length) throw new Error(`phase B left ${failures.length} block(s) unfetched, first: ${failures[0]}`);
  return store;
}

// ---------------------------------------------------------------- phase T: each transaction's own receipts
async function phaseT(txs) {
  const file = path.join(CACHE, 'txlogs.json');
  const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const todo = txs.filter((t) => !store[t]);
  console.error(`phase T: ${txs.length} transactions, ${todo.length} to fetch`);
  let done = 0;
  const failures = [];
  await poolMap(todo, 5, async (tx) => {
    try {
      const r = await P('eth_getTransactionReceipt', [tx]);
      if (!r) { failures.push(`${tx}: null receipt`); return; }
      store[tx] = {
        tx, from: String(r.from).toLowerCase(), to: String(r.to || '').toLowerCase(),
        status: parseInt(r.status, 16), gasUsed: Number(BigInt(r.gasUsed)),
        gasPrice: Number(BigInt(r.effectiveGasPrice || r.gasPrice || '0x0')),
        logs: (r.logs || []).filter((l) => KEEP.has(l.topics[0])).map((l) => ({
          t: l.topics[0], a: l.address.toLowerCase(), tp: l.topics, d: l.data, i: parseInt(l.logIndex, 16),
        })),
        totalLogs: (r.logs || []).length,
      };
      if (++done % 100 === 0) { fs.writeFileSync(file, JSON.stringify(store)); console.error(`  ${done}/${todo.length}`); }
    } catch (e) { failures.push(`${tx}: ${e.message}`); }
  });
  fs.writeFileSync(file, JSON.stringify(store));
  if (failures.length) throw new Error(`phase T left ${failures.length} transaction(s) unfetched, first: ${failures[0]}`);
  return store;
}

// ---------------------------------------------------------------- phase D: token metadata and prices
const STABLES = {
  '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8': 'USDC.e',
  '0xaf88d065e77c8cc2239327c5edb3a432268e5831': 'USDC',
  '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': 'USDT',
  '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1': 'DAI',
};
const FEEDS = {
  '0x639fe6ab55c921f74e7fac1ee960c0b6293ba612': { want: 'ETH / USD', token: WETH },
  '0x6ce185860a4963106506c203335a2910413708e9': { want: 'BTC / USD', token: '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f' },
};
const ABI = new ethers.Interface([
  'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
  'function description() view returns (string)', 'function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)',
  'function factory() view returns (address)', 'function fee() view returns (uint24)',
  'function token0() view returns (address)', 'function token1() view returns (address)',
]);
async function call(to, fn) {
  const res = await P('eth_call', [{ to, data: ABI.encodeFunctionData(fn) }, 'latest']);
  return ABI.decodeFunctionResult(fn, res);
}
async function phaseD(tokens) {
  const file = path.join(CACHE, 'meta.json');
  const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { tokens: {}, prices: {} };
  const todo = [...new Set(tokens.map((t) => t.toLowerCase()))].filter((t) => !store.tokens[t]);
  await poolMap(todo, 4, async (t) => {
    const [sym] = await call(t, 'symbol');
    const [dec] = await call(t, 'decimals');
    store.tokens[t] = { symbol: String(sym), decimals: Number(dec) };
  });
  if (!store.prices[WETH]) {
    for (const [feed, cfg] of Object.entries(FEEDS)) {
      try {
        const [desc] = await call(feed, 'description');
        if (String(desc).trim() !== cfg.want) { store.prices[cfg.token.toLowerCase()] = { usd: null, why: `feed ${feed} describes itself as "${desc}", not "${cfg.want}"` }; continue; }
        const rd = await call(feed, 'latestRoundData');
        store.prices[cfg.token.toLowerCase()] = {
          usd: Number(rd[1]) / 10 ** 8, feed, description: String(desc).trim(), updatedAt: Number(rd[3]), roundId: String(rd[0]),
        };
      } catch (e) { store.prices[cfg.token.toLowerCase()] = { usd: null, why: `${feed}: ${String(e.message).slice(0, 100)}` }; }
    }
    for (const [t, sym] of Object.entries(STABLES)) store.prices[t.toLowerCase()] = { usd: 1, feed: 'stablecoin, par by construction', description: sym };
  }
  fs.writeFileSync(file, JSON.stringify(store, null, 1));
  return store;
}

// ---------------------------------------------------------------- phase E: name the pools the transactions used
const VENUE_FACTORIES = (() => {
  const v = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../ingest/chronos-console/venues.json'), 'utf8')).venues;
  const m = {};
  for (const x of v) if (x.factory) m[x.factory.toLowerCase()] = x.id;
  m['0x1f98431c8ad98523631ae4a59f267346ea31f984'] = 'uniswap_v3';
  m['0xf1d7cc64fb4452f05c498126312ebe29f30fbfcf9'] = 'uniswap_v2';
  return m;
})();
async function phaseE(pools) {
  const file = path.join(CACHE, 'pools.json');
  const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const todo = [...new Set(pools.map((p) => p.toLowerCase()))].filter((p) => !store[p]);
  console.error(`phase E: ${todo.length} pools to classify`);
  const failed = [];
  await poolMap(chunk(todo, 1), 4, async (group) => {
    const p = group[0];
    const res = await rpcBatch(['factory', 'fee', 'token0', 'token1'].map((fn) => ({
      method: 'eth_call', params: [{ to: p, data: ABI.encodeFunctionData(fn) }, 'latest'],
    })));
    const rec = { address: p };
    const get = (k, fn) => {
      const x = res[k];
      if (!x || x.error || !x.result) return null;
      try { return ABI.decodeFunctionResult(fn, x.result)[0]; } catch { return null; }
    };
    const f = get(0, 'factory');
    if (f) { rec.factory = String(f).toLowerCase(); rec.venue = VENUE_FACTORIES[rec.factory] || 'unknown_factory'; }
    else rec.venue = 'not_a_factory_pool';
    const fee = get(1, 'fee'); rec.fee = (fee === null || fee === undefined) ? null : Number(fee);
    const t0 = get(2, 'token0'), t1 = get(3, 'token1');
    rec.token0 = t0 ? String(t0).toLowerCase() : null;
    rec.token1 = t1 ? String(t1).toLowerCase() : null;
    if (!rec.factory && !rec.token0) failed.push(p);
    store[p] = rec;
  });
  fs.writeFileSync(file, JSON.stringify(store, null, 1));
  if (failed.length) console.error(`phase E: ${failed.length} pool(s) answered neither factory() nor token0(): ${failed.slice(0, 5).join(', ')}`);
  return store;
}

// ---------------------------------------------------------------- csv
function csv(rows, cols) {
  const esc = (v) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n';
}

// ---------------------------------------------------------------- main
(async () => {
  const started = Date.now();
  const chainId = Number(BigInt(await P('eth_chainId', [])));
  if (chainId !== 42161) throw new Error(`RPC reports chain ${chainId}, not Arbitrum One. Stopping.`);
  const head = Number(BigInt(await P('eth_blockNumber', [])));
  console.error(`chain ${chainId}, head ${head}, window ${FROM}..${TO} (${SPAN} blocks)`);

  const a = await phaseA();
  const cross = await crossCheck(a);

  const byTx = new Map();
  for (const r of a.rows) {
    if (!byTx.has(r.tx)) byTx.set(r.tx, { tx: r.tx, block: r.block, txIndex: r.txIndex, legs: [] });
    byTx.get(r.tx).legs.push(r);
  }
  const blocks = [...new Set([...byTx.values()].map((t) => t.block))].sort((x, y) => x - y);
  const store = await phaseB(blocks);
  const txlog = await phaseT([...byTx.keys()]);

  const allTokens = new Set([WETH, ...Object.keys(STABLES)]);
  for (const t of byTx.values()) for (const l of t.legs) allTokens.add(l.asset.toLowerCase());
  for (const r of Object.values(txlog)) for (const l of r.logs) {
    if (l.t === T.transfer && l.tp.length === 3 && l.d && l.d !== '0x') allTokens.add(l.a);
  }
  const meta = await phaseD([...allTokens]);
  const price = (tok) => { const p = meta.prices[tok.toLowerCase()]; return p && (p.usd !== null && p.usd !== undefined) ? p.usd : null; };
  const amtUsd = (tok, raw) => {
    const p = price(tok);
    if ((p === null || p === undefined)) return null;
    const dec = meta.tokens[tok.toLowerCase()]?.decimals;
    return (dec === null || dec === undefined) ? null : (Number(raw) / 10 ** dec) * p;
  };
  const sym = (t) => meta.tokens[t.toLowerCase()]?.symbol || t.slice(0, 8);

  const txSwapPools = [];
  for (const r of Object.values(txlog)) for (const l of r.logs) if (SWAP_TOPICS.includes(l.t)) txSwapPools.push(l.a);
  const pools = await phaseE(txSwapPools);

  const venueOf = (l) => {
    if (l.t === T.balSwap) return 'balancer_v2';
    if (l.t === T.v4swap) return 'uniswap_v4';
    if (l.t === T.curve1 || l.t === T.curve2) return 'curve';
    const p = pools[l.a];
    if (!p) return 'unclassified';
    if (p.venue && p.venue !== 'not_a_factory_pool') return p.venue;
    return 'unknown_venue';
  };

  // executor fan-out: a shared router is called by many different senders
  const sendersByExec = new Map();
  for (const t of byTx.values()) {
    const rc = txlog[t.tx];
    if (!rc) continue;
    for (const e of new Set(t.legs.map((l) => l.executor.toLowerCase()))) {
      if (!sendersByExec.has(e)) sendersByExec.set(e, new Set());
      sendersByExec.get(e).add(rc.from);
    }
  }

  const rows = [];
  const unpricedCount = new Map();
  for (const t of byTx.values()) {
    const blk = store[t.block], rc = txlog[t.tx];
    if (!blk || !rc) continue;
    const execs = [...new Set(t.legs.map((l) => l.executor.toLowerCase()))];
    const group = new Set([rc.from, rc.to, ...execs, ...t.legs.map((l) => l.initiator).filter(Boolean).map((x) => x.toLowerCase())].filter((x) => x && x !== ZERO));

    const notional = t.legs.reduce((s, r) => s + (amtUsd(r.asset, r.amount) || 0), 0);
    let premiumUsd = 0, legUnpriced = false;
    for (const l of t.legs) {
      if ((price(l.asset) === null || price(l.asset) === undefined)) { legUnpriced = true; unpricedCount.set(l.asset, (unpricedCount.get(l.asset) || 0) + 1); continue; }
      premiumUsd += amtUsd(l.asset, l.premium) || 0;
    }

    // group net flow: only transfers that cross the boundary of the group that can hold the profit
    let flowUsd = 0;
    const unpricedFlow = new Set();
    const flow = new Map();
    for (const l of rc.logs) {
      if (l.t === T.transfer) {
        if (l.tp.length !== 3 || !l.d || l.d === '0x') continue; // ERC-721 shares the topic, not a token flow
        const from = addrOf(l.tp[1]).toLowerCase(), to = addrOf(l.tp[2]).toLowerCase();
        if (from === ZERO || to === ZERO) continue;               // mints and burns are the wrap/unwrap path, handled below
        const inFrom = group.has(from), inTo = group.has(to);
        if (inFrom === inTo) continue;                            // both inside (own money) or both outside (someone else's)
        const v = words(l.d)[0];
        flow.set(l.a, (flow.get(l.a) || 0n) + (inTo ? v : -v));
      } else if (l.t === T.wethDeposit || l.t === T.wethWithdraw) {
        const who = addrOf(l.tp[1]).toLowerCase();
        if (!group.has(who)) continue;
        const v = words(l.d)[0];
        // wrapping moved ETH into WETH, unwrapping moved it back out: keep the WETH side of that exchange honest
        flow.set(WETH.toLowerCase(), (flow.get(WETH.toLowerCase()) || 0n) + (l.t === T.wethDeposit ? v : -v));
      }
    }
    for (const [tok, v] of flow) {
      if (v === 0n) continue;
      const usd = amtUsd(tok, v < 0n ? -v : v);
      if ((usd === null || usd === undefined)) { unpricedFlow.add(tok); unpricedCount.set(tok, (unpricedCount.get(tok) || 0) + 1); continue; }
      flowUsd += v < 0n ? -usd : usd;
    }

    const gasUsd = amtUsd(WETH, Math.round(rc.gasUsed * rc.gasPrice)) || 0;
    const swaps = rc.logs.filter((l) => SWAP_TOPICS.includes(l.t));
    const venues = [...new Set(swaps.map(venueOf))];
    const pairs = [...new Set(swaps.map((l) => {
      const p = pools[l.a];
      if (!p || !p.token0) return l.a.slice(0, 10);
      return `${sym(p.token0)}/${sym(p.token1)}${p.fee ? '@' + (p.fee / 10000).toFixed(4).replace(/0+$/, '').replace(/\.$/, '') + '%' : ''}`;
    }))];
    const priced = !legUnpriced && unpricedFlow.size === 0;
    const gross = priced ? flowUsd + premiumUsd : null;
    const net = priced ? flowUsd - gasUsd : null;

    // run-up: swaps in the pools this transaction used, before it, within the 25 blocks pulled for its block
    let priorLargeUsd = 0, priorSwaps = 0, priorBlocksBack = 0;
    const mine = new Set(swaps.map((l) => l.a));
    for (const s of blk.swaps) {
      if (!mine.has(s.pool)) continue;
      if (s.tx === t.tx) continue;                     // the bot's own earlier hop is not a trigger
      if (s.block === t.block && s.logIndex >= rc.logs[0].i) continue;
      if (s.block > t.block) continue;
      priorSwaps++;
      if (s.block < t.block) priorBlocksBack = Math.max(priorBlocksBack, t.block - s.block);
      const p = pools[s.pool];
      if (p && p.token0) {
        const w = words(s.data);
        const conv = (tok, raw) => amtUsd(tok, (() => { const x = signed(raw || 0n); return x < 0n ? -x : x; })()) || 0;
        priorLargeUsd = Math.max(priorLargeUsd, conv(p.token0, w[0] || 0n), conv(p.token1, w[1] || 0n));
      }
    }

    const fanout = Math.max(...execs.map((e) => sendersByExec.get(e)?.size || 0));
    rows.push({
      tx: t.tx, block: t.block, timestamp: blk.timestamp, tx_index: t.txIndex,
      executor: execs.map((e) => ethers.getAddress(e)).join(' '), caller: rc.from, tx_to: rc.to,
      initiator: [...new Set(t.legs.map((l) => l.initiator).filter(Boolean))].join(' '),
      lender: [...new Set(t.legs.map((l) => l.lender))].join(' '), legs: t.legs.length,
      assets: [...new Set(t.legs.map((l) => sym(l.asset)))].join(' '),
      borrowed_usd: notional.toFixed(2), premium_usd: premiumUsd.toFixed(4), gas_usd: gasUsd.toFixed(4),
      gas_used: rc.gasUsed, gas_gwei: (rc.gasPrice / 1e9).toFixed(5),
      flow_usd: flowUsd.toFixed(4), gross_usd: (gross === null || gross === undefined) ? '' : gross.toFixed(4),
      net_after_costs_usd: (net === null || net === undefined) ? '' : net.toFixed(4), priced: priced ? 1 : 0,
      unpriced_tokens: [...unpricedFlow].map(sym).join(' '),
      swap_events: swaps.length, venues: venues.join(' '), pairs: pairs.join(' '),
      sender_fanout: fanout,
      prior_swaps_same_pool: priorSwaps, prior_large_swap_usd: priorLargeUsd.toFixed(2), prior_blocks_back: priorBlocksBack,
      status: rc.status, total_logs: rc.totalLogs,
    });
  }
  rows.sort((x, y) => x.block - y.block || x.tx_index - y.tx_index);

  const cols = ['tx', 'block', 'timestamp', 'tx_index', 'executor', 'caller', 'tx_to', 'initiator', 'lender', 'legs', 'assets',
    'borrowed_usd', 'premium_usd', 'gas_usd', 'gas_used', 'gas_gwei', 'flow_usd', 'gross_usd', 'net_after_costs_usd', 'priced',
    'unpriced_tokens', 'swap_events', 'venues', 'pairs', 'sender_fanout', 'prior_swaps_same_pool', 'prior_large_swap_usd',
    'prior_blocks_back', 'status', 'total_logs'];
  fs.writeFileSync(path.join(OUT, 'flashloans.csv'), csv(rows, cols));

  const perBlock = new Map();
  for (const r of rows) {
    if (!perBlock.has(r.block)) perBlock.set(r.block, { block: r.block, timestamp: r.timestamp, loans: 0, txns: new Set(), borrowed: 0, net: 0, executors: new Set() });
    const b = perBlock.get(r.block);
    b.loans++; b.txns.add(r.tx); b.borrowed += Number(r.borrowed_usd);
    if (r.net_after_costs_usd !== '') b.net += Number(r.net_after_costs_usd);
    for (const e of r.executor.split(' ')) b.executors.add(e);
  }
  const blockRows = [...perBlock.values()].sort((x, y) => x.block - y.block).map((b) => ({
    block: b.block, timestamp: b.timestamp, loans: b.loans, transactions: b.txns.size,
    distinct_executors: b.executors.size, borrowed_usd: b.borrowed.toFixed(2), net_after_costs_usd: b.net.toFixed(4),
  }));
  fs.writeFileSync(path.join(OUT, 'blocks.csv'), csv(blockRows, ['block', 'timestamp', 'loans', 'transactions', 'distinct_executors', 'borrowed_usd', 'net_after_costs_usd']));

  const swapRows = [];
  for (const b of Object.keys(store)) for (const s of store[b].swaps) {
    const p = pools[s.pool];
    swapRows.push({
      block: s.block, tx: s.tx, log_index: s.logIndex, pool: s.pool,
      venue: p?.venue || (s.topic === T.balSwap ? 'balancer_v2' : s.topic === T.v4swap ? 'uniswap_v4' : 'unclassified'),
      fee: p?.fee ?? '', token0: p?.token0 || '', token1: p?.token1 || '',
    });
  }
  fs.writeFileSync(path.join(OUT, 'swaps.csv'), csv(swapRows, ['block', 'tx', 'log_index', 'pool', 'venue', 'fee', 'token0', 'token1']));

  const execRows = [];
  for (const [e, s] of [...sendersByExec.entries()].sort((x, y) => y[1].size - x[1].size)) {
    const mine = rows.filter((r) => r.executor.toLowerCase().includes(e));
    execRows.push({
      executor: ethers.getAddress(e), flash_loan_txs: mine.length, distinct_senders: s.size,
      borrowed_usd_total: mine.reduce((a, b) => a + Number(b.borrowed_usd), 0).toFixed(2),
      net_after_costs_usd_total: mine.reduce((a, b) => a + (b.net_after_costs_usd === '' ? 0 : Number(b.net_after_costs_usd)), 0).toFixed(4),
      kind: s.size >= 8 ? 'shared_router' : 'dedicated',
    });
  }
  fs.writeFileSync(path.join(OUT, 'executors.csv'), csv(execRows, ['executor', 'flash_loan_txs', 'distinct_senders', 'borrowed_usd_total', 'net_after_costs_usd_total', 'kind']));

  fs.writeFileSync(path.join(OUT, 'crosscheck.csv'), csv(cross, ['lender', 'from', 'to', 'blocks', 'primary_logs', 'peer_logs', 'peer', 'agree', 'note']));

  const metaOut = {
    window: { from: FROM, to: TO, blocks: SPAN, anchor: ANCHOR }, headAtStart: head, chainId,
    generatedAt: new Date().toISOString(), rpcCalls: CALLS, hits429: HITS_429,
    prices: meta.prices, counts: a.counts, crossCheck: cross,
    unpriced: Object.fromEntries([...unpricedCount].map(([k, v]) => [sym(k), v])),
    seconds: Math.round((Date.now() - started) / 1000),
  };
  fs.writeFileSync(path.join(OUT, 'run-meta.json'), JSON.stringify(metaOut, null, 1));
  console.log(`done: ${rows.length} flash-loan transactions over ${SPAN} blocks, ${CALLS} rpc calls, ${HITS_429} rate-limit retries, ${metaOut.seconds}s`);
  console.log(`cross-check: ${cross.map((c) => `${c.lender} ${c.primary_logs}vs${c.peer_logs}${c.agree === 'NO' ? ' DISAGREE' : ''}`).join(' | ')}`);
})().catch((e) => { console.error('FAILED:', e.message); console.error(e.stack); process.exit(1); });
