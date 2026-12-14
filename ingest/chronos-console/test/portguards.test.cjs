'use strict';
// Guards for the Freebuff harvest (2.10.1): what was deliberately NOT brought over stays out, and the reliability fixes
// that were brought over stay in. Contract v3 is prepared in Freebuff's line but not deployed and not shipped here, so
// every path that could encode or deploy it refuses with the fix; their Supabase project must never be referenced.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('contract v3 cannot be deployed, encoded or simulated by this console; each refusal names the fix', () => {
  const D = require('../lib/deploy.cjs');
  assert.throws(() => D.artifactFor({ v3: true }), /not part of this console[\s\S]*Fix: deploy with --v2/);
  assert.strictEqual(D.artifactFor({ v2: true }).contract, 'ChronosFlashArbV2', 'v2 still deploys');
  const E = require('../lib/engine.cjs');
  const route = { legs: [] };
  assert.throws(() => E.buildRunParams({ asset: '0x' + '11'.repeat(20), tokenB: '0x' + '22'.repeat(20), amount: 1n, cand: {}, route, cfg: {}, assetPrice8: 1n, decimals: 6, nowSec: 1, contract: { kind: 3 } }), /version 3\.x[\s\S]*Fix:/);
  const SH = require('../lib/shadow.cjs');
  assert.throws(() => SH.encodeExecute({ v: 3, legs: [] }), /v3 params cannot be encoded/);
});

test('a stop is prompt: providers are destroyed, a grace timer bounds the wait, and a clean finish clears it', () => {
  const DM = require('../lib/daemon.cjs');
  assert.ok(DM.STOP_GRACE_MS > 0 && DM.STOP_GRACE_MS <= 15000, 'the grace time is seconds, never minutes');
  const src = read('lib/daemon.cjs');
  const on = src.slice(src.indexOf('const onStop = () => {'), src.indexOf("process.on('SIGTERM', onStop)"));
  assert.match(on, /S\.st\.provider\.destroy\(\)/, 'in-flight chain calls are unblocked');
  assert.match(on, /setTimeout\([\s\S]*process\.exit\(0\)[\s\S]*STOP_GRACE_MS\)\.unref\(\)/, 'the wait is bounded');
  assert.match(src, /const finish = \(code\) => \{ clearStopTimer\(\);/, 'a clean finish cannot be cut short by the timer');
});

test('Freebuff\'s Supabase project is never referenced: devices stay on this line\'s project', () => {
  const other = ['cgahff', 'lzotplqsanetbb'].join(''); // split so this file does not match itself
  const hits = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    if (['node_modules', 'data', '.git'].includes(e.name)) continue;
    const rel = path.join(d, e.name);
    if (e.isDirectory()) walk(rel); else if (!/\.(tgz|png|jpg)$/.test(e.name) && fs.readFileSync(path.join(ROOT, rel), 'utf8').includes(other)) hits.push(rel);
  } };
  walk('.');
  assert.deepStrictEqual(hits, [], 'remove every reference to the other project');
  assert.match(read('lib/realcheck.cjs'), /qpjbikkfkpzywyzanrgv\.supabase\.co/, 'the portal default is this line\'s project');
});
