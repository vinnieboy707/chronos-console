// PURPOSE: Setnames.test module or file in chronos-console.
'use strict';
// Every command the console prints must name something the console accepts: a "chronos set <KEY>" in a message or a fix
// hint has to be a key `chronos set` knows, or the advice is a dead end. 2.9.69's portal fix printed
// CHRONOS_PORTAL_PUBLISHABLE_KEY, which the setup screen had never heard of, so the fix told you to run a command that
// exited 2 with "unknown key". The sweep is every lib/ and bin/ source against the catalog, the exec policy and the
// deploy policy.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const C = require('../lib/catalog.cjs');
const { POLICY } = require('../lib/execpolicy.cjs');
const { DEPLOY_POLICY } = require('../lib/deploy.cjs');

const known = new Set([...C.SECRETS.map((x) => x.key), ...C.SETTINGS.map((x) => x.key), ...POLICY.map((x) => x.key), ...DEPLOY_POLICY.map((x) => x.key)]);
const PLACEHOLDER = new Set(['KEY']); // usage lines: "chronos set KEY [VALUE]"

/** `${file}: ${KEY}` for every key a printed command tells you to set */
function printedKeys() {
  const files = [...fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.cjs')).map((f) => ['lib', f]), ['bin', 'chronos.cjs'], ['tui', 'app.cjs']];
  const out = [];
  for (const [dir, f] of files) {
    const s = fs.readFileSync(path.join(ROOT, dir, f), 'utf8');
    for (const m of s.matchAll(/chronos set ([A-Z][A-Z0-9_]+)/g)) if (!PLACEHOLDER.has(m[1])) out.push(`${dir}/${f}: ${m[1]}`);
  }
  return out;
}

test('every "chronos set KEY" the console prints names a key it accepts', () => {
  const unknown = [...new Set(printedKeys())].filter((p) => !known.has(p.split(': ')[1]));
  assert.deepStrictEqual(unknown, [], 'these messages tell you to set a key chronos set refuses');
});

test('the key the portal checks name is a setting, and the built-in one is the project\'s live key', () => {
  assert.ok(known.has('CHRONOS_PORTAL_PUBLISHABLE_KEY'), 'the fix the portal checks print must be a setting chronos set accepts');
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'realcheck.cjs'), 'utf8');
  assert.ok(/KEY_NAME = 'CHRONOS_PORTAL_PUBLISHABLE_KEY'/.test(src), 'the checks name that same key');
  assert.doesNotMatch(src, /sb_publishable_nDPXYh455bf/, 'the refused publishable key is gone from the code');
});
