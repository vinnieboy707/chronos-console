// PURPOSE: Termuxcheck module or file in chronos-console.
'use strict';
// The 24/7 phone check: reads (never changes) every condition the Chronos engine needs to stay up 24/7 on an Android
// phone under Termux, and gives the exact one-line fix the owner runs for each one that is missing. lib/phone.cjs
// (chronos phone) runs it; lib/termuxcheck-real.cjs runs it alone (and records a phone as a test fixture).
// CommonJS, Node built-ins only. Every outside fact comes through d.run (an injected command runner), so
// test/termuxcheck.test.cjs replays recorded command outputs and needs no phone.
//
// Each check → { id, name, ok, detail, fix, where }
//   ok:    true (met) · false (missing: fix it) · null (cannot be read from inside Termux: check by hand / adb)
//   fix:   one line; where says where to run it: 'termux' | 'adb' (a computer with USB debugging) | 'settings' (tap)
const path = require('path');

const PKG = 'com.termux';
const ENGINE = 'chronos-engine';
const HOOK_START = '# >>> chronos: keep the engine running (written by chronos phone) >>>'; // same marker as lib/phone.cjs
const PHANTOM_MAX = 2147483647;
const RESTARTS_WARN = 50;

// manual battery steps per vendor (dontkillmyapp.com/<vendor>); Samsung's read from https://dontkillmyapp.com/samsung
const VENDOR = {
  samsung: 'Settings > Battery > Background usage limits: add Termux to "Never sleeping apps", turn off "Put unused apps to sleep" (recheck after firmware updates)',
  xiaomi: 'Settings > Apps > Termux: Autostart on, Battery saver "No restrictions" (see dontkillmyapp.com/xiaomi)',
  redmi: 'Settings > Apps > Termux: Autostart on, Battery saver "No restrictions" (see dontkillmyapp.com/xiaomi)',
  poco: 'Settings > Apps > Termux: Autostart on, Battery saver "No restrictions" (see dontkillmyapp.com/xiaomi)',
  huawei: 'Settings > Battery > App launch > Termux: Manage manually, all three on (see dontkillmyapp.com/huawei)',
  honor: 'Settings > Battery > App launch > Termux: Manage manually, all three on (see dontkillmyapp.com/huawei)',
  oneplus: 'Settings > Battery > Battery optimisation > Termux: Don\'t optimise; lock Termux in Recents (see dontkillmyapp.com/oneplus)',
  oppo: 'Settings > Battery > Termux: Allow background activity and auto-launch (see dontkillmyapp.com/oppo)',
  realme: 'Settings > Battery > Termux: Allow background activity and auto-launch (see dontkillmyapp.com/realme)',
  vivo: 'Settings > Battery > Background power consumption: allow Termux (see dontkillmyapp.com/vivo)',
};

/** run a command through the injected runner; never throws → { code, out } (code null = could not run) */
function sh(d, cmd, args = []) {
  try {
    const r = d.run(cmd, args);
    if (!r) return { code: null, out: '', stdout: '' };
    const code = r.code === undefined ? null : r.code;
    // out (stdout + stderr) is for finding denials; stdout alone is the answer, and only when the command succeeded
    return { code, out: String(r.stdout || '') + (r.stderr ? '\n' + String(r.stderr) : ''), stdout: code === 0 ? String(r.stdout || '') : '' };
  } catch (_) { return { code: null, out: '', stdout: '' }; }
}
/** the JSON array in PM2's output: PM2 may print "[PM2] Spawning PM2 daemon" (with colour codes) before it, so the
 *  array is the first "[" that opens an object or is empty, not simply the first "[" */
function jsonArray(out) {
  const m = /\[\s*(\{|\])/.exec(String(out || '')); if (!m) return null;
  try { const v = JSON.parse(out.slice(m.index, out.lastIndexOf(']') + 1)); return Array.isArray(v) ? v : null; } catch (_) { return null; }
}
const line = (s) => String(s || '').trim().split('\n')[0].trim();
const denied = (out) => /Permission Denial|SecurityException|not allowed|permission/i.test(out);

/** is this process inside Termux? (env alone; no command needed) */
function isTermux(env) {
  return !!(env && (env.TERMUX_VERSION || (env.PREFIX && env.PREFIX.startsWith('/data/data/com.termux/'))));
}

function check(d) {
  const env = d.env || {}; const home = d.home || env.HOME || '/data/data/com.termux/files/home';
  const out = []; const add = (c) => { out.push({ where: 'termux', detail: '', fix: '', ...c }); };

  if (!isTermux(env)) {
    add({ id: 'termux', name: 'running inside Termux', ok: false, detail: 'TERMUX_VERSION is not set', fix: 'open the Termux app (from F-Droid) and run this check there' });
    return out;
  }
  add({ id: 'termux', name: 'running inside Termux', ok: true, detail: `Termux ${env.TERMUX_VERSION || '?'}` });

  // 1. APK source: Termux, Termux:Boot and Termux:API must share one signing source; the Play build is a deprecated fork
  const rel = env.TERMUX_APP__APK_RELEASE || env.TERMUX_APK_RELEASE || '';
  if (!rel) add({ id: 'apk-source', name: 'Termux build source', ok: null, detail: 'Termux older than 0.118 does not say which build it is', fix: 'update Termux, Termux:Boot and Termux:API together from F-Droid (same source for all three)', where: 'settings' });
  else if (/GOOGLE_PLAY/.test(rel)) add({ id: 'apk-source', name: 'Termux build source', ok: false, detail: `${rel}: the Play build is an unofficial fork; plugins from F-Droid will not install beside it`, fix: 'back up ~, uninstall every Termux app, then install Termux, Termux:Boot and Termux:API all from F-Droid', where: 'settings' });
  else add({ id: 'apk-source', name: 'Termux build source', ok: true, detail: rel });

  // 2. PM2 present and the engine online
  const pm2 = sh(d, 'pm2', ['jlist']);
  let app = null, list = null;
  if (pm2.code === 0) list = jsonArray(pm2.out);
  if (pm2.code === null || pm2.code === 127) add({ id: 'pm2', name: 'PM2 installed', ok: false, detail: 'pm2 not found', fix: 'npm install -g pm2' });
  else if (!list) add({ id: 'pm2', name: 'PM2 installed', ok: false, detail: `pm2 jlist did not answer (exit ${pm2.code})`, fix: 'pm2 kill && pm2 resurrect' });
  else {
    add({ id: 'pm2', name: 'PM2 installed', ok: true });
    app = list.find((a) => a && a.name === ENGINE) || null;
    const st = app && app.pm2_env ? app.pm2_env.status : null;
    add({ id: 'engine', name: 'engine online under PM2', ok: st === 'online', detail: app ? `status ${st}` : `${ENGINE} is not in PM2`, fix: 'chronos phone' });
    const rs = app && app.pm2_env ? Number(app.pm2_env.restart_time || 0) : 0;
    if (app) add({ id: 'restarts', name: 'engine not crash-looping', ok: rs < RESTARTS_WARN, detail: `${rs} restart(s) since PM2 started it`, fix: `pm2 logs ${ENGINE} --lines 80 --nostream   (then: pm2 reset ${ENGINE})` });
  }

  // 3. PM2's saved list: the boot script and the ~/.bashrc hook both run `pm2 resurrect`, which restores only what was saved
  const pm2home = env.PM2_HOME || path.join(home, '.pm2');
  let dump = null; try { dump = JSON.parse(d.readFile(path.join(pm2home, 'dump.pm2'))); } catch (_) { dump = null; }
  const saved = Array.isArray(dump) && dump.some((a) => a && a.name === ENGINE);
  add({ id: 'pm2-dump', name: 'engine saved for pm2 resurrect', ok: saved, detail: dump ? (saved ? '' : `${ENGINE} is not in ${pm2home}/dump.pm2`) : 'no dump.pm2 yet', fix: 'pm2 save' });

  // 4. Termux:Boot installed (the app, not just the folder) and the boot script
  const pmb = sh(d, 'pm', ['list', 'packages', 'com.termux.boot']);
  const bootApp = /package:com\.termux\.boot\b/.test(pmb.out) ? true : pmb.code === 0 ? false : null;
  add({ id: 'boot-app', name: 'Termux:Boot app installed', ok: bootApp, detail: bootApp === null ? 'the package list could not be read here' : '', fix: 'install Termux:Boot from F-Droid (same source as Termux) and tap its icon once', where: 'settings' });
  const bootDir = path.join(home, '.termux', 'boot');
  let scripts = []; try { scripts = d.listDir(bootDir).sort(); } catch (_) { scripts = []; }
  let good = null;
  for (const f of scripts) {
    let txt = ''; try { txt = d.readFile(path.join(bootDir, f)); } catch (_) { continue; }
    const wl = txt.indexOf('termux-wake-lock'), rz = txt.search(/pm2\s+resurrect|chronos-engine|pm2\s+start/);
    const exec = (() => { try { return (d.mode(path.join(bootDir, f)) & 0o100) !== 0; } catch (_) { return false; } })();
    if (rz >= 0) { good = { f, wl, rz, exec }; break; }
  }
  if (!good) add({ id: 'boot-script', name: 'boot script starts the engine', ok: false, detail: scripts.length ? `no script in ~/.termux/boot starts PM2 (${scripts.join(', ')})` : 'no script in ~/.termux/boot', fix: 'mkdir -p ~/.termux/boot && chronos service install' });
  else if (!good.exec) add({ id: 'boot-script', name: 'boot script starts the engine', ok: false, detail: `${good.f} is not executable`, fix: `chmod 700 ~/.termux/boot/${good.f}` });
  else if (good.wl < 0 || good.wl > good.rz) add({ id: 'boot-script', name: 'boot script starts the engine', ok: false, detail: `${good.f} does not take the wake lock before starting PM2`, fix: 'chronos service install' });
  else add({ id: 'boot-script', name: 'boot script starts the engine', ok: true, detail: good.f });

  // 5. restart-on-open hook (lib/phone.cjs writes it)
  let rc = ''; try { rc = d.readFile(path.join(home, '.bashrc')); } catch (_) { rc = ''; }
  add({ id: 'bashrc-hook', name: 'engine restarts whenever Termux opens', ok: rc.includes(HOOK_START), fix: 'chronos phone' });

  // 6. wake lock: Android does not let an app read the power service without DUMP; try, else say it cannot be read
  const wlBin = sh(d, 'sh', ['-c', 'command -v termux-wake-lock']);
  if (wlBin.code !== 0) add({ id: 'wake-lock', name: 'wake lock held', ok: false, detail: 'termux-wake-lock not found', fix: 'pkg install termux-tools' });
  else {
    const pw = sh(d, 'dumpsys', ['power']);
    if (pw.code === 0 && !denied(pw.out) && /Wake Locks:/i.test(pw.out)) {
      const held = /PARTIAL_WAKE_LOCK\s+'[^']*termux[^']*'/i.test(pw.out) || /PARTIAL_WAKE_LOCK.*com\.termux/i.test(pw.out);
      add({ id: 'wake-lock', name: 'wake lock held', ok: held, detail: held ? '' : 'no Termux partial wake lock in dumpsys power', fix: 'termux-wake-lock' });
    } else add({ id: 'wake-lock', name: 'wake lock held', ok: null, detail: 'Android hides this from apps; the Termux notification shows "wake lock held" when it is', fix: 'termux-wake-lock' });
  }

  // 7. battery optimisation (Doze allowlist): readable from adb, usually not from Termux
  const di = sh(d, 'dumpsys', ['deviceidle', 'whitelist']);
  if (di.code === 0 && !denied(di.out) && di.out.trim()) {
    // lines look like "user,com.termux,10234" (kind,package,uid)
    const on = di.out.split('\n').some((l) => l.split(',').map((x) => x.trim())[1] === PKG);
    add({ id: 'battery', name: 'Termux battery: Unrestricted (Doze allowlist)', ok: on, fix: 'adb shell dumpsys deviceidle whitelist +com.termux', where: 'adb' });
  } else add({ id: 'battery', name: 'Termux battery: Unrestricted (Doze allowlist)', ok: null, detail: 'not readable from inside Termux', fix: 'Settings > Apps > Termux > Battery > Unrestricted   (or from a computer: adb shell dumpsys deviceidle whitelist +com.termux)', where: 'settings' });

  // 8. phantom process killer (Android 12+): kills child processes beyond 32 (all apps together) and CPU-heavy ones
  const sdkRaw = line(sh(d, 'getprop', ['ro.build.version.sdk']).stdout); const sdk = sdkRaw ? Number(sdkRaw) : NaN;
  if (!Number.isFinite(sdk) || sdk <= 0) add({ id: 'phantom', name: 'phantom process killer off', ok: null, detail: 'Android version unknown', fix: 'run in Termux: getprop ro.build.version.sdk (31 = Android 12, 32-33 = 12L/13, 34+ = 14+), then rerun this check' });
  else if (sdk < 31) add({ id: 'phantom', name: 'phantom process killer off', ok: true, detail: `Android API ${sdk}: no phantom process killer` });
  else if (sdk === 31) {
    const v = sh(d, 'device_config', ['get', 'activity_manager', 'max_phantom_processes']);
    const n = Number(line(v.stdout));
    const fix = 'adb shell "/system/bin/device_config set_sync_disabled_for_tests persistent; /system/bin/device_config put activity_manager max_phantom_processes 2147483647"';
    if (v.code === 0 && Number.isFinite(n) && line(v.stdout) !== '' && !denied(v.out)) add({ id: 'phantom', name: 'phantom process killer off', ok: n >= PHANTOM_MAX, detail: `Android 12 · max_phantom_processes ${n}${n >= PHANTOM_MAX ? '' : ' (default 32)'} · CPU-heavy children can still be killed on Android 12`, fix, where: 'adb' });
    else add({ id: 'phantom', name: 'phantom process killer off', ok: null, detail: 'Android 12 · max_phantom_processes not readable here (or unset = 32)', fix, where: 'adb' });
  } else {
    const v = sh(d, 'settings', ['get', 'global', 'settings_enable_monitor_phantom_procs']);
    const val = line(v.stdout).toLowerCase();
    const fix = sdk >= 34 ? 'Settings > System > Developer options > Disable child process restrictions: on (keep Developer options on)' : 'adb shell settings put global settings_enable_monitor_phantom_procs false';
    const where = sdk >= 34 ? 'settings' : 'adb';
    const label = sdk >= 34 ? `Android API ${sdk}` : `Android 12L/13 (API ${sdk})`;
    if (v.code === 0 && !denied(v.out) && val === 'false') add({ id: 'phantom', name: 'phantom process killer off', ok: true, detail: `${label} · settings_enable_monitor_phantom_procs=false` });
    else if (v.code === 0 && !denied(v.out) && (val === 'true' || val === 'null' || val === '')) add({ id: 'phantom', name: 'phantom process killer off', ok: sdk >= 34 && val === 'null' ? null : false, detail: `${label} · settings_enable_monitor_phantom_procs=${val || 'unset'}${sdk >= 34 && val === 'null' ? ' (the developer-option toggle may be stored elsewhere: check it)' : ''}`, fix, where });
    else add({ id: 'phantom', name: 'phantom process killer off', ok: null, detail: `${label} · setting not readable here`, fix, where });
  }

  // 9. vendor battery killer (manual steps; cannot be read from Termux)
  const maker = line(sh(d, 'getprop', ['ro.product.manufacturer']).stdout).toLowerCase();
  if (VENDOR[maker]) add({ id: 'vendor', name: `${maker} background killer`, ok: null, detail: 'vendor setting, not readable from Termux', fix: VENDOR[maker], where: 'settings' });
  else add({ id: 'vendor', name: 'vendor background killer', ok: true, detail: maker ? `${maker}: no extra vendor step known (check dontkillmyapp.com)` : 'manufacturer unknown' });

  // 10. Termux:API (phone notifications when the engine stops)
  const pma = sh(d, 'pm', ['list', 'packages', 'com.termux.api']);
  const apiApp = /package:com\.termux\.api\b/.test(pma.out) ? true : pma.code === 0 ? false : null;
  const apiPkg = sh(d, 'sh', ['-c', 'command -v termux-notification']).code === 0;
  add({ id: 'termux-api', name: 'Termux:API for notifications', ok: apiPkg && apiApp !== false ? (apiApp === null ? null : true) : false, detail: !apiPkg ? 'termux-api package missing' : apiApp === false ? 'Termux:API app missing' : '', fix: !apiPkg ? 'pkg install termux-api' : 'install Termux:API from F-Droid (same source as Termux)', where: !apiPkg ? 'termux' : 'settings' });

  return out;
}

/** text report: one line per check, the fix after it */
function report(checks) {
  const mark = (c) => (c.ok === true ? '✓' : c.ok === false ? '✗' : '?');
  const L = checks.map((c) => `${mark(c)} ${c.name}${c.detail ? ' · ' + c.detail : ''}${c.ok === true ? '' : `\n    fix (${c.where}): ${c.fix}`}`);
  const bad = checks.filter((c) => c.ok === false).length, unk = checks.filter((c) => c.ok === null).length;
  L.push(`\n${bad} missing · ${unk} to check by hand · ${checks.length - bad - unk} met`);
  return L.join('\n');
}

module.exports = { check, report, jsonArray, isTermux, VENDOR, ENGINE, HOOK_START, PHANTOM_MAX };
