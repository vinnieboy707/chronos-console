// PURPOSE: Liquidations.test module or file in chronos-console.
'use strict';
// chronos liquidations (2.9.18): Aave V3 liquidations read through Etherscan API V2 where its free plan covers the chain,
// and through the chain's own endpoints when it does not — your node first, then the keyless endpoints measured on
// 2026-12-05 (lib/networks.cjs PUBLIC_RPCS; POLICIES §27). Etherscan is played by fakeEtherscan; the nodes by fakeRpc.
// Their real counterparts are api.etherscan.io and those endpoints, checked by chronos verify-real
// (aave-liquidation-sources, public-fallbacks).
const test = require('node:test');
const assert = require('node:assert');
const { ethers } = require('ethers');
const L = require('../lib/liquidations.cjs');

const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', WETH = L.CHAINS.arbitrum.weth;
const PROV = '0x' + '11'.repeat(20), ORACLE = '0x' + '22'.repeat(20);
const IF = new ethers.Interface(['function ADDRESSES_PROVIDER() view returns (address)', 'function getPriceOracle() view returns (address)', 'function getAssetPrice(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)']);
const t32 = (a) => ethers.zeroPadValue(a, 32);
function liqLog({ tx, debt = 1000n * 10n ** 6n, seized = 525n * 10n ** 15n, liquidator = '0x' + 'aa'.repeat(20), gasUsed = 900000, gasPrice = 10000000 }) {
  // repaid 1,000 USDC, took 0.525 WETH ($1,050 at $2,000): a 5% bonus, $50 gross
  return { address: L.CHAINS.arbitrum.pool, topics: [L.TOPIC, t32(WETH), t32(USDC), t32('0x' + 'bb'.repeat(20))], data: ethers.AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256', 'address', 'bool'], [debt, seized, liquidator, false]),
    blockNumber: '0x64', timeStamp: '0x6745a000', gasPrice: '0x' + gasPrice.toString(16), gasUsed: '0x' + gasUsed.toString(16), transactionHash: tx };
}
function fakeEtherscan({ liqs, atlasTx = [], big = false }) {
  const seen = [];
  const f = async (url) => {
    const q = Object.fromEntries(new URL(url).searchParams); seen.push(q);
    const ok = (result) => ({ ok: true, status: 200, json: async () => (q.module === 'proxy' ? { jsonrpc: '2.0', id: 1, result } : { status: result.length ? '1' : '0', message: result.length ? 'OK' : 'No records found', result }) });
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
    return { ok: false, status: 400, json: async () => ({}) };
  };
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
  const _c = await L.measureChain(new L.EtherscanV2('K'.repeat(34), 42161, { fetchImpl: f, gapMs: 0 }), L.CHAINS.arbitrum, 0.01, () => {});
  const logCalls = f.seen.filter((q) => q.module === 'logs' && q.address.toLowerCase() === L.CHAINS.arbitrum.pool.toLowerCase());
  assert.ok(logCalls.length > 3, 'split into smaller ranges'); assert.ok(logCalls.every((q) => Number(q.toBlock) >= Number(q.fromBlock)));
  // No key is no longer a dead end for Arbitrum: its measured endpoints carry the read (below). A chain with neither a
  // key nor an endpoint is still refused before any call, and names what to set.
  assert.throws(() => L.transportFor({ id: 999, name: 'Nowhere', rpc: 'NOWHERE_RPC_URL', etherscanFree: false }, { get: () => undefined }), /no endpoint for Nowhere: set NOWHERE_RPC_URL/);
});

// Base is not covered by Etherscan's free plan ("Free API access is not supported for this chain", refused 2026-12-05),
// so the same measurement runs over Base's own node: head, eth_getLogs in ranges the node accepts, eth_call, and the
// block and the receipt filling the time and gas Etherscan would have carried. No key, and nothing is ever sent.
function fakeRpc({ liqs }) {
  const seen = [];
  const f = async (url, opts) => {
    const body = JSON.parse(opts.body); const m = body.method; const p = body.params || []; seen.push({ url, method: m, params: p });
    const ok = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) });
    const within = (l) => { const a = BigInt(p[0].fromBlock), b = BigInt(p[0].toBlock), n = BigInt(l.blockNumber); return n >= a && n <= b; };
    if (m === 'eth_blockNumber') return ok('0x' + (1000).toString(16));
    if (m === 'eth_call') {
      const fn = IF.parseTransaction({ data: p[0].data }).name; const to = p[0].to.toLowerCase();
      if (fn === 'ADDRESSES_PROVIDER') return ok(IF.encodeFunctionResult(fn, [PROV]));
      if (fn === 'getPriceOracle') return ok(IF.encodeFunctionResult(fn, [ORACLE]));
      if (fn === 'getAssetPrice') { const a = IF.parseTransaction({ data: p[0].data }).args[0].toLowerCase(); return ok(IF.encodeFunctionResult(fn, [a === USDC.toLowerCase() ? 100000000n : 200000000000n])); }
      if (fn === 'decimals') return ok(IF.encodeFunctionResult(fn, [to === USDC.toLowerCase() ? 6 : 18]));
      if (fn === 'symbol') return ok(IF.encodeFunctionResult(fn, [to === USDC.toLowerCase() ? 'USDC' : 'WETH']));
    }
    if (m === 'eth_getLogs') {
      if (String(p[0].address).toLowerCase() === L.ATLAS.toLowerCase()) return ok([]);
      return ok(liqs.filter(within));
    }
    if (m === 'eth_getBlockByNumber') return ok({ number: p[0], timestamp: '0x6745a000' });
    if (m === 'eth_getTransactionReceipt') return ok({ gasUsed: '0x' + (900000).toString(16), effectiveGasPrice: '0x' + (10000000).toString(16) });
    return { ok: false, status: 400, json: async () => ({}) };
  };
  f.seen = seen; return f;
}

test('Base is measured through its own node when Etherscan\'s free plan refuses the chain, with no key at all', async () => {
  const liqs = [liqLog({ tx: '0x' + '04'.repeat(32) }), liqLog({ tx: '0x' + '05'.repeat(32), liquidator: '0x' + 'dd'.repeat(20) })];
  const f = fakeRpc({ liqs });
  const r = await L.run({ key: '', days: 1, chains: ['base'], fetchImpl: f, gapMs: 0, get: (k) => (k === 'BASE_RPC_URL' ? 'https://base.example' : undefined) });
  const c = r.chains[0]; assert.ok(!c.error, `Base measured: ${c.error || ''}`);
  assert.strictEqual(c.events.length, 2, 'each LiquidationCall read once, not once per log range');
  const e = c.events[0];
  assert.ok(Math.abs(e.debtUsd - 1000) < 1e-6 && Math.abs(e.collUsd - 1050) < 1e-6 && Math.abs(e.keptUsd - 49.982) < 1e-9, 'the receipt fills gas, the block fills the time');
  assert.ok(f.seen.every((s) => s.url === 'https://base.example'), 'every read went to the node you set');
  assert.ok(f.seen.every((s) => s.method !== 'eth_sendRawTransaction'), 'nothing is ever sent');
  assert.ok(f.seen.filter((s) => s.method === 'eth_getLogs').every((s) => s.params[0].toBlock && parseInt(s.params[0].toBlock, 16) - parseInt(s.params[0].fromBlock, 16) <= 9999), 'eth_getLogs ranges stay inside the node limit');
});

test('the public Base endpoint carries Base when BASE_RPC_URL is not set (no key, no paid indexer)', async () => {
  const f = fakeRpc({ liqs: [] });
  const r = await L.run({ key: '', days: 1, chains: ['base'], fetchImpl: f, gapMs: 0 });
  assert.strictEqual(r.chains[0].chain, 'Base'); assert.strictEqual(r.chains[0].events.length, 0);
  assert.ok(f.seen.some((s) => s.url === L.CHAINS.base.publicRpc), 'mainnet.base.org, named in the chain table, carries the head and the calls');
  assert.ok(f.seen.filter((s) => s.method === 'eth_getLogs').every((s) => s.url === 'https://base-rpc.publicnode.com'), 'logs go to the endpoint that accepts them, not to the one measured as refusing them');
  assert.match(r.chains[0].transport, /Base \(base\.org\)/, 'the report names the endpoint the run was anchored on');
});

// A refusal is a hand-over, not a dead chain: the same request goes to the next endpoint at once, at the eth_getLogs
// width THAT endpoint accepts, and both names reach the report (POLICIES §24: nothing swallowed).
test('a refusing endpoint hands the read to the next one, at its own range, and both are named', async () => {
  const liqs = [liqLog({ tx: '0x' + '06'.repeat(32) })];
  const ok = fakeRpc({ liqs });
  const fetchImpl = async (url, opts) => { if (url === 'https://tight.example') throw new Error('ranges over 100 blocks are not supported on free plan'); return ok(url, opts); };
  const jr = new L.JsonRpc([{ name: 'tight', url: 'https://tight.example', logsBlocks: 100 }, { name: 'wide', url: 'https://wide.example', logsBlocks: 1000 }], 8453, { fetchImpl, gapMs: 0 });
  const c = await L.measureChain(jr, L.CHAINS.base, 1, () => {});
  assert.strictEqual(c.events.length, 1);
  assert.match(jr.via, /wide/, 'the endpoint that answered is the one reported');
  assert.match(jr.refused.join(' '), /tight: ranges over 100 blocks/, 'the refusal is carried, not converted into a pass');
  const logs = ok.seen.filter((s) => s.method === 'eth_getLogs');
  assert.ok(logs.length > 0 && logs.every((s) => parseInt(s.params[0].toBlock, 16) - parseInt(s.params[0].fromBlock, 16) <= 999), 'the wide endpoint is asked at its own width, never past it');
});

test('an endpoint that refuses logs serves head and eth_call only; the log reader moves to the one that serves them', async () => {
  const ok = fakeRpc({ liqs: [liqLog({ tx: '0x' + '09'.repeat(32) })] });
  const seen = [];
  const fetchImpl = async (url, opts) => { seen.push([url, JSON.parse(opts.body).method]); return ok(url, opts); };
  const jr = new L.JsonRpc([{ name: 'nolog', url: 'https://nolog.example', logsBlocks: 0 }, { name: 'logs', url: 'https://logs.example', logsBlocks: 1000 }], 8453, { fetchImpl, gapMs: 0 });
  await jr.head();
  assert.ok(seen.some(([u, m]) => u === 'https://nolog.example' && m === 'eth_blockNumber'), 'head is read where it answers');
  await jr.logs(L.CHAINS.base.pool, null, 0, 100);
  assert.ok(seen.filter(([, m]) => m === 'eth_getLogs').every(([u]) => u === 'https://logs.example'), 'no eth_getLogs is ever asked of an endpoint that refuses them');
});

test('when no endpoint answers, the error carries every endpoint\'s own words', async () => {
  const jr = new L.JsonRpc([{ name: 'one', url: 'https://one.example', logsBlocks: 100 }, { name: 'two', url: 'https://two.example', logsBlocks: 100 }], 8453, { fetchImpl: async () => { throw new Error('fetch failed'); }, gapMs: 0 });
  await assert.rejects(() => jr.head(), (e) => /no endpoint answered eth_blockNumber/.test(e.message) && /one: fetch failed/.test(e.message) && /two: fetch failed/.test(e.message));
});

test('Arbitrum with no Etherscan key reads through its measured public endpoints, and names which one', async () => {
  const liqs = [liqLog({ tx: '0x' + '07'.repeat(32) })];
  const f = fakeRpc({ liqs });
  const r = await L.run({ key: '', days: 1, chains: ['arbitrum'], fetchImpl: f, gapMs: 0 });
  assert.ok(!r.chains[0].error, r.chains[0].error || 'the public endpoint carried it');
  assert.match(r.chains[0].transport, /Arbitrum sequencer/, 'the endpoint with the widest accepted range is tried first');
  assert.ok(f.seen.every((s) => s.url === 'https://arb1.arbitrum.io/rpc'), 'every read went there');
  assert.strictEqual(r.chains[0].events.length, 1);
});

test('a spent Etherscan quota falls back to the chain\'s endpoints in the same run, and the run says so', async () => {
  const ok = fakeRpc({ liqs: [liqLog({ tx: '0x' + '08'.repeat(32) })] });
  const fetchImpl = async (url, opts) => (url.includes('etherscan') ? { ok: false, status: 403, json: async () => ({}) } : ok(url, opts));
  const r = await L.run({ key: 'K'.repeat(34), days: 1, chains: ['arbitrum'], fetchImpl, gapMs: 0 });
  assert.ok(!r.chains[0].error, r.chains[0].error || 'the endpoints carried it after Etherscan refused');
  assert.match(r.chains[0].transport, /Arbitrum sequencer/);
  assert.strictEqual(r.chains[0].events.length, 1);
});
