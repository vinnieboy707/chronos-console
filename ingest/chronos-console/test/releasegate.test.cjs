'use strict';
// The release gate runs every check in a fixed order and never reports a skipped check as passed; the server record
// matches the functions and schema being shipped. Real counterpart: the deployed functions themselves (portal-backend
// in chronos verify-real) and package.sh, which refuses to build when the gate fails.
const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/releasegate.cjs');

test('release gate: all eleven checks, in order; the shipped server is what was deployed', () => {
  assert.deepStrictEqual(G.STEPS.map((s) => s[0]), ['version', 'syntax', 'docs', 'settings', 'contract', 'server', 'counterparts', 'planted-bugs', 'prices', 'bundle', 'tests']);
  const rec = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'server', 'DEPLOYED.json'), 'utf8'));
  assert.deepStrictEqual({ schema: rec.schema, functions: rec.functions }, G.serverFingerprint(), 'server/DEPLOYED.json is current');
  const r = G.check({ only: ['version', 'contract', 'server'] });
  assert.deepStrictEqual(r.results.map((x) => [x.id, x.ok]), [['version', true], ['contract', true], ['server', true]]);
  assert.strictEqual(G.check({ only: ['no-such-check'] }).results.length, 0);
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
