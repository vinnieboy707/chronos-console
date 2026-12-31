// PURPOSE: Tooling coverage.test module or file in chronos-console.
'use strict';
// Covers the tooling helpers and policy/vocabulary rules that had no test named for them.
// Every test asserts real behaviour and fails when the behaviour is broken.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const tmpdir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
function writeTree(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
}

// ---- gate-common -----------------------------------------------------------
test('gate-common: rootArg reads --root, --root= and falls back; fileText reports missing and non-files; PT_TIME pins the Pacific suffix', async () => {
  const { rootArg, isMain, fileText, norm, report, PT_TIME } = await import('../lib/gate-common.mjs');
  assert.strictEqual(rootArg(['--root', '/tmp/a'], '/fallback'), path.resolve('/tmp/a'));
  assert.strictEqual(rootArg(['--root=/tmp/b'], '/fallback'), path.resolve('/tmp/b'));
  assert.strictEqual(rootArg(['x'], '/fallback'), '/fallback');
  assert.strictEqual(isMain('file:///not/this/file.mjs'), false);
  const dir = tmpdir('gate-common-');
  try {
    writeTree(dir, { 'a.txt': 'hello world', 'sub/b.txt': 'x' });
    assert.deepStrictEqual(fileText(dir, 'a.txt'), { ok: true, text: 'hello world' });
    assert.strictEqual(fileText(dir, 'missing.txt').ok, false);
    assert.match(fileText(dir, 'missing.txt').why, /missing missing\.txt/);
    assert.strictEqual(fileText(dir, 'sub').ok, false, 'a directory is not a file');
    assert.strictEqual(norm('  a \n\t b  '), 'a b');
    assert.ok(PT_TIME.test('2026-12-31 10:00 PST'));
    assert.ok(PT_TIME.test('2026-12-31 10:00 PDT'));
    assert.ok(!PT_TIME.test('2026-12-31 10:00 UTC'), 'a bare UTC time is refused');
    assert.ok(!PT_TIME.test('2026-12-31T10:00Z'));
    const before = process.exitCode;
    const good = report('x', [], 'ok');
    assert.strictEqual(good, true);
    assert.strictEqual(report('x', ['bad'], 'ok'), false, 'report returns false on failures');
    assert.strictEqual(process.exitCode, 1, 'report sets a failing exit code');
    process.exitCode = before;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- tune-history ----------------------------------------------------------
test('tune-history: refuses secret keys, appends decision files at 0600, and undoLast restores the before value', async () => {
  const { assertSafeKey, appendDecision, undoLast } = await import('../lib/tune-history.mjs');
  assert.throws(() => assertSafeKey('API_KEY'), /refuses secret key/);
  assert.throws(() => assertSafeKey('SUPABASE_SERVICE_KEY'), /refuses secret key/);
  assert.throws(() => assertSafeKey('MNEMONIC'), /refuses secret key/);
  assert.doesNotThrow(() => assertSafeKey('MIN_NET_PROFIT_USD'));
  const dir = tmpdir('tune-');
  try {
    assert.deepStrictEqual(undoLast({ dataDir: dir }), { ok: false, detail: 'no history' });
    assert.throws(() => appendDecision({ dataDir: dir, change: { before: {}, after: { SIGNER_KEY: 'x' } } }), /refuses secret key/);
    appendDecision({ dataDir: dir, change: { before: { MAX_SLIPPAGE_BPS: 30 }, after: { MAX_SLIPPAGE_BPS: 50, MIN_NET_PROFIT_USD: 0.1 }, reason: 'tune' } });
    const hist = path.join(dir, 'tune-history.jsonl');
    const applied = JSON.parse(fs.readFileSync(path.join(dir, 'tune-applied.json'), 'utf8'));
    assert.strictEqual(applied.MAX_SLIPPAGE_BPS, 50);
    assert.strictEqual(applied.MIN_NET_PROFIT_USD, 0.1);
    assert.strictEqual(fs.readFileSync(hist, 'utf8').trim().split('\n').length, 1);
    const backup = JSON.parse(fs.readFileSync(path.join(dir, 'tune-backup.json'), 'utf8'));
    assert.strictEqual(backup.MAX_SLIPPAGE_BPS, 30, 'backup keeps the before value');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(hist).mode & 0o777, 0o600, 'history is owner-only');
    const undo = undoLast({ dataDir: dir });
    assert.strictEqual(undo.ok, true);
    assert.strictEqual(undo.restored.MAX_SLIPPAGE_BPS, 30);
    const after = JSON.parse(fs.readFileSync(path.join(dir, 'tune-applied.json'), 'utf8'));
    assert.strictEqual(after.MAX_SLIPPAGE_BPS, 30, 'undo restores the after change');
    assert.ok(!('MIN_NET_PROFIT_USD' in after), 'undo removes a key that had no before value');
    assert.strictEqual(fs.readFileSync(hist, 'utf8').trim().split('\n').length, 2, 'undo appends an audit row');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- profit-paths ----------------------------------------------------------
test('profit-paths: every path is well formed and nextProfitAction picks the first unmet dependency', async () => {
  const { PROFIT_PATHS, nextProfitAction } = await import('../lib/profit-paths.mjs');
  assert.ok(Array.isArray(PROFIT_PATHS) && PROFIT_PATHS.length >= 4);
  for (const p of PROFIT_PATHS) {
    assert.ok(typeof p.id === 'string' && p.id.length > 0, 'each path has an id');
    assert.ok(typeof p.earns === 'string' && p.earns.length > 0, 'each path says what it earns');
    assert.ok(Array.isArray(p.needs), 'each path lists its needs');
    assert.ok(typeof p.prove === 'string' && p.prove.length > 0, 'each path names its proof');
  }
  assert.match(nextProfitAction({}), /owner YES/);
  assert.match(nextProfitAction({ dromosAllowlisted: true }), /executor unlock/);
  assert.match(nextProfitAction({ dromosAllowlisted: true, signerEnrolled: true }), /FIRECRAWL_API_KEY/);
  assert.match(nextProfitAction({ dromosAllowlisted: true, signerEnrolled: true, firecrawlKey: true }), /keyed rescan/);
});

// ---- settings-drift CLI ----------------------------------------------------
test('settings-drift: identical env files exit 0, a changed money key exits 1 with DRIFT, missing args exit 2', () => {
  const dir = tmpdir('drift-');
  const script = path.join(ROOT, 'tooling', 'lib', 'settings-drift.mjs');
  try {
    writeTree(dir, {
      'a.env': 'MIN_NET_PROFIT_USD=0.05\nCHRONOS_MODE=shadow\nIGNORED=1\n',
      'b.env': 'MIN_NET_PROFIT_USD=0.05\nCHRONOS_MODE=shadow\nIGNORED=2\n',
      'c.env': 'MIN_NET_PROFIT_USD=0.10\nCHRONOS_MODE=shadow\n',
    });
    const same = spawnSync(process.execPath, [script, path.join(dir, 'a.env'), path.join(dir, 'b.env')], { encoding: 'utf8' });
    assert.strictEqual(same.status, 0, same.stdout + same.stderr);
    assert.match(same.stdout, /ALL MATCH on watched keys/);
    const drift = spawnSync(process.execPath, [script, path.join(dir, 'a.env'), path.join(dir, 'c.env')], { encoding: 'utf8' });
    assert.strictEqual(drift.status, 1, 'a changed watched key must exit 1');
    assert.match(drift.stdout, /DRIFT MIN_NET_PROFIT_USD: phone=0\.05 cloud=0\.10/);
    const usage = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    assert.strictEqual(usage.status, 2, 'missing arguments must exit 2');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- gate library validate functions (red and green) -----------------------
test('known-errors: parseLedger and validate accept a resolving row and reject a bad commit or an orphan guarding test', async () => {
  const { parseLedger, validate } = await import('../lib/known-errors.mjs');
  const dir = tmpdir('ke-');
  try {
    writeTree(dir, { 'docs/S.md': 'fixed here\n', 't.test.cjs': "test('guards the fault', () => {});\n" });
    const text = '# Known errors\n\n| ID | Fault | Fix commit | Guarding test | Source |\n| --- | --- | --- | --- | --- |\n| KE-1 | lost row | c7166bd0 | `t.test.cjs :: guards the fault` | `docs/S.md` |\n';
    const rows = parseLedger(text);
    assert.strictEqual(rows.length, 1);
    assert.deepStrictEqual(validate(rows, dir), []);
    const badCommit = validate([{ ...rows[0], fixCommit: 'not-hex' }], dir);
    assert.ok(badCommit.some((e) => /not a hex commit hash/.test(e)), badCommit.join('; '));
    const orphan = validate([{ ...rows[0], test: 't.test.cjs :: no such test' }], dir);
    assert.ok(orphan.some((e) => /not found in t\.test\.cjs/.test(e)), orphan.join('; '));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('money-plan: parsePlan and validate require the four blockers, a resolving source and a PT read time', async () => {
  const { parsePlan, validate } = await import('../lib/money-plan.mjs');
  const dir = tmpdir('mp-');
  try {
    writeTree(dir, { 'docs/S.md': 'source\n' });
    const row = (id, blocker, readAt, source = 'docs/S.md') => `| ${id} | ${blocker} | state | ${source} | ${readAt} | owner | yes |`;
    const good = [
      row('MP-1', 'executor key', '2026-12-31 10:00 PST'),
      row('MP-2', 'gas money on the operator', '2026-12-31 10:00 PST'),
      row('MP-3', 'contract not deployed', '2026-12-31 10:00 PST'),
      row('MP-4', '24/7 host', '2026-12-31 10:00 PST'),
    ].join('\n');
    const rows = parsePlan(good);
    assert.strictEqual(rows.length, 4);
    assert.deepStrictEqual(validate(rows, dir), []);
    const badTime = validate(parsePlan(good.replace('2026-12-31 10:00 PST', '2026-12-31 10:00 UTC')), dir);
    assert.ok(badTime.some((e) => /PT time/.test(e)), badTime.join('; '));
    const missingBlocker = validate(rows.slice(0, 3), dir);
    assert.ok(missingBlocker.some((e) => /required blocker missing/.test(e)), missingBlocker.join('; '));
    const missingSource = validate(parsePlan(good.replace('docs/S.md', 'docs/NOPE.md')), dir);
    assert.ok(missingSource.some((e) => /source docs\/NOPE\.md does not exist/.test(e)), missingSource.join('; '));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('proof-register: validate accepts a sourced row and rejects a changed quote, a UTC read time and a dead test', async () => {
  const { validate } = await import('../lib/proof-register.mjs');
  const dir = tmpdir('pr-');
  try {
    writeTree(dir, { 'docs/S.md': 'the quoted policy line here\n', 't.test.cjs': "test('guards the proof', () => {});\n" });
    const row = {
      id: 'P1', kind: 'rule', plain: 'plain meaning', quote: 'quoted policy line',
      source: { file: 'docs/S.md', line: 1, readAt: '2026-12-31 10:00 PST' },
      link: 'docs/S.md#L1', test: 't.test.cjs :: guards the proof',
    };
    assert.deepStrictEqual(validate([row], dir), []);
    const changed = validate([{ ...row, quote: 'different words' }], dir);
    assert.ok(changed.some((e) => /quote no longer matches/.test(e)), changed.join('; '));
    const utc = validate([{ ...row, source: { ...row.source, readAt: '2026-12-31 10:00 UTC' } }], dir);
    assert.ok(utc.some((e) => /PT read time/.test(e)), utc.join('; '));
    const deadTest = validate([{ ...row, test: 't.test.cjs :: gone' }], dir);
    assert.ok(deadTest.some((e) => /not found in t\.test\.cjs/.test(e)), deadTest.join('; '));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('webhook-routing, rate-budget and stats-gate: the shared readers return the repo facts they guard', async () => {
  const wr = await import('../lib/webhook-routing.mjs');
  const kinds = [...wr.discoverKinds(ROOT)];
  assert.ok(kinds.length > 0, 'discoverKinds returns the discovered kinds');
  for (const k of ['escalated', 'resolved', 'mirror', 'verify']) assert.ok(kinds.includes(k), `missing kind ${k}`);
  const rb = await import('../lib/rate-budget.mjs');
  const comps = rb.loadComponents(ROOT);
  assert.ok(comps.gaps && typeof comps.gaps === 'object' && Object.keys(comps.gaps).length > 0, 'GAPS loaded');
  assert.ok(comps.gaps.DEFAULT > 0, 'DEFAULT gap exists');
  assert.ok(comps.providers.size > 0, 'providers found');
  const sg = await import('../lib/stats-gate.mjs');
  const computed = sg.compute(ROOT);
  assert.deepStrictEqual(computed.errors, [], 'compute reports no errors on this tree');
  const baseline = JSON.parse(read('tooling/lib/stats-baseline.json'));
  for (const [id, value] of Object.entries(computed.values)) {
    assert.strictEqual(baseline.figures[id].value, value, `baseline figure ${id} matches the tree`);
  }
});

// ---- rule-test map canary --------------------------------------------------
test('check-rule-tests: fails on a missing rule entry, passes when the entry and its test resolve', () => {
  const dir = tmpdir('rt-');
  const script = path.join(ROOT, 'scripts', 'check-rule-tests.mjs');
  try {
    writeTree(dir, {
      'docs/skills/R1-money-safe-coding.md': 'No code that signs ships without the checks.\n',
      't.test.cjs': "test('guards R1', () => {});\n",
      'docs/skills/rule-tests.json': JSON.stringify({ schema: 1, rules: [] }),
    });
    const red = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(red.status, 1, red.stdout + red.stderr);
    assert.match(red.stderr, /R1 is carried but has no entry/);
    writeTree(dir, {
      'docs/skills/rule-tests.json': JSON.stringify({
        schema: 1,
        rules: [{
          id: 'R1', ruleFile: 'docs/skills/R1-money-safe-coding.md',
          covers: 'No code that signs ships without the checks.',
          tests: [{ file: 't.test.cjs', name: 'guards R1', command: 'node --test t.test.cjs', fails: 'the refusal is accepted' }],
        }],
      }),
    });
    const green = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(green.status, 0, green.stdout + green.stderr);
    assert.match(green.stdout, /rule-tests: ok/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- policy and vocabulary enforcement -------------------------------------
test('policies and vocabulary: every term has its definition, scope and anchor, every policy names its source and enforcer, and every judge is a real test', () => {
  const vocab = read('VOCABULARY.md');
  const rows = [...vocab.matchAll(/^\| (\d+) \| ([^|]+) \|/gm)].map((m) => ({ n: m[1], word: m[2].trim() }));
  assert.ok(rows.length >= 40, `expected the full vocabulary index, got ${rows.length}`);
  for (const r of rows) {
    const heading = new RegExp(`^## ${r.n}\\. `, 'm');
    assert.ok(heading.test(vocab), `term ${r.n} ${r.word} has no definition section`);
  }
  const sections = vocab.split(/^## \d+\. /m).slice(1);
  assert.ok(sections.length >= 40);
  for (const s of sections) {
    const first = s.split('\n')[0].trim();
    assert.ok(/\*\*Definition\.\*\*/.test(s), `term "${first}" has no Definition`);
    assert.ok(/\*\*Scope\.\*\*/.test(s), `term "${first}" has no Scope`);
    assert.ok(/\*\*Anchor\.\*\*/.test(s), `term "${first}" has no Anchor (its on-chain source)`);
  }
  const policies = read('POLICIES.md');
  assert.ok(/\*\*Authority:\*\*/.test(policies), 'the policy file names its authority/source');
  assert.match(policies, /\*\*Guidance sources merged into this file/);
  const prows = [];
  const PID = /^(?:N\d|G\d|T\d|INT|S0|GAS|PROFIT|SLIP|DD|LIVE|F\d(?:–F\d)?|RATE|PROV|BENCH|TEST|BROWSER|LOG|WAIT|API|ENV|HOOK)$/;
  for (const line of policies.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.length < 4 || !PID.test(cells[0])) continue;
    prows.push({ id: cells[0], cells });
  }
  assert.ok(prows.length >= 25, `expected the policy matrix, got ${prows.length} rows`);
  for (const r of prows) {
    assert.ok(r.cells[1].length > 0, `policy ${r.id} has no rule text`);
    assert.ok(r.cells.slice(2).every((c) => c.length > 0), `policy ${r.id} has an empty knob, enforcer or proof`);
  }
  // every named proving test file exists, and the policy-consistency gate agrees with the code
  const named = [...policies.matchAll(/`(test\/[A-Za-z0-9_.-]+\.test\.cjs)`/g)].map((m) => m[1]);
  for (const t of named) assert.ok(fs.existsSync(path.join(ROOT, 'ingest', 'chronos-console', t)), `policy proof test ${t} is missing`);
  const consistency = spawnSync(process.execPath, ['tooling/lib/policy-consistency.mjs'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(consistency.status, 0, consistency.stdout + consistency.stderr);
  // the vocabulary test inside the console is the judge that fails when a word drifts
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const judge = spawnSync(process.execPath, ['--test', 'test/vocabulary.test.cjs'], { cwd: path.join(ROOT, 'ingest', 'chronos-console'), encoding: 'utf8', timeout: 60000, env });
  assert.strictEqual(judge.status, 0, judge.stdout + judge.stderr);
  assert.ok(!/fail [1-9]/.test(judge.stdout), 'the vocabulary judge reported no failures');
});
