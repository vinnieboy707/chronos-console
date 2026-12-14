'use strict';
// Chronos on a free cloud server: deploy/cloud/bootstrap.sh run for real in this sandbox (system changes in --dry-run;
// Node's checksum check, the release enrollment, download, double sha256 check, install.sh with the PM2 engine and
// role primary all real), the wrong-sha refusals, `chronos cloud check` and the auto-update rule for the cloud server.
// Stand-ins: a local release function (real counterpart: your Supabase release service, verify-real device-service)
// and a Node dist folder (real counterpart: nodejs.org, verify-real node-dist).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const cp = require('child_process');
const CL = require('../lib/cloud.cjs');
const U = require('../lib/autoupdate.cjs');

const ROOT = path.join(__dirname, '..');
const BOOT = path.join(ROOT, 'deploy', 'cloud', 'bootstrap.sh');
const ARCH = { x64: 'x64', arm64: 'arm64' }[process.arch] || 'x64';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const pm2Bin = (() => { try { return cp.execFileSync('sh', ['-c', 'command -v pm2'], { encoding: 'utf8' }).trim() || null; } catch (_) { return null; } })();

// ── chronos cloud check: every fact injected ─────────────────────────────────────────────────────────────────────
function goodDeps(over = {}) {
  return {
    get: (k) => ({ ARB_RPC_URL: 'https://node.example' }[k]),
    systemctl: (a) => (a[0] === 'is-enabled' ? 'enabled' : 'active'),
    service: () => ({ pm2: true, installed: true, status: 'online', restarts: 0, stopped: false }),
    dumpHasEngine: () => true,
    heartbeatAgeMs: () => 20000,
    roleFileExists: () => true, role: () => 'primary',
    cloudVm: () => true, deviceKey: () => true,
    envFile: () => ({ exists: true, path: '/home/chronos/w/.env', mode: 0o100600, hasNode: true }),
    diskFree: () => 30 * 1024 ** 3,
    memory: () => ({ memTotal: 12 * 1024 ** 3, swapTotal: 0 }),
    timedatectl: () => 'yes',
    probeNodes: () => Promise.resolve([{ key: 'ARB_RPC_URL', ok: true, detail: 'Arbitrum One', ms: 80 }]),
    deviceStatus: () => (Promise.resolve({ status: 'approved', code: 'ABCD-EFGH' })),
    listening: () => [22],
    executorKeystore: () => true,
    load: () => 1.2, cores: () => 2,
    ...over,
  };
}
const by = (r) => Object.fromEntries(r.map((c) => [c.id, c]));

test('cloud check: a healthy primary server passes every check', async () => {
  const r = await CL.check(goodDeps());
  assert.deepStrictEqual(r.filter((c) => c.status !== 'pass').map((c) => `${c.id}: ${c.detail}`), []);
  for (const id of ['systemd', 'engine', 'heartbeat', 'role', 'autoupdate', 'env', 'disk', 'memory', 'clock', 'node:ARB_RPC_URL', 'release', 'inbound', 'signer', 'idle']) assert.ok(by(r)[id], id + ' is checked');
});

test('cloud check: each problem fails (or warns) with a written fix', async () => {
  const cases = [
    [{ systemctl: (a) => (a[0] === 'is-enabled' ? 'disabled' : 'inactive') }, 'systemd', 'fail', /chronos-bootstrap/],
    [{ systemctl: (a) => (a[0] === 'is-enabled' ? 'enabled' : 'failed') }, 'systemd', 'fail', /systemctl restart/],
    [{ service: () => ({ pm2: true, installed: true, status: 'errored', restarts: 9 }) }, 'engine', 'fail', /service logs/],
    [{ service: () => ({ pm2: true, installed: false }) }, 'engine', 'fail', /service install/],
    [{ dumpHasEngine: () => false }, 'pm2-saved', 'fail', /pm2 save/],
    [{ heartbeatAgeMs: () => 20 * 60000 }, 'heartbeat', 'fail', /take over/],
    [{ role: () => 'standby' }, 'role', 'fail', /chronos role primary/],
    [{ get: (k) => (k === 'CHRONOS_AUTO_UPDATE' ? 'off' : 'https://n') }, 'autoupdate', 'fail', /CHRONOS_AUTO_UPDATE on/],
    [{ cloudVm: () => false }, 'autoupdate', 'fail', /bootstrap/],
    [{ deviceKey: () => false }, 'autoupdate', 'fail', /chronos device/],
    [{ envFile: () => ({ exists: false, path: '/x/.env' }) }, 'env', 'fail', /env restore/],
    [{ envFile: () => ({ exists: true, path: '/x/.env', mode: 0o100644, hasNode: true }) }, 'env', 'fail', /chmod 600/],
    [{ diskFree: () => 0.2 * 1024 ** 3 }, 'disk', 'fail', /journalctl/],
    [{ memory: () => ({ memTotal: 1 * 1024 ** 3, swapTotal: 0 }) }, 'memory', 'fail', /swapfile/],
    [{ timedatectl: () => 'no' }, 'clock', 'fail', /set-ntp true/],
    [{ probeNodes: () => Promise.resolve([{ key: 'ARB_RPC_URL', ok: false, detail: 'timeout' }]) }, 'node:ARB_RPC_URL', 'fail', /egress|443/],
    [{ probeNodes: () => Promise.resolve([]) }, 'nodes', 'fail', /env restore/],
    [{ deviceStatus: () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { const e = new Error('unknown device'); e.status = 403; throw e; })()); }); } }, 'release', 'fail', /chronos device/],
    [{ deviceStatus: () => (Promise.resolve({ status: 'pending', code: 'WXYZ-1234' })) }, 'release', 'fail', /approve/],
    [{ listening: () => [22, 8080] }, 'inbound', 'warn', /8080/],
    [{ executorKeystore: () => false }, 'signer', 'warn', /executor import/],
    [{ load: () => 0.1 }, 'idle', 'warn', /20%/],
  ];
  for (const [over, id, status, fix] of cases) {
    const c = by(await CL.check(goodDeps(over)))[id];
    assert.ok(c, `${id} reported for ${JSON.stringify(Object.keys(over))}`);
    assert.strictEqual(c.status, status, `${id}: ${c.detail}`);
    assert.match(c.fix, fix, `${id}: the fix says what to do`);
  }
  // small RAM is fine once there is swap
  assert.strictEqual(by(await CL.check(goodDeps({ memory: () => ({ memTotal: 1 * 1024 ** 3, swapTotal: 2 * 1024 ** 3 }) }))).memory.status, 'pass');
  // the command exits 1 on any fail, 0 otherwise
  const lines = []; assert.strictEqual(await CL.main({ sub: 'check', deps: goodDeps(), log: (l) => lines.push(l) }), 0);
  assert.strictEqual(await CL.main({ sub: 'check', deps: goodDeps({ timedatectl: () => 'no' }), log: (l) => lines.push(l) }), 1);
  assert.ok(lines.some((l) => /fix: sudo timedatectl set-ntp true/.test(l)));
});

test('cloud check readers: /proc/meminfo, and only non-loopback listeners count', () => {
  assert.deepStrictEqual(CL.meminfo('MemTotal:        1004000 kB\nSwapTotal:       0 kB\n'), { memTotal: 1004000 * 1024, swapTotal: 0 });
  const hdr = '  sl  local_address rem_address   st\n';
  const tcp4 = hdr + '   0: 0100007F:1F90 00000000:0000 0A\n   1: 00000000:0016 00000000:0000 0A\n   2: 00000000:01BB 0A0B0C0D:1234 01\n   3: 00000000:1F91 00000000:0000 0A\n';
  const tcp6 = hdr + '   0: 00000000000000000000000001000000:2328 00000000000000000000000000000000:0000 0A\n   1: 00000000000000000000000000000000:0050 00000000000000000000000000000000:0000 0A\n   2: 0000000000000000FFFF00000100007F:2329 00000000000000000000000000000000:0000 0A\n';
  assert.deepStrictEqual(CL.listeningPorts(tcp4, tcp6), [22, 80, 8081], 'loopback (127.0.0.1, ::1, ::ffff:127.0.0.1) and established sockets are left out');
});

test('automatic updates install on the cloud server (its marker), still only notify on the Google Cloud engine', () => {
  const base = { env: () => undefined, termux: false, busy: false, lastTried: null, version: '2.10.1' };
  assert.strictEqual(U.decide({ ...base, cloudVm: true }).install, true);
  assert.strictEqual(U.decide({ ...base, cloudVm: false }).install, false);
  assert.strictEqual(U.decide({ ...base, cloudVm: true, env: () => 'off' }).install, false, 'off still means off');
  assert.strictEqual(U.decide({ ...base, cloudVm: true, busy: true }).install, false, 'never during a trade');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-home-'));
  assert.strictEqual(CL.isCloudVm({ home }), false);
  fs.mkdirSync(path.join(home, '.chronos')); fs.writeFileSync(CL.markerFile(home), 'oracle-always-free\n');
  assert.strictEqual(CL.isCloudVm({ home }), true);
});

test('chronos cloud script prints the bootstrap exactly; the bootstrap parses, fits cloud-init (32 000 bytes) and asks for no secret', () => {
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, 'bin', 'chronos.cjs'), 'cloud', 'script'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0); assert.strictEqual(r.stdout, fs.readFileSync(BOOT, 'utf8'));
  assert.strictEqual(cp.spawnSync('sh', ['-n', BOOT]).status, 0);
  assert.ok(fs.statSync(BOOT).size < 32000, 'Oracle accepts at most 32 000 bytes of user data');
  const src = fs.readFileSync(BOOT, 'utf8');
  assert.doesNotMatch(src, /PRIVATE_KEY|read -s|API_KEY=/, 'never asks for or writes a secret');
  assert.doesNotMatch(src, /ufw allow|iptables -A|firewall-cmd --add/, 'opens no inbound port');
});

// ── the Node.js download: checked against SHASUMS256.txt before unpacking ────────────────────────────────────────
function fakeNodeDist(dir, { corrupt = false } = {}) {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'nodedist-stage-'));
  const lines = [];
  for (const a of ['x64', 'arm64']) {
    const name = `node-v22.99.0-linux-${a}`; const bin = path.join(stage, name, 'bin'); fs.mkdirSync(bin, { recursive: true });
    // a stand-in node: answers -v and the major-version question the bootstrap asks
    fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\ncase "$1" in -v) echo v22.99.0 ;; -p) echo 22 ;; esac\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\necho npm\n', { mode: 0o755 });
    cp.execFileSync('tar', ['cJf', path.join(dir, name + '.tar.xz'), '-C', stage, name]);
    const real = sha(fs.readFileSync(path.join(dir, name + '.tar.xz')));
    lines.push(`${corrupt && a === ARCH ? sha('something else') : real}  ${name}.tar.xz`);
  }
  lines.push(`${sha('x')}  node-v22.99.0-darwin-arm64.tar.xz`);
  fs.writeFileSync(path.join(dir, 'SHASUMS256.txt'), lines.join('\n') + '\n');
}
// output to a file, not a pipe: the PM2 daemon the installer starts inherits the descriptors and would hold a pipe open
// and run asynchronously: the local release function answers from this same process
const runBoot = (args, env = {}) => new Promise((resolve) => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'boot-log-')), 'out'); const fd = fs.openSync(log, 'w');
  const c = cp.spawn('sh', [BOOT, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', fd, fd] });
  const t = setTimeout(() => c.kill('SIGKILL'), 600000);
  c.on('exit', (status) => { clearTimeout(t); fs.closeSync(fd); resolve({ status, stdout: fs.readFileSync(log, 'utf8'), stderr: '' }); });
});

test('bootstrap installs Node.js 22 only when the tarball matches SHASUMS256.txt; a second run leaves it; a mismatch is refused unpacked', async () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'nodedist-')); fakeNodeDist(dist);
  const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'prefix-'));
  const r = await runBoot(['--dry-run', '--steps', 'node', '--prefix', prefix, '--node-dist', 'file://' + dist]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`node-v22\\.99\\.0-linux-${ARCH}\\.tar\\.xz sha256 verified`));
  assert.strictEqual(cp.execFileSync(path.join(prefix, 'bin', 'node'), ['-v'], { encoding: 'utf8' }).trim(), 'v22.99.0');
  assert.ok(fs.lstatSync(path.join(prefix, 'bin', 'node')).isSymbolicLink(), 'linked, so a new version replaces it in one step');
  const again = await runBoot(['--dry-run', '--steps', 'node', '--prefix', prefix, '--node-dist', 'file://' + dist]);
  assert.strictEqual(again.status, 0); assert.match(again.stdout, /already in/); assert.doesNotMatch(again.stdout, /sha256 verified/);
  const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'nodedist-bad-')); fakeNodeDist(bad, { corrupt: true });
  const p2 = fs.mkdtempSync(path.join(os.tmpdir(), 'prefix-'));
  const b = await runBoot(['--dry-run', '--steps', 'node', '--prefix', p2, '--node-dist', 'file://' + bad]);
  assert.notStrictEqual(b.status, 0); assert.match(b.stdout, /does not match its sha256 in SHASUMS256\.txt: refused, nothing unpacked/);
  assert.ok(!fs.existsSync(path.join(p2, 'lib', 'nodejs')) && !fs.existsSync(path.join(p2, 'bin', 'node')), 'nothing unpacked');
});

test('bootstrap system steps in --dry-run: unattended upgrades, the systemd unit (Restart=always, as the user, pm2 resurrect), no secret', async () => {
  const r = await runBoot(['--dry-run', '--steps', 'system,user,service']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /would run: apt-get .* install -y -q ca-certificates curl tar xz-utils unattended-upgrades/);
  assert.match(r.stdout, /APT::Periodic::Unattended-Upgrade "1";/);
  assert.match(r.stdout, /swap not needed|2 GB swap/);
  const unit = r.stdout.slice(r.stdout.indexOf('chronos-engine.service (mode 644)'));
  for (const l of ['Type=forking', `User=${os.userInfo().username}`, 'Restart=always', 'ExecStart=/usr/local/lib/chronos/boot.sh', 'WantedBy=multi-user.target']) assert.match(unit, new RegExp(`^\\s*${l}$`, 'm'), l);
  assert.match(unit, /^\s*PIDFile=\S+\/pm2\.pid$/m);
  assert.match(r.stdout, /resurrect/); assert.match(r.stdout, /engine\.stopped/, 'a stopped engine stays stopped at boot');
  assert.match(r.stdout, /would run: systemctl enable --now chronos-engine/);
  assert.match(r.stdout, /chronos env restore --from <phone>/); assert.match(r.stdout, /-m 600/);
  assert.match(r.stdout, /chronos cloud check/);
});

// ── the release: a local release function, signatures checked as the real one does ──────────────────────────────
function releaseArchive() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-rel-')); const dir = path.join(tmp, 'chronos-console'); fs.mkdirSync(dir);
  const t = cp.spawnSync('tar', ['cf', '-', '--exclude=./node_modules', '--exclude=./data', '--exclude=./SEAL.json', '.'], { cwd: ROOT, maxBuffer: 1 << 30 });
  cp.spawnSync('tar', ['xf', '-'], { cwd: dir, input: t.stdout, maxBuffer: 1 << 30 });
  const file = path.join(tmp, 'chronos-console.tgz'); cp.execFileSync('tar', ['czf', file, '-C', tmp, 'chronos-console']);
  return { file, version: require('../package.json').version };
}
function releaseServer({ archive, version, latestSha, downloadSha }) {
  const data = fs.readFileSync(archive); const real = sha(data); const hits = { download: 0, file: 0 };
  const verify = (pub, msg, sig) => { try { return crypto.verify(null, Buffer.from(msg), crypto.createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' }), Buffer.from(sig, 'base64')); } catch (_) { return false; } };
  const srv = http.createServer((q, r) => { let raw = ''; q.on('data', (d) => { raw += d; }); q.on('end', () => {
    const send = (st, b) => { r.writeHead(st, { 'content-type': 'application/json' }); r.end(JSON.stringify(b)); };
    const u = new URL(q.url, 'http://x');
    if (q.method === 'GET' && u.pathname === '/file') { hits.file++; r.writeHead(200); return r.end(data); }
    if (q.method === 'GET') { if (u.searchParams.get('f') !== 'device.cjs') return send(404, { error: 'not found' }); r.writeHead(200); return r.end(fs.readFileSync(path.join(ROOT, 'lib', 'device.cjs'))); }
    const b = JSON.parse(raw || '{}');
    if (b.op === 'enroll') return verify(b.pubkey, `enroll.${b.ts}.${b.pubkey}.${b.name}`, b.sig) ? send(200, { ok: true, status: 'approved', code: 'TEST-CODE' }) : send(401, { error: 'bad signature' });
    if (!verify(q.headers['x-device-pub'], `${q.headers['x-chronos-ts']}.${raw}`, q.headers['x-chronos-sig'])) return send(401, { error: 'bad signature' });
    if (b.op === 'status') return send(200, { ok: true, status: 'approved', code: 'TEST-CODE' });
    if (b.op === 'latest') return send(200, { ok: true, latest: { version, sha256: latestSha || real, size_bytes: data.length } });
    if (b.op === 'download') { hits.download++; return send(200, { ok: true, url: `http://127.0.0.1:${srv.address().port}/file`, sha256: downloadSha || real, size: data.length }); }
    send(400, { error: 'unknown op' });
   return null; }); });
  return new Promise((res) => { srv.listen(0, '127.0.0.1', () => res({ srv, hits, base: `http://127.0.0.1:${srv.address().port}/release` })); });
}
function userEnv(base) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-user-'));
  return { home, env: { HOME: home, PM2_HOME: path.join(home, '.pm2'), CHRONOS_RELEASE_BASE: base, CHRONOS_DEVICE_KEY: path.join(home, '.chronos', 'device.key'), CHRONOS_DEVICE_NAME: 'oracle-test', CHRONOS_DATA_DIR: '', ENV_FILE: '' } };
}
const appDir = (home) => path.join(home, 'workspaces', 'chronos-master-workspace', 'chronos-console');
const pm2Kill = (env) => { if (pm2Bin) try { cp.spawnSync(pm2Bin, ['kill'], { env: { ...process.env, ...env }, timeout: 60000, stdio: 'ignore' }); } catch (_) { /* gone */ } };

test('bootstrap release: enrolls, downloads, verifies sha256, installs with the PM2 engine, role primary, cloud marker; a second run changes nothing', { skip: pm2Bin ? false : 'PM2 not installed here', timeout: 900000 }, async () => {
  const rel = releaseArchive();
  const { srv, hits, base } = await releaseServer({ archive: rel.file, version: rel.version });
  const { home, env } = userEnv(base);
  try {
    const r = await runBoot(['--dry-run', '--steps', 'release'], env);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`v${rel.version.replace(/\./g, '\\.')} downloaded · sha256 [0-9a-f]{64} verified`));
    assert.match(r.stdout, /approved · pairing code TEST-CODE/);
    const app = appDir(home);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).version, rel.version);
    assert.strictEqual(fs.readFileSync(path.join(home, '.chronos', 'role'), 'utf8').trim(), 'primary');
    assert.ok(CL.isCloudVm({ home }), 'cloud marker written: automatic updates install here');
    assert.match(fs.readFileSync(path.join(home, '.chronos', 'bootstrap.status'), 'utf8'), /primary/);
    assert.ok(fs.existsSync(path.join(app, 'data', 'pm2.config.cjs')), 'the background engine was installed');
    const list = JSON.parse(cp.execFileSync(pm2Bin, ['jlist'], { env: { ...process.env, ...env }, encoding: 'utf8' }).replace(/^[^[]*/, ''));
    assert.ok(list.some((a) => a.name === 'chronos-engine'), 'the engine runs under PM2');
    assert.ok(fs.readFileSync(path.join(env.PM2_HOME, 'dump.pm2'), 'utf8').includes('chronos-engine'), 'saved for pm2 resurrect at boot');
    assert.strictEqual(cp.spawnSync(process.execPath, [path.join(app, 'bin', 'chronos.cjs'), 'verify'], { env: { ...process.env, ...env }, encoding: 'utf8' }).status, 0, 'installed code matches its seal');
    assert.strictEqual(hits.download, 1);
    const again = await runBoot(['--dry-run', '--steps', 'release'], env);
    assert.strictEqual(again.status, 0, again.stdout + again.stderr);
    assert.match(again.stdout, /is installed and the newest/);
    assert.strictEqual(hits.download, 1, 'nothing downloaded twice');
  } finally { pm2Kill(env); srv.close(); }
});

test('bootstrap release refuses an archive whose sha256 differs (in the download and in the newest-release answer); nothing unpacked', { timeout: 300000 }, async () => {
  const rel = releaseArchive();
  for (const over of [{ downloadSha: sha('another file') }, { latestSha: sha('another file') }]) {
    const { srv, base } = await releaseServer({ archive: rel.file, version: rel.version, ...over });
    const { home, env } = userEnv(base);
    try {
      const r = await runBoot(['--dry-run', '--steps', 'release'], env);
      assert.notStrictEqual(r.status, 0, 'refused: ' + JSON.stringify(over));
      assert.match(r.stdout + r.stderr, over.downloadSha ? /does not match the published/ : /does not match the published .*: refused, nothing unpacked/);
      assert.ok(!fs.existsSync(appDir(home)), 'nothing unpacked');
      assert.deepStrictEqual(fs.readdirSync(path.join(home, '.cache', 'chronos-bootstrap')).filter((f) => f.endsWith('.tgz')), [], 'the refused archive is deleted');
    } finally { srv.close(); }
  }
});
