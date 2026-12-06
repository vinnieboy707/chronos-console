'use strict';
// Install step 1 (2.9.23): `chronos verify --install` checks the code against the seal; the libraries are replaced from
// the sealed bundle in step 2 and checked then. An older or hand-changed node_modules used to stop every update.
// Runs on a copy of this folder sealed exactly as a release is; the real counterpart is `chronos update` on your
// device (install.sh runs these same two checks).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const cp = require('child_process');

const ROOT = path.join(__dirname, '..');

function releaseCopy() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-install-')); const dir = path.join(tmp, 'chronos-console');
  fs.mkdirSync(dir);
  const tarOut = cp.spawnSync('tar', ['cf', '-', '--exclude=./node_modules', '--exclude=./data', '--exclude=./SEAL.json', '.'], { cwd: ROOT, maxBuffer: 1 << 30 });
  cp.spawnSync('tar', ['xf', '-'], { cwd: dir, input: tarOut.stdout, maxBuffer: 1 << 30 });
  fs.mkdirSync(path.join(dir, 'node_modules'));
  cp.execFileSync('tar', ['xzf', path.join(dir, 'vendor', 'deps.tgz'), '-C', path.join(dir, 'node_modules')]);
  const run = (...args) => cp.spawnSync(process.execPath, ['bin/chronos.cjs', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, CHRONOS_DATA_DIR: path.join(tmp, 'data') }, timeout: 120000 });
  const s = run('seal', '--yes'); assert.strictEqual(s.status, 0, 'sealed like a release: ' + s.stdout + s.stderr);
  run('unlock');
  return { tmp, dir, run };
}

test('install step 1 passes with old libraries (they are replaced next) but stops on changed code; the full check still sees the libraries', () => {
  const { tmp, dir, run } = releaseCopy();
  try {
    assert.strictEqual(run('verify').status, 0, 'a fresh install from the bundle matches its seal');
    // an older or hand-changed node_modules, as on a phone after npm installs or a folder sync
    // files a full npm install adds (not in the bundle) are not loaded and don't count
    fs.writeFileSync(path.join(dir, 'node_modules', 'ethers', 'extra.js'), 'module.exports = 1;\n');
    assert.strictEqual(run('verify').status, 0, 'an extra unloaded file in node_modules is not a mismatch');
    // a changed library file is
    fs.appendFileSync(path.join(dir, 'node_modules', 'ethers', 'lib.commonjs', 'ethers.js'), '\n// changed\n');
    const one = run('verify', '--install');
    assert.strictEqual(one.status, 0, 'step 1 does not stop on libraries it is about to replace: ' + one.stdout);
    assert.match(one.stdout, /replaced from the sealed bundle next/);
    assert.notStrictEqual(run('verify').status, 0, 'the full check (step 2, after unpacking) still refuses libraries that differ');
    // a library file the bundle ships, deleted, is a mismatch too
    const tmpF = path.join(dir, 'node_modules', 'ws', 'package.json'); const keep = fs.readFileSync(tmpF);
    fs.unlinkSync(tmpF); assert.notStrictEqual(run('verify').status, 0, 'a missing library file is refused'); fs.writeFileSync(tmpF, keep);
    // a changed code file always stops the install
    fs.chmodSync(path.join(dir, 'lib', 'safety.cjs'), 0o644); fs.appendFileSync(path.join(dir, 'lib', 'safety.cjs'), '\n// changed\n');
    assert.notStrictEqual(run('verify', '--install').status, 0, 'changed code is refused at step 1');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
