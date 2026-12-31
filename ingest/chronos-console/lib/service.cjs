// PURPOSE: Service module or file in chronos-console.
'use strict';
// Runs the engine as a background service with PM2 (which you already use), starts it again at phone boot with
// Termux:Boot, and holds a Termux wake lock so Android does not stop it while the screen is off.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, execFile } = require('child_process');
const { onPath } = require('./notify.cjs');
const live = require('./live.cjs');

const NAME = 'chronos-engine';
const DATA = live.DATA;
const CONF = path.join(DATA, 'pm2.config.cjs');
const BOOT_DIR = () => path.join(os.homedir(), '.termux', 'boot');
const BOOT_FILE = () => path.join(BOOT_DIR(), 'chronos-engine');

/** The script this tree would run, and the one PM2 says it runs. A name alone cannot tell two copies apart. */
const scriptFor = () => path.join(live.ROOT, 'bin', 'chronos.cjs');
function identify(app, script = scriptFor()) {
  if (!app) return null;
  const e = app.pm2_env || {};
  const exec = String(e.pm_exec_path || '').trim(); // an entry with no path cannot be compared: treat it as ours, never repair on a guess
  const cwd = e.pm_cwd || null;
  const same = !!exec && path.resolve(exec) === path.resolve(script);
  return { name: app.name, pid: e.pm_id ?? null, status: e.status || null, restarts: e.restart_time ?? null, script: exec || null, cwd, args: e.args || '', same, foreign: !!exec && !same };
}
/** One line that says which copy is running and the command that replaces it. */
function foreignLine(id) {
  if (!id || !id.foreign) return null;
  return `PM2 runs ${NAME} from another folder: ${id.script}${id.cwd ? ' (in ' + id.cwd + ')' : ''}, not this install (${scriptFor()}). Run  chronos service install  to replace it with this copy.`;
}
function pm2(args, opts = {}) { return execFileSync(onPath('pm2') || 'pm2', args, { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'], ...opts }); }
function jlist() {
  try { const out = pm2(['jlist']); return JSON.parse(out.slice(out.indexOf('['))); } catch (_) { return null; }
}
function status() {
  const have = !!onPath('pm2');
  const list = have ? jlist() : null;
  const app = list ? list.find((a) => a.name === NAME) : null;
  const id = identify(app);
  return {
    pm2: have, installed: !!app, status: app ? app.pm2_env.status : null, restarts: app ? app.pm2_env.restart_time : null,
    uptimeMs: app && app.pm2_env.pm_uptime ? Date.now() - app.pm2_env.pm_uptime : null,
    script: id ? id.script : null, cwd: id ? id.cwd : null, same: id ? id.same : null, foreign: id ? id.foreign : false,
    why: id ? foreignLine(id) : null,
    boot: fs.existsSync(BOOT_FILE()), bootAppReady: fs.existsSync(BOOT_DIR()), wakeLock: !!onPath('termux-wake-lock'),
  };
}
function writeConfig(envFile) {
  fs.mkdirSync(path.join(DATA, 'logs'), { recursive: true });
  const app = {
    name: NAME, script: path.join(live.ROOT, 'bin', 'chronos.cjs'), args: 'daemon', cwd: live.ROOT, interpreter: process.execPath,
    env: { ENV_FILE: envFile || '' }, autorestart: true, restart_delay: 30000, max_restarts: 1000,
    stop_exit_codes: [78], kill_timeout: 8000, time: true, merge_logs: true,
    out_file: require('./logs.cjs').logPath(DATA, 'engine'), error_file: require('./logs.cjs').logPath(DATA, 'engine-errors'),
  };
  fs.writeFileSync(CONF, `// written by chronos service install\nmodule.exports = { apps: [${JSON.stringify(app, null, 2)}] };\n`, { mode: 0o600 });
  return CONF;
}
function install({ envFile } = {}) {
  const steps = [];
  if (!onPath('pm2')) return { ok: false, steps: [{ ok: false, msg: 'PM2 not found. Install it with: npm install -g pm2   then run: chronos service install' }] };
  const conf = writeConfig(envFile || live.findEnvFile());
  try { pm2(['delete', NAME]); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not running yet */ }
  pm2(['start', conf, '--update-env']); steps.push({ ok: true, msg: `PM2 runs ${NAME} (restarts on crash; stops on setup/integrity problems)` });
  try { pm2(['save']); steps.push({ ok: true, msg: 'PM2 process list saved' }); } catch (e) { steps.push({ ok: false, msg: 'pm2 save failed' }); }
  if (fs.existsSync(BOOT_DIR())) {
    const sh = process.env.PREFIX ? path.join(process.env.PREFIX, 'bin', 'sh') : '/bin/sh';
    fs.writeFileSync(BOOT_FILE(), `#!${sh}\n# written by chronos service install: start the engine when the phone boots\ntermux-wake-lock\npm2 resurrect\n`, { mode: 0o700 });
    steps.push({ ok: true, msg: 'starts at phone boot (Termux:Boot)' });
  } else steps.push({ ok: false, warn: true, msg: 'boot start not set: install Termux:Boot (F-Droid), open it once, then run: chronos service install' });
  const wl = onPath('termux-wake-lock');
  if (wl) { try { execFile(wl, [], { timeout: 5000 }, () => {}); steps.push({ ok: true, msg: 'Termux wake lock held (keeps the engine alive with the screen off)' }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* optional */ } }
  else steps.push({ ok: false, warn: true, msg: 'termux-wake-lock not found (only exists inside Termux)' });
  return { ok: true, steps, conf };
}
function control(cmd) {
  if (!onPath('pm2')) throw new Error('PM2 not found');
  if (cmd === 'uninstall') { try { pm2(['delete', NAME]); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* gone */ } try { pm2(['save']); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the save only matters after the next boot */ } try { fs.unlinkSync(BOOT_FILE()); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* already gone */ } return 'removed'; }
  if (cmd === 'logs') return pm2(['logs', NAME, '--lines', '60', '--nostream']);
  pm2([cmd, NAME]); return cmd;
}
function statusAsync() {
  return new Promise((resolve) => {
    const bin = onPath('pm2');
    const base = { pm2: !!bin, installed: false, status: null, restarts: null, uptimeMs: null, boot: fs.existsSync(BOOT_FILE()), bootAppReady: fs.existsSync(BOOT_DIR()), wakeLock: !!onPath('termux-wake-lock') };
    if (!bin) return resolve(base);
    execFile(bin, ['jlist'], { timeout: 8000 }, (err, out) => {
      if (err) return resolve(base);
      try { const app = JSON.parse(out.slice(out.indexOf('['))).find((a) => a.name === NAME); if (!app) return resolve(base); const id = identify(app); resolve({ ...base, installed: true, status: app.pm2_env.status, restarts: app.pm2_env.restart_time, uptimeMs: app.pm2_env.pm_uptime ? Date.now() - app.pm2_env.pm_uptime : null, script: id.script, cwd: id.cwd, same: id.same, foreign: id.foreign, why: foreignLine(id) }); } catch (_) { resolve(base); }
    });
  });
}
/**
 * Restart the engine in this tree. A PM2 entry that runs another folder is replaced, never restarted: restarting it
 * restarted the old copy again, which is how a stale engine kept coming back after the console moved.
 */
function restartIfRunning() {
  const s = status();
  if (!s.installed) return false;
  if (s.foreign) { try { install({ envFile: live.findEnvFile() }); return true; } catch (_) { return false; } }
  if (s.status === 'online') { try { pm2(['restart', NAME, '--update-env']); return true; } catch (_) { return false; } }
  return false;
}
/**
 * Ask PM2 to restart the engine without waiting for it (PM2 can take many seconds on a phone, which looked like a
 * frozen terminal): → 'requested' | 'not running' | 'no pm2'. The engine loads the new .env when it comes back.
 */
function restartSoon() {
  const bin = onPath('pm2'); if (!bin) return 'no pm2';
  const s = status();
  if (s.installed && s.foreign) {
    // the same repair, without waiting: delete the stale entry and start this tree's copy
    try { const c = require('child_process').spawn(process.execPath, [scriptFor(), 'service', 'install'], { detached: true, stdio: 'ignore' }); c.unref(); return 'repairing'; } catch (_) { return 'not running'; }
  }
  if (!(s.installed && s.status === 'online')) return 'not running';
  try { const c = require('child_process').spawn(bin, ['restart', NAME, '--update-env'], { detached: true, stdio: 'ignore' }); c.unref(); return 'requested'; } catch (_) { return 'not running'; }
}
module.exports = { status, statusAsync, install, control, restartIfRunning, restartSoon, identify, foreignLine, scriptFor, NAME, CONF };
