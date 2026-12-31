// PURPOSE: Multichain.test module or file in chronos-console.
'use strict';
// Multichain read + quote (lib/multichain.cjs): every registered chain (Ethereum, Arbitrum One, Base, OP Mainnet) reads
// and quotes from its own chain entry, every public host has an explicit pacing gap, the first 429 rests that host and
// the read moves on, and a failed read is FAILED with null values — never zero.
const test = require('node:test');
const assert = require('node:assert');
const N = require('../lib/networks.cjs');
const C = require('../lib/components.cjs');
const MC = require('../lib/multichain.cjs');

const QUOTE_OUT = 15881512n;
const quoteHex = (out = QUOTE_OUT) => MC.QI.encodeFunctionResult('quoteExactInputSingle', [out, 0n, 0, 0n]);
const resp = (result, { status = 200, headers = {} } = {}) => ({
  status,
  headers: { get: (k) => (k.toLowerCase() in headers ? headers[k.toLowerCase()] : null) },
  json: async () => ({ jsonrpc: '2.0', id: 1, result }),
});
const rpcErr = (message) => ({
  status: 200, headers: { get: () => null },
  json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: 3, message } }),
});

// One fake chain endpoint that answers only as the chain it is told to be.
function fakeFetch({ chainId, codes = {}, quote = quoteHex(), fail = null, zeroQuote = false } = {}) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    if (fail) return { status: fail, headers: { get: () => null }, json: async () => ({}) };
    if (body.method === 'eth_chainId') return resp('0x' + BigInt(chainId).toString(16));
    if (body.method === 'eth_getCode') {
      const a = String(body.params[0] || '').toLowerCase();
      return resp(codes[a] !== undefined ? codes[a] : '0x6080');
    }
    if (body.method === 'eth_call') return resp(zeroQuote ? quoteHex(0n) : quote);
    if (body.method === 'eth_blockNumber') return resp('0x2005a2c');
    return rpcErr('method not found');
  };
}

test('every chain has a complete quote configuration and an explicit paced gap on every public host', () => {
  assert.deepStrictEqual(Object.keys(N.NETWORKS), ['arbitrum', 'base', 'optimism', 'ethereum']);
  for (const net of Object.values(N.NETWORKS)) {
    assert.match(net.weth, /^0x[0-9a-fA-F]{40}$/, `${net.name} WETH`);
    assert.match(net.usdc, /^0x[0-9a-fA-F]{40}$/, `${net.name} USDC`);
    assert.match(net.uniswapV3QuoterV2, /^0x[0-9a-fA-F]{40}$/, `${net.name} QuoterV2`);
    assert.ok(BigInt(net.quoteAmountIn) > 0n, `${net.name} has a quote size`);
    const eps = N.fallbackRpcs(net, {});
    assert.ok(eps.length >= 1, `${net.name} has at least one RPC endpoint`);
    for (const ep of eps) {
      const host = MC.hostOf(ep.url);
      assert.ok(Object.prototype.hasOwnProperty.call(C.GAPS, host), `${net.name} host ${host} must have an explicit pacer gap`);
      assert.ok(C.GAPS[host] >= 500, `${net.name} host ${host} gap ${C.GAPS[host]} ms needs headroom`);
      assert.strictEqual(MC.gapFor(ep.url), C.GAPS[host], `${net.name} uses the pacer's gap for ${host}`);
    }
  }
});

test('every chain reads, verifies and quotes from its own config, with calls paced per host', async () => {
  for (const [key, net] of Object.entries(N.NETWORKS)) {
    let clock = 0;
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ host: MC.hostOf(url), at: clock, body: JSON.parse(init.body) });
      return fakeFetch({ chainId: net.id })(url, init);
    };
    const rpc = new MC.PacedRpc({ fetchImpl, now: () => clock, sleep: async (ms) => { clock += ms; } });
    const r = await MC.readChain(key, { rpc, isoNow: Date.UTC(2026, 11, 27, 21, 0, 0) });
    assert.strictEqual(r.status, 'OK', `${key} reads OK (${r.failed.join('; ')})`);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.chainId, net.id);
    assert.strictEqual(r.quote.amountOut, QUOTE_OUT.toString());
    assert.strictEqual(r.quote.block, 0x2005a2c);
    assert.strictEqual(r.verify.checks.length, N.CONTRACTS.length, 'every registered contract code is checked');
    assert.ok(r.verify.checks.every((c) => c.ok));
    assert.ok(calls.some((c) => c.body.method === 'eth_call'), 'a real quote was read');
    // same-host calls are never closer than the pacer gap (500 ms on public hosts)
    const byHost = new Map();
    for (const c of calls) {
      const prev = byHost.get(c.host);
      if (prev !== undefined) assert.ok(c.at - prev >= MC.gapFor('https://' + c.host), `${key} ${c.host} gap ${c.at - prev} ms`);
      byHost.set(c.host, c.at);
    }
  }
});

test('the first HTTP 429 rests that host and later reads skip it until the cooldown ends', async () => {
  const net = N.NETWORKS.arbitrum;
  let clock = 0;
  let firstHostCalls = 0;
  const hits = [];
  const fetchImpl = async (url, init) => {
    const host = MC.hostOf(url);
    hits.push({ host, at: clock });
    if (host === 'arb1.arbitrum.io') {
      firstHostCalls++;
      return resp(null, { status: 429, headers: { 'retry-after': '30' } });
    }
    return fakeFetch({ chainId: net.id })(url, init);
  };
  const rpc = new MC.PacedRpc({ fetchImpl, now: () => clock, sleep: async (ms) => { clock += ms; } });
  const first = await MC.readChain('arbitrum', { rpc });
  assert.strictEqual(first.status, 'OK', 'the read fails over to the next endpoint at once');
  assert.notStrictEqual(first.rpc, 'Arbitrum sequencer', 'the 429 host is not used again in the same read');
  assert.strictEqual(firstHostCalls, 1);
  assert.strictEqual(rpc.limits, 1, 'the 429 was counted once');
  const second = await MC.readChain('arbitrum', { rpc });
  assert.strictEqual(second.status, 'OK');
  assert.strictEqual(firstHostCalls, 1, 'the cooled host is skipped on the next read');
  assert.strictEqual(second.rpc, 'PublicNode');
  assert.ok(rpc.isCooling('https://arb1.arbitrum.io/rpc'), 'the host stays in cooldown');
  // after the 30 s Retry-After cooldown the host is eligible again
  clock += 31000;
  assert.strictEqual(rpc.isCooling('https://arb1.arbitrum.io/rpc'), false);
  const third = await MC.readChain('arbitrum', { rpc });
  assert.strictEqual(third.status, 'OK');
  assert.strictEqual(firstHostCalls, 2, 'the host is asked again only after the cooldown');
});

test('a failed read or quote is FAILED with null values, never zero', async () => {
  const base = N.NETWORKS.base;
  const down = new MC.PacedRpc({ fetchImpl: fakeFetch({ chainId: base.id, fail: 503 }), now: () => 0, sleep: async () => {} });
  const r = await MC.readChain('base', { rpc: down });
  assert.strictEqual(r.status, 'FAILED');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.quote.amountOut, null, 'a failed quote is null, not zero');
  assert.strictEqual(r.quote.block, null);
  assert.strictEqual(r.block, null);
  assert.match(r.failed.join(' '), /FAILED: every RPC failed for Base \(8453\)/);
  assert.ok(r.tried.length >= 2, 'every endpoint failure is named');

  // an RPC answering as another chain is refused by name, never read as Base
  const wrong = new MC.PacedRpc({ fetchImpl: fakeFetch({ chainId: 42161 }), now: () => 0, sleep: async () => {} });
  const w = await MC.readChain('base', { rpc: wrong });
  assert.strictEqual(w.status, 'FAILED');
  assert.match(w.failed.join(' '), /answers as chain 42161, not Base \(8453\)/);

  // a zero quote is a failure, not a free trade
  const zero = new MC.PacedRpc({ fetchImpl: fakeFetch({ chainId: base.id, zeroQuote: true }), now: () => 0, sleep: async () => {} });
  const z = await MC.readChain('base', { rpc: zero });
  assert.strictEqual(z.status, 'FAILED');
  assert.strictEqual(z.quote.amountOut, null);
  assert.match(z.failed.join(' '), /quote returned zero output/);

  // a dead contract is a named failed check
  const dead = new MC.PacedRpc({ fetchImpl: fakeFetch({ chainId: base.id, codes: { [base.weth.toLowerCase()]: '0x' } }), now: () => 0, sleep: async () => {} });
  const d = await MC.readChain('base', { rpc: dead });
  assert.strictEqual(d.status, 'FAILED');
  assert.match(d.failed.join(' '), /weth: no code at/);
});

test('every chain reports FAILED loudly with no zero when its own RPC read fails', async () => {
  for (const key of Object.keys(N.NETWORKS)) {
    const net = N.NETWORKS[key];
    const rpc = new MC.PacedRpc({ fetchImpl: fakeFetch({ chainId: net.id, fail: 503 }), now: () => 0, sleep: async () => {} });
    const r = await MC.readChain(key, { rpc });
    assert.strictEqual(r.status, 'FAILED', `${key} failed read must say FAILED`);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.quote.amountOut, null, `${key} failed quote must be null, not zero`);
    assert.strictEqual(r.quote.status, 'FAILED');
    assert.match(r.failed.join(' '), new RegExp('FAILED: every RPC failed for ' + net.name + ' \\((' + net.id + ')\\)'));
  }
});

test('readAll reports one failed chain as FAILED while the others still report OK, and overall is not ok', async () => {
  const fetchImpl = async (url, init) => {
    const host = MC.hostOf(url);
    if (host === 'mainnet.base.org' || host === 'base-rpc.publicnode.com') return { status: 503, headers: { get: () => null }, json: async () => ({}) };
    const body = JSON.parse(init.body);
    if (body.method === 'eth_chainId') {
      const id = { 'arb1.arbitrum.io': 42161, 'arbitrum-one.publicnode.com': 42161, 'mainnet.optimism.io': 10, 'ethereum-rpc.publicnode.com': 1, 'eth.drpc.org': 1 }[host];
      return resp('0x' + BigInt(id).toString(16));
    }
    if (body.method === 'eth_getCode') return resp('0x6080');
    if (body.method === 'eth_call') return resp(quoteHex());
    if (body.method === 'eth_blockNumber') return resp('0x10');
    return rpcErr('method not found');
  };
  const rpc = new MC.PacedRpc({ fetchImpl, now: () => 0, sleep: async () => {} });
  const all = await MC.readAll({ rpc });
  assert.strictEqual(all.ok, false);
  assert.strictEqual(all.chains.length, 4);
  const by = Object.fromEntries(all.chains.map((c) => [c.key, c]));
  assert.strictEqual(by.base.status, 'FAILED');
  assert.strictEqual(by.base.quote.amountOut, null);
  for (const k of ['arbitrum', 'optimism', 'ethereum']) {
    assert.strictEqual(by[k].status, 'OK', `${k} still reads OK when Base is down`);
    assert.strictEqual(by[k].quote.amountOut, QUOTE_OUT.toString());
  }
});
