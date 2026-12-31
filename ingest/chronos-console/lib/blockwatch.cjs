// PURPOSE: Blockwatch module or file in chronos-console.
'use strict';
// Block-triggered fresh price watcher: a new block starts a fresh read at that exact block at once and hands the
// result to the next stage, with no polling delay in front of it. It mirrors the keeper's newHeads trigger
// (src/triggers.ts onHead/readOneHead) and its block heartbeat gate (src/block-heartbeat.ts BlockHeartbeatGate):
// one read at a time; a head that arrives during a read coalesces to the newest block; a duplicate or older block
// is ignored; a failed read is FAILED and never reuses the last price. Every read first takes a lease from one
// shared rate budget (lib/ratebudget.cjs); the first rate limit error backs that host off and the pass is not
// retried. A caller with no headroom waits (bounded by budget.defaults.maxWaitMs, nothing sent while waiting) or moves
// to another host; the poll timer is only a fallback while no socket is speaking, never a delay on top of a block.
//
// freshRead({ block, hostId, url, transport, seenAt }) must return { block, prices } read at exactly `block`; a
// result for any other block is a FAILED read. onFresh(result, meta) is the handoff to the next stage.

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/** Block → fresh price latency over a sample list: n, p50, p95, min, max, mean (ms). */
function summarize(samples) {
  const ms = samples.map((s) => s.ms).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const n = ms.length;
  if (n === 0) return { n: 0, p50: null, p95: null, min: null, max: null, mean: null };
  const sum = ms.reduce((a, b) => a + b, 0);
  return { n, p50: percentile(ms, 50), p95: percentile(ms, 95), min: ms[0], max: ms[n - 1], mean: Math.round(sum / n) };
}

function isRateLimit(err) {
  if (!err) return false;
  if (err.limit === true || err.limitError === true || err.status === 429 || err.statusCode === 429) return true;
  return /429|rate.?limit|too many requests|compute units per|quota exceeded/i.test(String(err.message || err));
}

class BlockWatch {
  /**
   * @param {object} o
   * @param {Array<{id:string,url:string}|string>} o.hosts hosts in the shared rate table, in spread order
   * @param {object} o.budget RateBudget instance (lib/ratebudget.cjs)
   * @param {Function} o.freshRead async ({ block, hostId, url, transport, seenAt }) => ({ block, prices })
   * @param {Function} o.onFresh handoff to the next stage: async (result, meta) => void
   */
  constructor({ hosts, budget, freshRead, onFresh, job = 'block-watch', now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), pollEveryMs = 15000, silentMs = 30000, log = () => {}, label = 'block-watch' } = {}) {
    if (!Array.isArray(hosts) || hosts.length === 0) throw new Error('block watch needs at least one host');
    if (!budget) throw new Error('block watch needs the shared rate budget');
    if (typeof freshRead !== 'function') throw new Error('block watch needs a freshRead function');
    if (typeof onFresh !== 'function') throw new Error('block watch needs an onFresh handoff');
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.sleep = sleep;
    this.pollEveryMs = Math.max(1, Number(pollEveryMs) || 15000);
    this.silentMs = Math.max(1, Number(silentMs) || 30000);
    this.budget = budget;
    this.freshRead = freshRead;
    this.onFresh = onFresh;
    this.job = job;
    this.log = log;
    this.label = label;
    this.hosts = hosts.map((h) => (typeof h === 'string' ? { id: h, url: '' } : { id: h.id, url: h.url || '' }));
    this.urlOf = new Map(this.hosts.map((h) => [h.id, h.url]));
    this.hostIds = [...new Set(this.hosts.map((h) => h.id))];
    this.seenBlock = null;
    this.lastBlock = null;
    this.lastHeadAt = 0;
    this.socketUp = false;
    this.pending = null;
    this.active = null;
    this.timer = null;
    this.stopped = false;
    this.samples = [];
    this.counts = { blocks: 0, passes: 0, handoffs: 0, failed: 0, refused: 0, waits: 0, limitErrors: 0, coalesced: 0, duplicates: 0, handoffFailed: 0, pollSkips: 0, pollReads: 0 };
    this.transports = { ws: 0, poll: 0 };
    this.last = null;
  }

  /** True when a read or a queued next read is still running. */
  get busy() { return this.active !== null; }

  /**
   * A new block from the socket (newHeads or the Arbitrum sequencer feed). This starts the fresh read in the same
   * tick; it never waits for a timer. A duplicate or older block is ignored. While a read is running the newest
   * block is kept and starts the next read as soon as the current one settles.
   */
  onBlock(block, { at = this.now(), transport = 'ws' } = {}) {
    const n = Number(block);
    if (!Number.isFinite(n) || n <= 0) return { accepted: false, duplicate: false, reason: 'block must be a positive number' };
    const key = String(block);
    if (this.seenBlock === key || (this.lastBlock !== null && n <= this.lastBlock)) {
      this.counts.duplicates += 1;
      return { accepted: false, duplicate: true, reason: `duplicate or older block ${block}` };
    }
    this.seenBlock = key;
    this.lastBlock = n;
    this.lastHeadAt = at;
    if (transport === 'ws') this.socketUp = true;
    this.counts.blocks += 1;
    if (this.active !== null) {
      this.pending = { block, at, transport };
      this.counts.coalesced += 1;
      return { accepted: true, duplicate: false, coalesced: true };
    }
    this._begin(block, at, transport);
    return { accepted: true, duplicate: false, started: true };
  }

  _refuse(block, at, transport, reason) {
    this.counts.refused += 1;
    this.last = { ok: false, refused: true, block, transport, at: this.now(), reason };
    this.log(`${this.label}: refused block ${block}: ${reason}`);
  }

  _runRead(block, at, transport, lease) {
    const ctx = { block, seenAt: at, transport, lease, hostId: lease.hostId, url: this.urlOf.get(lease.hostId) || `https://${lease.host}` };
    this.transports[transport] = (this.transports[transport] || 0) + 1;
    // the read is called in this tick, before any timer can run: a block never waits on the poll interval
    let out;
    try {
      out = this.freshRead({ ...ctx });
    } catch (e) {
      out = Promise.reject(e);
    }
    return Promise.resolve(out).then((res) => this._fresh(res, ctx), (err) => this._error(err, ctx));
  }

  _begin(block, at, transport) {
    const leaseOut = this.budget.tryLease(this.hostIds, this.job);
    this.counts.passes += 1;
    if (leaseOut.ok) {
      this.active = this._runRead(block, at, transport, leaseOut.lease).finally(() => this._settle());
      return this.active;
    }
    const maxWaitMs = Math.max(0, Number(this.budget.defaults && this.budget.defaults.maxWaitMs) || 0);
    if (!leaseOut.guard && Number.isFinite(leaseOut.waitMs) && leaseOut.waitMs > 0 && leaseOut.waitMs <= maxWaitMs) {
      // no host has headroom right now: wait under the caller's limit, then check again; nothing is sent while waiting
      this.counts.waits += 1;
      this.last = { ok: false, waiting: true, block, transport, at: this.now(), waitMs: leaseOut.waitMs, reason: leaseOut.reason };
      this.log(`${this.label}: waiting ${leaseOut.waitMs} ms for rate budget headroom on block ${block}`);
      this.active = Promise.resolve()
        .then(() => this.sleep(leaseOut.waitMs))
        .then(() => {
          if (this.stopped) return undefined;
          const retry = this.budget.tryLease(this.hostIds, this.job);
          if (!retry.ok) { this._refuse(block, at, transport, retry.reason); return undefined; }
          return this._runRead(block, at, transport, retry.lease);
        })
        .finally(() => this._settle());
      return this.active;
    }
    this._refuse(block, at, transport, leaseOut.reason);
    this.active = Promise.resolve().then(() => this._settle());
    return this.active;
  }

  async _fresh(res, ctx) {
    const { block, seenAt, transport, lease, hostId } = ctx;
    const freshAt = this.now();
    const okBlock = res && typeof res === 'object' && Number(res.block) === Number(block);
    const okPrices = res && Array.isArray(res.prices) && res.prices.length > 0;
    if (!okBlock || !okPrices) {
      // a price for another block is stale: FAILED, never handed on and never used as a fallback
      this.budget.recordSuccess(lease);
      this.counts.failed += 1;
      const reason = !okBlock ? `price block ${res && res.block} is not the new block ${block}` : 'fresh read returned no prices';
      this.last = { ok: false, block, transport, hostId, at: freshAt, reason };
      this.log(`${this.label}: FAILED block ${block}: ${reason}`);
      return;
    }
    this.budget.recordSuccess(lease);
    const ms = Math.max(0, freshAt - seenAt);
    const sample = { at: freshAt, block, ms, transport, hostId, readMs: Number.isFinite(res.readMs) ? res.readMs : ms };
    this.samples.push(sample);
    if (this.samples.length > 240) this.samples.shift();
    this.counts.handoffs += 1;
    const meta = { block, transport, hostId, host: lease.host, seenAt, freshAt, ms, prices: res.prices, lease };
    this.last = { ok: true, ...sample };
    this.log(`${this.label}: block → fresh prices ${ms} ms · block ${block} · host ${hostId} · ${transport}`);
    try {
      await this.onFresh(res, meta);
    } catch (e) {
      this.counts.handoffFailed += 1;
      this.log(`${this.label}: handoff failed for block ${block}: ${e && e.message ? e.message : e}`);
    }
  }

  _error(err, ctx) {
    const { block, transport, lease, hostId } = ctx;
    const now = this.now();
    if (isRateLimit(err)) {
      this.counts.limitErrors += 1;
      // first limit error: cool this host and halve its rate; no retry of this pass, no stale handoff
      this.budget.recordLimitError(lease, Number(err && (err.status || err.statusCode)) || 429, err && err.message);
      this.counts.failed += 1;
      const reason = `rate limit on ${hostId}; host cooled, pass not retried`;
      this.last = { ok: false, block, transport, hostId, at: now, limit: true, reason };
      this.log(`${this.label}: ${reason}`);
      return;
    }
    this.budget.recordDown(lease, err && err.message);
    this.counts.failed += 1;
    const reason = err && err.message ? String(err.message).slice(0, 160) : 'fresh read failed';
    this.last = { ok: false, block, transport, hostId, at: now, reason };
    this.log(`${this.label}: FAILED block ${block}: ${reason}`);
  }

  _settle() {
    const p = this.pending;
    this.pending = null;
    this.active = null;
    if (p && !this.stopped) this._begin(p.block, p.at, p.transport);
  }

  /** Resolves when no read and no queued read remain. */
  async idle() {
    while (this.active !== null) await this.active.catch((e) => this.log(`${this.label}: read chain ended with ${e && e.message ? e.message : e}`));
  }

  /** A socket came up or went away. The poll fallback only reads while no socket is speaking. */
  setSocketUp(up) {
    this.socketUp = !!up;
    if (!up) this.lastHeadAt = 0;
  }

  /**
   * One poll fallback tick. While the socket is up and a head arrived within silentMs, this does nothing: a block
   * tick is never simulated on the timer. Only a missing or silent socket lets the timer fetch the head and read.
   */
  async pollTick(getHead) {
    if (this.stopped) return { ran: false, reason: 'stopped' };
    const now = this.now();
    if (this.socketUp && this.lastHeadAt > 0 && now - this.lastHeadAt <= this.silentMs) {
      this.counts.pollSkips += 1;
      return { ran: false, skipped: true, reason: 'socket is speaking; timer does nothing' };
    }
    let head;
    try { head = await getHead(); } catch (e) {
      this.counts.failed += 1;
      this.last = { ok: false, transport: 'poll', at: this.now(), reason: `poll head failed: ${e && e.message ? e.message : e}` };
      return { ran: false, error: true };
    }
    const n = Number(head);
    if (!Number.isFinite(n) || n <= 0) return { ran: false, reason: 'poll head is not a block number' };
    if (this.lastBlock !== null && n <= this.lastBlock) return { ran: false, skipped: true, reason: 'no newer block' };
    this.counts.pollReads += 1;
    const out = this.onBlock(n, { at: this.now(), transport: 'poll' });
    await this.idle();
    return { ran: true, block: n, ...out };
  }

  /** Start the fallback timer. It ticks every pollEveryMs; while a socket speaks it does nothing. */
  startPolling(getHead) {
    if (this.timer !== null || this.stopped) return;
    const tick = async () => {
      if (this.stopped) return;
      try { await this.pollTick(getHead); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* pollTick records failures; the timer keeps running */ }
      if (!this.stopped) this.timer = this.setTimer(tick, this.pollEveryMs);
    };
    this.timer = this.setTimer(tick, this.pollEveryMs);
  }

  stop() {
    this.stopped = true;
    if (this.timer !== null) { this.clearTimer(this.timer); this.timer = null; }
  }

  status() {
    return {
      label: this.label,
      lastBlock: this.lastBlock,
      socketUp: this.socketUp,
      busy: this.busy,
      pending: this.pending ? this.pending.block : null,
      counts: { ...this.counts },
      transports: { ...this.transports },
      latency: summarize(this.samples),
      last: this.last,
      budget: this.budget.snapshot(),
    };
  }
}

module.exports = { BlockWatch, summarize, isRateLimit };
