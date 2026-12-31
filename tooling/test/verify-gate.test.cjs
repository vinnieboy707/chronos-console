// PURPOSE: Verify gate.test module or file in chronos-console.
'use strict';
// Proves the root verify command fails when ESLint reports one warning, even when
// the warning is the only finding: warnings count as failures (--max-warnings 0).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const VERIFY = path.join(ROOT, 'tooling', 'verify.mjs');

test('verify fails when lint has one warning', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-verify-warning-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'verify-fixture', private: true, scripts: { verify: `node ${JSON.stringify(VERIFY)} verify` } }) + '\n');
    fs.writeFileSync(path.join(dir, 'one-warning.mjs'), `// ${'TO' + 'DO'}: one warning\nconst clean = 1;\nexport default clean;\n`);
    const r = spawnSync('npm', ['run', 'verify'], { cwd: dir, encoding: 'utf8', timeout: 60000 });
    const out = (r.stdout || '') + (r.stderr || '');
    assert.notEqual(r.status, 0, 'verify must fail when lint emits a warning:\n' + out);
    assert.match(out, /no-warning-comments|warning/i, 'the lint warning is the failure:\n' + out);
    assert.match(out, /\[verify\] lint FAIL/, 'verify stops at the lint gate:\n' + out);
    assert.doesNotMatch(out, /\[verify\] typecheck PASS/, 'typecheck must not run after lint fails');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
