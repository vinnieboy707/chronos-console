// PURPOSE: T0proof.test module or file in chronos-console.
'use strict';
// T0 is the money tier: the files where a defect can move money, sign something or change what the chain does
// (tooling/lib/tiers.mjs, POLICIES.md §22). This file proves the proof exists: the manifest is the tier map exactly,
// every file either names a test that fails when the file is cut or a gap that says what cannot be proven here, and
// the sweep actually kills one. `chronos t0 --sweep` runs all of them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const T = require('../lib/t0proof.cjs');

const ROOT = path.join(__dirname, '..');
const CHILD = process.env.CHRONOS_T0_CHILD === '1';

test('the manifest is the tier map\'s T0 files, exactly once each', () => {
  const a = T.audit();
  if (!a.checked) return; // an installed copy has no tier map: nothing to compare against, and nothing to claim
  assert.deepStrictEqual(a.missing, [], 'every T0 file is in the manifest');
  assert.deepStrictEqual(a.extra, [], 'and the manifest holds nothing the tier map does not call T0');
  assert.deepStrictEqual(a.duplicates, [], 'each T0 file is listed once');
  assert.strictEqual(T.MANIFEST.length, a.tier, 'every T0 file in, every T0 file proven');
});

test('every T0 file has a test that names what fails, or a gap that says what cannot be proven', () => {
  assert.ok(T.MANIFEST.length >= 32, 'the money tier is not sampled');
  for (const e of T.MANIFEST) {
    assert.ok(e.file && e.why, 'every entry names its file and what a defect there could do');
    if (e.test) {
      assert.ok(!e.gap, `${e.file}: a file with a test does not also claim a gap`);
      assert.ok(fs.existsSync(path.join(ROOT, e.test)), `${e.file}: ${e.test} exists`);
      assert.ok(e.fails && e.fails.length > 10, `${e.file}: names the test that must fail`);
      assert.ok(e.cut && e.cut.find && typeof e.cut.to === 'string', `${e.file}: carries a cut`);
      assert.ok(fs.readFileSync(path.join(ROOT, '..', '..', e.file), 'utf8').includes(e.cut.find), `${e.file}: the cut anchor is still in the file`);
    } else {
      assert.ok(e.gap && e.gap.length > 80, `${e.file}: a gap says what cannot be proven and what would close it`);
      assert.match(e.gap, /clos|delete|remove|needs|prove/i, `${e.file}: the gap names how it closes or what would prove it`);
    }
  }
  assert.ok(T.tests().length + T.gaps().length === T.MANIFEST.length, 'no entry is neither');
});

test('the CLI exposes the strict audit and refuses a raw signing key as a command', () => {
  const cli = path.join(ROOT, 'bin', 'chronos.cjs');
  const out = execFileSync(process.execPath, [cli, 'strict', '--json'], { encoding: 'utf8', env: { ...process.env, CHRONOS_NO_RESTART: '1' } });
  const j = JSON.parse(out.slice(out.indexOf('{')));
  assert.ok(j.files >= 300 && Array.isArray(j.findings), 'chronos strict --json reports the tree it audited');
  let code = 0; let msg = '';
  try {
    execFileSync(process.execPath, [cli, 'deploy', '--plan'], { encoding: 'utf8', env: { ...process.env, CHRONOS_NO_RESTART: '1', GAS_WALLET_PRIVATE_KEY: '0x' + 'ab'.repeat(32) } });
  } catch (e) { code = e.status; msg = String(e.stdout || '') + String(e.stderr || ''); }
  assert.strictEqual(code, 78, 'a raw signing key in the shell stops a deploying command');
  assert.match(msg, /refusing to run: raw signing key/, 'and says why');
});

test('a cut of a T0 file fails the test the manifest names', { skip: CHILD && 'the sweep is running this suite in a cut copy' }, () => {
  for (const file of ['ingest/chronos-console/lib/spend.cjs', 'ingest/chronos-console/server/schema.sql']) {
    const e = T.tests().find((x) => x.file === file);
    assert.ok(e, `${file} is in the manifest`);
    const r = T.sweepOne(e);
    assert.ok(r.ok, `${file}: ${r.why}`);
  }
});
