'use strict';
// Calls helpers the integrity check found untested, money and refusals first: the execution policy that decides
// whether a send may happen, the loop key that makes one arbitrage route one route, and the refusal a wrong key gets.
// Every test asserts behaviour: a default, a named problem, a rotation.
const test = require('node:test');
const assert = require('node:assert/strict');

const { POLICY, readExecPolicy } = require('../lib/execpolicy.cjs');
const { loopKey } = require('../lib/cycles.cjs');
const { refused } = require('../lib/beat.cjs');

test('the execution policy falls back to every default when nothing is set', () => {
  const r = readExecPolicy(() => undefined);
  for (const s of POLICY) assert.equal(r.policy[s.key], s.def, `${s.key} defaults to ${s.def}`);
  assert.deepEqual(r.problems, []);
});

test('the execution policy refuses an unusable value, names it, and keeps the default', () => {
  const s = POLICY.find((x) => x.oneOf && x.oneOf.length > 0) || POLICY[0];
  const bad = s.oneOf ? 'not-a-choice' : String(s.max + 1000);
  const r = readExecPolicy((k) => (k === s.key ? bad : undefined));
  assert.equal(r.policy[s.key], s.def, 'an unusable value never reaches a send');
  assert.equal(r.problems.length, 1);
  assert.ok(r.problems[0].includes(s.key), 'the problem names the setting');
});

test('a loop key is the same whichever edge the loop starts at, and it says where it started', () => {
  const a = { m: { id: 'uni' }, tin: 'usdc' };
  const b = { m: { id: 'aero' }, tin: 'weth' };
  const fromA = loopKey([a, b]);
  assert.equal(fromA.key, 'aero:weth>uni:usdc');
  assert.equal(fromA.at, 1);
  const fromB = loopKey([b, a]);
  assert.equal(fromB.key, fromA.key, 'one loop is one key');
  assert.equal(fromB.at, 0);
});

test('the wrong-key refusal names the key and says which kind of key is wanted', () => {
  const text = refused('SUPABASE_SECRET_KEY');
  assert.match(text, /SUPABASE_SECRET_KEY/);
  assert.match(text, /apikey header/);
  assert.match(text, /sb_secret_/);
});
