// PURPOSE: The receiver's side of a Chronos alert webhook: HMAC-SHA256 over "<timestamp>.<raw body>", sent by.
// The receiver's side of a Chronos alert webhook: HMAC-SHA256 over "<timestamp>.<raw body>", sent by
// ingest/chronos-console/lib/webhook.cjs in x-chronos-signature as t=<unix seconds>,v1=<hex>. A changed body, another
// secret, a stale timestamp, a truncated signature or a non-numeric timestamp is refused (false), never thrown: a
// receiver answers 401, it does not crash on a forged request.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyChronosSignature } from '../lib/webhooks.mjs';

const secret = 's3cret';
const raw = JSON.stringify({ source: 'chronos', kind: 'escalated', symptom: 'engine stalled' });
const ts = () => String(Math.floor(Date.now() / 1000));
const sign = (t, body, key = secret) => crypto.createHmac('sha256', key).update(`${t}.${body}`).digest('hex');

test('a signature Chronos sends is accepted', () => {
  const t = ts();
  assert.equal(verifyChronosSignature({ raw, timestamp: t, signature: sign(t, raw), secret }), true);
});

test('a changed body, another secret or a time outside maxSkewSec is refused', () => {
  const t = ts();
  assert.equal(verifyChronosSignature({ raw: raw + ' ', timestamp: t, signature: sign(t, raw), secret }), false);
  assert.equal(verifyChronosSignature({ raw, timestamp: t, signature: sign(t, raw, 'other'), secret }), false);
  const old = String(Number(t) - 61);
  assert.equal(verifyChronosSignature({ raw, timestamp: old, signature: sign(old, raw), secret }), false);
});

test('a malformed signature or timestamp is refused, never thrown', () => {
  const t = ts();
  for (const signature of ['', 'abc', sign(t, raw).slice(0, 63), 'z'.repeat(64)]) {
    assert.equal(verifyChronosSignature({ raw, timestamp: t, signature, secret }), false);
  }
  assert.equal(verifyChronosSignature({ raw, timestamp: 'not-a-time', signature: sign('not-a-time', raw), secret }), false);
});

test('a missing secret is a configuration error, not a refused event', () => {
  assert.throws(() => verifyChronosSignature({ raw, timestamp: ts(), signature: 'a'.repeat(64) }), /webhook secret missing/);
});

test('a redelivered event (the same event_id) is applied once; the key is read from the signed body first', async () => {
  const { eventIdOf, createOnce } = await import('../lib/webhooks.mjs');
  const id = 'ab'.repeat(16);
  const body = JSON.stringify({ source: 'chronos', kind: 'escalated', event_id: id });
  assert.equal(eventIdOf({ raw: body, headers: { 'idempotency-key': 'cd'.repeat(16) } }), id, 'the signed body wins over the header');
  assert.equal(eventIdOf({ raw: '{}', headers: { 'idempotency-key': id } }), id);
  assert.equal(eventIdOf({ raw: '{"event_id":"short"}', headers: {} }), null);
  let t = 0; const once = createOnce({ ttlMs: 1000, now: () => t });
  assert.equal(once(id), true); assert.equal(once(id), false, 'a redelivery');
  assert.equal(once(null), true, 'an event without a key is applied, as before');
  t = 2000; assert.equal(once(id), true, 'forgotten after the window');
});

test('REAL: lib/webhook.cjs over the real fetch to a local receiver that loses its first answer: two deliveries, applied once', async () => {
  const { createRequire } = await import('node:module');
  const http = await import('node:http');
  const { eventIdOf, createOnce } = await import('../lib/webhooks.mjs');
  const require = createRequire(import.meta.url);
  const { createWebhook } = require('../../ingest/chronos-console/lib/webhook.cjs');
  const once = createOnce(); const applied = []; let n = 0;
  const s = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d; }); req.on('end', () => {
      n++;
      const [, t, v1] = String(req.headers['x-chronos-signature'] || '').match(/^t=(\d+),v1=([0-9a-f]+)$/) || [];
      if (!verifyChronosSignature({ raw, timestamp: t, signature: v1, secret })) { res.writeHead(401); return res.end(); }
      if (once(eventIdOf({ raw, headers: req.headers }))) applied.push(JSON.parse(raw).kind);
      if (n === 1) return res.destroy(); // applied, but the answer is lost
      res.writeHead(200); res.end('{}');
    });
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    const send = createWebhook({ url: `http://127.0.0.1:${s.address().port}/hook`, secret, retryMs: 20 });
    const r = await send('escalated', { symptom: 'engine stalled' });
    assert.equal(r.status, 200); assert.equal(r.attempts, 2); assert.equal(n, 2);
    assert.deepEqual(applied, ['escalated'], 'two deliveries, one event applied');
  } finally { s.close(); }
});
