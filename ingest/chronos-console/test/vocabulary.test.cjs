// PURPOSE: Vocabulary.test module or file in chronos-console.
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
  assert.ok(/sendable: c\.edges\.map\(\(e\) => routeReadyNow\(e\.m\)\)/.test(src), 'the candidate record must publish `sendable`');
});

test('route readiness is routeReady, never a bare ready field', () => {
  const src = read('lib/scan.cjs');
  assert.ok(/routeReady: rms\[i\]\.routeReady/.test(src), 'the leg record publishes `routeReady`');
  assert.ok(!/\bready: rms\[i\]/.test(src), 'a leg must not publish a bare `ready`');
  assert.ok(/const routeReady = routeReadyNow\(m\)/.test(src), 'the market record is built from routeReadyNow');
  assert.ok(!/const ready = /.test(src), 'no bare ready local carries the predicate');
  const eng = read('lib/engine.cjs');
  assert.ok(/m\.routeReady === false/.test(eng), 'the guardrail reads routeReady');
  assert.ok(!/m\.ready === false/.test(eng), 'the guardrail must not read a bare ready');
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

test('the six pinnacle money words are defined and the gate carries shipReady', (t) => {
  const v = path.join(ROOT, '..', '..', 'VOCABULARY.md');
  if (!fs.existsSync(v)) return t.skip('installed copy: VOCABULARY.md is not shipped');
  const words = fs.readFileSync(v, 'utf8');
  for (const n of ['## 21. settled', '## 22. reconciled', '## 23. drawdown', '## 24. failLoud', '## 25. unresolved', '## 26. shipReady']) {
    assert.ok(words.includes(n), `${n} is missing from VOCABULARY.md`);
  }
  assert.ok(/module\.exports = \{ check, codeFiles, parse, unresolved \}/.test(read('lib/shipready.cjs')), 'shipReady lives in lib/shipready.cjs');
  const gate = read('lib/releasegate.cjs');
  assert.ok(/\['ship-ready',/.test(gate), 'the gate has a ship-ready step');
  assert.ok(/require\('\.\/shipready\.cjs'\)\.check\(\)/.test(gate), 'the step asks the module, not a copy of it');
  assert.ok(!/^\s*'?ship-ready'?:/m.test(gate), 'the ship-ready step must never be cached');
});

test('strict mode is a defined standard, and the audit at this commit is what decides it', (t) => {
  const v = path.join(ROOT, '..', '..', 'VOCABULARY.md');
  if (!fs.existsSync(v)) return t.skip('installed copy: VOCABULARY.md is not shipped');
  const words = fs.readFileSync(v, 'utf8');
  const at = words.indexOf('## 27. strict mode');
  assert.ok(at > 0, '§27 defines strict mode (the strictest standard: no errors, no syntax errors)');
  const end = words.indexOf('\n## ', at + 5);
  const s = words.slice(at, end < 0 ? words.length : end);
  for (const must of ['no errors', 'no syntax errors', 'most rigorous', '`chronos strict`', 'never waived']) {
    assert.ok(s.includes(must), `§27 must state "${must}"`);
  }
  const S = require('../lib/strict.cjs');
  assert.ok('syntax' in S.RULES, 'the audit parses every file: a syntax error is a finding');
  const a = S.audit();
  assert.strictEqual(a.ok, true, 'this tree is in strict mode: ' + a.findings.map((f) => `${f.file}:${f.line} ${f.rule}`).join(', '));
  assert.ok(a.files >= 300, 'strict mode is measured over every file, not a sample');
  assert.ok(S.lines(a).join('\n').includes('strict mode'), 'the report calls it by its defined name');
});

test('no shipped module publishes a bare ready field', () => {
  for (const f of ['lib/scan.cjs', 'lib/roster.cjs', 'lib/foresight.cjs', 'lib/policies.cjs']) {
    assert.ok(!/\bready:\s/.test(read(f)), `${f} publishes a bare ready field`);
  }
  assert.ok(/idle: 'available'/.test(read('lib/roster.cjs')), 'an idle cell is available, not ready');
});

test('executor readiness is executorReady at every call site', () => {
  assert.ok(/return \{ executorReady: false, why: `executor/.test(read('lib/executor.cjs')), 'readiness publishes executorReady');
  for (const f of ['lib/mode.cjs', 'lib/genie.cjs', 'lib/hive.cjs', 'lib/milestones.cjs', 'lib/money.cjs', 'lib/indicators.cjs', 'tui/app.cjs']) {
    assert.ok(!/\bexec\.ready\b|\bex\.ready\b|execInfo\.ready\b/.test(read(f)), `${f} still reads a bare executor ready`);
  }
});

test('no banned synonym is used as a status word in code, UI or CLI', () => {
  const banned = [
    [/\bsafe mode\b/i, 'say SHADOW with a held reason (VOCABULARY.md §11)'],
    [/\bready: rms\[i\]/i, 'say routeReady (VOCABULARY.md §2)'],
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

// The index is the specification of which words exist. A row without a section is a word with no definition; a section
// without Definition/Scope/Anchor is a sentence, not a definition. The keeper words (28-37) arrived with the liquidation
// bid, and their meanings are shared with the aave-keeper-base repository, so they must be here by name.
test('every index row has a definition with a scope and an anchor', (t) => {
  const v = path.join(ROOT, '..', '..', 'VOCABULARY.md');
  if (!fs.existsSync(v)) return t.skip('installed copy: VOCABULARY.md is not shipped');
  const text = fs.readFileSync(v, 'utf8');
  const from = text.indexOf('## Index');
  const to = text.indexOf('## 1. gap');
  assert.ok(from > 0 && to > from, 'the index and the first definition are both present');
  const rows = [...text.slice(from, to).matchAll(/^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|/gm)]
    .map((m) => ({ n: Number(m[1]), word: m[2].replace(/`/g, '').trim() }));
  assert.ok(rows.length >= 37, `the index names ${rows.length} words; 37 are defined`);
  for (const { n, word } of rows) {
    const head = `## ${n}. `;
    const at = text.indexOf(head);
    assert.ok(at > 0, `row ${n} (${word}) has no definition section`);
    const body = text.slice(at, text.indexOf('\n## ', at + 5));
    const first = word.split(' / ')[0].trim().toLowerCase().split(' ')[0];
    assert.ok(body.toLowerCase().includes(first), `§${n} must name the word ${first}`);
    for (const part of ['**Definition.**', '**Scope.**', '**Anchor.**']) {
      assert.ok(body.includes(part), `§${n} (${word}) has no ${part}`);
    }
  }
});

test('the keeper words are defined here, with the meaning the keeper gives them', (t) => {
  const v = path.join(ROOT, '..', '..', 'VOCABULARY.md');
  if (!fs.existsSync(v)) return t.skip('installed copy: VOCABULARY.md is not shipped');
  const text = fs.readFileSync(v, 'utf8');
  assert.match(text, /Words 28–37 are shared with the keeper/, 'the file says which words are shared');
  for (const w of ['slippage', 'price impact', 'gas ceiling', 'priority fee', 'health factor', 'close factor', 'liquidation bonus', 'collateral', 'kill switch', 'fail closed']) {
    assert.ok(text.includes(w), `${w} is missing: it is used by the liquidation bid and must be defined`);
  }
  assert.ok(/MAX_SLIPPAGE_BPS/.test(text), 'the slippage cap is named where slippage is defined');
  assert.ok(/GAS_CEILING_GWEI/.test(text), 'the gas ceiling is named where it is defined');
});

// VOCABULARY.md §44: complete is a claim about a full check, not about a merge, a push or one passing test. The
// definition below is the only allowed meaning; a status line may use the word only with the check evidence on it.
const COMPLETE_CLAUSES = [
  'full check was run on the current code',
  'exited 0',
  'every test passed',
  'strict lint clean',
  'strict TypeScript clean',
  'strict Python clean',
  'means **not complete**',
  'out of date'
];

function completeSection(text) {
  const at = text.indexOf('## 44. complete');
  if (at < 0) return null;
  const end = text.indexOf('\n## ', at + 5);
  return text.slice(at, end < 0 ? text.length : end);
}

function completeDefinitionProblems(text) {
  const section = completeSection(text);
  if (section === null) return ['§44 complete is missing from VOCABULARY.md'];
  return COMPLETE_CLAUSES.filter((clause) => !section.includes(clause))
    .map((clause) => `§44 complete is missing "${clause}"`);
}

function completeStatusProblems(readme) {
  const problems = [];
  const lines = readme.split('\n').filter((line) => /\bStatus\b/.test(line) && /\bCOMPLETE\b/.test(line));
  for (const line of lines) {
    for (const clause of ['exit 0', 'every test passed', 'strict lint clean', 'strict TypeScript clean', 'strict Python clean']) {
      if (!line.includes(clause)) problems.push(`a status line claims COMPLETE without "${clause}": ${line.slice(0, 80)}`);
    }
  }
  return problems;
}

test('§44 complete means the full check ran and exited 0, and the definition cannot be weakened', (t) => {
  const v = path.join(ROOT, '..', '..', 'VOCABULARY.md');
  if (!fs.existsSync(v)) return t.skip('installed copy: VOCABULARY.md is not shipped');
  const text = fs.readFileSync(v, 'utf8');
  assert.deepStrictEqual(completeDefinitionProblems(text), [], 'VOCABULARY.md §44 must hold the full strict definition of complete');
  const weakened = text.replace('exited 0', 'finished');
  assert.notStrictEqual(weakened, text, 'the red fixture must change the definition');
  assert.ok(completeDefinitionProblems(weakened).some((problem) => /exited 0/.test(problem)), 'a definition that loses exit 0 must fail');
  const agents = fs.readFileSync(path.join(ROOT, '..', '..', 'AGENTS.md'), 'utf8');
  assert.ok(agents.includes('full check was run on the current code, exited 0'), 'AGENTS.md repeats the strict rule');
  const readme = fs.readFileSync(path.join(ROOT, '..', '..', 'README.md'), 'utf8');
  assert.deepStrictEqual(completeStatusProblems(readme), [], 'README status must not claim complete without the check evidence');
  const bad = '> **Status, verified today:** **COMPLETE.** Merged and pushed.\n';
  assert.ok(completeStatusProblems(bad).length > 0, 'a complete claim with no exit 0 evidence must be refused');
  const good = '> **Status, verified today:** **COMPLETE.** Full check ran on the current code, exit 0; every test passed; strict lint clean; strict TypeScript clean; strict Python clean.\n';
  assert.deepStrictEqual(completeStatusProblems(good), [], 'a complete claim with full check evidence passes');
});
