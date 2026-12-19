'use strict';
// R-SEC-5 (READINESS.md, 2026-12-19): refuse a look-alike address (address poisoning). On 2026-12-14T23:18Z dust was
// sent to the owner wallet from 0xf98c14801d55be138b2ddce17454621566b2c362, which imitates the gas wallet
// 0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362: the same first four hex characters and the same last three. An address
// copied from the wallet's history could send money to the attacker. lib/lookalike.cjs refuses any address that shares
// its first 3 and last 3 hex characters with a wallet this install knows without being that wallet, and the places that
// take a destination or counterparty address from outside use it: the deploy preflight (owner, operator), the payout
// plan (owner, tax vault, payout wallet) and `chronos set` for a wallet key.
//
// The first tests need no library. The deploy and payout tests load lib/deploy.cjs and lib/payout.cjs, which need ethers.
const test = require('node:test');
const assert = require('node:assert');
const LA = require('../lib/lookalike.cjs');

const GAS = '0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362'; // gas wallet and operator on chain (MAINNET-STATE.md)
const DUST = '0xf98c14801d55be138b2ddce17454621566b2c362'; // the dust sender, 2026-12-14T23:18Z
const PAYOUT = '0x' + '1a'.repeat(19) + '2b';
const env = { GAS_WALLET_ADDRESS: GAS, PAYOUT_WALLET_ADDRESS: PAYOUT, TAX_RESERVE_VAULT: '0x' + '33'.repeat(20), CHRONOS_EXECUTOR_ADDRESS: GAS };
const get = (k) => env[k];

test('the known wallets are the configured public wallet addresses, each address once', () => {
  const k = LA.knownWallets(get);
  assert.deepStrictEqual(k.map((x) => x.address), [GAS, PAYOUT, env.TAX_RESERVE_VAULT].map((a) => a.toLowerCase()));
  assert.ok(k[0].name.includes('GAS_WALLET_ADDRESS') && k[0].name.includes('CHRONOS_EXECUTOR_ADDRESS'), 'one address under two keys is named by both');
  assert.deepStrictEqual(LA.knownWallets(() => 'not an address'), [], 'a value that is not an address is not a wallet');
});

test('the dust sender imitates the gas wallet; the gas wallet itself, in any case, does not', () => {
  const known = LA.knownWallets(get);
  const hit = LA.imitates(DUST, known);
  assert.ok(hit, 'the poisoner is caught');
  assert.strictEqual(hit.address, GAS.toLowerCase());
  assert.strictEqual(LA.imitates(GAS, known), null);
  assert.strictEqual(LA.imitates(GAS.toLowerCase(), known), null);
  assert.strictEqual(LA.imitates('0x' + '77'.repeat(20), known), null, 'an unrelated address passes');
  assert.strictEqual(LA.imitates('0xf98c' + '00'.repeat(17) + '00', known), null, 'the same start alone is not a look-alike');
  assert.strictEqual(LA.imitates('0x00' + '00'.repeat(17) + '6362', known), null, 'the same end alone is not a look-alike');
  assert.throws(() => LA.assertNotLookalike(DUST, known, 'payout wallet'), /payout wallet 0xf98c1480.*looks like GAS_WALLET_ADDRESS/);
  assert.strictEqual(LA.assertNotLookalike(GAS, known, 'operator'), GAS);
});

test('chronos set refuses a wallet key whose value imitates another known wallet', () => {
  assert.match(LA.checkSet('PAYOUT_WALLET_ADDRESS', DUST, get), /not saved: PAYOUT_WALLET_ADDRESS 0xf98c1480.*looks like GAS_WALLET_ADDRESS/);
  assert.strictEqual(LA.checkSet('PAYOUT_WALLET_ADDRESS', '0x' + '44'.repeat(20), get), null, 'a new, unrelated payout wallet is fine');
  assert.strictEqual(LA.checkSet('MIN_NET_PROFIT_USD', DUST, get), null, 'only wallet keys are checked');
});

test('the deploy plan refuses the dust sender as the operator, and as the owner', () => {
  const D = require('../lib/deploy.cjs');
  const art = D.artifactFor({});
  const owner = '0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a';
  const known = LA.knownWallets(get);
  const asOp = D.preflight({ art, owner, executor: DUST, chainId: 42161, known }).refusals.join('\n');
  assert.match(asOp, /look-alike address: operator 0xf98c14801d55be138b2ddce17454621566b2c362 looks like GAS_WALLET_ADDRESS/);
  const asOwner = D.preflight({ art, owner: DUST, executor: GAS, chainId: 42161, known }).refusals.join('\n');
  assert.match(asOwner, /look-alike address: owner 0xf98c1480/);
  assert.deepStrictEqual(D.preflight({ art, owner, executor: GAS, chainId: 42161, known }).refusals, [], 'the real operator is not refused');
  assert.match(D.preflight({ art, owner, executor: GAS, chainId: 42161, known }).lines.join('\n'), /look-alike of a known wallet/, 'the refusals line says so');
});

test('the payout plan refuses to send to a look-alike payout wallet or tax vault', () => {
  const PO = require('../lib/payout.cjs');
  const known = LA.knownWallets(get);
  const rows = [{ address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', symbol: 'USDC', decimals: 6, amount: 10n * 10n ** 6n, tax: 3n * 10n ** 6n, payout: 7n * 10n ** 6n }];
  const base = { rows, contract: '0x' + 'e5'.repeat(20), owner: '0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a', vault: env.TAX_RESERVE_VAULT, payout: PAYOUT, known };
  assert.strictEqual(PO.txs(base).length, 3, 'withdraw, reserve, payout');
  assert.throws(() => PO.txs({ ...base, payout: DUST }), /payout wallet 0xf98c1480.*looks like GAS_WALLET_ADDRESS/);
  assert.throws(() => PO.txs({ ...base, vault: DUST }), /tax reserve 0xf98c1480/);
});

test('being configured does not clear a poisoned address: saved as the payout wallet, it still imitates the gas wallet', () => {
  const poisoned = { ...env, PAYOUT_WALLET_ADDRESS: DUST };
  const known = LA.knownWallets((k) => poisoned[k]);
  assert.ok(known.some((k) => k.address === DUST), 'the poisoned value is one of the configured wallets');
  assert.strictEqual(LA.imitates(DUST, known).address, GAS.toLowerCase());
  assert.strictEqual(LA.imitates(GAS, known).address, DUST, 'and the two refuse each other, so neither is used until you check');
  const PO = require('../lib/payout.cjs');
  assert.throws(() => PO.txs({ rows: [], contract: '0x' + 'e5'.repeat(20), owner: '0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a', vault: env.TAX_RESERVE_VAULT, payout: DUST, known }), /payout wallet 0xf98c1480/);
});
