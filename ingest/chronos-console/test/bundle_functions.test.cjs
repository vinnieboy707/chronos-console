// PURPOSE: Bundle functions.test module or file in chronos-console.
'use strict';
// A bundle is what gets deployed. It must contain no relative imports (nothing else is uploaded), must carry the
// shared auth helpers, and — for `release` — must still be byte-identical to what is deployed, so a stale function
// shows up here instead of in a support call.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { bundle, relativeImports } = require('../tools/bundle_functions.cjs');

const ROOT = path.join(__dirname, '..');

test('every function bundles to a single file with nothing relative left to fetch', () => {
  for (const slug of ['alerts', 'decisions', 'ingest', 'insights', 'release', 'vault']) {
    const b = bundle(slug);
    assert.deepStrictEqual(relativeImports(b.text), [], `${slug} still imports a file that is not uploaded`);
    assert.match(b.sha256, /^[0-9a-f]{64}$/);
    assert.ok(b.bytes > 1000, `${slug} looks truncated`);
  }
});

test('the handlers that share auth.ts carry it inline, not as an import', () => {
  const v = bundle('vault').text;
  assert.match(v, /\}\s*from 'npm:@supabase\/supabase-js/, 'the supabase client import must survive');
  assert.match(v, /function authentic\(/, 'the shared signing check must be inlined');
  assert.doesNotMatch(v, /from '\.\/auth\.ts'/);
});

test('the release bundle is byte-identical to the deployed function', () => {
  const deployed = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'DEPLOYED.json'), 'utf8'));
  const want = deployed.functions && deployed.functions.release;
  assert.ok(want, 'DEPLOYED.json records no release hash');
  assert.strictEqual(bundle('release').sha256, want, 'release source changed since it was deployed: redeploy it');
});
