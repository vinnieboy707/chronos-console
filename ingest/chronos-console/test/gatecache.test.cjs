// PURPOSE: Gatecache.test module or file in chronos-console.
'use strict';
// The gate cache may only ever skip work on bytes it has already proved. These tests pin the three ways that could go
// wrong: a changed input must miss, a failure must never be stored, and a missing entry must rerun.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../lib/gatecache.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gc-'));

test('fingerprint: identical bytes match, one changed byte does not, a missing input is part of the identity', () => {
  const d = tmp(); const a = path.join(d, 'a.txt'); const b = path.join(d, 'b.txt');
  fs.writeFileSync(a, 'one'); fs.writeFileSync(b, 'two');
  const f1 = G.fingerprint([a, b]);
  assert.strictEqual(G.fingerprint([a, b]), f1, 'same bytes, same fingerprint');
  assert.strictEqual(G.fingerprint([b, a]), f1, 'order does not matter');
  fs.writeFileSync(a, 'one ');
  assert.notStrictEqual(G.fingerprint([a, b]), f1, 'one byte changed the fingerprint');
  const f2 = G.fingerprint([a, b]);
  assert.notStrictEqual(G.fingerprint([a, b, path.join(d, 'missing')]), f2, 'a new input changes the identity');
  assert.notStrictEqual(G.fingerprint([a, b], 'salt'), f2, 'a salt changes the identity');
});

test('a pass is reused only for the exact fingerprint; a miss and a dropped entry rerun', () => {
  const c = { v: 1, steps: {} };
  G.put(c, 'tests', 'fp1', '390 passed', '2026-11-30T05:00:00.000Z');
  assert.deepStrictEqual(G.get(c, 'tests', 'fp1'), { at: '2026-11-30T05:00:00.000Z', detail: '390 passed' });
  assert.strictEqual(G.get(c, 'tests', 'fp2'), null, 'different inputs never reuse a verdict');
  assert.strictEqual(G.get(c, 'docs', 'fp1'), null, 'a different step never reuses another verdict');
  G.drop(c, 'tests');
  assert.strictEqual(G.get(c, 'tests', 'fp1'), null, 'a dropped entry reruns');
  assert.strictEqual(G.get({ steps: { x: { fp: 'f', ok: false } } }, 'x', 'f'), null, 'a failure is never reused');
});

test('the cache round-trips through data/gate-cache.json and survives a corrupt file', () => {
  const d = tmp();
  const c = G.load(d);
  G.put(c, 'syntax', 'fp9', 'all parse');
  assert.strictEqual(G.save(d, c), true);
  assert.deepStrictEqual(G.get(G.load(d), 'syntax', 'fp9').detail, 'all parse');
  fs.writeFileSync(path.join(d, 'data', G.FILE), 'not json');
  assert.deepStrictEqual(G.load(d).steps, {}, 'a corrupt cache is empty, never trusted');
  assert.deepStrictEqual(G.load(tmp()).steps, {}, 'no cache file is empty');
});
