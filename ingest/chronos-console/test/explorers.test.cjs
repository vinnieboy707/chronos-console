'use strict';
// Every block explorer Chronos can ask (lib/explorers.cjs): the catalog per chain, the fallback when one refuses, the
// second-route confirm, the parsing of each read, and that a key never leaves the request it signs. The explorers are
// played by fakeExplorers; their real counterparts are api.blockscout.com, the Blockscout instances, api.routescan.io,
// api.etherscan.io and the Solana nodes, asked for real by chronos verify-real (explorers) and chronos explorers --probe.
const test = require('node:test');
const assert = require('node:assert');
const X = require('../lib/explorers.cjs');
const D = require('../lib/daycap.cjs');

const C = '0x31837899Aa8e17a5EF802A17e86149216545D076';
const TX = '0x' + 'ab'.repeat(32);
const KEY_E = 'E'.repeat(34); const KEY_B = 'proapi_' + 'b'.repeat(20); const KEY_R = 'R'.repeat(24);
const noCap = () => ({ take: () => {} });
const env = (o) => (k) => o[k];

// One fake answers for every explorer. `down` lists the hosts that refuse; `heads` gives a host its own block number.
function fakeExplorers({ down = [], heads = {}, status = 403, calls = [], body = null } = {}) {
  return async (url, init = {}) => {
    calls.push({ url, init });
    const u = new URL(url); const host = u.hostname; const q = u.searchParams;
    const j = (o, st = 200) => ({ ok: st < 300, status: st, json: async () => o });
    if (down.includes(host)) return j({ message: 'refused' }, status);
    if (body) return j(body);
    if (init.method === 'POST') {
      const m = JSON.parse(init.body).method;
      if (m === 'getSlot') return j({ jsonrpc: '2.0', id: 1, result: heads[host] ?? 300000000 });
      if (m === 'getBalance') return j({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: 1500000000 } });
      if (m === 'getAccountInfo') return j({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: { executable: true } } });
      if (m === 'getSignatureStatuses') return j({ jsonrpc: '2.0', id: 1, result: { value: [{ slot: 5, err: null }] } });
      return j({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'method not found' } });
    }
    const a = q.get('action');
    if (a === 'eth_blockNumber') return j({ jsonrpc: '2.0', id: 1, result: '0x' + (heads[host] ?? 1000).toString(16) });
    if (a === 'eth_getCode') return j({ jsonrpc: '2.0', id: 1, result: q.get('address') === C ? '0x6080' : '0x' });
    if (a === 'balance') return j({ status: '1', message: 'OK', result: '5000000000000000' });
    if (a === 'eth_getTransactionReceipt') return j({ jsonrpc: '2.0', id: 1, result: { status: '0x1', blockNumber: '0x10' } });
    if (a === 'getLogs') return j({ status: '0', message: 'No records found', result: [] });
    if (a === 'getabi') return j({ status: '0', message: 'NOTOK', result: 'Contract source code not verified' });
    return j({}, 404);
  };
}
const mk = (o = {}, e = {}) => new X.Explorers({ chain: 42161, get: env(e), fetchImpl: fakeExplorers(o), cap: noCap(), wait: async () => {}, ...o.opts });

test('the catalog: each chain lists every explorer, says which are asked, and never asks a paid-only one', () => {
  const arb = X.plan(42161, env({}));
  assert.deepStrictEqual(arb.map((e) => e.id), ['blockscout-api', 'blockscout-instance', 'routescan', 'oklink', 'etherscan']);
  assert.match(arb.find((e) => e.id === 'oklink').why, /needs OKLINK_API_KEY/, 'OKLink without its key is off, and says which setting turns it on');
  assert.deepStrictEqual(arb.filter((e) => e.usable).map((e) => e.id), ['blockscout-instance', 'routescan'], 'keyless: the instance and Routescan');
  assert.match(arb.find((e) => e.id === 'etherscan').why, /needs ETHERSCAN_API_KEY/);
  const keyed = X.plan(42161, env({ ETHERSCAN_API_KEY: KEY_E, BLOCKSCOUT_API_KEY: KEY_B }));
  assert.strictEqual(keyed.filter((e) => e.usable).length, 4);
  const base = X.plan(8453, env({ ETHERSCAN_API_KEY: KEY_E, BLOCKSCOUT_API_KEY: KEY_B }));
  assert.match(base.find((e) => e.id === 'etherscan').why, /paid-plan only/); assert.match(base.find((e) => e.id === 'blockscout-api').why, /paid-plan only/);
  assert.deepStrictEqual(X.plan(8453, env({ OKLINK_API_KEY: 'k'.repeat(36), ETHERSCAN_API_KEY: KEY_E, BLOCKSCOUT_API_KEY: KEY_B })).filter((e) => e.usable).map((e) => e.id), ['blockscout-instance', 'routescan', 'oklink'], 'OKLink is the free keyed reader on Base: the keyed Blockscout API and Etherscan stay paid-only there');
  assert.strictEqual(X.plan(10, env({ OKLINK_API_KEY: 'k'.repeat(36) })).find((e) => e.id === 'oklink').usable, false, 'OKLink is not asked on a chain it was not read to serve');
  assert.strictEqual(base.find((e) => e.id === 'blockscout-instance').url, 'https://base.blockscout.com/api');
  assert.strictEqual(X.plan(1, env({})).find((e) => e.id === 'blockscout-instance').url, 'https://eth.blockscout.com/api');
  assert.match(X.plan(10, env({ ETHERSCAN_API_KEY: KEY_E })).find((e) => e.id === 'etherscan').why, /paid-plan only/);
  assert.strictEqual(X.plan(42161, env({ CHRONOS_BLOCKSCOUT_URL: 'off' })).find((e) => e.id === 'blockscout-instance').usable, false);
  assert.deepStrictEqual(X.plan('solana', env({})).filter((e) => e.usable).map((e) => e.id), ['sol-public']);
  assert.deepStrictEqual(X.plan('solana', env({ SOL_RPC_URL: 'https://sol.example' })).filter((e) => e.usable).map((e) => e.id), ['sol-rpc', 'sol-public']);
  const hel = X.plan('solana', env({ HELIUS_API_KEY: 'h'.repeat(36) }));
  assert.deepStrictEqual(hel.filter((e) => e.usable).map((e) => e.id), ['helius', 'sol-public'], 'Helius is asked first on Solana once its key is set');
  assert.ok(!hel.some((e) => String(e.url).includes('h'.repeat(36))), 'the Helius key never sits in a url the plan returns');
  assert.match(X.plan('solana', env({})).find((e) => e.id === 'helius').why, /chronos set HELIUS_API_KEY/);
  assert.throws(() => X.plan(56, env({})), /no explorers known for chain 56/);
  const text = X.describe(env({ ETHERSCAN_API_KEY: KEY_E }));
  assert.match(text, /Arbitrum One \(42161\)/); assert.match(text, /Solana/); assert.ok(!text.includes(KEY_E), 'a key value never appears in the listing');
});

test('one explorer refusing moves to the next, and the answer says who answered and who refused', async () => {
  const x = mk({ down: ['arbitrum.blockscout.com'] });
  const r = await x.head();
  assert.strictEqual(r.value, 1000); assert.strictEqual(r.by, 'Routescan');
  assert.match(r.tried[0], /^Blockscout instance \(arbitrum\.blockscout\.com\): HTTP 403/);
});

test('when every explorer refuses, the read FAILS with each reason: never a zero, never an empty list', async () => {
  const x = mk({ down: ['arbitrum.blockscout.com', 'api.routescan.io', 'api.etherscan.io', 'api.blockscout.com'], status: 429 }, { ETHERSCAN_API_KEY: KEY_E, BLOCKSCOUT_API_KEY: KEY_B });
  await assert.rejects(x.balance(C), (e) => e instanceof X.ExplorerError && /^FAILED/.test(e.message) && e.tried.length === 4 && /429/.test(e.tried[3]));
  await assert.rejects(x.logs({ address: C, fromBlock: 1, toBlock: 2 }), /FAILED/);
});

test('bad input fails at once and asks no explorer', async () => {
  const calls = []; const x = mk({ calls });
  await assert.rejects(x.balance('0x123'), /not an address/);
  await assert.rejects(x.receipt('0x12'), /not a transaction hash/);
  assert.strictEqual(calls.length, 0);
});

test('each EVM read parses its answer: head, balance, contract code, receipt, logs (none found is an empty list), ABI not verified is null', async () => {
  const x = mk();
  assert.strictEqual((await x.balance(C)).value, 5000000000000000n);
  assert.strictEqual((await x.isContract(C)).value, true);
  assert.strictEqual((await x.isContract('0x' + '1'.repeat(40))).value, false);
  assert.deepStrictEqual((await x.receipt(TX)).value, { ok: true, block: 16 });
  assert.deepStrictEqual((await x.logs({ address: C, fromBlock: 1, toBlock: 2 })).value, []);
  assert.strictEqual((await x.abi(C)).value, null);
});

test('an answer that cannot be parsed is a failure that moves on, not a default value', async () => {
  const x = new X.Explorers({ chain: 42161, get: env({}), fetchImpl: fakeExplorers({ body: { jsonrpc: '2.0', id: 1, result: 'garbage' } }), cap: noCap(), wait: async () => {} });
  await assert.rejects(x.head(), (e) => /FAILED/.test(e.message) && e.tried.every((t) => /not a hex number/.test(t)));
  // Blockscout v12 sends an ETH-RPC error as an object; older instances and Etherscan as a string: both are read
  assert.throws(() => X.parseEtherscan({ jsonrpc: '2.0', error: { code: -32000, message: 'header not found' } }), /header not found/);
  assert.throws(() => X.parseEtherscan({ status: '0', message: 'NOTOK', result: 'Max rate limit reached' }), /Max rate limit reached/);
});

test('a key rides only in its own request: Etherscan and Blockscout in the query, Routescan in a header, never in a reason', async () => {
  const calls = [];
  const x = mk({ calls, down: ['arbitrum.blockscout.com'] }, { ETHERSCAN_API_KEY: KEY_E, BLOCKSCOUT_API_KEY: KEY_B, ROUTESCAN_API_KEY: KEY_R });
  await x.head();
  const first = calls[0];
  assert.match(first.url, /^https:\/\/api\.blockscout\.com\/42161\/api\?/); assert.ok(first.url.includes('apikey=' + KEY_B));
  assert.ok(!first.url.includes(KEY_E) && !first.url.includes(KEY_R), 'one explorer never sees another explorer\'s key');
  // Etherscan: chainid in the query. Routescan: the key in the apikey header, not the url.
  const calls2 = []; const y = mk({ calls: calls2, down: ['api.blockscout.com', 'arbitrum.blockscout.com'] }, { ETHERSCAN_API_KEY: KEY_E, BLOCKSCOUT_API_KEY: KEY_B, ROUTESCAN_API_KEY: KEY_R });
  await y.head();
  const rs = calls2.find((c) => c.url.includes('routescan'));
  assert.ok(!rs.url.includes(KEY_R)); assert.strictEqual(rs.init.headers.apikey, KEY_R);
  // a provider that echoes the url back in its error cannot leak the key into the reason
  const echo = async (url) => ({ ok: false, status: 500, json: async () => ({}) , text: async () => url });
  const z = new X.Explorers({ chain: 42161, get: env({ ETHERSCAN_API_KEY: KEY_E, CHRONOS_BLOCKSCOUT_URL: 'off' }), fetchImpl: async (url) => { if (url.includes('etherscan')) throw new Error('fetch failed for ' + url); return echo(url); }, cap: noCap(), wait: async () => {} });
  await assert.rejects(z.head(), (e) => !e.message.includes(KEY_E) && e.tried.every((t) => !t.includes(KEY_E)));
  const calls3 = []; const w = mk({ calls: calls3, down: ['api.blockscout.com', 'arbitrum.blockscout.com', 'api.routescan.io'] }, { ETHERSCAN_API_KEY: KEY_E });
  await w.head();
  assert.match(calls3.at(-1).url, /^https:\/\/api\.etherscan\.io\/v2\/api\?.*chainid=42161/);
});

test('confirm asks a second explorer: agreement, disagreement, and one answer reported as unconfirmed', async () => {
  const ok = await mk({ heads: { 'arbitrum.blockscout.com': 1000, 'api.routescan.io': 1003 } }).confirm('head');
  assert.strictEqual(ok.agree, true); assert.deepStrictEqual(ok.by, ['Blockscout instance', 'Routescan']);
  const far = await mk({ heads: { 'arbitrum.blockscout.com': 1000, 'api.routescan.io': 5000 } }).confirm('head');
  assert.strictEqual(far.agree, false); assert.match(far.detail, /says 1000.*says 5000/);
  const one = await mk({ down: ['api.routescan.io'] }).confirm('balance', [C]);
  assert.strictEqual(one.agree, null); assert.match(one.detail, /only Blockscout instance answered/);
});

test('the day cap refuses before any call and the next explorer answers in its place', async () => {
  const calls = [];
  const cap = new D.DayCap({ file: null, now: () => Date.UTC(2026, 11, 18), get: env({ CHRONOS_BLOCKSCOUT_INSTANCE_DAY_CAP: '0' }), log: () => {}, note: () => {} });
  const x = new X.Explorers({ chain: 42161, get: env({}), fetchImpl: fakeExplorers({ calls }), cap, wait: async () => {} });
  const r = await x.head();
  assert.strictEqual(r.by, 'Routescan'); assert.match(r.tried[0], /day cap reached/);
  assert.ok(calls.every((c) => !c.url.includes('blockscout')), 'nothing was sent to the capped host');
});

test('Solana reads go through JSON-RPC: your node first, then the public one', async () => {
  const calls = [];
  const x = new X.Explorers({ chain: 'solana', get: env({ SOL_RPC_URL: 'https://sol.example' }), fetchImpl: fakeExplorers({ calls, down: ['sol.example'] }), cap: noCap(), wait: async () => {} });
  const h = await x.head(); assert.strictEqual(h.value, 300000000); assert.strictEqual(h.by, 'Solana public RPC');
  assert.strictEqual((await x.balance('So11111111111111111111111111111111111111112')).value, 1500000000n);
  assert.strictEqual((await x.isContract('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')).value, true);
  assert.deepStrictEqual((await x.receipt('5'.repeat(88))).value, { ok: true, block: 5 });
  await assert.rejects(x.logs({}), /not a read on Solana/);
});

test('probe asks each usable explorer once and names the ones it skipped', async () => {
  const calls = [];
  const rows = await mk({ calls, down: ['api.routescan.io'] }).probe();
  assert.strictEqual(calls.length, 2);
  assert.deepStrictEqual(rows.map((r) => [r.id, r.asked, r.ok]), [['blockscout-api', false, false], ['blockscout-instance', true, true], ['routescan', true, false], ['oklink', false, false], ['etherscan', false, false]]);
  assert.match(rows[0].why, /needs BLOCKSCOUT_API_KEY/);
});

test('every explorer host is paced and owned in the component index, and Routescan has its day cap', () => {
  const { gapFor } = require('../lib/apipace.cjs'); const K = require('../lib/components.cjs');
  for (const chain of [42161, 1, 8453, 10]) for (const e of X.plan(chain, env({}))) {
    if (!e.url) continue; const host = new URL(e.url).hostname;
    assert.ok(gapFor(e.url) >= 220, `${host} paced`);
    assert.ok(K.SERVICES.some((s) => (s.hosts || []).some((h) => host === h || host.endsWith('.' + h))), `${host} has an owner in lib/components.cjs`);
  }
  assert.strictEqual(gapFor('https://api.routescan.io/v2/x'), 500);
  assert.strictEqual(D.TABLE['api.routescan.io'].published, 10000);
});
