// PURPOSE: Attach.test module or file in chronos-console.
'use strict';
// Attached arbitrage contract (lib/attach.cjs): only the arbitrage executor is attached; the Base address given with it
// is the FlashLiquidator and is refused; the real chain state is read without sending; every failed read is FAILED with
// no zero values.
const test = require('node:test');
const assert = require('node:assert');
const AT = require('../lib/attach.cjs');
const MC = require('../lib/multichain.cjs');
const N = require('../lib/networks.cjs');

const OWNER = '0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a';
const ZERO = '0x0000000000000000000000000000000000000000';
const resp = (result) => ({ status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
const rpcErr = (message) => ({ status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: 3, message } }) });

function findCall(data) {
  for (const iface of [AT.ARBITRAGE_ABI, AT.LIQUIDATOR_ABI]) {
    try {
      const tx = iface.parseTransaction({ data });
      if (tx) return { iface, name: tx.name, args: tx.args || [] };
    } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* selector belongs to the other ABI */ }
  }
  return null;
}

// Fake Arbitrum node answering the arbitrage contract's getters, or a liquidator-shaped contract.
function fakeNode({ chainId = 42161, code = '0x6080', liquidator = false, failOwner = false, fail = null } = {}) {
  const net = N.NETWORKS.arbitrum;
  return async (url, init) => {
    const body = JSON.parse(init.body);
    if (fail) return { status: fail, headers: { get: () => null }, json: async () => ({}) };
    if (body.method === 'eth_chainId') return resp('0x' + BigInt(chainId).toString(16));
    if (body.method === 'eth_getCode') return resp(code);
    if (body.method === 'eth_blockNumber') return resp('0x2005c1a4');
    if (body.method !== 'eth_call') return rpcErr('method not found');
    const c = findCall(body.params[0].data);
    if (!c) return rpcErr('execution reverted');
    const enc = (name, value) => resp(c.iface.encodeFunctionResult(name, [value]));
    if (liquidator) {
      if (['oracle', 'pool', 'router'].includes(c.name)) return enc(c.name, '0x2Cc0Fc26eD4563A5ce5e8bdcfe1A2878676Ae156');
      if (c.name === 'minProfitBps') return enc(c.name, 10n);
      return rpcErr('execution reverted');
    }
    if (['oracle', 'pool', 'router', 'minProfitBps', 'version'].includes(c.name) && c.iface === AT.LIQUIDATOR_ABI) return rpcErr('execution reverted');
    switch (c.name) {
      case 'owner': if (failOwner) return rpcErr('execution reverted'); return enc('owner', OWNER);
      case 'paused': return enc('paused', false);
      case 'pendingOwner': return enc('pendingOwner', ZERO);
      case 'MAX_LEGS': return enc('MAX_LEGS', 5);
      case 'POOL': return enc('POOL', net.aavePool);
      case 'VAULT': return enc('VAULT', net.balancerVault);
      case 'MORPHO': return enc('MORPHO', net.morphoBlue);
      case 'V4': return enc('V4', '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32');
      case 'maxLoan': return enc('maxLoan', String(c.args[0]).toLowerCase() === net.weth.toLowerCase() ? 17655154231013573577n : 30003600433n);
      case 'allowedFactories': return enc('allowedFactories', true);
      case 'v2FeeBps': return enc('v2FeeBps', 0);
      case 'v3Lookup': return enc('v3Lookup', 0);
      case 'allowedRouters': return enc('allowedRouters', false);
      case 'version': return rpcErr('execution reverted');
      default: return rpcErr('execution reverted');
    }
  };
}

test('only the Arbitrum arbitrage contract is attached; the Base liquidator is refused, not attached', () => {
  assert.strictEqual(AT.ATTACHMENTS.length, 1);
  const a = AT.ATTACHMENTS[0];
  assert.strictEqual(a.chain, 'arbitrum');
  assert.strictEqual(a.role, 'arbitrage');
  assert.strictEqual(a.address, '0x31837899Aa8e17a5EF802A17e86149216545D076');
  assert.ok(!AT.ATTACHMENTS.some((x) => x.chain === 'base'), 'no Base contract is attached (the given Base address is the liquidator)');
  const r = AT.REFUSED.find((x) => x.chain === 'base');
  assert.ok(r, 'the Base liquidator is recorded as refused');
  assert.strictEqual(r.address, '0xb157626af1AFC4438222895540Fad665D97C807d');
  assert.strictEqual(r.role, 'liquidator');
  assert.ok(!AT.ATTACHMENTS.some((x) => x.address.toLowerCase() === r.address.toLowerCase()), 'the liquidator is never in the attachment list');
  assert.match(r.why, /liquidator/i);
});

test('readOne reads the Arbitrum arbitrage contract state from chain, read-only', async () => {
  const rpc = new MC.PacedRpc({ fetchImpl: fakeNode(), now: () => 0, sleep: async () => {} });
  const r = await AT.readOne(AT.ATTACHMENTS[0], { rpc, isoNow: Date.UTC(2026, 11, 27, 21, 0, 0) });
  assert.strictEqual(r.status, 'OK', r.why || '');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.codeSize, 2);
  assert.strictEqual(r.owner, OWNER);
  assert.strictEqual(r.paused, false);
  assert.strictEqual(r.pendingOwner, ZERO);
  assert.strictEqual(r.maxLegs, 5);
  assert.strictEqual(r.version, null, 'a V2 build has no version() getter; that is not guessed');
  assert.strictEqual(r.settings.lenders.aavePool, N.NETWORKS.arbitrum.aavePool);
  assert.strictEqual(r.settings.lenders.balancerVault, N.NETWORKS.arbitrum.balancerVault);
  assert.strictEqual(r.settings.lenders.morphoBlue, N.NETWORKS.arbitrum.morphoBlue);
  assert.strictEqual(r.settings.lenders.uniswapV4PoolManager, '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32');
  assert.strictEqual(r.settings.maxLoan.weth, '17655154231013573577');
  assert.strictEqual(r.settings.maxLoan.usdc, '30003600433');
  assert.strictEqual(r.settings.allowlist.uniswapV3Factory.allowed, true);
  assert.strictEqual(r.settings.allowlist.uniswapV3Router.allowed, false);
  assert.strictEqual(r.block, 0x2005c1a4);
});

test('a liquidator-shaped contract is refused even if it sits in the attachment list', async () => {
  const att = { chain: 'arbitrum', role: 'arbitrage', name: 'Wrong', address: '0xb157626af1AFC4438222895540Fad665D97C807d' };
  const rpc = new MC.PacedRpc({ fetchImpl: fakeNode({ liquidator: true }), now: () => 0, sleep: async () => {} });
  const r = await AT.readOne(att, { rpc });
  assert.strictEqual(r.status, 'FAILED');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.state, null);
  assert.match(r.why, /refused/i);
  assert.match(r.why, /liquidator/i);
});

test('a failed contract read is FAILED, never zero or a guessed value', async () => {
  // no code at the address
  const noCode = new MC.PacedRpc({ fetchImpl: fakeNode({ code: '0x' }), now: () => 0, sleep: async () => {} });
  const n = await AT.readOne(AT.ATTACHMENTS[0], { rpc: noCode });
  assert.strictEqual(n.status, 'FAILED');
  assert.match(n.why, /no code at/);

  // owner() does not answer
  const noOwner = new MC.PacedRpc({ fetchImpl: fakeNode({ failOwner: true }), now: () => 0, sleep: async () => {} });
  const o = await AT.readOne(AT.ATTACHMENTS[0], { rpc: noOwner });
  assert.strictEqual(o.status, 'FAILED');
  assert.strictEqual(o.ok, false);
  assert.strictEqual(o.state, null);
  assert.ok(!('owner' in o), 'a failed read does not return a zero owner');

  // every endpoint is down
  const down = new MC.PacedRpc({ fetchImpl: fakeNode({ fail: 503 }), now: () => 0, sleep: async () => {} });
  const d = await AT.readOne(AT.ATTACHMENTS[0], { rpc: down });
  assert.strictEqual(d.status, 'FAILED');
  assert.match(d.why, /FAILED: every RPC failed/);
  assert.ok(d.tried.length >= 2);

  // wrong chain answers
  const wrong = new MC.PacedRpc({ fetchImpl: fakeNode({ chainId: 1 }), now: () => 0, sleep: async () => {} });
  const w = await AT.readOne(AT.ATTACHMENTS[0], { rpc: wrong });
  assert.strictEqual(w.status, 'FAILED');
  assert.match(w.tried.join(' '), /answers as chain 1, not Arbitrum One \(42161\)/);
});
