// PURPOSE: Beat module or file in chronos-console.
'use strict';
// The engine's heartbeat: one row in public.heartbeats at boot, before the seal check and the config load, and one at
// the top of every loop pass, before any other work, so a crash, a hung scan or a killed process still leaves the
// service, the mode, the pass number, the last block and the time. A start blocked by the seal writes pass 0 and says
// which phase it reached. A BOOT row is fresh by design, so it is never read as a live engine: judge() marks it NOT
// RUNNING, and the readers that act on a row (chronos beat, chronos phone, the log review, the device roles) skip it.
// A failed write is logged and the loop carries on; this module never throws at its caller. A failed write backs off
// (lib/backoff.cjs, CHRONOS_BEAT_BACKOFF_SEC doubling to CHRONOS_BEAT_BACKOFF_MAX_SEC, default 5 s to 2 min, under the
// 5 min stale limit): the passes in between report the failure without calling, so a 401 or a dead project is not
// asked again on every loop pass. With no key at all the signed queue is the route, so that case never backs off.
// Cadence (beatPass): a pass writes the row when the mode, the status, the version, the paused flag or the block
// bucket changed, and otherwise at most once per CHRONOS_BEAT_MIN_SEC (default 60 s, capped at 120 s: the readers
// treat a row as stale after 5 min, the database watchdog after 15 min, and a standby counts a primary as live for
// 3 min). The gate is checked at the top of the pass, so a pass that follows a gap of at least the minimum still
// writes first, before any work, and a dying engine's last state is still recorded.
const TABLE = 'heartbeats';
// The project the release service is served from (lib/device.cjs BUILTIN_RELEASE). A key is never built into code.
const DEFAULT_PROJECT = 'https://cgahfflzotplqsanetbb.supabase.co';
const DEFAULT_STALE_MIN = 5;
const BEAT_MIN_SEC = 60, BEAT_MAX_SEC = 120, BLOCK_BUCKET = 1200; // 1200 blocks ≈ 5 min of Arbitrum blocks

// Supabase's new key system: a secret key (`sb_secret_…`) is not a JWT, so it travels on the `apikey` header. The two
// legacy names still work, in this order, so a device that has not rotated yet keeps its row. The value is never logged.
const KEY_NAMES = ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];

const iso = (ms) => new Date(ms).toISOString();
const trimBase = (u) => String(u || DEFAULT_PROJECT).trim().replace(/\/+$/, '');
const restUrl = (base, tail) => trimBase(base) + '/rest/v1/' + tail;
const why = (e) => String((e && e.message) || e || 'unknown error').slice(0, 160);

/** The first key that is set, and the name that carried it. Nothing here is required by name alone. */
function keyOf(get) {
  for (const name of KEY_NAMES) {
    let v = '';
    try { v = String(get(name) || '').trim(); } catch (e) { v = ''; }
    if (v) return { key: v, name };
  }
  return { key: '', name: null };
}

/**
 * Both headers, the same value: `apikey` is what the new keys need, and a legacy service_role JWT works on either.
 * Supabase accepts the pair when the two values match. The key itself never leaves these headers.
 */
const headersFor = (key, extra = {}) => ({ apikey: key, authorization: 'Bearer ' + key, ...extra });

/** The one line a 401 gets: the key's name, the header it went on, and what that key must be. Never the value. */
function refused(name) {
  const which = name || KEY_NAMES[0];
  return `HTTP 401 · the key named ${which} was sent on the apikey header and again on authorization: Bearer · that key must be the sb_secret_ one from your Supabase dashboard (Project Settings → API Keys → Secret keys), not the legacy service_role JWT`;
}

const NO_KEY = 'no Supabase key is set: set SUPABASE_SECRET_KEY (an sb_secret_ key), or the legacy SUPABASE_SERVICE_KEY';

/** The row this pass writes: the five facts a crash must not take with it. */
function rowFor({ service, mode, pass, lastBlock, version, detail = {}, now = Date.now() } = {}) {
  return {
    service: String(service || '').trim(),
    ts: iso(now),
    mode: String(mode || 'unknown'),
    version: version || null,
    detail: { pass: Number(pass) || 0, lastBlock: Number.isFinite(lastBlock) ? lastBlock : null, ...detail },
  };
}

/**
 * One writer per engine. `get` reads a setting (envGet), `sync` is the device-signed queue used only when no service key
 * is set: that route has no shared secret but reaches the table only when its flush runs, so it is the fallback.
 * `mirror` (optional) is handed every row this writer is asked to write (lib/loop.cjs: the project loop's heartbeat);
 * it is never awaited, and nothing it does or throws can change what write() answers.
 */
function createBeat({ get = () => undefined, service, version, fetchImpl = globalThis.fetch, log: _log = () => {}, sync = null, timeoutMs = 4000, backoff = undefined, clock = Date.now, mirror = null } = {}) {
  const BO = require('./backoff.cjs');
  // backoff: a Backoff, false for none (every pass tries), or left out for the settings' values
  const hold = backoff === false ? null : backoff || BO.fromEnv(get, 'beat');
  let holdUntil = 0, lastWhy = null;
  function mirrored(row) {
    if (typeof mirror !== 'function') return;
    const STRICT = require('./strict.cjs');
    try { Promise.resolve(mirror(row)).catch((e) => STRICT.noteSuppressed('beat:mirror', e)); } catch (e) { STRICT.noteSuppressed('beat:mirror', e); } // the mirror never reaches the heartbeat
  }
  async function post(row) {
    const { key: k, name } = keyOf(get);
    if (!k) return { ok: false, why: NO_KEY };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetchImpl(restUrl(get('SUPABASE_URL'), TABLE + '?on_conflict=service'), {
        method: 'POST',
        signal: ac.signal,
        headers: headersFor(k, { 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: JSON.stringify([row]),
      });
      if (!r.ok) return { ok: false, why: r.status === 401 ? refused(name) : 'HTTP ' + r.status };
      return { ok: true };
    } catch (e) {
      return { ok: false, why: ac.signal.aborted ? `no answer within ${timeoutMs} ms` : why(e) };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Write this pass. Always resolves; the caller logs `why` and does the work anyway. */
  async function write({ pass, mode, lastBlock, detail, now } = {}) {
    const t = Number.isFinite(now) ? now : clock();
    const row = rowFor({ service, version, pass, mode, lastBlock, detail, now: t });
    if (!row.service) return { ok: false, queued: false, why: 'no service name was given' };
    mirrored(row); // the project loop hears every pass, also one the database write is backing off from
    if (hold && t < holdUntil) return { ok: false, queued: false, skipped: true, why: `backing off after ${hold.failures} failed write(s) (${lastWhy}); next try in ${BO.say(holdUntil - t)}` };
    let r;
    try { r = await post(row); } catch (e) { r = { ok: false, why: why(e) }; }
    if (r.ok) { if (hold) hold.reset(); holdUntil = 0; lastWhy = null; return r; }
    // a write that reached nothing waits before the next try; no key at all is not a failure to retry
    if (hold && r.why !== NO_KEY) { const ms = hold.next(); holdUntil = t + ms; lastWhy = r.why; r = { ...r, retryInMs: ms }; }
    if (sync && typeof sync.enqueue === 'function') {
      try { sync.enqueue('heartbeats', row); return { ok: false, queued: true, why: r.why }; } catch (e) { return { ok: false, queued: false, why: `${r.why}; the signed queue refused it too: ${why(e)}` }; }
    }
    return { ...r, queued: false };
  }

  return { write, service, version };
}

/**
 * The cadence gate: check() says whether this pass is due and why; done() records a row that reached the table or the
 * signed queue. minMs: the longest an unchanged row is left · bucket: blocks per bucket (a new bucket is a change)
 */
function createCadence({ minMs = BEAT_MIN_SEC * 1000, bucket = BLOCK_BUCKET } = {}) {
  let last = null; // { fields, at }
  const keyOf = ({ mode, status, version, paused, block }) => ({
    mode: String(mode || 'unknown'), status: String(status || ''), version: version || null, paused: !!paused,
    block: Number.isFinite(block) && bucket > 0 ? Math.floor(block / bucket) : null,
  });
  function check(state = {}) {
    const now = Number.isFinite(state.now) ? state.now : Date.now();
    const fields = keyOf(state);
    if (!last) return { due: true, why: 'first row', fields, now };
    const changed = Object.keys(fields).filter((k) => fields[k] !== last.fields[k]);
    if (changed.length) return { due: true, why: 'changed: ' + changed.join(', '), fields, now };
    if (now - last.at >= minMs) return { due: true, why: `unchanged for ${Math.round((now - last.at) / 1000)} s`, fields, now };
    return { due: false, why: 'unchanged', fields, now };
  }
  function done(d) { if (d && d.fields) last = { fields: d.fields, at: d.now }; }
  return { check, done, minMs, bucket, get last() { return last; } };
}

/** the gate's settings: CHRONOS_BEAT_MIN_SEC (default 60, 1-120) and CHRONOS_BEAT_BLOCK_BUCKET (default 1200 blocks) */
function cadenceFromEnv(get) {
  const safe = (f) => { try { return f(); } catch (_) { return undefined; } };
  const n = (v, d) => { const x = Number(v); return v !== undefined && v !== null && v !== '' && Number.isFinite(x) && x > 0 ? x : d; };
  const minSec = Math.min(BEAT_MAX_SEC, n(safe(() => get('CHRONOS_BEAT_MIN_SEC')), BEAT_MIN_SEC));
  return createCadence({ minMs: minSec * 1000, bucket: Math.floor(n(safe(() => get('CHRONOS_BEAT_BLOCK_BUCKET')), BLOCK_BUCKET)) });
}

/**
 * One loop pass's heartbeat: the gate, then the write when due. detail may be a function, so the row's detail is only
 * built for a row that is written. Resolves { ok, skipped, written, why, due }; never throws.
 */
async function beatPass({ beat, cadence, pass, mode, status, paused, lastBlock, detail, now = Date.now() }) {
  const d = cadence.check({ mode, status, paused, version: beat.version || null, block: lastBlock, now });
  if (!d.due) return { ok: true, skipped: true, written: false, why: 'unchanged since the last row (written at most once per ' + Math.round(cadence.minMs / 1000) + ' s)' };
  let det = {};
  try { det = typeof detail === 'function' ? detail() : (detail || {}); } catch (e) { det = { detailError: why(e) }; }
  const r = await beat.write({ pass, mode, lastBlock, detail: { ...det, beat: d.why }, now });
  if (r.ok || r.queued) cadence.done(d);
  return { ...r, written: !!(r.ok || r.queued), due: d.why };
}

/** The newest row the project holds: `{ ok, row, at, ageMin, why }`. Read-only, key in a header only. */
async function readNewest({ get = () => undefined, fetchImpl = globalThis.fetch, timeoutMs = 8000, now = Date.now() } = {}) {
  let k = ''; let name = null;
  try { const g = keyOf(get); k = g.key; name = g.name; } catch (e) { return { ok: false, row: null, ageMin: null, why: why(e) }; }
  if (!k) return { ok: false, row: null, ageMin: null, why: NO_KEY + ' in its .env' };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetchImpl(restUrl(get('SUPABASE_URL'), TABLE + '?select=service,ts,mode,version,detail&order=ts.desc&limit=1'), {
      method: 'GET',
      signal: ac.signal,
      headers: headersFor(k, { accept: 'application/json' }),
    });
    if (!r.ok) return { ok: false, row: null, ageMin: null, why: r.status === 401 ? refused(name) : 'HTTP ' + r.status };
    const rows = await r.json();
    const raw = Array.isArray(rows) && rows.length ? rows[0] : null;
    if (!raw) return { ok: true, row: null, ageMin: null, why: `no row in public.${TABLE} yet` };
    const at = Date.parse(raw.ts);
    if (!Number.isFinite(at)) return { ok: false, row: null, ageMin: null, why: `the newest row has no readable ts (${String(raw.ts)})` };
    const d = raw.detail && typeof raw.detail === 'object' ? raw.detail : {};
    return {
      ok: true,
      at,
      ageMin: Math.max(0, (now - at) / 60000),
      row: {
        service: raw.service || null,
        ts: raw.ts,
        mode: raw.mode || null,
        version: raw.version || null,
        pass: d.pass === undefined ? null : d.pass,
        lastBlock: d.lastBlock === undefined ? null : d.lastBlock,
        phase: d.phase === undefined ? null : d.phase,
        blocked: d.blocked === undefined ? null : d.blocked,
      },
      why: null,
    };
  } catch (e) {
    return { ok: false, row: null, ageMin: null, why: ac.signal.aborted ? `no answer within ${timeoutMs} ms` : why(e) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A row from a pass is a live engine. A BOOT row is a start that has not reached a pass: the engine was blocked by the
 * seal or the settings, or it died while it set up. It is fresh by design, so age alone must never call it live.
 */
function isLive(row) { return !!row && row.mode !== 'BOOT'; }

/** Stale or not, in one line that names the age in minutes. A BOOT row is never fresh. */
function judge({ ageMin, thresholdMin = DEFAULT_STALE_MIN, row = null } = {}) {
  const age = Number.isFinite(ageMin) ? Math.max(0, ageMin) : null;
  const limit = Number.isFinite(thresholdMin) && thresholdMin > 0 ? thresholdMin : DEFAULT_STALE_MIN;
  if (row && !isLive(row)) {
    const who = row.service ? ' ' + row.service : '';
    const when = age === null ? 'of unknown age' : `${age.toFixed(1)} min old`;
    const phase = row.phase ? ` at ${row.phase}` : '';
    const why = row.blocked ? `: ${row.blocked}` : '';
    return { stale: true, live: false, ageMin: age, line: `heartbeat${who} is ${when}, mode BOOT${phase}${why} · NOT RUNNING (a boot row is not a pass: the engine started and stopped)` };
  }
  if (age === null) return { stale: true, live: false, ageMin: null, line: 'heartbeat age is not known: ' + `stale after ${limit} min` };
  const stale = age > limit;
  const who = row && row.service ? ' ' + row.service : '';
  const pass = row && row.pass !== null && row.pass !== undefined ? `, pass ${row.pass}` : '';
  const block = row && row.lastBlock !== null && row.lastBlock !== undefined ? `, block ${row.lastBlock}` : '';
  const mode = row && row.mode ? `, mode ${row.mode}` : '';
  return {
    stale,
    live: !stale,
    ageMin: age,
    line: `heartbeat${who} is ${age.toFixed(1)} min old${pass}${block}${mode} · ${stale ? 'STALE' : 'fresh'} (stale after ${limit} min)`,
  };
}

const WATCHDOG_STALE_MIN = 15;

/**
 * The heartbeat watchdog: read the newest row in public.heartbeats and fail loudly when it is older than 15 minutes.
 * A missing row or a failed read is a failure too. On failure it calls `alert` with one error event and returns
 * { ok: false, stale: true }; the caller exits non-zero. A fresh row returns { ok: true, stale: false } and no alert.
 */
async function heartbeatWatch({ get = () => undefined, fetchImpl = globalThis.fetch, timeoutMs, now = Date.now(), alert = null } = {}) {
  const send = async (event) => {
    if (typeof alert !== 'function') return false;
    try { await alert(event); return true; } catch (_) { return false; }
  };
  const r = await readNewest({ get, fetchImpl, timeoutMs, now });
  if (!r.ok) {
    const message = `heartbeat watchdog: cannot read public.${TABLE}: ${r.why}`;
    const event = { id: 'heartbeat-watchdog', level: 'error', title: 'Chronos heartbeat watchdog failed', text: message, at: new Date(now).toISOString() };
    return { ok: false, stale: true, ageMin: null, row: null, message, alert: event, alertSent: await send(event) };
  }
  if (!r.row) {
    const message = `heartbeat watchdog: ${r.why}`;
    const event = { id: 'heartbeat-watchdog', level: 'error', title: 'Chronos heartbeat missing', text: message, at: new Date(now).toISOString() };
    return { ok: false, stale: true, ageMin: null, row: null, message, alert: event, alertSent: await send(event) };
  }
  const stale = r.ageMin === null || r.ageMin > WATCHDOG_STALE_MIN;
  if (!stale) return { ok: true, stale: false, ageMin: r.ageMin, row: r.row, message: `heartbeat ${r.row.service || ''} is ${r.ageMin.toFixed(1)} min old`.trim(), alert: null, alertSent: false };
  const message = `heartbeat watchdog: ${r.row.service || 'engine'} is ${r.ageMin === null ? 'of unknown age' : r.ageMin.toFixed(1) + ' min old'} (limit ${WATCHDOG_STALE_MIN} min)`;
  const event = { id: 'heartbeat-stale', level: 'error', title: 'Chronos engine heartbeat is stale', text: message, at: new Date(now).toISOString(), service: r.row.service, ageMin: r.ageMin };
  return { ok: false, stale: true, ageMin: r.ageMin, row: r.row, message, alert: event, alertSent: await send(event) };
}

module.exports = { createBeat, createCadence, cadenceFromEnv, beatPass, heartbeatWatch, WATCHDOG_STALE_MIN, BEAT_MIN_SEC, BEAT_MAX_SEC, BLOCK_BUCKET, readNewest, judge, isLive, refused, keyOf, headersFor, KEY_NAMES, DEFAULT_PROJECT, DEFAULT_STALE_MIN };
