'use strict';
// The engine's heartbeat: one row in public.heartbeats at the top of every loop pass, before any other work, so a crash,
// a hung scan or a killed process still leaves the service, the mode, the pass number, the last block and the time.
// A failed write is logged and the loop carries on; this module never throws at its caller.
const TABLE = 'heartbeats';
// The project the release service is served from (lib/device.cjs BUILTIN_RELEASE). A key is never built into code.
const DEFAULT_PROJECT = 'https://cgahfflzotplqsanetbb.supabase.co';
const DEFAULT_STALE_MIN = 5;

const iso = (ms) => new Date(ms).toISOString();
const trimBase = (u) => String(u || DEFAULT_PROJECT).trim().replace(/\/+$/, '');
const restUrl = (base, tail) => trimBase(base) + '/rest/v1/' + tail;
const why = (e) => String((e && e.message) || e || 'unknown error').slice(0, 160);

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
 */
function createBeat({ get = () => undefined, service, version, fetchImpl = globalThis.fetch, log = () => {}, sync = null, timeoutMs = 4000 } = {}) {
  const key = () => { try { return String(get('SUPABASE_SERVICE_KEY') || '').trim(); } catch (e) { return ''; } };

  async function post(row) {
    const k = key();
    if (!k) return { ok: false, why: 'SUPABASE_SERVICE_KEY is not set' };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetchImpl(restUrl(get('SUPABASE_URL'), TABLE + '?on_conflict=service'), {
        method: 'POST',
        signal: ac.signal,
        headers: { 'content-type': 'application/json', apikey: k, authorization: 'Bearer ' + k, prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([row]),
      });
      if (!r.ok) return { ok: false, why: 'HTTP ' + r.status };
      return { ok: true };
    } catch (e) {
      return { ok: false, why: ac.signal.aborted ? `no answer within ${timeoutMs} ms` : why(e) };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Write this pass. Always resolves; the caller logs `why` and does the work anyway. */
  async function write({ pass, mode, lastBlock, detail, now } = {}) {
    const row = rowFor({ service, version, pass, mode, lastBlock, detail, now });
    if (!row.service) return { ok: false, queued: false, why: 'no service name was given' };
    let r;
    try { r = await post(row); } catch (e) { r = { ok: false, why: why(e) }; }
    if (r.ok) return r;
    if (sync && typeof sync.enqueue === 'function') {
      try { sync.enqueue('heartbeats', row); return { ok: false, queued: true, why: r.why }; } catch (e) { return { ok: false, queued: false, why: `${r.why}; the signed queue refused it too: ${why(e)}` }; }
    }
    return { ...r, queued: false };
  }

  return { write, service };
}

/** The newest row the project holds: `{ ok, row, at, ageMin, why }`. Read-only, service key in a header only. */
async function readNewest({ get = () => undefined, fetchImpl = globalThis.fetch, timeoutMs = 8000, now = Date.now() } = {}) {
  let k = '';
  try { k = String(get('SUPABASE_SERVICE_KEY') || '').trim(); } catch (e) { return { ok: false, row: null, ageMin: null, why: why(e) }; }
  if (!k) return { ok: false, row: null, ageMin: null, why: 'SUPABASE_SERVICE_KEY is not set (the engine needs it in its .env)' };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetchImpl(restUrl(get('SUPABASE_URL'), TABLE + '?select=service,ts,mode,version,detail&order=ts.desc&limit=1'), {
      method: 'GET',
      signal: ac.signal,
      headers: { apikey: k, authorization: 'Bearer ' + k, accept: 'application/json' },
    });
    if (!r.ok) return { ok: false, row: null, ageMin: null, why: 'HTTP ' + r.status };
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
      },
      why: null,
    };
  } catch (e) {
    return { ok: false, row: null, ageMin: null, why: ac.signal.aborted ? `no answer within ${timeoutMs} ms` : why(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** Stale or not, in one line that names the age in minutes. */
function judge({ ageMin, thresholdMin = DEFAULT_STALE_MIN, row = null } = {}) {
  const age = Number.isFinite(ageMin) ? Math.max(0, ageMin) : null;
  if (age === null) return { stale: true, ageMin: null, line: 'heartbeat age is not known: ' + `stale after ${thresholdMin} min` };
  const limit = Number.isFinite(thresholdMin) && thresholdMin > 0 ? thresholdMin : DEFAULT_STALE_MIN;
  const stale = age > limit;
  const who = row && row.service ? ' ' + row.service : '';
  const pass = row && row.pass !== null && row.pass !== undefined ? `, pass ${row.pass}` : '';
  const block = row && row.lastBlock !== null && row.lastBlock !== undefined ? `, block ${row.lastBlock}` : '';
  const mode = row && row.mode ? `, mode ${row.mode}` : '';
  return {
    stale,
    ageMin: age,
    line: `heartbeat${who} is ${age.toFixed(1)} min old${pass}${block}${mode} · ${stale ? 'STALE' : 'fresh'} (stale after ${limit} min)`,
  };
}

module.exports = { createBeat, readNewest, judge, rowFor, DEFAULT_PROJECT, DEFAULT_STALE_MIN };
