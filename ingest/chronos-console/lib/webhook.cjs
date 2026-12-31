// PURPOSE: Webhook module or file in chronos-console.
'use strict';
// Alert webhook: incidents, resolution attempts, verifications and escalations are POSTed as JSON to the https url you
// set (CHRONOS_ALERT_WEBHOOK_URL), signed with HMAC-SHA256 over "timestamp.body" when CHRONOS_ALERT_WEBHOOK_SECRET is
// set (header x-chronos-signature: t=<unix seconds>,v1=<hex>). Text is redacted before it leaves; the same event is
// not sent twice within a minute; to your own project's alerts function (lib/hookurl.cjs) it is device-signed instead; a slow or failing webhook never blocks the engine.
// Each event carries an idempotency key: event_id in the body (inside what is signed) and the idempotency-key header.
// A delivery that fails on the way (no answer, a timeout, 429 or 5xx) is sent once more after 1 s (R8 rung 1) with the
// SAME body and key, signed again with a fresh timestamp, so a receiver that keeps the key applies it once even when
// the first try arrived and only its answer was lost (your alerts function does: server/migrations/
// 2026-12-14-supabase-triggers.sql; tooling/lib/webhooks.mjs createOnce for your own receiver). A 4xx is not retried.
const crypto = require('crypto');
const os = require('os');
const { redact, redactJson } = require('./safety.cjs');

const RETRY_MS = 1000;
const retryable = (status) => status === 429 || status >= 500;

function createWebhook({ url, secret = null, fetchImpl = globalThis.fetch, version = null, host = os.hostname(), now = () => Date.now(), minGapMs = 60000, log = () => {}, retryMs = RETRY_MS }) {
  if (!/^https:\/\/\S+$/.test(url || '') && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url || '')) return null; // https, or a receiver on this machine
  const last = new Map();
  return async function send(kind, payload) {
    const key = kind + ':' + JSON.stringify(payload).slice(0, 200);
    const t = now(); if (last.has(key) && t - last.get(key) < minGapMs) return { skipped: 'duplicate' };
    last.set(key, t); if (last.size > 500) last.delete(last.keys().next().value);
    const id = crypto.randomBytes(16).toString('hex'); // one key per event, the same on its retry
    const make = (eventId) => JSON.stringify({ source: 'chronos', kind, at: new Date(t).toISOString(), host, version, ...redactJson(payload), event_id: eventId });
    const own = require('./hookurl.cjs').isOwn(url);
    const attempt = async (body) => {
      const headers = { ...(own ? require('./hookurl.cjs').headersFor(url, body) : { 'content-type': 'application/json' }), 'user-agent': 'chronos-webhook', 'idempotency-key': id };
      if (secret && !own) { const ts = Math.floor(Date.now() / 1000); headers['x-chronos-signature'] = `t=${ts},v1=${crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}`; }
      const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 8000);
      try { const r = await fetchImpl(url, { method: 'POST', headers, body, signal: ac.signal }); return { status: r.status }; }
      catch (e) { return { error: true, why: redact(String(e.message)).slice(0, 80) }; }
      finally { clearTimeout(timer); }
    };
    const body = make(id);
    let r = await attempt(body), attempts = 1;
    if (r.error || retryable(r.status)) { await new Promise((ok) => setTimeout(ok, retryMs)); r = await attempt(body); attempts = 2; }
    if (r.error) log('webhook failed: ' + r.why);
    return r.error ? { error: true, attempts, eventId: id } : { status: r.status, attempts, eventId: id };
  };
}

module.exports = { createWebhook, RETRY_MS };
