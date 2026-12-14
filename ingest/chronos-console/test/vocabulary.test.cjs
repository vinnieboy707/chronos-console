'use strict';
// docs/VOCABULARY.md is the vocabulary index of core terms (ported from Freebuff's root VOCABULARY.md, 2.9.80). It is
// normative: where code and it disagree, one of them is wrong. This test keeps the index whole and true for this line,
// pins the words the ported profit core already obeys, and keeps the "not yet aligned" list honest in both directions.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const V = read('docs/VOCABULARY.md');
const codeFiles = (dir) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.cjs')).map((f) => ({ file: `${dir}/${f}`, src: read(`${dir}/${f}`) }));

test('the index lists all 27 words, and each has its own section in order', () => {
  const rows = [...V.matchAll(/^\| (\d+) \| ([^|]+) \|/gm)].map((m) => [Number(m[1]), m[2].trim()]);
  assert.deepStrictEqual(rows.map((r) => r[0]), Array.from({ length: 27 }, (_, i) => i + 1), 'index rows 1..27');
  let at = 0;
  for (const [n, word] of rows) {
    const h = V.indexOf(`\n## ${n}. `, at);
    assert.ok(h > 0, `§${n} (${word}) has no section, or sections are out of order`);
    at = h + 1;
  }
  for (const must of ['One word, one meaning', 'A number carries its scope', '## Enforcement', '## Changing a definition']) assert.ok(V.includes(must), `missing: ${must}`);
});

test('every file the index says produces a word exists in this line', () => {
  const idx = V.slice(V.indexOf('## Index'), V.indexOf('\n---\n', V.indexOf('## Index')));
  const refs = [...idx.matchAll(/`((?:lib|tui|bin|test|contract)\/[^`\s]*|venues\.json|install\.sh)`/g)].map((m) => m[1]);
  assert.ok(refs.length >= 30, `only ${refs.length} file references in the index`);
  for (const r of refs) assert.ok(fs.existsSync(path.join(ROOT, r)), `the index names ${r}, which this line does not have`);
});

test('a leg is sendable and a route is routeReady; executable stays a venue capability (§2, §3)', () => {
  const scan = read('lib/scan.cjs');
  assert.match(scan, /sendable: c\.edges\.map\(\(e\) => routeReadyNow\(e\.m\)\)/, 'a ranked edge publishes sendable');
  assert.match(scan, /const routeReady = routeReadyNow\(m\)/, 'the market record is built from routeReadyNow');
  assert.ok(!/\bready: /.test(scan), 'lib/scan.cjs publishes no bare ready field');
  const eng = read('lib/engine.cjs');
  assert.match(eng, /m\.routeReady === false/, 'the guardrail reads routeReady');
  assert.ok(!/m\.ready === false/.test(eng));
});

test('a blocker is chosen by shortfall, not by code order (§12)', () => {
  const money = read('lib/money.cjs');
  assert.match(money, /function wall\(c\)/);
  assert.ok(!/SHORT\.find\(\(\[re\]\) => re\.test\(c\.reasons\[0\]/.test(money), 'reasons[0] is code order, never the blocker');
});

test('the "not yet aligned" list is exactly the banned words this line still uses', () => {
  const listed = /^- \*\*safe mode\*\*/m.test(V);
  const used = ['lib', 'tui', 'bin'].flatMap(codeFiles).filter(({ src }) => /\bsafe mode\b/i.test(src)).map((x) => x.file);
  assert.strictEqual(listed, used.length > 0, used.length ? `safe mode is used (${used.join(', ')}) and must stay listed` : 'safe mode is no longer used: remove it from "Not yet aligned"');
  for (const [re, why] of [[/\bhop count\b/i, 'say legs (§7)'], [/(seal|archive)[^.\n]{0,30}\bchecksum\b/i, 'say seal (§14): an EIP-55 checksum is a different thing']]) {
    for (const { file, src } of ['lib', 'tui', 'bin'].flatMap(codeFiles)) assert.ok(!re.test(src), `${file}: ${why}`);
  }
});
