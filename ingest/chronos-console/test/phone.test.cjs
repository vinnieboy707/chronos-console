// PURPOSE: Phone.test module or file in chronos-console.
'use strict';
// chronos phone: a stopped engine is started, the restart-on-open hook is written once (and updated, never
// duplicated, everything else in ~/.bashrc untouched), boot start set up when Termux:Boot exists, and "reaching your
// portal" judged from the engine's own record of accepted sends.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const PH = require('../lib/phone.cjs');

function rig({ online = false, boot = false, bootApp = true, onPath = ['termux-wake-lock', 'termux-notification', 'pm2'], state = null, rc = 'alias ll="ls -l"\n', now = 1e12 } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-'));
  if (rc !== null) fs.writeFileSync(path.join(home, '.bashrc'), rc);
  let st = { pm2: onPath.includes('pm2'), status: online ? 'online' : 'stopped', uptimeMs: 600000, boot, bootAppReady: bootApp };
  const calls = [];
  const d = {
    home, now, log: () => {}, ask: async () => true, openBattery: () => true, state: () => state,
    onPath: (b) => (onPath.includes(b) ? '/bin/' + b : null), run: (c) => { calls.push(c); return 0; },
    service: { status: () => st, install: () => { calls.push('install'); st = { ...st, status: 'online', boot: bootApp }; return { steps: [] }; } },
  };
  return { d, home, calls };
}
const by = (cs, n) => cs.find((c) => c.name.startsWith(n));

test('a stopped engine is started; boot start set up; the reaching-the-portal check reads the engine\'s own record', async () => {
  const now = 1e12;
  const r = rig({ state: { heartbeat: now - 5000, sync: { lastOk: now - 30000, rejected: 2 } }, now });
  const cs = await PH.checkPhone(r.d);
  assert.ok(r.calls.includes('install'));
  assert.deepStrictEqual([by(cs, 'engine running').ok, by(cs, 'engine running').fixed], [true, 'it was stopped; started it now']);
  assert.ok(by(cs, 'starts when the phone boots').ok);
  assert.match(by(cs, 'engine reaching your portal').fixed, /30 s ago · 2 row\(s\) refused/);
  const stale = await PH.checkPhone(rig({ online: true, state: { heartbeat: now - 5000, sync: { lastOk: now - 3600000, lastErr: 'HTTP 403 device pending' } }, now }).d);
  assert.deepStrictEqual([by(stale, 'engine reaching').ok, /60 min ago: HTTP 403/.test(by(stale, 'engine reaching').todo)], [false, true]);
  const none = await PH.checkPhone(rig({ online: true, state: null }).d);
  assert.strictEqual(by(none, 'engine reaching').ok, false);
});

test('the Termux hook: written once, updated in place, the rest of ~/.bashrc kept, and valid shell', async () => {
  const r = rig({ online: true });
  await PH.checkPhone(r.d); await PH.checkPhone(r.d);
  const text = fs.readFileSync(path.join(r.home, '.bashrc'), 'utf8');
  assert.strictEqual(text.split(PH.HOOK_START).length - 1, 1, 'exactly one hook');
  assert.ok(text.startsWith('alias ll="ls -l"\n'), 'your own lines untouched');
  const old = `x=1\n${PH.HOOK_START}\nold stuff\n${PH.HOOK_END}\ny=2\n`;
  assert.strictEqual(PH.withHook(old), 'x=1\ny=2\n' + PH.withHook('').trimStart());
  execFileSync('sh', ['-n', path.join(r.home, '.bashrc')]);
  const fresh = rig({ online: true, rc: null }); await PH.checkPhone(fresh.d);
  assert.ok(fs.readFileSync(path.join(fresh.home, '.bashrc'), 'utf8').includes('pm2 resurrect'));
});

test('without PM2 or Termux:Boot it says exactly what to install; it never claims a fix it did not make', async () => {
  const cs = await PH.checkPhone(rig({ onPath: [], bootApp: false }).d);
  assert.match(by(cs, 'engine supervisor').todo, /npm install -g pm2/);
  assert.match(by(cs, 'starts when the phone boots').todo, /Termux:Boot from F-Droid/);
  assert.match(by(cs, 'phone notifications').todo, /Termux:API/);
  assert.strictEqual(by(cs, 'battery').ok, false);
  const opened = await PH.checkPhone(rig({ online: true }).d);
  assert.match(by(opened, 'battery').fixed, /only you can switch it/);
});

test('a blocked engine is not "reaching your portal", even with a fresh heartbeat and an accepted boot row', async () => {
  const now = 1e12;
  const cs = await PH.checkPhone(rig({ online: true, state: { heartbeat: now - 5000, phase: 'blocked', blocked: 'code differs from its seal', sync: { lastOk: now - 1000 } }, now }).d);
  const c = by(cs, 'engine reaching');
  assert.strictEqual(c.ok, false, 'a fresh heartbeat from a blocked start is not a live engine');
  assert.match(c.todo, /blocked/);
  assert.match(c.todo, /code differs from its seal/);
  assert.doesNotMatch(c.fixed || '', /accepted/);
});

// the read-only 24/7 checks of lib/termuxcheck.cjs, replayed from test/termuxcheck-fixtures.cjs phones
const F = require('./termuxcheck-fixtures.cjs');
const withPhone = (name, o = {}) => { const r = rig({ online: true, ...o }); r.d.termux = F.depsFrom(F.PHONES[name]); return r; };

test('a badly set up phone: every missing 24/7 condition is a line with its one-line fix (none is assumed)', async () => {
  const cs = await PH.checkPhone(withPhone('a12_xiaomi_bad').d);
  assert.strictEqual(by(cs, 'Termux:Boot app installed').ok, false);
  assert.strictEqual(by(cs, 'boot script takes the wake lock').ok, false);
  assert.deepStrictEqual([by(cs, 'engine saved in PM2').ok, /pm2 save$/.test(by(cs, 'engine saved in PM2').todo)], [false, true]);
  assert.deepStrictEqual([by(cs, 'engine not crash-looping').ok, /120 restart/.test(by(cs, 'engine not crash-looping').todo)], [false, true]);
  assert.strictEqual(by(cs, 'phantom process killer').ok, false); assert.match(by(cs, 'phantom process killer').todo, /USB debugging: adb shell .*max_phantom_processes 2147483647/);
  assert.strictEqual(by(cs, 'Termux, Termux:Boot and Termux:API from one source').ok, false); assert.match(by(cs, 'Termux, Termux:Boot').todo, /F-Droid/);
});

test('a good phone: met conditions pass; what Android hides from Termux is "check by hand", never claimed', async () => {
  const cs = await PH.checkPhone(withPhone('a13_samsung_good').d);
  for (const n of ['Termux:Boot app installed', 'boot script takes the wake lock', 'engine saved in PM2', 'engine not crash-looping', 'phantom process killer']) assert.strictEqual(by(cs, n).ok, true, n);
  const b = by(cs, 'battery'); assert.strictEqual(b.ok, false); assert.strictEqual(b.manual, true, 'opened but not readable: by hand');
  const v = by(cs, 'samsung background killer'); assert.strictEqual(v.ok, false); assert.strictEqual(v.manual, true); assert.match(v.todo, /Never sleeping apps/);
});

test('the battery setting counts only when read back; the wake lock only when termux-wake-lock exits 0', async () => {
  let asked = 0; const r = withPhone('a13_readable'); r.d.ask = async () => { asked++; return true; };
  const cs = await PH.checkPhone(r.d);
  assert.deepStrictEqual([by(cs, 'battery').ok, asked], [true, 0], 'on the Doze allowlist: read back, nothing to open');
  assert.strictEqual(by(cs, 'boot script takes the wake lock').ok, false, 'not executable (0600)');
  const f = withPhone('a13_samsung_good'); f.d.run = () => 1;
  const w = await PH.checkPhone(f.d);
  assert.strictEqual(by(w, 'wake lock held').ok, false); assert.match(by(w, 'wake lock held').todo, /exited 1/);
});

test('without a Termux reader the 24/7 checks are reported as not run, never as passed', async () => {
  const cs = await PH.checkPhone(rig({ online: true }).d);
  assert.strictEqual(by(cs, 'phone 24/7 checks').ok, false); assert.match(by(cs, 'phone 24/7 checks').todo, /not run/);
  const lap = await PH.checkPhone(withPhone('laptop').d);
  assert.strictEqual(by(lap, 'phone 24/7 checks: running inside Termux').ok, false);
  assert.strictEqual(PH.HOOK_START, require('../lib/termuxcheck.cjs').HOOK_START, 'both look for the same ~/.bashrc hook');
});
