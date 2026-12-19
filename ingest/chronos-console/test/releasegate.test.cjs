'use strict';
// The release gate runs every check in a fixed order and never reports a skipped check as passed; the server record
// matches the functions and schema being shipped; the default branch is compared with the version being released, so a
// release cannot ship while main sits at an older version. Real counterpart: the deployed functions themselves
// (portal-backend in chronos verify-real) and chronos build, which refuses to pack code that differs from its seal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const G = require('../lib/releasegate.cjs');
const RB = require('../lib/releasebranch.cjs');

const GIT = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;

test('release gate: all sixteen checks, in order; the shipped server is what was deployed', () => {
  assert.deepStrictEqual(G.STEPS.map((s) => s[0]), ['version', 'default-branch', 'syntax', 'docs', 'settings', 'contract', 'server', 'counterparts', 'hardcoded-prices', 'planted-bugs', 'install', 'vocabulary', 'openwork', 'ship-ready', 'tests', 'stable']);
  const rec = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'server', 'DEPLOYED.json'), 'utf8'));
  const now = G.serverFingerprint();
  const pending = [...(rec.schema !== now.schema ? ['schema.sql'] : []), ...Object.keys(now.functions).filter((f) => rec.functions[f] !== now.functions[f])];
  assert.deepStrictEqual({ schema: rec.schema, functions: rec.functions }, now, `server/DEPLOYED.json records what is really deployed; deploy ${pending.join(', ') || 'the changed server files'} before the record changes`);
  const r = G.check({ only: ['version', 'contract', 'server'] });
  assert.deepStrictEqual(r.results.map((x) => [x.id, x.ok]), [['version', true], ['contract', true], ['server', true]]);
  assert.strictEqual(G.check({ only: ['no-such-check'] }).results.length, 0);
});

test('a check name that is no step fails the gate: nothing ran, so nothing passed', () => {
  // `chronos release-check --help` ran zero checks and printed "✓ release gate passed"
  const none = G.check({ only: ['no-such-check'] });
  assert.deepStrictEqual([none.results.length, none.unknown, none.ok], [0, ['no-such-check'], false]);
  const mixed = G.check({ only: ['version', '--help'] });
  assert.deepStrictEqual([mixed.results.map((x) => [x.id, x.ok]), mixed.unknown, mixed.ok], [[['version', true]], ['--help'], false]);
  const one = G.check({ only: ['version'] });
  assert.deepStrictEqual([one.unknown, one.ok], [[], true]);
});

test('the default branch is measured in CHANGELOG order, and only the release in preparation may be missing from it', () => {
  const order = ['2.9.63', '2.9.62', '2.9.61', '2.9.60'];
  assert.deepStrictEqual(RB.versions('## 2.9.63 — a\n## 2.9.62 — b\n\n## not a version\n## 2.9\n'), ['2.9.63', '2.9.62']);
  assert.deepStrictEqual(RB.verdict({ version: '2.9.63', mainVersion: '2.9.63', order }), { state: 'current', behind: 0 });
  assert.deepStrictEqual(RB.verdict({ version: '2.9.63', mainVersion: '2.9.62', order }), { state: 'preparing', behind: 1 });
  assert.deepStrictEqual(RB.verdict({ version: '2.9.63', mainVersion: '2.9.60', order }), { state: 'behind', behind: 3 });
  assert.deepStrictEqual(RB.verdict({ version: '2.9.62', mainVersion: '2.9.63', order }), { state: 'ahead', behind: -1 });
  assert.strictEqual(RB.verdict({ version: '2.9.63', mainVersion: '1.0.0', order }).state, 'unknown');
  assert.strictEqual(RB.verdict({ version: '9.9.9', mainVersion: '2.9.63', order }).state, 'unknown');
  assert.strictEqual(RB.verdict({ version: '2.9.63', mainVersion: null, order }).state, 'unknown');
});

test('a copy with no repository says "not checked" instead of passing or failing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-norepo-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '2.9.63' }));
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '## 2.9.63 — 2026-12-01\n');
    const r = RB.check({ root: dir, version: '2.9.63' });
    assert.strictEqual(r.ok, true);
    assert.match(r.detail, /^not checked: /);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a default branch more than one release behind fails the gate, and one release behind is the release being prepared', { skip: GIT ? false : 'git is not installed' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-main-'));
  const git = (...args) => { const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout; };
  const write = (version) => {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }) + '\n');
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), ['2.9.63', '2.9.62', '2.9.61', '2.9.60'].map((v) => `## ${v} — 2026-12-01`).join('\n') + '\n');
  };
  try {
    git('init', '-q'); git('symbolic-ref', 'HEAD', 'refs/heads/main');
    git('config', 'user.email', 'gate@example.com'); git('config', 'user.name', 'gate');
    write('2.9.60'); git('add', '.'); git('commit', '-q', '-m', '2.9.60');
    const behind = RB.check({ root: dir, version: '2.9.63' });
    assert.strictEqual(behind.ok, false, 'three releases behind is refused');
    assert.match(behind.detail, /main is at v2\.9\.60, 3 releases behind v2\.9\.63/);
    assert.match(behind.fix, /RELEASING\.md step 9/);
    write('2.9.62'); git('add', '.'); git('commit', '-q', '-m', '2.9.62');
    const preparing = RB.check({ root: dir, version: '2.9.63' });
    assert.strictEqual(preparing.ok, true);
    assert.match(preparing.detail, /the release being prepared/);
    write('2.9.63'); git('add', '.'); git('commit', '-q', '-m', '2.9.63');
    assert.match(RB.check({ root: dir, version: '2.9.63' }).detail, /main is at v2\.9\.63/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the sealed library set is what vendor/deps.tgz ships: the production closure, not a dev tree beside it', () => {
  const I = require('../lib/integrity.cjs');
  const listed = spawnSync('tar', ['tzf', path.join(I.ROOT, 'vendor', 'deps.tgz')], { encoding: 'utf8' });
  assert.strictEqual(listed.status, 0, listed.stderr);
  const inBundle = [...new Set(listed.stdout.split('\n').map((l) => l.match(/^(?:\.\/)?((?:@[^/]+\/)?[^/]+)\/package\.json$/)).filter(Boolean).map((m) => m[1]))].sort();
  const sealed = I.depPackages().map((k) => k.replace(/^node_modules\//, '')).sort();
  assert.ok(inBundle.length >= 7, 'the bundle ships the runtime packages: ' + inBundle.join(', '));
  assert.deepStrictEqual(sealed, inBundle, 'the seal records exactly the packages the bundle unpacks');
  assert.ok(sealed.includes('ethers'), 'ethers is the runtime the console loads');
  assert.ok(!sealed.some((n) => /playwright/.test(n)), 'a dev-only tree is not part of the production closure');
});

test('the seal lists POLICIES.md because chronos build ships it, so an install never calls it foreign', () => {
  const I = require('../lib/integrity.cjs');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-repo-'));
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-nopolicy-'));
  try {
    fs.writeFileSync(path.join(repo, 'POLICIES.md'), '# policies\n');
    assert.ok(I.shippedFiles({ repo }).includes('POLICIES.md'), 'the file the build copies in is listed as shipped');
    // where the file sits decides the check: the release tree keeps it one level up (the fallback adds it), an installed
    // copy carries it inside the console folder (it is already there). Either way it is listed, never foreign.
    if (I.allFiles().includes('POLICIES.md')) assert.ok(I.shippedFiles({ repo: empty }).includes('POLICIES.md'), 'an installed copy ships the policy file inside its own folder');
    else assert.ok(!I.shippedFiles({ repo: empty }).includes('POLICIES.md'), 'a repository without the file adds nothing');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); fs.rmSync(empty, { recursive: true, force: true }); }
});

test('the install check requires a plain verify: an archive that fails it is not installable', () => {
  const IC = require('../lib/installcheck.cjs');
  const make = (script) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-arch-'));
    const app = path.join(dir, 'chronos-console');
    fs.mkdirSync(path.join(app, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(app, 'vendor'), { recursive: true });
    fs.writeFileSync(path.join(app, 'bin', 'chronos.cjs'), script);
    fs.mkdirSync(path.join(dir, 'bundle', 'ethers'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bundle', 'ethers', 'package.json'), '{"name":"ethers"}');
    assert.strictEqual(spawnSync('tar', ['-czf', path.join(app, 'vendor', 'deps.tgz'), '-C', path.join(dir, 'bundle'), '.'], { encoding: 'utf8' }).status, 0);
    const archive = path.join(dir, 'a.tgz');
    assert.strictEqual(spawnSync('tar', ['-czf', archive, '-C', dir, 'chronos-console'], { encoding: 'utf8' }).status, 0);
    return { archive, dir };
  };
  const ok = make("process.stdout.write('✓ integrity: 184 code files + 7 libraries match the seal\\n');");
  const bad = make("process.stdout.write('✗ integrity: code differs from the seal\\n'); process.exit(1);");
  try {
    const pass = IC.checkArchive(ok.archive);
    assert.strictEqual(pass.ok, true, pass.detail);
    assert.match(pass.detail, /match the seal/);
    const fail = IC.checkArchive(bad.archive);
    assert.strictEqual(fail.ok, false, 'an archive whose verify exits 1 is not installable');
    assert.match(fail.detail, /code differs/);
  } finally { for (const x of [ok, bad]) fs.rmSync(x.dir, { recursive: true, force: true }); }
});
