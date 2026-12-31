// PURPOSE: Fastgate module or file in chronos-console.
'use strict';
// The fast lane's start gate, out of the daemon loop so it can be tested on its own.
//
// A new block starts the fast re-check at once, with no polling delay on top of the block (blockKick), and re-reads
// every pool at that block's fresh prices. A swap the Arbitrum sequencer feed saw in one of your pools may start a
// fast re-check (lib/poolstate.cjs: in-memory pool states, only the moved pools re-read) once CHRONOS_FAST_MIN_GAP_MS
// has passed since the last fast re-check started. The timer keeps HOT_SCAN_MS as before.
//
// The gate decides when, never whether the month can pay: every fast re-check is still weighed against the fast lane's
// own share of the month's CU (lib/cubudget.cjs, CHRONOS_FAST_BUDGET_PCT). When that share is spent the fast lane
// pauses, exactly as it did before this gate existed. Nothing here widens a budget or raises a cap.

const DEFAULT_GAP_MS = 250;
const MIN_GAP_MS = 100;
const MAX_GAP_MS = 60000;

/** CHRONOS_FAST_MIN_GAP_MS → whole ms: unset or not a number is the default, out of range is clamped to 100..60000 */
function gapMs(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_GAP_MS;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n)) return DEFAULT_GAP_MS;
  return Math.min(MAX_GAP_MS, Math.max(MIN_GAP_MS, Math.round(n)));
}

/**
 * Is a fast re-check due on time? A block kick is due at once (a new block never waits for a timer). now ≥ nextHot
 * (the HOT_SCAN_MS floor for timer ticks, as before) is due too; a swap kick also is once gapMs has passed since the
 * last fast re-check started. A swap only ever brings the run earlier, never later.
 */
function due({ now, swapKick, blockKick, lastFastStart, gapMs: gap, nextHot }) {
  if (blockKick) return true;
  if (now >= nextHot) return true;
  return !!swapKick && now >= (Number(lastFastStart) || 0) + gap;
}

/** due() and the fast lane's CU share: canSpend is budget.canSpendKind('fast', estimate) */
function allowed({ canSpend, ...rest }) { return !!canSpend && due(rest); }

/**
 * The daemon loop's pause between passes, woken early by an event. It is the loop's existing 250 ms pause, not a new
 * loop: a swap the feed saw shortens the pause to when the gate opens, at most once per pause.
 */
class Nap {
  constructor({ setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now() } = {}) {
    this.setTimer = setTimer; this.clearTimer = clearTimer; this.now = now;
    this.done = null; this.until = 0; this.timer = null; this.early = null; this.wakes = 0;
  }
  sleep(ms) {
    return new Promise((resolve) => {
      this.until = this.now() + ms;
      this.done = () => { this.clearTimer(this.timer); if (this.early) this.clearTimer(this.early); this.timer = this.early = this.done = null; resolve(); };
      this.timer = this.setTimer(() => this.done && this.done(), ms);
    });
  }
  /** end the pause in delayMs if that is sooner than its own end; true when it will end early */
  wakeIn(delayMs) {
    if (!this.done || this.early) return false;
    const d = Math.max(0, Number(delayMs) || 0);
    if (this.now() + d >= this.until) return false;
    this.wakes++;
    this.early = this.setTimer(() => this.done && this.done(), d);
    return true;
  }
}

module.exports = { gapMs, due, allowed, Nap, DEFAULT_GAP_MS, MIN_GAP_MS, MAX_GAP_MS };
