'use strict';
// Your personal agent, reachable from Termux (chronos chat) and from your private portal page. This is the engine side
// and the terminal's link to it:
//   local   chronos chat drops a request in <data>/live/chat/req/<id>.json (the same control-file channel the dashboard
//           keys use); the running engine answers through the agent team and writes <data>/live/chat/res/<id>.json,
//           HMAC-signed with this install's key (like live/state.json), so nothing else can answer in its name.
//   portal  only the ACTING PRIMARY engine, and only when you set CHRONOS_PORTAL_PASSCODE, asks your portal function
//           (device-signed, the existing sync path) for new messages: every CHRONOS_PORTAL_POLL_SEC (default 10 s),
//           every 3 s while a portal page is open. A poll is one HTTP call; the AI is called only for a real message.
//   passcode the engine sends only a salted PBKDF2-SHA256 hash of your passcode to the portal function (never the
//           passcode); a changed passcode is sent again on the next start and signs every browser out.
// Replies pass through redact() before they leave the engine. The team decides what it says; nothing here acts.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redact } = require('./safety.cjs');
const { keyFor } = require('./history.cjs');

const THREAD = /^[a-z0-9_-]{1,40}$/;
const ID = /^[0-9a-f]{16}$/;
const ITERATIONS = 310000; // PBKDF2-SHA256 (the portal function verifies with the same count, stored with the hash)
const ACTIVE_POLL_MS = 3000;
const REQ_MAX_AGE_MS = 120000;
const PASSCODE = /^\S.{10,126}\S$/;
const validPasscode = (p) => typeof p === 'string' && PASSCODE.test(p) && new Set(p).size >= 4;

const dirs = (dataDir) => ({ req: path.join(dataDir, 'live', 'chat', 'req'), res: path.join(dataDir, 'live', 'chat', 'res') });
const mac = (key, body) => crypto.createHmac('sha256', key).update(body).digest('hex');
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + `.${process.pid}.tmp`; fs.writeFileSync(tmp, text, { mode: 0o600 }); fs.renameSync(tmp, file);
}
/** PBKDF2-SHA256 of the passcode (async: never blocks the engine) → base64 of 32 bytes */
const hashOf = (passcode, saltB64, iterations = ITERATIONS) => new Promise((resolve, reject) => { crypto.pbkdf2(String(passcode), Buffer.from(saltB64, 'base64'), iterations, 32, 'sha256', (e, k) => (e ? reject(e) : resolve(k.toString('base64')))); });

// ── the terminal's side ──────────────────────────────────────────────────────────────────────────────────────────
/** chronos chat → the running engine: one request file, one signed answer (or a timeout that says what to do) */
function localClient({ dataDir, timeoutMs = 90000, pollMs = 200 } = {}) {
  const d = dirs(dataDir);
  async function request(req) {
    const id = crypto.randomBytes(8).toString('hex');
    const reqFile = path.join(d.req, id + '.json'); const resFile = path.join(d.res, id + '.json');
    writeAtomic(reqFile, JSON.stringify({ ...req, id, at: Date.now() }));
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      await new Promise((r) => { setTimeout(r, pollMs); });
      let raw; try { raw = JSON.parse(fs.readFileSync(resFile, 'utf8')); } catch (_) { continue; }
      try { fs.unlinkSync(resFile); } catch (_) { /* raced */ }
      const key = keyFor(dataDir);
      const good = raw && typeof raw.body === 'string' && typeof raw.sig === 'string' && raw.sig.length === 64 && crypto.timingSafeEqual(Buffer.from(raw.sig, 'hex'), Buffer.from(mac(key, raw.body), 'hex'));
      if (!good) throw new Error('the answer file failed its signature check (not written by your engine): ignored');
      const body = JSON.parse(raw.body);
      if (body.id !== id) throw new Error('the engine answered a different request');
      if (!body.ok) throw new Error(body.error || 'the engine could not answer');
      return body.result;
    }
    try { fs.unlinkSync(reqFile); } catch (_) { /* already taken */ }
    throw new Error(`no answer from the engine in ${Math.round(timeoutMs / 1000)} s`);
  }
  return {
    ask: (text, thread) => request({ type: 'ask', text, thread }),
    list: () => request({ type: 'list' }),
    history: (thread, n = 10) => request({ type: 'history', thread, n }),
  };
}

// ── the engine's side ────────────────────────────────────────────────────────────────────────────────────────────
class ChatBridge {
  /**
   * team: the agent team (lib/agentteam.cjs) · sync: lib/sync.cjs (call) · isPrimary(): acting primary now ·
   * passcode(): CHRONOS_PORTAL_PASSCODE from .env · idleSec: CHRONOS_PORTAL_POLL_SEC
   */
  constructor({ dataDir, team, sync = null, isPrimary = () => true, passcode = () => null, idleSec = 10, log = () => {}, now = () => Date.now() }) {
    Object.assign(this, { dataDir, team, sync, isPrimary, passcode, log, now });
    this.idleMs = Math.max(3, Math.min(300, Number(idleSec) || 10)) * 1000;
    this.nextPoll = 0; this.failures = 0; this.lastErr = null; this.active = false; this.answered = 0; this.local = 0;
    this.passcodeOk = false; this.lastPollAt = null; this.busyLocal = false; this.busyPortal = false; this.timer = null;
  }
  start(everyMs = 1000) { this.timer = setInterval(() => { this.tick().catch((e) => this.log('chat: ' + redact(e.message))); }, everyMs); if (this.timer.unref) this.timer.unref(); return this; }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  async tick() { await Promise.all([this.tickLocal(), this.tickPortal(), this.refreshTeam()]); }

  /** your team as the portal shows it (cached; refreshed every 5 min): [{ id, title, role }] */
  teamList() { return this.team_ || []; }
  async refreshTeam() {
    if (this.teamAt && this.now() - this.teamAt < 300000) return this.teamList();
    this.teamAt = this.now();
    try { this.team_ = agentsOf(await this.team.list()); }
    catch (e) { this.log('chat: team list unavailable: ' + redact(e.message)); }
    return this.teamList();
  }

  /** what the portal and dashboard show: whether the portal is answered from here and how */
  status() {
    const portal = !validPasscode(this.passcode() || '') ? 'off: no portal passcode (chronos set CHRONOS_PORTAL_PASSCODE)'
      : !(this.sync && this.sync.enabled) ? 'off: portal sync is off' : !this.isPrimary() ? 'standby: the primary answers the portal'
        : this.lastErr ? `failing: ${this.lastErr}` : this.active ? 'answering (page open: every 3 s)' : `answering (every ${this.idleMs / 1000} s)`;
    return { portal, answered: this.answered, local: this.local, lastPollAt: this.lastPollAt };
  }

  async answer(text, thread, from) {
    const r = await this.team.ask(String(text), { from, thread });
    return {
      reply: redact(String(r && r.reply !== undefined ? r.reply : '')).slice(0, 8000), agent: String((r && r.agent) || 'personal').slice(0, 64),
      spawned: Array.isArray(r && r.spawned) ? r.spawned.slice(0, 20).map((x) => redact(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 300)) : [],
      proposals: Array.isArray(r && r.proposals) ? r.proposals.slice(0, 20).map((x) => redact(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 300)) : [],
    };
  }

  async tickLocal() {
    if (this.busyLocal) return 0;
    this.busyLocal = true;
    try {
      const d = dirs(this.dataDir); let files;
      try { files = fs.readdirSync(d.req).filter((f) => /^[0-9a-f]{16}\.json$/.test(f)).sort().slice(0, 5); } catch (_) { return 0; }
      let n = 0;
      for (const f of files) {
        const file = path.join(d.req, f); let req;
        try { req = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { req = null; }
        try { fs.unlinkSync(file); } catch (_) { continue; } // another tick took it
        if (!req || !ID.test(req.id || '') || req.id + '.json' !== f) continue;
        if (!(this.now() - Number(req.at) < REQ_MAX_AGE_MS)) continue; // nobody waits for it any more
        let body;
        try {
          const thread = req.thread === undefined ? 'main' : req.thread;
          if (req.type !== 'list' && !THREAD.test(thread)) throw new Error('thread: 1-40 of a-z 0-9 _ -');
          if (req.type === 'ask') { if (!String(req.text || '').trim()) throw new Error('empty question'); body = { ok: true, result: await this.answer(String(req.text).slice(0, 4000), thread, 'termux') }; this.local++; }
          else if (req.type === 'list') body = { ok: true, result: agentsOf(await this.team.list()) };
          else if (req.type === 'history') body = { ok: true, result: await this.team.history(thread, Math.max(1, Math.min(50, Number(req.n) || 10))) };
          else throw new Error('unknown request');
        } catch (e) { body = { ok: false, error: redact(e.message || String(e)).slice(0, 300) }; }
        const text = JSON.stringify({ id: req.id, ...body });
        writeAtomic(path.join(d.res, f), JSON.stringify({ body: text, sig: mac(keyFor(this.dataDir), text) }));
        n++;
      }
      return n;
    } finally { this.busyLocal = false; }
  }

  /** sends the salted hash of your passcode once per change → true when the portal holds the current one */
  async ensurePasscode() {
    const p = this.passcode();
    if (!validPasscode(p || '')) return false;
    const file = path.join(this.dataDir, 'portal', 'passcode.json');
    let rec = null; try { rec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* first time */ }
    if (rec && rec.sentAt && rec.salt && Number.isInteger(rec.iterations) && (await hashOf(p, rec.salt, rec.iterations)) === rec.hash) return true;
    const salt = crypto.randomBytes(16).toString('base64'); const hash = await hashOf(p, salt, ITERATIONS);
    await this.sync.call('portal', { op: 'set_passcode', salt, hash, iterations: ITERATIONS });
    writeAtomic(file, JSON.stringify({ salt, iterations: ITERATIONS, hash, sentAt: new Date(this.now()).toISOString() }));
    this.log('portal: your passcode is set on your server (a salted hash only; every open portal page was signed out)');
    return true;
  }

  async tickPortal() {
    const t = this.now();
    if (this.busyPortal || t < this.nextPoll) return 0;
    if (!(this.sync && this.sync.enabled) || !this.isPrimary() || !validPasscode(this.passcode() || '')) { this.passcodeOk = false; return 0; }
    this.busyPortal = true; let n = 0;
    try {
      if (!this.passcodeOk) this.passcodeOk = await this.ensurePasscode();
      const j = await this.sync.call('portal', { op: 'chat_pending' });
      this.lastPollAt = new Date(t).toISOString(); this.active = !!j.active;
      for (const m of Array.isArray(j.messages) ? j.messages : []) {
        let a;
        try { a = await this.answer(String(m.text || ''), THREAD.test(m.thread || '') ? m.thread : 'main', 'portal'); }
        catch (e) { a = { reply: `I could not answer that: ${redact(e.message || String(e)).slice(0, 200)}. Try again, or ask in Termux: chronos chat`, agent: 'personal', spawned: [], proposals: [] }; }
        await this.sync.call('portal', { op: 'chat_reply', id: m.id, thread: m.thread, ...a });
        this.answered++; n++;
      }
      if (n) this.active = true; // an exchange is under way: the next message comes soon
      this.failures = 0; this.lastErr = null;
      this.nextPoll = this.now() + (this.active ? ACTIVE_POLL_MS : this.idleMs);
    } catch (e) {
      this.failures++; const msg = redact(e.message || String(e)).slice(0, 160);
      const fix = /HTTP 404/.test(msg) ? 'the portal function is not deployed yet (docs: "Your agent")' : /HTTP 403/.test(msg) ? 'approve this device in your portal → Devices' : /not enrolled/.test(msg) ? 'chronos device' : 'retrying with backoff';
      if (msg !== this.lastErr) this.log(`portal chat unavailable: ${msg} · ${fix}`);
      this.lastErr = msg; this.nextPoll = this.now() + Math.min(300000, 15000 * 2 ** Math.min(this.failures - 1, 5));
    } finally { this.busyPortal = false; }
    return n;
  }
}

/** the team's members as [{ id, title, role }]: the real team's list() is { agents: [{ id, displayName, task, status, … }] } */
function agentsOf(l) {
  const arr = Array.isArray(l) ? l : l && Array.isArray(l.agents) ? l.agents : [];
  return arr.slice(0, 30).map((a) => ({ id: String(a.id || '').slice(0, 64), title: String(a.title || a.displayName || a.id || '').slice(0, 120),
    role: a.role ? String(a.role).slice(0, 300) : a.task ? `${a.task} · ${a.status || 'idle'}${a.resident === false && a.parent ? ' · spawned by ' + a.parent : ''}` : null }));
}

module.exports = { agentsOf, ChatBridge, localClient, hashOf, validPasscode, ITERATIONS, THREAD, dirs };
