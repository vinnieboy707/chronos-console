"use strict";
import crypto from 'node:crypto';
export function verifyChronosSignature({ raw, timestamp, signature, secret, maxSkewSec = 60 }) {
  if (!secret) throw new Error('webhook secret missing');
  const now = Math.floor(Date.now()/1000);
  if (Math.abs(now - Number(timestamp)) > maxSkewSec) return false;
  const h = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(String(signature)));
}
