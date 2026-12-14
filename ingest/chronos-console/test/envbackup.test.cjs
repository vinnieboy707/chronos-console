'use strict';
// Encrypted .env backups on Drive per device (lib/envbackup.cjs, tui/envbackup.cjs): refusals, merge, YES, modes, auto.
// The round trip, a wrong passphrase, a changed file and another device's file refused, common then device (the device wins), names only and
// nothing written without YES, modes 600/700, the engine's debounced automatic backup, and rclone failures in words.
// Drive is played by fakeDrive (a folder standing in for gdrive:, answering rclone's lsjson/mkdir/copyto/copy); its
// real counterpart is rclone with your real Drive: chronos verify-real → drive-remote and env-backup.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EB = require('../lib/envbackup.cjs');
const UI = require('../tui/envbackup.cjs');
const DP = require('../lib/drivepull.cjs');

const PASS = 'correct horse battery staple';
const SECRET = 'sk-or-v1-VALUE-never-shown-0123456789';

function tmp(p) { return fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-envbackup-' + p + '-')); }
function fakeDrive({ fail = null } = {}) {
  const root = tmp('drive'); const calls = []; const uploads = [];
  const at = (r) => path.join(root, r.replace(/^gdrive:/, ''));
  const remote = (x) => /^gdrive:/.test(x);
  const runImpl = (bin, args, timeout) => { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    calls.push({ args, timeout }); const [cmd, a, b] = args;
    if (fail && fail.cmd === cmd && (!fail.when || fail.when(args))) {
      const err = Object.assign(new Error(fail.killed ? 'Command failed: killed' : `Command failed: rclone ${cmd}`), { code: fail.code || 1, killed: !!fail.killed, signal: fail.killed ? 'SIGTERM' : null });
      return { err, stdout: '', stderr: fail.stderr || '' };
    }
    const nf = () => ({ err: Object.assign(new Error('Command failed'), { code: 3 }), stdout: '', stderr: '2026/11/28 ERROR : : error listing: directory not found' });
    if (cmd === 'lsjson') { if (!fs.existsSync(at(a))) return nf(); return { err: null, stdout: JSON.stringify(fs.readdirSync(at(a)).map((n) => ({ Name: n, Size: fs.statSync(path.join(at(a), n)).size, ModTime: new Date().toISOString() }))), stderr: '' }; }
    if (cmd === 'mkdir') { fs.mkdirSync(at(a), { recursive: true }); return { err: null, stdout: '', stderr: '' }; }
    if (cmd === 'copyto') {
      const src = remote(a) ? at(a) : a; if (!fs.existsSync(src)) return { err: Object.assign(new Error('Command failed'), { code: 3 }), stdout: '', stderr: 'ERROR : object not found' };
      if (!remote(a)) uploads.push({ name: path.basename(b), mode: (fs.statSync(a).mode & 0o777).toString(8), dirMode: (fs.statSync(path.dirname(a)).mode & 0o777).toString(8), text: fs.readFileSync(a, 'utf8') });
      fs.mkdirSync(path.dirname(at(b)), { recursive: true }); fs.copyFileSync(src, at(b)); return { err: null, stdout: '', stderr: '' };
    }
    if (cmd === 'copy') { if (!fs.existsSync(at(a))) return nf(); for (const n of fs.readdirSync(at(a))) if (/\.env\.enc(\.prev)?$/.test(n)) fs.copyFileSync(path.join(at(a), n), path.join(b, n)); return { err: null, stdout: '', stderr: '' }; }
    return { err: new Error('unknown command ' + cmd), stdout: '', stderr: '' };
  })()); }); };
  return { root, calls, uploads, runImpl, drive: (folder) => EB.createDrive({ folder, runImpl }), file: (n, folder = EB.DEFAULT_FOLDER) => path.join(root, folder, n) };
}
function device(name, env, f) {
  const home = tmp('home-' + name); const envFile = path.join(home, 'ws', '.env');
  fs.mkdirSync(path.dirname(envFile), { recursive: true }); fs.writeFileSync(envFile, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  const lines = []; const answers = { secrets: [], input: null };
  const P = { secret: () => Promise.resolve(answers.secrets.shift() || null), input: () => Promise.resolve(answers.input) };
  const E = require('../lib/envfile.cjs');
  const run = (sub, args = []) => UI.run({ sub, args, envFile, home, device: name, P, log: (x) => lines.push(String(x)), tty: true, drive: f.drive(EB.DEFAULT_FOLDER), setEnv: (k, v) => { const d = E.load(envFile); E.set(d, k, v); E.save(d); } });
  return { name, home, envFile, lines, answers, run, env: () => require('../lib/config.cjs').parseEnvFile(envFile) };
}
const ENV = { ARB_RPC_URL: 'https://arb-mainnet.example/v2/' + SECRET, OPENROUTER_API_KEY: SECRET, CHRONOS_FLASH_ARB_ADDRESS: '0x1111111111111111111111111111111111111111', SIZE_LADDER_USD: '25,50,100', MIN_NET_PROFIT_USD: '0.05', CHRONOS_MODE: 'SHADOW' };

test('round trip: what is sealed opens with the passphrase or the stored key; the header holds no value', () => {
  const k = EB.deriveKey(PASS);
  const text = EB.seal(ENV, k, { device: 'localhost-H8S8' });
  assert.ok(!text.includes(SECRET) && !text.includes('arb-mainnet'), 'no value in the file');
  const h = EB.headerOf(text).h;
  assert.deepStrictEqual([h.v, h.kind, h.device, h.keys, h.kdf.name, h.kdf.N], [1, 'device', 'localhost-H8S8', 6, 'scrypt', 1 << 15]);
  assert.strictEqual(h.keysSha256, EB.keysHash(ENV)); assert.ok(!JSON.stringify(h).includes('ARB_RPC_URL'), 'not even key names in the header');
  assert.deepStrictEqual(EB.open(text, { pass: PASS }).entries, ENV);
  assert.deepStrictEqual(EB.open(text, { key: k.key }).entries, ENV);
  assert.ok(EB.deriveKey(PASS, k.salt).key.equals(k.key), 'the same passphrase and salt give the same key');
  assert.notStrictEqual(EB.seal(ENV, k, { device: 'x' }), EB.seal(ENV, k, { device: 'x' }), 'a fresh IV every time');
});

test('fail closed: a wrong passphrase, a changed byte, a changed header and a damaged key list are refused', () => {
  const k = EB.deriveKey(PASS); const text = EB.seal(ENV, k, { device: 'H8S8' });
  assert.throws(() => EB.open(text, { pass: 'wrong passphrase here' }), (e) => e.code === 'pass');
  const b = JSON.parse(text); const data = Buffer.from(b.data, 'base64'); data[3] ^= 1;
  assert.throws(() => EB.open(JSON.stringify({ ...b, data: data.toString('base64') }), { pass: PASS }), (e) => e.code === 'tampered', 'the GCM tag is checked');
  const h = JSON.parse(b.header); h.device = 'EJCZ';
  assert.throws(() => EB.open(JSON.stringify({ ...b, header: JSON.stringify(h) }), { pass: PASS }), (e) => e.code === 'tampered', 'the header is authenticated: a renamed device is caught');
  const h2 = JSON.parse(b.header); h2.kdf.N = 1 << 22;
  assert.throws(() => EB.open(JSON.stringify({ ...b, header: JSON.stringify(h2) }), { pass: PASS }), /unknown key derivation/, 'no huge scrypt cost from a tampered header');
  assert.throws(() => EB.open('{"magic":"other"}', { pass: PASS }), /not a Chronos env backup/);
});

test('chronos env backup: passphrase twice, key kept (600 in a 700 folder), encrypted upload (600), folder made, previous kept, private keys left out', async () => {
  const f = fakeDrive(); const a = device('localhost-H8S8', { ...ENV, PRIVATE_KEY: '0x' + 'ab'.repeat(32) }, f);
  fs.mkdirSync(path.join(a.home, '.chronos'), { mode: 0o755 }); fs.chmodSync(path.join(a.home, '.chronos'), 0o755); // an older install's folder
  a.answers.secrets = [PASS, 'something else entirely'];
  assert.strictEqual(await a.run('backup'), 1); assert.match(a.lines.join('\n'), /passphrases differ: nothing saved/);
  assert.ok(!fs.existsSync(EB.keyFileOf({ home: a.home })));
  a.answers.secrets = [PASS, PASS];
  assert.strictEqual(await a.run('backup'), 0, a.lines.join('\n'));
  const kf = EB.keyFileOf({ home: a.home });
  assert.strictEqual((fs.statSync(kf).mode & 0o777).toString(8), '600'); assert.strictEqual((fs.statSync(path.dirname(kf)).mode & 0o777).toString(8), '700');
  assert.ok(!fs.readFileSync(kf, 'utf8').includes(PASS), 'the passphrase itself is never stored');
  assert.ok(f.calls.some((c) => c.args[0] === 'mkdir'), 'the folder is created on the first backup');
  const up = f.uploads[0]; assert.strictEqual(up.name, 'localhost-H8S8.env.enc'); assert.strictEqual(up.mode, '600'); assert.strictEqual(up.dirMode, '700');
  assert.ok(!up.text.includes(SECRET) && !up.text.includes('ab'.repeat(32)), 'nothing in plaintext goes to Drive');
  assert.ok(!('PRIVATE_KEY' in EB.open(up.text, { pass: PASS }).entries), 'a private key never leaves the device');
  assert.match(a.lines.join('\n'), /left out \(private keys never leave this device\): PRIVATE_KEY/);
  assert.strictEqual(a.env().CHRONOS_ENV_BACKUP, 'on', 'the first backup turns auto-backup on');
  for (const c of f.calls) { assert.ok(c.timeout > 0 && c.timeout <= 120000, 'every rclone call is bounded'); for (const fl of DP.COMMON) assert.ok(c.args.includes(fl), `${c.args[0]} uses ${fl}`); }
  // later backups need no passphrase; the copy before is kept as .prev
  a.answers.secrets = []; fs.appendFileSync(a.envFile, 'ETHERSCAN_API_KEY=ABC123\n');
  assert.strictEqual(await a.run('backup'), 0, a.lines.join('\n'));
  assert.ok(fs.existsSync(f.file('localhost-H8S8.env.enc.prev')));
  assert.ok(!EB.open(fs.readFileSync(f.file('localhost-H8S8.env.enc.prev'), 'utf8'), { pass: PASS }).entries.ETHERSCAN_API_KEY, '.prev is the copy before');
  assert.strictEqual(EB.open(fs.readFileSync(f.file('localhost-H8S8.env.enc'), 'utf8'), { pass: PASS }).entries.ETHERSCAN_API_KEY, 'ABC123');
  assert.ok(!a.lines.join('\n').includes(SECRET), 'no value in what is shown');
  // a second device must use the same passphrase (the salt of the existing backups is reused)
  const b = device('vdizzle', { ARB_RPC_URL: 'https://x.example/' + SECRET }, f);
  b.answers.secrets = ['a different passphrase', 'a different passphrase'];
  assert.strictEqual(await b.run('backup'), 1); assert.match(b.lines.join('\n'), /not the one your backup of localhost-H8S8 uses.*--new-passphrase/);
  b.answers.secrets = [PASS, PASS]; assert.strictEqual(await b.run('backup'), 0, b.lines.join('\n'));
  assert.ok(EB.loadKey({ home: b.home }).key.equals(EB.loadKey({ home: a.home }).key), 'one passphrase opens every device\'s file');
  // a key file others can read is refused, with its fix
  fs.chmodSync(kf, 0o644); assert.throws(() => EB.loadKey({ home: a.home }), /chmod 600/);
  assert.strictEqual(await a.run('backup'), 1); assert.match(a.lines.join('\n'), /can be read by other users: refused/);
});

test('common.env.enc holds only shared keys; restore merges common, then the device (the device wins)', async () => {
  const f = fakeDrive(); const a = device('localhost-H8S8', { ...ENV, ARB_RPC_URL_2: 'https://second.example/' + SECRET }, f);
  a.answers.secrets = [PASS, PASS]; assert.strictEqual(await a.run('backup', ['--common']), 0, a.lines.join('\n'));
  const common = EB.open(fs.readFileSync(f.file('common.env.enc'), 'utf8'), { pass: PASS });
  assert.strictEqual(common.header.kind, 'common'); assert.strictEqual(common.header.madeOn, 'localhost-H8S8');
  for (const k of ['SIZE_LADDER_USD', 'MIN_NET_PROFIT_USD', 'CHRONOS_MODE', 'CHRONOS_ENV_BACKUP']) assert.ok(!(k in common.entries), k + ' is per-device');
  for (const k of ['ARB_RPC_URL', 'OPENROUTER_API_KEY', 'CHRONOS_FLASH_ARB_ADDRESS']) assert.ok(k in common.entries, k + ' is shared');
  assert.deepStrictEqual(EB.merge({ A: '1', B: '1' }, { B: '2' }), { A: '1', B: '2' });
  // the device's own file says ARB_RPC_URL is another node: it wins over common
  const own = { ...ENV, ARB_RPC_URL: 'https://own-node.example/' + SECRET };
  fs.writeFileSync(f.file('localhost-H8S8.env.enc'), EB.seal(own, EB.loadKey({ home: a.home }), { device: 'localhost-H8S8' }));
  fs.writeFileSync(a.envFile, 'MIN_NET_PROFIT_USD=0.05\n');
  a.answers.secrets = [PASS]; a.answers.input = 'YES';
  assert.strictEqual(await a.run('restore'), 0, a.lines.join('\n'));
  assert.strictEqual(a.env().ARB_RPC_URL, own.ARB_RPC_URL, 'the device wins'); assert.strictEqual(a.env().ARB_RPC_URL_2, 'https://second.example/' + SECRET, 'common fills the rest');
  // a new device with no file of its own gets the shared settings only
  const n = device('localhost-EJCZ', {}, f); n.answers.secrets = [PASS]; n.answers.input = 'YES';
  assert.strictEqual(await n.run('restore'), 0, n.lines.join('\n'));
  assert.match(n.lines.join('\n'), /shared settings \(common\.env\.enc\) only/);
  assert.ok(n.env().ARB_RPC_URL && !n.env().SIZE_LADDER_USD, 'no per-device keys from common');
  assert.strictEqual((fs.statSync(n.envFile).mode & 0o777).toString(8), '600');
});

test('restore: names only, nothing written without YES, the file before kept (600); another device\'s file needs --from', async () => {
  const f = fakeDrive(); const a = device('localhost-H8S8', ENV, f);
  a.answers.secrets = [PASS, PASS]; assert.strictEqual(await a.run('backup'), 0);
  fs.writeFileSync(a.envFile, 'MIN_NET_PROFIT_USD=0.10\nLOCAL_ONLY=1\n', { mode: 0o600 }); const before = fs.readFileSync(a.envFile, 'utf8');
  a.lines.length = 0; a.answers.secrets = [PASS]; a.answers.input = 'yes';
  assert.strictEqual(await a.run('restore'), 1);
  const shown = a.lines.join('\n');
  assert.match(shown, /\+ ARB_RPC_URL \(new here\)/); assert.match(shown, /~ MIN_NET_PROFIT_USD \(changed\)/); assert.match(shown, /only in this \.env, kept: LOCAL_ONLY/);
  assert.ok(!shown.includes(SECRET) && !shown.includes('0.05') && !shown.includes('25,50'), 'no value is ever shown');
  assert.match(shown, /type YES in capitals\. Nothing changed/); assert.strictEqual(fs.readFileSync(a.envFile, 'utf8'), before, 'nothing written');
  a.answers.secrets = [PASS]; a.answers.input = null; assert.strictEqual(await a.run('restore'), 1); assert.strictEqual(fs.readFileSync(a.envFile, 'utf8'), before);
  a.answers.secrets = ['wrong one', 'wrong two', 'wrong three']; a.lines.length = 0;
  assert.strictEqual(await a.run('restore'), 1); assert.match(a.lines.join('\n'), /wrong passphrase for localhost-H8S8\.env\.enc/); assert.strictEqual(fs.readFileSync(a.envFile, 'utf8'), before);
  a.answers.secrets = [PASS]; a.answers.input = 'YES'; a.lines.length = 0;
  assert.strictEqual(await a.run('restore'), 0, a.lines.join('\n'));
  assert.strictEqual(a.env().MIN_NET_PROFIT_USD, '0.05'); assert.strictEqual(a.env().LOCAL_ONLY, '1', 'keys only here are kept');
  assert.strictEqual((fs.statSync(a.envFile).mode & 0o777).toString(8), '600');
  const bak = fs.readdirSync(path.dirname(a.envFile)).filter((x) => x.startsWith('.env.bak-')).sort().pop();
  assert.ok(bak, 'the file before is kept'); assert.strictEqual(fs.readFileSync(path.join(path.dirname(a.envFile), bak), 'utf8'), before);
  assert.strictEqual((fs.statSync(path.join(path.dirname(a.envFile), bak)).mode & 0o777).toString(8), '600');
  assert.ok(!fs.readdirSync(path.join(a.home, '.chronos')).some((x) => x.startsWith('env-backup-tmp-')), 'downloads are cleaned up');
  // EJCZ's file copied over to H8S8's name: refused without --from, with its fix
  const e = device('localhost-EJCZ', { ARB_RPC_URL: 'https://e.example/x' }, f); e.answers.secrets = [PASS, PASS]; assert.strictEqual(await e.run('backup'), 0, e.lines.join('\n'));
  fs.copyFileSync(f.file('localhost-EJCZ.env.enc'), f.file('localhost-H8S8.env.enc'));
  a.lines.length = 0; a.answers.secrets = [PASS]; a.answers.input = 'YES';
  assert.strictEqual(await a.run('restore'), 1); assert.match(a.lines.join('\n'), /made on another device \(localhost-EJCZ\), not this one \(localhost-H8S8\): refused\. Fix: chronos env restore --from localhost-EJCZ/);
  a.lines.length = 0; a.answers.secrets = [PASS]; a.answers.input = 'YES';
  assert.strictEqual(await a.run('restore', ['--from', 'EJCZ']), 0, a.lines.join('\n'));
  assert.strictEqual(a.env().ARB_RPC_URL, 'https://e.example/x');
  // a changed file on Drive: refused, the fix names --prev
  const t = JSON.parse(fs.readFileSync(f.file('localhost-EJCZ.env.enc'), 'utf8')); const buf = Buffer.from(t.data, 'base64'); buf[0] ^= 1; t.data = buf.toString('base64');
  fs.writeFileSync(f.file('localhost-EJCZ.env.enc'), JSON.stringify(t)); a.lines.length = 0; a.answers.secrets = [PASS];
  assert.strictEqual(await a.run('restore', ['--from', 'EJCZ']), 1); assert.match(a.lines.join('\n'), /was changed after it was made \(its check failed\): refused, nothing written\. Fix: .*--prev/);
  // --list: names, dates, key counts; never values
  a.lines.length = 0; assert.strictEqual(await a.run('restore', ['--list']), 0);
  assert.match(a.lines.join('\n'), /localhost-EJCZ .* 2 keys · made on localhost-EJCZ\n.*localhost-H8S8 .* made on localhost-EJCZ \(stored under another name: refused on restore\)/); assert.ok(!a.lines.join('\n').includes(SECRET));
});

test('the engine\'s automatic backup: only when on, once per settled change, failures in words and retried, never throws', async () => {
  const f = fakeDrive(); const a = device('localhost-H8S8', ENV, f);
  a.answers.secrets = [PASS, PASS]; assert.strictEqual(await a.run('backup'), 0);
  let t = 1000000; const logs = [];
  const w = EB.watch({ envFile: a.envFile, home: a.home, device: a.name, drive: f.drive(EB.DEFAULT_FOLDER), log: (x) => logs.push(x), now: () => t, settleMs: 20000, manual: true });
  const uploads = () => f.uploads.length; const n0 = uploads();
  await w.tick(); assert.strictEqual(uploads(), n0, 'in sync: nothing to do');
  fs.appendFileSync(a.envFile, 'X_ONE=1\n'); await w.tick(); t += 10000;
  fs.appendFileSync(a.envFile, 'X_TWO=2\n'); await w.tick(); t += 15000; await w.tick(); assert.strictEqual(uploads(), n0, 'still settling (changes in quick succession)');
  t += 21000; await w.tick(); assert.strictEqual(uploads(), n0 + 1, 'one backup after the changes settled');
  t += 60000; await w.tick(); await w.tick(); assert.strictEqual(uploads(), n0 + 1, 'nothing more while unchanged');
  assert.match(logs.join('\n'), /env backup: this device's \.env saved encrypted to gdrive:Chronos\/devices\/localhost-H8S8\.env\.enc/);
  assert.ok(!logs.join('\n').includes(SECRET));
  // off: a change is not backed up
  const E = require('../lib/envfile.cjs'); const d = E.load(a.envFile); E.set(d, 'CHRONOS_ENV_BACKUP', 'off'); E.save(d);
  await w.tick(); t += 30000; await w.tick(); assert.strictEqual(uploads(), n0 + 1, 'auto off');
  // on again, Drive failing: logged in words, retried later, never thrown
  const bad = fakeDrive({ fail: { cmd: 'lsjson', stderr: '2026/11/28 ERROR : couldn\'t fetch token: invalid_grant: maybe token expired?' } });
  const d2 = E.load(a.envFile); E.set(d2, 'CHRONOS_ENV_BACKUP', 'on'); E.set(d2, 'X_FOUR', '4'); E.save(d2);
  const logs2 = []; const w2 = EB.watch({ envFile: a.envFile, home: a.home, device: a.name, drive: bad.drive(EB.DEFAULT_FOLDER), log: (x) => logs2.push(x), now: () => t, settleMs: 20000, manual: true });
  await w2.tick(); t += 21000; await w2.tick();
  assert.match(logs2.join('\n'), /not saved: your Drive sign-in for rclone expired\. Fix: rclone config reconnect gdrive:.*Tries again in 1 min/);
  const calls = bad.calls.length; t += 30000; await w2.tick(); assert.strictEqual(bad.calls.length, calls, 'waits before retrying');
  t += 31000; await w2.tick(); assert.ok(bad.calls.length > calls, 'retried'); assert.match(logs2.join('\n'), /Tries again in 2 min/);
  assert.strictEqual(EB.readState({ home: a.home }).lastError.includes('sign-in'), true);
  const w3 = EB.watch({ envFile: path.join(a.home, 'missing', '.env'), home: a.home, log: () => {}, manual: true }); await w3.tick(); // no file: nothing, no throw
  const w4 = EB.watch({ envFile: a.envFile, home: a.home, device: a.name, drive: { list: () => { throw new Error('boom'); } }, log: (x) => logs2.push(x), now: () => t, settleMs: 0, manual: true });
  fs.appendFileSync(a.envFile, 'X_THREE=3\n'); await w4.tick(); await w4.tick(); assert.match(logs2.join('\n'), /env backup: skipped this time: boom/);
  // no key yet on this device: said once, in words
  const b = device('vdizzle', { ...ENV, CHRONOS_ENV_BACKUP: 'on' }, f); const logs3 = [];
  const w5 = EB.watch({ envFile: b.envFile, home: b.home, log: (x) => logs3.push(x), manual: true }); await w5.tick(); await w5.tick();
  assert.deepStrictEqual(logs3, ['env backup: auto-backup is on, but this device has no backup key yet. Fix: chronos env backup (asks the passphrase once)']);
});

test('rclone failures are explained with their fix; a missing folder on restore says what to do', async () => {
  const cases = [
    [{ cmd: 'copyto', stderr: 'ERROR : couldn\'t fetch token: invalid_grant' }, /sign-in for rclone expired\. Fix: rclone config reconnect gdrive:/],
    [{ cmd: 'copyto', killed: true, when: (a) => !/^gdrive:/.test(a[1]) }, /did not answer within 120 s while uploading .*Fix: check the connection/],
    [{ cmd: 'lsjson', stderr: 'ERROR : dial tcp: lookup www.googleapis.com: no such host' }, /no connection to Google Drive right now: try again when online/],
    [{ cmd: 'mkdir', stderr: 'ERROR : googleapi: Error 403: Rate Limit Exceeded, rateLimitExceeded' }, /Google limited the requests for a moment: try again in a minute/],
    [{ cmd: 'copyto', code: 7, stderr: 'ERROR : something new key=sk-or-v1-abcdefghijklmnopqrstuvwxyz' }, /^✗ not saved: rclone: ERROR : something new/m],
  ];
  for (const [fail, re] of cases) {
    const f = fakeDrive({ fail }); const a = device('localhost-H8S8', ENV, f); a.answers.secrets = [PASS, PASS];
    assert.strictEqual(await a.run('backup'), 1, fail.cmd);
    assert.match(a.lines.join('\n'), re); assert.ok(!a.lines.join('\n').includes('abcdefghijklmnopqrstuvwxyz'), 'secrets never shown');
  }
  const f = fakeDrive(); const n = device('localhost-EJCZ', {}, f);
  assert.strictEqual(await n.run('restore'), 1); assert.match(n.lines.join('\n'), /No env backups in gdrive:Chronos\/devices yet\. Fix: on the device that has your \.env, chronos env backup/);
  assert.match(EB.linkWhy({ ok: false, why: 'Drive not linked (optional: rclone is not installed; keys on this device were searched instead)' }), /^Drive not linked: rclone is not installed\. Fix: pkg install rclone/);
  assert.match(EB.linkWhy({ ok: false, why: 'Drive not linked (optional: …, rclone config → name it gdrive)' }), /no rclone remote named gdrive\. Fix: rclone config/);
  const g = fakeDrive({ fail: { cmd: 'copy', stderr: 'ERROR : couldn\'t fetch token: invalid_grant' } }); const m = device('localhost-EJCZ', {}, g);
  assert.strictEqual(await m.run('restore'), 1); assert.match(m.lines.join('\n'), /✗ Drive: your Drive sign-in for rclone expired/);
});

test('verify-real env-backup and the doctor line: in sync, which keys differ (names only), not run before a first backup', async () => {
  const RC = require('../lib/realcheck.cjs');
  const f = fakeDrive(); const a = device('localhost-H8S8', ENV, f);
  const check = () => RC.CHECKS['env-backup'].run({ envFile: a.envFile, get: () => undefined, envBackup: { home: a.home, runImpl: f.runImpl, device: a.name } });
  assert.deepStrictEqual(await check(), { status: 'not run', detail: 'no backup made on this device yet: chronos env backup' });
  assert.match(EB.doctorLine({ envFile: a.envFile, home: a.home }), /not backed up yet: chronos env backup/);
  a.answers.secrets = [PASS, PASS]; assert.strictEqual(await a.run('backup'), 0);
  const ok = await check(); assert.strictEqual(ok.status, 'pass', ok.detail); assert.match(ok.detail, /^in sync · 7 keys/);
  assert.match(EB.doctorLine({ envFile: a.envFile, home: a.home, get: () => 'on' }), /✓ backed up .* \(7 keys\) to gdrive:Chronos\/devices\/localhost-H8S8\.env\.enc · in sync · auto on/);
  const E = require('../lib/envfile.cjs'); const d = E.load(a.envFile); E.set(d, 'MIN_NET_PROFIT_USD', '0.07'); E.set(d, 'NEW_ONE', 'x'); E.unset(d, 'CHRONOS_MODE'); E.save(d);
  const diff = await check(); assert.strictEqual(diff.status, 'fail');
  assert.strictEqual(diff.detail, 'differs from the live .env (names only): NEW_ONE (new here), MIN_NET_PROFIT_USD (changed), CHRONOS_MODE (no longer here). Fix: chronos env backup');
  assert.match(EB.doctorLine({ envFile: a.envFile, home: a.home }), /! backed up .* the \.env changed since: chronos env backup/);
  fs.renameSync(f.file('localhost-H8S8.env.enc'), f.file('moved-away')); const gone = await check();
  assert.strictEqual(gone.status, 'fail'); assert.match(gone.detail, /is not on Drive \(backed up .*\)\. Fix: chronos env backup/);
});
