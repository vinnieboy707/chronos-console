// PURPOSE: Termuxcheck.test module or file in chronos-console.
'use strict';
// lib/termuxcheck.cjs, no phone needed: every command output is replayed from test/termuxcheck-fixtures.cjs (and test/fixtures/termux-recorded/ once a phone run is recorded there)
// TERMUX247_CHECK=<path> points the tests at another copy of the check. Real counterpart: lib/termuxcheck-real.cjs and chronos phone, on the phone.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const C = require(process.env.TERMUX247_CHECK ? path.resolve(process.env.TERMUX247_CHECK) : '../lib/termuxcheck.cjs');
const F = require('./termuxcheck-fixtures.cjs');
const RC = require('../lib/termuxcheck-real.cjs');

const byId = (cs) => Object.fromEntries(cs.map((c) => [c.id, c]));

// one declared test per loop: the docs page counts top-level test( calls, and a test per fixture phone would make
// more tests run than the page declares
test('every fixture phone: each 24/7 condition read as expected', () => {
  assert.ok(Object.keys(F.PHONES).length > 0, 'no fixture phones');
  for (const [name, phone] of Object.entries(F.PHONES)) {
    const cs = byId(C.check(F.depsFrom(phone)));
    for (const [id, want] of Object.entries(phone.expect)) {
      assert.ok(cs[id], `${name}: check ${id} missing from the report`);
      assert.strictEqual(cs[id].ok, want, `${name}: ${id} should be ${want}, got ${cs[id].ok} (${cs[id].detail})`);
    }
  }
});

test('every check that is not met carries a one-line fix and says where to run it', () => {
  for (const phone of Object.values(F.PHONES)) {
    for (const c of C.check(F.depsFrom(phone))) {
      if (c.ok === true) continue;
      assert.ok(c.fix && !c.fix.includes('\n'), `${c.id}: fix must be one line`);
      assert.ok(['termux', 'adb', 'settings'].includes(c.where), `${c.id}: where`);
    }
  }
});

test('the exact fixes the owner runs', () => {
  const bad = byId(C.check(F.depsFrom(F.PHONES.a12_xiaomi_bad)));
  assert.strictEqual(bad['pm2-dump'].fix, 'pm2 save');
  assert.strictEqual(bad.engine.fix, 'chronos phone');
  assert.match(bad.phantom.fix, /device_config put activity_manager max_phantom_processes 2147483647/);
  assert.match(bad.phantom.fix, /set_sync_disabled_for_tests persistent/); // else Play services resets it after boot
  assert.strictEqual(bad.phantom.where, 'adb');
  assert.match(bad['termux-api'].fix, /^pkg install termux-api$/);
  assert.match(bad['apk-source'].fix, /F-Droid/);
  const r = byId(C.check(F.depsFrom(F.PHONES.a13_readable)));
  assert.strictEqual(r.phantom.fix, 'adb shell settings put global settings_enable_monitor_phantom_procs false');
  assert.match(r['boot-script'].fix, /^chmod 700 ~\/\.termux\/boot\/chronos-engine$/);
  const p = byId(C.check(F.depsFrom(F.PHONES.a14_pixel_mixed)));
  assert.match(p.phantom.fix, /Disable child process restrictions/);
  assert.match(p['boot-script'].detail, /wake lock before/);
  assert.strictEqual(p.pm2.fix, 'npm install -g pm2');
});

test('a denied dumpsys is "check by hand", never "met" and never "missing"', () => {
  const g = byId(C.check(F.depsFrom(F.PHONES.a13_samsung_good)));
  assert.strictEqual(g.battery.ok, null); assert.match(g.battery.fix, /Unrestricted/);
  assert.strictEqual(g['wake-lock'].ok, null); assert.strictEqual(g['wake-lock'].fix, 'termux-wake-lock');
});

test('Termux:Boot is judged by the installed app, not by the ~/.termux/boot folder existing', () => {
  const p = JSON.parse(JSON.stringify(F.PHONES.a13_samsung_good));
  p.cmds['pm list packages com.termux.boot'] = { code: 0, stdout: '' }; // folder + script still there
  assert.strictEqual(byId(C.check(F.depsFrom(p)))['boot-app'].ok, false);
});

test('Android below 12 has no phantom process killer; the vendor step comes from the manufacturer', () => {
  const p = JSON.parse(JSON.stringify(F.PHONES.a13_samsung_good));
  p.cmds['getprop ro.build.version.sdk'] = { code: 0, stdout: '30\n' };
  const cs = byId(C.check(F.depsFrom(p)));
  assert.strictEqual(cs.phantom.ok, true);
  assert.match(cs.vendor.fix, /Never sleeping apps/);
});

test('off Termux (the laptop) the check stops at one item', () => {
  const cs = C.check(F.depsFrom(F.PHONES.laptop));
  assert.strictEqual(cs.length, 1); assert.strictEqual(cs[0].ok, false);
});

test('a runner that throws never crashes the check', () => {
  const d = F.depsFrom(F.PHONES.a13_samsung_good); d.run = () => { throw new Error('boom'); };
  const cs = byId(C.check(d));
  assert.strictEqual(cs.pm2.ok, false); assert.strictEqual(cs.phantom.ok, null);
});

test('a failed command\'s error text is never read as its answer', () => {
  const p = JSON.parse(JSON.stringify(F.PHONES.a13_samsung_good));
  p.cmds['getprop ro.product.manufacturer'] = { code: 127, stdout: '', stderr: 'spawnSync getprop ENOENT' };
  p.cmds['getprop ro.build.version.sdk'] = { code: 1, stdout: '33\n', stderr: 'error' };
  const cs = byId(C.check(F.depsFrom(p)));
  assert.match(cs.vendor.detail, /manufacturer unknown/); assert.strictEqual(cs.phantom.ok, null);
});

test('PM2 output with its daemon banner (colour codes and "[PM2]") still parses', () => {
  assert.deepStrictEqual(C.jsonArray('\u001b[32m[PM2]\u001b[39m Spawning PM2 daemon with pm2_home=/x\n[PM2] PM2 Successfully daemonized\n[]'), []);
  assert.strictEqual(C.jsonArray('[PM2][ERROR] something')?.length, undefined);
  assert.strictEqual(C.jsonArray('[{"name":"chronos-engine"}]')[0].name, 'chronos-engine');
});

test('the report marks met, missing and by-hand items and counts them', () => {
  const txt = C.report(C.check(F.depsFrom(F.PHONES.a12_xiaomi_bad)));
  assert.match(txt, /✗ engine online under PM2/); assert.match(txt, /fix \(termux\): pm2 save/); assert.match(txt, /\d+ missing · \d+ to check by hand · \d+ met/);
});

test('a recording keeps no environment variable, no .bashrc text and no PM2 env (only names and states)', () => {
  const p = JSON.parse(JSON.stringify(F.PHONES.a13_samsung_good));
  p.env.ARB_RPC_URL = 'https://secret.example/key'; p.env.DEPLOYER_PRIVATE_KEY = '0xdeadbeef';
  p.files[`${F.HOME}/.bashrc`] += 'export OPENAI_API_KEY=sk-secret\n';
  p.cmds['pm2 jlist'].stdout = JSON.stringify([{ name: 'chronos-engine', pid: 1, pm2_env: { status: 'online', restart_time: 0, ENV_FILE: '/x/.env', DEPLOYER_PRIVATE_KEY: '0xdeadbeef' } }]);
  p.files[`${F.HOME}/.pm2/dump.pm2`] = JSON.stringify([{ name: 'chronos-engine', env: { DEPLOYER_PRIVATE_KEY: '0xdeadbeef' } }]);
  const { deps, rec } = RC.recording(F.depsFrom(p));
  const live = byId(C.check(deps));
  const s = JSON.stringify(rec);
  for (const secret of ['secret.example', 'deadbeef', 'sk-secret', 'ENV_FILE']) assert.ok(!s.includes(secret), `recording leaked ${secret}`);
  // and the sanitised recording replays to the same verdicts
  const again = byId(C.check(F.depsFrom(rec)));
  for (const id of Object.keys(live)) assert.strictEqual(again[id].ok, live[id].ok, id);
});

const RECORDED = F.recorded();
test('recorded phones: each replays to the verdicts it was recorded with', { skip: !RECORDED.length && 'no phone recording yet: run node lib/termuxcheck-real.cjs --record on each phone and copy the file into test/fixtures/termux-recorded/' }, () => {
  for (const { name, phone } of RECORDED) {
    const cs = byId(C.check(F.depsFrom(phone)));
    for (const [id, want] of Object.entries(phone.expect || {})) assert.strictEqual(cs[id] && cs[id].ok, want, `${name}: ${id}`);
  }
});

test('real-check skips off Termux and exits 0', () => {
  const { spawnSync } = require('child_process');
  const env = { ...process.env }; delete env.TERMUX_VERSION; env.PREFIX = '/usr';
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'lib', 'termuxcheck-real.cjs')], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0); assert.match(r.stdout, /skipped/);
});
