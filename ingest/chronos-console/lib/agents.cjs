// PURPOSE: Agents module or file in chronos-console.
'use strict';
// Agents that run inside the engine. What each may do on its own, and what waits for you:
//   watchdog    on its own: records every problem and its resolution; restarts a stalled engine (≤ 3 per hour,
//               then it stops restarting and alerts you).
//   profit      on its own: nothing new to do. The profit guard is a demotion rule in mode.cjs (it only ever switches
//               live trading OFF). This agent reports it and every switch.
//   tuner       proposes only: a priority-fee share change when live sends keep losing races. Applied to .env after
//               you approve it in the portal, and only within the bounds in execpolicy.cjs.
//   requirements reports only: contract/flash-loan requirement failures with the owner call that fixes them.
//   diagnosis   reports only: an AI explanation of a new error (agentllm.cjs). It never runs anything.
//   loop        the project loop's instructions to this engine (pollInstructions): runs one only when its action names
//               a handler the engine already allowlists (restart_feed → restart-feed), or is one of LOOP_ALIASES mapped
//               onto such handlers (restart → reinit then restart-feed), closes it done with what the handlers said,
//               and closes every other refused without running anything.
// Never possible for any agent: touching the signing key, sending funds, changing contract code, raising a limit
// without your approval. Approvals carry only a reference; the action is stored here, so the cloud can say yes or
// no but cannot change what is done.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ENV = require('./envfile.cjs');
const { POLICY, readExecPolicy } = require('./execpolicy.cjs');
const { redact } = require('./safety.cjs');

const HOUR = 3600000, DAY = 86400000;
// your decisions reach the engine by a push (Supabase Realtime topic chronos-decisions, lib/relay.cjs) that makes it
// read the signed decisions function at once; the read on its own clock is only the fallback for a missed push, a
// socket that is down, or a project where the push trigger is not deployed yet. Judgment values (no provider publishes
// a rule for them): CHRONOS_DECISIONS_POLL_SEC, default 300 (it was 30 before the push existed); a push or a reconnect
// reads at most once every 2 s.
const DECISIONS_POLL_SEC = 300, PUSH_GAP_MS = 2000;
const REF = /^[0-9a-f]{32}$/;
/** the fallback read interval in ms from the settings (seconds), else the default; never below 30 s */
function decisionsPollMs(get) {
  let v; try { v = Number(get('CHRONOS_DECISIONS_POLL_SEC')); } catch (_) { v = NaN; }
  return Math.max(30, Number.isFinite(v) && v > 0 ? v : DECISIONS_POLL_SEC) * 1000;
}
const APPLIABLE = new Set(POLICY.map((p) => p.key)); // only execution-policy keys, each checked against its bounds
// a loop action with no handler of its own name, mapped onto handlers the engine already allowlists (never a new one,
// never one that sends, signs or changes a limit). 'restart' is what loop_feedback (server/migrations/
// 2026-12-15-loop-feedback.sql) asks of a quiet engine: re-initialise the chain connection, then reconnect the block feeds.
// Each handler still has to be in the caller's allowlist (the daemon's TEAM_ACTIONS); one that is not is skipped.
const LOOP_ALIASES = Object.freeze({ restart: Object.freeze(['reinit', 'restart-feed']) });

function validChange(key, value) {
  if (!APPLIABLE.has(key)) return `${key} is not a setting agents may change`;
  const r = readExecPolicy((k) => (k === key ? String(value) : undefined));
  return r.problems.length ? r.problems[0] : null;
}

class Agents {
  constructor({ dataDir, envFile, sync, notify = async () => {}, log = () => {}, diagnose = null, now = () => Date.now(), pollMs = DECISIONS_POLL_SEC * 1000 }) {
    Object.assign(this, { dataDir, envFile, sync, notify, log, diagnose, now, pollMs });
    this.file = path.join(dataDir, 'agents', 'state.json');
    // handled: ref -> { at, result, acked } for every decision acted on, so a decision listed again (its ack was lost)
    // is only acknowledged again, never applied a second time
    this.st = { proposals: {}, handled: {}, restarts: [], reported: {}, diagnosed: {}, diagDay: null, diagCount: 0 };
    try { this.st = { ...this.st, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* first run */ }
    this.wantRestart = null;
    this.nextDecisions = 0;
    this.lastRead = 0; this.reading = false;
    this.dstat = { reads: 0, pushes: 0, catchUps: 0, ignored: 0 };
    this.nextInstructions = 0;
  }
  /** read the decisions at once, but not more often than every PUSH_GAP_MS */
  readSoon() { this.nextDecisions = Math.min(this.nextDecisions, Math.max(this.now(), this.lastRead + PUSH_GAP_MS)); }
  /** a push on Realtime topic chronos-decisions: only a ref this engine proposed and still waits on makes it read */
  decisionHint(payload) {
    const ref = payload && typeof payload.ref === 'string' ? payload.ref : '';
    if (!REF.test(ref) || !this.st.proposals[ref]) { this.dstat.ignored++; return false; }
    this.dstat.pushes++; this.readSoon(); return true;
  }
  /** the socket (re)joined the decisions topic: a push sent while it was down is caught by one read now */
  decisionsCatchUp() {
    if (!Object.keys(this.st.proposals).length) return false;
    this.dstat.catchUps++; this.readSoon(); return true;
  }
  decisionsStatus() { return { ...this.dstat, pending: Object.keys(this.st.proposals).length, pollSec: Math.round(this.pollMs / 1000), nextReadInSec: Math.max(0, Math.round((this.nextDecisions - this.now()) / 1000)) }; }
  save() {
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 }); fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.st), { mode: 0o600 }); fs.renameSync(this.file + '.tmp', this.file); }
    catch (e) { this.log('agents state not saved: ' + e.message); }
  }
  event(agent, severity, source, message, { action = null, outcome = 'none', detail = null } = {}) {
    const row = require('./vocab.cjs').eventRow({ ts: new Date(this.now()).toISOString(), agent, severity, source, message: redact(message).slice(0, 500), action: action && redact(action).slice(0, 300), outcome, detail }); // only words your database accepts
    try { fs.mkdirSync(path.join(this.dataDir, 'agents'), { recursive: true, mode: 0o700 }); fs.appendFileSync(path.join(this.dataDir, 'agents', 'events.jsonl'), JSON.stringify(row) + '\n', { mode: 0o600 }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* best effort */ }
    if (this.sync && this.sync.enabled) this.sync.enqueue('agent_events', row);
    return row;
  }

  /** watchdog: problems in / out. fresh, resolved: from health.logNew. problems: current list. */
  async observe({ fresh = [], resolved = [], problems = [] }) {
    const byId = new Map(problems.map((p) => [p.id, p]));
    for (const p of fresh) {
      const sev = p.profit ? 'info' : /^(integrity|nodes-all|scan-streak|stale|state-signature)$/.test(p.id) ? 'critical' : 'warning';
      this.event('watchdog', sev, p.id, p.msg, { outcome: 'detected' });
      if (sev !== 'info' && this.diagnose) await this.tryDiagnose(p);
    }
    for (const id of resolved) this.event('watchdog', 'info', id, `resolved: ${id}`, { outcome: 'fixed' });
    return byId;
  }

  /** watchdog: a running, unpaused engine with no completed scan for this long is restarted by its service manager. */
  checkStall(S) {
    const t = this.now();
    const limit = Math.max(10 * 60000, (S.interval || 30) * 10000);
    if (S.phase !== 'running' || S.paused || S.scanning || !S.lastScanAt || t - S.lastScanAt < limit) return null;
    this.st.restarts = this.st.restarts.filter((x) => t - x < HOUR);
    if (this.st.restarts.length >= 3) {
      if (!this.st.reported.stallEscalated || t - this.st.reported.stallEscalated > HOUR) {
        this.st.reported.stallEscalated = t; this.save();
        this.event('watchdog', 'critical', 'stale', `no completed scan for ${Math.round((t - S.lastScanAt) / 60000)} min after 3 restarts this hour; not restarting again`, { action: 'check the node (ARB_RPC_URL) and the engine log', outcome: 'escalated' });
        this.notify({ id: 'agent:stall', title: 'Chronos watchdog needs you', text: 'Engine stalled after 3 restarts this hour. Check your node and the engine log.', level: 'error', minIntervalMs: 0 });
      }
      return null;
    }
    this.st.restarts.push(t); this.save();
    this.event('watchdog', 'critical', 'stale', `no completed scan for ${Math.round((t - S.lastScanAt) / 60000)} min`, { action: 'restart the engine', outcome: 'fixed' });
    this.wantRestart = 'stalled';
    return 'restart';
  }

  /** profit agent: report every mode switch with its reason. */
  modeChanged(m) {
    const why = m.mode === 'LIVE' ? 'every promotion rule met' : (m.heldWhy || 'a rule failed');
    this.event('profit', m.mode === 'LIVE' ? 'info' : 'warning', 'mode', `switched to ${m.mode}: ${why}`, { action: m.mode === 'LIVE' ? 'sending profitable trades' : 'stopped sending; shadow keeps running', outcome: m.mode === 'LIVE' ? 'none' : 'fixed', detail: { heldUntil: m.heldUntil ? new Date(m.heldUntil).toISOString() : null } });
  }

  /** requirements agent: one report per failing requirement per day. */
  requirements(shadowRun) {
    if (!shadowRun || shadowRun.stage !== 'preflight' || !shadowRun.failed) return;
    for (const f of shadowRun.failed) {
      const k = 'req:' + f.name; const t = this.now();
      if (this.st.reported[k] && t - this.st.reported[k] < DAY) continue;
      this.st.reported[k] = t; this.save();
      this.event('requirements', 'warning', 'preflight', `requirement not met: ${f.name}`, { action: f.fix || 'see the dashboard Measure tab', outcome: 'escalated' });
    }
  }

  /** tuner: when at least 4 live sends today and half or more reverted, propose a higher priority-fee share. */
  tune({ policy, today }) {
    if (!today || today.sent < 4 || today.reverted / today.sent < 0.5) return null;
    const cur = policy.EXEC_TIP_SHARE_BPS; const max = POLICY.find((p) => p.key === 'EXEC_TIP_SHARE_BPS').max;
    if (cur >= max) return null;
    const next = Math.min(max, cur + 1000);
    return this.propose({ agent: 'tuner', kind: 'limit', title: `Raise priority-fee share ${cur / 100}% → ${next / 100}%`,
      action: { type: 'set_env', key: 'EXEC_TIP_SHARE_BPS', value: String(next), from: String(cur) },
      why: `${today.reverted} of ${today.sent} live sends reverted today. On Arbitrum each 125 ms round is ordered by priority fee, so a higher bid wins more races; each win keeps less of its surplus. Your floor still applies to every send.` });
  }

  propose({ agent, kind, title, action, why }) {
    const t = this.now();
    for (const [ref, p] of Object.entries(this.st.proposals)) {
      if (t - p.createdAt > DAY) { delete this.st.proposals[ref]; continue; } // expired unanswered
      if (p.action.key === action.key && p.action.value === action.value) return null; // already asked
    }
    const bad = action.type === 'set_env' ? validChange(action.key, action.value) : 'unknown action';
    if (bad) { this.event(agent, 'warning', 'proposal', `not proposed: ${bad}`, { outcome: 'none' }); return null; }
    const ref = crypto.randomBytes(16).toString('hex');
    this.st.proposals[ref] = { agent, kind, title, action, createdAt: t };
    this.save();
    if (this.sync && this.sync.enabled) this.sync.enqueue('approvals', { ref, agent, kind, title, detail: { change: `${action.key}: ${action.from} → ${action.value}`, why } });
    this.event(agent, 'info', 'proposal', `waiting for your approval: ${title}`, { outcome: 'escalated' });
    this.notify({ id: 'agent:prop:' + ref, title: 'Chronos needs your approval', text: title, minIntervalMs: 0 });
    return ref;
  }

  /** Pull your decisions and apply approved ones. Only proposals this engine made are acted on. */
  // A decision is a record (R2): each ref is acted on once. Before apply() the proposal is marked `applying` on disk;
  // a mark found after a crash is never applied again. After it, the ref moves to `handled` with its result, and a
  // decision listed again (the ack was lost) is only acknowledged again.
  async pollDecisions() {
    const t = this.now();
    if (!this.sync || !this.sync.enabled || this.reading || t < this.nextDecisions) return [];
    const unacked = Object.entries(this.st.handled || {}).filter(([, h]) => !h.acked);
    if (!Object.keys(this.st.proposals).length && !unacked.length) return [];
    this.nextDecisions = t + this.pollMs; this.lastRead = t; this.reading = true; this.dstat.reads++;
    try {
      let list;
      try { list = (await this.sync.call('decisions', { op: 'list' })).decisions || []; } catch (e) { this.log('decisions unavailable: ' + redact(e.message)); return []; }
      const done = [];
      for (const d of list) {
        const h = this.st.handled[d.ref];
        if (h) { if (!h.acked) await this.ack(d.ref, h.result); continue; } // acted on already: never again
        const p = this.st.proposals[d.ref];
        if (!p) continue; // not ours: never acted on
        let result;
        if (p.applying) result = `not applied again: an earlier apply of this decision was interrupted; check ${p.action.key} in your settings`;
        else if (t - p.createdAt > DAY) result = 'expired before the decision reached the engine; not applied';
        else if (d.status === 'denied') result = 'denied: nothing changed';
        else if (d.status === 'approved') { p.applying = t; this.save(); result = this.apply(p.action); }
        else continue;
        delete this.st.proposals[d.ref]; this.st.handled[d.ref] = { at: t, result, acked: false }; this.save();
        await this.ack(d.ref, result);
        this.event(p.agent, 'info', 'decision', `${p.title}: ${result}`, { outcome: /^applied/.test(result) ? 'fixed' : 'none' });
        done.push({ ref: d.ref, result });
        if (/^applied/.test(result)) this.wantRestart = 'setting changed';
      }
      // a handled ref the server no longer lists needs no ack (it was acknowledged); forget it after a week
      const listed = new Set(list.map((d) => d.ref));
      for (const [ref, h] of Object.entries(this.st.handled)) { if (!h.acked && !listed.has(ref)) h.acked = true; if (t - h.at > 7 * DAY) delete this.st.handled[ref]; }
      this.save();
      return done;
    } finally { this.reading = false; }
  }
  async ack(ref, result) {
    try { await this.sync.call('decisions', { op: 'ack', ref, result }); this.st.handled[ref].acked = true; this.save(); return true; }
    catch (e) { this.log('decision ack not sent (sent again on the next read): ' + redact(e.message)); return false; }
  }

  /**
   * The project loop (server/migrations/2026-12-14-project-loop.sql): read the open instructions to chronos and close
   * each one. `act` is the engine's allowlisted handler (the daemon's doAction) and `actions` the names it may run; an
   * instruction's action is a handler name with underscores (restart_feed → restart-feed). Anything else is closed
   * refused and nothing is run. An action in LOOP_ALIASES runs its handlers in order (each only if allowlisted): done
   * when at least one answered, refused when all failed. `me` is this engine's heartbeat service name: when the
   * instruction's payload names the standby that should act (a restart to a quiet chronos), the result says whether
   * this engine is that standby, so the owner can see which device answered. Each id is handled once: when its close
   * does not reach the cloud, the close is sent again next time without running the handlers again.
   */
  async pollInstructions({ act = null, actions = [], me = null } = {}) {
    const t = this.now();
    if (!this.sync || !this.sync.enabled || typeof this.sync.call !== 'function' || t < this.nextInstructions) return [];
    this.nextInstructions = t + 60000;
    const handled = this.st.instructions = this.st.instructions || {};
    for (const [id, h] of Object.entries(handled)) if (t - h.at > DAY) delete handled[id];
    let list;
    try { list = (await this.sync.call('decisions', { op: 'instructions' })).instructions || []; }
    catch (e) {
      // a decisions function deployed before the loop refuses the op: say so once, with the fix, and ask again in an hour
      if (/^HTTP 400 op must be list or ack\b/.test(String(e.message))) {
        if (!this.loopNotDeployedSaid) this.log('instructions: this project\'s decisions function does not know the loop yet (deploy server/functions/decisions); asking again in 60 min');
        this.loopNotDeployedSaid = true; this.nextInstructions = t + 3600000; return [];
      }
      this.log('instructions unavailable: ' + redact(e.message)); return [];
    }
    this.loopNotDeployedSaid = false;
    const allowed = new Set(actions);
    const done = [];
    for (const ins of (Array.isArray(list) ? list : []).slice(0, 20)) {
      const id = Number(ins && ins.id);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      let h = handled[id];
      if (!h) {
        const action = String((ins && ins.action) || '');
        const valid = /^[a-z][a-z0-9_]{1,47}$/.test(action);
        const alias = valid && Object.prototype.hasOwnProperty.call(LOOP_ALIASES, action) ? LOOP_ALIASES[action] : null;
        const names = !valid ? [] : (alias || [action.replace(/_/g, '-')]).filter((n) => allowed.has(n));
        if (!names.length || typeof act !== 'function') h = { status: 'refused', result: { why: 'no handler for this action' } };
        else if (!alias) {
          const name = names[0];
          try { h = { status: 'done', result: { handler: name, outcome: redact(String(await act(name) ?? '')).slice(0, 300) } }; }
          catch (e) { h = { status: 'refused', result: { why: 'the handler failed', handler: name, error: redact(e.message || String(e)).slice(0, 300) } }; }
        } else {
          const ran = [];
          for (const name of names) {
            try { ran.push({ handler: name, outcome: redact(String(await act(name) ?? '')).slice(0, 200) }); }
            catch (e) { ran.push({ handler: name, error: redact(e.message || String(e)).slice(0, 200) }); }
          }
          const ok = ran.filter((r) => r.outcome !== undefined);
          h = ok.length
            ? { status: 'done', result: { handler: names.join('+'), outcome: ok.map((r) => `${r.handler}: ${r.outcome}`).join(' · ').slice(0, 300), handlers: ran } }
            : { status: 'refused', result: { why: 'the handler failed', handler: names.join('+'), handlers: ran } };
        }
        const asked = ins && ins.payload && typeof ins.payload.standby === 'string' ? ins.payload.standby.slice(0, 120) : null;
        if (asked) h.result = { ...h.result, standby: asked, by: me ? String(me).slice(0, 120) : null, isNamedStandby: !!me && asked === me };
        h.at = t; h.action = action.slice(0, 48);
        handled[id] = h; this.save();
        this.event('loop', h.status === 'done' ? 'info' : 'warning', 'instruction', `instruction ${id} ${h.action}: ${h.status}${h.result.outcome ? ' · ' + h.result.outcome : h.result.why ? ' · ' + h.result.why : ''}`, { action: h.status === 'done' ? h.result.handler : null, outcome: h.status === 'done' ? 'done' : 'none' });
      }
      try { await this.sync.call('decisions', { op: 'close', id, status: h.status, result: h.result }); }
      catch (e) { this.log(`instruction ${id} not closed yet: ${redact(e.message)}`); continue; }
      done.push({ id, action: h.action, status: h.status, result: h.result });
    }
    return done;
  }

  apply(action) {
    if (action.type !== 'set_env') return 'not applied: unknown action';
    const bad = validChange(action.key, action.value);
    if (bad) return 'not applied: ' + bad;
    if (!this.envFile) return 'not applied: no .env file';
    try {
      const doc = ENV.load(this.envFile);
      // what the engine runs with now: the .env value, or the default when unset or out of bounds
      const now = String(readExecPolicy((k) => (k === action.key ? ENV.get(doc, k) : undefined)).policy[action.key]);
      if (action.from !== undefined && now !== String(action.from)) return `not applied: ${action.key} is now ${now}, not ${action.from} as when proposed`;
      ENV.set(doc, action.key, action.value); ENV.save(doc);
      return `applied: ${action.key}=${action.value} (engine restarts to load it)`;
    } catch (e) { return 'not applied: ' + redact(e.message); }
  }

  async tryDiagnose(p) {
    const t = this.now(); const day = new Date(t).toISOString().slice(0, 10);
    if (this.st.diagDay !== day) { this.st.diagDay = day; this.st.diagCount = 0; }
    if (this.st.diagCount >= 20 || (this.st.diagnosed[p.id] && t - this.st.diagnosed[p.id] < 6 * HOUR)) return;
    this.st.diagCount++; this.st.diagnosed[p.id] = t; this.save();
    try {
      const d = await this.diagnose(p);
      if (d) this.event('diagnosis', 'info', p.id, `likely cause: ${d.cause}`, { action: d.fix, outcome: 'none', detail: { confidence: d.confidence, model: d.model } });
    } catch (e) { this.log('diagnosis failed: ' + redact(e.message)); }
  }
}
module.exports = { Agents, validChange, APPLIABLE, LOOP_ALIASES, decisionsPollMs, DECISIONS_POLL_SEC, PUSH_GAP_MS };
