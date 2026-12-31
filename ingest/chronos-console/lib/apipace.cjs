// PURPOSE: Apipace module or file in chronos-console.
'use strict';
// Central API pacer: compress + batch + offset all outbound third-party calls so no
// provider limit is ever hit by burst traffic.
//
// - compress: identical GETs within `cacheMs` share one response (dedupe).
// - batch: calls are queued and flushed together (Supabase/sync rows, token-list pages).
// - offset: per-host minimum gap + deterministic jitter stagger parallel callers, so
//   Etherscan (3/s), Blockscout (5/s), OpenRouter, Firecrawl and Supabase never see a burst.
// - backoff: HTTP 429 / Retry-After / limit errors cool that host down; callers await
//   the same cooldown instead of retrying hot.
//
// Nothing here prints or stores a secret: it only schedules timing.
//
// The per-host gaps are NOT defined here: they live in lib/components.cjs (the component index), so the number the
// pacer uses and the number COMPONENTS.md prints are one value. test/components.test.cjs asserts the two are equal, so
// a gap cannot be tuned in one place and documented in the other.
const { GAPS: DEFAULT_GAPS } = require('./components.cjs');
const T = require('./telemetry.cjs');

function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase(); }
  catch (_) { return 'DEFAULT'; }
}

function gapFor(url, overrides = {}) {
  const h = hostOf(url);
  for (const [k, v] of Object.entries(overrides)) {
    if (k.toLowerCase() === h) return v;
  }
  for (const [k, v] of Object.entries(DEFAULT_GAPS)) {
    if (k === 'DEFAULT') continue;
    if (h === k || h.endsWith('.' + k)) return v;
  }
  return overrides.DEFAULT ?? DEFAULT_GAPS.DEFAULT;
}

class ApiPacer {
  // get: .env reader (CHRONOS_API_JITTER_MS, CHRONOS_API_GAP_MULT) · now: clock (tests)
  constructor({ get = () => undefined, now = () => Date.now(), gaps = {} } = {}) {
    this.get = get; this.now = now; this.extraGaps = gaps;
    this.nextAt = new Map();   // host -> ms when it may fire again
    this.coolUntil = new Map(); // host -> ms of rate-limit cooldown
    this.inflight = new Map(); // dedupe key -> promise
    this.recordError = null;   // why the last record could not be written, if it could not
    const j = Number(get('CHRONOS_API_JITTER_MS'));
    this.jitterMs = Number.isFinite(j) ? Math.max(0, Math.min(2000, j)) : 75;
    const m = Number(get('CHRONOS_API_GAP_MULT'));
    this.gapMult = Number.isFinite(m) ? Math.max(1, Math.min(5, m)) : 1;
  }
  _jitter(key) {
    if (!this.jitterMs) return 0;
    let h = 0;
    for (let i = 0; i < String(key || '').length; i++) h = (h * 31 + String(key || '').charCodeAt(i)) >>> 0;
    return h % (this.jitterMs + 1);
  }
  gapForUrl(url) { return Math.round(gapFor(url, this.extraGaps) * this.gapMult); }
  // ms to wait before calling url (0 = fire now). Never throws.
  waitMs(url, key = '') {
    const t = this.now();
    const h = hostOf(url);
    const wait = Math.max(this.nextAt.get(h) || 0, this.coolUntil.get(h) || 0) - t;
    if (wait <= 0) return 0;
    return wait + this._jitter(key || url);
  }
  async pace(url, key = '') {
    const ms = this.waitMs(url, key);
    if (ms > 0) await new Promise((r) => setTimeout(r, ms));
    this.nextAt.set(hostOf(url), this.now() + this.gapForUrl(url));
  }
  // Run fn() for url no sooner than the per-host gap; records the next slot.
  // Identical in-flight keys share one promise (compress); 429/limit errors put
  // the host into cooldown so parallel callers back off together (offset).
  // One record per outbound call: the host, how long it took and whether it answered. This is the only place every
  // provider call passes through, so the meter in `chronos telemetry` cannot disagree with the pacing.
  record(host, t0, ok, error, meter = true) {
    if (!meter) return;
    try {
      T.note({ kind: 'api', host, ms: Math.max(0, this.now() - t0), ok, status: ok ? undefined : String((error && (error.message || error)) || '').slice(0, 120) });
    } catch (e) {
      // a record that cannot be written must not fail the call it describes, and must not vanish: it is kept on the
      // pacer and reported by status(), so the first place that looks sees why the meter is blank
      if (!this.recordError) this.recordError = e.message;
    }
  }
  async run(url, fn, { key = null, cacheMs = 0, meter = true } = {}) {
    const h = hostOf(url);
    const dk = key ? `${h}|${key}` : null;
    if (dk && this.inflight.has(dk)) return this.inflight.get(dk);
    const p = (async () => {
      await this.pace(url, dk || url);
      const t0 = this.now();
      try {
        const out = await fn();
        this.nextAt.set(h, this.now() + this.gapForUrl(url));
        this.record(h, t0, true, null, meter);
        return out;
      } catch (e) {
        this.record(h, t0, false, e, meter);
        const msg = String((e && (e.message || e.shortMessage)) || e);
        const retryAfter = /retry-after:\s*(\d+)/i.exec(msg);
        if (/\b429\b|rate.?limit|too many requests|request.*exceeded/i.test(msg)) {
          const s = retryAfter ? Number(retryAfter[1]) * 1000 : 5000;
          this.coolUntil.set(h, this.now() + Math.min(60000, Math.max(1000, s)));
        }
        throw e;
      } finally {
        if (dk) {
          if (cacheMs > 0) {
            const done = Promise.resolve(p).catch(() => { throw new Error('expired'); });
            this.inflight.set(dk, done);
            setTimeout(() => { if (this.inflight.get(dk) === done) this.inflight.delete(dk); }, cacheMs).unref?.();
          } else this.inflight.delete(dk);
        }
      }
    })();
    if (dk && cacheMs <= 0) this.inflight.set(dk, p);
    // cacheMs>0 path sets the entry after success; set a provisional entry too
    if (dk && cacheMs > 0 && !this.inflight.has(dk)) this.inflight.set(dk, p);
    return p;
  }
  status() {
    const t = this.now();
    const hosts = new Set([...this.nextAt.keys(), ...this.coolUntil.keys()]);
    return [...hosts].map((h) => ({
      host: h, gapMs: this.gapForUrl(`https://${h}`),
      readyInMs: Math.max(0, Math.max(this.nextAt.get(h) || 0, this.coolUntil.get(h) || 0) - t),
      cooling: (this.coolUntil.get(h) || 0) > t,
      recordError: this.recordError || undefined,
    }));
  }
}

module.exports = { ApiPacer, gapFor, DEFAULT_GAPS };
