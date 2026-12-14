'use strict';
// chronos liquidations (2.9.18): Aave V3 liquidations read through Etherscan API V2, measured, gated. Etherscan is
// played by fakeEtherscan (logs, eth_call, head; it can refuse a chain the way the free plan refuses Base); its real
// counterpart is api.etherscan.io with your key on Arbitrum One and Base. A Base node is played by fakeBaseNode (chain
// id, logs with a range limit, a range that times out, a rate limit, receipts with the L1 fee, blocks); its real
// counterpart is your BASE_RPC_URL or https://mainnet.base.org. Both are checked by chronos verify-real
// (aave-liquidation-sources: each pool answers with Aave's addresses provider through the source that is used).
const test = require('node:test');
const assert = require('node:assert');
const { ethers } = require('ethers');
const L = require('../lib/liquidations.cjs');

const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', WETH = L.CHAINS.arbitrum.weth;
const PROV = L.CHAINS.arbitrum.provider, ORACLE = '0x' + '22'.repeat(20);
const IF = new ethers.Interface(['function ADDRESSES_PROVIDER() view returns (address)', 'function getPriceOracle() view returns (address)', 'function getAssetPrice(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)']);
const t32 = (a) => ethers.zeroPadValue(a, 32);
function liqLog({ tx, debt = 1000n * 10n ** 6n, seized = 525n * 10n ** 15n, liquidator = '0x' + 'aa'.repeat(20), gasUsed = 900000, gasPrice = 10000000 }) {
  // repaid 1,000 USDC, took 0.525 WETH ($1,050 at $2,000): a 5% bonus, $50 gross
  return { address: L.CHAINS.arbitrum.pool, topics: [L.TOPIC, t32(WETH), t32(USDC), t32('0x' + 'bb'.repeat(20))], data: ethers.AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256', 'address', 'bool'], [debt, seized, liquidator, false]),
    blockNumber: '0x64', timeStamp: '0x6745a000', gasPrice: '0x' + gasPrice.toString(16), gasUsed: '0x' + gasUsed.toString(16), transactionHash: tx };
}
const REFUSAL = 'Free API access is not supported for this chain. Please upgrade your api plan for full chain coverage. https://etherscan.io/apis';
function fakeEtherscan({ liqs, atlasTx = [], big = false, refuse = [], down = [] }) {
  const seen = [];
  const f = (url) => { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    const q = Object.fromEntries(new URL(url).searchParams); seen.push(q);
    if (refuse.includes(Number(q.chainid))) return { ok: true, status: 200, json: () => (Promise.resolve({ status: '0', message: 'NOTOK', result: REFUSAL })) }; // what the free plan answers on Base
    if (down.includes(Number(q.chainid))) return { ok: false, status: 503, json: () => (Promise.resolve({})) };
    const ok = (result) => ({ ok: true, status: 200, json: () => (Promise.resolve(q.module === 'proxy' ? { jsonrpc: '2.0', id: 1, result } : { status: result.length ? '1' : '0', message: result.length ? 'OK' : 'No records found', result })) });
    if (q.module === 'proxy' && q.action === 'eth_blockNumber') return ok('0x' + (10_000_000).toString(16));
    if (q.module === 'proxy' && q.action === 'eth_call') {
      const fn = IF.parseTransaction({ data: q.data }).name; const to = q.to.toLowerCase();
      if (fn === 'ADDRESSES_PROVIDER') return ok(IF.encodeFunctionResult(fn, [PROV]));
      if (fn === 'getPriceOracle') return ok(IF.encodeFunctionResult(fn, [ORACLE]));
      if (fn === 'getAssetPrice') { const a = IF.parseTransaction({ data: q.data }).args[0].toLowerCase(); return ok(IF.encodeFunctionResult(fn, [a === USDC.toLowerCase() ? 100000000n : 200000000000n])); }
      if (fn === 'decimals') return ok(IF.encodeFunctionResult(fn, [to === USDC.toLowerCase() ? 6 : 18]));
      if (fn === 'symbol') return ok(IF.encodeFunctionResult(fn, [to === USDC.toLowerCase() ? 'USDC' : 'WETH']));
    }
    if (q.module === 'logs') {
      if (q.address.toLowerCase() === L.ATLAS.toLowerCase()) return ok(atlasTx.map((h) => ({ transactionHash: h })));
      const span = Number(q.toBlock) - Number(q.fromBlock);
      if (big && span > 1000) return ok(Array.from({ length: 1000 }, () => liqs[0])); // a full page: the range must be split
      return ok(liqs.filter(() => true));
    }
    return { ok: false, status: 400, json: () => (Promise.resolve({})) };
  })()); }); };
  f.seen = seen; return f;
}

test('liquidations: bonus, gas and kept from each LiquidationCall, the auction share, winners and the build gates', async () => {
  const liqs = [liqLog({ tx: '0x' + '01'.repeat(32) }), liqLog({ tx: '0x' + '02'.repeat(32), liquidator: '0x' + 'cc'.repeat(20) })];
  const f = fakeEtherscan({ liqs, atlasTx: ['0x' + '01'.repeat(32)] });
  const r = await L.run({ key: 'K'.repeat(34), days: 1, chains: ['arbitrum'], fetchImpl: f, gapMs: 0 });
  const c = r.chains[0]; const e = c.events[0];
  assert.ok(Math.abs(e.debtUsd - 1000) < 1e-6 && Math.abs(e.collUsd - 1050) < 1e-6 && Math.abs(e.grossUsd - 50) < 1e-6, 'repaid $1,000, seized $1,050: $50 gross');
  assert.ok(Math.abs(e.bonusPct - 5) < 1e-9); assert.ok(Math.abs(e.gasUsd - 0.018) < 1e-9, '900k gas × 0.01 gwei × $2,000'); assert.ok(Math.abs(e.keptUsd - 49.982) < 1e-9);
  assert.deepStrictEqual(c.events.map((x) => x.viaAtlas), [true, false], 'the first went through the SVR auction');
  assert.strictEqual(c.summary.winners, 2); assert.strictEqual(c.summary.viaAuctionPct, 50);
  assert.ok(f.seen.every((q) => q.chainid === '42161'), 'Arbitrum One through Etherscan V2'); assert.ok(f.seen.every((q) => q.module !== 'proxy' || q.action !== 'eth_sendRawTransaction'), 'nothing is ever sent');
  const g = r.verdict.gates; assert.strictEqual(g[0].pass, true, 'kept $49.98 > $1 (outside the auction)'); assert.strictEqual(g[1].pass, false, '2 winners < 10'); assert.strictEqual(r.verdict.build, false);
});

test('a range that fills a page is split until every log is read; no key = refused before any call', async () => {
  const liqs = [liqLog({ tx: '0x' + '03'.repeat(32) })];
  const f = fakeEtherscan({ liqs, big: true });
  await L.measureChain(new L.EtherscanV2('K'.repeat(34), 42161, { fetchImpl: f, gapMs: 0 }), L.CHAINS.arbitrum, 0.01, () => {});
  const logCalls = f.seen.filter((q) => q.module === 'logs' && q.address.toLowerCase() === L.CHAINS.arbitrum.pool.toLowerCase());
  assert.ok(logCalls.length > 3, 'split into smaller ranges'); assert.ok(logCalls.every((q) => Number(q.toBlock) >= Number(q.fromBlock)));
  await assert.rejects(L.run({ key: '', fetchImpl: f }), /no ETHERSCAN_API_KEY/);
});

// ── Base without a paid Etherscan plan ───────────────────────────────────────────────────────────────────────────
const BASE = L.CHAINS.base, HEAD = 10_000_000;
const AT = (b) => 1_700_000_000 + (b - HEAD) * 2; // 2-second blocks
function callAnswer(to, data, provider) {
  const tx = IF.parseTransaction({ data }); const fn = tx.name; to = to.toLowerCase();
  if (fn === 'ADDRESSES_PROVIDER') return IF.encodeFunctionResult(fn, [provider]);
  if (fn === 'getPriceOracle') return IF.encodeFunctionResult(fn, [ORACLE]);
  if (fn === 'getAssetPrice') return IF.encodeFunctionResult(fn, [tx.args[0].toLowerCase() === USDC.toLowerCase() ? 100000000n : 200000000000n]);
  if (fn === 'decimals') return IF.encodeFunctionResult(fn, [to === USDC.toLowerCase() ? 6 : 18]);
  if (fn === 'symbol') return IF.encodeFunctionResult(fn, [to === USDC.toLowerCase() ? 'USDC' : 'WETH']);
  throw new Error('unexpected call ' + fn);
}
function baseLiq(tx, block) {
  return { address: BASE.pool, topics: [L.TOPIC, t32(BASE.weth), t32(USDC), t32('0x' + 'bb'.repeat(20))], data: ethers.AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256', 'address', 'bool'], [1000n * 10n ** 6n, 525n * 10n ** 15n, '0x' + 'aa'.repeat(20), false]), blockNumber: '0x' + block.toString(16), transactionHash: tx, logIndex: '0x0' };
}
/** a Base JSON-RPC node: refuses eth_getLogs over `limit` blocks, can hang over `hangOver` blocks, rate-limits the first `rate` calls */
function fakeBaseNode({ liqs = [], atlasTx = [], limit = 500, hangOver = Infinity, rate = 0, chainId = 8453, provider = BASE.provider, l1Fee = 10n ** 13n }) {
  const seen = []; let n = 0;
  const f = (url, init) => { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    const q = JSON.parse(init.body); seen.push(q); n++;
    const res = (o, status = 200) => ({ ok: status === 200, status, json: () => (Promise.resolve({ jsonrpc: '2.0', id: q.id, ...o })) });
    if (n <= rate) return res({ error: { code: -32016, message: 'over rate limit' } }, 429);
    const [a] = q.params || [];
    switch (q.method) {
      case 'eth_chainId': return res({ result: '0x' + chainId.toString(16) });
      case 'eth_blockNumber': return res({ result: '0x' + HEAD.toString(16) });
      case 'eth_call': return res({ result: callAnswer(a.to, a.data, provider) });
      case 'eth_getLogs': {
        const from = Number(BigInt(a.fromBlock)), to = Number(BigInt(a.toBlock)); const span = to - from + 1;
        if (span > hangOver) return new Promise((_, rej) => { init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))); });
        if (span > limit) return res({ error: { code: -32000, message: `block range too large: max ${limit} blocks` } });
        return res({ result: liqs.filter((l) => l.address.toLowerCase() === a.address.toLowerCase() && Number(BigInt(l.blockNumber)) >= from && Number(BigInt(l.blockNumber)) <= to) });
      }
      case 'eth_getTransactionReceipt': {
        const l = liqs.find((x) => x.transactionHash === a); if (!l) return res({ result: null });
        return res({ result: { transactionHash: a, gasUsed: '0x' + (900000).toString(16), effectiveGasPrice: '0x' + (10000000).toString(16), l1Fee: '0x' + l1Fee.toString(16), logs: [l, ...(atlasTx.includes(a) ? [{ address: L.ATLAS }] : [])] } });
      }
      case 'eth_getBlockByNumber': return res({ result: { number: a, timestamp: '0x' + AT(Number(BigInt(a))).toString(16) } });
      default: return res({ error: { code: -32601, message: 'method not found: ' + q.method } });
    }
  })()); }); };
  f.seen = seen; return f;
}
/** sends Etherscan urls to one stand-in and everything else (the Base node) to the other */
const route = (es, node) => (url, init) => (String(url).startsWith('https://api.etherscan.io/') ? es(url, init) : node(url, init));
const fast = { gapMs: 0, backoffMs: 0, timeoutMs: 60 };

test('Etherscan\'s plan refusal is its own outcome, not a generic failure', async () => {
  const es = new L.EtherscanV2('K'.repeat(34), 8453, { fetchImpl: fakeEtherscan({ liqs: [], refuse: [8453] }), gapMs: 0 });
  const e = await es.call(BASE.pool, '0x0542975c').then(() => null, (x) => x);
  assert.ok(e instanceof L.EtherscanPlanError && e.code === 'ETHERSCAN_PLAN' && L.isPlanRefusal(e), 'eth_call (proxy) refusal recognised');
  const e2 = await es.logs(BASE.pool, L.TOPIC, 1, 2).then(() => null, (x) => x);
  assert.ok(L.isPlanRefusal(e2), 'getLogs refusal recognised');
  const other = await new L.EtherscanV2('K'.repeat(34), 42161, { fetchImpl: fakeEtherscan({ liqs: [], down: [42161] }), gapMs: 0 }).head().then(() => null, (x) => x);
  assert.ok(other && !L.isPlanRefusal(other), 'an HTTP failure is not a plan refusal');
});

test('Base is measured from its node when Etherscan refuses it: ranges of at most 2,000 blocks, a refused range halves, no gap, receipts give gas with the L1 fee and the auction, blocks the time', async () => {
  const liqs = [baseLiq('0x' + 'b1'.repeat(32), HEAD - 4000), baseLiq('0x' + 'b2'.repeat(32), HEAD - 1), baseLiq('0x' + 'b3'.repeat(32), HEAD)];
  const node = fakeBaseNode({ liqs, atlasTx: ['0x' + 'b2'.repeat(32)], limit: 500 }); const es = fakeEtherscan({ liqs: [], refuse: [8453] });
  const r = await L.run({ key: 'K'.repeat(34), days: 0.1, chains: ['base'], fetchImpl: route(es, node), gapMs: 0, rpcOpts: fast });
  const c = r.chains[0];
  assert.ok(!c.error, c.error); assert.strictEqual(c.etherscanRefused, true); assert.match(c.source, /public node \(mainnet\.base\.org\)/);
  assert.strictEqual(c.events.length, 3, 'every liquidation, including the newest block');
  const gl = node.seen.filter((q) => q.method === 'eth_getLogs').map((q) => [Number(BigInt(q.params[0].fromBlock)), Number(BigInt(q.params[0].toBlock))]);
  assert.ok(gl.every(([a, b]) => b - a + 1 <= 2000), 'never more than 2,000 blocks a request');
  assert.deepStrictEqual(gl.slice(0, 3).map(([a, b]) => b - a + 1), [2000, 1000, 500], 'refused: 2,000 → 1,000 → 500');
  const ok = gl.filter(([a, b]) => b - a + 1 <= 500); assert.strictEqual(ok[0][0], c.from); assert.strictEqual(ok[ok.length - 1][1], HEAD);
  for (let i = 1; i < ok.length; i++) assert.strictEqual(ok[i][0], ok[i - 1][1] + 1, 'contiguous: no block skipped or read twice');
  assert.strictEqual(c.rangeBlocks, 500); assert.strictEqual(c.rangeShrinks, 2);
  const e = c.events.find((x) => x.tx === '0x' + 'b2'.repeat(32));
  assert.ok(Math.abs(e.gasUsd - 0.038) < 1e-9, '900k gas × 0.01 gwei + 0.00001 ETH L1 fee, × $2,000'); assert.ok(Math.abs(e.grossUsd - 50) < 1e-6);
  assert.strictEqual(e.at, AT(HEAD - 1) * 1000, 'the time is the block\'s'); assert.deepStrictEqual(c.events.map((x) => x.viaAtlas), [false, true, false], 'auction from the receipt');
  assert.ok(node.seen.every((q) => !/send|sign/i.test(q.method)), 'nothing is ever sent'); assert.ok(node.seen.some((q) => q.method === 'eth_chainId'), 'the node is checked to be Base');
});

test('a range that times out halves too; a rate limit is waited out, not shrunk; BASE_RPC_URL is used first and must be Base', async () => {
  const liqs = [baseLiq('0x' + 'c1'.repeat(32), HEAD - 10)];
  const hang = fakeBaseNode({ liqs, hangOver: 1000, limit: 5000 });
  const src = new L.RpcLogs('https://mainnet.base.org', 8453, { fetchImpl: hang, ...fast });
  const got = await src.logs(BASE.pool, L.TOPIC, HEAD - 2999, HEAD);
  assert.strictEqual(got.length, 1); assert.strictEqual(src.range, 1000, 'timed out at 2,000: 1,000 a request');
  const limited = fakeBaseNode({ liqs, rate: 2, limit: 5000 });
  const s2 = new L.RpcLogs('https://mainnet.base.org', 8453, { fetchImpl: limited, ...fast });
  assert.strictEqual((await s2.logs(BASE.pool, L.TOPIC, HEAD - 100, HEAD)).length, 1); assert.strictEqual(s2.range, 2000, 'a rate limit does not shrink the range'); assert.strictEqual(s2.shrinks, 0);
  const stuck = new L.RpcLogs('https://mainnet.base.org', 8453, { fetchImpl: fakeBaseNode({ rate: 99 }), ...fast, retries: 2 });
  await assert.rejects(stuck.head(), /rate-limited .* after 3 tries/);
  const tiny = new L.RpcLogs('https://mainnet.base.org', 8453, { fetchImpl: fakeBaseNode({ limit: 0 }), ...fast });
  await assert.rejects(tiny.logs(BASE.pool, L.TOPIC, HEAD - 10, HEAD), /block range too large/, 'refused even at 1 block: an error, not a loop');
  // your own Base node: used first, never Etherscan or the public node
  const own = fakeBaseNode({ liqs }); const es = fakeEtherscan({ liqs: [] });
  const r = await L.run({ key: 'K'.repeat(34), days: 0.01, chains: ['base'], fetchImpl: route(es, own), gapMs: 0, rpcUrls: { base: 'https://base.example.org/k/SECRET' }, rpcOpts: fast });
  assert.ok(!r.chains[0].error, r.chains[0].error); assert.match(r.chains[0].source, /your BASE_RPC_URL \(base\.example\.org\)/); assert.ok(!/SECRET/.test(JSON.stringify(r)), 'the url path (a key) is not repeated');
  assert.strictEqual(es.seen.length, 0, 'Etherscan not asked');
  const wrong = await L.run({ key: 'K'.repeat(34), days: 0.01, chains: ['base'], fetchImpl: route(es, fakeBaseNode({ chainId: 42161 })), gapMs: 0, rpcUrls: { base: 'https://arb.example.org' }, rpcOpts: fast });
  assert.match(wrong.chains[0].error, /answers as chain 42161, not 8453/); assert.match(wrong.chains[0].fix, /BASE_RPC_URL/);
});

test('a wrong pool address stops the measurement; Base unreachable on both paths is reported with its fix while Arbitrum is still measured', async () => {
  const es = fakeEtherscan({ liqs: [liqLog({ tx: '0x' + '05'.repeat(32) })], refuse: [8453] });
  const bad = await L.run({ key: 'K'.repeat(34), days: 0.01, chains: ['base'], fetchImpl: route(es, fakeBaseNode({ provider: '0x' + '99'.repeat(20) })), gapMs: 0, rpcOpts: fast });
  assert.match(bad.chains[0].error, /wrong pool address/); assert.strictEqual(bad.chains[0].fix, null);
  const down = () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { throw new Error('getaddrinfo ENOTFOUND mainnet.base.org'); })()); }); };
  const r = await L.run({ key: 'K'.repeat(34), days: 1, chains: ['arbitrum', 'base'], fetchImpl: route(es, down), gapMs: 0, rpcOpts: fast });
  assert.ok(!r.chains[0].error, 'Arbitrum measured'); assert.strictEqual(r.chains[0].events.length, 1);
  const b = r.chains[1]; assert.strictEqual(b.etherscanRefused, true); assert.match(b.error, /free plan does not cover Base · Base's public node \(mainnet\.base\.org\): not reachable/); assert.strictEqual(b.fix, L.BASE_FIX);
  assert.ok(!/public node \(mainnet\.base\.org\): Base's public node/.test(b.error), 'the source is named once');
  assert.strictEqual(r.verdict.all.events, 1, 'the verdict uses what was measured');
  // no Etherscan key at all: Base alone still runs from its node; Arbitrum still needs the key
  const nk = await L.run({ key: '', days: 0.01, chains: ['base'], fetchImpl: route(es, fakeBaseNode({})), gapMs: 0, rpcOpts: fast });
  assert.ok(!nk.chains[0].error, nk.chains[0].error);
});

test('verify-real aave-liquidation-sources: Arbitrum through Etherscan decides; Base passes through its node, is "not run" with its fix when unreachable (never a pass), fails on a wrong pool', async () => {
  const RC = require('../lib/realcheck.cjs'); const chk = RC.CHECKS['aave-liquidation-sources'];
  const x = (fetchImpl, env = {}) => ({ get: (k) => ({ ETHERSCAN_API_KEY: 'K'.repeat(34), ...env })[k], fetchImpl, rpcOpts: fast });
  const es = fakeEtherscan({ liqs: [], refuse: [8453] });
  let r = await chk.run(x(route(es, fakeBaseNode({}))));
  assert.strictEqual(r.status, RC.PASS); assert.deepStrictEqual(r.parts, [{ chain: 'Arbitrum One', status: 'pass' }, { chain: 'Base', status: 'pass' }]);
  assert.match(r.detail, /Base pool answers \(provider 0xe20fCB…\) through Base's public node \(mainnet\.base\.org\) \(Etherscan's free plan refuses Base\)/);
  r = await chk.run(x(route(es, () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { throw new Error('ENOTFOUND'); })()); }); })));
  assert.strictEqual(r.status, RC.PASS, 'Arbitrum passed: the check rests on it'); assert.deepStrictEqual(r.parts.map((p) => p.status), ['pass', 'not run'], 'Base is not counted as a pass');
  assert.match(r.detail, /Base: not run \(Etherscan: free plan does not cover Base/); assert.match(r.detail, /fix: chronos set BASE_RPC_URL .*upgrade your Etherscan plan/);
  r = await chk.run(x(route(fakeEtherscan({ liqs: [], refuse: [8453], down: [42161] }), fakeBaseNode({}))));
  assert.strictEqual(r.status, RC.FAIL, 'Arbitrum not reached: fail'); assert.deepStrictEqual(r.parts.map((p) => p.status), ['fail', 'pass']);
  r = await chk.run(x(route(es, fakeBaseNode({ provider: '0x' + '99'.repeat(20) }))));
  assert.strictEqual(r.status, RC.FAIL); assert.match(r.detail, /wrong pool address/);
  r = await chk.run(x(route(fakeEtherscan({ liqs: [] }), fakeBaseNode({ chainId: 1 })), { BASE_RPC_URL: 'https://base.example.org' }));
  assert.deepStrictEqual(r.parts.map((p) => p.status), ['pass', 'not run'], 'your BASE_RPC_URL answering as another chain: not run, with the fix'); assert.match(r.detail, /answers as chain 1, not 8453/);
  r = await chk.run({ get: () => '' }); assert.strictEqual(r.status, RC.SKIP);
});
