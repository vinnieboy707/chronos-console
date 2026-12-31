// PURPOSE: Syncbatch.test module or file in chronos-console.
'use strict';
// The portal sync sends one signed request per window (CHRONOS_SYNC_BATCH_SEC, 10 s) instead of one per table per
// engine pass: every table's rows in one body, tables in first-queued order, rows in queued order, the device
// signature unchanged. A batch is held until it is delivered or refused: a retry sends the same body with the same
// batch_id (the server applies it once), after a capped backoff with jitter (lib/backoff.cjs). An ingest function
// that predates batches is met one table per request. Fake: fakeIngest (the ingest function, on a fake clock).
// Real counterpart, in this file: the real lib/sync.cjs over the real fetch to a local ingest function that checks
// the device signature, takes batches and applies a batch_id once, as server/functions/ingest/index.ts does once the
// server commit is deployed; every request counted by the real call meter. Live: device-service (chronos verify-real).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const SYNC = require('../lib/sync.cjs');
const CM = require('../lib/callmeter.cjs');
const RL = require('../lib/relay.cjs');
const { Backoff } = require('../lib/backoff.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'syncbatch-'));
const URL0 = 'https://abcdefghijklmnop.supabase.co/functions/v1/ingest';
const P = (n) => '0x' + n.toString(16).padStart(40, '0');
require('../lib/device.cjs').key(); // this device's key (test copy, test/isolate.cjs)

// The hour below posts thousands of times. test/sync.test.cjs takes its device key away for one test; if two test files
// shared a key, a post here at that moment failed "not enrolled", backed off and grouped later rows, and the hour counted
// fewer calls (1,801, not 1,872). test/isolate.cjs gives every process its own key, the runner's own included.
test('sync batch: every test process has its own device key, never the runner\'s or one set outside the tests', () => {
  const { execFileSync } = require('child_process');
  const keyOf = (env) => execFileSync(process.execPath, ['--require', './test/isolate.cjs', '-e', 'process.stdout.write(process.env.CHRONOS_DEVICE_KEY)'], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
  const mine = process.env.CHRONOS_DEVICE_KEY;
  const a = keyOf({ ...process.env }); const b = keyOf({ ...process.env });
  assert.ok(mine && a && b, 'a key path in every process');
  assert.notStrictEqual(a, mine, 'a file started with this environment (as the runner starts every file) has its own key');
  assert.notStrictEqual(a, b, 'two files at once: two keys');
  const outside = path.join(os.homedir(), '.chronos', 'device.key');
  assert.notStrictEqual(keyOf({ ...process.env, CHRONOS_DEVICE_KEY: outside }), outside, 'a key set outside the tests is never used');
});

// the ingest function: batches (new) or one table per request (as deployed before this change)
function fakeIngest({ batches = true, meter = null, answer = null } = {}) {
  const st = { bodies: [], written: [] };
  st.fetch = async (url, init) => {
    if (meter) meter.count(url, { kind: 'fetch' });
    const j = JSON.parse(init.body); st.bodies.push(j);
    const r = answer ? answer(j, st.bodies.length) : null;
    if (r) return { ok: r.status < 300, status: r.status, json: async () => r.json || {} };
    if (j.batch && !batches) return { ok: false, status: 400, json: async () => ({ error: 'unknown table' }) };
    for (const g of j.batch || [{ table: j.table, rows: j.rows }]) for (const row of g.rows) st.written.push([g.table, row]);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  return st;
}

test('sync batch: the window is 10 s by default, settable, 0 sends every pass one table at a time as before, at most 300 s', () => {
  assert.strictEqual(SYNC.batchMs(() => undefined), 10000);
  assert.strictEqual(SYNC.batchMs((k) => (k === 'CHRONOS_SYNC_BATCH_SEC' ? '30' : undefined)), 30000);
  assert.strictEqual(SYNC.batchMs(() => '0'), 0);
  assert.strictEqual(SYNC.batchMs(() => '9999'), 300000);
  assert.strictEqual(SYNC.batchMs(() => '-3'), 10000);
});

test('sync batch: one request per window, every table in it, first-queued order and row order kept', async () => {
  const f = fakeIngest(); const sync = SYNC.createSync({ url: URL0, dataDir: tmp(), fetchImpl: f.fetch, windowMs: 10000 });
  const t0 = 1_000_000;
  sync.enqueue('heartbeats', { service: 'e', n: 0 });
  assert.strictEqual((await sync.flush(t0)).sent, 1, 'the first window opens at once');
  sync.enqueue('agent_events', { message: 'a1' }); sync.enqueue('pool_moves', { block: 1, pools: [P(1)] });
  sync.enqueue('agent_events', { message: 'a2' }); sync.enqueue('heartbeats', { service: 'e', n: 1 });
  for (let ms = 500; ms < 10000; ms += 500) assert.deepStrictEqual(await sync.flush(t0 + ms), { sent: 0 }, 'inside the window: nothing sent');
  assert.strictEqual(f.bodies.length, 1);
  assert.strictEqual((await sync.flush(t0 + 10000)).sent, 4);
  const b = f.bodies[1];
  assert.deepStrictEqual(b.batch.map((g) => g.table), ['agent_events', 'pool_moves', 'heartbeats'], 'tables in the order first queued');
  assert.deepStrictEqual(b.batch[0].rows.map((r) => r.message), ['a1', 'a2'], 'rows in the order queued');
  assert.match(b.batch_id, /^[0-9a-f]{24}$/);
  assert.strictEqual(sync.pending(), 0); assert.deepStrictEqual([sync.status().requests, sync.status().batches], [2, 1]);
  // a forced flush (stop, restart, flush-sync) passes a later clock and goes at once
  sync.enqueue('reports', { title: 'x' }); assert.strictEqual((await sync.flush(t0 + 10000 + 1e9)).sent, 1);
});

test('sync batch: a failed batch is held and sent again unchanged (same batch_id) after the backoff; new rows wait for the next', async () => {
  let fail = 2;
  const f = fakeIngest({ answer: (j) => (j.batch && fail-- > 0 ? { status: 503, json: { error: 'down' } } : null) });
  const sync = SYNC.createSync({ url: URL0, dataDir: tmp(), fetchImpl: f.fetch, windowMs: 10000, backoff: new Backoff({ baseMs: 5000, maxMs: 300000, rng: () => 0.5 }) });
  const t0 = 2_000_000;
  sync.enqueue('agent_events', { message: 'a' }); sync.enqueue('mode_events', { mode: 'SHADOW' });
  assert.ok((await sync.flush(t0)).error);
  sync.enqueue('agent_events', { message: 'later' });
  assert.deepStrictEqual(await sync.flush(t0 + 4999), { sent: 0 }, 'inside the 5 s backoff: no request');
  assert.ok((await sync.flush(t0 + 10000)).error, 'second failure');
  assert.deepStrictEqual(await sync.flush(t0 + 10000 + 9999), { sent: 0 }, 'inside the 10 s backoff');
  assert.strictEqual((await sync.flush(t0 + 20000)).sent, 3);
  assert.strictEqual(f.bodies.length, 4);
  assert.deepStrictEqual(f.bodies.slice(0, 3).map((b) => b.batch_id), [f.bodies[0].batch_id, f.bodies[0].batch_id, f.bodies[0].batch_id], 'the same batch, the same id, three times');
  assert.deepStrictEqual(f.bodies[2], f.bodies[0], 'byte for byte the same body');
  assert.deepStrictEqual(f.bodies[3].rows.map((r) => r.message), ['later'], 'the row queued meanwhile goes in the next request');
  assert.notStrictEqual(f.bodies[3].batch_id, f.bodies[0].batch_id);
  assert.strictEqual(sync.status().failures, 0, 'a success resets the backoff');
});

test('sync batch: an ingest function without batches is met one table per request, asked once per run', async () => {
  const logs = []; const f = fakeIngest({ batches: false });
  const sync = SYNC.createSync({ url: URL0, dataDir: tmp(), fetchImpl: f.fetch, windowMs: 10000, log: (m) => logs.push(m) });
  sync.enqueue('agent_events', { message: 'a' }); sync.enqueue('heartbeats', { service: 'e' });
  assert.strictEqual((await sync.flush(0)).sent, 2);
  assert.deepStrictEqual(f.bodies.map((b) => b.table || 'batch'), ['batch', 'agent_events', 'heartbeats']);
  sync.enqueue('agent_events', { message: 'b' }); sync.enqueue('heartbeats', { service: 'e' });
  assert.strictEqual((await sync.flush(10000)).sent, 2);
  assert.deepStrictEqual(f.bodies.slice(3).map((b) => b.table || 'batch'), ['agent_events', 'heartbeats'], 'not asked again');
  assert.strictEqual(logs.filter((l) => /does not take batches/.test(l)).length, 1);
  assert.strictEqual(sync.status().batching, false);
});

test('sync batch: a batch the database refuses part of: what was written is not sent again, refused rows are set aside', async () => {
  const dir = tmp();
  const f = fakeIngest({ answer: (j) => {
    if (j.batch) { const bad = j.batch.findIndex((g) => g.rows.some((r) => r.outcome === 'bogus')); if (bad >= 0) { for (const g of j.batch.slice(0, bad)) for (const r of g.rows) f.written.push([g.table, r]); return { status: 422, json: { error: 'violates check constraint', done: bad } }; } }
    else if (j.rows.some((r) => r.outcome === 'bogus')) return { status: 422, json: { error: 'violates check constraint' } };
    return null;
  } });
  const sync = SYNC.createSync({ url: URL0, dataDir: dir, fetchImpl: f.fetch, windowMs: 10000 });
  sync.enqueue('heartbeats', { service: 'e' });
  for (let i = 0; i < 5; i++) sync.enqueue('agent_events', { message: 'm' + i, outcome: i === 2 ? 'bogus' : 'none' });
  sync.enqueue('mode_events', { mode: 'LIVE' });
  const r = await sync.flush(0);
  assert.strictEqual(r.error, undefined); assert.strictEqual(r.sent, 6);
  assert.strictEqual(f.written.filter(([t]) => t === 'heartbeats').length, 1, 'the written heartbeat is not sent again');
  assert.deepStrictEqual(f.written.filter(([t]) => t === 'agent_events').map(([, x]) => x.message).sort(), ['m0', 'm1', 'm3', 'm4']);
  assert.strictEqual(sync.status().rejected, 1);
  assert.ok(f.written.some(([t]) => t === 'mode_events'));
});

test('sync batch: limits per request — pool_moves 20 rows, 200 per table, 1,000 per batch', async () => {
  const f = fakeIngest(); const sync = SYNC.createSync({ url: URL0, dataDir: tmp(), fetchImpl: f.fetch, windowMs: 10000, maxQueue: 5000 });
  for (let i = 0; i < 25; i++) sync.enqueue('pool_moves', { block: i + 1, pools: [P(i + 1)] });
  for (let i = 0; i < 1500; i++) sync.enqueue('agent_events', { message: 'e' + i });
  assert.strictEqual((await sync.flush(0)).sent, 1525, 'a backlog drains in one flush');
  for (const b of f.bodies) {
    const segs = b.batch || [{ table: b.table, rows: b.rows }];
    const rows = segs.reduce((n, g) => n + g.rows.length, 0); assert.ok(rows <= 1000, `${rows} rows in one request`);
    for (const g of segs) assert.ok(g.rows.length <= (g.table === 'pool_moves' ? 20 : 200), `${g.table} ${g.rows.length}`);
  }
  assert.deepStrictEqual(f.written.filter(([t]) => t === 'agent_events').map(([, x]) => x.message), Array.from({ length: 1500 }, (_, i) => 'e' + i), 'order kept across requests');
});

// one hour of engine passes (every 0.5 s): the relay posts moved pools every 2 s, a heartbeat each minute, an agent
// event every 5 min. Counted by the call meter on a fake clock.
async function hour(windowMs, meter, clock, f) {
  const sync = SYNC.createSync({ url: URL0, dataDir: tmp(), fetchImpl: f.fetch, windowMs });
  const pub = new RL.Publisher({ enqueue: sync.enqueue, now: () => clock.t });
  const errors = []; // a failed upload backs off and groups the rows after it, so the count is only the count without one
  for (let i = 0; i < 7200; i++) {
    pub.moved(P(1 + (i % 50)), 100 + i);
    if (i % 120 === 0) sync.enqueue('heartbeats', { service: 'e', ts: new Date(clock.t).toISOString() });
    if (i % 600 === 0) sync.enqueue('agent_events', { message: 'tick ' + i });
    pub.tick(); const r = await sync.flush(clock.t); if (r.error) errors.push(`pass ${i}: ${r.error}`);
    clock.t += 500;
  }
  const calls = meter.window(CM.DAY_MIN, clock.t).hosts['abcdefghijklmnop.supabase.co'].calls;
  await sync.flush(clock.t + 1e9); // the engine stops: the last window goes too
  return { calls, errors };
}
test('sync batch: Edge Function calls per hour with the relay on, measured by the call meter: 1,872 → 360 (fake clock)', async (t) => {
  const run = async (windowMs) => {
    const clock = { t: Date.parse('2026-12-14T12:00:00Z') };
    const meter = CM.create({ now: () => clock.t, dataDir: tmp(), log: () => {} });
    const f = fakeIngest({ meter });
    const { calls, errors } = await hour(windowMs, meter, clock, f);
    return { calls, errors, rows: f.written.length };
  };
  const before = await run(0); const after = await run(SYNC.batchMs(() => undefined));
  t.diagnostic(`measured: Edge Function calls in one hour ${before.calls} → ${after.calls}; rows delivered ${before.rows} → ${after.rows}`);
  assert.deepStrictEqual([...before.errors, ...after.errors], [], 'no upload failed in either hour (a failure backs off and groups rows, which changes the count)');
  assert.strictEqual(before.calls, 1872, '1,800 relay rows, 60 heartbeats and 12 agent events, each alone (one request per table per pass)');
  assert.strictEqual(after.calls, 360, 'one request per 10 s window');
  assert.strictEqual(after.rows, before.rows, 'nothing lost');
});

// ── REAL: the real fetch to a local ingest function that checks the device signature and applies a batch once ──
function ingestFunction() {
  return new Promise((resolve) => {
    const st = { written: [], seen: new Set(), requests: 0, dropFirst: false };
    const s = http.createServer((req, res) => {
      let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
        st.requests++;
        const pub = req.headers['x-device-pub'], ts = req.headers['x-chronos-ts'], sig = req.headers['x-chronos-sig'];
        let ok = false; try { ok = crypto.verify(null, Buffer.from(`${ts}.${b}`), crypto.createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' }), Buffer.from(sig, 'base64')); } catch (_) { ok = false; }
        const send = (code, j) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
        if (!ok) return send(401, { error: 'bad signature' });
        const j = JSON.parse(b);
        if (j.batch_id && st.seen.has(j.batch_id)) return send(200, { ok: true, duplicate: true, written: 0 });
        const segs = j.batch || [{ table: j.table, rows: j.rows }];
        for (const g of segs) for (const r of g.rows) st.written.push([g.table, r]);
        if (j.batch_id) st.seen.add(j.batch_id);
        if (st.dropFirst) { st.dropFirst = false; return res.destroy(); } // written, but the answer is lost
        return send(200, { ok: true, written: segs.reduce((n, g) => n + g.rows.length, 0) });
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, st, url: `http://127.0.0.1:${s.address().port}/functions/v1/ingest` }));
  });
}

test('REAL: over the real fetch, 2 minutes of passes cost 62 requests before and 13 after; a lost answer is applied once', async (t) => {
  const fn = await ingestFunction();
  const meter = CM.create({ dataDir: tmp(), log: () => {} });
  const g = { fetch: globalThis.fetch }; CM.installOn(meter, { global: g });
  const host = new URL(fn.url).host;
  const count = () => (meter.window(CM.DAY_MIN).hosts[host] || { calls: 0 }).calls;
  try {
    const run = async (windowMs) => {
      const c0 = count(), w0 = fn.st.written.length;
      const sync = SYNC.createSync({ url: fn.url, dataDir: tmp(), fetchImpl: g.fetch, windowMs });
      let now = 5_000_000; const pub = new RL.Publisher({ enqueue: sync.enqueue, now: () => now });
      for (let i = 0; i < 240; i++) { pub.moved(P(1 + (i % 7)), 1 + i); if (i % 120 === 0) sync.enqueue('heartbeats', { service: 'e' }); pub.tick(); await sync.flush(now); now += 500; }
      await sync.flush(now + 1e9);
      return { calls: count() - c0, rows: fn.st.written.length - w0 };
    };
    const before = await run(0), after = await run(10000);
    t.diagnostic(`measured over the real fetch, 2 minutes: requests ${before.calls} → ${after.calls}, rows ${before.rows} → ${after.rows}`);
    assert.strictEqual(before.calls, 62, '60 relay rows + 2 heartbeats, each alone');
    assert.ok(after.calls <= 13, `${after.calls} requests`);
    assert.strictEqual(after.rows, before.rows);
    // the function writes the batch, then the answer is lost: the engine retries the same batch_id, it is applied once
    const sync = SYNC.createSync({ url: fn.url, dataDir: tmp(), fetchImpl: g.fetch, windowMs: 10000, backoff: new Backoff({ baseMs: 50, maxMs: 100, rng: () => 0.5 }) });
    sync.enqueue('agent_events', { message: 'once' }); sync.enqueue('mode_events', { mode: 'LIVE', reason: 'once' });
    fn.st.dropFirst = true;
    const t1 = Date.now(); const r1 = await sync.flush(t1); assert.ok(r1.error, 'the lost answer is a retryable failure');
    const r2 = await sync.flush(t1 + 10000); // the next window (the backoff, 50 ms here, is shorter)
    assert.strictEqual(r2.sent, 2); assert.strictEqual(sync.pending(), 0);
    assert.strictEqual(fn.st.written.filter(([, x]) => x.message === 'once' || x.reason === 'once').length, 2, 'two rows, each written once');
  } finally { fn.s.close(); }
});
