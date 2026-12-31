// PURPOSE: Telemetry.test module or file in chronos-console.
'use strict';
// The record's proof: it stores names and timings, never a value; it attributes a call only to a host that can use one
// key; it reports idle, working, failing and recovered from the events themselves; and the pacer, which every provider
// call passes through, writes one event per call.
const os = require('os');
const fs = require('fs');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-telemetry-'));
process.env.CHRONOS_DATA_DIR = dir;
const test = require('node:test');
const assert = require('node:assert');
const T = require('../lib/telemetry.cjs');
const { ApiPacer } = require('../lib/apipace.cjs');

const reset = () => T.reset({ dataDir: dir });

test('an event keeps only its allowlisted fields', () => {
  reset();
  const rec = T.note({ kind: 'api', host: 'api.example.test', ms: 12, ok: true, cookie: 'session=abc', extra: 1 }, { dataDir: dir });
  assert.equal(rec.host, 'api.example.test');
  assert.equal(rec.cookie, undefined);
  assert.equal(rec.extra, undefined);
  assert.ok(rec.at);
  assert.throws(() => T.note({ kind: 'nonsense' }, { dataDir: dir }), /kind must be one of/);
});

test('a value that looks like a key is replaced, and the record says it was', () => {
  reset();
  const secret = '0x' + 'a'.repeat(64);
  const rec = T.note({ kind: 'error', note: `failed with ${secret}` }, { dataDir: dir });
  assert.equal(rec.note, T.REDACTED);
  assert.equal(rec.redacted, true);
  assert.ok(!fs.readFileSync(T.file(dir), 'utf8').includes(secret));
});

test('a call is attributed to a credential only where the host can use just one', () => {
  assert.equal(T.keyForHost('api.etherscan.io'), 'ETHERSCAN_API_KEY');
  assert.equal(T.keyForHost('api-arbitrum.blockscout.com'), 'ETHERSCAN_API_KEY');
  assert.equal(T.keyForHost('openrouter.ai'), 'OPENROUTER_API_KEY');
  assert.equal(T.keyForHost('arb1.arbitrum.io'), null, 'a node with a keyless url is not attributed');
  reset();
  assert.equal(T.note({ kind: 'api', host: 'api.etherscan.io', ok: true }, { dataDir: dir }).key, 'ETHERSCAN_API_KEY');
  assert.equal(T.note({ kind: 'api', host: 'arb1.arbitrum.io', ok: true }, { dataDir: dir }).key, undefined);
});

test('reports, activation events and failures are counted apart from calls', () => {
  reset();
  T.note({ kind: 'api', host: 'api.etherscan.io', ms: 40, ok: true }, { dataDir: dir });
  T.note({ kind: 'api', host: 'api.etherscan.io', ms: 60, ok: false, status: '429' }, { dataDir: dir });
  T.note({ kind: 'stage', stage: 'node', ok: true }, { dataDir: dir });
  T.note({ kind: 'report', route: 'brief', calls: 2 }, { dataDir: dir });
  const s = T.summary({ dataDir: dir });
  assert.equal(s.calls, 2);
  assert.equal(s.failed, 1);
  assert.equal(s.stages, 1);
  assert.equal(s.byKey[0].id, 'ETHERSCAN_API_KEY');
  assert.equal(s.byKey[0].errorRatePct, 50);
  assert.equal(s.byHost[0].p95, 60);
});

test('the record is idle when only reports were written, and error when the last events failed', () => {
  reset();
  T.note({ kind: 'report', route: 'brief' }, { dataDir: dir });
  assert.equal(T.gauge({ dataDir: dir }).state, 'idle', 'a report is not work on a credential');
  T.note({ kind: 'api', host: 'api.etherscan.io', ok: false, status: '401' }, { dataDir: dir });
  const g = T.gauge({ dataDir: dir });
  assert.equal(g.state, 'error');
  assert.match(g.explain, /ETHERSCAN_API_KEY|last failure/);
  assert.equal(g.lastFailure.key, 'ETHERSCAN_API_KEY');
});

test('a success after a failure reads as recovered, and a fresh call reads as active', () => {
  reset();
  T.note({ kind: 'api', host: 'api.etherscan.io', ok: false }, { dataDir: dir });
  T.note({ kind: 'api', host: 'api.etherscan.io', ok: true }, { dataDir: dir });
  const g = T.gauge({ dataDir: dir });
  assert.ok(['recovered', 'active'].includes(g.state), g.state);
  T.note({ kind: 'api', host: 'openrouter.ai', ok: true }, { dataDir: dir });
  assert.equal(T.gauge({ dataDir: dir }).state, 'active');
});

test('the meter compares the calls of the last minute with the gap the pacer applies', () => {
  reset();
  for (let i = 0; i < 3; i++) T.note({ kind: 'api', host: 'openrouter.ai', ok: true }, { dataDir: dir });
  const rows = T.meter({ dataDir: dir });
  const row = rows.find((r) => r.host === 'openrouter.ai');
  assert.ok(row.used >= 3);
  assert.ok(row.budget === null || row.budget > 0, 'a budget is either published by the index or absent');
  assert.ok(row.usagePct === null || (row.usagePct >= 0 && row.usagePct <= 100));
});

test('the pacer writes one event per call, success and failure, without failing the call itself', async () => {
  reset();
  const pacer = new ApiPacer({ now: () => Date.now() });
  const out = await pacer.run('https://api.etherscan.io/api', async () => 'ok');
  assert.equal(out, 'ok');
  await assert.rejects(pacer.run('https://api.etherscan.io/api', async () => { throw new Error('429 rate limit'); }), /429/);
  const { events } = T.read({ dataDir: dir });
  const api = events.filter((e) => e.kind === 'api');
  assert.equal(api.length, 2);
  assert.equal(api[0].ok, true);
  assert.equal(api[1].ok, false);
  assert.equal(api[1].key, 'ETHERSCAN_API_KEY');
  assert.match(api[1].status, /429/);
  const s = T.summary({ dataDir: dir });
  assert.equal(s.calls, 2);
  assert.equal(s.failed, 1);
});

test('a record that cannot be written is kept on the pacer, not swallowed', async () => {
  const pacer = new ApiPacer({ now: () => Date.now() });
  const real = T.note;
  T.note = () => { throw new Error('disk full'); };
  try {
    const out = await pacer.run('https://api.example.test/x', async () => 'still works');
    assert.equal(out, 'still works', 'the provider call is not failed by the record');
    assert.match(pacer.status()[0].recordError, /disk full/);
  } finally { T.note = real; }
});

test('an unreadable line is counted and reported, never skipped in silence', () => {
  reset();
  fs.appendFileSync(T.file(dir), '{not json}\n');
  T.note({ kind: 'api', host: 'api.example.test', ok: true }, { dataDir: dir });
  const s = T.summary({ dataDir: dir });
  assert.equal(s.bad, 1);
  assert.equal(s.calls, 1);
});
