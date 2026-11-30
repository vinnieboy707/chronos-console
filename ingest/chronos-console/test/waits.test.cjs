'use strict';
// Guard: every wait in this suite must settle on its own terms. A promise that can only settle on a long production
// timer (the MetaMask bridge gives a step 15 minutes) or on node's per-test timeout (10 minutes) turns a regression
// into a timeout kill instead of a failed assertion, and it stalls every later check. 2026-11-29: the walletbridge
// account-switch mutant hung the suite for the full per-test timeout before this existed.
//
// Two halves: the helper itself is proven to fail fast (runtime), then the suite is scanned for a new unbounded wait.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bounded } = require('./bounded.cjs');

const DIR = __dirname;

test('every wait is bounded: the helper fails fast, and no test awaits a bridge, exit or narrator promise without it', async () => {
  // 1. the helper really races: a promise that never settles must reject in ~50 ms, not hang
  const never = new Promise(() => {});
  const t0 = Date.now();
  await assert.rejects(bounded(never, 50, 'a promise that never settles'), /did not settle within 50 ms/);
  assert.ok(Date.now() - t0 < 2000, 'the guard fires on time');
  await assert.rejects(bounded(Promise.reject(new Error('real failure')), 5000, 'x'), /real failure/, 'a real rejection passes through unchanged');
  assert.strictEqual(await bounded(Promise.resolve('ok'), 5000, 'x'), 'ok', 'a settled promise is returned as-is');

  // 2. static scan of the suite
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.test.cjs'));
  const problems = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    const lines = src.split('\n');
    if (/bridge\.(ready|request)\b/.test(src) && !/require\('\.\/bounded\.cjs'\)/.test(src)) problems.push(`${f}: uses the bridge but does not require ./bounded.cjs`);
    lines.forEach((line, i) => {
      const at = `${f}:${i + 1}`;
      // an await on a bridge promise, or an assertion on one, must name the bound on the same line
      if (/await\s+bridge\.(ready|request)\b/.test(line) && !line.includes('bounded(')) problems.push(`${at}: awaits a bridge promise without bounded(): ${line.trim().slice(0, 90)}`);
      if (/assert\.rejects\(\s*bridge\./.test(line) && !line.includes('bounded(')) problems.push(`${at}: asserts on a bridge promise without bounded(): ${line.trim().slice(0, 90)}`);
      // a promise resolved directly by a process exit must carry its own timer on the same line
      if (/new Promise\(\([a-z]+\) => \{[^}]*\.(on|once)\('exit'/.test(line) && !/setTimeout/.test(line)) problems.push(`${at}: waits for a process exit with no timer: ${line.trim().slice(0, 90)}`);
      // nothing in the suite may wait five minutes or longer: that is the per-test timer doing the work
      const big = line.match(/setTimeout\([^,]*,\s*(\d[\d_]*)\s*\)/);
      if (big && Number(big[1].replace(/_/g, '')) >= 300000) problems.push(`${at}: a ${big[1]} ms wait belongs to the per-test timer: ${line.trim().slice(0, 90)}`);
    });
    // a bridge request stored in a variable must be consumed through bounded(<var>)
    for (const m of src.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*bridge\.request\(/g)) {
      const v = m[1];
      if (!new RegExp(`bounded\\(\\s*${v}\\b`).test(src)) problems.push(`${f}: ${v} = bridge.request(...) is awaited without bounded(${v}, …)`);
      lines.forEach((line, i) => { if (new RegExp(`await\\s+${v}\\s*;`).test(line)) problems.push(`${f}:${i + 1}: awaits ${v} without bounded(): ${line.trim().slice(0, 90)}`); });
    }
  }
  assert.deepStrictEqual(problems, [], 'unbounded waits found:\n' + problems.join('\n'));
});
