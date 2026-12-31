// PURPOSE: Ratebudget module or file in chronos-console.
'use strict';
// One shared rate budget for every Chronos watcher, same host table shape as the keeper's config/rate-budget.json
// (src/rate-budget.ts: RateBudgetController). Remaining calls and units per host are checked before any request is
// sent; each call takes the host with the most remaining quota so load spreads across hosts; the first rate limit
// error (HTTP 429 or a rate-limit message) cools that host, halves its rate and sets a wait that doubles on the next
// limit error on the same host; the pass is not retried. A host with no usable documented limit (FAILED / NOT_CALLED /
// null limit) is refused, never guessed.
//
// Shared live state: when a state file is in use (stateFile option, or CHRONOS_RATE_BUDGET_STATE_FILE, or the default
// data/rate-budget-state.json for a config read from file), every host has one row in that file with limit,
// windowSeconds, used, remaining and lastResetAt, in the keeper's state/rate-budget.json shape (schema
// rate-budget-live/v1, generatedAtUtc/Pt, hosts[].callsInWindow/callsLeftWindow/timeToResetSeconds/rateMultiplier/...).
// Point CHRONOS_RATE_BUDGET_STATE_FILE at <keeper>/state/rate-budget.json (and CHRONOS_RATE_BUDGET_FILE at
// <keeper>/config/rate-budget.json) so keeper and Chronos read and write the same budget file. Every lease and outcome
// is written atomically under a lock file before the request is sent, so another process sees the consumed quota.
//
// Guard: tryLease refuses loudly (event kind guard, guard code, reason) and assertCanSend throws
// RateBudgetGuardError when a caller has no budget row (unknown host or no row in the shared state) or when the state
// row is stale beyond its window (updatedAt older than windowSeconds). Renew the budget explicitly to open a fresh
// window when the state went stale; a send path never silently refreshes stale state.

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FILE = path.join(__dirname, '..', 'config', 'rate-budget.json');
const DEFAULT_STATE_FILE = path.join(__dirname, '..', 'data', 'rate-budget-state.json');
const STATE_SCHEMA = 'rate-budget-live/v1';
const DEFAULTS = { headroomPct: 20, limitErrorBackoffMs: 300000, downBackoffMs: 300000, minRateMultiplier: 0.125, maxRateMultiplier: 1, maxBackoffMs: 3600000, maxWaitMs: 0 };

const PT_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function ptTime(ms) {
  const p = {};
  for (const part of PT_FMT.formatToParts(new Date(ms))) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} PT`;
}

const LOCK_SLEEP = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) { Atomics.wait(LOCK_SLEEP, 0, 0, ms); }
function defaultSleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

class RateBudgetGuardError extends Error {
  constructor(code, message, hostId) {
    super(message);
    this.name = 'RateBudgetGuardError';
    this.code = code;
    this.guard = true;
    if (hostId !== undefined) this.hostId = hostId;
  }
}

function configFile(file) {
  return file || process.env.CHRONOS_RATE_BUDGET_FILE || DEFAULT_FILE;
}

function resolveStateFile({ config, stateFile, shared } = {}) {
  if (stateFile === false) return null;
  if (typeof stateFile === 'string' && stateFile !== '') return stateFile;
  if (shared === true) return process.env.CHRONOS_RATE_BUDGET_STATE_FILE || DEFAULT_STATE_FILE;
  if (config) return null;
  return process.env.CHRONOS_RATE_BUDGET_STATE_FILE || DEFAULT_STATE_FILE;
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
  constructor({ config, file, now = () => Date.now(), onEvent, stateFile, shared, actor = 'chronos', autoRenew = false } = {}) {
    this.config = config || loadConfig(file);
    this.defaults = { ...DEFAULTS, ...(this.config.defaults || {}) };
    this.now = now;
    this.onEvent = onEvent;
    this.actor = actor;
    // autoRenew is for a long-running watcher with a shared live state file: a host idle beyond its own window is an
    // expired window (its old calls no longer count), so the window is rolled and the host is usable. Default false:
    // a send path still refuses a stale row loudly (STALE_BUDGET) until the caller renews it explicitly.
    this.autoRenew = !!autoRenew;
    this.stateFile = resolveStateFile({ config, stateFile, shared });
    this.events = [];
    this.hosts = new Map();
    this.byHost = new Map();
    this.activeHostId = null;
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
        rateMultiplier: 1, limitErrors: 0, backoffMs: 0, blockedUntil: 0,
        state: ok ? 'OK' : 'FAILED',
        reason: ok ? undefined : unusableReason(spec),
        rowPresent: !this.stateFile, updatedAt: 0, lastResetAt: 0,
      });
      this.byHost.set(spec.host.toLowerCase(), spec.id);
    }
    if (this.stateFile) this._initSharedState();
  }

  _initSharedState() {
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    this._withLock(() => {
      const now = this.now();
      const disk = this._readState();
      if (disk === null) {
        // first writer opens the shared file: one row per configured host, fresh window
        for (const s of this.hosts.values()) {
          s.rowPresent = true;
          s.windowStart = now; s.minuteStart = now;
          s.lastResetAt = now; s.updatedAt = now; s.lastRefill = now;
          if (s.ok) s.tokens = s.capacity;
        }
        this._writeStateLocked(now);
        return;
      }
      this._applyState(disk, now);
    });
  }

  _readState() {
    if (!this.stateFile) return null;
    let text;
    try {
      text = fs.readFileSync(this.stateFile, 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') return null;
      throw new RateBudgetGuardError('STATE_UNREADABLE', `rate budget GUARD: cannot read shared state ${this.stateFile}: ${e.message}`);
    }
    let state;
    try {
      state = JSON.parse(text);
    } catch (e) {
      throw new RateBudgetGuardError('STATE_INVALID', `rate budget GUARD: shared state ${this.stateFile} is not valid JSON: ${e.message}`);
    }
    if (!state || state.schema !== STATE_SCHEMA || !Array.isArray(state.hosts)) {
      throw new RateBudgetGuardError('STATE_INVALID', `rate budget GUARD: shared state ${this.stateFile} is not ${STATE_SCHEMA} with a hosts array`);
    }
    return state;
  }

  /** Hydrate one host row from the shared state (our columns first, keeper snapshot columns as fallback). */
  _hydrate(s, row, rootAt, now) {
    const spec = s.spec;
    const d = this.defaults;
    const winMs = (Number(spec.windowSeconds) || 60) * 1000;
    s.rowPresent = true;
    const rowUpdated = Number(row.updatedAt);
    s.updatedAt = Number.isFinite(rowUpdated) && rowUpdated > 0 ? rowUpdated : rootAt;
    let ws = Number(row.windowStartedAt);
    if (!Number.isFinite(ws) || ws <= 0) {
      const resetAt = Number(row.windowResetAt);
      if (Number.isFinite(resetAt) && resetAt > 0) ws = resetAt - winMs;
      else if (row.timeToResetSeconds !== undefined && row.timeToResetSeconds !== null && Number.isFinite(Number(row.timeToResetSeconds))) ws = now - (winMs - Number(row.timeToResetSeconds) * 1000);
      else ws = s.updatedAt - winMs;
    }
    s.windowStart = ws;
    const callsNum = Number(row.callsInWindow);
    const usedNum = Number(row.used);
    const hadUsed = row.used !== undefined && row.used !== null && Number.isFinite(usedNum);
    const hadCalls = row.callsInWindow !== undefined && row.callsInWindow !== null && Number.isFinite(callsNum);
    if (isCompute(spec)) {
      s.windowUnits = hadUsed ? Math.max(0, usedNum) : (hadCalls ? Math.max(0, callsNum) * costOf(spec) : 0);
      s.windowUsed = hadCalls ? Math.max(0, callsNum) : 0;
    } else {
      s.windowUsed = hadUsed ? Math.max(0, usedNum) : (hadCalls ? Math.max(0, callsNum) : 0);
      s.windowUnits = 0;
    }
    const rowReset = Number(row.lastResetAt);
    s.lastResetAt = Number.isFinite(rowReset) && rowReset > 0 ? rowReset : ws;
    const minReset = Number(row.minuteResetSeconds);
    if (Number.isFinite(minReset)) s.minuteStart = now - (60000 - Math.min(60000, Math.max(0, minReset * 1000)));
    else s.minuteStart = s.windowStart;
    s.minuteUsed = Math.max(0, Number(row.callsInMinute) || 0);
    const q = quotaCap(spec, d);
    if (q) {
      if (row.quotaUsed !== undefined && Number.isFinite(Number(row.quotaUsed))) s.quotaUsed = Math.max(0, Number(row.quotaUsed));
      else if (row.quotaLeft !== undefined && Number.isFinite(Number(row.quotaLeft))) s.quotaUsed = Math.max(0, q.amount - Number(row.quotaLeft));
      else s.quotaUsed = 0;
      s.quotaStart = s.windowStart;
    }
    const mult = Number(row.rateMultiplier);
    s.rateMultiplier = Number.isFinite(mult) ? Math.min(Number.isFinite(d.maxRateMultiplier) ? d.maxRateMultiplier : 1, Math.max(d.minRateMultiplier, mult)) : 1;
    s.limitErrors = Math.max(0, Number(row.limitErrors) || 0);
    s.backoffMs = Math.max(0, Number(row.backoffMs) || 0);
    const blocked = Number(row.blockedUntil);
    s.blockedUntil = Number.isFinite(blocked) && blocked > 0 ? blocked : (row.state === 'COOLDOWN' ? s.updatedAt + (s.backoffMs || d.limitErrorBackoffMs) : 0);
    if (!s.ok) s.state = 'FAILED';
    else if (row.state === 'COOLDOWN' || row.state === 'DOWN' || row.state === 'FAILED' || row.state === 'OK') {
      s.state = row.state;
      if (s.state === 'FAILED' && s.ok) s.state = 'OK';
    }
    if (row.reason) s.reason = String(row.reason).slice(0, 200);
    s.totalCalls = Math.max(s.totalCalls, Math.max(0, Number(row.callsMade) || 0));
    s.tokens = row.tokens !== undefined && Number.isFinite(Number(row.tokens))
      ? Math.min(s.capacity, Math.max(0, Number(row.tokens)))
      : Math.max(0, s.capacity - s.minuteUsed);
    s.lastRefill = now;
  }

  _applyState(state, now) {
    if (!state || state.schema !== STATE_SCHEMA || !Array.isArray(state.hosts)) {
      throw new RateBudgetGuardError('STATE_INVALID', `rate budget GUARD: shared state ${this.stateFile} is not ${STATE_SCHEMA} with a hosts array`);
    }
    const rootNum = Number(state.updatedAt);
    const rootAt = Number.isFinite(rootNum) && rootNum > 0 ? rootNum : (Date.parse(state.generatedAtUtc || '') || now);
    const seen = new Set();
    for (const row of state.hosts) {
      if (!row || typeof row !== 'object') continue;
      let id = typeof row.id === 'string' && this.hosts.has(row.id) ? row.id : undefined;
      if (!id && typeof row.host === 'string') id = this.byHost.get(row.host.toLowerCase());
      const s = id ? this.hosts.get(id) : undefined;
      if (!s) continue;
      this._hydrate(s, row, rootAt, now);
      seen.add(id);
    }
    for (const [id, s] of this.hosts) if (!seen.has(id)) s.rowPresent = false;
  }

  _lockPath() { return `${this.stateFile}.lock`; }

  _withLock(fn) {
    if (!this.stateFile) return fn();
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    const lock = this._lockPath();
    let fd;
    for (let i = 0; i < 50; i += 1) {
      try { fd = fs.openSync(lock, 'wx'); break; } catch (e) {
        if (!e || e.code !== 'EEXIST') throw new RateBudgetGuardError('LOCK_FAILED', `rate budget GUARD: cannot take shared state lock ${lock}: ${e && e.message}`);
        try {
          const st = fs.statSync(lock);
          if (Date.now() - st.mtimeMs > 5000) fs.unlinkSync(lock);
        } catch (statErr) {
          if (statErr && statErr.code !== 'ENOENT' && statErr.code !== 'EPERM') throw new RateBudgetGuardError('LOCK_FAILED', `rate budget GUARD: cannot inspect shared state lock ${lock}: ${statErr.message}`);
          // ENOENT: the holder just released it; retry below. EPERM: lock disappeared between stat and unlink; retry below.
        }
        if (i < 49) sleepSync(10);
      }
    }
    if (fd === undefined) throw new RateBudgetGuardError('LOCK_BUSY', `rate budget GUARD: shared state lock is busy (${lock}); no request sent`);
    try {
      try { fs.writeSync(fd, String(process.pid)); } catch (writeErr) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* pid text in the lock is diagnostic only */ }
      return fn();
    } finally {
      try { fs.closeSync(fd); } catch (closeErr) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* close is best effort after fn returned or threw */ }
      try { fs.unlinkSync(lock); } catch (unlinkErr) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* a lock left behind is cleared by age on the next caller */ }
    }
  }

  _rowFor(id, now) {
    const s = this.hosts.get(id);
    const spec = s.spec;
    const d = this.defaults;
    this.roll(s, now);
    const maxCalls = allowedCalls(spec, d);
    const maxUnits = allowedUnits(spec, d);
    const q = quotaCap(spec, d);
    const winSec = Number(spec.windowSeconds) || 60;
    const winMs = winSec * 1000;
    const windowResetAt = (s.windowStart || now) + winMs;
    const used = isCompute(spec) ? s.windowUnits : s.windowUsed;
    const remaining = isCompute(spec) ? (maxUnits === Infinity ? null : Math.max(0, maxUnits - s.windowUnits)) : (maxCalls === Infinity ? null : Math.max(0, maxCalls - s.windowUsed));
    const minuteCap = Math.max(1, Math.floor((spec.budgetPerMinute || 1) * s.rateMultiplier));
    return {
      id,
      host: spec.host,
      calledFor: spec.calledFor || '',
      kind: spec.kind || '',
      limit: Number.isFinite(spec.limit) ? spec.limit : null,
      unit: spec.unit || '',
      windowSeconds: winSec,
      limitStatus: spec.limitStatus || 'OK',
      headroomPct: headroomOf(spec, d),
      budgetPerMinute: Number.isFinite(spec.budgetPerMinute) ? spec.budgetPerMinute : 0,
      plannedPerMinute: Number.isFinite(spec.budgetPerMinute) ? Math.round(spec.budgetPerMinute * s.rateMultiplier * 100) / 100 : 0,
      callCost: costOf(spec),
      costUnit: spec.costUnit || '',
      callsMade: s.totalCalls,
      used,
      remaining,
      callsInWindow: s.windowUsed,
      callsLeftWindow: maxCalls === Infinity ? null : Math.max(0, maxCalls - s.windowUsed),
      callsInMinute: s.minuteUsed,
      callsLeftMinute: Math.max(0, minuteCap - s.minuteUsed),
      timeToResetSeconds: Math.max(0, Math.ceil((windowResetAt - now) / 1000)),
      minuteResetSeconds: Math.max(0, Math.ceil((s.minuteStart + 60000 - now) / 1000)),
      rateMultiplier: s.rateMultiplier,
      limitErrors: s.limitErrors,
      backoffMs: s.backoffMs,
      blockedUntil: s.blockedUntil || null,
      state: s.state,
      reason: s.reason || null,
      active: this.activeHostId === id,
      liveState: spec.liveState || '',
      fallbacks: Array.isArray(spec.fallbacks) ? spec.fallbacks : [],
      sourceUrl: spec.sourceUrl || '',
      sourceReadAt: spec.sourceReadAt || '',
      windowStartedAt: s.windowStart || now,
      windowResetAt,
      lastResetAt: s.lastResetAt || s.windowStart || now,
      updatedAt: now,
      updatedBy: this.actor,
      quota: spec.quota || null,
      quotaUsed: q ? s.quotaUsed : null,
      quotaLeft: q ? Math.max(0, q.amount - s.quotaUsed) : null,
    };
  }

  _writeStateLocked(now) {
    if (!this.stateFile) return;
    const rows = [];
    for (const id of this.hosts.keys()) {
      const s = this.hosts.get(id);
      if (s.rowPresent === false) continue;
      rows.push(this._rowFor(id, now));
    }
    let totalSafeCallsPerHour = 0;
    for (const s of this.hosts.values()) {
      if (s.ok) totalSafeCallsPerHour += Math.max(0, Math.round((Number(s.spec.budgetPerMinute) || 0) * s.rateMultiplier * 60));
    }
    const active = this.activeHostId ? this.hosts.get(this.activeHostId) : null;
    const state = {
      schema: STATE_SCHEMA,
      writer: this.actor,
      generatedAtUtc: new Date(now).toISOString(),
      generatedAtPt: ptTime(now),
      updatedAt: now,
      updatedAtUtc: new Date(now).toISOString(),
      updatedAtPt: ptTime(now),
      activeHostId: this.activeHostId || null,
      activeHost: active ? active.spec.host : null,
      totalSafeCallsPerHour,
      jobs: (this.config.jobs || []).map((j) => ({ id: j.id, description: j.description, hosts: j.hosts })),
      hosts: rows,
    };
    const body = `${JSON.stringify(state, null, 2)}\n`;
    const tmp = `${this.stateFile}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    try {
      fs.writeFileSync(tmp, body, { encoding: 'utf8', mode: 0o644 });
      fs.renameSync(tmp, this.stateFile);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (cleanupErr) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* temp file may not exist; the write error below is the loud failure */ }
      throw new RateBudgetGuardError('STATE_WRITE', `rate budget GUARD: cannot write shared state ${this.stateFile}: ${e.message}`);
    }
  }

  hostIdFor(urlOrHost) {
    let host = String(urlOrHost || '').toLowerCase();
    // any scheme with an authority (https, http, wss, ws): a websocket RPC URL names the same host row as its https form
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(host)) {
      try { host = new URL(urlOrHost).host.toLowerCase(); } catch (_) { return undefined; /* unparseable url has no row; the caller gets the unlisted-host guard */ }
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
    if (s.windowStart === 0) { s.windowStart = now; if (!s.lastResetAt) s.lastResetAt = now; }
    if (now - s.windowStart >= winMs) { const b = Math.floor((now - s.windowStart) / winMs); s.windowStart += b * winMs; s.windowUsed = 0; s.windowUnits = 0; s.lastResetAt = s.windowStart; }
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
      if (s.state === 'COOLDOWN' || s.state === 'FAILED' || s.state === 'DOWN') { s.state = 'OK'; s.reason = undefined; }
    }
  }

  refill(s, now) {
    const elapsed = Math.max(0, now - s.lastRefill);
    if (elapsed <= 0) return;
    const rate = (s.spec.budgetPerMinute / 60000) * s.rateMultiplier;
    s.tokens = Math.min(s.capacity, s.tokens + elapsed * rate);
    s.lastRefill = now;
  }

  _staleMs(s, now) { return now - (Number(s.updatedAt) || 0); }

  _guardHost(hostId, now) {
    const s = this.hosts.get(hostId);
    if (!s) throw new RateBudgetGuardError('NO_BUDGET_ROW', `rate budget GUARD: NO BUDGET ROW: host id "${hostId}" is not in the rate table; no request sent`, hostId);
    if (!this.stateFile) return;
    if (s.rowPresent === false) throw new RateBudgetGuardError('NO_BUDGET_ROW', `rate budget GUARD: NO BUDGET ROW: host=${hostId} has no row in shared state ${this.stateFile}; no request sent`, hostId);
    if (!s.ok) return;
    const winMs = (Number(s.spec.windowSeconds) || 60) * 1000;
    const age = this._staleMs(s, now);
    if (!Number.isFinite(age) || age > winMs) {
      if (this.autoRenew) { this.roll(s, now); s.updatedAt = now; return; }
      throw new RateBudgetGuardError('STALE_BUDGET', `rate budget GUARD: STALE BUDGET: host=${hostId} last updated ${Math.max(0, age)} ms ago, beyond its ${winMs} ms window; no request sent; renew the shared budget first`, hostId);
    }
  }

  /** Throw loudly instead of letting a caller send with no budget row, stale state, or no headroom. */
  assertCanSend(hostIdOrHost) {
    const now = this.now();
    const id = this.hosts.has(hostIdOrHost) ? hostIdOrHost : this.hostIdFor(hostIdOrHost);
    if (!id) throw new RateBudgetGuardError('NO_BUDGET_ROW', `rate budget GUARD: NO BUDGET ROW: host "${hostIdOrHost}" is not in the rate table; no request sent`, String(hostIdOrHost));
    const check = () => {
      this._guardHost(id, now);
      const rem = this.remaining(id);
      if (!rem) throw new RateBudgetGuardError('NO_BUDGET_ROW', `rate budget GUARD: NO BUDGET ROW: host=${id} has no budget row; no request sent`, id);
      if (!rem.available) throw new RateBudgetGuardError(rem.guard || 'NO_HEADROOM', `rate budget GUARD: NO HEADROOM: host=${id} ${rem.reason}; no request sent`, id);
      return rem;
    };
    if (!this.stateFile) return check();
    return this._withLock(() => {
      const disk = this._readState();
      if (disk === null) throw new RateBudgetGuardError('STATE_MISSING', `rate budget GUARD: shared state ${this.stateFile} is missing; no request sent`, id);
      this._applyState(disk, now);
      return check();
    });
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
    const winMs = (Number(spec.windowSeconds) || 60) * 1000;
    const maxCalls = allowedCalls(spec, d);
    const maxUnits = allowedUnits(spec, d);
    const q = quotaCap(spec, d);
    const used = isCompute(spec) ? s.windowUnits : s.windowUsed;
    const remainingCount = isCompute(spec) ? (maxUnits === Infinity ? null : Math.max(0, maxUnits - s.windowUnits)) : (maxCalls === Infinity ? null : Math.max(0, maxCalls - s.windowUsed));
    const minuteCap = Math.max(1, Math.floor((spec.budgetPerMinute || 0) * s.rateMultiplier));
    let stale = !!this.stateFile && s.ok && s.rowPresent !== false && (!Number.isFinite(Number(s.updatedAt)) || this._staleMs(s, now) > winMs);
    if (stale && this.autoRenew) { this.roll(s, now); s.updatedAt = now; stale = false; }
    const missingRow = !!this.stateFile && s.rowPresent === false;
    const guard = missingRow ? 'NO_BUDGET_ROW' : (stale ? 'STALE_BUDGET' : null);
    const base = {
      hostId, host: spec.host,
      limit: Number.isFinite(spec.limit) ? spec.limit : null,
      unit: spec.unit || '',
      windowSeconds: Number(spec.windowSeconds) || 60,
      used,
      remaining: remainingCount,
      callsLeft: maxCalls === Infinity ? null : Math.max(0, maxCalls - s.windowUsed),
      unitsLeft: maxUnits === Infinity ? null : Math.max(0, maxUnits - s.windowUnits),
      minuteLeft: Math.max(0, minuteCap - s.minuteUsed),
      quotaLeft: q ? Math.max(0, q.amount - s.quotaUsed) : null,
      rateMultiplier: s.rateMultiplier,
      blockedForMs: Math.max(0, s.blockedUntil - now),
      lastResetAt: s.lastResetAt || s.windowStart || null,
      windowStartedAt: s.windowStart || null,
      windowResetAt: (s.windowStart || now) + winMs,
      updatedAt: s.updatedAt || null,
      stale,
      guard,
    };
    if (missingRow) return { ...base, state: 'NO_ROW', available: false, waitMs: null, reason: `rate budget GUARD: NO BUDGET ROW: host=${hostId} has no row in shared state`, callsLeft: 0, unitsLeft: 0, minuteLeft: 0, quotaLeft: null };
    if (!s.ok) return { ...base, state: 'FAILED', available: false, reason: unusableReason(spec), callsLeft: 0, unitsLeft: 0, minuteLeft: 0, quotaLeft: null };
    if (stale) {
      const age = Math.max(0, this._staleMs(s, now));
      return { ...base, state: s.state, available: false, waitMs: null, reason: `rate budget GUARD: STALE BUDGET: host=${hostId} last updated ${age} ms ago, beyond its ${winMs} ms window; renew the shared budget first` };
    }
    this.refill(s, now);
    const callsLeft = maxCalls === Infinity ? null : Math.max(0, maxCalls - s.windowUsed);
    const unitsLeft = maxUnits === Infinity ? null : Math.max(0, maxUnits - s.windowUnits);
    const minuteLeft = Math.max(0, minuteCap - s.minuteUsed);
    const quotaLeft = q ? Math.max(0, q.amount - s.quotaUsed) : null;
    const cost = isCompute(spec) ? costOf(spec) : 1;
    const blockedForMs = Math.max(0, s.blockedUntil - now);
    let available = true, waitMs = 0, reason = 'ready';
    if (blockedForMs > 0) { available = false; waitMs = blockedForMs; reason = `${s.state === 'COOLDOWN' ? 'limit error backoff' : 'host down'} ${blockedForMs} ms`; }
    else if (callsLeft !== null && callsLeft < 1) { available = false; waitMs = Math.max(1, s.windowStart + winMs - now); reason = `limit window budget reached (${maxCalls} calls with ${headroomOf(spec, d)}% headroom)`; }
    else if (unitsLeft !== null && unitsLeft < cost) { available = false; waitMs = Math.max(1, s.windowStart + winMs - now); reason = `limit window headroom crossed (${s.windowUnits + cost} > ${maxUnits} ${spec.unit})`; }
    else if (minuteLeft < 1) { available = false; waitMs = Math.max(1, s.minuteStart + 60000 - now); reason = `planned minute budget reached (${minuteCap}/min)`; }
    else if (q && quotaLeft < q.costPerCall) { available = false; waitMs = null; reason = `quota headroom cap reached (${q.amount} ${q.unit})`; }
    else if (s.tokens < 1) { available = false; waitMs = Math.max(1, Math.ceil((1 - s.tokens) / Math.max(1e-9, (spec.budgetPerMinute / 60000) * s.rateMultiplier))); reason = 'pacing token bucket wait'; }
    return { ...base, state: s.state, available, waitMs, reason, callsLeft, unitsLeft, minuteLeft, quotaLeft, rateMultiplier: s.rateMultiplier };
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
      const mFrac = rem.minuteLeft / Math.max(1, Math.floor((spec.budgetPerMinute || 1) * s.rateMultiplier));
      const score = Math.min(cFrac, uFrac, mFrac);
      list.push({ id, index, score, rem, lastUsedAt: s.lastUsedAt });
    });
    return list.sort((a, b) => (b.score - a.score) || (a.lastUsedAt - b.lastUsedAt) || (a.index - b.index));
  }

  _tryLeaseLocked(hosts, jobId) {
    const ids = Array.isArray(hosts) ? hosts : [hosts];
    const missing = ids.filter((id) => !this.hosts.has(id));
    if (missing.length > 0) {
      const message = `rate budget GUARD: NO BUDGET ROW: host id${missing.length > 1 ? 's' : ''} ${missing.join(', ')} not in the rate table; no request sent`;
      const err = new RateBudgetGuardError('NO_BUDGET_ROW', message, missing[0]);
      this.emit('guard', missing[0], jobId, message, this.now());
      return { ok: false, refused: true, waitMs: null, guard: err.code, reason: `rate budget REFUSED: ${message}` };
    }
    const now = this.now();
    const ordered = this._order(ids, now);
    const reasons = [];
    let minWait = null;
    let guardCode = null;
    for (const cand of ordered) {
      const s = this.hosts.get(cand.id);
      const rem = cand.rem;
      try {
        this._guardHost(cand.id, now);
      } catch (e) {
        if (!(e instanceof RateBudgetGuardError)) throw e;
        guardCode = guardCode || e.code;
        reasons.push(`${cand.id}: GUARD ${e.code} ${e.message}`);
        this.emit('guard', cand.id, jobId, e.message, now);
        continue;
      }
      if (!rem.available) {
        reasons.push(`${cand.id}: ${rem.reason}`);
        if (rem.guard) guardCode = guardCode || rem.guard;
        if (Number.isFinite(rem.waitMs) && rem.waitMs > 0) minWait = minWait === null ? rem.waitMs : Math.min(minWait, rem.waitMs);
        continue;
      }
      const spec = s.spec;
      const d = this.defaults;
      // consume and write the shared state before the caller sends: remaining quota is decremented here, not after a reply
      s.tokens -= 1;
      s.windowUsed += 1;
      s.windowUnits += isCompute(spec) ? costOf(spec) : 1;
      s.minuteUsed += 1;
      const q = quotaCap(spec, d);
      if (q) s.quotaUsed += q.costPerCall;
      s.totalCalls += 1;
      s.lastUsedAt = now;
      s.updatedAt = now;
      this.activeHostId = cand.id;
      try {
        this._writeStateLocked(now);
      } catch (e) {
        if (!(e instanceof RateBudgetGuardError)) throw e;
        this.emit('guard', cand.id, jobId, e.message, now);
        return { ok: false, refused: true, waitMs: null, guard: e.code, reason: `rate budget REFUSED: ${e.message}` };
      }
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
    this.emit(guardCode ? 'guard' : 'refused', ordered[0]?.id || ids[0], jobId, message, now);
    return { ok: false, refused: true, waitMs: minWait, ...(guardCode ? { guard: guardCode } : {}), reason: message };
  }

  /**
   * Reserve one call now on the best listed host, or refuse without sending. Never waits and never retries.
   * With shared state, reloads the file and writes the consumed row under lock before returning the lease.
   * hosts may be one host id or an array of ids.
   */
  tryLease(hosts, jobId = 'block-watch') {
    const now = this.now();
    try {
      if (!this.stateFile) return this._tryLeaseLocked(hosts, jobId);
      return this._withLock(() => {
        const disk = this._readState();
        if (disk === null) throw new RateBudgetGuardError('STATE_MISSING', `rate budget GUARD: shared state file ${this.stateFile} is missing; no request sent`);
        this._applyState(disk, this.now());
        return this._tryLeaseLocked(hosts, jobId);
      });
    } catch (e) {
      if (e instanceof RateBudgetGuardError) {
        this.emit('guard', e.hostId || (Array.isArray(hosts) ? hosts[0] : hosts) || 'none', jobId, e.message, now);
        return { ok: false, refused: true, waitMs: null, guard: e.code, reason: `rate budget REFUSED: ${e.message}` };
      }
      throw e;
    }
  }

  /** Acquire a lease, waiting out a finite headroom wait inside maxWaitMs when needed; stale/no-row guard never waits. */
  async waitForLease(hosts, jobId = 'block-watch', { maxWaitMs, sleep = defaultSleep } = {}) {
    const limitMs = Number.isFinite(maxWaitMs) ? Math.max(0, maxWaitMs) : Math.max(0, Number(this.defaults.maxWaitMs) || 0);
    let waited = 0;
    for (let i = 0; i < 1000; i += 1) {
      const out = this.tryLease(hosts, jobId);
      if (out.ok) return { ...out, waitedMs: waited };
      const wait = out.waitMs;
      if (out.guard || !Number.isFinite(wait) || wait <= 0 || waited + wait > limitMs) return { ...out, waitedMs: waited };
      this.emit('wait', Array.isArray(hosts) ? hosts[0] : hosts, jobId, `RATE WAIT: job=${jobId} waiting ${wait}ms for headroom; no request sent`, this.now());
      await sleep(wait);
      waited += wait;
    }
    return { ok: false, refused: true, waitMs: null, waitedMs: waited, reason: `rate budget REFUSED: job=${jobId} wait loop did not finish` };
  }

  /** Record the first limit error once: cool the host, halve its rate and grow the wait. The caller must not retry the pass. */
  recordOutcome(lease, outcome = {}) {
    if (!lease || lease.recorded) return;
    lease.recorded = true;
    const apply = () => {
      const s = this.hosts.get(lease.hostId);
      if (!s) return;
      const now = this.now();
      const d = this.defaults;
      if (outcome.limitError === true || outcome.status === 429) {
        s.limitErrors += 1;
        const base = Math.max(0, outcome.backoffMs ?? d.limitErrorBackoffMs);
        const prev = Number(s.backoffMs) || 0;
        const backoff = prev > 0 ? Math.min(Number.isFinite(d.maxBackoffMs) ? d.maxBackoffMs : 3600000, Math.max(base, prev * 2)) : base;
        s.backoffMs = backoff;
        s.rateMultiplier = Math.max(d.minRateMultiplier, s.rateMultiplier * 0.5);
        s.blockedUntil = now + backoff;
        s.state = 'COOLDOWN';
        s.reason = `limit error backoff ${backoff} ms`;
        s.updatedAt = now;
        const next = this._order([...this.hosts.keys()], now).find((c) => c.rem.available)?.id || 'none';
        this.emit('rate-limit', lease.hostId, lease.jobId, `RATE LIMIT: host=${lease.hostId} job=${lease.jobId} status=${outcome.status ?? 429} backed off ${backoff}ms; rate cut to ${Math.round(s.rateMultiplier * 100)}%; next limit error on this host waits ×2; no retry in this pass; next host=${next}${outcome.detail ? `; detail=${String(outcome.detail).slice(0, 120)}` : ''}`, now);
      } else if (outcome.down === true) {
        const backoff = Math.max(0, outcome.backoffMs ?? d.downBackoffMs);
        s.blockedUntil = now + backoff;
        s.state = 'DOWN';
        s.reason = `host down ${backoff} ms`;
        s.updatedAt = now;
        this.emit('down', lease.hostId, lease.jobId, `HOST FAILED: host=${lease.hostId} job=${lease.jobId} skipped for ${backoff}ms${outcome.detail ? `; detail=${String(outcome.detail).slice(0, 120)}` : ''}`, now);
      } else {
        if (s.state === 'COOLDOWN') { s.state = 'OK'; s.reason = undefined; }
        s.backoffMs = 0;
        s.updatedAt = now;
        this.emit('success', lease.hostId, lease.jobId, `RATE OK: host=${lease.hostId} job=${lease.jobId} remaining calls=${s.ok && !isCompute(s.spec) ? Math.max(0, allowedCalls(s.spec, d) - s.windowUsed) : 'n/a'}`, now);
      }
      if (this.stateFile) this._writeStateLocked(now);
    };
    try {
      if (!this.stateFile) return apply();
      return this._withLock(() => {
        const disk = this._readState();
        if (disk === null) throw new RateBudgetGuardError('STATE_MISSING', `rate budget GUARD: shared state is missing on outcome for host=${lease.hostId}; outcome not recorded`);
        this._applyState(disk, this.now());
        return apply();
      });
    } catch (e) {
      if (e instanceof RateBudgetGuardError) {
        this.emit('guard', lease.hostId, lease.jobId, e.message, this.now());
        return;
      }
      throw e;
    }
  }

  recordSuccess(lease) { this.recordOutcome(lease, {}); }
  recordLimitError(lease, status = 429, detail) { this.recordOutcome(lease, { limitError: true, status, detail }); }
  recordDown(lease, detail) { this.recordOutcome(lease, { down: true, detail }); }

  /** Explicitly open fresh windows (used=0, lastResetAt=now) and write them. Keeps rate cut and cooldown. */
  renew(hosts, { all = false } = {}) {
    const ids = all || hosts === undefined ? [...this.hosts.keys()] : (Array.isArray(hosts) ? hosts : [hosts]);
    for (const id of ids) {
      if (!this.hosts.has(id)) throw new RateBudgetGuardError('NO_BUDGET_ROW', `rate budget GUARD: NO BUDGET ROW: host id "${id}" is not in the rate table; nothing renewed`, id);
    }
    const run = () => {
      const now = this.now();
      for (const id of ids) {
        const s = this.hosts.get(id);
        s.rowPresent = true;
        s.windowStart = now; s.minuteStart = now;
        s.windowUsed = 0; s.windowUnits = 0; s.minuteUsed = 0;
        s.quotaUsed = 0; s.quotaStart = now;
        s.tokens = s.ok ? s.capacity : 0; s.lastRefill = now;
        s.lastResetAt = now; s.updatedAt = now;
        if (s.state === 'COOLDOWN' || s.state === 'FAILED' || s.state === 'DOWN') {
          if (s.blockedUntil <= now) { s.state = s.ok ? 'OK' : 'FAILED'; s.reason = s.ok ? undefined : unusableReason(s.spec); }
        }
      }
      if (this.stateFile) this._writeStateLocked(now);
      return this.snapshot();
    };
    if (!this.stateFile) return run();
    return this._withLock(() => {
      const disk = this._readState();
      if (disk) this._applyState(disk, this.now());
      return run();
    });
  }

  snapshot() {
    const now = this.now();
    const hosts = {};
    for (const id of this.hosts.keys()) hosts[id] = this.remaining(id);
    return { schema: STATE_SCHEMA, at: now, atPt: ptTime(now), stateFile: this.stateFile || null, actor: this.actor, hosts, events: this.events.slice(-20) };
  }
}

module.exports = {
  RateBudget, RateBudgetGuardError, loadConfig, usable, usableReason: unusableReason,
  resolveStateFile, DEFAULT_FILE, DEFAULT_STATE_FILE, STATE_SCHEMA, DEFAULTS, ptTime,
};
