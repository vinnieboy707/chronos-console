// PURPOSE: Telemetry module or file in chronos-console.
'use strict';
// TELEMETRY — one append-only record of every credential the console uses, every report it writes and every activation
// stage it runs. It answers three questions with a measurement instead of a guess: which key is being spent right now,
// how close that key is to the limit its provider publishes, and whether the engine is idle, working, failing or back.
// A value is never written: an event is an allowlist of fields, and a string that looks like a secret is replaced with
// the marker REDACTED, so a log can be shared without a second look.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.CHRONOS_DATA_DIR || path.join(ROOT, 'data');
const MAX_BYTES = 4 * 1024 * 1024;
const KINDS = ['api', 'key', 'stage', 'report', 'gauge', 'error'];
// only these fields are stored. Anything else a caller passes is dropped rather than trusted: a new field is a
// deliberate edit here, which is what stops a token from riding in on an event nobody re-read.
const FIELDS = ['at', 'kind', 'key', 'host', 'ms', 'ok', 'status', 'note', 'stage', 'model', 'cost', 'route', 'calls'];
const REDACTED = 'REDACTED';
// a value, not a name: 64 hex, a bearer token, an sk- key, a JWT, or a long base64 run
const SECRET_SHAPE = /(?:0x[0-9a-f]{64}|\bsk-[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.|Bearer\s+\S{12,}|\b[A-Za-z0-9+/]{40,}={0,2})/i;

const file = (dataDir = DATA) => path.join(dataDir, 'telemetry.jsonl');

// Which credential a host can only be using: a rule, not a guess, and only for hosts whose API takes exactly one key.
// A host that is not listed records no key, so the table never attributes a call to a credential it cannot know.
const KEY_HOSTS = [
  ['etherscan.io', 'ETHERSCAN_API_KEY'], ['blockscout.com', 'ETHERSCAN_API_KEY'], ['openrouter.ai', 'OPENROUTER_API_KEY'],
  ['alchemy.com', 'ALCHEMY_API_KEY'], ['supabase.co', 'SUPABASE_SERVICE_KEY'], ['resend.com', 'RESEND_API_KEY'],
  ['dune.com', 'DUNE_API_KEY'], ['anthropic.com', 'ANTHROPIC_API_KEY'], ['openai.com', 'OPENAI_API_KEY'],
  ['googleapis.com', 'GOOGLE_API_KEY'], ['firecrawl.dev', 'FIRECRAWL_API_KEY'], ['wallet.coinbase.com', 'COINBASE_CDP_KEY'],
];
const keyForHost = (host) => {
  const h = String(host || '').toLowerCase();
  const hit = KEY_HOSTS.find(([suffix]) => h === suffix || h.endsWith('.' + suffix));
  return hit ? hit[1] : null;
};

/** keep only the allowlisted fields, with every string either short or replaced */
function scrub(ev) {
  const out = {};
  let redacted = false;
  for (const k of FIELDS) {
    const v = ev[k];
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') {
      if (SECRET_SHAPE.test(v)) { out[k] = REDACTED; redacted = true; continue; }
      if (v.length > 160) { out[k] = v.slice(0, 157) + '...'; continue; }
      out[k] = v;
      continue;
    }
    if (typeof v === 'number' || typeof v === 'boolean') { out[k] = v; continue; }
    throw new Error(`telemetry: field ${k} must be a string, number or boolean; got ${typeof v}`);
  }
  if (redacted) out.redacted = true;
  return out;
}

/** one event. Returns the record it wrote, so a caller can print exactly what was stored. */
function note(ev = {}, opts = {}) {
  if (!KINDS.includes(ev.kind)) throw new Error(`telemetry: kind must be one of ${KINDS.join(', ')}; got ${String(ev.kind)}`);
  // an api event names the credential when the caller did not, but only where the host can use just one
  const key = ev.key || (ev.kind === 'api' && ev.host ? keyForHost(ev.host) : undefined);
  const rec = scrub({ ...ev, key, at: ev.at || new Date().toISOString() });
  const f = opts.file || file(opts.dataDir);
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    let size = 0;
    try { size = fs.statSync(f).size; } catch (_) { size = 0; /* no file yet: nothing to rotate */ }
    if (size > MAX_BYTES) fs.renameSync(f, `${f}.1`);
    fs.appendFileSync(f, JSON.stringify(rec) + '\n', { mode: 0o600 });
  } catch (e) {
    // a record that cannot be written must not take the engine down with it, and must not be swallowed either
    throw new Error(`telemetry: cannot write ${f}: ${e.message}`);
  }
  return rec;
}

/** every readable record, oldest first; a corrupt line is counted, never skipped in silence */
function read(opts = {}) {
  const f = opts.file || file(opts.dataDir);
  let raw = '';
  try { raw = fs.readFileSync(f, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { events: [], bad: 0, missing: true, file: f };
    throw new Error(`telemetry: cannot read ${f}: ${e.message}`);
  }
  const events = [];
  let bad = 0;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch (_) { bad += 1; /* counted, reported as bad */ }
  }
  const sinceMs = Number(opts.sinceMs) || 0;
  const cut = sinceMs ? Date.now() - sinceMs : 0;
  const kept = cut ? events.filter((e) => Date.parse(e.at) >= cut) : events;
  return { events: opts.limit ? kept.slice(-opts.limit) : kept, bad, missing: false, file: f };
}

const pctile = (nums, p) => {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return Math.round(s[i]);
};

/** per-key and per-host totals over a window: calls, failures, latency, last use */
function summary(opts = {}) {
  const { events, bad, missing, file: f } = read(opts);
  const calls = events.filter((e) => e.kind === 'api' || e.kind === 'key');
  const byKey = new Map();
  const byHost = new Map();
  const bump = (map, id, e) => {
    const row = map.get(id) || { id, calls: 0, failed: 0, ms: [], lastAt: '', hosts: new Set(), models: new Set() };
    row.calls += 1;
    if (e.ok === false) row.failed += 1;
    if (Number.isFinite(e.ms)) row.ms.push(e.ms);
    if (e.at && e.at > row.lastAt) row.lastAt = e.at;
    if (e.host) row.hosts.add(e.host);
    if (e.model) row.models.add(e.model);
    map.set(id, row);
  };
  for (const e of calls) {
    if (e.key) bump(byKey, e.key, e);
    if (e.host) bump(byHost, e.host, e);
  }
  const shape = (rows) => [...rows.values()].map((r) => ({
    id: r.id, calls: r.calls, failed: r.failed,
    errorRatePct: r.calls ? Math.round((r.failed / r.calls) * 100) : 0,
    p50: pctile(r.ms, 50), p95: pctile(r.ms, 95), lastAt: r.lastAt,
    hosts: [...r.hosts], models: [...r.models],
  })).sort((a, b) => b.calls - a.calls);
  return {
    file: f, missing, bad, events: events.length, calls: calls.length,
    failed: calls.filter((e) => e.ok === false).length,
    p50: pctile(calls.map((e) => e.ms).filter(Number.isFinite), 50),
    p95: pctile(calls.map((e) => e.ms).filter(Number.isFinite), 95),
    byKey: shape(byKey), byHost: shape(byHost),
    stages: events.filter((e) => e.kind === 'stage').length,
  };
}

/**
 * The state of the whole install, from the record alone:
 *   dormant  nothing has ever been written (the engine has not run here)
 *   idle     the last event is older than `idleMs`
 *   error    the newest events fail, or the window's error rate is above half
 *   recovered a failure was followed by a success
 *   active   calls are landing and succeeding
 */
function gauge(opts = {}) {
  const nowMs = Number(opts.nowMs) || Date.now();
  const { events } = read(opts);
  const last = events[events.length - 1] || null;
  if (!last) return { state: 'dormant', callsPerMin: 0, errorRatePct: 0, lastAt: null, sinceMs: null, failures: 0, explain: 'no telemetry has been written on this device yet' };
  const ageMs = nowMs - Date.parse(last.at);
  const idleMs = Number(opts.idleMs) || 15 * 60 * 1000;
  const recent = events.filter((e) => nowMs - Date.parse(e.at) <= Math.max(idleMs, 60 * 60 * 1000));
  const calls = recent.filter((e) => e.kind === 'api' || e.kind === 'key');
  const burst = calls.filter((e) => nowMs - Date.parse(e.at) <= 60 * 1000);
  const failures = calls.filter((e) => e.ok === false);
  const errorRatePct = calls.length ? Math.round((failures.length / calls.length) * 100) : 0;
  const tail = events.slice(-3);
  const tailFails = tail.filter((e) => e.ok === false).length;
  const lastFail = [...events].reverse().find((e) => e.ok === false);
  // recovered is the moment after a failure, not a permanent label: it holds while the pair on the end of the record is
  // a failure followed by a success, and the next success makes the state active again
  const lastTwo = events.slice(-2);
  const recovered = lastTwo.length === 2 && lastTwo[0].ok === false && lastTwo[1].ok === true;
  // "active" is a claim about work: a record that holds only reports and activation events is idle, however recent it
  // is, because no credential is being spent and nothing is being asked of a provider
  const lastCall = calls[calls.length - 1] || null;
  const callAgeMs = lastCall ? nowMs - Date.parse(lastCall.at) : Infinity;
  const state = (tailFails === tail.length || errorRatePct > 50) ? 'error'
    : ageMs > idleMs || callAgeMs > idleMs ? 'idle'
      : recovered ? 'recovered' : 'active';
  return {
    state, callsPerMin: burst.length, errorRatePct, failures: failures.length,
    lastAt: last.at, sinceMs: ageMs, lastFailureAt: lastFail ? lastFail.at : null,
    lastFailure: lastFail ? { kind: lastFail.kind, key: lastFail.key || null, stage: lastFail.stage || null, note: lastFail.note || null } : null,
    stageErrors: events.filter((e) => e.kind === 'error').length,
    // "the last 3 events failed" is not an explanation: the failure itself is named, with the stage or the key it was on
    explain: state === 'idle' ? (lastCall ? `no credential has been used for ${Math.round(callAgeMs / 60000)} minute(s); the last event was a ${last.kind}` : `no credential has been used on this device; the last event was a ${last.kind}`)
      : state === 'error' ? `the last failure on record: ${lastFail ? `${lastFail.stage || lastFail.key || lastFail.kind}${lastFail.note ? ` — ${String(lastFail.note).slice(0, 90)}` : ''}` : 'unrecorded'}`
        : state === 'recovered' ? 'a failure was followed by a success'
          : `${burst.length} call(s) in the last minute`,
  };
}

/**
 * How much of each provider's allowance is in use. A budget is read from the same per-host gap the pacer applies
 * (lib/components.cjs), so the meter and the pacing cannot disagree; a host the index does not know reports no budget
 * instead of an invented one.
 */
function meter(opts = {}) {
  const nowMs = Number(opts.nowMs) || Date.now();
  const { events } = read(opts);
  let gaps = {};
  try { gaps = require('./components.cjs').GAPS || {}; } catch (_) { gaps = {}; /* the index is optional here */ }
  const win = Number(opts.windowMs) || 60 * 1000;
  return summary({ ...opts, sinceMs: Math.max(win, 60 * 1000) }).byHost.map((h) => {
    const gap = Object.entries(gaps).find(([k]) => k !== 'DEFAULT' && (h.id === k || h.id.endsWith('.' + k)));
    const budget = gap ? Math.max(1, Math.round(60000 / Number(gap[1]))) : null;
    const used = events.filter((e) => e.host === h.id && (e.kind === 'api' || e.kind === 'key') && nowMs - Date.parse(e.at) <= win).length;
    return { host: h.id, used, budget, usagePct: budget ? Math.min(100, Math.round((used / budget) * 100)) : null, p95: h.p95, errorRatePct: h.errorRatePct, lastAt: h.lastAt };
  }).sort((a, b) => (b.usagePct ?? -1) - (a.usagePct ?? -1));
}

/** time one outbound call, record it, and rethrow the failure so the caller still refuses */
async function wrap({ key, host, note: label, fn, dataDir }) {
  const t0 = Date.now();
  try {
    const out = await fn();
    note({ kind: 'api', key, host, ms: Date.now() - t0, ok: true, note: label }, { dataDir });
    return out;
  } catch (e) {
    note({ kind: 'api', key, host, ms: Date.now() - t0, ok: false, note: label, status: String((e && e.message) || e).slice(0, 120) }, { dataDir });
    throw e;
  }
}

/** remove the record (a test, or a deliberate fresh start). Returns the number of lines removed. */
function reset(opts = {}) {
  const f = opts.file || file(opts.dataDir);
  const { events } = read({ file: f });
  try { fs.rmSync(f, { force: true }); } catch (e) { throw new Error(`telemetry: cannot remove ${f}: ${e.message}`); }
  return events.length;
}

module.exports = { note, read, summary, gauge, meter, wrap, reset, file, scrub, keyForHost, KINDS, FIELDS, REDACTED, DATA };
