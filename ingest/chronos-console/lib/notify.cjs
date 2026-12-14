'use strict';
// Alerts that reach you without the dashboard open: an Android notification (Termux:API) and/or your webhook
// (CHRONOS_WEBHOOK_URL, by default your project's alerts function, device-signed; Discord- and Slack-style JSON). Texts are redacted; repeats are rate-limited.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const crypto = require('crypto');
const { redact } = require('./safety.cjs');

function onPath(cmd) {
  for (const d of String(process.env.PATH || '').split(path.delimiter)) {
    try { const p = path.join(d, cmd); fs.accessSync(p, fs.constants.X_OK); return p; } catch (_) { /* next */ }
  }
  return null;
}
/**
 * Runs one helper command (termux-*, am, getprop, pm, pm2…) with a hard deadline and resolves exactly once, by the
 * deadline at the latest: → { code, signal, stdout, stderr, timedOut, ms, error }. The command runs in its own process
 * group (detached) and at the deadline the WHOLE group is killed (process.kill(-pid)). Killing only the command left
 * its children running: termux-notification is a shell wrapper around termux-api, which waits forever for the
 * Termux:API app when the app is missing or not allowed, and those hung children piled up against Android 12+'s limit
 * of 32 phantom processes until Android killed Termux, PM2 and the engine with it. Output is capped at maxOut bytes.
 */
function runBounded(bin, args = [], { timeoutMs = 8000, maxOut = 64 * 1024, spawnImpl = spawn, env } = {}) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let child; let done = false; let out = ''; let err = '';
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve({ code: null, signal: null, stdout: out, stderr: err, timedOut: false, error: null, ...r, ms: Date.now() - t0 }); };
    const killGroup = () => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch (_) { try { child.kill('SIGKILL'); } catch (__) { /* gone */ } }
    };
    const timer = setTimeout(() => {
      if (child && child.pid) killGroup();
      // a grandchild that left the group may still hold the pipes open: resolve now, never wait for it
      try { child.stdout && child.stdout.destroy(); child.stderr && child.stderr.destroy(); } catch (_) { /* closed */ }
      finish({ timedOut: true, signal: 'SIGKILL' });
    }, timeoutMs);
    try { child = spawnImpl(bin, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], ...(env ? { env } : {}) }); }
    catch (e) { finish({ error: e.code || e.message }); return; }
    const cap = (cur, d) => (cur.length >= maxOut ? cur : (cur + d).slice(0, maxOut));
    if (child.stdout) child.stdout.on('data', (d) => { out = cap(out, String(d)); });
    if (child.stderr) child.stderr.on('data', (d) => { err = cap(err, String(d)); });
    child.on('error', (e) => finish({ error: e.code || e.message }));
    child.on('close', (code, signal) => finish({ code, signal }));
  });
}

const STATUS_ID = '424242'; // the one pinned status notification is always edited in place
function webhookOk(u) { return /^https:\/\//.test(u || '') || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(u || ''); }

const API_PAUSE_MS = 30 * 60000; // phone notifications rest this long after two timeouts in a row
const NOTIFY_TIMEOUT_MS = 8000;

function createNotifier({ webhook = null, dataDir, perIdMs = 10 * 60000, perHour = 30, termuxBin, run = runBounded, now: clock = Date.now, apiPauseMs = API_PAUSE_MS } = {}) {
  const termux = termuxBin !== undefined ? termuxBin : onPath('termux-notification');
  const hook = webhookOk(webhook) ? webhook : null;
  const HU = require('./hookurl.cjs');
  const last = new Map(); const recent = [];
  const log = (line) => { try { fs.mkdirSync(dataDir, { recursive: true }); fs.appendFileSync(path.join(dataDir, 'notifications.log'), `${new Date().toISOString()} ${line}\n`, { mode: 0o600 }); } catch (_) { /* never fatal */ } };
  // backoff: two timeouts in a row (the Termux:API app missing, not allowed, or Android holding it) pause phone
  // notifications for apiPauseMs, so hung calls never pile up; the webhook keeps carrying every alert
  const api = { timeouts: 0, pausedUntil: 0 };
  async function phone(args) {
    const t = clock();
    if (t < api.pausedUntil) return 'termux:paused';
    const r = await run(termux, args, { timeoutMs: NOTIFY_TIMEOUT_MS });
    if (r.timedOut) {
      api.timeouts++;
      if (api.timeouts >= 2) {
        api.pausedUntil = t + apiPauseMs; api.timeouts = 0;
        log(`PAUSE phone notifications for ${Math.round(apiPauseMs / 60000)} min: termux-notification gave no answer in ${NOTIFY_TIMEOUT_MS / 1000} s twice in a row (the Termux:API app is missing, not allowed, or held by Android; fix: chronos phone). Alerts still go to your webhook${hook ? '' : ' (none set: CHRONOS_WEBHOOK_URL)'}.`);
      }
      return 'termux:timeout';
    }
    api.timeouts = 0;
    return r.code === 0 ? 'termux' : 'termux:fail';
  }
  async function send({ id, title, text, level = 'info', minIntervalMs, buttons = [] }) {
    const now = clock();
    const gap = minIntervalMs !== undefined ? minIntervalMs : perIdMs;
    if (last.has(id) && now - last.get(id) < gap) return { skipped: 'repeat' };
    while (recent.length && now - recent[0] > 3600000) recent.shift();
    if (recent.length >= perHour) return { skipped: 'hourly cap' };
    last.set(id, now); recent.push(now);
    const t = redact(title).slice(0, 80), c = redact(text).slice(0, 400);
    const done = [];
    if (termux) {
      const nid = String(parseInt(crypto.createHash('sha1').update(id).digest('hex').slice(0, 6), 16));
      const args = ['--id', nid, '--group', 'chronos', '--title', t, '--content', c, '--priority', level === 'error' ? 'high' : 'default'];
      buttons.slice(0, 3).forEach((b, i) => args.push(`--button${i + 1}`, b.label, `--button${i + 1}-action`, b.action)); // a tap runs the command in Termux
      done.push(phone(args));
    }
    if (hook) {
      done.push((async () => {
        const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 8000);
        const body = JSON.stringify({ content: `${t}: ${c}`, text: `${t}: ${c}`, title: t, message: c, level, id, channel: 'notify', at: new Date(now).toISOString() });
        try { const r = await fetch(hook, { method: 'POST', headers: HU.headersFor(hook, body), body, signal: ac.signal }); return r.ok ? 'webhook' : `webhook:${r.status}`; } catch (_) { return 'webhook:fail'; } finally { clearTimeout(timer); }
      })());
    }
    const via = await Promise.all(done);
    log(`${level.toUpperCase()} ${id} ${t}: ${c} [${via.join(',') || 'log only'}]`);
    return { via };
  }
  // The money status pinned in the notification shade and on the lock screen. Edited in place without sound or
  // vibration after the first time; refreshed at most once a minute unless its headline changes. It is a status, not
  // an alert: it does not count against the alert cap and never goes to the webhook.
  let lastStatus = { title: null, at: 0 };
  async function status({ title, text, buttons = [], ongoing = true, minIntervalMs = 60000 }) {
    if (!termux) return { skipped: 'no termux' };
    const now = clock();
    if (title === lastStatus.title && now - lastStatus.at < minIntervalMs) return { skipped: 'throttled' };
    lastStatus = { title, at: now };
    const args = ['--id', STATUS_ID, '--group', 'chronos-status', '--title', redact(title).slice(0, 80), '--content', redact(text).slice(0, 400), '--alert-once', '--priority', 'low'];
    if (ongoing) args.push('--ongoing');
    buttons.slice(0, 3).forEach((b, i) => args.push(`--button${i + 1}`, b.label, `--button${i + 1}-action`, b.action));
    return { via: [await phone(args)] };
  }
  return { send, status, channels: { termux: !!termux, webhook: !!hook }, api };
}
module.exports = { createNotifier, onPath, runBounded, STATUS_ID, API_PAUSE_MS, NOTIFY_TIMEOUT_MS };
