// PURPOSE: Beatcadence.test module or file in chronos-console.
'use strict';
// Change B of the daemon cuts: the heartbeat row is written when the mode, the status, the version, the paused flag or
// the block bucket changes, and otherwise at most once per CHRONOS_BEAT_MIN_SEC (default 60 s, capped at 120 s, well
// under the 3 min a standby waits, the 5 min stale limit and the database watchdog's 15 min). Proves on a fake clock:
// each change writes at once, an unchanged engine writes once a minute, a pass after a gap of at least the minimum still
// writes first (before its work), a dying engine's last change is in the table, a failed write is not counted as written.
// Measured against a real local HTTP server answering as PostgREST does, over the real fetch, counted by the real call
// meter: 1200 posts in 10 minutes of 0.5 s passes before, 13 after. Nothing here reaches the internet.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = require('../lib/beat.cjs');
const CM = require('../lib/callmeter.cjs');

const T0 = Date.parse('2026-12-14T12:00:00.000Z');
const S = 1000;
const listen = (handler) => new Promise((resolve) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` })); });
const close = (s) => new Promise((r) => s.close(() => r()));

/** a real local PostgREST stand-in: keeps the upserted row per service, answers 201, or 503 while `down` */
async function postgrest() {
  const st = { rows: new Map(), posts: 0, down: false };
  const srv = await listen((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      st.posts++;
      if (st.down) { res.writeHead(503); return res.end('{}'); }
      for (const r of JSON.parse(b)) st.rows.set(r.service, r);
      res.writeHead(201); res.end();
    });
  });
  return { ...srv, st };
}

test('the gate: first row, every change at once, an unchanged engine once a minute, the block in buckets', () => {
  const c = B.createCadence({ minMs: 60 * S, bucket: 1200 });
  const base = { mode: 'SHADOW', status: 'running/ok/primary/normal', version: '2.9.99', paused: false, block: 528000000, now: T0 };
  const step = (o) => { const d = c.check({ ...base, ...o }); if (d.due) c.done(d); return d; };
  assert.deepStrictEqual([step({}).due, step({}).why], [true, 'unchanged'], 'the first row is written, the next pass is not');
  assert.strictEqual(step({ now: T0 + 59 * S }).due, false);
  assert.deepStrictEqual([step({ now: T0 + 60 * S }).due, c.check({ ...base, now: T0 + 60 * S }).due], [true, false], 'an unchanged engine writes once a minute');
  assert.strictEqual(step({ now: T0 + 61 * S, mode: 'LIVE' }).why, 'changed: mode', 'a mode change writes at once');
  assert.strictEqual(step({ now: T0 + 62 * S, mode: 'LIVE', paused: true }).why, 'changed: paused');
  assert.strictEqual(step({ now: T0 + 63 * S, mode: 'LIVE', paused: true, status: 'error/error/primary/normal' }).why, 'changed: status');
  assert.strictEqual(step({ now: T0 + 64 * S, mode: 'LIVE', paused: true, status: 'error/error/primary/normal', version: '3.0.0' }).why, 'changed: version');
  const now = { mode: 'LIVE', paused: true, status: 'error/error/primary/normal', version: '3.0.0' };
  assert.strictEqual(step({ ...now, now: T0 + 65 * S, block: 528000000 + 1199 }).due, false, 'a block inside the bucket is not a change');
  assert.strictEqual(step({ ...now, now: T0 + 66 * S, block: 528000000 + 1200 }).why, 'changed: block', 'a new bucket is');
  // the settings: default 60 s, never above 120 s, and the bucket
  assert.strictEqual(B.cadenceFromEnv(() => undefined).minMs, 60 * S);
  assert.strictEqual(B.cadenceFromEnv((k) => ({ CHRONOS_BEAT_MIN_SEC: '600' })[k]).minMs, 120 * S, 'capped at 120 s: a standby counts a primary as live for 3 min');
  assert.strictEqual(B.cadenceFromEnv((k) => ({ CHRONOS_BEAT_MIN_SEC: '15', CHRONOS_BEAT_BLOCK_BUCKET: '400' })[k]).bucket, 400);
  assert.ok(B.BEAT_MIN_SEC * 5 <= B.DEFAULT_STALE_MIN * 60, 'the default is at most a fifth of the 5 min stale limit');
  const schema = fs.readFileSync(path.join(__dirname, '..', 'server', 'schema.sql'), 'utf8');
  assert.match(schema, /if h\.ts < now\(\) - interval '15 minutes' then/, 'the database watchdog still waits 15 minutes');
  assert.ok(require('../lib/roles.cjs').LIVE_MS > B.BEAT_MAX_SEC * S, 'the cap stays under the 3 min a standby waits');
});

test('10 minutes of 0.5 s passes on a real local PostgREST over the real fetch: 1200 posts before, 13 after', async (t) => {
  const pg = await postgrest();
  const meter = CM.create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-cadence-')), log: () => {} });
  const g = { fetch: globalThis.fetch }; CM.installOn(meter, { global: g });
  const env = { SUPABASE_URL: pg.url, SUPABASE_SECRET_KEY: 'sb_secret_test-key-not-real-000000' };
  const host = new URL(pg.url).host;
  const run = async (cadence) => {
    const beat = B.createBeat({ get: (k) => env[k], service: 'chronos-engine@t', version: '2.9.99', fetchImpl: g.fetch, backoff: false });
    let mode = 'SHADOW', paused = false, block = 528000000, details = 0; const p0 = meter.window(60).hosts[host] ? meter.window(60).hosts[host].posts : 0;
    for (let i = 0; i < 1200; i++) {
      const now = T0 + i * 500;
      if (i === 360) mode = 'LIVE'; // minute 3: the mode switches
      if (i === 600) paused = true; // minute 5: paused, and resumed 30 s later
      if (i === 660) paused = false;
      block += 2; // ~4 blocks a second, sampled every half second: 1200 blocks a bucket, one new bucket every 5 min
      await B.beatPass({ beat, cadence, pass: i + 1, mode, status: 'running/ok/primary/normal', paused, lastBlock: block, now, detail: () => { details++; return { lastScan: null }; } });
    }
    return { posts: meter.window(60).hosts[host].posts - p0, details };
  };
  try {
    const before = await run(B.createCadence({ minMs: 0, bucket: 0 }));
    const after = await run(B.createCadence({ minMs: 60 * S, bucket: 1200 }));
    t.diagnostic(`measured: heartbeat posts in 10 min (one pass per 0.5 s) ${before.posts} → ${after.posts} (${(before.posts / 10).toFixed(0)}/min → ${(after.posts / 10).toFixed(1)}/min)`);
    assert.strictEqual(before.posts, 1200, 'before: one post per pass');
    // after: one a minute (10), plus the mode switch, the pause and the resume; the block buckets fall on rows already due
    assert.ok(after.posts >= 10 && after.posts <= 16, `after: ${after.posts} posts`);
    assert.strictEqual(after.details, after.posts, 'the row detail is built only for a row that is written');
    const row = pg.st.rows.get('chronos-engine@t');
    assert.strictEqual(row.mode, 'LIVE'); assert.ok(row.detail.beat, 'the row says why it was written');
  } finally { await close(pg.s); }
});

test('a pass after a gap of at least the minimum writes first, before its work; a dying engine\'s last change is in the table', async () => {
  const pg = await postgrest();
  const env = { SUPABASE_URL: pg.url, SUPABASE_SECRET_KEY: 'sb_secret_test-key-not-real-000000' };
  try {
    const beat = B.createBeat({ get: (k) => env[k], service: 'chronos-engine@gap', version: '1', fetchImpl: globalThis.fetch, backoff: false });
    const cad = B.createCadence({ minMs: 60 * S, bucket: 1200 });
    const order = [];
    const pass = async (n, now, mode, work) => { const r = await B.beatPass({ beat, cadence: cad, pass: n, mode, status: 'running', lastBlock: 1, now }); order.push(r.written ? `row ${n}` : `no row ${n}`); await work(); return r; };
    await pass(1, T0, 'SHADOW', async () => order.push('work 1 (a 90 s scan)'));
    const r2 = await pass(2, T0 + 90 * S, 'SHADOW', async () => order.push('work 2'));
    assert.match(r2.due, /unchanged for 90 s/);
    assert.deepStrictEqual(order, ['row 1', 'work 1 (a 90 s scan)', 'row 2', 'work 2'], 'the row comes before the work of the pass that follows the gap');
    assert.strictEqual(pg.st.rows.get('chronos-engine@gap').detail.pass, 2);
    // the engine switches mode and dies in the same pass: the row already says so
    await assert.rejects(pass(3, T0 + 91 * S, 'LIVE', async () => { throw new Error('the scan died'); }), /the scan died/);
    const last = pg.st.rows.get('chronos-engine@gap');
    assert.deepStrictEqual([last.mode, last.detail.pass, last.detail.beat], ['LIVE', 3, 'changed: mode'], 'the last state is recorded');
    // a failed write is not a written row: the next pass is still due
    pg.st.down = true; const posts = pg.st.posts;
    const f1 = await B.beatPass({ beat, cadence: cad, pass: 4, mode: 'SHADOW', status: 'running', lastBlock: 1, now: T0 + 92 * S });
    const f2 = await B.beatPass({ beat, cadence: cad, pass: 5, mode: 'SHADOW', status: 'running', lastBlock: 1, now: T0 + 93 * S });
    assert.deepStrictEqual([f1.written, f2.written, pg.st.posts - posts], [false, false, 2], 'still due after a failure');
    pg.st.down = false;
    const ok = await B.beatPass({ beat, cadence: cad, pass: 6, mode: 'SHADOW', status: 'running', lastBlock: 1, now: T0 + 94 * S });
    assert.strictEqual(ok.written, true); assert.strictEqual(pg.st.rows.get('chronos-engine@gap').mode, 'SHADOW');
    const quiet = await B.beatPass({ beat, cadence: cad, pass: 7, mode: 'SHADOW', status: 'running', lastBlock: 1, now: T0 + 95 * S });
    assert.deepStrictEqual([quiet.ok, quiet.skipped, quiet.written], [true, true, false], 'an unchanged pass is not a failure');
    // a row on the signed queue (no key) counts as written
    const q = []; const nokey = B.createBeat({ get: () => undefined, service: 's', sync: { enqueue: (tb, r) => q.push(r) } });
    const c2 = B.createCadence({ minMs: 60 * S });
    for (let i = 0; i < 4; i++) await B.beatPass({ beat: nokey, cadence: c2, pass: i, mode: 'SHADOW', status: 'running', now: T0 + i * S });
    assert.strictEqual(q.length, 1, 'no key: one queued row, not one per pass');
  } finally { await close(pg.s); }
});
