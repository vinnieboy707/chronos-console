"use strict";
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
