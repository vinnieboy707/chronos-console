// PURPOSE: Backoff module or file in chronos-console.
'use strict';
// Capped exponential backoff with jitter, for the engine's retry loops: the start-up connection, the heartbeat writer
// the chain re-initialisation and the sync queue. A failure waits base, then 2x, 4x ... up to the cap; each wait is spread by a jitter
// share either way so several engines that failed together do not retry in step; a success resets it to the base.
// The values are judgment values (no provider publishes a retry rule for them): each has a setting, named in
// docs/CONFIGURATION.md. Pure: no timers here; the caller sleeps for what next() returns. The clock and the random
// source can be handed in, so the tests run on a fake clock.

/** the defaults, in seconds: [base, cap] per loop, and the share of jitter either way */
const DEFAULTS = Object.freeze({
  init: Object.freeze({ baseSec: 15, maxSec: 900, read: (get) => [get('CHRONOS_INIT_BACKOFF_SEC'), get('CHRONOS_INIT_BACKOFF_MAX_SEC')] }),
  beat: Object.freeze({ baseSec: 5, maxSec: 120, read: (get) => [get('CHRONOS_BEAT_BACKOFF_SEC'), get('CHRONOS_BEAT_BACKOFF_MAX_SEC')] }),
  // the signed sync queue (lib/sync.cjs): the same 5 s doubling to 5 min it used before, now with jitter
  sync: Object.freeze({ baseSec: 5, maxSec: 300, read: (get) => [get('CHRONOS_SYNC_BACKOFF_SEC'), get('CHRONOS_SYNC_BACKOFF_MAX_SEC')] }),
});
const JITTER = 0.2;

const num = (v, d) => { const n = Number(v); return v !== undefined && v !== null && v !== '' && Number.isFinite(n) && n > 0 ? n : d; };

class Backoff {
  /** baseMs: the first wait · maxMs: the cap · factor: growth per failure · jitter: share either way (0..0.5) · rng() in [0,1) */
  constructor({ baseMs = 15000, maxMs = 900000, factor = 2, jitter = JITTER, rng = Math.random } = {}) {
    this.baseMs = Math.max(1, Number(baseMs) || 1);
    this.maxMs = Math.max(this.baseMs, Number(maxMs) || this.baseMs);
    this.factor = Math.max(1, Number(factor) || 2);
    this.jitter = Math.min(0.5, Math.max(0, Number(jitter) || 0));
    this.rng = rng;
    this.failures = 0;
  }
  /** the wait before the next try, without jitter: base x factor^(failures-1), capped */
  nominal(n = this.failures) {
    if (n <= 0) return 0;
    return Math.min(this.maxMs, this.baseMs * this.factor ** Math.min(n - 1, 52));
  }
  /** one more failure: how long to wait before the next try (ms), jittered and never above the cap */
  next() {
    this.failures++;
    const d = this.nominal();
    let r = 0.5; try { r = Number(this.rng()); } catch (_) { r = 0.5; }
    if (!Number.isFinite(r)) r = 0.5;
    const spread = d * this.jitter * (2 * Math.min(1, Math.max(0, r)) - 1);
    return Math.round(Math.min(this.maxMs, Math.max(Math.min(this.baseMs, d), d + spread)));
  }
  /** a success: the next failure waits the base again */
  reset() { this.failures = 0; }
  status() { return { failures: this.failures, baseMs: this.baseMs, maxMs: this.maxMs, nextNominalMs: this.nominal(this.failures + 1) }; }
}

/** a Backoff for one named loop, its base and cap read from the settings (seconds), else the defaults */
function fromEnv(get, kind, o = {}) {
  const d = DEFAULTS[kind];
  if (!d) throw new Error(`no backoff defaults for ${kind}`);
  const g = (k) => { try { return get(k); } catch (_) { return undefined; } };
  const [b, m] = d.read(g);
  const baseSec = num(b, d.baseSec);
  const maxSec = Math.max(baseSec, num(m, d.maxSec));
  return new Backoff({ baseMs: baseSec * 1000, maxMs: maxSec * 1000, ...o });
}

/** "15 s", "2 min 30 s", "15 min": how a wait is said in a log line */
function say(ms) {
  const s = Math.max(0, Math.round(Number(ms) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

module.exports = { Backoff, fromEnv, say, DEFAULTS, JITTER };
