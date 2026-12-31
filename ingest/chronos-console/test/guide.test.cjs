// PURPOSE: Guide.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/guide.cjs');

test('the walkthrough is numbered in full and every step says what it buys', () => {
  const s = G.steps({ value: () => '' });
  assert.ok(s.length >= 6, 'a walkthrough that skips the deploy or the device step is not a walkthrough');
  s.forEach((x, i) => {
    assert.strictEqual(x.n, i + 1);
    assert.strictEqual(x.of, s.length);
    assert.ok(x.title && x.why, `${x.id} explains itself`);
    assert.ok(/^https:\/\//.test(x.href), `${x.id} links to the page where it happens`);
  });
  assert.deepStrictEqual([...new Set(s.map((x) => x.n))], s.map((_, i) => i + 1));
});

test('a step is skipped only because the code says it is behind us', () => {
  const read = (k) => (['ARB_RPC_URL', 'ARB_PRIVATE_RPC', 'ETHERSCAN_API_KEY'].includes(k) ? 'set' : '');
  const s = G.steps({ value: read });
  assert.strictEqual(s.find((x) => x.id === 'node').done(), true);
  assert.strictEqual(s.find((x) => x.id === 'witness').done(), true);
  assert.strictEqual(s.find((x) => x.id === 'state').done(), false);
});

test('the link degrades to a plain url instead of vanishing', () => {
  assert.match(G.link('https://example.com/x', 'x', false), /x \(https:\/\/example\.com\/x\)/);
  assert.match(G.link('https://example.com/x', 'x', true), /\x1b\]8;;https:\/\/example\.com\/x/);
});

test('without a model key the step says so and offers no invented answer', async () => {
  const lines = [];
  const r = await G.run({
    state: { value: () => '' }, tty: true, links: false,
    out: (l) => lines.push(l), ask: async () => '', draft: async () => null,
  });
  assert.ok(lines.some((l) => /no model key is set/.test(l)), 'absence is stated');
  assert.ok(r.answers.every((a) => a.answer === ''), 'nothing was answered for the owner');
});

test('a step that moves money is never executed here', async () => {
  const lines = [];
  let _executed = 0;
  const r = await G.run({
    state: { value: (k) => (k === 'ARB_RPC_URL' || k === 'ARB_PRIVATE_RPC' || k === 'SUPABASE_URL' || k === 'SUPABASE_SERVICE_KEY' || k === 'ETHERSCAN_API_KEY' || k === 'OPENROUTER_API_KEY' ? 'set' : '') },
    tty: true, links: false, out: (l) => lines.push(l), ask: async () => { _executed++; return ''; }, draft: async () => 'draft',
  });
  assert.ok(lines.some((l) => /moves money: the guide will not run this/.test(l)));
  assert.ok(r.answers.some((a) => a.id === 'deploy'), 'the deploy step is offered, not taken');
});

test('a non-interactive shell is refused with the reason, never hung', async () => {
  await assert.rejects(() => G.run({ tty: false }), /needs a terminal/);
});
