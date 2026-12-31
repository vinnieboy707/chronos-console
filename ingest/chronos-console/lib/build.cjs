// PURPOSE: Build module or file in chronos-console.
'use strict';
// chronos build: the archive a device installs, made from the sealed sources.
// The console folder alone is not the release — POLICIES.md sits at the repo root and the 48-law test reads it, so it
// travels inside the archive. Nothing generated, installed or private (node_modules, data, .env, logs) is packed, and
// the build refuses to run unless the code still matches its seal.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const VERSION = require(path.join(ROOT, 'package.json')).version;
const NAME = 'chronos-console-' + VERSION + '.tgz';
// real dotenv files are private; the *.example templates are part of the release (the settings test reads one).
// Every variant counts, not three named ones: a settings backup (.env.bak-<timestamp>) is written next to the code by
// setup and carries live credentials, and naming only .env/.local/.production/.development packed five of them into
// every archive from 2.9.22 to 2.9.79.
const KEEP_OUT = /^(node_modules|data)(\/|$)|(^|\/)\.env(\.(local|production|development|bak[^/]*|save|old|orig|backup[^/]*))?$|\.log$/;

function copy(dir, dest, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (KEEP_OUT.test(r)) continue;
    const from = path.join(dir, e.name), to = path.join(dest, e.name);
    if (e.isSymbolicLink()) continue; // a release never carries links out of its own folder
    if (e.isDirectory()) { fs.mkdirSync(to, { recursive: true }); out.push(...copy(from, to, r)); }
    else if (e.isFile()) { fs.copyFileSync(from, to); out.push('chronos-console/' + r); }
  }
  return out;
}

// The archive must install, so it is checked exactly the way install.sh checks a download: extract, then `verify
// --install` before any library is unpacked.
function check(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-build-'));
  try {
    execFileSync('tar', ['-xzf', file, '-C', dir], { stdio: 'pipe' });
    const app = path.join(dir, 'chronos-console');
    if (!fs.existsSync(path.join(app, 'bin', 'chronos.cjs'))) return { ok: false, why: 'the archive has no chronos-console/bin/chronos.cjs' };
    const r = execFileSync(process.execPath, [path.join(app, 'bin', 'chronos.cjs'), 'verify', '--install'], { encoding: 'utf8' });
    const line = (r.trim().split('\n').pop() || '').trim();
    return { ok: /match the seal/.test(line), why: line };
  } catch (e) {
    return { ok: false, why: String((e.stdout || '') + (e.stderr || e.message)).trim().slice(0, 400) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function build(opts = {}) {
  const t0 = Date.now();
  const I = require('./integrity.cjs');
  const v = I.verify();
  if (!v.sealed || v.changed.length || v.missing.length || v.deps) {
    const why = !v.sealed ? 'there is no seal' : v.changed.length ? 'code differs from the seal: ' + v.changed.join(', ')
      : v.missing.length ? 'sealed code is missing: ' + v.missing.join(', ') : v.deps;
    return { ok: false, why: 'refusing to build: ' + why + ' (run: chronos seal)' };
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-pack-'));
  try {
    const app = path.join(work, 'chronos-console');
    fs.mkdirSync(app, { recursive: true });
    const shipped = copy(ROOT, app);
    const policy = path.join(REPO, 'POLICIES.md');
    if (!fs.existsSync(policy)) return { ok: false, why: 'refusing to build: POLICIES.md is not at the repo root, so the release would fail its law test' };
    fs.copyFileSync(policy, path.join(app, 'POLICIES.md'));
    shipped.push('chronos-console/POLICIES.md');
    const out = opts.out || path.join(REPO, NAME);
    execFileSync('tar', ['-czf', out, '-C', work, 'chronos-console'], { stdio: 'pipe' });
    const buf = fs.readFileSync(out);
    const r = { ok: true, file: out, bytes: buf.length, files: shipped.length, version: VERSION, sha256: crypto.createHash('sha256').update(buf).digest('hex'), ms: Date.now() - t0 };
    if (opts.verify !== false) r.check = check(out);
    return r;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

module.exports = { build, check, NAME, VERSION, KEEP_OUT };
