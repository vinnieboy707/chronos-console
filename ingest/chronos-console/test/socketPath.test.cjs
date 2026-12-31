// PURPOSE: Socket path.test module or file in chronos-console.
'use strict';
// lib/socketPath.cjs: the short, owner-only key agent socket path (the "listen EINVAL" fix on agent.sock, first in
// 2.9.20, ported to 2.9.99). Real sockets, real ethers, the real lib/keyagent.cjs: nothing here is stubbed.
// Env: SOCKETPATH_MODULE  the module under test (default lib/socketPath.cjs; the planted-bug check points it at mutants)
//      CHRONOS_SRC        optional: a chronos-console checkout WITHOUT this fix (2.9.19 or earlier), for the control
//                         test that shows its lib/keyagent.cjs breaks on a deep data folder (skipped when unset)
// Its real counterpart is test/keyagent.test.cjs (a real detached agent on a deep data folder, real keystore) and, on
// the phone, `chronos executor unlock` + `chronos verify-real` (executor-agent): run both.
const test = require('node:test');
const assert = require('node:assert');
const cp = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const Module = require('module');
const { ethers } = require('ethers');

const HERE = __dirname;
const LIB = path.join(HERE, '..', 'lib');
const DEFAULT_MOD = path.join(LIB, 'socketPath.cjs');
const MOD = path.resolve(process.env.SOCKETPATH_MODULE || DEFAULT_MOD);
const OURS = path.join(LIB, 'keyagent.cjs');
const SRC = process.env.CHRONOS_SRC || '';
const note = (where, e) => require('../lib/strict.cjs').noteSuppressed(where, e);

// A planted-bug run points SOCKETPATH_MODULE at a mutated copy in a temp folder; the copy's own relative requires
// (./strict.cjs) resolve to the real lib. The control test (CHRONOS_SRC) loads an
// old lib/keyagent.cjs from a temp copy whose requires resolve to this checkout's real ethers and real lib files.
const redirects = new Map(); // parent folder -> (request -> file)
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, ...rest) {
  if (parent && parent.filename) {
    if (MOD !== DEFAULT_MOD && parent.filename === MOD && req.startsWith('./')) return path.join(LIB, req);
    const r = redirects.get(path.dirname(parent.filename));
    if (r && r.has(req)) return r.get(req);
  }
  return origResolve.call(this, req, parent, ...rest);
};
const SP = require(MOD);

const LIMIT = SP.maxSocketPathBytes();
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
const mode = (p) => (fs.lstatSync(p).mode & 0o777).toString(8);
const NODE_MAJOR = Number(process.versions.node.split('.')[0]);

// every server a test makes is closed at the end, even when a planted bug makes an expected refusal not happen
const servers = [];
const mkServer = (fn) => { const s = net.createServer(fn); servers.push(s); return s; };
test.after(() => { for (const s of servers) { try { s.close(); } catch (e) { note('socketPath-test:close', e); } } });
const tmp = (pfx = 'sp-') => fs.mkdtempSync(path.join(os.tmpdir(), pfx));
/** a data folder whose <dataDir>/keystore/agent.sock is exactly `bytes` long (a deep Termux home, say) */
function deepDataDir(bytes) {
  const base = fs.realpathSync(tmp()); const tail = path.join('keystore', 'agent.sock').length + 1;
  const parts = []; let len = base.length;
  while (len + tail < bytes) { const n = Math.min(40, bytes - len - tail - 1); if (n <= 0) break; parts.push('d'.repeat(n)); len += n + 1; }
  const dir = path.join(base, ...parts); fs.mkdirSync(dir, { recursive: true });
  assert.strictEqual(Buffer.byteLength(path.join(dir, 'keystore', 'agent.sock')), bytes);
  return dir;
}
/** listen on p: → { ok, code, server } (never throws) */
function tryListen(p) {
  return new Promise((res) => {
    const s = mkServer((c) => c.end('pong\n'));
    s.once('error', (e) => res({ ok: false, code: e.code, server: s }));
    s.listen(p, () => res({ ok: true, server: s }));
  });
}
const ask = (p) => new Promise((res, rej) => { const c = net.createConnection(p); let b = ''; c.on('data', (d) => { b += d; }); c.on('end', () => res(b)); c.on('error', rej); });
const closeS = (s) => new Promise((r) => s.close(() => r()));

// ── 1. the bug, reproduced on this Node ────────────────────────────────────────────────────────────────────────
test(`the old path: a ${LIMIT + 20}-byte socket path breaks listen (EINVAL on Node >= 24, a truncated socket on Node 22)`, async () => {
  const dir = deepDataDir(LIMIT + 20); const old = path.join(dir, 'keystore', 'agent.sock');
  fs.mkdirSync(path.dirname(old), { recursive: true });
  const r = await tryListen(old);
  if (NODE_MAJOR >= 24) assert.strictEqual(r.code, 'EINVAL', 'listen EINVAL, exactly as the phone reports');
  else if (r.ok) {
    // Node 22 (libuv truncates the name): it "listens", but not at the path the agent chmods and unlinks
    assert.strictEqual(fs.existsSync(old), false, 'no socket at the path the agent thinks it made');
    await closeS(r.server);
  } else assert.ok(['EINVAL', 'EADDRINUSE'].includes(r.code), r.code + ' (Node 22: the truncated name hit an existing folder)');
  // and the limit itself: LIMIT bytes listen fine, at the right path
  const okDir = deepDataDir(LIMIT); const p = path.join(okDir, 'keystore', 'agent.sock'); fs.mkdirSync(path.dirname(p), { recursive: true });
  const r2 = await tryListen(p); assert.ok(r2.ok, `a ${LIMIT}-byte path listens (${r2.code})`); assert.ok(fs.existsSync(p)); await closeS(r2.server);
});

// ── 2. resolveSocketPath ───────────────────────────────────────────────────────────────────────────────────────
test('a short data folder keeps data/keystore/agent.sock exactly as before', () => {
  const d = fs.realpathSync(tmp());
  assert.strictEqual(SP.resolveSocketPath(d), path.join(d, 'keystore', 'agent.sock'));
  const termux = '/data/data/com.termux/files/home/chronos-console/data';
  assert.strictEqual(SP.resolveSocketPath(termux, { platform: 'android', tmpdir: '/data/data/com.termux/files/usr/tmp' }), termux + '/keystore/agent.sock');
});

test('a deep data folder gets a short per-user path in TMPDIR, the same every time, different per folder', () => {
  const d = deepDataDir(LIMIT + 1); const t = tmp('spt-');
  const p = SP.resolveSocketPath(d, { tmpdir: t, uid: 4242 });
  assert.ok(Buffer.byteLength(p) <= LIMIT, p);
  assert.strictEqual(path.dirname(p), path.join(t, 'chronos-4242'), 'per user');
  assert.match(path.basename(p), /^ka-[0-9a-f]{16}\.sock$/);
  assert.strictEqual(SP.resolveSocketPath(d, { tmpdir: t, uid: 4242 }), p, 'agent and engine compute the same path');
  assert.notStrictEqual(SP.resolveSocketPath(deepDataDir(LIMIT + 1), { tmpdir: t, uid: 4242 }), p, 'two data folders never share a socket');
  const link = path.join(tmp(), 'link'); fs.symlinkSync(d, link); // a short name for the deep folder
  assert.strictEqual(SP.resolveSocketPath(link, { tmpdir: t, uid: 4242 }), p, 'a symlinked data folder is the same agent (decided on the real path)');
  const shortReal = fs.realpathSync(tmp()); const deepLink = path.join(deepDataDir(LIMIT + 1), 'l'); fs.symlinkSync(shortReal, deepLink);
  assert.strictEqual(SP.resolveSocketPath(deepLink, { tmpdir: t }), path.join(shortReal, 'keystore', 'agent.sock'), 'and the other way round');
  // the boundary: LIMIT bytes stays, LIMIT+1 moves (Termux real-world shape too)
  const at = deepDataDir(LIMIT); assert.strictEqual(SP.resolveSocketPath(at, { tmpdir: t }), path.join(at, 'keystore', 'agent.sock'));
  const deepTermux = '/data/data/com.termux/files/home/projects/apex-sovereign/chronos-infrastructure-core/chronos-console/data';
  const q = SP.resolveSocketPath(deepTermux, { platform: 'android', tmpdir: '/data/data/com.termux/files/usr/tmp', uid: 10234 });
  assert.match(q, /^\/data\/data\/com\.termux\/files\/usr\/tmp\/chronos-10234\/ka-[0-9a-f]{16}\.sock$/); assert.ok(Buffer.byteLength(q) <= 107);
  assert.strictEqual(SP.maxSocketPathBytes('darwin'), 103); assert.strictEqual(SP.maxSocketPathBytes('linux'), 107); assert.strictEqual(SP.maxSocketPathBytes('android'), 107);
});

test('a data folder that does not exist yet gets the path it will have once the agent makes it', () => {
  const t = tmp('spt-');
  const parent = deepDataDir(LIMIT + 1); const link = path.join(tmp(), 'deep'); fs.symlinkSync(parent, link);
  const before = SP.resolveSocketPath(path.join(link, 'data'), { tmpdir: t }); // data/ is not there yet
  fs.mkdirSync(path.join(parent, 'data'));
  assert.strictEqual(SP.resolveSocketPath(path.join(link, 'data'), { tmpdir: t }), before, 'the same path before and after the folder exists');
  assert.strictEqual(SP.resolveSocketPath(path.join(parent, 'data'), { tmpdir: t }), before, 'and the same as the real spelling');
});

test('shared storage (/sdcard, /storage) always gets the short path; a too-deep TMPDIR is a clear error, not EINVAL', () => {
  for (const d of ['/sdcard/chronos/data', '/storage/emulated/0/chronos/data']) assert.match(SP.resolveSocketPath(d, { tmpdir: '/data/data/com.termux/files/usr/tmp', uid: 1 }), /usr\/tmp\/chronos-1\/ka-/, d);
  assert.throws(() => SP.resolveSocketPath(deepDataDir(LIMIT + 5), { tmpdir: '/' + 'x'.repeat(120) }), (e) => e.code === 'ESOCKPATHLONG' && /set TMPDIR/.test(e.message) && /limit 10[37]/.test(e.message));
  assert.throws(() => SP.resolveSocketPath(''), /no data folder/);
});

// ── 3. listenOwnerOnly ─────────────────────────────────────────────────────────────────────────────────────────
test('the fix: the deep data folder that failed now listens, socket 600 in a 700 folder, and a client reaches it', async () => {
  const d = deepDataDir(LIMIT + 20); const t = tmp('spt-');
  const p = SP.resolveSocketPath(d, { tmpdir: t });
  const s = mkServer((c) => c.end('pong\n'));
  await SP.listenOwnerOnly(s, p);
  try {
    assert.strictEqual(mode(p), '600'); assert.strictEqual(mode(path.dirname(p)), '700'); assert.ok(fs.lstatSync(p).isSocket());
    assert.strictEqual(await ask(SP.resolveSocketPath(d, { tmpdir: t })), 'pong\n');
  } finally { await closeS(s); }
});

test('the umask is restored after listen, on success and on failure', async () => {
  const before = process.umask();
  const s = mkServer(); await SP.listenOwnerOnly(s, path.join(tmp(), 'k', 'a.sock')); await closeS(s);
  assert.strictEqual(process.umask(), before);
  const bad = path.join(deepDataDir(LIMIT + 30), 'k', 'agent.sock'); // still too long: listen itself fails
  let failed = null;
  try { await SP.listenOwnerOnly(mkServer(), bad); } catch (e) { failed = e; } // EINVAL on Node >= 24; Node 22 truncates and the 0600 check refuses
  assert.ok(failed, 'a socket path over the limit is refused, never served');
  assert.strictEqual(process.umask(), before);
});

test('an existing folder of ours that is too open is tightened to 700', async () => {
  const dir = path.join(tmp(), 'chronos-x'); fs.mkdirSync(dir); fs.chmodSync(dir, 0o777);
  const s = mkServer(); await SP.listenOwnerOnly(s, path.join(dir, 'a.sock'));
  try { assert.strictEqual(mode(dir), '700'); assert.strictEqual(mode(path.join(dir, 'a.sock')), '600'); } finally { await closeS(s); }
});

test('refused: a folder owned by another user, and a symlinked folder', { skip: !isRoot && 'needs root to chown a folder to another user' }, async () => {
  const dir = path.join(tmp(), 'theirs'); fs.mkdirSync(dir, { mode: 0o700 }); fs.chownSync(dir, 54321, 54321);
  await assert.rejects(SP.listenOwnerOnly(mkServer(), path.join(dir, 'a.sock')), (e) => e.code === 'ESOCKDIR' && /another user \(uid 54321/.test(e.message));
  assert.ok(!fs.existsSync(path.join(dir, 'a.sock')), 'nothing created there');
  const real = path.join(tmp(), 'real'); fs.mkdirSync(real); const link = path.join(tmp(), 'lnk'); fs.symlinkSync(real, link);
  await assert.rejects(SP.listenOwnerOnly(mkServer(), path.join(link, 'a.sock')), (e) => e.code === 'ESOCKDIR' && /expected a plain folder, found a symlink/.test(e.message));
});

test('a stale socket (its agent was killed) is replaced; a live one and a regular file are refused', async () => {
  const dir = path.join(tmp(), 'k'); const p = path.join(dir, 'a.sock');
  // a real process that listens, then dies without cleaning up
  const child = cp.spawn(process.execPath, ['-e', `const n=require('net');const fs=require('fs');fs.mkdirSync(${JSON.stringify(dir)},{recursive:true,mode:0o700});n.createServer().listen(${JSON.stringify(p)},()=>console.log('up'))`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r, j) => { const t = setTimeout(() => j(new Error('the listening child did not start within 10 s')), 10000); child.stdout.once('data', () => { clearTimeout(t); r(); }); });
  try {
    await assert.rejects(SP.listenOwnerOnly(mkServer(), p), (e) => e.code === 'EADDRINUSE', 'a live agent is never unlinked');
  } finally { child.kill('SIGKILL'); await new Promise((r, j) => { const t = setTimeout(() => j(new Error('the killed child did not exit within 10 s')), 10000); child.once('exit', () => { clearTimeout(t); r(); }); }); }
  assert.ok(fs.lstatSync(p).isSocket(), 'the dead agent left its socket');
  const s = mkServer((c) => c.end('new\n')); await SP.listenOwnerOnly(s, p);
  try { assert.strictEqual(await ask(p), 'new\n'); } finally { await closeS(s); }
  const f = path.join(dir, 'b.sock'); fs.writeFileSync(f, 'not a socket');
  await assert.rejects(SP.listenOwnerOnly(mkServer(), f), (e) => e.code === 'EEXIST' && /expected a socket/.test(e.message));
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'not a socket', 'a user file is never removed');
});

test('a socket that cannot be made 0600 is refused and the listener closed', async () => {
  // fs.chmodSync sets 0660 instead of 0600 on this one socket (a filesystem that will not narrow it): the check after must refuse
  const p = path.join(tmp(), 'k', 'a.sock'); const s = mkServer();
  const realChmod = fs.chmodSync;
  fs.chmodSync = (f, m) => (f === p ? realChmod(f, 0o660) : realChmod(f, m));
  try {
    await assert.rejects(SP.listenOwnerOnly(s, p), (e) => /cannot restrict the key agent socket to 0600/.test(e.message) && /expected mode 0600, it is 0660/.test(e.message));
  } finally { fs.chmodSync = realChmod; }
  assert.strictEqual(s.listening, false, 'the listener is closed, not left serving a wider socket');
});

// ── 4. lib/keyagent.cjs: the old one (control, optional, in process) and this checkout's (a real detached agent) ──
const wallet = new ethers.Wallet('0x' + '42'.repeat(32));
const CONTRACT = '0x' + 'c0'.repeat(20);
const oldKa = SRC && path.join(SRC, 'lib', 'keyagent.cjs');
const controlSkip = (!SRC && 'CHRONOS_SRC not set (a checkout without this fix)') || (!fs.existsSync(oldKa) && `no lib/keyagent.cjs under CHRONOS_SRC (${SRC})`) || (path.resolve(oldKa) === path.resolve(OURS) && 'CHRONOS_SRC is this checkout');

test('control: lib/keyagent.cjs without this fix (CHRONOS_SRC): a deep data folder breaks the agent', { skip: controlSkip }, async () => {
  const lib = path.join(tmp('ka-old-'), 'lib'); fs.mkdirSync(lib);
  fs.copyFileSync(oldKa, path.join(lib, 'keyagent.cjs'));
  // its requires resolve to this checkout's real modules (the old checkout may have no node_modules)
  const r = new Map([['ethers', require.resolve('ethers')]]);
  for (const f of fs.readdirSync(LIB)) if (f.endsWith('.cjs') && f !== 'keyagent.cjs') r.set('./' + f, path.join(LIB, f));
  redirects.set(lib, r);
  const KA = require(path.join(lib, 'keyagent.cjs'));
  assert.strictEqual(typeof KA.sockOf, 'function');
  const d = deepDataDir(LIMIT + 20);
  assert.ok(Buffer.byteLength(KA.sockOf(d)) > LIMIT, 'the old sockOf keeps the over-limit path: this checkout is not one without the fix');
  const a = KA.serve ? KA.serve({ dataDir: d, wallet, contract: CONTRACT }) : null;
  assert.ok(a, 'the old lib/keyagent.cjs exports serve');
  const got = await (a.keyReady || a.ready).then(() => 'listening', (e) => e.code);
  if (NODE_MAJOR >= 24) assert.strictEqual(got, 'EINVAL', 'listen EINVAL: the error the phone shows');
  else if (got === 'listening') { assert.ok(!fs.existsSync(KA.sockOf(d)), 'Node 22: listening, but not where sockOf says (so its chmod 600 missed)'); a.close(); }
  else assert.ok(['EINVAL', 'EADDRINUSE'].includes(got), got);
});

const PK = '0x' + '42'.repeat(32); const PASS = 'socket path horse battery staple';
const AGENT_WAIT = 60000;
const kaSkip = MOD !== DEFAULT_MOD && 'a planted-bug run: the detached agent loads lib/socketPath.cjs, not the mutant, so only sections 1-3 count';

test('lib/keyagent.cjs (this checkout): a real detached agent on the deep data folder unlocks, answers, socket 600, folder 700', { skip: kaSkip, timeout: 240000 }, async () => {
  const KS = require('../lib/keystore.cjs'); const KA = require(OURS);
  const d = deepDataDir(LIMIT + 20); // made before TMPDIR moves, so the data folder is not inside it
  const t = tmp('spt-'); const saved = process.env.TMPDIR; process.env.TMPDIR = t; // like Termux: TMPDIR=$PREFIX/tmp; the agent inherits it
  try {
    await KS.saveKey(d, 'executor', PK, PASS, { scryptN: 1 << 10 }); // cheap scrypt for tests only
    const sock = KA.sockOf(d); assert.strictEqual(path.dirname(path.dirname(sock)), t, `the short path in TMPDIR, not ${sock}`); assert.ok(Buffer.byteLength(sock) <= LIMIT);
    const ok = await KA.start({ dataDir: d, contract: CONTRACT, passphrase: PASS, timeoutMs: AGENT_WAIT });
    try {
      assert.strictEqual(ok.ok, true, JSON.stringify(ok)); assert.strictEqual(ok.address, wallet.address);
      assert.strictEqual(mode(sock), '600'); assert.strictEqual(mode(path.dirname(sock)), '700'); assert.strictEqual(mode(path.join(d, 'keystore')), '700', 'data/keystore still 700 (the keystore lives there)');
      assert.deepStrictEqual(await KA.call(d, { op: 'address' }), { address: wallet.address }, 'the engine side finds the agent by the same path');
      assert.strictEqual(await new KA.AgentSigner(d).getAddress(), wallet.address);
      const twice = await KA.start({ dataDir: d, contract: CONTRACT, passphrase: PASS, timeoutMs: AGENT_WAIT });
      assert.strictEqual(twice.ok, false); assert.match(twice.why, /already running/, 'a second agent never steals the socket');
      assert.strictEqual((await KA.status(d)).address, wallet.address, 'the first agent still answers');
    } finally { await KA.call(d, { op: 'stop' }).catch((e) => note('socketPath-test:stop', e)); }
    for (let i = 0; i < 50 && fs.existsSync(sock); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(!fs.existsSync(sock), 'socket removed on stop'); assert.strictEqual(await KA.status(d), null, 'locked');
    await assert.rejects(KA.call(d, { op: 'address' }), (e) => /executor key is locked/.test(e.message));
    // a user file where the socket goes is refused, never deleted (before this fix the agent unlinked whatever was there)
    fs.mkdirSync(path.dirname(sock), { recursive: true }); fs.writeFileSync(sock, 'mine');
    const blocked = await KA.start({ dataDir: d, contract: CONTRACT, passphrase: PASS, timeoutMs: AGENT_WAIT });
    assert.strictEqual(blocked.ok, false); assert.match(blocked.why, /refusing to replace .*expected a socket/);
    assert.strictEqual(fs.readFileSync(sock, 'utf8'), 'mine'); fs.unlinkSync(sock);
    // a short data folder: exactly the old path, as test/keyagent.test.cjs expects
    const s = fs.realpathSync(tmp()); assert.strictEqual(KA.sockOf(s), path.join(s, 'keystore', 'agent.sock'));
  } finally { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved; }
});

// ── 5. planted bugs: the tests above must catch them ───────────────────────────────────────────────────────────
const MUTANTS = [
  ['the length check is removed', "const fits = Buffer.byteLength(original, 'utf8') <= max;", 'const fits = true;'],
  ['the other-user folder check is removed', 'if (st.uid !== uidOf()) throw Object.assign(new Error(`refusing ${dir}', 'if (false) throw Object.assign(new Error(`refusing ${dir}'],
  ['the socket is made world-writable', 'fs.chmodSync(sockPath, 0o600);', 'fs.chmodSync(sockPath, 0o666);'],
  ['a live socket is unlinked', 'if (await answering(sockPath)) throw', 'if (false) throw'],
  ['a regular file is unlinked', 'if (!st.isSocket()) throw Object.assign(new Error(`refusing to replace', 'if (false) throw Object.assign(new Error(`refusing to replace'],
];
// one declared test for all planted bugs: the docs page counts top-level test( calls, so a loop of tests would
// make more tests run than the page declares
test('planted bugs caught: each mutant of lib/socketPath.cjs fails this file', { skip: process.env.SOCKETPATH_MUTANT && 'inside a mutant run' }, () => {
  const src = fs.readFileSync(MOD, 'utf8');
  for (const [what, from, to] of MUTANTS) {
    assert.strictEqual(src.split(from).length, 2, 'the mutation point exists once: ' + from);
    if (what.includes('other-user') && !isRoot) continue; // the other-user check only bites when the suite runs as root
    const m = path.join(tmp('mut-'), 'socketPath.cjs'); fs.writeFileSync(m, src.replace(from, to));
    const env = { ...process.env, SOCKETPATH_MODULE: m, SOCKETPATH_MUTANT: '1' };
    for (const k of Object.keys(env)) if (/^NODE_TEST/.test(k)) delete env[k];
    const r = cp.spawnSync(process.execPath, ['--require', path.join(HERE, 'isolate.cjs'), '--test', '--test-reporter=tap', __filename], { env, encoding: 'utf8', timeout: 120000 });
    assert.notStrictEqual(r.signal, 'SIGTERM', `the mutant run hung: ${what}`); assert.notStrictEqual(r.status, 0, `the suite still passed with ${what}`);
    assert.match(r.stdout, /# fail [1-9]/, what);
  }
});
