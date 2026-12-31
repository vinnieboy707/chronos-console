// PURPOSE: Cubudget module or file in chronos-console.
'use strict';
// A month of provider capacity, spent on purpose. One full scan is roughly 69k Alchemy CU (2,662 calls at 26 CU), so a
// free 30M CU month is about 430 scans. Without a budget the fast lane can quietly spend that in an hour: this keeps the
// month's use in data/live/cu.json, rolls over on the 1st (UTC), and answers "may I spend this now?" so the daemon can
// skip a scan instead of overrunning a plan. Nothing here talks to a provider: the CU figure is the scan's own call count
// times the price of a call, an estimate that is deliberately on the high side.
const fs = require('fs');
const path = require('path');

const CU_PER_CALL = 26; // Alchemy eth_call; the scan is almost entirely eth_call
const monthOf = (now) => { const d = new Date(now); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const fresh = (month) => ({ month, used: 0, full: { n: 0, cu: 0 }, fast: { n: 0, cu: 0 } });

const MONTH_MS = 30 * 24 * 3600 * 1000; // the pace is worked out over 30 days, so a 31-day month has slack, never a deficit

class CuBudget {
  /**
   * cap: CU for the month · pct: the share of it the fast lane may spend (0..0.9) · file: where the month's use is kept
   * The two shares are disjoint: a full scan can only spend what the fast lane reserved is not using, and vice versa.
   */
  constructor({ cap = 30000000, pct = 0.3, file = null, now = () => Date.now(), log = () => {} } = {}) {
    this.cap = Math.max(0, Number(cap) || 0);
    this.pct = Math.min(0.9, Math.max(0, Number(pct) || 0));
    this.file = file; this.now = now; this.log = log;
    this.state = this._load();
  }

  /** the CU one kind of scan may spend this month: the fast lane its reserved share, full scans the rest */
  shareOf(kind) { return kind === 'fast' ? this.cap * this.pct : this.cap * (1 - this.pct); }
  usedOf(kind) { const b = this.roll()[kind === 'fast' ? 'fast' : 'full']; return b.cu; }
  leftOf(kind) { return Math.max(0, this.shareOf(kind) - this.usedOf(kind)); }
  /** may this kind of scan run? It is weighed against its own share, not the whole month */
  canSpendKind(kind, cu) { return this.cap <= 0 || this.leftOf(kind) >= Math.max(0, Number(cu) || 0); }
  /**
   * How far apart full scans must be for the month's full-scan share to last it, in ms. Stretching the watchdog to this is
   * what pays for the fast lane: every second of pace given up buys the fast share its room.
   */
  paceMs(avgFull) {
    const share = this.shareOf('full');
    const per = Number(avgFull) || 0;
    if (this.cap <= 0 || !share || per <= 0) return 0;
    const scans = Math.floor(share / per);
    return scans > 0 ? Math.ceil(MONTH_MS / scans) : MONTH_MS;
  }

  _load() {
    const m = monthOf(this.now());
    let s = null;
    try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) { s = null; }
    if (!s || s.month !== m || !Number.isFinite(Number(s.used))) return fresh(m);
    return { month: m, used: Number(s.used) || 0, full: s.full && s.full.n ? { n: Number(s.full.n) || 0, cu: Number(s.full.cu) || 0 } : { n: 0, cu: 0 }, fast: s.fast && s.fast.n ? { n: Number(s.fast.n) || 0, cu: Number(s.fast.cu) || 0 } : { n: 0, cu: 0 } };
  }
  save() { if (!this.file) return; try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.state), { mode: 0o600 }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the budget is still enforced in memory */ } }
  /** a new month starts at zero, whether the engine ran across midnight or not */
  roll() { const m = monthOf(this.now()); if (this.state.month !== m) { this.state = fresh(m); this.log(`CU budget: a new month (${m}), ${this.cap} CU available`); } return this.state; }

  used() { return this.roll().used; }
  remaining() { return Math.max(0, this.cap - this.roll().used); }
  /** may this scan run? cu is its estimated cost */
  canSpend(cu) { return this.cap <= 0 || this.remaining() >= Math.max(0, Number(cu) || 0); }
  /** record what a scan actually cost (estimated from its own call count) */
  spend(kind, cu) {
    this.roll();
    const c = Math.max(0, Math.round(Number(cu) || 0));
    this.state.used += c;
    const b = this.state[kind === 'fast' ? 'fast' : 'full']; b.n++; b.cu += c;
    this.save();
    return c;
  }
  /** what the last scans of one kind cost, for the next gate */
  avg(kind) { const b = this.roll()[kind === 'fast' ? 'fast' : 'full']; return b.n ? Math.round(b.cu / b.n) : null; }
  status() {
    const s = this.roll();
    return { month: s.month, cap: this.cap, used: s.used, left: Math.max(0, this.cap - s.used), pct: this.cap ? Math.round(s.used / this.cap * 1000) / 10 : null, full: s.full, fast: s.fast };
  }
}

module.exports = { CuBudget, CU_PER_CALL, MONTH_MS, monthOf };
