// PURPOSE: Definitions.test module or file in chronos-console.
'use strict';
// A definition is enforced only if it says what it covers, what proves it, what not to say, and which check refuses a
// drift. This test holds VOCABULARY.md to that shape for every word, so "we have definitions" cannot quietly become a
// list of opinions with no anchor.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const FILE = path.join(REPO, 'VOCABULARY.md');
const has = fs.existsSync(FILE);
const src = has ? fs.readFileSync(FILE, 'utf8') : '';
const sections = [...src.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => ({ n: Number(m[1]), word: m[2].trim(), at: m.index, body: '' }));
for (let i = 0; i < sections.length; i++) sections[i].body = src.slice(sections[i].at, i + 1 < sections.length ? sections[i + 1].at : src.indexOf('\n## Enforcement'));

test('every defined word declares its scope, anchor and banned uses', { skip: has ? false : 'installed copy: VOCABULARY.md is not shipped' }, () => {
  assert.ok(sections.length >= 26, `only ${sections.length} numbered definitions found`);
  for (const s of sections) {
    for (const field of ['Scope', 'Anchor']) {
      assert.match(s.body, new RegExp(`\\*\\*${field}\\.\\*\\*`), `§${s.n} ${s.word} has no **${field}.** line`);
    }
    // older entries say "Banned for this meaning" because the word carries more than one sense
    assert.match(s.body, /\*\*Banned(?: for this meaning)?\.\*\*/, `§${s.n} ${s.word} has no banned-uses line`);
    assert.ok(s.body.replace(/^## .*$/m, '').trim().length > 120, `§${s.n} ${s.word} has no real definition`);
  }
});

test('the index lists every numbered definition exactly once', { skip: has ? false : 'installed copy: VOCABULARY.md is not shipped' }, () => {
  const index = src.slice(src.indexOf('## Index'), src.indexOf('## 1. gap'));
  for (const s of sections) {
    const hits = index.split('\n').filter((l) => new RegExp(`^\\|\\s*${s.n}\\s*\\|`).test(l)).length;
    assert.strictEqual(hits, 1, `the index must list §${s.n} ${s.word} exactly once (found ${hits})`);
  }
});

test('the enforcement section names the checks that run, and each one exists', { skip: has ? false : 'installed copy: VOCABULARY.md is not shipped' }, () => {
  const at = src.indexOf('## Enforcement');
  assert.ok(at > -1, 'VOCABULARY.md has no Enforcement section');
  const body = src.slice(at);
  assert.ok(body.includes('test/vocabulary.test.cjs'), 'the Enforcement section must name the vocabulary test');
  assert.ok(fs.existsSync(path.join(ROOT, 'test/vocabulary.test.cjs')), 'test/vocabulary.test.cjs does not exist');
  // the other two enforcement points are commands; they must exist under their real names
  assert.ok(body.includes('docs --check'), 'the Enforcement section must name `chronos docs --check`');
  assert.ok(fs.existsSync(path.join(ROOT, 'lib', 'docs.cjs')), 'lib/docs.cjs does not exist');
  assert.ok(body.includes('release-check'), 'the Enforcement section must name `chronos release-check`');
  assert.ok(fs.existsSync(path.join(ROOT, 'lib', 'releasegate.cjs')), 'lib/releasegate.cjs does not exist');
  const gate = require('../lib/releasegate.cjs').STEPS.map((s) => s[0]);
  assert.ok(gate.includes('vocabulary'), 'the release gate must keep the vocabulary step');
  assert.ok(gate.includes('settings'), 'the parameter table is enforced by the settings step');
});
