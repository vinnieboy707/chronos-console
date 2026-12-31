// PURPOSE: Allowwatch.test module or file in chronos-console.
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

t('wantsFor: V2 factory wants fee>0, V3 wants fee 0 (regression: V2 allowed+fee 31 must not report missing)', () => {
  const v2 = W.wantsFor({ id: 'sushi_v2', kind: 'v2', factory: '0x' + '33'.repeat(20), router: '0x' + '44'.repeat(20) });
  assert.deepStrictEqual(v2.map((x) => x.kind), ['router', 'factory']);
  assert.strictEqual(v2[1].fee, 'v2');
  const v3 = W.wantsFor({ id: 'uni', kind: 'v3', factory: '0x' + '11'.repeat(20), router: '0x' + '22'.repeat(20) });
  assert.strictEqual(v3[1].fee, 0);
});

t('check: V2 fee>0 passes, fee 0 fails; V3 fee 0 passes, fee>0 fails', async () => {
  const V2F = '0x' + '33'.repeat(20), V2R = '0x' + '44'.repeat(20);
  const V3F = '0x' + '11'.repeat(20), V3R = '0x' + '22'.repeat(20);
  const stub = (feeByAddr) => ({
    allowedRouters: async () => true,
    allowedFactories: async () => true,
    v2FeeBps: async (a) => BigInt(feeByAddr[a.toLowerCase()] ?? 0),
    v3Lookup: async () => null,
  });
  const v2w = W.wantsFor({ id: 'sushi_v2', kind: 'v2', factory: V2F, router: V2R });
  const v2ok = await W.check(stub({ [V2F.toLowerCase()]: 31 }), v2w);
  assert.strictEqual(v2ok.ok, true, 'V2 allowed with fee 31 must be ok');
  const v2bad = await W.check(stub({ [V2F.toLowerCase()]: 0 }), v2w);
  assert.strictEqual(v2bad.ok, false, 'V2 allowed with fee 0 must still be missing');
  const v3w = W.wantsFor({ id: 'uni', kind: 'v3', factory: V3F, router: V3R });
  const v3ok = await W.check(stub({ [V3F.toLowerCase()]: 0 }), v3w);
  assert.strictEqual(v3ok.ok, true, 'V3 allowed with fee 0 must be ok');
  const v3bad = await W.check(stub({ [V3F.toLowerCase()]: 30 }), v3w);
  assert.strictEqual(v3bad.ok, false, 'V3 allowed with fee 30 must be missing');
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

t('check: a read that throws is unreadable, never a false "missing" (a dead node must not fake a permission gap)', async () => {
  const F = '0x' + '11'.repeat(20), R = '0x' + '22'.repeat(20);
  const deadRpc = {
    allowedRouters: async () => { throw new Error('429 monthly capacity exceeded'); },
    allowedFactories: async () => true,
    v2FeeBps: async () => 0n,
    v3Lookup: async () => 0,
  };
  const r = await W.check(deadRpc, W.wantsFor({ id: 'uni', kind: 'v3', factory: F, router: R }));
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.missing, [], 'an unreadable read must not be reported as missing');
  assert.deepStrictEqual(r.unreadable.map((x) => x.kind), ['router']);
  const allDead = {
    allowedRouters: async () => { throw new Error('down'); },
    allowedFactories: async () => { throw new Error('down'); },
    v2FeeBps: async () => { throw new Error('down'); },
    v3Lookup: async () => { throw new Error('down'); },
  };
  const r2 = await W.check(allDead, W.wantsFor({ id: 'dromos_v3', kind: 'dromos', factory: F, router: R }));
  assert.strictEqual(r2.unreadable.length, 3);
  assert.strictEqual(r2.missing.length, 0);
  assert.match(r2.detail, /could not be read/);
});

t('check: a wrong-uppercase EIP-55 address is normalised instead of throwing (regression: pasted contract/router address)', async () => {
  const bad = '0x31837899Aa8e17a5EF802a17e86149216545D076'; // one character's case is wrong
  const good = '0x31837899Aa8e17a5EF802A17e86149216545D076';
  const seen = [];
  const stub = {
    allowedRouters: async (a) => { seen.push(a); return true; },
    allowedFactories: async (a) => { seen.push(a); return true; },
    v2FeeBps: async () => 0n,
    v3Lookup: async () => 1,
  };
  const r = await W.check(stub, W.wantsFor({ id: 'dromos_v3', kind: 'dromos', factory: bad, router: bad }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(seen[0], good, 'the read must use the canonical EIP-55 checksum');
});

// The loop guard is the pause between two reads, and it holds a floor: `--loop 100` is obeyed, `--loop 5` is not.
// The floor lives in the library so a test can prove it without waiting 30 s.
t('the loop guard holds a 30 s floor and keeps a 100 s pause', () => {
  assert.strictEqual(W.LOOP_FLOOR_SEC, 30);
  assert.strictEqual(W.loopDelaySec(100), 100, '100 s is obeyed');
  assert.strictEqual(W.loopDelaySec(30), 30);
  assert.strictEqual(W.loopDelaySec(5), 30, '5 s would hammer the node, so the floor holds');
  assert.strictEqual(W.loopDelaySec(0), 30);
  assert.strictEqual(W.loopDelaySec(-5), 30);
  assert.strictEqual(W.loopDelaySec('100'), 100, 'a number typed as text is read');
  assert.strictEqual(W.loopDelaySec(undefined), 30);
  assert.strictEqual(W.loopDelaySec(30.4), 30);
  assert.strictEqual(W.loopDelaySec(29.6), 30, 'a rounded value under the floor still holds it');
});

// The factories the old-block reports cannot name are watched, not wired: 28 addresses in, 28 allowlist reads out.
t('paperWants: one want per unnamed factory, busiest first, duplicates merged, fee left unknown', () => {
  const addr = (i) => '0x' + String(i + 1).padStart(40, '0');
  const paper = Array.from({ length: 28 }, (_, i) => ({ factory: addr(i), swaps: i + 1 }));
  paper.push({ factory: addr(27).toUpperCase().replace('0X', '0x'), swaps: 99 }); // the same factory in a second window
  const w = W.paperWants(paper);
  assert.strictEqual(w.length, 28, 'a factory seen in two windows is one factory');
  assert.strictEqual(w[0].address, addr(27), 'the busiest factory is listed first');
  assert.ok(w.every((x) => x.kind === 'factory' && x.fee === null && x.venueKind === 'unknown'), 'no fee is invented for an unknown kind');
  assert.ok(w[0].id.includes('unnamed'), w[0].id);
  assert.ok(w[0].id.includes('0028'), 'the id carries the address, not a venue name');
  assert.deepStrictEqual(W.paperWants([{ factory: 'not an address', swaps: 3 }]), [], 'a non-address is not a want');
});

// An unnamed factory is read for its allowlist bit alone: its kind is unknown, so asking v2FeeBps would invent one.
t('check: an unnamed factory reads only its allowlist bit, and a dead node is unreadable', async () => {
  const F = '0x' + String(4).padStart(40, '0');
  let feeReads = 0;
  const stub = (allowed) => ({
    allowedRouters: async () => true,
    allowedFactories: async (a) => { assert.strictEqual(a.toLowerCase(), F.toLowerCase()); return allowed; },
    v2FeeBps: async () => { feeReads += 1; return 0n; },
    v3Lookup: async () => null,
  });
  const w = W.paperWants([{ factory: F, swaps: 4 }]);
  const allowed = await W.check(stub(true), w);
  assert.strictEqual(allowed.ok, true);
  assert.deepStrictEqual(allowed.missing, []);
  const refused = await W.check(stub(false), w);
  assert.strictEqual(refused.ok, false);
  assert.strictEqual(refused.missing.length, 1);
  assert.strictEqual(refused.missing[0].have, false, 'the diff says the bit is false, not that its fee is wrong');
  assert.strictEqual(feeReads, 0, 'v2FeeBps is never read for an unknown kind');
  const dead = await W.check({ ...stub(true), allowedFactories: async () => { throw new Error('down'); } }, w);
  assert.deepStrictEqual(dead.missing, [], 'a dead node must not look like a factory that is not allowed');
  assert.strictEqual(dead.unreadable.length, 1);
});

t('a router the contract cannot call (Camelot: referrer argument) is never wanted, and its factory is', () => {
  const { wantsFor } = W;
  const v = { id: 'camelot_v2', kind: 'v2', executable: true, routerUsable: false, factory: '0x6EcCab422D763aC031210895C81787E87B43A652', router: '0xc873fEcbd354f5A56E00E710B90EF4201db2448d' };
  const w = wantsFor(v);
  assert.deepStrictEqual(w.map((x) => x.kind), ['factory'], 'no router want for a routerUsable:false venue');
  assert.strictEqual(w[0].fee, 'v2', 'V2 factory must read back a fee > 0');
  // and the deploy plan names the same thing, with the measured fee rounded up
  const D = require('../lib/deploy.cjs');
  const venues = [{ id: 'camelot_v2', kind: 'v2', executable: true, routerUsable: false, factory: v.factory }];
  const fx = D.v2Factories(venues, new Set(['camelot_v2']), { camelot_v2: 30 });
  assert.deepStrictEqual(fx.factories.map((f) => [f.id, f.fee]), [['camelot_v2', 31]], '30 bps measured → 31 on chain');
  assert.deepStrictEqual(fx.skipped, []);
  const cl = [{ id: 'dromos_v3', kind: 'dromos', executable: true, routerUsable: false, factory: '0x88a60ee77392577c355C0acb2A8d476D5a4EC03a' }];
  assert.deepStrictEqual(D.v2Factories(cl, new Set(['dromos_v3']), {}).factories.map((f) => [f.id, f.fee]), [['dromos_v3', 0]], 'CL factory fee 0');
  assert.deepStrictEqual(D.v2Lookups(cl, new Set(['dromos_v3'])).map((l) => [l.id, l.mode]), [['dromos_v3', 1]], 'CL pools resolve by tick spacing');
  // without a measured fee a routerUsable:false venue cannot be traded at all, and the plan says so instead of silently routing
  const noFee = D.v2Factories(venues, new Set(['camelot_v2']), {});
  assert.deepStrictEqual(noFee.skipped, ['camelot_v2']);
});
