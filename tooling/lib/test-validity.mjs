#!/usr/bin/env node
// PURPOSE: Test-validity audit: proves every test CAN fail.
// Test-validity audit: proves every test CAN fail.
// A test with no assertion, or whose only assertion is vacuous (assert.ok(true)), can never fail — a false negative
// that keeps the suite green. A test file on disk but in no run list never executes at all — the worst false negative.
// This scan is static (fast, complete) and is paired with the mutation harness (test/mutate.cjs), which proves each
// test file actually kills a real bug.
//
// Usage: node tooling/lib/test-validity.mjs [consoleRoot]
// Exit 1 when a test can never fail or a file is not run. Read-only: writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);

const root = process.argv[2] || path.join(process.cwd(), 'ingest', 'chronos-console');
const tdir = path.join(root, 'test');

/** Every `test('name', …)` call with its balanced body. */
function testsOf(src) {
  const out = [];
  const re = /\btest\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    if (/\.\s*$/.test(src.slice(Math.max(0, m.index - 8), m.index))) continue; // test.skip / test.todo
    let i = m.index + m[0].length - 1;
    let depth = 0;
    let q = null;
    for (; i < src.length; i++) {
      const c = src[i];
      const prev = src[i - 1];
      if (q) { if (c === q && prev !== '\\') q = null; continue; }
      if (c === "'" || c === '"' || c === '`') { q = c; continue; }
      if (c === '(') depth++;
      else if (c === ')' && --depth === 0) break;
    }
    const body = src.slice(m.index, i + 1);
    const name = (body.match(/^test\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*)\1/) || [])[2] || '(dynamic name)';
    out.push({ name, body });
  }
  return out;
}

// The one run list is test/manifest.cjs (shared by `chronos test` and `npm test`); the bin/package literals are
// only a fallback for a tree that predates it, and their absence is itself a problem.
const wiring = [];
const manifestFile = path.join(tdir, 'manifest.cjs');
let listed = null;
if (fs.existsSync(manifestFile)) {
  try { listed = req(path.resolve(manifestFile)).files; } catch (e) { wiring.push(`test/manifest.cjs does not load: ${e.message}`); }
}
const binSrc = fs.readFileSync(path.join(root, 'bin', 'chronos.cjs'), 'utf8');
const pkgSrc = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts.test;
if (Array.isArray(listed)) {
  if (!/test\/manifest\.cjs/.test(binSrc)) wiring.push('chronos test no longer reads test/manifest.cjs');
  if (!/chronos\.cjs test/.test(pkgSrc)) wiring.push('npm test no longer runs the whole suite');
}
const fromLiterals = (s) => new Set([...s.matchAll(/test\/([a-z0-9-]+\.test\.cjs)/g)].map((x) => x[1]));
const inChronos = Array.isArray(listed) ? new Set(listed.map((f) => f.replace(/^test\//, ''))) : fromLiterals(binSrc);
const inNpm = Array.isArray(listed) ? inChronos : fromLiterals(pkgSrc);

// Local helpers that assert (e.g. `const throwsWith = (fn, re) => assert.throws(...)`) are real assertions:
// a test that only calls one must not be reported as assertion-free.
function assertHelpers(src) {
  const names = new Set();
  for (const m of src.matchAll(/(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>)/g)) {
    const name = m[1] || m[2];
    const at = m.index;
    const chunk = src.slice(at, Math.min(src.length, at + 900));
    if (/assert\.[a-zA-Z]+\(/.test(chunk.split('\n').slice(0, 8).join('\n'))) names.add(name);
  }
  return [...names];
}

const files = fs.readdirSync(tdir).filter((f) => f.endsWith('.test.cjs')).sort();
const zeroAssert = [];
const vacuous = [];
const dupes = [];
const orphans = [];
let tests = 0;
let asserts = 0;
const skips = [];

for (const f of files) {
  const src = fs.readFileSync(path.join(tdir, f), 'utf8');
  asserts += (src.match(/assert\.[a-zA-Z]+\(/g) || []).length;
  if (!inChronos.has(f)) orphans.push({ file: f, missingFrom: 'chronos test' });
  if (!inNpm.has(f)) orphans.push({ file: f, missingFrom: 'npm test' });
  for (const m of src.matchAll(/\{\s*skip:\s*([^}]+)\}/g)) skips.push({ file: f, why: m[1].trim() });
  const helpers = assertHelpers(src);
  const helperRe = helpers.length ? new RegExp('\\b(?:' + helpers.join('|') + ')\\s*\\(') : null;
  const ts = testsOf(src);
  tests += ts.length;
  const seen = new Set();
  for (const t of ts) {
    const direct = (t.body.match(/assert\.[a-zA-Z]+\(/g) || []).length;
    const viaHelper = helperRe && helperRe.test(t.body) ? 1 : 0;
    if (!direct && !viaHelper) zeroAssert.push({ file: f, test: t.name });
    if (/assert\.ok\(\s*true\s*\)|assert\.(strict)?[eE]qual\(\s*1\s*,\s*1\s*\)|assert\.doesNotThrow\(\(\)\s*=>\s*\{\s*\}\)/.test(t.body)) vacuous.push({ file: f, test: t.name });
    if (seen.has(t.name)) dupes.push({ file: f, test: t.name });
    seen.add(t.name);
  }
}

const bad = zeroAssert.length + vacuous.length + dupes.length + orphans.length + wiring.length;
if (wiring.length) { console.log(`\nWIRING (${wiring.length}) — the one run list is not actually used:`); for (const w of wiring) console.log(`  ${w}`); }
console.log(`test validity — ${files.length} files · ${tests} tests · ${asserts} assertions · ${skips.length} env-gated skips`);
console.log(`run lists — chronos test: ${inChronos.size} files · npm test: ${inNpm.size} files`);
if (orphans.length) { console.log(`\nORPHANS (${orphans.length}) — on disk but not run:`); for (const o of orphans) console.log(`  ${o.file}  ✗ not in ${o.missingFrom}`); }
if (zeroAssert.length) { console.log(`\nZERO ASSERTIONS (${zeroAssert.length}) — can never fail:`); for (const z of zeroAssert) console.log(`  ${z.file} :: ${z.test}`); }
if (vacuous.length) { console.log(`\nVACUOUS (${vacuous.length}):`); for (const v of vacuous) console.log(`  ${v.file} :: ${v.test}`); }
if (dupes.length) { console.log(`\nDUPLICATE NAMES (${dupes.length}):`); for (const d of dupes) console.log(`  ${d.file} :: ${d.test}`); }
if (skips.length) { console.log('\nENV-GATED SKIPS (explicit reason, must be environmental):'); for (const s of skips) console.log(`  ${s.file} :: ${s.why}`); }
console.log(bad ? `\n✗ ${bad} problem(s)` : '\n✓ every test has a real assertion, every file is in both run lists, no duplicate names');
process.exit(bad ? 1 : 0);
