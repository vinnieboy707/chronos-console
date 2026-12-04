'use strict';
// Chains are only added when the console can say something true about them: a registry entry is not a working venue,
// so verification must fail loudly on a wrong RPC or a dead address, and no chain but Arbitrum may claim to be
// tradeable. A fabricated "ok" here would let the console quote on a chain it cannot send on.
const test = require('node:test');
const assert = require('node:assert');
const { ethers } = require('ethers');
const N = require('../lib/networks.cjs');

// a provider that answers exactly what a test tells it to
const fake = (id, codes = {}) => ({
  send: async () => '0x' + BigInt(id).toString(16),
  getCode: async (a) => codes[a] || '0x',
});

test('every chain has a unique id, a full address set, and a live-looking RPC', () => {
  const all = Object.values(N.NETWORKS);
  assert.strictEqual(new Set(all.map((n) => n.id)).size, all.length, 'no two chains share a chain id');
  assert.deepStrictEqual(all.map((n) => n.id).sort((a, b) => a - b), [10, 8453, 42161], 'OP Mainnet, Base, Arbitrum One');
  for (const n of all) {
    for (const c of N.CONTRACTS) {
      if (n[c] === null) continue; // recorded absent on this chain: no address is better than a guessed one
      assert.match(n[c], /^0x[0-9a-fA-F]{40}$/, `${n.name} ${c} is an address`);
      assert.strictEqual(ethers.getAddress(n[c]), n[c], `${n.name} ${c} is checksummed`);
    }
    assert.ok(n.aavePool, `${n.name} has the Aave pool it would lend from`);
    assert.match(n.publicRpc, /^https:\/\//);
    assert.ok(n.rpcEnv.length, `${n.name} names the env var for its RPC`);
  }
  // the superchain predeploy is the same address on both OP-Stack chains; Arbitrum has its own WETH
  assert.strictEqual(N.NETWORKS.base.weth, N.NETWORKS.optimism.weth);
  assert.notStrictEqual(N.NETWORKS.arbitrum.weth, N.NETWORKS.base.weth);
});

test('only Arbitrum One is tradeable, and it says why the others are not', () => {
  assert.strictEqual(N.tradeable(N.NETWORKS.arbitrum, { CHRONOS_FLASH_ARB_ADDRESS: '0x31837899Aa8e17a5EF802A17e86149216545D076' }).ok, true);
  const base = N.tradeable(N.NETWORKS.base, {});
  assert.strictEqual(base.ok, false);
  assert.match(base.why, /no ChronosFlashArb deployed/);
  const arb = N.tradeable(N.NETWORKS.arbitrum, {});
  assert.strictEqual(arb.ok, false);
  assert.match(arb.why, /CHRONOS_FLASH_ARB_ADDRESS/);
  assert.match(arb.fix, /chronos set/);
});

test('resolve accepts names, aliases and ids, and refuses what it does not know', () => {
  assert.strictEqual(N.resolve('base').id, 8453);
  assert.strictEqual(N.resolve('OP').id, 10);
  assert.strictEqual(N.resolve('8453').name, 'Base');
  assert.strictEqual(N.resolve(undefined).id, 42161, 'the default is the chain this install trades on');
  assert.strictEqual(N.resolve('solana'), null, 'an unknown chain is null, never a guess');
  // a resolved network is matched to its table row by chain id: the row carries `key`, the network does not
  const rows = N.list({});
  for (const r of rows) assert.strictEqual(N.resolve(r.key).id, r.chainId, `${r.key} resolves to its own row`);
  assert.strictEqual(rows.filter((r) => r.chainId === N.resolve('base').id).length, 1, '--chain base selects exactly one row');
});

test('verification asks the chain and reports each check, including a wrong RPC', async () => {
  const base = N.NETWORKS.base;
  const good = await N.verify(fake(base.id, Object.fromEntries(N.CONTRACTS.map((c) => [base[c], '0x6080']))), base);
  assert.strictEqual(good.ok, true);
  assert.strictEqual(good.checks.length, 1 + N.CONTRACTS.length);
  assert.ok(good.checks.every((c) => c.ok));

  const wrong = await N.verify(fake(42161), base);
  assert.strictEqual(wrong.ok, false, 'an Arbitrum RPC answering for Base is a failure');
  assert.match(wrong.checks.find((c) => c.what === 'chainId').detail, /reports 42161/);
  assert.strictEqual(wrong.checks.length, 1, 'only the id is reported: no address is probed against the wrong chain');

  const op = N.NETWORKS.optimism;
  const withAbsent = await N.verify(fake(op.id, Object.fromEntries(N.CONTRACTS.filter((c) => op[c]).map((c) => [op[c], '0x6080']))), op);
  assert.strictEqual(withAbsent.ok, true, 'a contract that is absent by record does not fail the chain');
  const absent = withAbsent.checks.find((c) => c.what === 'morphoBlue');
  assert.strictEqual(absent.absent, true);
  assert.match(absent.detail, /not deployed on this chain/);

  const dead = await N.verify(fake(base.id, { [base.aavePool]: '0x6080' }), base);
  assert.strictEqual(dead.ok, false);
  const missing = dead.checks.filter((c) => !c.ok).map((c) => c.what);
  assert.ok(missing.includes('morphoBlue') && missing.includes('weth'), 'every dead address is named');
  assert.match(dead.checks.find((c) => c.what === 'aavePool').detail, /bytes at/);
});

test('the list is a truthful table, and an unset contract is null rather than invented', () => {
  const rows = N.list({ BASE_RPC_URL: 'https://example.invalid' });
  assert.strictEqual(rows.length, 3);
  const b = rows.find((r) => r.key === 'base');
  assert.strictEqual(b.rpc, 'https://example.invalid');
  assert.strictEqual(b.rpcFromEnv, true);
  assert.strictEqual(b.contract, null, 'no contract on Base until one is deployed');
  const a = rows.find((r) => r.key === 'arbitrum');
  assert.strictEqual(a.rpcFromEnv, false);
  assert.match(a.rpc, /arb1\.arbitrum\.io/);
});
