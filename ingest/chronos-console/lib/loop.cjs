// PURPOSE: Loop module or file in chronos-console.
'use strict';
// PROJECT LOOP — the engine's side of server/migrations/2026-12-14-project-loop.sql. Every heartbeat the engine writes
// (lib/beat.cjs) and every alert it sends (lib/notify.cjs) is mirrored as one project_events row, through the same
// device-signed ingest route the sync queue uses ({loop:'event', rows}); the route fixes the project to 'chronos'.
// Rules kept here:
//   * the loop's mode is the engine's: LIVE is 'live', SHADOW is 'shadow', and anything else (a BOOT row, an unknown
//     mode) is 'shadow', because an engine that is not live sends nothing. Nothing is ever 'live' by default.
//   * every row carries an idempotency key, so a retry after a lost answer is stored once
//   * a mirror never stops or throws into the loop: a failed send keeps at most 100 rows for the next try, a refused
//     row is dropped and logged, and every call resolves
const crypto = require('crypto');
const { redact } = require('./safety.cjs');

const MAX_ROWS = 100; // the ingest route takes 1..100 rows per request
const SEVERITY = { warn: 'warn', warning: 'warn', error: 'error', critical: 'error', fatal: 'fatal' }; // the rest is info
const hash = (s, n = 16) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, n);
const why = (e) => redact(String((e && e.message) || e || 'unknown error')).slice(0, 160);

/** The loop's mode for an engine mode. Only LIVE is live. */
function loopMode(engineMode) { return engineMode === 'LIVE' ? 'live' : 'shadow'; }

/**
 * One heartbeat row (lib/beat.cjs rowFor) as a project event. A pass is kind heartbeat; a BOOT row is kind status,
 * because a boot is not a pass and the loop's health must never read it as a running engine (beat.cjs isLive).
 * The key is the run and the pass (and the phase for a boot row), so one pass is one event. The device's role and what
 * it acts as (lib/daemon.cjs portalDetail) ride along: loop_feedback names the standby that should act from them.
 */
function heartbeatEvent(row, runId) {
  const d = (row && row.detail) || {};
  const boot = !row || row.mode === 'BOOT';
  const pass = Number(d.pass) || 0;
  const phase = boot ? String(d.phase || 'boot').slice(0, 40) : null;
  return {
    kind: boot ? 'status' : 'heartbeat',
    severity: d.blocked ? 'warn' : 'info',
    mode: loopMode(row && row.mode),
    subject: (boot ? `boot: ${phase}${d.blocked ? ' (blocked)' : ''}` : `pass ${pass}`).slice(0, 200),
    payload: { service: (row && row.service) || null, engineMode: (row && row.mode) || null, pass, ...(d.role === 'primary' || d.role === 'standby' ? { role: d.role } : {}), ...(d.acting === 'primary' || d.acting === 'standby' ? { acting: d.acting } : {}), lastBlock: Number.isFinite(d.lastBlock) ? d.lastBlock : null, version: (row && row.version) || null, ...(boot ? { phase } : {}), ...(d.blocked ? { blocked: redact(String(d.blocked)).slice(0, 300) } : {}) },
    idempotency_key: `hb:${runId}:${pass}${boot ? ':' + phase : ''}`.slice(0, 128),
  };
}

/** One alert (the object notifier.send takes) as a project event, keyed by its id, title and time. */
function alertEvent({ id, title, text, level } = {}, { mode, now = Date.now() } = {}) {
  const t = redact(String(title || '')).slice(0, 200);
  return {
    kind: 'alert',
    severity: SEVERITY[level] || 'info',
    mode: loopMode(mode),
    subject: t,
    payload: { id: String(id || '').slice(0, 120), text: redact(String(text || '')).slice(0, 400), level: String(level || 'info').slice(0, 16) },
    idempotency_key: `al:${hash(`${id}|${t}|${now}`, 32)}`,
  };
}

/**
 * The mirror. `sync` is the engine's signed sync client (lib/sync.cjs): rows go out with sync.call('ingest', …), the
 * same device key and the same route as every other row. `mode()` reads the engine's current mode for alerts.
 */
function createLoopMirror({ sync = null, log = () => {}, service = '', mode = () => null, now = () => Date.now(), pid = process.pid } = {}) {
  const runId = hash(`${service}|${now()}|${pid}`);
  const held = [];
  let sending = null, sent = 0, refused = 0, lastErr = null, pausedUntil = 0, paused = 0;
  // an ingest function deployed before the loop answers 400 "unknown table" to every loop body: say so once, with the fix,
  // and stop sending for an hour instead of logging one refusal per heartbeat
  const NOT_DEPLOYED = /^HTTP 400 unknown table\b/;
  const PAUSE_MS = 60 * 60 * 1000;
  const usable = () => !!(sync && sync.enabled && typeof sync.call === 'function');

  async function flushOnce() {
    const rows = held.slice(0, MAX_ROWS);
    let res;
    try { res = await sync.call('ingest', { loop: 'event', rows }); }
    catch (e) {
      lastErr = why(e);
      // a refusal of the whole request will be refused again: drop it so it cannot hold up the rows behind it
      if (NOT_DEPLOYED.test(lastErr)) {
        held.splice(0, rows.length); refused += rows.length;
        if (!pausedUntil) log('loop: this project\'s ingest function does not take loop events yet (deploy server/functions/ingest, then chronos release-check --record-deployed); loop events pause for 60 min and the engine carries on');
        pausedUntil = now() + PAUSE_MS;
        return false;
      }
      if (/^HTTP (400|409|413|422)\b/.test(lastErr)) { held.splice(0, rows.length); refused += rows.length; log(`loop: ${rows.length} event(s) refused by the ingest route (${lastErr})`); }
      return false;
    }
    held.splice(0, rows.length);
    const results = (res && Array.isArray(res.results)) ? res.results : [];
    results.forEach((r, i) => {
      if (r && r.ok) { sent++; return; }
      refused++; log(`loop: ${(rows[i] && rows[i].kind) || 'event'} refused (${redact(String((r && (r.why || r.code)) || 'no result')).slice(0, 160)})`);
    });
    lastErr = null;
    return true;
  }

  /** Queue one event and send what is held. Always resolves; never throws. */
  function push(ev) {
    try {
      if (!ev || !usable()) return Promise.resolve({ ok: false, why: 'the signed sync route is off' });
      if (pausedUntil && now() < pausedUntil) { paused++; return Promise.resolve({ ok: false, why: 'paused: the ingest function does not take loop events yet' }); }
      held.push(ev);
      while (held.length > MAX_ROWS) held.shift(); // bounded: the oldest goes first
      if (sending) return sending.then(() => ({ ok: true, queued: true }));
      sending = (async () => {
        try { while (held.length && (await flushOnce())); }
        catch (e) { lastErr = why(e); }
        finally { sending = null; }
      })();
      return sending.then(() => ({ ok: !lastErr, why: lastErr }));
    } catch (e) { return Promise.resolve({ ok: false, why: why(e) }); }
  }

  return {
    runId,
    heartbeat(row) { try { return push(heartbeatEvent(row, runId)); } catch (e) { return Promise.resolve({ ok: false, why: why(e) }); } },
    alert(n) { try { return push(alertEvent(n, { mode: mode(), now: now() })); } catch (e) { return Promise.resolve({ ok: false, why: why(e) }); } },
    status: () => ({ held: held.length, sent, refused, lastErr, paused, pausedUntil: pausedUntil || null }),
  };
}

/**
 * Mirror every alert a notifier actually sends (not one skipped as a repeat or over the hourly cap). The notifier's own
 * answer is returned unchanged, and a mirror failure is never seen by its caller.
 */
function mirrorAlerts(notifier, mirror) {
  const send = notifier.send;
  notifier.send = async (n) => {
    const r = await send(n);
    try { if (r && !r.skipped) mirror.alert(n); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the mirror never reaches the caller */ }
    return r;
  };
  return notifier;
}

module.exports = { loopMode, heartbeatEvent, alertEvent, createLoopMirror, mirrorAlerts, MAX_ROWS };
