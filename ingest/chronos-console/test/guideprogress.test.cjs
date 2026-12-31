// PURPOSE: Guideprogress.test module or file in chronos-console.
'use strict';
// The walkthrough records what the owner confirms, and refuses to record what it does not know. These tests drive the
// progress file directly and the run loop with a supplied ask/confirm pair, so no terminal and no model are needed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../lib/guide.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-guide-'));

test('a device with no progress file reports nothing done, and does not throw', () => {
  const dir = tmp();
  assert.deepEqual(G.load(dir), { done: {} });
  const s = G.status({}, { dataDir: dir });
  assert.equal(s.done, 0);
  assert.equal(s.remaining, s.steps);
  assert.equal(s.percent, 0);
});

test('confirming a step stores its time and proof, and the status counts it once', () => {
  const dir = tmp();
  G.complete('node', { proof: 'ARB_RPC_URL set, chronos env shows 1 of 1', at: '2026-12-05T10:00:00.000Z', dataDir: dir });
  const s = G.status({}, { dataDir: dir });
  assert.equal(s.done, 1);
  assert.equal(s.remaining, s.steps - 1);
  const row = s.rows.find((r) => r.id === 'node');
  assert.equal(row.done, true);
  assert.equal(row.confirmedAt, '2026-12-05T10:00:00.000Z');
  assert.match(row.proof, /ARB_RPC_URL/);
  assert.deepEqual(G.load(dir).done.node.at, '2026-12-05T10:00:00.000Z');
});

test('an unknown step is refused instead of stored', () => {
  const dir = tmp();
  assert.throws(() => G.complete('teleport', { dataDir: dir }), /no such step/);
  assert.deepEqual(G.load(dir).done, {});
});

test('a step the environment already satisfies counts as done without a record', () => {
  const dir = tmp();
  const state = { value: (k) => (k === 'ARB_RPC_URL' || k === 'ARB_PRIVATE_RPC' ? 'https://example.invalid' : '') };
  const s = G.status(state, { dataDir: dir });
  assert.equal(s.rows.find((r) => r.id === 'node').done, true);
  assert.equal(s.rows.find((r) => r.id === 'node').confirmedAt, null);
});

test('the run loop records a confirmation and skips a step marked skip', async () => {
  const dir = tmp();
  const out = [];
  const asked = [];
  const r = await G.run({
    dataDir: dir,
    state: {},
    tty: true,
    out: (l) => out.push(l),
    ask: async () => { const a = asked.length ? 's' : ''; asked.push(1); return a; },
    draft: async () => null,
    confirm: async (step) => (step.id === 'node' ? { done: true, proof: 'node answers chain 42161' } : 'skip'),
  });
  assert.equal(G.load(dir).done.node.proof, 'node answers chain 42161');
  assert.ok(r.confirmed.node);
  assert.ok(!G.load(dir).done.state, 'a skipped step is not recorded');
  assert.ok(out.join('\n').includes('recorded as done'));
});

test('the progress file is written with owner-only permissions and survives a re-read', () => {
  const dir = tmp();
  G.complete('witness', { dataDir: dir });
  const mode = fs.statSync(G.progressFile(dir)).mode & 0o777;
  assert.equal(mode, 0o600);
  assert.equal(G.load(dir).done.witness !== undefined, true);
});
