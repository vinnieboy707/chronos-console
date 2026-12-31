// PURPOSE: Waits.test module or file in chronos-console.
'use strict';
// Guard: every wait in this suite must settle on its own terms. A promise that can only settle on a long production
// timer (the MetaMask bridge gives a step 15 minutes) or on node's per-test timeout (10 minutes) turns a regression
// into a timeout kill instead of a failed assertion, and it stalls every later check. 2026-11-29: the walletbridge
// account-switch mutant hung the suite for the full per-test timeout before this existed.
//
// Three halves: the helper itself is proven to fail fast (runtime), every awaited bridge expression must BE the
// bounded() call (not merely sit on a line that mentions it), and every promise resolved by a process exit - single
// line or spread over several - must carry its own timer inside that promise's block.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bounded } = require('./bounded.cjs');

const DIR = __dirname;
const MAX_BOUND_MS = 20000;      // a bound above this is the per-test timer wearing a helper's name
const MAX_RAW_TIMEOUT_MS = 300000; // no test may wait five minutes or longer

/** every `new Promise(` block in src, with its exact braces matched (quotes skipped) */
function promiseBlocks(src) {
  const out = [];
  const re = /new Promise\(/g;
  let m;
  while ((m = re.exec(src))) {
    const start = src.indexOf('{', m.index);
    if (start < 0) continue;
    let depth = 0, i = start, quote = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
      if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) break; }
    }
    out.push({ start: m.index, end: i, text: src.slice(m.index, i + 1) });
  }
  return out;
}

test('every wait is bounded: the helper fails fast, awaited bridge expressions are inside bounded(), and every exit wait carries a timer', async () => {
  // 1. the helper really races: a promise that never settles must reject in ~50 ms, not hang
  const never = new Promise(() => {});
  const t0 = Date.now();
  // nothing else holds the event loop here, on purpose: the guard timer itself must keep it alive until it fires, or
  // node ends the loop first and the test is cancelled instead of failing by name (test/bounded.cjs)
  await assert.rejects(bounded(never, 50, 'a promise that never settles'), /did not settle within 50 ms/);
  assert.ok(Date.now() - t0 < 2000, 'the guard fires on time');
  await assert.rejects(bounded(Promise.reject(new Error('real failure')), 5000, 'x'), /real failure/, 'a real rejection passes through unchanged');
  assert.strictEqual(await bounded(Promise.resolve('ok'), 5000, 'x'), 'ok', 'a settled promise is returned as-is');

  // 2. static scan of the suite
  // this guard is the scanner, not a subject: its own patterns would match themselves
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.test.cjs') && f !== 'waits.test.cjs');
  const problems = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    if (/bridge\.(ready|request)\b/.test(src) && !/require\('\.\/bounded\.cjs'\)/.test(src)) problems.push(`${f}: uses the bridge but does not require ./bounded.cjs`);

    // promises handed out by the bridge: storing one and awaiting it raw is the bug this guard exists for
    const bridgeVars = new Set([...src.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*bridge\.(?:request|ready)\b/g)].map((m) => m[1]));
    const isBridgeExpr = (expr) => {
      const root = (expr.match(/^[A-Za-z_$][\w$]*/) || [''])[0];
      return root === 'bridge' || root.startsWith('bridge') || bridgeVars.has(root);
    };

    // every await of a bridge promise must BE `await bounded(<expr>, ms, what)` — the expression inside the call,
    // not a bounded() call somewhere else on the line
    for (const m of src.matchAll(/await\s+([^\n;]+)/g)) {
      const expr = m[1].trim();
      if (!isBridgeExpr(expr)) continue;
      if (!/^bounded\(/.test(expr)) problems.push(`${f}: awaited bridge expression must be the bounded() call itself, found 'await ${expr.slice(0, 70)}'`);
    }
    // same for an assertion made directly on a bridge promise
    for (const m of src.matchAll(/assert\.(?:rejects|doesNotReject)\(([^\n]+)/g)) {
      const arg = m[1].trim();
      if (isBridgeExpr(arg) && !/^bounded\(/.test(arg)) problems.push(`${f}: assertion on a bridge promise must wrap it in bounded(), found '${arg.slice(0, 70)}'`);
    }

    // a bound must be a number and short; a named wait makes the failure message useful
    for (const m of src.matchAll(/bounded\(\s*([\s\S]{0,40}?),\s*([^,)]+),\s*(['"`][^'"`]+['"`]|[A-Za-z_$][\w$]*)/g)) {
      const ms = Number(String(m[2]).trim());
      if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_BOUND_MS) problems.push(`${f}: bounded() bound '${m[2].trim()}' must be a number between 1 and ${MAX_BOUND_MS} ms`);
    }

    // nothing in the suite may wait five minutes or longer: that is the per-test timer doing the work
    src.split('\n').forEach((line, i) => {
      const big = line.match(/setTimeout\([^,]*,\s*(\d[\d_]*)\s*\)/);
      if (big && Number(big[1].replace(/_/g, '')) >= MAX_RAW_TIMEOUT_MS) problems.push(`${f}:${i + 1}: a ${big[1]} ms wait belongs to the per-test timer: ${line.trim().slice(0, 80)}`);
    });

    // every promise resolved by a process exit carries its own timer inside its own block, however it is laid out
    const blocks = promiseBlocks(src);
    for (const m of src.matchAll(/\.(?:on|once)\('exit'/g)) {
      const at = m.index;
      const block = blocks.find((b) => b.start <= at && at <= b.end);
      if (!block) continue; // an exit handler that does not settle a promise (a log line, a flag)
      const name = src.slice(block.start, Math.min(block.start + 60, block.end)).replace(/\s+/g, ' ');
      if (!/setTimeout\(/.test(block.text)) problems.push(`${f}: a promise resolved on 'exit' has no timer in its block (${name}…) — an ignored SIGTERM would sit until the per-test timeout`);
    }
  }
  assert.deepStrictEqual(problems, [], 'unbounded waits found:\n' + problems.join('\n'));
});
