// PURPOSE: Registryfix.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { repairable, stuck } = require('../lib/registryfix.cjs');

const ok = { claim: { address: '0x1' }, problems: [], suggest: null };
const fixable = { claim: { address: '0x2' }, problems: ['token 0xff… not in this pool'], suggest: { address: '0x9' } };
const hopeless = { claim: { address: '0x3' }, problems: ['nothing is deployed at this address'], suggest: null };

test('only broken entries with a chain-suggested address are repairable', () => {
  assert.deepStrictEqual(repairable([ok, fixable, hopeless]).map((r) => r.claim.address), ['0x2']);
});

test('a broken entry the chain cannot repair is reported, never silently dropped', () => {
  assert.deepStrictEqual(stuck([ok, fixable, hopeless]).map((r) => r.claim.address), ['0x3']);
});

test('a clean registry has nothing to repair and nothing stuck', () => {
  assert.strictEqual(repairable([ok]).length, 0);
  assert.strictEqual(stuck([ok]).length, 0);
});

const { labelFor, relabel } = require('../lib/registryfix.cjs');
const VENUES = [{ id: 'uniswap_v3', factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984' }, { id: 'sushi_v3', factory: '0x0F9e4D49f25c4454B03c41B1f9c3B0B0A4A9d9a9' }];

test('the proven label comes from the pool factory, and a stranger factory proves nothing', () => {
  assert.strictEqual(labelFor('0x1f98431c8ad98523631ae4a59f267346ea31f984', VENUES), 'uniswap_v3');
  assert.strictEqual(labelFor('0xdeadbeef00000000000000000000000000000000', VENUES), null);
});

test('a mislabelled pool is renamed on its own line, and a correct label is left alone', () => {
  const src = [
    "  { exchange: 'SushiSwapV3', pair: 'WETH/USDC', pool: '0xAAA', fee: 500 },",
    "  { exchange: 'UniswapV3', pair: 'WBTC/WETH', pool: '0xBBB', fee: 3000 },",
  ].join('\n');
  const r = relabel(src, [
    { claim: { exchange: 'SushiSwapV3', address: '0xAAA' }, onchain: { factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984', kind: 'v3' } },
    { claim: { exchange: 'UniswapV3', address: '0xBBB' }, onchain: { factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984', kind: 'v3' } },
  ], VENUES);
  assert.strictEqual(r.changed, 1);
  assert.match(r.text, /exchange: 'uniswap_v3', pair: 'WETH\/USDC'/);
  assert.match(r.text, /exchange: 'UniswapV3', pair: 'WBTC\/WETH'/);
});
