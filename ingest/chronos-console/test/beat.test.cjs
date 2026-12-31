// PURPOSE: Beat.test module or file in chronos-console.
'use strict';
// The heartbeat's proof (lib/beat.cjs): one pass writes one row with service, mode, pass, last block and time before
// the pass does any work, so a crash still leaves it; a failed insert is logged and the loop carries on; the stale check
// fails on an old row and passes on a fresh one; the key goes on the apikey header, is chosen in a fixed order, and a 401
// names the key and the header without ever printing the value. No network: a stand-in fetch plays PostgREST, and no key
// value here is a real one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const B = require('../lib/beat.cjs');

const NOW = Date.parse('2026-12-12T10:00:00.000Z');
const ENV = { SUPABASE_URL: 'https://project.supabase.co/', SUPABASE_SECRET_KEY: 'sb_secret_test-key-not-real-000000' };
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
  assert.ok(!f.calls[0].url.includes(ENV.SUPABASE_SECRET_KEY), 'the key is never in the url');
  assert.strictEqual(f.calls[0].opts.headers.apikey, ENV.SUPABASE_SECRET_KEY, 'the key travels in a header');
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
  const beat = B.createBeat({ get, service: 'chronos-engine@test', version: '1.0.0', fetchImpl: refused.fetchImpl, log: (m) => lines.push(m), backoff: new (require('../lib/backoff.cjs').Backoff)({ baseMs: 5000, maxMs: 120000, jitter: 0 }) });
  const results = [];
  // one pass every 3 s; the failed write backs off 5 s, then 10 s (no jitter here), so passes 2 and 4 do not call
  for (let n = 1; n <= 4; n++) {
    const r = await beat.write({ pass: n, mode: 'SHADOW', lastBlock: n, now: NOW + (n - 1) * 3000 });
    results.push(r.ok);
    if (!r.ok) lines.push(`pass ${n} carried on: ${r.why}`);
  }
  assert.deepStrictEqual(results, [false, false, false, false], 'every pass reported the failure');
  assert.strictEqual(refused.calls.length, 2, 'the passes inside the backoff did not call (lib/backoff.cjs)');
  assert.deepStrictEqual(lines, ['pass 1 carried on: HTTP 500', 'pass 2 carried on: backing off after 1 failed write(s) (HTTP 500); next try in 2 s', 'pass 3 carried on: HTTP 500', 'pass 4 carried on: backing off after 2 failed write(s) (HTTP 500); next try in 7 s']);

  const dead = B.createBeat({ get, service: 's', fetchImpl: async () => { throw new Error('network down'); } });
  const r = await dead.write({ pass: 1 });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /network down/);
  assert.ok(!JSON.stringify(r).includes(ENV.SUPABASE_SECRET_KEY), 'no key in what is reported');
});

test('with no Supabase key the row goes to the device-signed queue, and the failure still returns', async () => {
  const queued = [];
  const beat = B.createBeat({ get: () => undefined, service: 'chronos-engine@test', version: '1', fetchImpl: async () => { throw new Error('must not be called'); }, sync: { enqueue: (t, row) => queued.push([t, row]) } });
  const r = await beat.write({ pass: 4, mode: 'SHADOW', lastBlock: 42, now: NOW });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.queued, true);
  assert.match(r.why, /SUPABASE_SECRET_KEY/);
  assert.strictEqual(queued.length, 1);
  assert.strictEqual(queued[0][0], 'heartbeats');
  assert.strictEqual(queued[0][1].detail.pass, 4);
});

test('the heartbeat watchdog fails loudly and writes an alert when the newest row is older than 15 minutes', async () => {
  const row = (mins) => [{ service: 'chronos-engine@x', ts: new Date(NOW - mins * 60000).toISOString(), mode: 'SHADOW', version: '1', detail: { pass: 41 } }];
  const alerts = [];
  const alert = async (event) => { alerts.push(event); return true; };
  const staleFetch = fakeFetch(() => answer(row(16)));
  const stale = await B.heartbeatWatch({ get, fetchImpl: staleFetch.fetchImpl, now: NOW, alert });
  assert.strictEqual(stale.ok, false, 'a heartbeat older than 15 minutes must never be reported as ok');
  assert.strictEqual(stale.stale, true);
  assert.strictEqual(stale.alertSent, true);
  assert.strictEqual(alerts.length, 1, 'exactly one alert is written for a stale heartbeat');
  assert.strictEqual(alerts[0].level, 'error');
  assert.strictEqual(alerts[0].id, 'heartbeat-stale');
  assert.match(alerts[0].text, /16\.0 min old/);
  assert.match(alerts[0].text, /limit 15 min/);

  const freshFetch = fakeFetch(() => answer(row(14)));
  const fresh = await B.heartbeatWatch({ get, fetchImpl: freshFetch.fetchImpl, now: NOW, alert });
  assert.strictEqual(fresh.ok, true);
  assert.strictEqual(fresh.stale, false);
  assert.strictEqual(alerts.length, 1, 'a fresh heartbeat writes no alert');

  const missing = await B.heartbeatWatch({ get, fetchImpl: fakeFetch(() => answer([])).fetchImpl, now: NOW, alert });
  assert.strictEqual(missing.ok, false, 'no heartbeat row is a failure, not a pass');
  assert.strictEqual(alerts.length, 2);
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

test('the apikey header is always present, on the write and on the read, and authorization carries the same value', async () => {
  const w = fakeFetch(() => answer([]));
  await B.createBeat({ get, service: 'chronos-engine@test', version: '1', fetchImpl: w.fetchImpl }).write({ pass: 1, mode: 'SHADOW', lastBlock: 1, now: NOW });
  const r = fakeFetch(() => answer([]));
  await B.readNewest({ get, fetchImpl: r.fetchImpl, now: NOW });
  for (const [label, c] of [['write', w.calls[0]], ['read', r.calls[0]]]) {
    assert.strictEqual(c.opts.headers.apikey, ENV.SUPABASE_SECRET_KEY, `${label}: the key is on the apikey header`);
    assert.strictEqual(c.opts.headers.authorization, 'Bearer ' + ENV.SUPABASE_SECRET_KEY, `${label}: the same value on authorization, so a legacy JWT still works`);
  }
});

test('the key names are tried in order: secret key, then service key, then service role key', async () => {
  assert.deepStrictEqual(B.KEY_NAMES, ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY']);
  const sent = async (env) => { const f = fakeFetch(() => answer([])); await B.createBeat({ get: (k) => env[k], service: 's', fetchImpl: f.fetchImpl }).write({ pass: 1, now: NOW }); return f.calls[0].opts.headers.apikey; };
  assert.strictEqual(await sent({ SUPABASE_SECRET_KEY: 'k-secret', SUPABASE_SERVICE_KEY: 'k-service', SUPABASE_SERVICE_ROLE_KEY: 'k-role' }), 'k-secret', 'the new secret key wins');
  assert.strictEqual(await sent({ SUPABASE_SERVICE_KEY: 'k-service', SUPABASE_SERVICE_ROLE_KEY: 'k-role' }), 'k-service', 'the legacy service key is next');
  assert.strictEqual(await sent({ SUPABASE_SERVICE_ROLE_KEY: 'k-role' }), 'k-role', 'the service role name is last');
  assert.strictEqual(await sent({ SUPABASE_SECRET_KEY: '   ', SUPABASE_SERVICE_KEY: 'k-service' }), 'k-service', 'a blank name does not win');
  const read = fakeFetch(() => answer([]));
  await B.readNewest({ get: (k) => ({ SUPABASE_SERVICE_KEY: 'k-service' })[k], fetchImpl: read.fetchImpl, now: NOW });
  assert.strictEqual(read.calls[0].opts.headers.apikey, 'k-service', 'the read follows the same order');
});

test('a 401 prints one line naming the key and the header, and never the key itself', async () => {
  const KEY = 'sb_secret_value-that-must-never-be-printed';
  const only = (name) => (k) => (k === name ? KEY : undefined);
  const denied = () => ({ ok: false, status: 401, json: async () => ({}) });

  const w = await B.createBeat({ get: only('SUPABASE_SECRET_KEY'), service: 's', fetchImpl: fakeFetch(denied).fetchImpl }).write({ pass: 1, now: NOW });
  assert.strictEqual(w.ok, false);
  assert.match(w.why, /^HTTP 401 · the key named SUPABASE_SECRET_KEY was sent on the apikey header/, 'the name and the header are in the line');
  assert.match(w.why, /must be the sb_secret_ one/);
  assert.ok(!w.why.includes('\n'), 'one line');
  assert.ok(!w.why.includes(KEY), 'the key value is not in the line');

  const r = await B.readNewest({ get: only('SUPABASE_SERVICE_KEY'), fetchImpl: fakeFetch(denied).fetchImpl, now: NOW });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /the key named SUPABASE_SERVICE_KEY/, 'the legacy name is named when it was the one used');
  assert.match(r.why, /apikey header/);
  assert.ok(!r.why.includes(KEY), 'no prefix, no characters of the value');
});

test('the engine writes the beat at the top of every pass, before any work', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  const loop = src.indexOf('while (!stop) {');
  assert.ok(loop > 0, 'the daemon loop is found');
  const head = src.slice(loop, loop + 1200);
  assert.match(head, /pass\+\+/, 'every pass counts itself');
  const at = head.indexOf('.beatPass({ beat, cadence: beatCadence,');
  assert.ok(at > 0, 'the pass writes a beat through the cadence gate');
  assert.ok(at < head.indexOf('watchdog.beat(false)'), 'the beat comes first, before the watchdog and the scan');
  assert.match(head, /lastBlock: \(S\.res && S\.res\.blockNumber\)/, 'the row carries the last block seen');
});

test('the daemon runs the heartbeat watchdog in its loop and sends the alert', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  const loop = src.indexOf('while (!stop) {');
  assert.ok(loop > 0, 'the daemon loop is found');
  const body = src.slice(loop);
  const at = body.indexOf('.heartbeatWatch({');
  assert.ok(at > 0, 'the daemon loop calls heartbeatWatch');
  const call = body.slice(at, at + 600);
  assert.match(call, /get: envGet/, 'the watchdog reads the heartbeat with the daemon environment');
  assert.match(call, /alert: \(event\) => notifier\.send\(/, 'a stale heartbeat sends an alert through the notifier');
});

test('the boot row is written before the gates, so a blocked start still leaves a heartbeat', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  const boot = src.indexOf("bootBeat('boot')");
  assert.ok(boot > 0, 'the engine writes a boot row');
  const gate = src.indexOf('S.integrity = integrity.verify();');
  assert.ok(gate > 0, 'the integrity gate is found');
  assert.ok(boot < gate, 'the boot row is written before the integrity gate: a blocked start still leaves a row');
  const blocked = src.indexOf("bootBeat('blocked'");
  assert.ok(blocked > gate, 'the blocked branch writes what it was blocked by');
  assert.ok(src.indexOf('return finish(EXIT_SETUP)') > blocked, 'the row is written before the engine exits');
  assert.match(src.slice(boot - 400, boot + 100), /pass: 0/, 'the boot row says pass 0');
});

test('a BOOT row is not a live engine: the newest row says the start stopped, and never "fresh"', async () => {
  const B = require('../lib/beat.cjs');
  const boot = { service: 'chronos-engine@phone', ts: new Date(NOW).toISOString(), mode: 'BOOT', version: '2.9.91', pass: 0, lastBlock: null, phase: 'blocked', blocked: 'code differs from its seal' };
  const v = B.judge({ ageMin: 0.2, row: boot });
  assert.strictEqual(v.stale, true, 'a boot row is not a live engine');
  assert.strictEqual(v.live, false);
  assert.match(v.line, /NOT RUNNING/);
  assert.match(v.line, /at blocked/);
  assert.match(v.line, /code differs from its seal/);
  assert.doesNotMatch(v.line, /fresh/);
  const ok = B.judge({ ageMin: 0.2, row: { service: 'chronos-engine@phone', mode: 'SHADOW', pass: 7, lastBlock: 100 } });
  assert.deepStrictEqual([ok.stale, ok.live], [false, true], 'a pass row is still a live engine');

  const f = fakeFetch(() => answer([{ service: 'chronos-engine@phone', ts: new Date(NOW).toISOString(), mode: 'BOOT', version: '2.9.91', detail: { boot: true, phase: 'blocked', blocked: 'code differs from its seal', pass: 0 } }]));
  const r = await B.readNewest({ get, fetchImpl: f.fetchImpl, now: NOW });
  assert.strictEqual(r.row.phase, 'blocked', 'the phase travels with the row');
  assert.strictEqual(r.row.blocked, 'code differs from its seal');
  assert.strictEqual(B.judge({ ageMin: r.ageMin, row: r.row }).live, false);
});
