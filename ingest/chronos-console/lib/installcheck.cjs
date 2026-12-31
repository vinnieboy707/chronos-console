// PURPOSE: Installcheck module or file in chronos-console.
'use strict';
// One question, asked by the release gate and by anyone testing the install path: does the archive a device downloads
// verify against the seal it carries, once its library bundle is unpacked? A plain `verify` — no --install, no
// --replace-deps — must exit 0, because install.sh's step 4 reseals and would otherwise launder any difference. 2.9.63
// shipped a seal listing ganache's dev tree (326 packages) while vendor/deps.tgz ships 7, and one that did not list the
// POLICIES.md the build copies in: every clean install failed this question and resealed over it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const run = (cmd, args, extra = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...extra });

/** archive file → { ok, detail }: extract it, unpack vendor/deps.tgz the way install.sh does, then plain verify */
function checkArchive(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-installcheck-'));
  try {
    const x = run('tar', ['-xzf', file, '-C', dir]);
    if (x.status !== 0) return { ok: false, detail: 'the archive does not extract: ' + (x.stderr || '').trim().slice(0, 200) };
    const app = path.join(dir, 'chronos-console');
    if (!fs.existsSync(path.join(app, 'bin', 'chronos.cjs'))) return { ok: false, detail: 'the archive has no chronos-console/bin/chronos.cjs' };
    const bundle = path.join(app, 'vendor', 'deps.tgz');
    if (!fs.existsSync(bundle)) return { ok: false, detail: 'the archive carries no vendor/deps.tgz, so a device has no libraries to verify' };
    fs.mkdirSync(path.join(app, 'node_modules'), { recursive: true });
    const d = run('tar', ['-xzf', bundle, '-C', path.join(app, 'node_modules')]);
    if (d.status !== 0) return { ok: false, detail: 'vendor/deps.tgz does not unpack: ' + (d.stderr || '').trim().slice(0, 200) };
    const v = run(process.execPath, [path.join(app, 'bin', 'chronos.cjs'), 'verify'], { cwd: app });
    const out = ((v.stdout || '') + (v.stderr || '')).trim();
    if (v.status !== 0) {
      const why = out.split('\n').filter((l) => l.includes('✗')).map((l) => l.trim().replace(/^✗\s*/, '')).slice(0, 3).join(' · ');
      return { ok: false, detail: why || `verify exited ${v.status}: ${out.slice(0, 200)}`, out };
    }
    return { ok: true, detail: (out.split('\n').pop() || '').trim().replace(/^✓ integrity:\s*/, ''), out };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { checkArchive };
