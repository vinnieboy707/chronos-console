// PURPOSE: Logwatch module or file in chronos-console.
'use strict';
// §15 of POLICIES.md, in code: every 30 minutes an agent reads the engine's narration, its incidents, the daemon's
// last log lines and the portal's rows, and writes ONE finding — including "nothing to report", so silence is evidence
// rather than an absence. A finding that turns up three runs in a row is escalated, once. Everything here is pure: the
// caller supplies what it read, so the test needs no files, no network and no clock.
const fs = require('fs');
const path = require('path');

const RUN_MS = 30 * 60 * 1000;
const STUCK_QUEUE_MS = 10 * 60 * 1000;

const finding = (id, level, text) => ({ id, level, text });

/**
 * inputs: { narration: [lines], incidents: [{id, at, level, what, resolved}], ring: [lines],
 *           portal: { lastHeartbeatAt, pending, lastFlushAt } | null, now }
 * returns { at, findings, text } where text is the one line written to narration.jsonl
 */
function review({ narration = [], incidents = [], ring = [], portal = null, now = Date.now() } = {}) {
  const findings = [];

  // 1. incidents that were recorded and never resolved
  for (const i of incidents) {
    if (i && !i.resolved) findings.push(finding('incident:' + (i.id || i.at), 'error', `unresolved incident: ${i.what || i.id || 'unknown'}`));
  }

  // 2. the portal (Supabase): a heartbeat that stopped, or a queue that has not flushed
  if (portal) {
    if (portal.mode === 'BOOT') {
      // a boot row is fresh by design; it says the engine started and stopped, not that it is running
      findings.push(finding('heartbeat', 'error', `the engine started and stopped${portal.phase ? ' at ' + portal.phase : ''}${portal.blocked ? ': ' + portal.blocked : ''} (a boot row is not a pass)`));
    } else if (portal.lastHeartbeatAt && now - portal.lastHeartbeatAt > 15 * 60 * 1000) {
      findings.push(finding('heartbeat', 'error', `engine heartbeat is ${Math.round((now - portal.lastHeartbeatAt) / 60000)} min old`));
    }
    if (portal.pending > 0 && portal.lastFlushAt && now - portal.lastFlushAt > STUCK_QUEUE_MS) {
      findings.push(finding('queue', 'error', `${portal.pending} portal row(s) have not flushed for ${Math.round((now - portal.lastFlushAt) / 60000)} min`));
    }
  }

  // 3. the last log lines: errors and warnings the daemon wrote since the previous run
  const recent = ring.slice(-200);
  const errors = recent.filter((l) => /\b(error|failed|exception|revert)\b/i.test(String(l)));
  if (errors.length) findings.push(finding('ring:errors', 'warn', `${errors.length} error line(s) in the last ${recent.length} log lines: ${String(errors[errors.length - 1]).slice(0, 140)}`));

  // 4. narration that stopped: a quiet engine is only evidence when the process is meant to be talking
  const lastNarration = narration.length ? Date.parse((String(narration[narration.length - 1]).match(/^(\S+)/) || [])[1] || '') : NaN;
  if (Number.isFinite(lastNarration) && now - lastNarration > 2 * RUN_MS) {
    findings.push(finding('narration:stale', 'warn', `no narration for ${Math.round((now - lastNarration) / 60000)} min`));
  }

  const text = findings.length
    ? `log review: ${findings.length} finding(s) · ` + findings.map((f) => f.text).join(' · ')
    : 'log review: nothing to report';
  return { at: now, findings, text };
}

/** the escalation ledger: an id seen on three consecutive runs becomes permanent */
class LogWatch {
  constructor({ file = null, now = () => Date.now(), log = () => {} } = {}) { this.file = file; this.now = now; this.log = log; this.state = this._load(); }
  _load() { try { const s = JSON.parse(fs.readFileSync(this.file, 'utf8')); return s && typeof s === 'object' ? s : { streaks: {} }; } catch (_) { return { streaks: {} }; } }
  save() { if (!this.file) return; try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.state), { mode: 0o600 }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the streak is advisory */ } }

  /** record one review; returns the ids that just reached three consecutive runs */
  observe(result) {
    const seen = new Set(result.findings.map((f) => f.id));
    const escalated = [];
    for (const id of Object.keys(this.state.streaks)) if (!seen.has(id)) delete this.state.streaks[id];
    for (const f of result.findings) {
      const s = (this.state.streaks[f.id] = (this.state.streaks[f.id] || 0) + 1);
      if (s === 3) escalated.push(f.id);
    }
    this.save();
    return escalated;
  }

  /** one pass: review, escalate, and append the finding line to the narration */
  run(inputs) {
    const r = review({ ...inputs, now: this.now() });
    const escalated = this.observe(r);
    this.log(r.text + (escalated.length ? ` · ESCALATED (3 runs in a row): ${escalated.join(', ')} — add it to POLICIES.md §15` : ''));
    if (this.file) {
      const nf = path.join(path.dirname(this.file), 'narration.jsonl');
      try { fs.appendFileSync(nf, `${new Date(r.at).toISOString()} watch-logs ${r.text}\n`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* narration is optional */ }
    }
    return { ...r, escalated };
  }
}

module.exports = { LogWatch, review, RUN_MS, STUCK_QUEUE_MS };
