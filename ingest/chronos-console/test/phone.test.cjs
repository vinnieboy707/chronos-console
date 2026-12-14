'use strict';
// chronos phone and the phone section of chronos doctor. Every termux-* call is bounded and kills its whole process
// group (proved with a real script whose child would otherwise be orphaned); two notification timeouts in a row pause
// phone notifications for 30 min while the webhook keeps carrying alerts; the Termux:API app is detected without
// calling a command that would hang; a running engine is never restarted to write the boot script; the boot script,
// the watchdog and the Termux-open hook start a stopped engine (run here for real against a stand-in pm2) and all
// three leave an engine stopped on purpose alone; a laptop gets PM2 and the portal checked only.
// Stand-ins: fakeTermuxBins (termux-* commands, pm, getprop, pm2) and fakePhone (the injected phone around them):
// test/counterparts.json maps them to the verify-real checks termux-api-app, phone-notify, phone-watchdog, phone-termux.
// HOME and the data folder point at a temporary folder: nothing here writes into your real home.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-phone-'));
process.env.HOME = path.join(TMP, 'home'); fs.mkdirSync(process.env.HOME, { recursive: true });
process.env.CHRONOS_DATA_DIR = path.join(TMP, 'data');
delete process.env.PREFIX; delete process.env.PM2_HOME;
for (const k of ['TERMUX_VERSION', 'TERMUX_APK_RELEASE', 'TERMUX_API_VERSION']) delete process.env[k];
assert.strictEqual(os.homedir(), process.env.HOME, 'the tests use a temporary home');

const N = require('../lib/notify.cjs');
const SV = require('../lib/service.cjs');
const PH = require('../lib/phone.cjs');
const SYS = require('../lib/system.cjs');
const V = require('../lib/voice.cjs');
const ROOT = path.join(__dirname, '..');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
const waitFor = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise((r) => { setTimeout(r, 50); }); } return f(); };

/** stand-in termux-* commands (and pm, getprop, device_config, settings, pm2): each logs its call; "hang" ones never answer */
function fakeTermuxBins(dir, { hang = [], answers = {} } = {}) {
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin, { recursive: true });
  const logf = path.join(dir, 'calls.log');
  const def = {
    'termux-battery-status': 'echo \'{"percentage":81,"status":"DISCHARGING"}\'',
    'termux-notification': ':', 'termux-wake-lock': ':', 'termux-clipboard-set': ':', 'termux-tts-engines': 'echo "[]"',
    'termux-job-scheduler': 'case "$*" in *--pending*) [ -f "$FAKE_DIR/job" ] && echo "Pending Job 4242: $(cat "$FAKE_DIR/job") (periodic: 900000ms) (persisted)";; *--script*) echo "$*" | sed "s/.*--script //" > "$FAKE_DIR/job";; esac',
    pm: 'echo "package:/data/app/com.termux.boot/base.apk"',
    getprop: 'case "$1" in ro.build.version.release) echo 14;; ro.build.version.sdk) echo 34;; *) echo "";; esac',
    settings: 'echo null', device_config: 'exit 255',
    pm2: 'case "$1" in pid) cat "$FAKE_DIR/pm2pid" 2>/dev/null || echo 0;; jlist) echo "[]";; resurrect|start) echo 4321 > "$FAKE_DIR/pm2pid";; esac',
    am: ':',
  };
  for (const [name, body] of Object.entries({ ...def, ...answers })) {
    const run = hang.includes(name) ? 'sleep 60 & wait' : body; // a hung child, like termux-api waiting for the app
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${logf}"\n${run}\n`, { mode: 0o755 });
  }
  return { bin, calls: () => (fs.existsSync(logf) ? fs.readFileSync(logf, 'utf8').trim().split('\n').filter(Boolean) : []), dir };
}

/** stand-in phone: the injected deps of lib/phone.cjs around the fake bins and a real lib/service.cjs for its scripts */
function fakePhone({ env = { TERMUX_VERSION: '0.118.3', TERMUX_APK_RELEASE: 'F_DROID', TERMUX_API_VERSION: '0.53.0', SHELL: '/data/data/com.termux/files/usr/bin/bash' }, svc = {}, bins = {}, ask = false, state = null, now = 1e12, tmo } = {}) {
  const dir = fs.mkdtempSync(path.join(TMP, 'phone-')); const fb = fakeTermuxBins(dir, bins);
  const home = process.env.HOME;
  process.env.PATH = fb.bin + path.delimiter + process.env.PATH.split(path.delimiter).filter((p) => !p.startsWith(TMP)).join(path.delimiter);
  process.env.FAKE_DIR = dir;
  const svcCalls = []; let st = { pm2: true, pm2Slow: false, installed: true, status: 'online', uptimeMs: 600000, stopped: false, ...svc };
  const service = {
    ...SV,
    status: () => ({ ...SV.status(), ...st }),
    install: () => { svcCalls.push('install'); st = { ...st, status: 'online' }; return { steps: [] }; },
    control: (c) => { svcCalls.push(c); st = { ...st, status: 'online' }; return c; },
  };
  const d = {
    service, env, home, now, log: () => {}, ask: () => Promise.resolve(ask), state: () => state, openBattery: () => Promise.resolve(true),
    onPath: (b) => N.onPath(b), run: (b, a, o = {}) => N.runBounded(N.onPath(b) || b, a, { ...o, timeoutMs: tmo || o.timeoutMs }),
    nodeVersion: process.versions.node, execPath: process.execPath, tmpdir: TMP,
  };
  return { d, fb, svcCalls };
}
const by = (cs, n) => cs.find((c) => c.name.startsWith(n));
const reset = () => { for (const p of [path.join(process.env.HOME, '.termux'), path.join(process.env.HOME, '.chronos'), path.join(process.env.HOME, '.bashrc'), path.join(process.env.HOME, '.zshrc'), path.join(process.env.HOME, '.bash_profile')]) fs.rmSync(p, { recursive: true, force: true }); };

test('runBounded: a timeout kills the whole process group; the old single-process kill left the child orphaned', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'orphan-'));
  const script = path.join(dir, 'wrapper.sh'); // a shell wrapper whose child hangs (like termux-notification → termux-api)
  fs.writeFileSync(script, '#!/bin/sh\nsleep 30 >/dev/null 2>&1 &\necho $! > "$1"\nwait\n', { mode: 0o755 });
  // the old way: kill the command at its deadline → the wrapper dies, its sleeping child lives on (an orphan)
  const oldPid = path.join(dir, 'old.pid');
  await new Promise((res) => { const c = spawn(script, [oldPid], { stdio: 'ignore', timeout: 400 }); c.on('exit', res); });
  await waitFor(() => fs.existsSync(oldPid));
  const orphan = Number(fs.readFileSync(oldPid, 'utf8'));
  assert.ok(alive(orphan), 'the old kill left the hung child running: the phantom process pile-up');
  process.kill(orphan, 'SIGKILL');
  // the fix: its own process group, the group killed at the deadline
  const newPid = path.join(dir, 'new.pid');
  const r = await N.runBounded(script, [newPid], { timeoutMs: 400 });
  assert.strictEqual(r.timedOut, true);
  const child = Number(fs.readFileSync(newPid, 'utf8'));
  assert.ok(await waitFor(() => !alive(child), 2000), 'the hung child is killed with its wrapper');
  // a grandchild holding the output pipe open cannot make it wait past the deadline
  const holder = path.join(dir, 'holder.sh'); fs.writeFileSync(holder, '#!/bin/sh\necho hi\nsleep 30\n', { mode: 0o755 });
  const t0 = Date.now(); const h = await N.runBounded(holder, [], { timeoutMs: 300 });
  assert.ok(Date.now() - t0 < 2000 && h.timedOut && h.stdout === 'hi\n');
  // ordinary answers, the output cap, a missing command
  const ok = await N.runBounded('sh', ['-c', 'printf 0123456789; exit 3'], { timeoutMs: 5000, maxOut: 4 });
  assert.deepStrictEqual([ok.code, ok.stdout, ok.timedOut], [3, '0123', false]);
  assert.match(String((await N.runBounded(path.join(dir, 'nope'), [], { timeoutMs: 1000 })).error), /ENOENT/);
});

test('notifications: two timeouts in a row rest the phone for 30 min; the webhook keeps carrying alerts; the log says why', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'notif-')); const fb = fakeTermuxBins(dir, { hang: ['termux-notification'] });
  let t = 1e12; const clock = () => t;
  const run = (b, a, o) => N.runBounded(b, a, { ...o, timeoutMs: 300 });
  const n = N.createNotifier({ webhook: 'http://127.0.0.1:9/hook', dataDir: dir, perIdMs: 0, termuxBin: path.join(fb.bin, 'termux-notification'), run, now: clock });
  assert.deepStrictEqual((await n.send({ id: 'a', title: 't', text: 'x' })).via.sort(), ['termux:timeout', 'webhook:fail']);
  assert.ok(!(await n.send({ id: 'b', title: 't', text: 'x' })).via.includes('termux:paused'));
  const called = fb.calls().length;
  const r3 = await n.send({ id: 'c', title: 't', text: 'x' });
  assert.ok(r3.via.includes('termux:paused') && r3.via.includes('webhook:fail'), 'paused on the phone, the webhook still tried');
  assert.strictEqual(fb.calls().length, called, 'no termux-notification while paused');
  assert.strictEqual((await n.status({ title: 's', text: 'x' })).via[0], 'termux:paused');
  const log = fs.readFileSync(path.join(dir, 'notifications.log'), 'utf8');
  assert.match(log, /PAUSE phone notifications for 30 min: termux-notification gave no answer in 8 s twice in a row[\s\S]*webhook/);
  t += N.API_PAUSE_MS + 1;
  await n.send({ id: 'd', title: 't', text: 'x' });
  assert.strictEqual(fb.calls().length, called + 1, 'tried again after 30 min');
  // an answer between two timeouts resets the count
  const fb2 = fakeTermuxBins(fs.mkdtempSync(path.join(TMP, 'notif2-')));
  let slow = true; const flaky = (b, a, o) => (slow ? Promise.resolve({ timedOut: true }) : N.runBounded(b, a, o));
  const m = N.createNotifier({ dataDir: dir, perIdMs: 0, termuxBin: path.join(fb2.bin, 'termux-notification'), run: (b, a, o) => flaky(b, a, o), now: clock });
  await m.send({ id: 'e', title: 't', text: 'x' }); slow = false; await m.send({ id: 'f', title: 't', text: 'x' }); slow = true;
  assert.deepStrictEqual((await m.send({ id: 'g', title: 't', text: 'x' })).via, ['termux:timeout']);
  assert.strictEqual(m.api.pausedUntil, 0);
});

test('the Termux:API app: read from TERMUX_API_VERSION and asked once (8 s); without it nothing hangs and the fix is named', async () => {
  const p = fakePhone(); assert.strictEqual((await PH.termuxApi(p.d)).ok, true);
  assert.ok(p.fb.calls().some((c) => c.startsWith('termux-battery-status')));
  const none = fakePhone({ env: { TERMUX_VERSION: '0.118.3', TERMUX_APK_RELEASE: 'F_DROID' } });
  const a = await PH.termuxApi(none.d);
  assert.deepStrictEqual([a.ok, a.called, a.state], [false, false, 'no app']);
  assert.match(a.fix, /install the Termux:API app from F-Droid/);
  assert.strictEqual(none.fb.calls().length, 0, 'not called: it would wait forever');
  const hung = fakePhone({ bins: { hang: ['termux-battery-status'] }, tmo: 300 });
  const h = await PH.termuxApi(hung.d);
  assert.deepStrictEqual([h.ok, h.state], [false, 'no answer']); assert.match(h.fix, /open the Termux:API app once/);
  const old = fakePhone({ env: { TERMUX_VERSION: '0.101' }, bins: { hang: ['termux-battery-status'] }, tmo: 300 });
  assert.strictEqual((await PH.termuxApi(old.d)).state, 'no answer', 'an old Termux sets no variable: asked, bounded');
});

test('chronos phone on a phone: a running engine is not restarted; boot script and watchdog written, the job scheduled', async () => {
  reset(); fs.mkdirSync(path.join(process.env.HOME, '.termux', 'boot'), { recursive: true });
  fs.writeFileSync(path.join(process.env.HOME, '.bashrc'), 'alias ll="ls -l"\n');
  const p = fakePhone({ state: { heartbeat: 1e12 - 5000, sync: { lastOk: 1e12 - 30000, rejected: 2 } } });
  const cs = await PH.checkPhone(p.d);
  assert.deepStrictEqual(p.svcCalls, [], 'no install, start, delete or restart of a running engine');
  assert.ok(!p.fb.calls().some((c) => /^pm2 (delete|start|restart|stop)/.test(c)));
  assert.ok(by(cs, 'engine running').ok);
  assert.ok(by(cs, 'starts when the phone boots').ok);
  assert.strictEqual(SV.bootState(), 'on');
  const boot = fs.readFileSync(SV.BOOT_FILE(), 'utf8');
  assert.ok(fs.statSync(SV.BOOT_FILE()).mode & 0o100, 'executable');
  for (const want of [/termux-wake-lock/, /pm2'? resurrect/, /engine\.stopped/, /B 120 /, /--job-id' '4242'/]) assert.match(boot, want);
  assert.ok(boot.includes(N.onPath('pm2')), 'absolute pm2 path');
  execFileSync('sh', ['-n', SV.BOOT_FILE()]);
  const wd = SV.WATCHDOG_FILE();
  assert.strictEqual(fs.statSync(wd).mode & 0o777, 0o755);
  const job = p.fb.calls().find((c) => c.startsWith('termux-job-scheduler --job-id'));
  assert.strictEqual(job, `termux-job-scheduler --job-id 4242 --period-ms 900000 --persisted true --network any --battery-not-low false --script ${wd}`);
  assert.ok(by(cs, 'watchdog every 15 min').ok);
  assert.match(by(cs, 'engine reaching your portal').fixed, /30 s ago · 2 row\(s\) refused/);
  // the read-only list afterwards: every item fixed above is ok, and the list changes nothing
  const before = fs.readFileSync(SV.BOOT_FILE(), 'utf8') + fs.readFileSync(path.join(process.env.HOME, '.bashrc'), 'utf8');
  const calls = p.fb.calls().length;
  const items = await PH.phoneDoctor(p.d);
  for (const n of ['Termux install source', 'Termux:API app', 'Termux:Boot app', 'boot script', 'watchdog job', 'restart when Termux opens', 'PM2', 'PM2 socket path', 'Node.js']) assert.strictEqual(items.find((x) => x.name.startsWith(n)).state, 'ok', n);
  for (const x of items) if (x.state !== 'ok') assert.ok(x.fix, `${x.name} names its fix`);
  assert.strictEqual(fs.readFileSync(SV.BOOT_FILE(), 'utf8') + fs.readFileSync(path.join(process.env.HOME, '.bashrc'), 'utf8'), before, 'read-only');
  assert.ok(!p.fb.calls().slice(calls).some((c) => /--script|wake-lock|pm2 (resurrect|start)/.test(c)), 'the list schedules and starts nothing');
  // an older boot script is "off" until rewritten; a non-executable one too
  fs.writeFileSync(SV.BOOT_FILE(), '#!/bin/sh\ntermux-wake-lock\npm2 resurrect\n');
  assert.strictEqual(SV.bootState(), 'stale'); assert.strictEqual(SV.status().boot, false);
  await PH.checkPhone(p.d); fs.chmodSync(SV.BOOT_FILE(), 0o600);
  assert.strictEqual(SV.bootState(), 'not executable');
});

test('a stopped engine is started without reinstalling; one stopped on purpose, or a slow PM2, is left alone', async () => {
  reset();
  const s = fakePhone({ svc: { status: 'stopped' } }); const cs = await PH.checkPhone(s.d);
  assert.deepStrictEqual(s.svcCalls, ['start']); assert.strictEqual(by(cs, 'engine running').fixed, 'it was stopped; started it now');
  const fresh = fakePhone({ svc: { status: null, installed: false } }); await PH.checkPhone(fresh.d);
  assert.deepStrictEqual(fresh.svcCalls, ['install']);
  const kept = fakePhone({ svc: { status: 'stopped', stopped: true } }); const k = await PH.checkPhone(kept.d);
  assert.deepStrictEqual(kept.svcCalls, []); assert.match(by(k, 'engine running').todo, /stopped on purpose[\s\S]*chronos service start/);
  const slow = fakePhone({ svc: { status: null, installed: false, pm2Slow: true } }); const sl = await PH.checkPhone(slow.d);
  assert.deepStrictEqual(slow.svcCalls, []); assert.match(by(sl, 'engine running').todo, /PM2 is slow: pm2 jlist gave no answer in 15 s/);
  const none = await PH.checkPhone(fakePhone({ svc: { pm2: false } }).d);
  assert.match(by(none, 'engine supervisor').todo, /npm install -g pm2/);
});

test('without the Termux:API app or Termux:Boot: no termux-* call that would hang, and each fix is named', async () => {
  reset();
  const p = fakePhone({ env: { TERMUX_VERSION: '0.118.3', TERMUX_APK_RELEASE: 'F_DROID', SHELL: 'bash' }, bins: { answers: { pm: 'exit 1' } } });
  const cs = await PH.checkPhone(p.d);
  assert.ok(!p.fb.calls().some((c) => /^termux-(battery-status|job-scheduler|notification)/.test(c)), 'nothing that needs the app was called');
  assert.match(by(cs, 'Termux:API app').todo, /install the Termux:API app from F-Droid/);
  assert.match(by(cs, 'watchdog every 15 min').todo, /needs the Termux:API app/);
  assert.match(by(cs, 'phone notifications').todo, /Termux:API/);
  assert.match(by(cs, 'starts when the phone boots').todo, /Termux:Boot from F-Droid/);
  assert.ok(!fs.existsSync(SV.BOOT_DIR()), 'no boot folder made without Termux:Boot');
  assert.strictEqual(by(cs, 'battery').ok, false);
  const opened = await PH.checkPhone(fakePhone({ ask: true }).d);
  assert.match(by(opened, 'battery').fixed, /only you can switch it/);
});

test('the boot script and the watchdog really start a stopped engine; both, and the Termux hook, leave a stopped-on-purpose one', async () => {
  reset(); fs.mkdirSync(SV.BOOT_DIR(), { recursive: true });
  const p = fakePhone(); const pid = path.join(p.fb.dir, 'pm2pid');
  SV.writeBoot(); SV.writeWatchdog(); fs.mkdirSync(path.dirname(SV.CONF), { recursive: true });
  execFileSync(SV.BOOT_FILE(), { env: process.env, timeout: 20000 });
  assert.ok(p.fb.calls().includes('termux-wake-lock '));
  assert.ok(p.fb.calls().some((c) => c.startsWith('termux-job-scheduler --job-id 4242')), 'the boot script re-schedules the watchdog');
  assert.ok(p.fb.calls().includes('pm2 resurrect'), 'no config yet: falls back to pm2 resurrect');
  fs.rmSync(pid); fs.writeFileSync(SV.CONF, 'module.exports = {};\n');
  execFileSync(SV.BOOT_FILE(), { env: process.env, timeout: 20000 });
  assert.ok(p.fb.calls().includes(`pm2 start ${SV.CONF}`), 'with a config: started from it');
  // watchdog: engine down → pm2 resurrect, logged; engine up → nothing; lock held → skipped
  fs.rmSync(pid); const n0 = p.fb.calls().length;
  execFileSync(SV.WATCHDOG_FILE(), { env: process.env, timeout: 20000 });
  assert.ok(p.fb.calls().slice(n0).includes('pm2 resurrect'));
  const wlog = () => fs.readFileSync(SV.WATCHDOG_LOG(), 'utf8');
  assert.match(wlog(), /engine not running: pm2 resurrect[\s\S]*engine running again/);
  const n1 = p.fb.calls().length; execFileSync(SV.WATCHDOG_FILE(), { env: process.env, timeout: 20000 });
  assert.deepStrictEqual(p.fb.calls().slice(n1), ['pm2 pid chronos-engine'], 'running: only asked');
  fs.mkdirSync(SV.WATCHDOG_LOG() + '.lock'); fs.rmSync(pid);
  const n2 = p.fb.calls().length; execFileSync(SV.WATCHDOG_FILE(), { env: process.env, timeout: 20000 });
  assert.deepStrictEqual(p.fb.calls().slice(n2), [], 'another run holds the lock: skipped'); assert.match(wlog(), /another watchdog run is active: skipped/);
  fs.rmSync(SV.WATCHDOG_LOG() + '.lock', { recursive: true });
  // stopped on purpose: the watchdog, the boot script and the hook all leave it stopped
  SV.markStopped(true); assert.ok(SV.stopped());
  const n3 = p.fb.calls().length;
  execFileSync(SV.WATCHDOG_FILE(), { env: process.env, timeout: 20000 });
  execFileSync(SV.BOOT_FILE(), { env: process.env, timeout: 20000 });
  const hook = path.join(p.fb.dir, 'hook.sh'); fs.writeFileSync(hook, PH.HOOK + '\n');
  execFileSync('sh', [hook], { env: process.env, timeout: 20000 });
  await new Promise((r) => { setTimeout(r, 400); });
  assert.ok(!p.fb.calls().slice(n3).some((c) => /^pm2 (resurrect|start)/.test(c)), 'nothing started it');
  assert.match(wlog(), /stopped on purpose \(chronos service stop\): left stopped/);
  SV.markStopped(false);
  execFileSync('sh', [hook], { env: process.env, timeout: 20000 });
  assert.ok(await waitFor(() => p.fb.calls().slice(n3).includes('pm2 resurrect')), 'without the marker the hook starts it');
});

test('chronos service stop leaves the marker; start, restart and install clear it', () => {
  reset(); const p = fakePhone();
  assert.match(SV.control('stop'), /stays stopped/); assert.ok(SV.stopped());
  assert.ok(p.fb.calls().includes('pm2 stop chronos-engine'));
  SV.control('start'); assert.ok(!SV.stopped());
  SV.control('stop'); SV.control('restart'); assert.ok(!SV.stopped());
  SV.control('stop'); const r = SV.install({ envFile: path.join(TMP, 'none.env') }); assert.ok(r.ok); assert.ok(!SV.stopped());
  assert.strictEqual(SV.status().stopped, false);
});

test('the Termux-open hook: written once, updated in place, the rest kept, valid shell; zsh, fish and ~/.bash_profile', async () => {
  reset(); const rc = path.join(process.env.HOME, '.bashrc'); fs.writeFileSync(rc, 'alias ll="ls -l"\n');
  const p = fakePhone(); await PH.checkPhone(p.d); await PH.checkPhone(p.d);
  const text = fs.readFileSync(rc, 'utf8');
  assert.strictEqual(text.split(PH.HOOK_START).length - 1, 1, 'exactly one hook');
  assert.ok(text.startsWith('alias ll="ls -l"\n'), 'your own lines untouched');
  const old = `x=1\n${PH.HOOK_START}\nold stuff\n${PH.HOOK_END}\ny=2\n`;
  assert.strictEqual(PH.withHook(old), 'x=1\ny=2\n' + PH.withHook('').trimStart());
  execFileSync('sh', ['-n', rc]);
  reset();
  const z = fakePhone({ env: { TERMUX_VERSION: '0.118.3', TERMUX_APK_RELEASE: 'F_DROID', TERMUX_API_VERSION: '1', SHELL: '/usr/bin/zsh' } }); const zc = await PH.checkPhone(z.d);
  assert.ok(fs.readFileSync(path.join(process.env.HOME, '.zshrc'), 'utf8').includes(PH.HOOK_START), 'zsh: in ~/.zshrc');
  assert.match(by(zc, 'engine restarts whenever').fixed, /~\/\.bashrc, ~\/\.zshrc/);
  reset(); fs.writeFileSync(path.join(process.env.HOME, '.bash_profile'), 'export EDITOR=vi\n');
  const b = await PH.checkPhone(fakePhone().d);
  assert.ok(by(b, 'restart hook reached at login').todo.includes(PH.BASH_PROFILE_FIX));
  fs.writeFileSync(path.join(process.env.HOME, '.bash_profile'), '[ -f ~/.bashrc ] && . ~/.bashrc\n');
  assert.ok(!by(await PH.checkPhone(fakePhone().d), 'restart hook reached at login'), 'sources it: fine');
  reset();
  const f = await PH.checkPhone(fakePhone({ env: { TERMUX_VERSION: '0.118.3', TERMUX_APK_RELEASE: 'F_DROID', TERMUX_API_VERSION: '1', SHELL: '/usr/bin/fish' } }).d);
  assert.match(by(f, 'restart hook in fish').todo, /fish, which never reads ~\/\.bashrc[\s\S]*config\.fish/);
});

test('a laptop: only PM2 and the portal are checked; nothing phone-only is written or called', async () => {
  reset();
  const p = fakePhone({ env: { SHELL: '/bin/bash' }, svc: { status: 'stopped' } });
  const cs = await PH.checkPhone(p.d);
  assert.deepStrictEqual(cs.map((c) => c.name), ['engine running', 'engine reaching your portal']);
  assert.match(by(cs, 'engine running').todo, /chronos service start/); assert.deepStrictEqual(p.svcCalls, [], 'only checked');
  assert.deepStrictEqual(p.fb.calls().filter((c) => c !== 'pm2 jlist'), [], 'PM2 asked, nothing else');
  for (const f of ['.bashrc', '.termux', '.chronos']) assert.ok(!fs.existsSync(path.join(process.env.HOME, f)), f);
  assert.deepStrictEqual(await PH.phoneDoctor(p.d), []);
});

test('Android\'s phantom process killer: version read (bounded), the fix for 12, 12L/13 and 14+, "unknown" when unreadable', async () => {
  const at = (rel, sdk, answers = {}) => Promise.resolve(PH.phantom(fakePhone({ bins: { answers: { getprop: `case "$1" in ro.build.version.release) echo ${rel};; ro.build.version.sdk) echo ${sdk};; persist.*) echo "${answers.prop || ''}";; esac`, ...(answers.bins || {}) } } }).d));
  const a12 = await at('12', 31); assert.strictEqual(a12.state, 'unknown'); assert.match(a12.fix, /device_config put activity_manager max_phantom_processes 2147483647/);
  assert.strictEqual((await at('12', 31, { bins: { device_config: 'echo null' } })).state, 'todo');
  assert.strictEqual((await at('12', 31, { bins: { device_config: 'echo 2147483647' } })).state, 'ok');
  const a12l = await at('12', 32); assert.strictEqual(a12l.state, 'todo'); assert.match(a12l.fix, /settings put global settings_enable_monitor_phantom_procs false/);
  const a13 = await at('13', 33, { bins: { settings: 'exit 1' } }); assert.strictEqual(a13.state, 'unknown', 'unreadable is unknown, never ok');
  assert.strictEqual((await at('13', 33, { bins: { settings: 'echo false' } })).state, 'ok');
  const a14 = await at('14', 34, { bins: { settings: 'exit 1' } }); assert.strictEqual(a14.state, 'unknown'); assert.match(a14.fix, /Developer options → Disable child process restrictions/);
  assert.strictEqual((await at('14', 34, { prop: 'false', bins: { settings: 'exit 1' } })).state, 'ok');
  assert.strictEqual((await at('11', 30)).state, 'ok');
  const hung = await PH.phantom(fakePhone({ bins: { hang: ['getprop'] }, tmo: 200 }).d); assert.strictEqual(hung.state, 'unknown');
});

test('install source, PM2 socket path, slow PM2, storage, temp folder, Termux:Boot, Node and rclone each name their fix', async () => {
  const play = PH.installSource({ TERMUX_VERSION: '0.118.0', TERMUX_APK_RELEASE: 'GOOGLE_PLAY_STORE' });
  assert.strictEqual(play.state, 'todo'); assert.match(play.fix, /chronos keys export[\s\S]*uninstalling Termux deletes its home folder/);
  assert.match(PH.installSource({ TERMUX_VERSION: '0.101' }).detail, /older than 0\.118/);
  assert.strictEqual(PH.installSource({ TERMUX_VERSION: '0.117.0', TERMUX_APK_RELEASE: 'F_DROID' }).state, 'todo');
  assert.strictEqual(PH.installSource({ TERMUX_VERSION: '0.118.3', TERMUX_APK_RELEASE: 'F_DROID' }).state, 'ok');
  assert.strictEqual(PH.socketCheck({}, '/data/data/com.termux/files/home').state, 'ok');
  const long = PH.socketCheck({ PM2_HOME: '/data/data/com.termux/files/home/' + 'x'.repeat(90) }, '/h');
  assert.strictEqual(long.state, 'todo'); assert.match(long.detail, /over the 107-byte socket limit/); assert.match(long.fix, /PM2_HOME/);
  const slow = await SYS.pm2List({ bin: '/x/pm2', run: () => (Promise.resolve({ timedOut: true })) });
  assert.match(slow.source, /slow: no answer to pm2 jlist in 15 s/); assert.doesNotMatch(slow.source, /daemon not running/); assert.strictEqual(slow.slow, true);
  assert.match((await SYS.pm2List({ bin: '/x/pm2', run: () => (Promise.resolve({ code: 1, stdout: '' })) })).source, /daemon not running/);
  let asked = null; await SYS.pm2List({ bin: '/x/pm2', run: (b, a, o) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { asked = o.timeoutMs; return { code: 0, stdout: '[]' }; })()); }); } });
  assert.strictEqual(asked, 15000);
  reset();
  const p = fakePhone({ bins: { answers: { pm: 'exit 1' } } }); p.d.tmpdir = path.join(TMP, 'no-such-tmp'); p.d.nodeVersion = '16.20.0';
  p.d.onPath = (b) => (b === 'rclone' ? null : N.onPath(b));
  const items = await PH.phoneDoctor(p.d); const it = (n) => items.find((x) => x.name.startsWith(n));
  assert.strictEqual(it('shared storage').fix, 'termux-setup-storage');
  assert.match(it('temp folder').detail, /Termux has no \/tmp/);
  assert.match(it('Termux:Boot app').fix, /Termux:Boot from F-Droid/); assert.ok(p.fb.calls().includes('pm path com.termux.boot'));
  assert.strictEqual(it('Node.js').fix, 'pkg install nodejs-lts');
  assert.match(it('rclone').fix, /pkg install rclone/);
  assert.strictEqual(it('battery').state, 'unknown');
  assert.strictEqual(it('phantom process killer').state, 'todo', 'Android 14 stand-in with the killer on');
  for (const l of PH.formatDoctor(items)) assert.ok(!/^ {4}✓/.test(l) || !/fix:/.test(l));
  SV.markStopped(true); assert.strictEqual((await PH.phoneDoctor(p.d)).find((x) => x.name === 'stopped on purpose').fix, 'chronos service start'); SV.markStopped(false);
});

test('verify-real phone checks against the stand-ins: pass on a set-up phone, fail with the fix, not run off Termux', async () => {
  const RC = require('../lib/realcheck.cjs');
  const ids = ['termux-api-app', 'phone-watchdog', 'phone-termux', 'phone-notify'];
  const keep = { ...process.env };
  try {
    reset(); fakePhone();
    const off = await RC.verifyReal({ only: ids.slice(0, 3) });
    assert.deepStrictEqual(off.results.map((r) => r.status), [RC.SKIP, RC.SKIP, RC.SKIP], 'not a phone: not run, never a pass');
    Object.assign(process.env, { TERMUX_VERSION: '0.118.3', TERMUX_APK_RELEASE: 'F_DROID', TERMUX_API_VERSION: '0.53.0', SHELL: 'bash' });
    fs.mkdirSync(SV.BOOT_DIR(), { recursive: true });
    const before = await RC.verifyReal({ only: ['phone-watchdog'] });
    assert.strictEqual(before.results[0].status, RC.FAIL); assert.match(before.results[0].detail, /chronos phone/);
    await PH.checkPhone({ ...PH.realDeps(), log: () => {} }); // never on the test runner's stdout
    const r = Object.fromEntries((await RC.verifyReal({ only: ids })).results.map((x) => [x.id, x]));
    assert.strictEqual(r['termux-api-app'].status, RC.PASS, r['termux-api-app'].detail);
    assert.strictEqual(r['phone-watchdog'].status, RC.PASS, r['phone-watchdog'].detail);
    assert.strictEqual(r['phone-notify'].status, RC.PASS, r['phone-notify'].detail);
    assert.strictEqual(r['phone-termux'].status, RC.FAIL, 'the Android 14 stand-in has the phantom killer on');
    assert.match(r['phone-termux'].detail, /phantom process killer[\s\S]*Disable child process restrictions/);
    delete process.env.TERMUX_API_VERSION;
    const n0 = fs.readFileSync(path.join(process.env.FAKE_DIR, 'calls.log'), 'utf8').length;
    const missing = Object.fromEntries((await RC.verifyReal({ only: ['phone-notify', 'termux-api-app'] })).results.map((x) => [x.id, x]));
    assert.strictEqual(missing['phone-notify'].status, RC.FAIL); assert.match(missing['phone-notify'].detail, /not called/);
    assert.strictEqual(missing['termux-api-app'].status, RC.FAIL);
    assert.strictEqual(fs.readFileSync(path.join(process.env.FAKE_DIR, 'calls.log'), 'utf8').length, n0, 'nothing called that would hang');
  } finally { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); }
});

test('voice: engines() is bounded; speak() has a deadline that ends a hung speech command and its children', async () => {
  assert.strictEqual(await V.engines(() => true, () => (Promise.resolve({ timedOut: true }))), null);
  assert.deepStrictEqual(await V.engines(() => true, () => (Promise.resolve({ code: 0, stdout: '[{"name":"g"}]' }))), [{ name: 'g' }]);
  const dir = fs.mkdtempSync(path.join(TMP, 'tts-')); const pidf = path.join(dir, 'pid');
  const b = { bin: 'sh', args: () => ['-c', `sleep 30 & echo $! > ${pidf}; wait`] };
  const t0 = Date.now(); assert.strictEqual(await V.speak(b, 'hello', spawn, { deadlineMs: 300 }).done, 'timeout');
  assert.ok(Date.now() - t0 < 3000);
  assert.ok(await waitFor(() => fs.existsSync(pidf) && !alive(Number(fs.readFileSync(pidf, 'utf8'))), 2000), 'the child is gone too');
});

test('every other phone call is bounded: wake lock, clipboard, battery screen; launchers use the absolute node path; go.sh on a phone', () => {
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.match(src('lib/service.cjs'), /runBounded\(wl, \[\], \{ timeoutMs: 10000 \}\)/);
  const ow = src('tui/owner.cjs'); assert.match(ow, /run = run \|\| N\.runBounded/); // the MetaMask hand-off defaults to the bounded runner
  assert.match(ow, /run\(b, \[url\], \{ timeoutMs: 3000 \}\)/); assert.match(ow, /'-p', 'io\.metamask'\], \{ timeoutMs: 5000 \}\)/); assert.match(ow, /run\(b, \[\], \{ timeoutMs: 3000 \}\)/);
  assert.match(src('lib/phone.cjs'), /run\('am', \['start', '-a', 'android\.settings\.IGNORE_BATTERY_OPTIMIZATION_SETTINGS'\], \{ timeoutMs: 10000 \}\)/);
  assert.doesNotMatch(src('lib/notify.cjs') + src('lib/phone.cjs') + src('lib/voice.cjs'), /spawnSync\('termux|execFile\(termux/);
  const inst = src('install.sh');
  assert.match(inst, /NODE_BIN=\$\(command -v node\)/); assert.match(inst, /exec "%s" "%s\/bin\/chronos\.cjs" "\$@"\\n' "\$SH" "\$NODE_BIN" "\$DIR"/);
  const go = src('go.sh');
  assert.match(go, /npm install -g pm2[^\n]*\|\| echo "  ! PM2 not installed yet/, 'PM2 never fails the install');
  assert.match(go, /pkg install -y termux-api[^\n]*\|\| echo/);
  assert.match(go, /GOOGLE_PLAY_STORE\) echo "[^"]*chronos keys export/); assert.match(go, /termux-setup-storage/);
  const dm = src('lib/daemon.cjs'); assert.match(dm, /label: 'Status', action: statusAction/); assert.match(dm, /--id 424243[^\n]*service status/);
});
