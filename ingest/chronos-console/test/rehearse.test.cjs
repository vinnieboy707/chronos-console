// PURPOSE: Rehearse.test module or file in chronos-console.
'use strict';
// chronos rehearse: the install and the upgrade a device performs, run on the archives themselves. The archive is
// unpacked where go.sh puts it and checked before install.sh's reseal can hide a difference, the real installer runs,
// and the upgrade must carry .env and data/ through and re-verify. Real counterpart: the archives chronos build ships
// (release checklist step 7), run with `chronos rehearse`.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const R = require('../lib/rehearse.cjs');

// a stand-in console: enough of verify/doctor/release-check/version to run the harness's own steps, nothing else
const FAKE = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const v = require(path.join(__dirname, '..', 'package.json')).version;
const cmd = process.argv[2] || '';
if (cmd === 'verify') {
  // --install is the check before any library exists: only the plain verify can be made to fail here
  const f = process.argv.includes('--install') ? 0 : Number(process.env.FAKE_VERIFY || 0);
  console.log(f ? '  ✗ integrity: code differs from the seal' : '  ✓ integrity: 3 code files + 1 libraries match the seal from 2026-12-01T00:00:00.000Z');
  process.exit(f);
}
if (cmd === 'doctor') {
  console.log('\\n◆ CHRONOS doctor\\n');
  console.log('  .env           ' + (fs.existsSync(path.join(__dirname, '..', '.env')) ? '.env' : 'NOT FOUND'));
  console.log('  ✓ integrity: 3 code files + 1 libraries match the seal from 2026-12-01T00:00:00.000Z');
  console.log('\\n  ✓ all settings valid: run  chronos\\n');
  process.exit(0);
}
if (cmd === 'release-check') {
  const f = process.env.FAKE_GATE === '1';
  console.log(f ? '  ✗ tests         the full suite passes: 1 failing' : '  ✓ release gate passed');
  process.exit(f ? 1 : 0);
}
console.log('chronos v' + v);
`;

const tmp = (_p) => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-rehearse-test-'));
const write = (p, s, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); if (mode) fs.chmodSync(p, mode); };

/** a real .tgz shaped like a release, with a stand-in console and installer */
function fake(dir, version, opts = {}) {
  const stage = fs.mkdtempSync(path.join(dir, 'stage-'));
  const app = path.join(stage, 'chronos-console');
  write(path.join(app, 'bin', 'chronos.cjs'), FAKE);
  write(path.join(app, 'package.json'), JSON.stringify({ name: 'chronos-console', version }) + '\n');
  write(path.join(app, 'install.sh'), opts.install || '#!/bin/sh\nprintf ran >> install-ran.txt\nexit 0\n');
  const bundle = path.join(stage, 'bundle');
  write(path.join(bundle, 'ethers', 'package.json'), '{"name":"ethers","version":"6.17.0"}\n');
  fs.mkdirSync(path.join(app, 'vendor'), { recursive: true });
  const t = spawnSync('tar', ['-czf', path.join(app, 'vendor', 'deps.tgz'), '-C', bundle, '.'], { encoding: 'utf8' });
  assert.strictEqual(t.status, 0, t.stderr);
  for (const [rel, body] of opts.extra || []) write(path.join(app, rel), body);
  const file = path.join(dir, `chronos-console-${version}.tgz`);
  const c = spawnSync('tar', ['-czf', file, '-C', stage, 'chronos-console'], { encoding: 'utf8' });
  assert.strictEqual(c.status, 0, c.stderr);
  fs.rmSync(stage, { recursive: true, force: true });
  return { file, version };
}

const withEnv = (k, v, fn) => {
  const had = Object.prototype.hasOwnProperty.call(process.env, k), old = process.env[k];
  if (v === undefined) delete process.env[k]; else process.env[k] = v;
  try { return fn(); } finally { if (had) process.env[k] = old; else delete process.env[k]; }
};

test('rehearse takes the newest archive and the release it upgrades from, by version and not by name', () => {
  const dir = tmp();
  try {
    for (const v of ['2.9.9', '2.9.10', '2.9.11']) fs.writeFileSync(path.join(dir, `chronos-console-${v}.tgz`), '');
    fs.writeFileSync(path.join(dir, 'not-an-archive.tgz'), '');
    fs.writeFileSync(path.join(dir, 'chronos-console-2.9.12.tgz.bak'), '');
    assert.deepStrictEqual(R.archives(dir).map((a) => a.version), ['2.9.9', '2.9.10', '2.9.11'], '2.9.10 comes after 2.9.9, not before it');
    const p = R.pick({ dirs: [dir] });
    assert.deepStrictEqual([p.newest.version, p.previous.version], ['2.9.11', '2.9.10']);
    const ordered = R.pick({ files: [path.join(dir, 'chronos-console-2.9.9.tgz'), path.join(dir, 'chronos-console-2.9.11.tgz')] });
    assert.deepStrictEqual([ordered.newest.version, ordered.previous.version], ['2.9.11', '2.9.9'], 'the order they are typed in does not matter');
    assert.match(R.pick({ files: [path.join(dir, 'not-an-archive.tgz')] }).error, /not named chronos-console/);
    assert.match(R.pick({ files: [path.join(dir, 'chronos-console-9.9.9.tgz')] }).error, /does not exist/);
    assert.match(R.pick({ dirs: [tmp()] }).error, /no chronos-console/);
    const one = tmp();
    try {
      fs.writeFileSync(path.join(one, 'chronos-console-2.9.11.tgz'), '');
      assert.strictEqual(R.pick({ dirs: [one] }).previous, null, 'one archive is not an upgrade');
    } finally { fs.rmSync(one, { recursive: true, force: true }); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an archive that carries .env, data, node_modules or a log is refused; code-only is accepted', () => {
  const dir = tmp();
  try {
    const dirty = fake(dir, '2.9.9', { extra: [['.env', 'SECRET=1\n'], ['data/live.json', '{}\n'], ['node_modules/ethers/package.json', '{}'], ['data/engine.log', 'x\n']] });
    const bad = R.contents(dirty.file);
    assert.strictEqual(bad.ok, false);
    // each family is refused on its own: a tar's listing order is not stable, so the combined archive's
    // "first three leaks" cannot be asserted by name (that assertion failed on entry order, not on a leak)
    for (const [rel, body, token] of [['.env', 'SECRET=1\n', '.env'], ['data/live.json', '{}\n', 'data/live.json'], ['node_modules/ethers/package.json', '{}', 'node_modules'], ['data/engine.log', 'x\n', 'engine.log']]) {
      const one = R.contents(fake(dir, '2.9.8', { extra: [[rel, body]] }).file);
      assert.strictEqual(one.ok, false, `${rel} is refused`);
      assert.ok(one.detail.includes(token), `${rel} is named in the refusal: ${one.detail}`);
    }
    assert.match(bad.fix, /chronos build/);
    assert.strictEqual(R.contents(fake(dir, '2.9.10').file).ok, true);
    const empty = path.join(dir, 'empty.tgz');
    write(path.join(dir, 'empty', 'nothing.txt'), 'x');
    assert.strictEqual(spawnSync('tar', ['-czf', empty, '-C', path.join(dir, 'empty'), '.'], { encoding: 'utf8' }).status, 0);
    assert.match(R.contents(empty).detail, /no chronos-console\/bin\/chronos\.cjs/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a fresh install runs the steps a device does, in order, and the real installer really ran', () => {
  const dir = tmp();
  try {
    const home = path.join(dir, 'home');
    const fresh = R.installFresh({ file: fake(dir, '2.9.10').file, dir: path.join(dir, 'dev'), home });
    assert.deepStrictEqual(fresh.steps.map((s) => s.id), ['contents', 'extract', 'version', 'seal (before the libraries exist)', 'libraries', 'verify', 'install.sh', 'verify after install.sh', 'doctor', 'release-check']);
    assert.strictEqual(fresh.ok, true, fresh.steps.filter((s) => !s.ok).map((s) => s.id + ': ' + s.detail).join('; '));
    assert.ok(fs.existsSync(path.join(fresh.app, 'install-ran.txt')), 'install.sh ran');
    assert.ok(fs.existsSync(path.join(fresh.app, 'node_modules', 'ethers', 'package.json')), 'the libraries came from the bundle');
    assert.deepStrictEqual([R.deviceEnv(home).HOME, R.deviceEnv(home).PREFIX], [home, path.join(home, '.local')], 'install.sh writes its launcher into the rehearsal home, never the real PATH');
    // a plain verify that fails stops the install there: no installer, no gate, so nothing is resealed over it
    const failed = withEnv('FAKE_VERIFY', '1', () => R.installFresh({ file: fake(dir, '2.9.11').file, dir: path.join(dir, 'dev2'), home }));
    assert.strictEqual(failed.ok, false);
    assert.deepStrictEqual(failed.steps.map((s) => s.id), ['contents', 'extract', 'version', 'seal (before the libraries exist)', 'libraries', 'verify']);
    assert.strictEqual(failed.steps[5].ok, false);
    assert.ok(!failed.steps.some((s) => s.id === 'release-check'), 'a failed verify never reaches the gate');
    // a red gate fails the install, and says which check
    const red = withEnv('FAKE_GATE', '1', () => R.installFresh({ file: fake(dir, '2.9.12').file, dir: path.join(dir, 'dev3'), home }));
    assert.strictEqual(red.ok, false);
    assert.match(red.steps[red.steps.length - 1].detail, /tests/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the upgrade extracts the new archive over the old one and keeps .env and data/', () => {
  const dir = tmp();
  try {
    const home = path.join(dir, 'home');
    const from = fake(dir, '2.9.9'), to = fake(dir, '2.9.10');
    const base = R.installFresh({ file: from.file, dir: path.join(dir, 'dev'), home });
    assert.strictEqual(base.ok, true, base.steps.map((s) => s.id).join(','));
    const up = R.simulateUpgrade({ app: base.app, dir: path.join(dir, 'dev'), from, to, home });
    assert.strictEqual(up.ok, true, up.steps.filter((s) => !s.ok).map((s) => s.id + ': ' + s.detail).join('; '));
    assert.deepStrictEqual(up.steps.map((s) => s.id), ['the previous release is installed', 'an older release to upgrade from', 'the new archive extracts over it', 'install.sh', 'version', 'verify', 'your .env and data/ survived', 'doctor', 'release-check']);
    assert.strictEqual(fs.readFileSync(path.join(base.app, '.env'), 'utf8'), '# what the settings were before the upgrade\nCHRONOS_REHEARSE_KEPT=yes\n');
    assert.strictEqual(fs.readFileSync(path.join(base.app, 'data', 'live.json'), 'utf8'), '{"kept":"through an upgrade"}\n');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(base.app, 'package.json'), 'utf8')).version, '2.9.10');
    // the same version twice is not an upgrade
    const same = R.simulateUpgrade({ app: base.app, dir: path.join(dir, 'dev'), from: to, to, home });
    assert.strictEqual(same.ok, false);
    assert.match(same.steps[1].detail, /needs an older one/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an upgrade whose installer touches .env is caught instead of reported as a clean upgrade', () => {
  const dir = tmp();
  try {
    const home = path.join(dir, 'home');
    const from = fake(dir, '2.9.9');
    const to = fake(dir, '2.9.10', { install: '#!/bin/sh\nrm -f .env\nprintf ran >> install-ran.txt\nexit 0\n' });
    const base = R.installFresh({ file: from.file, dir: path.join(dir, 'dev'), home });
    assert.strictEqual(base.ok, true);
    const up = R.simulateUpgrade({ app: base.app, dir: path.join(dir, 'dev'), from, to, home });
    assert.strictEqual(up.ok, false, 'losing the owner\'s settings is not a clean upgrade');
    const kept = up.steps.find((s) => s.id === 'your .env and data/ survived');
    assert.strictEqual(kept.ok, false);
    assert.match(kept.detail, /\.env CHANGED/);
    assert.deepStrictEqual(up.steps.slice(-1).map((s) => s.id), ['your .env and data/ survived'], 'the run stops at the loss');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the whole rehearsal keeps the tree when a step fails and removes it when every step passes', () => {
  const dir = tmp();
  try {
    const good = [fake(dir, '2.9.9'), fake(dir, '2.9.10')];
    const ok = R.run({ files: good.map((x) => x.file), ledger: path.join(dir, 'rehearsals.json') });
    assert.strictEqual(ok.ok, true, ok.results.filter((r) => !r.ok).map((r) => r.id + ': ' + r.detail).join('; '));
    assert.strictEqual(ok.work, null, 'a green rehearsal leaves nothing behind');
    assert.ok(ok.results.some((r) => r.id === 'upgrade: release-check'), 'the upgraded copy was gated again');
    const broken = fake(dir, '2.9.11', { install: '#!/bin/sh\necho "✗ archive matches its seal" >&2\nexit 1\n' });
    const bad = R.run({ files: [broken.file, good[1].file], ledger: path.join(dir, 'rehearsals.json') });
    assert.strictEqual(bad.ok, false);
    assert.ok(bad.work && fs.existsSync(bad.work), 'the failed tree is kept for inspection: ' + bad.work);
    assert.ok(bad.results.some((r) => r.id === 'upgrade' && /not run/.test(r.detail)), 'no upgrade over a release that did not install');
    fs.rmSync(bad.work, { recursive: true, force: true });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a green rehearsal signs off the archive by sha256, and only those exact bytes count as approved', () => {
  const dir = tmp();
  const ledger = path.join(dir, '.chronos', 'rehearsals.json');
  try {
    const from = fake(dir, '2.9.9'), to = fake(dir, '2.9.10');
    const ran = R.run({ files: [from.file, to.file], ledger });
    assert.strictEqual(ran.ok, true, ran.results.filter((r) => !r.ok).map((r) => r.id + ': ' + r.detail).join('; '));
    const digest = crypto.createHash('sha256').update(fs.readFileSync(to.file)).digest('hex');
    assert.strictEqual(ran.signed.version, '2.9.10');
    assert.strictEqual(ran.signed.sha256, digest, 'the sign-off is the archive\'s own sha256, not its name');
    assert.strictEqual(fs.statSync(ledger).mode & 0o777, 0o600, 'the record is readable by its owner only');
    const yes = R.approval(to.file, { ledger });
    assert.strictEqual(yes.ok, true);
    assert.strictEqual(yes.entry.version, '2.9.10');
    // the same version packed again is a different archive, and it was never rehearsed
    fs.mkdirSync(path.join(dir, 'rebuilt'), { recursive: true });
    const rebuilt = fake(path.join(dir, 'rebuilt'), '2.9.10', { extra: [['lib/extra.cjs', '// rebuilt after the rehearsal\n']] });
    const no = R.approval(rebuilt.file, { ledger });
    assert.strictEqual(no.ok, false, 'a rebuilt archive must not ride on the rehearsal of the one before it');
    assert.match(no.detail, /not the v2\.9\.10 a rehearsal signed off on/);
    assert.ok(no.detail.includes(no.sha256) && no.detail.includes(digest), 'both sha256 values are named');
    assert.match(no.fix, /chronos rehearse chronos-console-2\.9\.10\.tgz/);
    // an archive no rehearsal has seen at all
    assert.match(R.approval(fake(dir, '2.9.11').file, { ledger }).detail, /no rehearsal has approved this archive \(v2\.9\.11, sha256 /);
    // a record that cannot be read approves nothing
    write(ledger, 'not json');
    assert.match(R.approval(to.file, { ledger }).detail, /not valid JSON/);
    // and a red rehearsal signs nothing off: step 7 is a verdict, not a run
    const redLedger = path.join(dir, 'red.json');
    const red = withEnv('FAKE_GATE', '1', () => R.run({ files: [from.file, fake(dir, '2.9.12').file], ledger: redLedger }));
    assert.strictEqual(red.ok, false);
    assert.strictEqual(red.signed, null);
    assert.strictEqual(fs.existsSync(redLedger), false, 'a rehearsal that did not pass approves nothing');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('chronos publish refuses an archive no rehearsal approved, and sends the one it signed off on', async () => {
  const dir = tmp();
  const home = path.join(dir, 'home');
  const ledger = path.join(home, '.chronos', 'rehearsals.json');
  const bin = path.join(__dirname, '..', 'bin', 'chronos.cjs');
  // a device's HOME, its own device key, and a release service that refuses every connection until one is listening
  const env = { ...process.env, HOME: home, CHRONOS_DEVICE_KEY: path.join(home, '.chronos', 'device.key'), CHRONOS_RELEASE_BASE: 'http://127.0.0.1:9/release' };
  try {
    const tgz = fake(dir, '2.9.10', { extra: [['go.sh', '#!/bin/sh\n'], ['lib/device.cjs', '// travels with the release\n']] });
    const refused = spawnSync(process.execPath, [bin, 'publish', tgz.file], { encoding: 'utf8', env, timeout: 60000 });
    assert.strictEqual(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stdout, /no rehearsal has approved this archive/);
    assert.match(refused.stdout, /chronos rehearse chronos-console-2\.9\.10\.tgz/);
    assert.match(refused.stdout, /nothing was published/);
    // the bytes a rehearsal signed off on go through
    R.signOff({ file: tgz.file, version: '2.9.10', ledger });
    const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, version: '2.9.10' })); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      // spawned, not spawnSync: the release service answers from this process, and a blocked event loop would hang it
      const sent = await new Promise((resolve) => {
        const child = spawn(process.execPath, [bin, 'publish', tgz.file], { env: { ...env, CHRONOS_RELEASE_BASE: `http://127.0.0.1:${server.address().port}/release` } });
        let out = '';
        child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
        const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
        child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, out }); });
      });
      assert.strictEqual(sent.status, 0, sent.out);
      assert.match(sent.out, /published v2\.9\.10/);
      assert.match(sent.out, /rehearsed: sha256 /);
    } finally { await new Promise((r) => server.close(r)); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
