// PURPOSE: Phone module or file in chronos-console.
'use strict';
// `chronos phone`: keeps the engine running on an Android phone, checked and fixed in one go.
// Why it is needed: the engine runs under PM2 inside Termux. When Android closes Termux (swiped away, battery
// optimisation, low memory), PM2 and the engine die with it, and nothing brings them back until the phone reboots
// (and only with Termux:Boot). So:
//   1. engine running under PM2 (started if not)
//   2. a hook in ~/.bashrc: every time Termux opens, a stopped engine is started again (in the background, instantly)
//   3. Termux wake lock held (CPU stays on with the screen off)
//   4. Termux:Boot: starts the engine when the phone boots
//   5. battery: Termux set to "Unrestricted" (opens the Android screen; only you can flip it)
//   6. Termux:API: notifications on the phone
//   7. the engine is reaching your portal (heartbeat sent and accepted in the last few minutes)
// and, read (never changed) by lib/termuxcheck.cjs: the Termux:Boot app itself and the boot script's content
// and order (wake lock before PM2), PM2's saved list, crash loops, the battery setting read back, Android 12+'s phantom
// process killer, the vendor's own background killer and a Play Store build mixed with F-Droid plugins.
const fs = require('fs');
const path = require('path');
const os = require('os');
const TC = require('./termuxcheck.cjs');

const HOOK_START = '# >>> chronos: keep the engine running (written by chronos phone) >>>';
const HOOK_END = '# <<< chronos <<<';
const HOOK = `${HOOK_START}
if command -v pm2 >/dev/null 2>&1; then
  ( ( pm2 pid chronos-engine 2>/dev/null | grep -q '^[1-9]' || { termux-wake-lock 2>/dev/null; pm2 resurrect >/dev/null 2>&1; } ) >/dev/null 2>&1 & ) # silent: no job notice
fi
${HOOK_END}`;

/** the ~/.bashrc text with exactly one current hook (replaces an older one; everything else untouched) */
function withHook(text) {
  const t = text || '';
  const a = t.indexOf(HOOK_START), b = t.indexOf(HOOK_END);
  const rest = a >= 0 && b > a ? t.slice(0, a) + t.slice(b + HOOK_END.length).replace(/^\n/, '') : t;
  return (rest && !rest.endsWith('\n') ? rest + '\n' : rest) + HOOK + '\n';
}

/** the read-only 24/7 checks by id; null when there is no Termux reader (d.termux) */
function readDeep(d) { if (!d.termux) return null; try { return Object.fromEntries(TC.check(d.termux).map((c) => [c.id, c])); } catch (e) { return { error: e }; } }
const hint = (c) => `${c.detail ? c.detail + ': ' : ''}${c.where === 'adb' ? 'from a computer with USB debugging: ' : ''}${c.fix}`;

/**
 * d (injectable): service → { status(), install() }, run(cmd, args) → exit code, onPath(bin), home, state() → engine
 * state file or null, now, ask(question) → boolean, log(text), openBattery() → boolean,
 * termux: deps for lib/termuxcheck.cjs (realDeps gives the real ones; without it those checks are reported not run)
 * Returns checks: [{ name, ok, fixed, todo, manual }]   manual: Android does not let Termux read it: check by hand
 */
async function checkPhone(d) {
  const out = []; const add = (name, ok, extra = {}) => { const c = { name, ok, ...extra }; out.push(c); d.log(`  ${ok ? '✓' : c.todo ? '!' : '✗'} ${name}${c.fixed ? ' — ' + c.fixed : ''}${c.todo ? ' — ' + c.todo : ''}`); return c; };
  // one lib/termuxcheck.cjs result as a line here: met, missing (its fix) or not readable from Termux (check by hand)
  const addDeep = (deep, id, name) => {
    const c = deep && deep[id];
    if (!c) return null;
    if (c.ok === true) return add(name, true, c.detail ? { fixed: c.detail } : {});
    if (c.ok === false) return add(name, false, { todo: hint(c) });
    return add(name, false, { manual: true, todo: 'check by hand (Android does not let Termux read it): ' + hint(c) });
  };

  // 1. engine under PM2
  let s = d.service.status();
  if (!s.pm2) add('engine supervisor (PM2)', false, { todo: 'npm install -g pm2, then chronos phone again' });
  else if (s.status === 'online' && !s.foreign) add('engine running', true, { fixed: s.uptimeMs ? `up ${Math.round(s.uptimeMs / 60000)} min` : '' });
  else {
    const wasForeign = s.foreign ? s.why : null;
    const r = d.service.install();
    s = d.service.status();
    const nowOk = s.status === 'online' && !s.foreign;
    add('engine running', nowOk, nowOk ? { fixed: wasForeign ? 'PM2 was running another folder; this copy replaced it' : 'it was stopped; started it now' } : { todo: (r.steps || []).filter((x) => !x.ok).map((x) => x.msg).join('; ') || 'chronos service install' });
  }

  // 2. restart hook in ~/.bashrc
  const rc = path.join(d.home, '.bashrc');
  const before = fs.existsSync(rc) ? fs.readFileSync(rc, 'utf8') : '';
  const after = withHook(before);
  if (after !== before) { fs.writeFileSync(rc, after, { mode: 0o600 }); add('engine restarts whenever you open Termux', true, { fixed: 'added to ~/.bashrc' }); }
  else add('engine restarts whenever you open Termux', true);

  // 3. wake lock: taken only when termux-wake-lock exits 0 (it fails when Termux:API or the Termux service refuses)
  if (d.onPath('termux-wake-lock')) {
    const code = d.run('termux-wake-lock', []);
    if (code !== 0) add('wake lock held (runs with the screen off)', false, { todo: `termux-wake-lock exited ${code === null || code === undefined ? 'without a status' : code}: run termux-wake-lock in Termux and check the Termux notification says "wake lock held"` });
    else add('wake lock held (runs with the screen off)', true, { fixed: 'taken (termux-wake-lock exited 0)' });
  } else add('wake lock', false, { todo: 'only available inside Termux' });

  // 4. Termux:Boot
  if (s.boot) add('starts when the phone boots (Termux:Boot)', true);
  else if (s.bootAppReady) { d.service.install(); add('starts when the phone boots (Termux:Boot)', d.service.status().boot, { fixed: 'set up' }); }
  else add('starts when the phone boots', false, { todo: 'install Termux:Boot from F-Droid (same source as Termux), open it once, then chronos phone again' });

  // the read-only checks, after the fixes above (the boot script, the hook and the wake lock are in place by now)
  let deep = readDeep(d);
  if (!deep) add('phone 24/7 checks (boot script, saved list, crash loop, battery, phantom killer, install source)', false, { todo: 'not run: no Termux reader here (run chronos phone inside Termux)' });
  else if (deep.error) add('phone 24/7 checks', false, { todo: 'could not read the phone: ' + String(deep.error.message || deep.error).slice(0, 120) });
  else if (deep.termux && deep.termux.ok === false) { addDeep(deep, 'termux', 'phone 24/7 checks: running inside Termux'); deep = null; }
  if (deep && !deep.error) {
    addDeep(deep, 'boot-app', 'Termux:Boot app installed (the app, not just the folder)');
    addDeep(deep, 'boot-script', 'boot script takes the wake lock, then starts PM2');
    addDeep(deep, 'pm2-dump', 'engine saved in PM2\'s list (pm2 resurrect brings it back)');
    addDeep(deep, 'restarts', 'engine not crash-looping');
    const wl = deep['wake-lock']; // a readable dumpsys that shows no Termux wake lock overrides the exit code above
    if (wl && wl.ok === false) addDeep(deep, 'wake-lock', 'wake lock seen by Android');
  }

  // 5. battery optimisation (Android only lets you change it): never "done" until it is read back
  const batt = () => { const x = readDeep(d); return x && !x.error && x.battery ? x.battery : null; };
  const b0 = deep && !deep.error ? deep.battery : null;
  if (b0 && b0.ok === true) add('battery: Termux unrestricted', true, { fixed: 'read back: Termux is on Android\'s Doze allowlist' });
  else if (d.onPath('termux-wake-lock') && await d.ask('Open Android battery settings so you can set Termux to "Unrestricted" (Android otherwise closes it and the engine with it)?')) {
    const opened = d.openBattery();
    const b1 = opened ? batt() : null;
    if (b1 && b1.ok === true) add('battery: Termux unrestricted', true, { fixed: 'read back after the settings screen: Termux is on Android\'s Doze allowlist' });
    else add('battery: Android settings for Termux', false, opened ? { fixed: 'opened: choose Termux → Unrestricted (or "Don\'t optimise"); only you can switch it', todo: b1 && b1.ok === false ? 'read back: Termux is still optimised: Settings → Apps → Termux → Battery → Unrestricted' : 'Android does not let Termux read it back: check Settings → Apps → Termux → Battery says Unrestricted', manual: !(b1 && b1.ok === false) } : { todo: 'Settings → Apps → Termux → Battery → Unrestricted' });
  } else add('battery: Termux unrestricted', false, b0 && b0.ok === false ? { todo: 'read back: Termux is optimised: ' + b0.fix } : { todo: 'Settings → Apps → Termux → Battery → Unrestricted' });

  // 6. Termux:API for notifications
  add('phone notifications (Termux:API)', !!d.onPath('termux-notification'), d.onPath('termux-notification') ? {} : { todo: 'install the Termux:API app (F-Droid) and run: pkg install termux-api' });

  // 7. reaching the portal: the engine's own state shows a recent accepted send
  const st = d.state();
  const sy = st && st.sync;
  if (st && st.phase === 'blocked') add('engine reaching your portal', false, { todo: `the engine is blocked${st.blocked ? ': ' + st.blocked : ''}; a fresh heartbeat does not mean it is running — fix that, then chronos phone again` });
  else if (!st || !st.heartbeat || d.now - st.heartbeat > 120000) add('engine reaching your portal', false, { todo: 'the engine has not written its state in the last 2 minutes; give it a minute after starting, then chronos phone again' });
  else if (!sy || !sy.lastOk) add('engine reaching your portal', false, { todo: sy && sy.lastErr ? `last error: ${sy.lastErr}` : 'nothing sent yet; give it a minute' });
  else add('engine reaching your portal', d.now - sy.lastOk < 300000, d.now - sy.lastOk < 300000 ? { fixed: `last accepted ${Math.round((d.now - sy.lastOk) / 1000)} s ago${sy.rejected ? ` · ${sy.rejected} row(s) refused and set aside` : ''}` } : { todo: `last accepted ${Math.round((d.now - sy.lastOk) / 60000)} min ago${sy.lastErr ? ': ' + sy.lastErr : ''}` });

  // 8-10. what Android and the phone maker do to background apps, and how Termux was installed
  if (deep && !deep.error) {
    addDeep(deep, 'phantom', 'phantom process killer off (Android 12+)');
    addDeep(deep, 'vendor', deep.vendor && deep.vendor.ok === null ? deep.vendor.name : 'vendor background killer');
    addDeep(deep, 'apk-source', 'Termux, Termux:Boot and Termux:API from one source (F-Droid)');
  }
  return out;
}

function realDeps({ ask }) {
  const live = require('./live.cjs');
  const { onPath } = require('./notify.cjs');
  const { spawnSync } = require('child_process');
  return {
    service: require('./service.cjs'), onPath, home: os.homedir(), now: Date.now(), ask, log: (s) => process.stdout.write(s + '\n'),
    run: (cmd, args) => { const r = spawnSync(onPath(cmd) || cmd, args, { stdio: 'ignore', timeout: 15000 }); return r.status; },
    state: () => { try { return JSON.parse(fs.readFileSync(path.join(live.DATA, 'live', 'state.json'), 'utf8')); } catch (_) { return null; } },
    openBattery: () => { const am = onPath('am'); if (!am) return false; return spawnSync(am, ['start', '-a', 'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS'], { stdio: 'ignore', timeout: 15000 }).status === 0; },
    termux: require('./termuxcheck-real.cjs').realDeps(), // the real commands, read only
  };
}

module.exports = { checkPhone, withHook, realDeps, HOOK_START, HOOK_END };
