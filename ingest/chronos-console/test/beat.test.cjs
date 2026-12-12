'use strict';
// The heartbeat's proof (lib/beat.cjs): one pass writes one row with service, mode, pass, last block and time before
// the pass does any work, so a crash still leaves it; a failed insert is logged and the loop carries on; the stale check
// fails on an old row and passes on a fresh one. No network: a stand-in fetch plays PostgREST, and no key value here is
// a real one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const B = require('../lib/beat.cjs');

const NOW = Date.parse('2026-12-12T10:00:00.000Z');
const ENV = { SUPABASE_URL: 'https://project.supabase.co/', SUPABASE_SERVICE_KEY: 'test-service-key-not-real' };
const get = (k) => ENV[k];
const answer = (body) => ({ ok: true, status: 200, json: async () => body });

function fakeFetch(reply) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, opts, body: opts.body ? JSON.parse(opts.body) : null });
    return reply(calls.length, url, opts);
  };
  return { calls, fetchImpl };
}

test('one pass writes one row, before the work, with service, mode, pass, last block and time', async () => {
  const f = fakeFetch(() => answer([]));
  const beat = B.createBeat({ get, service: 'chronos-engine@test', version: '9.9.9', fetchImpl: f.fetchImpl, log: () => {} });
  const order = [];
  const onePass = async (n) => { await beat.write({ pass: n, mode: 'SHADOW', lastBlock: 123456 + n, now: NOW }); order.push('work'); };

  await onePass(7);

  assert.deepStrictEqual(order, ['work'], 'the write is finished before the work starts');
  assert.strictEqual(f.calls.length, 1, 'one pass, one row');
  assert.strictEqual(f.calls[0].url, 'https://project.supabase.co/rest/v1/heartbeats?on_conflict=service');
  assert.strictEqual(f.calls[0].opts.method, 'POST');
  assert.strictEqual(f.calls[0].opts.headers.prefer, 'resolution=merge-duplicates,return=minimal', 'the row replaces this service\'s own row');
  const row = f.calls[0].body[0];
  assert.deepStrictEqual(Object.keys(row).sort(), ['detail', 'mode', 'service', 'ts', 'version']);
  assert.strictEqual(row.service, 'chronos-engine@test');
  assert.strictEqual(row.mode, 'SHADOW');
  assert.strictEqual(row.ts, '2026-12-12T10:00:00.000Z');
  assert.strictEqual(row.detail.pass, 7);
  assert.strictEqual(row.detail.lastBlock, 123463);
  assert.strictEqual(row.version, '9.9.9');

  await onePass(8);
  assert.strictEqual(f.calls.length, 2);
  assert.strictEqual(f.calls[1].body[0].detail.pass, 8, 'the next pass says it is the next pass');
  assert.ok(!f.calls[0].url.includes(ENV.SUPABASE_SERVICE_KEY), 'the key is never in the url');
  assert.strictEqual(f.calls[0].opts.headers.apikey, ENV.SUPABASE_SERVICE_KEY, 'the key travels in a header');
});

test('the row is in the table when the pass crashes mid-work', async () => {
  const f = fakeFetch(() => answer([]));
  const beat = B.createBeat({ get, service: 'chronos-engine@test', version: '1.0.0', fetchImpl: f.fetchImpl });
  const crashy = async () => { await beat.write({ pass: 3, mode: 'SHADOW', lastBlock: 999, now: NOW }); throw new Error('the scan died'); };
  await assert.rejects(crashy(), /the scan died/);
  assert.strictEqual(f.calls.length, 1, 'the evidence was written before the crash');
  assert.strictEqual(f.calls[0].body[0].detail.pass, 3);
});

test('a failed insert is logged and the loop carries on; nothing is thrown at the caller', async () => {
  const lines = [];
  const refused = fakeFetch(() => ({ ok: false, status: 500, json: async () => ({}) }));
  const beat = B.createBeat({ get, service: 'chronos-engine@test', version: '1.0.0', fetchImpl: refused.fetchImpl, log: (m) => lines.push(m) });
  const results = [];
  for (let n = 1; n <= 3; n++) {
    const r = await beat.write({ pass: n, mode: 'SHADOW', lastBlock: n, now: NOW });
    results.push(r.ok);
    if (!r.ok) lines.push(`pass ${n} carried on: ${r.why}`);
  }
  assert.deepStrictEqual(results, [false, false, false], 'every pass reported the failure');
  assert.strictEqual(refused.calls.length, 3, 'every pass still tried');
  assert.deepStrictEqual(lines, ['pass 1 carried on: HTTP 500', 'pass 2 carried on: HTTP 500', 'pass 3 carried on: HTTP 500']);

  const dead = B.createBeat({ get, service: 's', fetchImpl: async () => { throw new Error('network down'); } });
  const r = await dead.write({ pass: 1 });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /network down/);
  assert.ok(!JSON.stringify(r).includes(ENV.SUPABASE_SERVICE_KEY), 'no key in what is reported');
});

test('with no service key the row goes to the device-signed queue, and the failure still returns', async () => {
  const queued = [];
  const beat = B.createBeat({ get: () => undefined, service: 'chronos-engine@test', version: '1', fetchImpl: async () => { throw new Error('must not be called'); }, sync: { enqueue: (t, row) => queued.push([t, row]) } });
  const r = await beat.write({ pass: 4, mode: 'SHADOW', lastBlock: 42, now: NOW });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.queued, true);
  assert.match(r.why, /SUPABASE_SERVICE_KEY/);
  assert.strictEqual(queued.length, 1);
  assert.strictEqual(queued[0][0], 'heartbeats');
  assert.strictEqual(queued[0][1].detail.pass, 4);
});

test('the stale check fails on an old row and passes on a fresh one, printing the age in minutes', async () => {
  const row = (mins) => [{ service: 'chronos-engine@x', ts: new Date(NOW - mins * 60000).toISOString(), mode: 'SHADOW', version: '1', detail: { pass: 41, lastBlock: 528859243 } }];

  const old = fakeFetch(() => answer(row(30)));
  const r1 = await B.readNewest({ get, fetchImpl: old.fetchImpl, now: NOW });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.row.pass, 41);
  assert.strictEqual(r1.row.lastBlock, 528859243);
  const v1 = B.judge({ ageMin: r1.ageMin, thresholdMin: 5, row: r1.row });
  assert.strictEqual(v1.stale, true);
  assert.match(v1.line, /heartbeat chronos-engine@x is 30\.0 min old, pass 41, block 528859243/);
  assert.match(v1.line, /STALE \(stale after 5 min\)/);

  const fresh = fakeFetch(() => answer(row(2)));
  const r2 = await B.readNewest({ get, fetchImpl: fresh.fetchImpl, now: NOW });
  const v2 = B.judge({ ageMin: r2.ageMin, thresholdMin: 5, row: r2.row });
  assert.strictEqual(v2.stale, false);
  assert.match(v2.line, /is 2\.0 min old/);
  assert.match(v2.line, /fresh/);

  const none = fakeFetch(() => answer([]));
  const r3 = await B.readNewest({ get, fetchImpl: none.fetchImpl, now: NOW });
  assert.strictEqual(r3.ok, true);
  assert.strictEqual(r3.row, null);
  assert.match(r3.why, /no row in public\.heartbeats/);
  assert.match(none.calls[0].url, /order=ts\.desc&limit=1$/, 'the newest row is the one asked for');

  const denied = fakeFetch(() => ({ ok: false, status: 401, json: async () => ({}) }));
  const r4 = await B.readNewest({ get, fetchImpl: denied.fetchImpl, now: NOW });
  assert.strictEqual(r4.ok, false);
  assert.match(r4.why, /HTTP 401/);
});

test('the engine writes the beat at the top of every pass, before any work', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  const loop = src.indexOf('while (!stop) {');
  assert.ok(loop > 0, 'the daemon loop is found');
  const head = src.slice(loop, loop + 1200);
  assert.match(head, /pass\+\+/, 'every pass counts itself');
  const at = head.indexOf('await beat.write(');
  assert.ok(at > 0, 'the pass writes a beat');
  assert.ok(at < head.indexOf('watchdog.beat(false)'), 'the beat comes first, before the watchdog and the scan');
  assert.match(head, /lastBlock: \(S\.res && S\.res\.blockNumber\)/, 'the row carries the last block seen');
});
