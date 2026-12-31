// PURPOSE: Startup module or file in chronos-console.
'use strict';
// The engine's start-up connection loop (lib/daemon.cjs): a dead node or no network is retried, never fatal. Each
// failed try moves to your next https node (round-robin, so a dead node is skipped on the next try) and waits a capped
// exponential backoff with jitter (lib/backoff.cjs) instead of a fixed minute, so a rate-limited node is not handed the
// same heavy start-up burst every 60 s forever. A success resets the backoff. Read-only: init only reads the chain.

const { say } = require('./backoff.cjs');

/**
 * init(cfg) → st, or throws · cfg() → the settings to try now · rotate() → the key of the node the next try uses, or
 * null when there is no other node · backoff: a lib/backoff.cjs Backoff · wait(ms) → resolves after ms (stops early when
 * stopped) · stopped() → true to give up · onFail(err, waitMs, tries) → what the engine tells you · log(line)
 * → { st, tries, waitedMs } (st is null when stopped first)
 */
async function startWithBackoff({ init, cfg, rotate = () => null, backoff, wait, stopped = () => false, onFail = () => {}, log = () => {} }) {
  let tries = 0, waitedMs = 0;
  while (!stopped()) {
    tries++;
    try {
      const st = await init(cfg());
      backoff.reset();
      return { st, tries, waitedMs };
    } catch (e) {
      const ms = backoff.next();
      try { await onFail(e, ms, tries); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* telling you never stops the retry */ }
      let to = null;
      try { to = rotate(); } catch (_) { to = null; } // keep the same node
      log(`start-up: try ${tries} failed · next try in ${say(ms)}${to ? ` on ${to}` : ''} (backoff ${say(backoff.baseMs)} doubling to ${say(backoff.maxMs)}, reset on success)`);
      waitedMs += ms;
      await wait(ms);
    }
  }
  return { st: null, tries, waitedMs };
}

module.exports = { startWithBackoff };
