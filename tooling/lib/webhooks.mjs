// PURPOSE: Verifies a Chronos webhook on the receiving side: HMAC-SHA256 over "<timestamp>.<raw body>", hex, sent by.
import crypto from 'node:crypto';
// Verifies a Chronos webhook on the receiving side: HMAC-SHA256 over "<timestamp>.<raw body>", hex, sent by
// lib/webhook.cjs to your own https url in x-chronos-signature as "t=<unix seconds>,v1=<hex>". A signature that is
// not 64 hex characters, a non-numeric timestamp, or one outside maxSkewSec is refused (false), never thrown:
// timingSafeEqual throws on buffers of different lengths, and a receiver must answer 401 rather than crash.
export function verifyChronosSignature({ raw, timestamp, signature, secret, maxSkewSec = 60 }) {
  if (!secret) throw new Error('webhook secret missing');
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  const now = Math.floor(Date.now()/1000);
  if (Math.abs(now - ts) > maxSkewSec) return false;
  const got = String(signature || '');
  if (!/^[0-9a-f]{64}$/i.test(got)) return false;
  const h = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(got, 'hex'));
}

// Idempotency on the receiving side: lib/webhook.cjs gives every event one key, as event_id inside the signed body and
// in the idempotency-key header, and sends a delivery that got no answer, a 429 or a 5xx once more with the same body.
// eventIdOf() reads the key (the signed body first: a header alone is not covered by the signature); createOnce() is a
// bounded in-memory ledger that answers true the first time it sees a key and false for a redelivery, so a receiver
// applies each event once. A receiver that restarts or runs on several machines keeps the keys in its database
// instead (your alerts function does: server/migrations/2026-12-14-supabase-triggers.sql, chronos_alert_once).
const KEY = /^[0-9a-f]{32}$/;
export function eventIdOf({ headers = {}, raw = '' } = {}) {
  let id = null;
  try { const j = JSON.parse(raw); if (j && typeof j.event_id === 'string') id = j.event_id; } catch { id = null; }
  if (!id) { const h = headers['idempotency-key'] ?? (typeof headers.get === 'function' ? headers.get('idempotency-key') : null); id = typeof h === 'string' ? h : null; }
  return id && KEY.test(id) ? id : null;
}
export function createOnce({ ttlMs = 24 * 3600 * 1000, max = 10000, now = () => Date.now() } = {}) {
  const seen = new Map(); // key -> first seen (ms), oldest first
  return function once(id) {
    if (!KEY.test(String(id || ''))) return true; // no key: nothing to compare, the event is applied (as before)
    const t = now();
    for (const [k, at] of seen) { if (t - at > ttlMs || seen.size > max) seen.delete(k); else break; }
    if (seen.has(id)) return false;
    seen.set(id, t);
    return true;
  };
}
