'use strict';
// Runs the engine as a background service with PM2 (which you already use), starts it again at phone boot with
// Termux:Boot, and holds a Termux wake lock so Android does not stop it while the screen is off. The boot script and
// the watchdog script (lib/phone.cjs schedules it every 15 min) are written here with absolute paths and a deadline on
// every step. `chronos service stop` leaves a marker (~/.chronos/engine.stopped) that the watchdog, the boot script and
// the Termux-open hook respect, so a stopped engine stays stopped; start, restart and install clear it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { onPath, runBounded } = require('./notify.cjs');
const live = require('./live.cjs');

const NAME = 'chronos-engine';
const DATA = live.DATA;
const CONF = path.join(DATA, 'pm2.config.cjs');
const BOOT_DIR = () => path.join(os.homedir(), '.termux', 'boot');
const BOOT_FILE = () => path.join(BOOT_DIR(), 'chronos-engine');
const STOP_FILE = () => path.join(os.homedir(), '.chronos', 'engine.stopped');
const WATCHDOG_FILE = () => path.join(os.homedir(), '.chronos', 'bin', 'chronos-watchdog.sh');
const WATCHDOG_LOG = () => path.join(DATA, 'logs', 'watchdog.log');
const JOB_ID = 4242, JOB_PERIOD_MS = 15 * 60000;
const JLIST_TIMEOUT_MS = 15000; // PM2 on a busy phone can take many seconds to answer
const pm2Home = (env = process.env) => env.PM2_HOME || path.join(os.homedir(), '.pm2');

function pm2(args, opts = {}) { return execFileSync(onPath('pm2') || 'pm2', args, { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'], ...opts }); }
let lastJlist = { slow: false };
function jlist() {
  try { const out = pm2(['jlist'], { timeout: JLIST_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 }); lastJlist = { slow: false }; return JSON.parse(out.slice(out.indexOf('['))); }
  catch (e) { lastJlist = { slow: e.code === 'ETIMEDOUT' || e.signal === 'SIGTERM' }; return null; }
}
const stopped = () => fs.existsSync(STOP_FILE());
function markStopped(on) {
  try { if (on) { fs.mkdirSync(path.dirname(STOP_FILE()), { recursive: true }); fs.writeFileSync(STOP_FILE(), `stopped on purpose by chronos service stop at ${new Date().toISOString()}\n`, { mode: 0o600 }); } else fs.rmSync(STOP_FILE(), { force: true }); } catch (_) { /* best effort */ }
}

/** absolute paths the boot and watchdog scripts use (they run without your shell's PATH or aliases) */
function scriptPaths(env = process.env) {
  const prefix = env.PREFIX && fs.existsSync(path.join(env.PREFIX, 'bin')) ? env.PREFIX : null;
  const bin = prefix ? path.join(prefix, 'bin') : '/usr/bin';
  const sh = fs.existsSync(path.join(bin, 'sh')) ? path.join(bin, 'sh') : '/bin/sh';
  const found = onPath('pm2'); let pm2Js = null, pm2Cmd = null;
  if (found) {
    try { pm2Js = fs.realpathSync(found); } catch (_) { pm2Js = found; }
    let head = ''; try { head = fs.readFileSync(pm2Js, 'utf8').slice(0, 200); } catch (_) { /* unreadable */ }
    // a node script is started with this node (the shebang's /usr/bin/env is not there at boot without termux-exec)
    pm2Cmd = /^#!.*node|^['"]use strict/.test(head) || /\.c?js$/.test(pm2Js) ? `${q(process.execPath)} ${q(pm2Js)}` : q(pm2Js);
  }
  return { bin, sh, node: process.execPath, pm2Js, pm2Cmd, pm2Home: pm2Home(env), conf: CONF, stop: STOP_FILE(), watchdog: WATCHDOG_FILE(), log: WATCHDOG_LOG() };
}
const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const scheduleArgs = (script = WATCHDOG_FILE()) => ['--job-id', String(JOB_ID), '--period-ms', String(JOB_PERIOD_MS), '--persisted', 'true', '--network', 'any', '--battery-not-low', 'false', '--script', script];
const SCRIPT_HELPERS = (p) => `export PATH=${q(p.bin)}:"$PATH"
export PM2_HOME=${q(p.pm2Home)}
STOP=${q(p.stop)}
CONF=${q(p.conf)}
TO=${q(path.join(p.bin, 'timeout'))}
B() { t=$1; shift; if [ -x "$TO" ]; then "$TO" -k 5 "$t" "$@"; else "$@"; fi; } # every step has a deadline
running() { B 30 ${p.pm2Cmd} pid ${NAME} 2>/dev/null | grep -q '^[1-9]'; }`;

/** the Termux:Boot script: wake lock, the watchdog job re-scheduled, then the engine (unless stopped on purpose) */
function bootScript(p = scriptPaths()) {
  if (!p.pm2Cmd) return null;
  return `#!${p.sh}
# written by chronos (lib/service.cjs): start the engine when the phone boots. Rewritten by chronos phone.
${SCRIPT_HELPERS(p)}
LOG=${q(path.join(DATA, 'logs', 'boot.log'))}
mkdir -p "$(dirname "$LOG")"
B 10 termux-wake-lock >/dev/null 2>&1
[ -x ${q(p.watchdog)} ] && B 20 termux-job-scheduler ${scheduleArgs(p.watchdog).map(q).join(' ')} >/dev/null 2>&1
if [ -f "$STOP" ]; then echo "$(date) boot: stopped on purpose (chronos service stop), left stopped" >> "$LOG"; exit 0; fi
running && exit 0
echo "$(date) boot: starting the engine" >> "$LOG"
{ [ -f "$CONF" ] && B 120 ${p.pm2Cmd} start "$CONF" >> "$LOG" 2>&1 && running; } || B 120 ${p.pm2Cmd} resurrect >> "$LOG" 2>&1
`;
}

/** the watchdog the phone's job scheduler runs every 15 min: pm2 resurrect when the engine is down; one at a time */
function watchdogScript(p = scriptPaths()) {
  if (!p.pm2Cmd) return null;
  return `#!${p.sh}
# written by chronos phone (lib/service.cjs): Android's job scheduler runs this every 15 min (job ${JOB_ID}).
# If the engine is not running it runs pm2 resurrect. One run at a time, every step bounded, logged.
${SCRIPT_HELPERS(p)}
LOG=${q(p.log)}
LOCK=${q(p.log + '.lock')}
mkdir -p "$(dirname "$LOG")"
log() { echo "$(date '+%Y-%m-%dT%H:%M:%S') $*" >> "$LOG"; }
[ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 262144 ] && mv -f "$LOG" "$LOG.1"
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then rm -rf "$LOCK"; mkdir "$LOCK" 2>/dev/null || exit 0; log "took over a lock older than 10 min"
  else log "another watchdog run is active: skipped"; exit 0; fi
fi
trap 'rm -rf "$LOCK"' EXIT
trap 'exit 1' INT TERM
if [ -f "$STOP" ]; then log "stopped on purpose (chronos service stop): left stopped"; exit 0; fi
running && exit 0
log "engine not running: pm2 resurrect"
B 10 termux-wake-lock >/dev/null 2>&1
B 120 ${p.pm2Cmd} resurrect >> "$LOG" 2>&1
if running; then log "engine running again"; exit 0; fi
[ -f "$CONF" ] && B 120 ${p.pm2Cmd} start "$CONF" >> "$LOG" 2>&1
if running; then log "engine started from its config"; else log "engine still not running: open Termux and run chronos phone"; fi
`;
}

/** 'on' (current and executable) | 'stale' (an older or different script) | 'not executable' | 'off' (none) */
function scriptState(file, want) {
  let st; try { st = fs.statSync(file); } catch (_) { return 'off'; }
  if (!want || fs.readFileSync(file, 'utf8') !== want) return 'stale';
  return st.mode & 0o100 ? 'on' : 'not executable';
}
const bootState = () => scriptState(BOOT_FILE(), bootScript());
/** writes the boot script only (never restarts anything) → { ok, why, changed } */
function writeBoot() {
  if (!fs.existsSync(BOOT_DIR())) return { ok: false, why: 'no ~/.termux/boot folder (Termux:Boot not set up)' };
  const want = bootScript(); if (!want) return { ok: false, why: 'PM2 not found' };
  const changed = scriptState(BOOT_FILE(), want) !== 'on';
  if (changed) { fs.writeFileSync(BOOT_FILE(), want, { mode: 0o700 }); fs.chmodSync(BOOT_FILE(), 0o700); }
  return { ok: true, changed };
}
function writeWatchdog() {
  const want = watchdogScript(); if (!want) return { ok: false, why: 'PM2 not found' };
  const f = WATCHDOG_FILE(); const changed = scriptState(f, want) !== 'on';
  if (changed) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, want, { mode: 0o755 }); fs.chmodSync(f, 0o755); }
  return { ok: true, changed, file: f };
}

function status() {
  const have = !!onPath('pm2');
  const list = have ? jlist() : null;
  const app = list ? list.find((a) => a.name === NAME) : null;
  const bs = bootState();
  return {
    pm2: have, pm2Slow: have && !list && lastJlist.slow, installed: !!app, status: app ? app.pm2_env.status : null, restarts: app ? app.pm2_env.restart_time : null,
    uptimeMs: app && app.pm2_env.pm_uptime ? Date.now() - app.pm2_env.pm_uptime : null,
    boot: bs === 'on', bootState: bs, bootAppReady: fs.existsSync(BOOT_DIR()), wakeLock: !!onPath('termux-wake-lock'), stopped: stopped(),
  };
}
function writeConfig(envFile) {
  fs.mkdirSync(path.join(DATA, 'logs'), { recursive: true });
  const app = {
    name: NAME, script: path.join(live.ROOT, 'bin', 'chronos.cjs'), args: 'daemon', cwd: live.ROOT, interpreter: process.execPath,
    env: { ENV_FILE: envFile || '' }, autorestart: true, restart_delay: 30000, max_restarts: 1000,
    stop_exit_codes: [78], kill_timeout: 8000, time: true, merge_logs: true,
    out_file: path.join(DATA, 'logs', 'engine.out.log'), error_file: path.join(DATA, 'logs', 'engine.err.log'),
  };
  fs.writeFileSync(CONF, `// written by chronos service install\nmodule.exports = { apps: [${JSON.stringify(app, null, 2)}] };\n`, { mode: 0o600 });
  return CONF;
}
function install({ envFile } = {}) {
  const steps = [];
  if (!onPath('pm2')) return { ok: false, steps: [{ ok: false, msg: 'PM2 not found. Install it with: npm install -g pm2   then run: chronos service install' }] };
  const conf = writeConfig(envFile || live.findEnvFile());
  markStopped(false);
  try { pm2(['delete', NAME]); } catch (_) { /* not running yet */ }
  pm2(['start', conf, '--update-env']); steps.push({ ok: true, msg: `PM2 runs ${NAME} (restarts on crash; stops on setup/integrity problems)` });
  try { pm2(['save']); steps.push({ ok: true, msg: 'PM2 process list saved' }); } catch (_) { steps.push({ ok: false, msg: 'pm2 save failed' }); }
  const b = writeBoot();
  if (b.ok) steps.push({ ok: true, msg: 'starts at phone boot (Termux:Boot)' });
  else steps.push({ ok: false, warn: true, msg: 'boot start not set: install Termux:Boot (F-Droid), open it once, then run: chronos phone' });
  const wl = onPath('termux-wake-lock');
  if (wl) { runBounded(wl, [], { timeoutMs: 10000 }).catch(() => {}); steps.push({ ok: true, msg: 'Termux wake lock held (keeps the engine alive with the screen off)' }); }
  else steps.push({ ok: false, warn: true, msg: 'termux-wake-lock not found (only exists inside Termux)' });
  return { ok: true, steps, conf };
}
function control(cmd) {
  if (!onPath('pm2')) throw new Error('PM2 not found');
  if (cmd === 'uninstall') { try { pm2(['delete', NAME]); } catch (_) { /* gone */ } try { pm2(['save']); } catch (_) { /* */ } try { fs.unlinkSync(BOOT_FILE()); } catch (_) { /* */ } return 'removed'; }
  if (cmd === 'logs') return pm2(['logs', NAME, '--lines', '60', '--nostream']);
  if (cmd === 'start' || cmd === 'restart') markStopped(false);
  pm2([cmd, NAME]);
  if (cmd === 'stop') markStopped(true); // the watchdog, the boot script and the Termux-open hook leave it stopped
  return cmd === 'stop' ? 'stop (stays stopped until chronos service start)' : cmd;
}
function statusAsync() {
  return new Promise((resolve) => {
    const bin = onPath('pm2');
    const bs = bootState();
    const base = { pm2: !!bin, pm2Slow: false, installed: false, status: null, restarts: null, uptimeMs: null, boot: bs === 'on', bootState: bs, bootAppReady: fs.existsSync(BOOT_DIR()), wakeLock: !!onPath('termux-wake-lock'), stopped: stopped() };
    if (!bin) { resolve(base); return; }
    runBounded(bin, ['jlist'], { timeoutMs: JLIST_TIMEOUT_MS, maxOut: 64 * 1024 * 1024 }).then(({ code, stdout: out, timedOut }) => {
      if (timedOut) { resolve({ ...base, pm2Slow: true }); return; }
      if (code !== 0) { resolve(base); return; }
      try { const app = JSON.parse(out.slice(out.indexOf('['))).find((a) => a.name === NAME); if (!app) { resolve(base); return; } resolve({ ...base, installed: true, status: app.pm2_env.status, restarts: app.pm2_env.restart_time, uptimeMs: app.pm2_env.pm_uptime ? Date.now() - app.pm2_env.pm_uptime : null }); } catch (_) { resolve(base); }
    });
  });
}
function restartIfRunning() { const s = status(); if (s.installed && s.status === 'online') { try { pm2(['restart', NAME, '--update-env']); return true; } catch (_) { return false; } } return false; }
/**
 * Ask PM2 to restart the engine without waiting for it (PM2 can take many seconds on a phone, which looked like a
 * frozen terminal): → 'requested' | 'not running' | 'no pm2'. The engine loads the new .env when it comes back.
 */
function restartSoon() {
  const bin = onPath('pm2'); if (!bin) return 'no pm2';
  const s = status(); if (!(s.installed && s.status === 'online')) return 'not running';
  try { const c = require('child_process').spawn(bin, ['restart', NAME, '--update-env'], { detached: true, stdio: 'ignore' }); c.unref(); return 'requested'; } catch (_) { return 'not running'; }
}
module.exports = { status, statusAsync, install, control, restartIfRunning, restartSoon, writeBoot, writeWatchdog, bootScript, watchdogScript, bootState, scriptState, scriptPaths, scheduleArgs, markStopped, stopped, pm2Home, NAME, CONF, BOOT_DIR, BOOT_FILE, STOP_FILE, WATCHDOG_FILE, WATCHDOG_LOG, JOB_ID, JOB_PERIOD_MS, JLIST_TIMEOUT_MS };
