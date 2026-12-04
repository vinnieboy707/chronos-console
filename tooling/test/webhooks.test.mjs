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
