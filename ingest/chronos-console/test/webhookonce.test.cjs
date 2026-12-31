// PURPOSE: Webhookonce.test module or file in chronos-console.
'use strict';
// A webhook event carries one idempotency key (event_id in the signed body, and the idempotency-key header), and a
// delivery that got no answer, a 429 or a 5xx is sent once more after 1 s with the same body and key, signed again.
// A receiver that keeps the key applies it once (your alerts function: chronos_alert_once in
// server/migrations/2026-12-14-supabase-triggers.sql). Fake: fakeHookReceiver (fetchImpl).
// Real counterpart, in this file: the real lib/webhook.cjs over the real fetch to a local receiver that checks the
// HMAC signature and keeps the keys, whose first answer is lost; counted by the real call meter. Live: alert-webhook
// (chronos verify-real) posts a signed event to your own webhook.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createWebhook } = require('../lib/webhook.cjs');
const CM = require('../lib/callmeter.cjs');

const SECRET = 'whsec-test-not-real';
function fakeHookReceiver(answers) {
  const st = { got: [] };
  st.fetch = async (url, init) => {
    st.got.push({ headers: init.headers, body: init.body });
    const a = answers[st.got.length - 1] ?? 200;
    if (a === 'drop') throw new Error('socket hang up');
    return { status: a, ok: a < 300 };
  };
  return st;
}
const idOf = (q) => JSON.parse(q.body).event_id;

test('webhook: each event has its own key, in the signed body and the idempotency-key header', async () => {
  const f = fakeHookReceiver([200, 200]);
  const send = createWebhook({ url: 'https://hooks.example/x', secret: SECRET, fetchImpl: f.fetch, minGapMs: 0, retryMs: 1 });
  const a = await send('escalated', { symptom: 'one' }); const b = await send('escalated', { symptom: 'two' });
  assert.deepStrictEqual([a.status, a.attempts, b.attempts], [200, 1, 1]);
  assert.match(idOf(f.got[0]), /^[0-9a-f]{32}$/); assert.notStrictEqual(idOf(f.got[0]), idOf(f.got[1]), 'two events, two keys');
  assert.strictEqual(f.got[0].headers['idempotency-key'], idOf(f.got[0]));
  assert.strictEqual(a.eventId, idOf(f.got[0]));
  const [, t, v1] = f.got[0].headers['x-chronos-signature'].match(/^t=(\d+),v1=([0-9a-f]{64})$/);
  assert.strictEqual(v1, crypto.createHmac('sha256', SECRET).update(`${t}.${f.got[0].body}`).digest('hex'), 'the key is inside what is signed');
});

test('webhook: no answer, 429 or 5xx is sent once more with the same body and key; a 4xx is not; never a third time', async () => {
  for (const first of ['drop', 503, 429]) {
    const f = fakeHookReceiver([first, 200]);
    const r = await createWebhook({ url: 'https://hooks.example/x', secret: SECRET, fetchImpl: f.fetch, retryMs: 1 })('escalated', { symptom: String(first) });
    assert.deepStrictEqual([r.status, r.attempts, f.got.length], [200, 2, 2], String(first));
    assert.strictEqual(f.got[1].body, f.got[0].body, 'byte for byte the same body');
    assert.strictEqual(f.got[1].headers['idempotency-key'], f.got[0].headers['idempotency-key']);
  }
  const g = fakeHookReceiver([400, 200]);
  const r4 = await createWebhook({ url: 'https://hooks.example/x', fetchImpl: g.fetch, retryMs: 1 })('verify', {});
  assert.deepStrictEqual([r4.status, r4.attempts, g.got.length], [400, 1, 1], 'a refusal is final');
  const h = fakeHookReceiver(['drop', 'drop', 200]); const logs = [];
  const r5 = await createWebhook({ url: 'https://hooks.example/x', fetchImpl: h.fetch, retryMs: 1, log: (m) => logs.push(m) })('verify', {});
  assert.deepStrictEqual([r5.error, r5.attempts, h.got.length], [true, 2, 2], 'one retry, then it is logged and left');
  assert.ok(logs.some((l) => /webhook failed/.test(l)));
  // the minute's dedupe of an identical event still holds, and an http url is accepted only on this machine
  const k = fakeHookReceiver([200, 200]); const send = createWebhook({ url: 'https://hooks.example/x', fetchImpl: k.fetch, retryMs: 1 });
  await send('verify', { a: 1 }); assert.deepStrictEqual(await send('verify', { a: 1 }), { skipped: 'duplicate' });
  assert.strictEqual(createWebhook({ url: 'http://hooks.example/x' }), null);
  assert.ok(createWebhook({ url: 'http://127.0.0.1:8787/hook' }));
});

test('REAL: over the real fetch, the receiver writes the event and loses its answer: 2 deliveries, applied once', async (t) => {
  const keys = new Set(); const applied = []; let n = 0;
  const s = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d; }); req.on('end', () => {
      n++;
      const [, ts, v1] = String(req.headers['x-chronos-signature'] || '').match(/^t=(\d+),v1=([0-9a-f]{64})$/) || [];
      const want = crypto.createHmac('sha256', SECRET).update(`${ts}.${raw}`).digest('hex');
      if (!v1 || !crypto.timingSafeEqual(Buffer.from(want, 'hex'), Buffer.from(v1, 'hex'))) { res.writeHead(401); return res.end(); }
      const id = JSON.parse(raw).event_id;
      if (!keys.has(id)) { keys.add(id); applied.push(JSON.parse(raw).symptom); }
      if (n === 1) return res.destroy(); // written, but the answer is lost
      res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}');
    });
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const meter = CM.create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'hookonce-')), log: () => {} });
  const g = { fetch: globalThis.fetch }; CM.installOn(meter, { global: g });
  try {
    const url = `http://127.0.0.1:${s.address().port}/hook`;
    const r = await createWebhook({ url, secret: SECRET, fetchImpl: g.fetch, retryMs: 50 })('escalated', { symptom: 'engine stalled' });
    const calls = meter.window(CM.DAY_MIN).hosts[new URL(url).host].calls;
    t.diagnostic(`measured over the real fetch: ${calls} deliveries, ${applied.length} applied`);
    assert.deepStrictEqual([r.status, r.attempts, calls], [200, 2, 2]);
    assert.deepStrictEqual(applied, ['engine stalled'], 'applied once');
  } finally { s.close(); }
});
