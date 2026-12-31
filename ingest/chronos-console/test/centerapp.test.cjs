// PURPOSE: Centerapp.test module or file in chronos-console.
'use strict';
// deploy/centerapp is T0 by its folder: a defect in the page builder could publish a snapshot that holds a secret,
// or a page whose root-absolute paths break under a repository sub-path. These proofs run the real builder in a
// throwaway folder: it copies the three served files with relative paths, writes the snapshot as api/telemetry,
// and refuses a snapshot that looks like it holds a secret or is not a `chronos center --json` document.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..', '..');
const BUILD = path.join(REPO, 'deploy', 'centerapp', 'build.mjs');
const HAVE = fs.existsSync(BUILD) && fs.existsSync(path.join(REPO, 'ingest', 'chronos-console', 'web', 'center', 'index.html'));
const NO_REPO = !HAVE && 'no repository checkout: deploy/centerapp is not here';

/** run the real builder on one snapshot; returns its exit code, output and the folder it wrote */
function run(snapshot) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-centerapp-'));
  const tel = path.join(dir, 'telemetry.json');
  const out = path.join(dir, 'out');
  fs.writeFileSync(tel, typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot));
  const r = spawnSync(process.execPath, [BUILD, '--telemetry', tel, '--out', out], { cwd: REPO, encoding: 'utf8' });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '', outDir: out };
}

test('centerapp: the builder copies the page with relative paths and writes the snapshot as api/telemetry', { skip: NO_REPO }, () => {
  const snap = { app: 'chronos', version: '2.17.0', at: 1798304078, chainId: 42161, readiness: { ok: true, checks: [] } };
  const r = run(snap);
  assert.strictEqual(r.code, 0, r.err);
  const html = fs.readFileSync(path.join(r.outDir, 'index.html'), 'utf8');
  assert.ok(html.includes('href="style.css"') && html.includes('src="app.js"'), 'the page uses relative asset paths');
  assert.ok(!html.includes('href="/style.css"') && !html.includes('src="/app.js"'), 'no root-absolute asset path is left');
  const js = fs.readFileSync(path.join(r.outDir, 'app.js'), 'utf8');
  assert.ok(js.includes("fetch('api/telemetry'") && !js.includes("fetch('/api/telemetry'"), 'the page fetches the telemetry beside it');
  assert.ok(fs.existsSync(path.join(r.outDir, 'style.css')), 'style.css is written');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(r.outDir, 'api', 'telemetry'), 'utf8')), snap, 'api/telemetry is the snapshot');
});

test('centerapp: a snapshot that looks like it holds a secret is refused and nothing is written', { skip: NO_REPO }, () => {
  const cases = [
    { app: 'chronos', at: 1, key: '0x' + 'a'.repeat(64) },
    { app: 'chronos', at: 1, text: '-----BEGIN PRIVATE KEY-----' },
    { app: 'chronos', at: 1, GAS_WALLET_PRIVATE_KEY: 'whatever' },
  ];
  for (const snap of cases) {
    const r = run(snap);
    assert.strictEqual(r.code, 1, 'the builder exits 1 for ' + Object.keys(snap).join(','));
    assert.ok(r.err.includes('refused'), 'it says refused: ' + r.err);
    assert.ok(!fs.existsSync(path.join(r.outDir, 'index.html')), 'nothing is written');
  }
});

test('centerapp: a file that is not a chronos center snapshot is refused', { skip: NO_REPO }, () => {
  for (const bad of ['{not json', JSON.stringify({ hello: 'world' })]) {
    const r = run(bad);
    assert.strictEqual(r.code, 1, 'the builder exits 1');
    assert.ok(r.err.includes('refused'), 'it says refused: ' + r.err);
  }
  const usage = spawnSync(process.execPath, [BUILD], { cwd: REPO, encoding: 'utf8' });
  assert.strictEqual(usage.status, 2, 'no arguments prints the usage line');
  assert.ok(String(usage.stderr).includes('usage:'), 'and names the usage');
});
