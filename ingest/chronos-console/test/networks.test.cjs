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

// The keyless fallbacks (lib/networks.cjs PUBLIC_RPCS) are facts measured on 2026-12-05, not guesses: each records the
// eth_getLogs width it accepted and what it answered. OP Mainnet has none measured, so it claims none.
test('every keyless fallback is measured, and says the range it accepts', () => {
  for (const net of Object.values(N.NETWORKS)) {
    for (const p of net.publicRpcs) {
      assert.match(p.url, /^https:\/\//, `${net.name} ${p.name} is an https endpoint`);
      assert.ok(Number.isFinite(p.logsBlocks) && p.logsBlocks >= 0, `${net.name} ${p.name} records the range it accepts (0 = no logs)`);
      assert.ok(p.note, `${net.name} ${p.name} says what it answered (a refusal counts as an answer)`);
      if (p.logsBlocks === 0) assert.match(p.note, /refus|did not answer/, `${net.name} ${p.name} says why it carries no logs`);
    }
  }
  assert.deepStrictEqual(N.fallbackRpcs('arbitrum', {}).map((e) => e.name).slice(0, 4), ['Arbitrum sequencer', 'PublicNode', 'dRPC', 'LlamaRPC']);
  assert.ok(!N.fallbackRpcs('arbitrum', {}).some((e) => /Ankr/.test(e.name)), 'Ankr refuses keyless calls, so it is not in the chain');
  assert.ok(N.fallbackRpcs('arbitrum', { ANKR_ARB_URL: 'https://rpc.ankr.com/arbitrum?key=k' }).some((e) => /Ankr/.test(e.name)), 'your own Ankr url puts it back');
  assert.deepStrictEqual(N.fallbackRpcs('base', {}).map((e) => e.name), ['Base (base.org)', 'PublicNode', 'dRPC']);
  assert.strictEqual(N.fallbackRpcs('arbitrum', {}).find((e) => e.name === 'PublicNode').logsBlocks, 0, 'PublicNode Arbitrum answered eth_getLogs with HTTP 403: no log read is routed there');
  assert.deepStrictEqual(N.fallbackRpcs(N.READ_CHAINS.ethereum, {}).map((e) => e.name), ['PublicNode', 'dRPC', '1RPC', 'LlamaRPC'], 'Ethereum has its own keyless list');
  assert.strictEqual(N.resolve('ethereum'), null, 'Ethereum is read, never resolved as a chain to trade');
  assert.deepStrictEqual(N.fallbackRpcs('base', { ALCHEMY_API_KEY: 'a'.repeat(32) })[0].name, 'Alchemy (ALCHEMY_API_KEY)', 'a free key you set is a node on every chain it serves, before the keyless ones');
  assert.strictEqual(N.fallbackRpcs('base', {})[0].logsBlocks, 0, 'base.org answers head/eth_call but refuses logs: the log reader moves on');
  assert.strictEqual(N.fallbackRpcs('base', {})[1].logsBlocks, 10000, 'base-rpc.publicnode.com accepts 10,000 blocks');
  assert.strictEqual(N.fallbackRpcs('arbitrum', {}).find((e) => e.name === 'LlamaRPC').answers, false, 'a listed endpoint that did not answer is never asked');
  assert.deepStrictEqual(N.fallbackRpcs('optimism', {}), [], 'no endpoint is claimed for a chain none was measured on');
  assert.deepStrictEqual(N.fallbackRpcs('solana', {}), [], 'an unknown chain never resolves to a list');
});

test('the node you set is asked first, once, and the measured endpoints follow it', () => {
  const eps = N.fallbackRpcs('base', { BASE_RPC_URL: 'https://mainnet.base.org' });
  assert.strictEqual(eps.length, 3, 'the same url is never asked twice');
  assert.strictEqual(new Set(eps.map((e) => e.url)).size, eps.length);
  assert.deepStrictEqual([eps[0].name, eps[0].url], ['BASE_RPC_URL', 'https://mainnet.base.org']);
  const mine = N.fallbackRpcs('arbitrum', { ARB_RPC_URL: 'https://arb-one.example/rpc' });
  assert.strictEqual(mine[0].url, 'https://arb-one.example/rpc', 'what you pay for answers first');
  assert.strictEqual(mine.length, 5, 'your node plus the four keyless ones');
  assert.ok(mine.every((e) => /^https:\/\//.test(e.url)), 'a plain http node is not a fallback');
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
