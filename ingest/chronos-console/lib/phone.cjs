'use strict';
// `chronos phone`: keeps the engine running on an Android phone, checked and fixed in one go, then lists what is left.
// That list is read-only and the same as the PHONE section of chronos doctor, with the one command that fixes each item.
// Why it is needed: the engine runs under PM2 inside Termux. When Android closes Termux (swiped away, battery
// optimisation, low memory, the phantom process killer), PM2 and the engine die with it. So:
//   1. engine running under PM2 (started if not; never restarted when it runs, never started when you stopped it)
//   2. the Termux:API app answers (TERMUX_API_VERSION, then one 8 s termux-battery-status); without it every termux-*
//      command waits forever, so its fix is named instead of calling it
//   3. a hook in ~/.bashrc (and ~/.zshrc for zsh): every time Termux opens, a stopped engine is started again
//   4. Termux wake lock held (CPU stays on with the screen off)
//   5. Termux:Boot: a boot script with absolute paths and a deadline on every step (written only; nothing restarted)
//   6. a watchdog job (Android's job scheduler, job 4242, every 15 min, kept across reboots): pm2 resurrect if down
//   7. battery: Termux set to "Unrestricted" (opens the Android screen; only you can flip it)
//   8. the engine is reaching your portal (heartbeat sent and accepted in the last few minutes)
// Off Termux (a laptop) only PM2 and the portal are checked and nothing phone-only is written.
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOOK_START = '# >>> chronos: keep the engine running (written by chronos phone) >>>';
const HOOK_END = '# <<< chronos <<<';
// respects the stop marker; every step has a deadline; runs in the background without a job notice
const HOOK = `${HOOK_START}
if command -v pm2 >/dev/null 2>&1 && [ ! -f "$HOME/.chronos/engine.stopped" ]; then
  ( ( timeout -k 5 30 pm2 pid chronos-engine 2>/dev/null | grep -q '^[1-9]' || { timeout -k 5 10 termux-wake-lock 2>/dev/null; timeout -k 5 120 pm2 resurrect >/dev/null 2>&1; } ) >/dev/null 2>&1 & ) # silent: no job notice
fi
${HOOK_END}`;
const BASH_PROFILE_FIX = "echo '[ -f ~/.bashrc ] && . ~/.bashrc' >> ~/.bash_profile";
const API_PROBE_MS = 8000;
const SOCK_MAX = 107; // a unix socket path longer than this cannot be bound (108 bytes with its terminating zero)
const REINSTALL_FIX = 'first back up: chronos keys export (copy chronos-keys.enc off the phone; uninstalling Termux deletes its home folder), then uninstall Termux and every Termux plugin, install Termux, Termux:API and Termux:Boot from F-Droid (one source for all), then chronos keys import';

/** the ~/.bashrc text with exactly one current hook (replaces an older one; everything else untouched) */
function withHook(text) {
  const t = text || '';
  const a = t.indexOf(HOOK_START), b = t.indexOf(HOOK_END);
  const rest = a >= 0 && b > a ? t.slice(0, a) + t.slice(b + HOOK_END.length).replace(/^\n/, '') : t;
  return (rest && !rest.endsWith('\n') ? rest + '\n' : rest) + HOOK + '\n';
}
const isTermux = (env) => !!(env.TERMUX_VERSION || /com\.termux/.test(env.PREFIX || ''));
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return null; } };
const vlt = (a, b) => { const x = String(a || '0').split(/[.-]/).map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };

/** Termux install source: the Google Play build or a Termux older than 0.118 (TERMUX_APK_RELEASE unset) is flagged */
function installSource(env) {
  const rel = env.TERMUX_APK_RELEASE, ver = env.TERMUX_VERSION;
  if (rel === 'GOOGLE_PLAY_STORE') return { state: 'todo', detail: 'the Google Play build of Termux: it lacks what Termux:Boot and Termux:API need, and plugins from F-Droid do not mix with it', fix: REINSTALL_FIX };
  if (!rel || vlt(ver, '0.118.0')) return { state: 'todo', detail: `Termux ${ver || '(version unknown)'} is older than 0.118 (or the old Google Play build): it has known bugs that stop background work`, fix: REINSTALL_FIX };
  if (rel === 'UNKNOWN') return { state: 'ok', detail: `Termux ${ver || ''} signed with a custom key: Termux:API and Termux:Boot must be built and signed the same way` };
  return { state: 'ok', detail: `Termux ${ver || ''} from ${rel === 'F_DROID' ? 'F-Droid' : rel === 'GITHUB' ? 'GitHub' : rel}` };
}

/** is the Termux:API app there and answering? Never calls a termux-* command when the app is known to be missing */
async function termuxApi(d) {
  const env = d.env;
  if (!d.onPath('termux-battery-status') && !d.onPath('termux-notification')) return { ok: false, called: false, state: 'no package', detail: 'the termux-api package is not installed', fix: 'install the Termux:API app (F-Droid, same source as Termux), then: pkg install termux-api' };
  if (!env.TERMUX_API_VERSION && env.TERMUX_APK_RELEASE) return { ok: false, called: false, state: 'no app', detail: 'the Termux:API app is not installed (Termux 0.118+ sets TERMUX_API_VERSION when it is), so termux-* commands would wait forever: not called', fix: 'install the Termux:API app from F-Droid (same source as Termux), open it once, then chronos phone' };
  const r = await d.run('termux-battery-status', [], { timeoutMs: API_PROBE_MS });
  if (r.timedOut) return { ok: false, called: true, state: 'no answer', detail: `termux-battery-status gave no answer in ${API_PROBE_MS / 1000} s${env.TERMUX_API_VERSION ? ` (Termux:API ${env.TERMUX_API_VERSION} is installed)` : ''}`, fix: env.TERMUX_API_VERSION ? 'open the Termux:API app once and allow it; Settings → Apps → Termux:API → Battery → not restricted' : 'install the Termux:API app from F-Droid (same source as Termux), open it once' };
  let j = null; try { j = JSON.parse(r.stdout); } catch (_) { /* not json */ }
  if (r.code !== 0 || !j) return { ok: false, called: true, state: 'error', detail: `termux-battery-status ${r.error ? 'could not run: ' + r.error : 'exited ' + r.code}`, fix: 'pkg install termux-api, and open the Termux:API app once' };
  return { ok: true, called: true, state: 'answers', detail: `Termux:API ${env.TERMUX_API_VERSION || ''} answers${Number.isFinite(j.percentage) ? ` (battery ${j.percentage}%)` : ''}`.replace('  ', ' ') };
}

/** Termux:Boot installed? 'yes' | 'no' | 'unknown' (pm path com.termux.boot, bounded) */
async function termuxBoot(d) {
  if (!d.onPath('pm')) return 'unknown';
  const r = await d.run('pm', ['path', 'com.termux.boot'], { timeoutMs: API_PROBE_MS });
  if (r.timedOut || r.error) return 'unknown';
  if (/package:/.test(r.stdout)) return 'yes';
  return r.code !== null ? 'no' : 'unknown';
}

/** Android's phantom process killer: the version, then the setting; 'unknown' when it cannot be read, never 'ok' */
async function phantom(d) {
  const get = async (args) => { if (!d.onPath(args[0])) return null; const r = await d.run(args[0], args.slice(1), { timeoutMs: 5000 }); return r.timedOut || r.error || r.code !== 0 ? null : String(r.stdout).trim(); };
  const rel = await get(['getprop', 'ro.build.version.release']); const sdk = Number(await get(['getprop', 'ro.build.version.sdk']));
  if (!rel && !sdk) return { state: 'unknown', android: null, detail: 'Android version could not be read (getprop)', fix: 'getprop ro.build.version.release' };
  const name = `Android ${rel || '?'}${sdk ? ` (API ${sdk})` : ''}`;
  if (sdk && sdk < 31) return { state: 'ok', android: rel, sdk, detail: `${name}: no phantom process killer before Android 12` };
  if (sdk === 31) {
    const fix = 'from a computer: adb shell "device_config set_sync_disabled_for_tests persistent; device_config put activity_manager max_phantom_processes 2147483647"';
    const v = await get(['device_config', 'get', 'activity_manager', 'max_phantom_processes']);
    if (v === null || v === '') return { state: 'unknown', android: rel, sdk, detail: `${name}: the limit (max_phantom_processes) could not be read from Termux`, fix };
    return Number(v) >= 1000 ? { state: 'ok', android: rel, sdk, detail: `${name}: phantom process limit raised to ${v}` } : { state: 'todo', android: rel, sdk, detail: `${name}: phantom process limit is ${v === 'null' ? 'the default 32' : v}`, fix };
  }
  const fix = sdk >= 34 ? 'Settings → System → Developer options → Disable child process restrictions: on (keep Developer options on)' : 'from a computer: adb shell settings put global settings_enable_monitor_phantom_procs false';
  const g = await get(['settings', 'get', 'global', 'settings_enable_monitor_phantom_procs']);
  const p = await get(['getprop', 'persist.sys.fflag.override.settings_enable_monitor_phantom_procs']);
  if (g === 'false' || p === 'false') return { state: 'ok', android: rel, sdk, detail: `${name}: phantom process killer off` };
  if (g === 'true' || p === 'true' || g === 'null') return { state: 'todo', android: rel, sdk, detail: `${name}: phantom process killer on (it kills Termux past 32 processes)`, fix };
  return { state: 'unknown', android: rel, sdk, detail: `${name}: the phantom process setting could not be read from Termux`, fix };
}

/** which startup files the restart hook must be in, and what blocks it (zsh, fish, a ~/.bash_profile without ~/.bashrc) */
function hookPlan(d) {
  const shell = path.basename(d.env.SHELL || 'bash');
  const files = [path.join(d.home, '.bashrc')]; const notes = [];
  if (shell === 'zsh') files.push(path.join(d.home, '.zshrc'));
  if (shell === 'fish') notes.push({ name: 'restart hook in fish', state: 'todo', detail: 'your shell is fish, which never reads ~/.bashrc, so opening Termux does not restart the engine', fix: "add to ~/.config/fish/config.fish: test -f ~/.chronos/engine.stopped; or pm2 pid chronos-engine | string match -qr '^[1-9]'; or pm2 resurrect >/dev/null 2>&1 &  (or switch back: chsh -s bash)" });
  const bp = read(path.join(d.home, '.bash_profile'));
  if (shell === 'bash' && bp !== null && !/(^|[\s;.])(\.|source)\s+[^\n]*\.bashrc/m.test(bp)) notes.push({ name: 'restart hook reached at login', state: 'todo', detail: '~/.bash_profile does not read ~/.bashrc, so bash never runs the hook', fix: BASH_PROFILE_FIX });
  return { shell, files, notes };
}

/** pm2 socket path within the 107-byte limit (PM2_HOME honoured) */
function socketCheck(env, home) {
  const ph = env.PM2_HOME || path.join(home, '.pm2'); const sock = path.join(ph, 'rpc.sock'); const n = Buffer.byteLength(sock);
  return n <= SOCK_MAX ? { state: 'ok', detail: `${sock} (${n} bytes, limit ${SOCK_MAX})` } : { state: 'todo', detail: `${sock} is ${n} bytes, over the ${SOCK_MAX}-byte socket limit: PM2 cannot start`, fix: "export PM2_HOME=\"$HOME/.pm2\" (and the same line in ~/.bashrc), then chronos phone" };
}

/**
 * The read-only phone list (chronos doctor's PHONE section; also the end of chronos phone): one item per line, each
 * with the one command that fixes it. Never writes and never restarts anything. → [{ name, state, detail, fix }]
 */
async function phoneDoctor(d) {
  const out = []; const add = (name, r) => out.push({ name, state: r.state, detail: r.detail || '', fix: r.fix || '' });
  if (!isTermux(d.env)) return out;
  add('Termux install source', installSource(d.env));
  const api = await termuxApi(d); add('Termux:API app', { state: api.ok ? 'ok' : 'todo', detail: api.detail, fix: api.fix });
  const tb = await termuxBoot(d);
  add('Termux:Boot app', tb === 'yes' ? { state: 'ok', detail: 'installed' } : { state: tb === 'no' ? 'todo' : 'unknown', detail: tb === 'no' ? 'not installed: nothing starts the engine after a reboot' : 'could not ask Android (pm path com.termux.boot)', fix: 'install Termux:Boot from F-Droid (same source as Termux), open it once, then chronos phone' });
  const bs = d.service.bootState();
  add('boot script', bs === 'on' ? { state: 'ok', detail: '~/.termux/boot/chronos-engine is current and executable' } : { state: 'todo', detail: { off: 'none in ~/.termux/boot', stale: 'older or different from the current one', 'not executable': 'not executable' }[bs] || bs, fix: 'chronos phone' });
  const ws = d.service.scriptState(d.service.WATCHDOG_FILE(), d.service.watchdogScript());
  let job = 'unknown';
  if (api.ok) { const r = await d.run('termux-job-scheduler', ['--pending'], { timeoutMs: API_PROBE_MS }); if (!r.timedOut && r.code === 0) job = new RegExp(`Pending Job ${d.service.JOB_ID}\\b`).test(r.stdout) ? 'yes' : 'no'; }
  add('watchdog job (every 15 min)', ws === 'on' && job === 'yes' ? { state: 'ok', detail: `job ${d.service.JOB_ID} scheduled · log data/logs/watchdog.log` } : { state: ws !== 'on' || job === 'no' ? 'todo' : 'unknown', detail: ws !== 'on' ? `watchdog script ${ws}` : job === 'no' ? `job ${d.service.JOB_ID} is not scheduled` : 'the job list could not be read (Termux:API not answering)', fix: 'chronos phone' });
  if (d.service.stopped()) add('stopped on purpose', { state: 'todo', detail: 'chronos service stop left the engine stopped; the watchdog, boot script and hook leave it so', fix: 'chronos service start' });
  const hp = hookPlan(d);
  const missing = hp.files.filter((f) => withHook(read(f) || '') !== (read(f) || ''));
  add('restart when Termux opens', missing.length ? { state: 'todo', detail: `no current hook in ${missing.map((f) => '~/' + path.basename(f)).join(', ')}`, fix: 'chronos phone' } : { state: 'ok', detail: `hook in ${hp.files.map((f) => '~/' + path.basename(f)).join(', ')} (${hp.shell})` });
  for (const n of hp.notes) add(n.name, n);
  add('phantom process killer', await phantom(d));
  add('battery: Termux unrestricted', { state: 'unknown', detail: 'Android does not let Termux read it; without it the watchdog job and the wake lock keep the engine going', fix: 'Settings → Apps → Termux → Battery → Unrestricted' });
  const s = d.service.status();
  add('PM2', !s.pm2 ? { state: 'todo', detail: 'not installed', fix: 'npm install -g pm2' } : s.pm2Slow ? { state: 'unknown', detail: 'slow: pm2 jlist gave no answer in 15 s (a busy phone), not "daemon not running"', fix: 'wait a minute, then chronos service status' } : { state: 'ok', detail: s.installed ? `engine ${s.status}` : 'running (engine not installed: chronos service install)' });
  add('PM2 socket path', socketCheck(d.env, d.home));
  const major = Number(String(d.nodeVersion || '0').split('.')[0]);
  add('Node.js', major >= 18 ? { state: 'ok', detail: `${d.nodeVersion} at ${d.execPath}` } : { state: 'todo', detail: `${d.nodeVersion} is older than 18`, fix: 'pkg install nodejs-lts' });
  add('shared storage', fs.existsSync(path.join(d.home, 'storage')) ? { state: 'ok', detail: '~/storage (Downloads readable)' } : { state: 'todo', detail: 'no ~/storage: releases in Downloads cannot be read', fix: 'termux-setup-storage' });
  let tmpOk = false; try { fs.accessSync(d.tmpdir, fs.constants.W_OK); tmpOk = true; } catch (_) { /* not writable */ }
  add('temp folder', tmpOk ? { state: 'ok', detail: `${d.tmpdir}${d.env.TMPDIR ? '' : ' (TMPDIR not set)'}` } : { state: 'todo', detail: `${d.tmpdir} is not writable (Termux has no /tmp)`, fix: 'export TMPDIR="$PREFIX/tmp" (Termux sets it; check ~/.bashrc does not override it)' });
  add('rclone (Drive key pull)', d.onPath('rclone') ? { state: 'ok', detail: 'installed' } : { state: 'todo', detail: 'not installed: chronos update cannot pull your keys from Drive', fix: 'pkg install rclone, then rclone config (a remote named gdrive)' });
  return out;
}
const MARK = { ok: '✓', todo: '!', unknown: '?' };
const formatDoctor = (items) => items.map((x) => `    ${MARK[x.state]} ${x.name} — ${x.state === 'unknown' ? 'unknown: ' : ''}${x.detail}${x.state !== 'ok' && x.fix ? `\n        fix: ${x.fix}` : ''}`);

/**
 * d (injectable): service (lib/service.cjs shape), run(bin, args, { timeoutMs }) → runBounded result, onPath(bin),
 * env, home, state() → engine state file or null, now, ask(question) → boolean, log(text), openBattery() → boolean
 * Returns checks: [{ name, ok, fixed, todo }]
 */
async function checkPhone(d) {
  const out = []; const add = (name, ok, extra = {}) => { const c = { name, ok, ...extra }; out.push(c); d.log(`  ${ok ? '✓' : c.todo ? '!' : '✗'} ${name}${c.fixed ? ' — ' + c.fixed : ''}${c.todo ? ' — ' + c.todo : ''}`); return c; };
  const phone = isTermux(d.env);

  // 1. engine under PM2: never restarted when it runs, never started when you stopped it on purpose
  let s = d.service.status();
  if (!s.pm2) add('engine supervisor (PM2)', false, { todo: 'npm install -g pm2, then chronos phone again' });
  else if (s.pm2Slow) add('engine running', false, { todo: 'PM2 is slow: pm2 jlist gave no answer in 15 s (a busy phone), so nothing was started or restarted; try again in a minute' });
  else if (s.status === 'online') add('engine running', true, { fixed: s.uptimeMs ? `up ${Math.round(s.uptimeMs / 60000)} min` : '' });
  else if (s.stopped) add('engine running', false, { todo: 'stopped on purpose (chronos service stop): start it with chronos service start' });
  else if (!phone) add('engine running', false, { todo: s.installed ? 'chronos service start' : 'chronos service install' });
  else {
    let r = { steps: [] };
    if (s.installed) { try { d.service.control('start'); } catch (e) { r = { steps: [{ ok: false, msg: String(e.message).split('\n')[0] }] }; } } else r = d.service.install();
    s = d.service.status();
    add('engine running', s.status === 'online', s.status === 'online' ? { fixed: 'it was stopped; started it now' } : { todo: (r.steps || []).filter((x) => !x.ok).map((x) => x.msg).join('; ') || 'chronos service install' });
  }

  if (phone) {
    // 2. Termux:API: asked once, bounded; without the app nothing below calls a termux-* command that would hang
    const api = await termuxApi(d);
    add('Termux:API app answers', api.ok, api.ok ? { fixed: api.detail } : { todo: `${api.detail} · fix: ${api.fix}` });

    // 3. restart hook in the shell's startup files
    const hp = hookPlan(d); const wrote = [];
    for (const f of hp.files) { const before = read(f) || ''; const after = withHook(before); if (after !== before) { fs.writeFileSync(f, after, { mode: 0o600 }); wrote.push('~/' + path.basename(f)); } }
    add('engine restarts whenever you open Termux', true, wrote.length ? { fixed: `added to ${wrote.join(', ')}` } : {});
    for (const n of hp.notes) add(n.name, false, { todo: `${n.detail} · fix: ${n.fix}` });

    // 4. wake lock
    if (d.onPath('termux-wake-lock')) { const r = await d.run('termux-wake-lock', [], { timeoutMs: 10000 }); add('wake lock held (runs with the screen off)', !r.timedOut && r.code === 0, r.timedOut ? { todo: 'termux-wake-lock gave no answer in 10 s: open Termux once from its icon' } : r.code === 0 ? {} : { todo: `termux-wake-lock exited ${r.code}` }); }
    else add('wake lock', false, { todo: 'termux-wake-lock not found (pkg install termux-tools)' });

    // 5. Termux:Boot: the boot script is written (only); nothing is restarted
    const tb = await termuxBoot(d);
    if (tb === 'yes') fs.mkdirSync(d.service.BOOT_DIR(), { recursive: true });
    const bootBefore = d.service.bootState();
    const w = d.service.writeBoot();
    if (w.ok) add('starts when the phone boots (Termux:Boot)', d.service.bootState() === 'on', bootBefore === 'on' ? {} : { fixed: bootBefore === 'off' ? 'boot script written' : `boot script was ${bootBefore}; rewritten` });
    else add('starts when the phone boots', false, { todo: tb === 'no' || !fs.existsSync(d.service.BOOT_DIR()) ? 'install Termux:Boot from F-Droid (same source as Termux), open it once, then chronos phone again' : w.why });

    // 6. watchdog job
    const wd = d.service.writeWatchdog();
    if (!wd.ok) add('watchdog every 15 min', false, { todo: wd.why });
    else if (!api.ok) add('watchdog every 15 min', false, { todo: `script ready at ~/.chronos/bin/chronos-watchdog.sh; scheduling it needs the Termux:API app · fix: ${api.fix}` });
    else {
      const r = await d.run('termux-job-scheduler', d.service.scheduleArgs(wd.file), { timeoutMs: 15000 });
      const ok = !r.timedOut && r.code === 0 && !/error|exception|no script/i.test(r.stdout + r.stderr);
      add('watchdog every 15 min (restarts the engine if Android stopped it)', ok, ok ? { fixed: `job ${d.service.JOB_ID} scheduled, kept across reboots · log data/logs/watchdog.log` } : { todo: r.timedOut ? 'termux-job-scheduler gave no answer in 15 s: open the Termux:API app once, then chronos phone' : `termux-job-scheduler failed: ${String(r.stderr || r.stdout || r.code).trim().slice(0, 120)}` });
    }

    // 7. battery optimisation (Android only lets you change it)
    if (await d.ask('Open Android battery settings so you can set Termux to "Unrestricted" (Android otherwise may close it and the engine with it)?')) {
      const opened = await d.openBattery();
      add('battery: Android settings for Termux', opened, opened ? { fixed: 'opened: choose Termux → Unrestricted (or "Don\'t optimise"); only you can switch it' } : { todo: 'Settings → Apps → Termux → Battery → Unrestricted' });
    } else add('battery: Termux unrestricted', false, { todo: 'Settings → Apps → Termux → Battery → Unrestricted (optional while the watchdog job is scheduled)' });

    // 8. notifications
    add('phone notifications (Termux:API)', api.ok, api.ok ? {} : { todo: api.fix });
  }

  // reaching the portal: the engine's own state shows a recent accepted send
  const st = d.state();
  const sy = st && st.sync;
  if (!st || !st.heartbeat || d.now - st.heartbeat > 120000) add('engine reaching your portal', false, { todo: 'the engine has not written its state in the last 2 minutes; give it a minute after starting, then chronos phone again' });
  else if (!sy || !sy.lastOk) add('engine reaching your portal', false, { todo: sy && sy.lastErr ? `last error: ${sy.lastErr}` : 'nothing sent yet; give it a minute' });
  else add('engine reaching your portal', d.now - sy.lastOk < 300000, d.now - sy.lastOk < 300000 ? { fixed: `last accepted ${Math.round((d.now - sy.lastOk) / 1000)} s ago${sy.rejected ? ` · ${sy.rejected} row(s) refused and set aside` : ''}` } : { todo: `last accepted ${Math.round((d.now - sy.lastOk) / 60000)} min ago${sy.lastErr ? ': ' + sy.lastErr : ''}` });
  if (!phone) d.log('  · not a phone (no Termux): only PM2 and the portal were checked; nothing phone-only was written');
  return out;
}

function realDeps({ ask = () => Promise.resolve(false) } = {}) {
  const live = require('./live.cjs');
  const { onPath, runBounded } = require('./notify.cjs');
  const run = (cmd, args, o = {}) => runBounded(onPath(cmd) || cmd, args, o);
  return {
    service: require('./service.cjs'), onPath, run, home: os.homedir(), now: Date.now(), ask, log: (s) => process.stdout.write(s + '\n'),
    env: { TERMUX_VERSION: process.env.TERMUX_VERSION, TERMUX_APK_RELEASE: process.env.TERMUX_APK_RELEASE, TERMUX_API_VERSION: process.env.TERMUX_API_VERSION, PM2_HOME: process.env.PM2_HOME, SHELL: process.env.SHELL, PREFIX: process.env.PREFIX, TMPDIR: process.env.TMPDIR },
    nodeVersion: process.versions.node, execPath: process.execPath, tmpdir: os.tmpdir(),
    state: () => { try { return JSON.parse(fs.readFileSync(path.join(live.DATA, 'live', 'state.json'), 'utf8')); } catch (_) { return null; } },
    openBattery: async () => { if (!onPath('am')) return false; const r = await run('am', ['start', '-a', 'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS'], { timeoutMs: 10000 }); return !r.timedOut && r.code === 0; },
  };
}

module.exports = { checkPhone, phoneDoctor, formatDoctor, termuxApi, termuxBoot, phantom, installSource, hookPlan, socketCheck, isTermux, withHook, realDeps, HOOK, HOOK_START, HOOK_END, BASH_PROFILE_FIX, SOCK_MAX, API_PROBE_MS };
