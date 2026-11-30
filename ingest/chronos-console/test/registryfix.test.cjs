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
