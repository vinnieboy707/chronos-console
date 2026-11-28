'use strict';
// lib/allowwatch.cjs: the Dromos diff — pure logic, no chain (the chain read-back is proven by the live check).
const t = require('node:test');
const assert = require('node:assert');
const W = require('../lib/allowwatch.cjs');

t('wantsFor: router + factory + lookup for a CL venue, router only otherwise', () => {
  const d = W.wantsFor({ id: 'dromos_v3', kind: 'dromos', factory: '0x88a60ee77392577c355C0acb2A8d476D5a4EC03a', router: '0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418' });
  assert.deepStrictEqual(d.map((x) => x.kind), ['router', 'factory', 'lookup']);
  assert.strictEqual(d[1].fee, 0); assert.strictEqual(d[2].mode, 1);
  const v3 = W.wantsFor({ id: 'uni', kind: 'v3', factory: '0x' + '11'.repeat(20), router: '0x' + '22'.repeat(20) });
  assert.deepStrictEqual(v3.map((x) => x.kind), ['router', 'factory']);
  assert.deepStrictEqual(W.wantsFor({ id: 'x', kind: 'v2' }), [], 'nothing addressable: no wants');
});

t('check: empty diff when everything reads back true; lists each miss', async () => {
  const F = '0x88a60ee77392577c355C0acb2A8d476D5a4EC03a', R = '0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418';
  const stub = (routers, factories, lookups) => ({
    allowedRouters: async (a) => !!routers[a.toLowerCase()],
    allowedFactories: async (a) => !!factories[a.toLowerCase()],
    v2FeeBps: async () => 0n,
    v3Lookup: async (a) => (lookups[a.toLowerCase()] === undefined ? null : BigInt(lookups[a.toLowerCase()])),
  });
  const wants = W.wantsFor({ id: 'dromos_v3', kind: 'dromos', factory: F, router: R });
  const all = await W.check(stub({ [R.toLowerCase()]: 1 }, { [F.toLowerCase()]: 1 }, { [F.toLowerCase()]: 1 }), wants);
  assert.strictEqual(all.ok, true); assert.deepStrictEqual(all.missing, []);
  const none = await W.check(stub({}, {}, {}), wants);
  assert.strictEqual(none.ok, false); assert.strictEqual(none.missing.length, 3);
  assert.deepStrictEqual(none.missing.map((x) => x.kind), ['router', 'factory', 'lookup']);
  const partial = await W.check(stub({ [R.toLowerCase()]: 1 }, { [F.toLowerCase()]: 1 }, {}), wants);
  assert.strictEqual(partial.ok, false);
  assert.deepStrictEqual(partial.missing.map((x) => x.kind), ['lookup'], 'router+factory done, lookup still missing');
});
