// PURPOSE: Termuxcheck fixtures module or file in chronos-console.
'use strict';
// Command outputs the check replays. Two kinds:
//   · the hand-written phones below, in the exact formats Android, PM2 and Termux print (written from those formats,
//     NOT captured on the owner's phones);
//   · test/fixtures/termux-recorded/*.json, written by `node lib/termuxcheck-real.cjs --record <name>.json` on a real phone: the test suite
//     replays every one it finds, so the owner's own outputs become fixtures with no code change.
const fs = require('fs');
const path = require('path');

const HOME = '/data/data/com.termux/files/home';
const PREFIX = '/data/data/com.termux/files/usr';
const HOOK = '# >>> chronos: keep the engine running (written by chronos phone) >>>\nif command -v pm2 ...\n# <<< chronos <<<\n';
const DENY_DUMP = (svc) => `Permission Denial: can't dump ${svc} from from pid=23811, uid=10234 due to missing android.permission.DUMP permission`;
const jlist = (status, restarts = 3) => `\u001b[32m[PM2]\u001b[39m Spawning PM2 daemon\n${JSON.stringify([{ pid: status === 'online' ? 24112 : 0, name: 'chronos-engine', pm_id: 0, monit: { memory: 141557760, cpu: 12 }, pm2_env: { status, restart_time: restarts, pm_uptime: 1764200000000, unstable_restarts: 0 } }])}`;
const BOOT_GOOD = '#!/data/data/com.termux/files/usr/bin/sh\n# written by chronos service install: start the engine when the phone boots\ntermux-wake-lock\npm2 resurrect\n';

/** a phone: { env, cmds: { 'cmd args': { code, stdout } }, files: { path: text }, dirs: { path: [names] }, modes: { path: mode } } */
const PHONES = {
  // Android 13 Samsung, F-Droid builds, everything set up; dumpsys denied as it is from an app
  a13_samsung_good: {
    env: { TERMUX_VERSION: '0.118.1', PREFIX, HOME, TERMUX_APP__APK_RELEASE: 'F_DROID' },
    cmds: {
      'pm2 jlist': { code: 0, stdout: jlist('online', 4) },
      'pm list packages com.termux.boot': { code: 0, stdout: 'package:com.termux.boot\n' },
      'pm list packages com.termux.api': { code: 0, stdout: 'package:com.termux.api\n' },
      'sh -c command -v termux-wake-lock': { code: 0, stdout: `${PREFIX}/bin/termux-wake-lock\n` },
      'sh -c command -v termux-notification': { code: 0, stdout: `${PREFIX}/bin/termux-notification\n` },
      'dumpsys power': { code: 0, stdout: DENY_DUMP('power') },
      'dumpsys deviceidle whitelist': { code: 0, stdout: DENY_DUMP('DeviceIdleController') },
      'getprop ro.build.version.sdk': { code: 0, stdout: '33\n' },
      'getprop ro.product.manufacturer': { code: 0, stdout: 'samsung\n' },
      'settings get global settings_enable_monitor_phantom_procs': { code: 0, stdout: 'false\n' },
    },
    files: { [`${HOME}/.pm2/dump.pm2`]: JSON.stringify([{ name: 'chronos-engine' }]), [`${HOME}/.termux/boot/chronos-engine`]: BOOT_GOOD, [`${HOME}/.bashrc`]: 'alias ll="ls -l"\n' + HOOK },
    dirs: { [`${HOME}/.termux/boot`]: ['chronos-engine'] },
    modes: { [`${HOME}/.termux/boot/chronos-engine`]: 0o100700 },
    expect: { termux: true, 'apk-source': true, pm2: true, engine: true, restarts: true, 'pm2-dump': true, 'boot-app': true, 'boot-script': true, 'bashrc-hook': true, 'wake-lock': null, battery: null, phantom: true, vendor: null, 'termux-api': true },
  },
  // Android 12 Xiaomi, Play build, engine stopped and crash-looping, nothing saved, no boot app, killer at default
  a12_xiaomi_bad: {
    env: { TERMUX_VERSION: '0.120', PREFIX, HOME, TERMUX_APP__APK_RELEASE: 'GOOGLE_PLAY_STORE' },
    cmds: {
      'pm2 jlist': { code: 0, stdout: jlist('errored', 120) },
      'pm list packages com.termux.boot': { code: 0, stdout: '' },
      'pm list packages com.termux.api': { code: 0, stdout: '' },
      'sh -c command -v termux-wake-lock': { code: 0, stdout: `${PREFIX}/bin/termux-wake-lock\n` },
      'sh -c command -v termux-notification': { code: 1, stdout: '' },
      'dumpsys power': { code: 0, stdout: DENY_DUMP('power') },
      'dumpsys deviceidle whitelist': { code: 0, stdout: DENY_DUMP('DeviceIdleController') },
      'getprop ro.build.version.sdk': { code: 0, stdout: '31\n' },
      'getprop ro.product.manufacturer': { code: 0, stdout: 'Xiaomi\n' },
      'device_config get activity_manager max_phantom_processes': { code: 0, stdout: '32\n' },
    },
    files: { [`${HOME}/.bashrc`]: 'alias ll="ls -l"\n' },
    dirs: {},
    modes: {},
    expect: { termux: true, 'apk-source': false, pm2: true, engine: false, restarts: false, 'pm2-dump': false, 'boot-app': false, 'boot-script': false, 'bashrc-hook': false, 'wake-lock': null, battery: null, phantom: false, vendor: null, 'termux-api': false },
  },
  // Android 14 Pixel, no TERMUX_APK_RELEASE, boot script starts PM2 before the wake lock, PM2 missing
  a14_pixel_mixed: {
    env: { TERMUX_VERSION: '0.117', PREFIX, HOME },
    cmds: {
      'pm2 jlist': { code: 127, stdout: '', stderr: 'sh: pm2: command not found' },
      'pm list packages com.termux.boot': { code: 0, stdout: 'package:com.termux.boot\n' },
      'pm list packages com.termux.api': { code: 0, stdout: 'package:com.termux.api\n' },
      'sh -c command -v termux-wake-lock': { code: 0, stdout: `${PREFIX}/bin/termux-wake-lock\n` },
      'sh -c command -v termux-notification': { code: 0, stdout: `${PREFIX}/bin/termux-notification\n` },
      'dumpsys power': { code: 0, stdout: DENY_DUMP('power') },
      'dumpsys deviceidle whitelist': { code: 0, stdout: DENY_DUMP('DeviceIdleController') },
      'getprop ro.build.version.sdk': { code: 0, stdout: '34\n' },
      'getprop ro.product.manufacturer': { code: 0, stdout: 'Google\n' },
      'settings get global settings_enable_monitor_phantom_procs': { code: 0, stdout: 'null\n' },
    },
    files: { [`${HOME}/.termux/boot/start`]: '#!/data/data/com.termux/files/usr/bin/sh\npm2 resurrect\ntermux-wake-lock\n', [`${HOME}/.bashrc`]: HOOK },
    dirs: { [`${HOME}/.termux/boot`]: ['start'] },
    modes: { [`${HOME}/.termux/boot/start`]: 0o100700 },
    expect: { termux: true, 'apk-source': null, pm2: false, 'pm2-dump': false, 'boot-app': true, 'boot-script': false, 'bashrc-hook': true, 'wake-lock': null, battery: null, phantom: null, vendor: true, 'termux-api': true },
  },
  // same Android 13 phone with the outputs adb-level access gives (root / Shizuku): allowlist and wake lock readable
  a13_readable: {
    env: { TERMUX_VERSION: '0.118.1', PREFIX, HOME, TERMUX_APK_RELEASE: 'F_DROID' },
    cmds: {
      'pm2 jlist': { code: 0, stdout: jlist('online', 0) },
      'pm list packages com.termux.boot': { code: 0, stdout: 'package:com.termux.boot\n' },
      'pm list packages com.termux.api': { code: 1, stdout: '', stderr: 'cmd: Failure calling service package' },
      'sh -c command -v termux-wake-lock': { code: 0, stdout: `${PREFIX}/bin/termux-wake-lock\n` },
      'sh -c command -v termux-notification': { code: 0, stdout: `${PREFIX}/bin/termux-notification\n` },
      'dumpsys power': { code: 0, stdout: "POWER MANAGER (dumpsys power)\nWake Locks: size=1\n  PARTIAL_WAKE_LOCK              'TermuxService::WakeLock' ACQ=-2h3m (uid=10234 pid=8123)\n" },
      'dumpsys deviceidle whitelist': { code: 0, stdout: 'system-excidle,com.android.phone,1001\nsystem,com.google.android.gms,10146\nuser,com.termux,10234\n' },
      'getprop ro.build.version.sdk': { code: 0, stdout: '33\n' },
      'getprop ro.product.manufacturer': { code: 0, stdout: 'motorola\n' },
      'settings get global settings_enable_monitor_phantom_procs': { code: 0, stdout: 'true\n' },
    },
    files: { [`${HOME}/.pm2/dump.pm2`]: JSON.stringify([{ name: 'other' }]), [`${HOME}/.termux/boot/chronos-engine`]: BOOT_GOOD, [`${HOME}/.bashrc`]: HOOK },
    dirs: { [`${HOME}/.termux/boot`]: ['chronos-engine'] },
    modes: { [`${HOME}/.termux/boot/chronos-engine`]: 0o100600 },
    expect: { termux: true, 'apk-source': true, pm2: true, engine: true, restarts: true, 'pm2-dump': false, 'boot-app': true, 'boot-script': false, 'bashrc-hook': true, 'wake-lock': true, battery: true, phantom: false, vendor: true, 'termux-api': null },
  },
  // the laptop: not Termux, a single failed check
  laptop: { env: { HOME: '/home/owner', PATH: '/usr/bin' }, cmds: {}, files: {}, dirs: {}, modes: {}, expect: { termux: false } },
};

/** deps for check() from a phone record (missing command → exit 127, missing file → throws ENOENT) */
function depsFrom(p) {
  const enoent = (f) => Object.assign(new Error(`ENOENT: ${f}`), { code: 'ENOENT' });
  return {
    env: p.env, home: p.env.HOME,
    run: (cmd, args) => p.cmds[[cmd, ...args].join(' ')] || { code: 127, stdout: '', stderr: `${cmd}: not found` },
    readFile: (f) => { if (p.files[f] === undefined) throw enoent(f); return p.files[f]; },
    listDir: (dir) => { if (!p.dirs[dir]) throw enoent(dir); return p.dirs[dir]; },
    mode: (f) => { if (p.modes[f] === undefined) throw enoent(f); return p.modes[f]; },
  };
}

/** every test/fixtures/termux-recorded/*.json the owner captured with lib/termuxcheck-real.cjs --record */
function recorded(dir = path.join(__dirname, 'fixtures', 'termux-recorded')) {
  let names = []; try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (_) { return []; }
  return names.map((f) => ({ name: f, phone: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) }));
}

module.exports = { PHONES, depsFrom, recorded, HOME };
