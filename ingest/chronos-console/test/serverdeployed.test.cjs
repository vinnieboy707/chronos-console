// PURPOSE: Serverdeployed.test module or file in chronos-console.
'use strict';
// The shipped server is what was deployed (moved out of test/releasegate.test.cjs in 2.15.0, unchanged): the record in
// server/DEPLOYED.json must equal the fingerprint of the functions and schema in this tree, and the gate's server step
// must pass. While a deploy is pending this fails, as it should; the fix is the owner's deploy, then
// chronos release-check --record-deployed. Real counterpart: the deployed functions themselves (portal-backend in
// chronos verify-real).
const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/releasegate.cjs');

test('the shipped server is what was deployed', () => {
  const rec = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'server', 'DEPLOYED.json'), 'utf8'));
  const now = G.serverFingerprint();
  const pending = [...(rec.schema !== now.schema ? ['schema.sql'] : []), ...Object.keys(now.functions).filter((f) => rec.functions[f] !== now.functions[f])];
  assert.deepStrictEqual({ schema: rec.schema, functions: rec.functions }, now, `server/DEPLOYED.json records what is really deployed; deploy ${pending.join(', ') || 'the changed server files'} before the record changes`);
  const r = G.check({ only: ['version', 'contract', 'server'] });
  assert.deepStrictEqual(r.results.map((x) => [x.id, x.ok]), [['version', true], ['contract', true], ['server', true]]);
});
