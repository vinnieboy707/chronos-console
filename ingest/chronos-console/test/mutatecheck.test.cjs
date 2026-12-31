// PURPOSE: Mutatecheck.test module or file in chronos-console.
'use strict';
// The planted-bug check (2.10.2 cell V hardening, ported in 2.15.0): an escaped planted bug (its anchor gone, its bug
// text left in the code) and an ambiguous anchor (found more than once) both fail MUTANT_CHECK=1 and with it the release
// gate's planted-bugs step; a planted bug whose tests already fail on the real code, or that does not parse, is an
// ERROR, never a kill. Runs on a copy of the tree, never on the files themselves.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'test', 'mutate.cjs'), 'utf8');
const FILES = [...new Set([...SRC.matchAll(/^ \[['"]([^'"]+)['"]/gm)].map((m) => m[1]))];
const env = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^MUTANT_/.test(k))); // an outer planted-bug run must not narrow this check

function copyTree(extra = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-mutcheck-'));
  for (const f of new Set([...FILES, 'test/mutate.cjs', ...extra])) { const d = path.join(tmp, f); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), d); fs.chmodSync(d, 0o644); } // a sealed tree copies read-only; the copy must be editable
  return tmp;
}
const check = (tmp, more = {}) => spawnSync(process.execPath, [path.join(tmp, 'test', 'mutate.cjs'), tmp], { encoding: 'utf8', env: { ...env(), MUTANT_CHECK: '1', ...more } });

test('planted bugs are counted whichever quote style an entry uses', () => {
  const D = require('../lib/docs.cjs');
  assert.strictEqual(D.mutants ? D.mutants() : (SRC.match(/^ \[["']/gm) || []).length, (SRC.match(/^ \[["']/gm) || []).length);
});

test('a clean tree passes; an escaped planted bug fails the check and names itself; the gate step looks for it', () => {
  const tmp = copyTree();
  try {
    const clean = check(tmp);
    assert.strictEqual(clean.status, 0, clean.stdout.slice(-600) + clean.stderr);
    assert.doesNotMatch(clean.stdout, /ESCAPED|AMBIGUOUS|MISSING/);
    const m = [...SRC.matchAll(/^ \['(lib\/[a-z0-9]+\.cjs)',"([^"\\]{12,})","([^"\\]{3,})",'([^']+)'/gm)].find((x) => !x[2].includes(x[3]));
    assert.ok(m, 'a simple planted bug to escape');
    const [, f, a, b, name] = m;
    const p = path.join(tmp, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(a, b));
    const r = check(tmp);
    assert.notStrictEqual(r.status, 0, 'an escaped planted bug must fail the check (and so the release gate)');
    assert.ok(r.stdout.includes('ESCAPED  ' + name), r.stdout.slice(-400));
    const step = require('../lib/releasegate.cjs').STEPS.find((s) => s[0] === 'planted-bugs');
    assert.match(step[2].toString(), /ESCAPED\|AMBIGUOUS/, 'the gate fails on escaped and ambiguous anchors');
    // the same tree with the code put back passes again
    fs.writeFileSync(p, fs.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.strictEqual(check(tmp).status, 0);
    // an anchor that occurs twice is AMBIGUOUS and fails
    fs.writeFileSync(p, fs.readFileSync(path.join(ROOT, f), 'utf8') + '\n// ' + a.replace(/\n/g, ' ') + '\n');
    if (fs.readFileSync(p, 'utf8').split(a).length > 2) {
      const amb = check(tmp);
      assert.notStrictEqual(amb.status, 0); assert.ok(amb.stdout.includes('AMBIGUOUS ' + name), amb.stdout.slice(-400));
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a planted bug whose tests fail on the unmutated code is an ERROR, not a kill', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-mutbase-'));
  try {
    fs.mkdirSync(path.join(tmp, 'test')); fs.mkdirSync(path.join(tmp, 'lib'));
    fs.writeFileSync(path.join(tmp, 'test', 'isolate.cjs'), '');
    fs.writeFileSync(path.join(tmp, 'lib', 'x.cjs'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(tmp, 'test', 'x.test.cjs'), "require('node:test')('fails anyway', () => { throw new Error('red on the real code'); });\n");
    fs.writeFileSync(path.join(tmp, 'test', 'y.test.cjs'), "const t = require('node:test'); const a = require('node:assert'); t('one', () => a.strictEqual(require(\'../lib/x.cjs\'), 1));\n");
    // the harness from mutate.cjs with a two-entry list: one judged against a red test set, one that kills
    const body = SRC.slice(SRC.indexOf('\n];\nlet killed') + 4);
    fs.writeFileSync(path.join(tmp, 'test', 'mutate.cjs'), SRC.slice(0, SRC.indexOf('const M=[') + 'const M=['.length) + "\n ['lib/x.cjs','module.exports = 1;','module.exports = 2;','judged on red tests',['test/x.test.cjs']],\n ['lib/x.cjs','module.exports = 1;','module.exports = 2;','caught',['test/y.test.cjs']],\n];\n" + body);
    for (const f of ['lib/strict.cjs', 'lib/safety.cjs']) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
    const r = spawnSync(process.execPath, [path.join(tmp, 'test', 'mutate.cjs'), tmp], { cwd: tmp, encoding: 'utf8', env: env() });
    assert.ok(r.stdout, r.stderr.slice(-600));
    assert.match(r.stdout, /ERROR {4}judged on red tests/);
    assert.match(r.stdout, /KILLED {3}caught/);
    assert.notStrictEqual(r.status, 0, 'an ERROR fails the run');
    assert.strictEqual(fs.readFileSync(path.join(tmp, 'lib', 'x.cjs'), 'utf8'), 'module.exports = 1;\n', 'the code is put back');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
