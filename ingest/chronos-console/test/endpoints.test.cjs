'use strict';
// Every free endpoint per chain and data type (lib/endpoints.cjs): the routing by capability (no eth_getLogs to a node
// that refuses it, no read to a send-only sequencer), the fallback order on 429/403/5xx/timeouts, the day cap and the
// pacing in front of every call, an absent key as "off" with its one-line command, and the OKLink and Helius reads in
// lib/explorers.cjs. The endpoints are played by fakeEndpoints; their real counterparts are the keyless nodes in
// lib/networks.cjs PUBLIC_RPCS (verify-real public-fallbacks) and OKLink and Helius (verify-real free-keys).
const test = require('node:test');
const assert = require('node:assert');
const EP = require('../lib/endpoints.cjs');
const X = require('../lib/explorers.cjs');
const D = require('../lib/daycap.cjs');

const env = (o) => (k) => o[k];
const noCap = () => ({ take: () => {} });
const ADDR = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const TX = '0x' + 'cd'.repeat(32);
const KEY_O = 'okl-' + 'o'.repeat(32); const KEY_H = 'hel-' + 'h'.repeat(32);
const NOW = 1800000000;

// One fake for every endpoint. `fail` maps a host to an HTTP status (or 'timeout' / 'rpcerror'); `chain` gives a host
// its own chain id; `age` makes a host's latest block that many seconds old. Every call is recorded.
function fakeEndpoints({ fail = {}, chain = {}, age = {}, calls = [], oklink = null, echoUrl = false } = {}) {
  return async (url, init = {}) => {
    const u = new URL(url); const host = u.hostname;
    calls.push({ host, url, method: init.body ? JSON.parse(init.body).method : 'GET', headers: init.headers || {} });
    const j = (o, st = 200) => ({ ok: st < 300, status: st, json: async () => o });
    const f = fail[host];
    if (f === 'timeout') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    if (f === 'rpcerror') return j({ jsonrpc: '2.0', id: 1, error: { code: -32011, message: 'request limit reached' } });
    if (f) return j({ message: echoUrl ? `refused ${url}` : 'refused' }, f);
    if (host === 'www.oklink.com') {
      if (oklink) return j(oklink);
      const p = u.pathname;
      if (p.endsWith('/blockchain/info')) return j({ code: '0', msg: '', data: [{ chainShortName: u.searchParams.get('chainShortName'), lastHeight: '300000123' }] });
      if (p.endsWith('/transaction/transaction-fills')) return j({ code: '0', msg: '', data: [{ txid: TX, state: 'success', height: '300000100' }] });
      if (p.endsWith('/log/by-block-and-address')) return j({ code: '0', msg: '', data: [{ height: '300000101', txId: TX, topics: ['0xaa', '0xbb'], data: '0x01' }, { height: '300000102', txId: TX, topics: ['0xcc'], data: '0x' }] });
      return j({ code: '50001', msg: 'unknown path' });
    }
    const body = JSON.parse(init.body);
    if (echoUrl && host === 'mainnet.helius-rpc.com' && body.method === 'getSlot') return j({ jsonrpc: '2.0', id: 1, error: { code: -1, message: `unknown key ${u.searchParams.get('api-key')} at ${url}` } });
    if (body.method === 'getSlot') return j({ jsonrpc: '2.0', id: 1, result: 300000000 });
    if (body.method === 'getSignaturesForAddress') return j({ jsonrpc: '2.0', id: 1, result: [{ signature: '5sig', slot: 299999990, err: null }, { signature: '4sig', slot: 299999980, err: { InstructionError: [0, 'Custom'] } }] });
    if (body.method === 'eth_chainId') return j({ jsonrpc: '2.0', id: 1, result: '0x' + (chain[host] || 42161).toString(16) });
    if (body.method === 'eth_getBlockByNumber') return j({ jsonrpc: '2.0', id: 2, result: { number: '0x100', timestamp: '0x' + (NOW - (age[host] || 2)).toString(16) } });
    if (body.method === 'eth_getLogs') return j({ jsonrpc: '2.0', id: 1, result: [{ host }] });
    return j({ jsonrpc: '2.0', id: 1, result: '0x' + (1234).toString(16) });
  };
}
const mk = (opts = {}, settings = {}, cap = noCap()) => new EP.EndpointReader({ get: env(settings), fetchImpl: fakeEndpoints(opts), cap, wait: async () => {} });
const range = (n) => [{ address: ADDR, fromBlock: '0x1', toBlock: '0x' + n.toString(16) }];

test('routing by capability: eth_getLogs never goes to a node that refuses it, a read never goes to a send-only sequencer', () => {
  const logs = EP.route('arbitrum', 'logs', env({})).map((r) => r.name);
  assert.ok(!logs.includes('PublicNode'), 'PublicNode Arbitrum answered eth_getLogs with HTTP 403: it is not a log route');
  assert.ok(!logs.includes('LlamaRPC'), 'a node measured as not answering is never routed');
  assert.deepStrictEqual(logs.slice(0, 2), ['Arbitrum sequencer', 'dRPC'], 'the keyless log nodes, in lib/networks.cjs order');
  assert.ok(EP.route('arbitrum', 'balances', env({})).some((r) => r.name === 'PublicNode'), 'PublicNode still carries head and eth_call');
  assert.ok(!EP.route('base', 'logs', env({})).some((r) => r.name === 'Base (base.org)'), 'base.org refuses logs');
  for (const c of Object.keys(EP.CHAINS)) for (const t of EP.TYPES) for (const r of EP.plan(c, t, env({ ARB_RPC_URL: 'https://arb1-sequencer.arbitrum.io/rpc', BASE_RPC_URL: 'https://mainnet-sequencer.base.org' })).rows) {
    assert.ok(!EP.isSendOnly(r.url), `${c} ${t}: ${r.name} is send-only and must never be read`);
  }
  assert.strictEqual(EP.route('ethereum', 'source', env({})).every((r) => r.kind === 'explorer'), true, 'source and ABI come from explorers only');
  assert.ok(!EP.plan('arbitrum', 'source', env({ OKLINK_API_KEY: KEY_O })).rows.some((r) => r.name === 'OKLink'), 'OKLink publishes no ABI read: it is not a source route');
  assert.deepStrictEqual(EP.route('base', 'traces', env({})), [], 'no keyless trace source is claimed');
  assert.ok(EP.route('base', 'traces', env({ INFURA_API_KEY: 'i'.repeat(32) })).some((r) => /Infura/.test(r.name)), 'an Infura key you set carries debug_traceCall');
  assert.throws(() => EP.plan('polygon', 'logs'), /unknown chain/);
  assert.throws(() => EP.plan('base', 'mempool'), /unknown data type/);
});

test('order: your node, then a free key you set, then the keyless nodes, then the explorers (Etherscan last)', () => {
  const rows = EP.route('ethereum', 'receipts', env({ ETH_RPC_URL: 'https://eth.example/rpc', ALCHEMY_API_KEY: 'a'.repeat(32), ETHERSCAN_API_KEY: 'E'.repeat(34) }));
  assert.deepStrictEqual(rows.slice(0, 5).map((r) => r.name), ['ETH_RPC_URL', 'Alchemy (ALCHEMY_API_KEY)', 'PublicNode', 'dRPC', '1RPC']);
  assert.strictEqual(rows[rows.length - 1].name, 'Etherscan V2');
  assert.ok(rows.findIndex((r) => r.kind === 'explorer') > rows.findIndex((r) => r.name === '1RPC'), 'nodes before explorers');
  assert.ok(!JSON.stringify(EP.describe(env({ ALCHEMY_API_KEY: 'a'.repeat(32) }))).includes('a'.repeat(32)), 'the listing never prints a key or a keyed url');
});

test('an absent key is off, says which setting turns it on, and never crashes a listing or a read', async () => {
  const miss = EP.missingKeys(env({})).map((k) => k.command);
  assert.ok(miss.includes('chronos set OKLINK_API_KEY') && miss.includes('chronos set HELIUS_API_KEY'));
  assert.ok(!EP.missingKeys(env({ OKLINK_API_KEY: KEY_O })).some((k) => k.env === 'OKLINK_API_KEY'));
  const ok = EP.plan('base', 'logs', env({})).rows.find((r) => r.name === 'OKLink');
  assert.strictEqual(ok.usable, false); assert.match(ok.why, /needs OKLINK_API_KEY/);
  assert.strictEqual(EP.plan('base', 'logs', env({ OKLINK_API_KEY: KEY_O })).rows.find((r) => r.name === 'OKLink').usable, true);
  assert.strictEqual(EP.plan('solana', 'solhistory', env({})).rows.find((r) => r.name === 'Helius').usable, false);
  assert.match(EP.describe(env({})), /chronos set HELIUS_API_KEY/);
  const calls = []; const r = await new X.Explorers({ chain: X.SOLANA, get: env({}), fetchImpl: fakeEndpoints({ calls }), cap: noCap(), wait: async () => {} }).ask('head');
  assert.strictEqual(r.by, 'Solana public RPC', 'no Helius key: the public node answers, nothing crashes');
  assert.ok(!calls.some((c) => c.host === 'mainnet.helius-rpc.com'), 'Helius is never called without its key');
});

test('fallback: 429, 403, 5xx, a JSON-RPC error and a timeout each move to the next node; all failing is FAILED by name', async () => {
  const calls = [];
  const r = await mk({ calls, fail: { 'arb1.arbitrum.io': 429, 'arbitrum-one.publicnode.com': 403 } }).rpc('arbitrum', 'balances', 'eth_blockNumber');
  assert.strictEqual(r.by, 'dRPC'); assert.strictEqual(r.value, '0x4d2');
  assert.deepStrictEqual(calls.map((c) => c.host), ['arb1.arbitrum.io', 'arbitrum-one.publicnode.com', 'arbitrum.drpc.org'], 'asked in order, each once');
  assert.match(r.tried.join(' '), /HTTP 429 rate limit.*HTTP 403 refused/, 'each refusal is named for what it was');
  for (const f of [502, 'timeout', 'rpcerror']) {
    const c2 = []; const y = await mk({ calls: c2, fail: { 'arb1.arbitrum.io': f } }).rpc('arbitrum', 'balances', 'eth_blockNumber');
    assert.strictEqual(y.by, 'PublicNode', `${f} moves on`);
  }
  await assert.rejects(mk({ fail: { 'arb1.arbitrum.io': 500, 'arbitrum-one.publicnode.com': 429, 'arbitrum.drpc.org': 'timeout' } }).rpc('arbitrum', 'balances', 'eth_blockNumber'), (e) => e instanceof EP.EndpointError && /FAILED/.test(e.message) && /arbitrum\.drpc\.org/.test(e.message));
});

test('eth_getLogs is sent only to a node whose measured width covers the range', async () => {
  const calls = [];
  const r = await mk({ calls, fail: { 'arb1.arbitrum.io': 429 } }).rpc('arbitrum', 'logs', 'eth_getLogs', range(50));
  assert.strictEqual(r.by, 'dRPC', 'a 50-block range: the 429 moves to dRPC (100 blocks)');
  const c2 = []; await assert.rejects(mk({ calls: c2, fail: { 'arb1.arbitrum.io': 429 } }).rpc('arbitrum', 'logs', 'eth_getLogs', range(500)), /wider than its 100 blocks/);
  assert.ok(!c2.some((c) => c.host === 'arbitrum.drpc.org'), 'dRPC is never asked for 500 blocks');
  const c3 = []; await assert.rejects(mk({ calls: c3, fail: { 'arb1.arbitrum.io': 429, 'arbitrum.drpc.org': 429 } }).rpc('arbitrum', 'balances', 'eth_getLogs', range(10)), /FAILED/);
  assert.ok(!c3.some((c) => c.host === 'arbitrum-one.publicnode.com' && c.method === 'eth_getLogs'), 'PublicNode Arbitrum never receives eth_getLogs, whatever the data type asked');
});

test('a send is refused before any endpoint is chosen', async () => {
  const calls = [];
  for (const m of ['eth_sendRawTransaction', 'eth_sendTransaction', 'eth_sign', 'personal_sign']) await assert.rejects(mk({ calls }).rpc('arbitrum', 'balances', m, ['0x00']), /read-only/);
  assert.strictEqual(calls.length, 0);
});

test('pacing and the day cap sit in front of every call: past the cap the host is skipped, not called', async () => {
  const waits = []; const calls = [];
  const cap = new D.DayCap({ get: env({ CHRONOS_1RPC_DAY_CAP: '1' }), file: null, now: () => 0, log: () => {}, note: () => {} });
  const R = new EP.EndpointReader({ get: env({}), fetchImpl: fakeEndpoints({ calls, fail: { 'ethereum-rpc.publicnode.com': 429, 'eth.drpc.org': 429 } }), cap, wait: async (ms) => { waits.push(ms); } });
  assert.strictEqual((await R.rpc('ethereum', 'balances', 'eth_blockNumber')).by, '1RPC');
  await assert.rejects(R.rpc('ethereum', 'balances', 'eth_blockNumber'), /1RPC \(1rpc\.io\): day cap reached/);
  assert.strictEqual(calls.filter((c) => c.host === '1rpc.io').length, 1, 'one call under a cap of one; the second is refused before it is sent');
  assert.ok(waits.includes(50) && waits.includes(120), 'each host waits its own gap (dRPC 50 ms, PublicNode 120 ms)');
  assert.strictEqual(D.TABLE['www.oklink.com'].cap, Math.floor(1000000 / 31 * 0.8));
  assert.strictEqual(D.TABLE['helius-rpc.com'].cap, Math.floor(1000000 / 31 * 0.8));
  assert.strictEqual(D.TABLE['1rpc.io'].cap, 160);
  const { gapFor } = require('../lib/apipace.cjs');
  assert.ok(gapFor('https://www.oklink.com/api/v5/explorer/x') >= 1000 / 3, 'OKLink is paced under 3 calls a second');
  assert.ok(gapFor('https://mainnet.helius-rpc.com/') >= 100, 'Helius is paced under 10 a second');
  assert.ok(gapFor('https://arbitrum.drpc.org') >= 40, 'dRPC is paced under 25 a second');
});

test('a node probe checks the chain id and a fresh block, and fails a wrong chain or a stale head', async () => {
  const row = EP.route('base', 'balances', env({})).find((r) => r.name === 'dRPC');
  const R = (o) => mk(o);
  assert.deepStrictEqual(await R({ chain: { 'base.drpc.org': 8453 } }).probeNode(row, 8453, NOW), { ok: true, chainId: 8453, head: 256, ageSec: 2 });
  assert.match((await R({}).probeNode(row, 8453, NOW)).why, /answers chain 42161, not 8453/);
  assert.match((await R({ chain: { 'base.drpc.org': 8453 }, age: { 'base.drpc.org': 900 } }).probeNode(row, 8453, NOW)).why, /stale/);
});

test('OKLink: its own query style, the key in the header only, head/receipt/logs read and parsed, ABI skipped', async () => {
  const calls = []; const ex = new X.Explorers({ chain: 8453, get: env({ OKLINK_API_KEY: KEY_O }), fetchImpl: fakeEndpoints({ calls, fail: { 'base.blockscout.com': 403, 'api.routescan.io': 429 } }), cap: noCap(), wait: async () => {} });
  assert.deepStrictEqual(await ex.ask('head'), { value: 300000123, by: 'OKLink', tried: ['Blockscout instance (base.blockscout.com): HTTP 403 (refused; a Cloudflare challenge looks like this)', 'Routescan (api.routescan.io): HTTP 429 rate limit'] });
  const ok = calls.find((c) => c.host === 'www.oklink.com');
  assert.strictEqual(ok.headers['Ok-Access-Key'], KEY_O); assert.ok(!ok.url.includes(KEY_O), 'the key never rides in the url');
  assert.match(ok.url, /chainShortName=BASE/);
  assert.deepStrictEqual((await ex.ask('receipt', TX)).value, { ok: true, block: 300000100 });
  const logs = (await ex.ask('logs', { address: ADDR, fromBlock: 300000000, toBlock: 300000200, topic0: '0xaa' })).value;
  assert.deepStrictEqual(logs, [{ block: 300000101, tx: TX, topics: ['0xaa', '0xbb'], data: '0x01' }], 'topic0 filtered after the read');
  await assert.rejects(ex.ask('abi', ADDR), (e) => /OKLink: does not serve abi/.test(e.message), 'OKLink is skipped for an ABI, not counted as a failure');
  const bad = new X.Explorers({ chain: 8453, get: env({ OKLINK_API_KEY: KEY_O }), fetchImpl: fakeEndpoints({ fail: { 'base.blockscout.com': 403, 'api.routescan.io': 429 }, oklink: { code: '50011', msg: `rate limit for ${KEY_O}` } }), cap: noCap(), wait: async () => {} });
  await assert.rejects(bad.ask('head'), (e) => /FAILED/.test(e.message) && !e.message.includes(KEY_O), 'a refusal is FAILED and never echoes the key');
  const odd = new X.Explorers({ chain: 1, get: env({ OKLINK_API_KEY: KEY_O, CHRONOS_BLOCKSCOUT_URL: 'off' }), fetchImpl: fakeEndpoints({ fail: { 'api.routescan.io': 500 }, oklink: { code: '0', data: [{ lastHeight: 'soon' }] } }), cap: noCap(), wait: async () => {} });
  await assert.rejects(odd.ask('head'), /lastHeight not a number/, 'an answer that cannot be parsed is a failure, never a default');
});

test('Helius: asked first on Solana with its key, which never appears in a url, a row or an error', async () => {
  const calls = [];
  const ex = new X.Explorers({ chain: X.SOLANA, get: env({ HELIUS_API_KEY: KEY_H }), fetchImpl: fakeEndpoints({ calls }), cap: noCap(), wait: async () => {} });
  assert.strictEqual((await ex.ask('head')).by, 'Helius');
  assert.strictEqual(calls[0].host, 'mainnet.helius-rpc.com'); assert.match(calls[0].url, /api-key=/);
  assert.ok(!ex.list.some((e) => String(e.url).includes(KEY_H)));
  const h = await ex.history('11111111111111111111111111111111', 2);
  assert.deepStrictEqual(h, { value: [{ sig: '5sig', slot: 299999990, ok: true }, { sig: '4sig', slot: 299999980, ok: false }], by: 'Helius', tried: [] }, 'Solana history comes from Helius first, a failed transaction kept as failed');
  await assert.rejects(ex.history('0xnot-solana'), /not a Solana address/);
  const y = new X.Explorers({ chain: X.SOLANA, get: env({ HELIUS_API_KEY: KEY_H }), fetchImpl: fakeEndpoints({ echoUrl: true }), cap: noCap(), wait: async () => {} });
  const r = await y.ask('head');
  assert.strictEqual(r.by, 'Solana public RPC', 'Helius refusing moves to the next Solana node');
  assert.ok(!r.tried.join(' ').includes(KEY_H) && !r.tried.join(' ').includes(encodeURIComponent(KEY_H)), 'the echoed url is masked');
});
