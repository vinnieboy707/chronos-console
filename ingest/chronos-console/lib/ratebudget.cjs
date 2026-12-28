'use strict';
// One shared rate budget for every Chronos watcher, same host table shape as the keeper's config/rate-budget.json
// (src/rate-budget.ts: RateBudgetController). Remaining calls and units per host are checked before any request is
// sent; each call takes the host with the most remaining quota so load spreads across hosts; the first rate limit
// error (HTTP 429 or a rate-limit message) cools that host for limitErrorBackoffMs and halves its rate, and the pass
// is not retried. A host with no usable documented limit (FAILED / NOT_CALLED / null limit) is refused, never guessed.
// The table is read from CHRONOS_RATE_BUDGET_FILE when set (point it at the keeper's file to share one file), else
// from config/rate-budget.json, which is a byte copy of the keeper's table.

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FILE = path.join(__dirname, '..', 'config', 'rate-budget.json');
const DEFAULTS = { headroomPct: 20, limitErrorBackoffMs: 300000, downBackoffMs: 300000, minRateMultiplier: 0.125, maxWaitMs: 0 };

function configFile(file) {
  return file || process.env.CHRONOS_RATE_BUDGET_FILE || DEFAULT_FILE;
}

/** Read and sanity-check the host table. A broken table throws; nothing is guessed. */
function loadConfig(file) {
  const target = configFile(file);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (e) {
    throw new Error(`rate budget config FAILED: ${e.message}`);
  }
  if (!raw || !Array.isArray(raw.hosts) || raw.hosts.length === 0) throw new Error('rate budget config FAILED: hosts must be a non-empty array');
  const ids = new Set();
  for (const h of raw.hosts) {
    if (!h || typeof h.id !== 'string' || h.id === '' || typeof h.host !== 'string' || h.host === '') throw new Error('rate budget config FAILED: every host needs an id and a host name');
    if (ids.has(h.id)) throw new Error(`rate budget config FAILED: duplicate host id ${h.id}`);
    ids.add(h.id);
  }
  return { ...raw, defaults: { ...DEFAULTS, ...(raw.defaults || {}) } };
}

const COMPUTE_UNIT = /compute unit|request unit|credit|weight/i;

/** True when the row has a documented numeric limit; operator budgets count, FAILED and NOT_CALLED rows do not. */
function usable(spec) {
  if (!spec) return false;
  if (spec.limitStatus === 'FAILED' || spec.limitStatus === 'NOT_CALLED') return false;
  if (!Number.isFinite(spec.limit) || spec.limit <= 0) return false;
  if (!Number.isFinite(spec.budgetPerMinute) || spec.budgetPerMinute <= 0) return false;
  return Number.isFinite(spec.windowSeconds) && spec.windowSeconds > 0;
}

function unusableReason(spec) {
  if (!spec) return 'LIMIT FAILED: host is not in the rate table';
  if (spec.limitStatus === 'FAILED') return `LIMIT FAILED: ${spec.limitNote || 'row is FAILED'}`;
  if (spec.limitStatus === 'NOT_CALLED' || spec.limit === null || spec.limit === undefined) return 'LIMIT FAILED: no documented limit on this row; refused, never guessed';
  return 'LIMIT FAILED: row has no usable limit or window';
}

function isCompute(spec) { return COMPUTE_UNIT.test(String(spec.unit || '')); }
function costOf(spec) { return Number.isFinite(spec.callCost) && spec.callCost > 0 ? spec.callCost : 1; }
function headroomOf(spec, defaults) { return Number.isFinite(spec.headroomPct) ? spec.headroomPct : defaults.headroomPct; }
function allowedCalls(spec, defaults) {
  if (isCompute(spec)) return Infinity;
  return Math.max(0, Math.floor(spec.limit * (1 - headroomOf(spec, defaults) / 100)));
}
function allowedUnits(spec, defaults) {
  if (!isCompute(spec)) return Infinity;
  return Math.max(0, Math.floor(spec.limit * (1 - headroomOf(spec, defaults) / 100)));
}
function quotaCap(spec, defaults) {
  if (!spec.quota) return null;
  const amount = Number(spec.quota.amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { amount: Math.floor(amount * (1 - headroomOf(spec, defaults) / 100)), unit: spec.quota.unit, costPerCall: Number(spec.quota.costPerCall) || 1, windowSeconds: Number(spec.quota.windowSeconds) || 2592000 };
}

class RateBudget {
  constructor({ config, file, now = () => Date.now(), onEvent } = {}) {
    this.config = config || loadConfig(file);
    this.defaults = { ...DEFAULTS, ...(this.config.defaults || {}) };
    this.now = now;
    this.onEvent = onEvent;
    this.events = [];
    this.hosts = new Map();
    this.byHost = new Map();
    for (const spec of this.config.hosts) {
      const ok = usable(spec);
      const bpm = Number.isFinite(spec.budgetPerMinute) ? Math.max(1, spec.budgetPerMinute) : 1;
      this.hosts.set(spec.id, {
        spec, ok,
        windowStart: 0, windowUsed: 0, windowUnits: 0,
        minuteStart: 0, minuteUsed: 0,
        quotaStart: 0, quotaUsed: 0,
        tokens: ok ? Math.max(1, spec.burst || bpm) : 0,
        capacity: Math.max(1, spec.burst || bpm),
        lastRefill: this.now(), lastUsedAt: 0, totalCalls: 0,
        rateMultiplier: 1, limitErrors: 0, blockedUntil: 0,
        state: ok ? 'OK' : 'FAILED',
        reason: ok ? undefined : unusableReason(spec),
      });
      this.byHost.set(spec.host.toLowerCase(), spec.id);
    }
  }

  hostIdFor(urlOrHost) {
    let host = String(urlOrHost || '').toLowerCase();
    if (/^https?:\/\//.test(host)) {
      try { host = new URL(urlOrHost).host.toLowerCase(); } catch (_) { return undefined; /* unparseable url has no row; the caller gets the unlisted-host refusal */ }
    }
    return this.byHost.get(host);
  }

  spec(hostId) { return this.hosts.get(hostId)?.spec; }

  emit(kind, hostId, jobId, message, at) {
    const event = { at, kind, hostId, jobId, message };
    this.events.push(event);
    if (this.events.length > 500) this.events.shift();
    if (this.onEvent) this.onEvent(event);
  }

  roll(s, now) {
    const spec = s.spec;
    const winMs = (Number(spec.windowSeconds) || 60) * 1000;
    if (s.windowStart === 0) s.windowStart = now;
    if (now - s.windowStart >= winMs) { const b = Math.floor((now - s.windowStart) / winMs); s.windowStart += b * winMs; s.windowUsed = 0; s.windowUnits = 0; }
    if (s.minuteStart === 0) s.minuteStart = now;
    if (now - s.minuteStart >= 60000) { const b = Math.floor((now - s.minuteStart) / 60000); s.minuteStart += b * 60000; s.minuteUsed = 0; }
    const q = quotaCap(spec, this.defaults);
    if (q) {
      const qMs = q.windowSeconds * 1000;
      if (s.quotaStart === 0) s.quotaStart = now;
      if (now - s.quotaStart >= qMs) { const b = Math.floor((now - s.quotaStart) / qMs); s.quotaStart += b * qMs; s.quotaUsed = 0; }
    }
    if (s.ok && s.blockedUntil > 0 && now >= s.blockedUntil) {
      s.blockedUntil = 0;
      if (s.state === 'COOLDOWN' || s.state === 'FAILED') { s.state = 'OK'; s.reason = undefined; }
    }
  }

  refill(s, now) {
    const elapsed = Math.max(0, now - s.lastRefill);
    if (elapsed <= 0) return;
    const rate = (s.spec.budgetPerMinute / 60000) * s.rateMultiplier;
    s.tokens = Math.min(s.capacity, s.tokens + elapsed * rate);
    s.lastRefill = now;
  }

  /** What is left on one host right now, before any call is sent. */
  remaining(hostIdOrHost) {
    const hostId = this.hosts.has(hostIdOrHost) ? hostIdOrHost : this.hostIdFor(hostIdOrHost);
    const s = this.hosts.get(hostId);
    if (!s) return null;
    const now = this.now();
    this.roll(s, now);
    const spec = s.spec;
    const d = this.defaults;
    if (!s.ok) return { hostId, host: spec.host, state: 'FAILED', available: false, reason: unusableReason(spec), callsLeft: 0, unitsLeft: 0, minuteLeft: 0, quotaLeft: null };
    this.refill(s, now);
    const maxCalls = allowedCalls(spec, d);
    const maxUnits = allowedUnits(spec, d);
    const q = quotaCap(spec, d);
    const callsLeft = maxCalls === Infinity ? null : Math.max(0, maxCalls - s.windowUsed);
    const unitsLeft = maxUnits === Infinity ? null : Math.max(0, maxUnits - s.windowUnits);
    const minuteCap = Math.max(1, Math.floor(spec.budgetPerMinute * s.rateMultiplier));
    const minuteLeft = Math.max(0, minuteCap - s.minuteUsed);
    const quotaLeft = q ? Math.max(0, q.amount - s.quotaUsed) : null;
    const blockedForMs = Math.max(0, s.blockedUntil - now);
    const cost = isCompute(spec) ? costOf(spec) : 1;
    let available = true, waitMs = 0, reason = 'ready';
    if (blockedForMs > 0) { available = false; waitMs = blockedForMs; reason = `${s.state === 'COOLDOWN' ? 'limit error backoff' : 'host down'} ${blockedForMs} ms`; }
    else if (callsLeft !== null && callsLeft < 1) { available = false; waitMs = Math.max(1, s.windowStart + (Number(spec.windowSeconds) || 60) * 1000 - now); reason = `limit window budget reached (${maxCalls} calls with ${headroomOf(spec, d)}% headroom)`; }
    else if (unitsLeft !== null && unitsLeft < cost) { available = false; waitMs = Math.max(1, s.windowStart + (Number(spec.windowSeconds) || 60) * 1000 - now); reason = `limit window headroom crossed (${s.windowUnits + cost} > ${maxUnits} ${spec.unit})`; }
    else if (minuteLeft < 1) { available = false; waitMs = Math.max(1, s.minuteStart + 60000 - now); reason = `planned minute budget reached (${minuteCap}/min)`; }
    else if (q && quotaLeft < q.costPerCall) { available = false; waitMs = null; reason = `quota headroom cap reached (${q.amount} ${q.unit})`; }
    else if (s.tokens < 1) { available = false; waitMs = Math.max(1, Math.ceil((1 - s.tokens) / Math.max(1e-9, (spec.budgetPerMinute / 60000) * s.rateMultiplier))); reason = 'pacing token bucket wait'; }
    return { hostId, host: spec.host, state: s.state, available, waitMs, reason, callsLeft, unitsLeft, minuteLeft, quotaLeft, rateMultiplier: s.rateMultiplier, blockedForMs };
  }

  /** Order candidate hosts: most remaining quota first, least recently used next, table order last. */
  _order(hostIds, now) {
    const list = [];
    hostIds.forEach((id, index) => {
      const s = this.hosts.get(id);
      if (!s) return;
      this.roll(s, now);
      const rem = this.remaining(id);
      const spec = s.spec;
      const d = this.defaults;
      const cFrac = rem.callsLeft === null ? 1 : rem.callsLeft / Math.max(1, allowedCalls(spec, d));
      const uFrac = rem.unitsLeft === null ? 1 : rem.unitsLeft / Math.max(1, allowedUnits(spec, d));
      const mFrac = rem.minuteLeft / Math.max(1, Math.floor(spec.budgetPerMinute * s.rateMultiplier));
      const score = Math.min(cFrac, uFrac, mFrac);
      list.push({ id, index, score, rem, lastUsedAt: s.lastUsedAt });
    });
    return list.sort((a, b) => (b.score - a.score) || (a.lastUsedAt - b.lastUsedAt) || (a.index - b.index));
  }

  /**
   * Reserve one call now on the best listed host, or refuse without sending. Never waits and never retries.
   * hosts may be one host id or an array of ids.
   */
  tryLease(hosts, jobId = 'block-watch') {
    const ids = Array.isArray(hosts) ? hosts : [hosts];
    const known = ids.filter((id) => this.hosts.has(id));
    if (known.length === 0) return { ok: false, refused: true, waitMs: null, reason: `no listed host: ${ids.join(', ')}` };
    const now = this.now();
    const ordered = this._order(known, now);
    const reasons = [];
    let minWait = null;
    for (const cand of ordered) {
      const s = this.hosts.get(cand.id);
      const rem = cand.rem;
      if (!rem.available) {
        reasons.push(`${cand.id}: ${rem.reason}`);
        if (Number.isFinite(rem.waitMs) && rem.waitMs > 0) minWait = minWait === null ? rem.waitMs : Math.min(minWait, rem.waitMs);
        continue;
      }
      const spec = s.spec;
      const d = this.defaults;
      // consume before the caller sends: remaining quota is decremented here, not after a reply
      s.tokens -= 1;
      s.windowUsed += 1;
      s.windowUnits += isCompute(spec) ? costOf(spec) : 1;
      s.minuteUsed += 1;
      const q = quotaCap(spec, d);
      if (q) s.quotaUsed += q.costPerCall;
      s.totalCalls += 1;
      s.lastUsedAt = now;
      const remainingAfter = this.remaining(cand.id);
      return {
        ok: true,
        lease: {
          jobId, hostId: cand.id, host: spec.host, at: now, recorded: false,
          costCalls: 1, costUnits: q ? q.costPerCall : costOf(spec),
          remainingAfter,
        },
      };
    }
    const message = `rate budget REFUSED: job=${jobId} no host is available; no request was sent; ${reasons.join('; ')}`;
    this.emit('refused', ordered[0]?.id || ids[0], jobId, message, now);
    return { ok: false, refused: true, waitMs: minWait, reason: message };
  }

  /** Record the first limit error once: cool the host and halve its rate. The caller must not retry the pass. */
  recordOutcome(lease, outcome = {}) {
    if (!lease || lease.recorded) return;
    lease.recorded = true;
    const s = this.hosts.get(lease.hostId);
    if (!s) return;
    const now = this.now();
    const d = this.defaults;
    if (outcome.limitError === true || outcome.status === 429) {
      s.limitErrors += 1;
      s.rateMultiplier = Math.max(d.minRateMultiplier, s.rateMultiplier * 0.5);
      const backoff = Math.max(0, outcome.backoffMs ?? d.limitErrorBackoffMs);
      s.blockedUntil = now + backoff;
      s.state = 'COOLDOWN';
      s.reason = `limit error backoff ${backoff} ms`;
      const next = this._order([...this.hosts.keys()], now).find((c) => c.rem.available)?.id || 'none';
      this.emit('rate-limit', lease.hostId, lease.jobId, `RATE LIMIT: host=${lease.hostId} job=${lease.jobId} status=${outcome.status ?? 429} backed off ${backoff}ms; rate cut to ${Math.round(s.rateMultiplier * 100)}%; no retry in this pass; next host=${next}${outcome.detail ? `; detail=${String(outcome.detail).slice(0, 120)}` : ''}`, now);
    } else if (outcome.down === true) {
      const backoff = Math.max(0, outcome.backoffMs ?? d.downBackoffMs);
      s.blockedUntil = now + backoff;
      s.state = 'DOWN';
      s.reason = `host down ${backoff} ms`;
      this.emit('down', lease.hostId, lease.jobId, `HOST FAILED: host=${lease.hostId} job=${lease.jobId} skipped for ${backoff}ms${outcome.detail ? `; detail=${String(outcome.detail).slice(0, 120)}` : ''}`, now);
    } else {
      this.emit('success', lease.hostId, lease.jobId, `RATE OK: host=${lease.hostId} job=${lease.jobId} remaining calls=${s.ok && !isCompute(s.spec) ? Math.max(0, allowedCalls(s.spec, d) - s.windowUsed) : 'n/a'}`, now);
    }
  }

  recordSuccess(lease) { this.recordOutcome(lease, {}); }
  recordLimitError(lease, status = 429, detail) { this.recordOutcome(lease, { limitError: true, status, detail }); }
  recordDown(lease, detail) { this.recordOutcome(lease, { down: true, detail }); }

  snapshot() {
    const now = this.now();
    const hosts = {};
    for (const id of this.hosts.keys()) hosts[id] = this.remaining(id);
    return { at: now, hosts, events: this.events.slice(-20) };
  }
}

module.exports = { RateBudget, loadConfig, usable, usableReason: unusableReason, DEFAULT_FILE, DEFAULTS };
