// PURPOSE: Envprofile.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const EP = require('../lib/envprofile.cjs');
const C = require('../lib/catalog.cjs');

test('every name the setup screen accepts lands in exactly one group, at one level', () => {
  const e = EP.entries();
  assert.deepStrictEqual(e.map((x) => x.key), [...new Set(e.map((x) => x.key))], 'no name twice');
  for (const x of e) {
    assert.ok(EP.LEVELS.includes(x.level), `${x.key} has a level`);
    assert.ok(x.group && x.groupTitle && x.what, `${x.key} says what its group buys`);
  }
  const registry = new Set([...C.SECRETS.map((s) => s.key), ...C.SETTINGS.map((s) => s.key)]);
  assert.deepStrictEqual(e.map((x) => x.key).sort(), [...registry].sort(), 'the profile is total: nothing set-able is left out');
});

test('chain and state are required; research and routing are edge', () => {
  const by = Object.fromEntries(EP.entries().map((x) => [x.key, x.level]));
  assert.strictEqual(by.ARB_RPC_URL, 'required');
  assert.strictEqual(by.SUPABASE_SERVICE_KEY, 'required');
  assert.strictEqual(by.ETHERSCAN_API_KEY, 'reliability');
  assert.strictEqual(by.FIRECRAWL_API_KEY, 'edge');
});

test('an unset required name fails loudly, naming every name and the command that sets it', () => {
  assert.throws(() => EP.assertMainnet(() => ''), (e) => {
    assert.match(e.message, /mainnet cannot start/);
    assert.match(e.message, /chronos set ARB_RPC_URL/);
    assert.ok(e.envProblems.length > 1, 'every problem is listed at once, not the first one');
    return true;
  });
  // what blocks a mainnet start is required plus reliability: set all of it and nothing else
  const matters = EP.entries().filter((e) => e.level !== 'edge').map((e) => e.key);
  assert.ok(matters.length >= 2);
  assert.ok(matters.some((k) => EP.entries().find((e) => e.key === k).level === 'required'), 'required names are part of it');
  assert.doesNotThrow(() => EP.assertMainnet((k) => (matters.includes(k) ? 'set' : '')));
});

test('a value the writer would refuse is reported as malformed, not counted as set', () => {
  const r = EP.check((k) => (k === 'SUPABASE_URL' ? 'two\nlines' : ''));
  assert.ok(r.malformed.some((m) => m.key === 'SUPABASE_URL'));
});

test('the score names its basis, so the report cannot print a bare percentage', () => {
  const s = EP.score((k) => (/RPC|SUPABASE_/.test(k) ? 'x' : ''));
  for (const g of s) {
    assert.ok(g.total > 0, `${g.id} has names`);
    assert.strictEqual(g.pct, Math.round((g.set / g.total) * 100));
  }
});
