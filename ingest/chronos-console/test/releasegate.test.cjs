'use strict';
// The release gate runs every check in a fixed order and never reports a skipped check as passed; the server record
// matches the functions and schema being shipped. Real counterpart: the deployed functions themselves (portal-backend
// in chronos verify-real) and package.sh, which refuses to build when the gate fails.
const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/releasegate.cjs');

test('release gate: all twelve checks, in order; the shipped server is what was deployed', () => {
  assert.deepStrictEqual(G.STEPS.map((s) => s[0]), ['version', 'syntax', 'docs', 'settings', 'contract', 'server', 'counterparts', 'planted-bugs', 'prices', 'bundle', 'strict', 'tests']);
  const rec = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'server', 'DEPLOYED.json'), 'utf8'));
  assert.deepStrictEqual({ schema: rec.schema, functions: rec.functions }, G.serverFingerprint(), 'server/DEPLOYED.json is current');
  const r = G.check({ only: ['version', 'contract', 'server'] });
  assert.deepStrictEqual(r.results.map((x) => [x.id, x.ok]), [['version', true], ['contract', true], ['server', true]]);
  const u = G.check({ only: ['no-such-check'] }); assert.deepStrictEqual(u.results.map((x) => [x.id, x.ok]), [['no-such-check', false]]); assert.strictEqual(u.ok, false); // 2.10.1: an unknown name fails (it used to be ignored)
  const p = G.check({ only: ['prices'] }); assert.deepStrictEqual(p.results.map((x) => [x.id, x.ok]), [['prices', true]], 'no hard-coded prices');
});

test('the seal records the library bundle devices install, and an install from that bundle matches it (2.9.23)', () => {
  // 2.9.22 sealed the build machine's own node_modules: every device that unpacked vendor/deps.tgz was refused
  const I = require('../lib/integrity.cjs'); const fs = require('fs'); const os = require('os'); const path = require('path');
  const b = I.bundleDigest(); assert.ok(b && b.packages === I.bundlePackages().length, 'the bundle holds every runtime package');
  assert.deepStrictEqual(I.sealedDeps(), b, 'what seal() records is the bundle');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-install-')); fs.mkdirSync(path.join(tmp, 'node_modules'));
  require('child_process').execFileSync('tar', ['xzf', path.join(I.ROOT, 'vendor', 'deps.tgz'), '-C', path.join(tmp, 'node_modules')]);
  try { assert.strictEqual(I.depsDigest(tmp).digest, b.digest, 'a device that unpacks the bundle gets exactly the sealed libraries'); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the strict step runs chronos audit --strict: it passes on this tree, and without ESLint it fails closed with the install line (2.10.1)', () => {
  const SA = require('../lib/strictaudit.cjs');
  const r = G.check({ only: ['strict'] });
  if (SA.findTools()) assert.deepStrictEqual(r.results.map((x) => [x.id, x.ok]), [['strict', true]], JSON.stringify(r.results));
  else { assert.strictEqual(r.results[0].ok, false); assert.match(r.results[0].fix, /npm install --prefix \.\.\/tools eslint/); }
});

test('2.10.1: the gate never passes having checked nothing: an unknown step name fails it, and so does an empty run', () => {
  const G = require('../lib/releasegate.cjs');
  const r = G.check({ only: ['--tools', '/somewhere'] }); // the words that made 2.10.1's first gate run "pass" with no step run
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.results.map((x) => x.id), ['--tools', '/somewhere']);
  assert.match(r.results[0].detail, /not a step of the gate/);
  const none = G.check({ only: [] }); // a selection that names no step runs nothing, which is not a pass
  assert.strictEqual(none.results.length, 0); assert.strictEqual(none.ok, false);
});
