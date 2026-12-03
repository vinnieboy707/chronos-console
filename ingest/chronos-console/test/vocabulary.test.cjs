'use strict';
// VOCABULARY.md is the spec and the code has to match it, not the other way round. Each test below pins one place where
// a word was carrying two meanings, so re-introducing the old wording fails the suite instead of quietly returning.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const codeFiles = (dir) => fs.readdirSync(path.join(ROOT, dir))
  .filter((f) => f.endsWith('.cjs'))
  .map((f) => ({ file: `${dir}/${f}`, src: fs.readFileSync(path.join(ROOT, dir, f), 'utf8') }));

test('a leg is sendable, never "executable" (executable is a venue capability)', () => {
  const src = read('lib/scan.cjs');
  assert.ok(/sendable: !!rms\[i\]\.executable/.test(src), 'the leg record must publish `sendable`');
  assert.ok(!/executable: !!rms\[i\]\.executable/.test(src), 'a leg must not publish `executable`');
  assert.ok(/sendable: c\.edges\.map\(\(e\) => readyNow\(e\.m\)\)/.test(src), 'the candidate record must publish `sendable`');
});

test('"approved" is not aliased to "profitable"', () => {
  const src = read('tui/app.cjs');
  assert.ok(!/const profitable = /.test(src), 'the profitable() alias over approved candidates must not return');
  assert.ok(/const approvedOnes = /.test(src), 'the listing helper is approvedOnes');
  assert.ok(!/none profitable now/.test(src), 'the empty state says approved, not profitable');
});

test('a net figure is labelled expected or realized, never bare', () => {
  const src = read('tui/app.cjs');
  assert.ok(/netExpected after every cost/.test(src), 'the chart label names netExpected');
  assert.ok(!/· net after every cost/.test(src), 'a bare "net" label must not return');
  assert.ok(/netExpected`, \{ fg: T\.green \}\)/.test(src), 'the shadow-run line names netExpected');
});

test('a step alert carries its ladder count (of 8)', () => {
  const src = read('lib/milestones.cjs');
  assert.ok(/Step \$\{m\.step\} of \$\{list\.length\} verified/.test(src), 'a verified step names "N of 8"');
  assert.ok(/Step \$\{m\.step\} of \$\{list\.length\} no longer holds/.test(src), 'a lapsed step names "N of 8"');
  assert.ok(/Step \$\{current\.step\} of \$\{list\.length\} needs you/.test(src), 'a waiting step names "N of 8"');
  assert.ok(!/`✗ Step \$\{m\.step\} no longer holds/.test(src), 'the bare "Step N" form must not return');
});

test('a stage alert carries its own ladder count (of 7) and never the word step', () => {
  const src = read('lib/health.cjs');
  assert.ok(/stage \$\{pr\.current\.n\} of 7/.test(src), 'the profit-stage problem names "stage N of 7"');
  assert.ok(!/step \$\{pr\.current\.n\}/i.test(src), 'a profit stage is never called a step');
});

test('no banned synonym is used as a status word in code, UI or CLI', () => {
  const banned = [
    [/\bsafe mode\b/i, 'say SHADOW with a held reason (VOCABULARY.md §11)'],
    [/\bhop count\b/i, 'say legs (§7)'],
    [/(seal|archive)[^.]{0,30}\bchecksum\b/i, 'say seal (§14) — an EIP-55 checksum is a different thing'],
  ];
  for (const dir of ['lib', 'tui', 'bin']) {
    for (const { file, src } of codeFiles(dir)) {
      for (const [re, why] of banned) {
        assert.ok(!re.test(src), `${file} uses a banned word: ${why}`);
      }
    }
  }
});
