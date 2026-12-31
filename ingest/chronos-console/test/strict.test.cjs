// PURPOSE: Strict.test module or file in chronos-console.
'use strict';
// Strict safety-net guards: every silent-failure class fails closed and is counted, never swallowed.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/strict.cjs');

test('mustParseJson throws with source + preview, never the full body', () => {
  assert.throws(() => S.mustParseJson('{bad', 'venues.json'), /invalid JSON in venues\.json/);
  assert.throws(() => S.mustParseJson(null, 'x'), /not text/);
  const big = 'x'.repeat(6 * 1024 * 1024);
  assert.throws(() => S.mustParseJson(big, 'big'), /over 5 MB/);
  assert.deepStrictEqual(S.mustParseJson('{"a":1}', 'ok'), { a: 1 });
});

test('mustReadJson distinguishes missing vs corrupt', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strict-'));
  assert.throws(() => S.mustReadJson(path.join(dir, 'no.json'), 'probe'), /missing probe/);
  fs.writeFileSync(path.join(dir, 'bad.json'), '{bad');
  assert.throws(() => S.mustReadJson(path.join(dir, 'bad.json'), 'probe'), /invalid JSON in probe/);
  fs.writeFileSync(path.join(dir, 'ok.json'), '{"v":2}');
  assert.deepStrictEqual(S.mustReadJson(path.join(dir, 'ok.json'), 'probe'), { v: 2 });
});

test('raw signing keys fail closed', () => {
  assert.deepStrictEqual(S.findRawKeys({ ARB_RPC_URL: 'x', PAYOUT_WALLET_PRIVATE_KEY: '0xabc' }), ['PAYOUT_WALLET_PRIVATE_KEY']);
  assert.deepStrictEqual(S.findRawKeys({ GAS_WALLET_PRIVATE_KEY: 'k', TAX_RESERVE_WALLET_PRIVATE_KEY: 'k2' }).sort(), ['GAS_WALLET_PRIVATE_KEY', 'TAX_RESERVE_WALLET_PRIVATE_KEY']);
  assert.deepStrictEqual(S.findRawKeys({ PAYOUT_WALLET_ADDRESS: '0xabc' }), []);
  assert.throws(() => S.assertNoRawKeys({ PRIVATE_KEY: '0x123' }, 'test'), /refusing to run.*PRIVATE_KEY/);
  assert.strictEqual(S.assertNoRawKeys({ ARB_RPC_URL: 'x' }, 'test'), true);
});

test('suppressed failures are counted, never silent', () => {
  S.resetSuppressed();
  assert.strictEqual(S.noteSuppressed('daemon:notify', new Error('x')), 1);
  assert.strictEqual(S.noteSuppressed('daemon:notify', new Error('y')), 2);
  assert.deepStrictEqual(S.suppressedCounts(), { 'daemon:notify': 2 });
  S.resetSuppressed();
});

test('every lib file keeps its use-strict header', () => {
  const fs = require('fs'); const path = require('path');
  for (const d of ['lib', 'bin', 'tui']) {
    for (const f of fs.readdirSync(path.join(__dirname, '..', d)).filter((x) => x.endsWith('.cjs'))) {
      const head = fs.readFileSync(path.join(__dirname, '..', d, f), 'utf8').split('\n').slice(0, 5).join('\n');
      assert.match(head, /use strict/, `${d}/${f} lost its use-strict header`);
    }
  }
});

test('no empty catch blocks remain in daemon hot path', () => {
  const fs = require('fs'); const path = require('path');
  const s = fs.readFileSync(path.join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  const silent = '.catch(()' + ' => {})'; // two pieces: this file plants no such pattern for its own audit to find
  assert.ok(!s.includes(silent), 'daemon still has a silent .catch');
  assert.ok(s.includes("noteSuppressed('daemon:notify'"), 'silent notifies must be counted');
});

// Fragments: a test that plants violations must not itself contain them, or the tree-wide audit below would fail on
// this file. Everything is assembled from characters no pattern here matches.
const Q = String.fromCharCode(39), B = String.fromCharCode(123), E = String.fromCharCode(125), F = 'Function';

const plantText = [
  'const a = 1;', // no directive first
  `const b = require(${Q}./planted${Q});`, // extension probing
  `const c = require(${Q}./not-here.cjs${Q});`, // no such file
  `try { x(); } catch (e) ${B}${E}`, // empty catch
  `const p = Promise.resolve(); p.catch(() => ${B}${E})`, // silent rejection
  `process.on(${Q}error${Q}, () => ${B}${E});`, // empty error listener
  `new ${F}(${Q}return 1${Q})();`, // generated code
].join('\n');

test('strict scrutiny covers every CommonJS file and finds nothing on this tree', () => {
  const fs = require('fs'); const path = require('path');
  const root = path.join(__dirname, '..');
  const a = S.audit();
  const disk = ['lib', 'bin', 'tui', 'test']
    .flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.cjs')).map((f) => `${d}/${f}`))
    .concat(fs.readdirSync(root).filter((f) => f.endsWith('.cjs'))).length;
  assert.strictEqual(a.files, disk, 'every CommonJS file is scrutinised, not only the ones a test happens to name');
  assert.deepStrictEqual(a.findings, [], 'strict findings:\n' + a.findings.map((f) => `${f.file}:${f.line} ${f.rule} — ${f.detail}`).join('\n'));
  for (const w of a.waived) assert.ok(w.reason.length >= 12, `${w.file}:${w.line} waives ${w.rule} without a reason`);
});

test('the auditor catches every rule it enforces, so a green tree means something', () => {
  const r = S.scrutinizeText('lib/planted.cjs', plantText, { root: S.ROOT });
  const hit = new Set(r.findings.map((f) => f.rule));
  for (const rule of ['header', 'resolution', 'unresolved', 'empty-catch', 'silent-catch', 'empty-error-handler', 'eval']) {
    assert.ok(hit.has(rule), `${rule} was not caught by the auditor that enforces it`);
  }
  assert.ok(r.findings.every((f) => f.fix && f.fix.length > 10), 'every finding names how to resolve it');
});

test('a comment is a reason only when it says something', () => {
  const said = S.scrutinizeText('lib/said.cjs', `'use strict';\ntry { x(); } catch (e) ${B} /* gone */ ${E}`, { root: S.ROOT });
  assert.deepStrictEqual(said.findings, []);
  assert.strictEqual(said.justified.length, 1);
  const blank = S.scrutinizeText('lib/blank.cjs', `'use strict';\ntry { x(); } catch (e) ${B} /* */ ${E}`, { root: S.ROOT });
  assert.ok(blank.findings.some((f) => f.rule === 'empty-catch'), 'a blank comment is a silent catch dressed up');
});

test('a waiver is written, printed, and never outlives its reason', () => {
  const greet = `'use strict';\n// strict-allow: unresolved — the -e script runs in a sealed copy\nconst x = require(${Q}./gone.cjs${Q});`;
  const ok = S.scrutinizeText('test/w.cjs', greet, { root: S.ROOT });
  assert.deepStrictEqual(ok.findings, []);
  assert.strictEqual(ok.waived.length, 1);
  assert.match(ok.waived[0].reason, /sealed copy/);
  const short = S.scrutinizeText('test/w.cjs', greet.replace('the -e script runs in a sealed copy', 'nah'), { root: S.ROOT });
  assert.ok(short.findings.some((f) => f.rule === 'unresolved'), 'a waiver without a reason waives nothing');
  const unused = S.scrutinizeText('test/w.cjs', `'use strict';\n// strict-allow: eval — nothing here needs waiving at all`, { root: S.ROOT });
  assert.ok(unused.findings.some((f) => f.rule === 'waiver'), 'a waiver with nothing to waive is drift and is reported');
});

test('a syntax error or a late directive means the tree is not in strict mode', () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strict-tree-'));
  fs.mkdirSync(path.join(root, 'lib'));
  fs.writeFileSync(path.join(root, 'lib', 'broken.cjs'), "'use strict';\nconst x = {;\n");
  fs.writeFileSync(path.join(root, 'lib', 'late.cjs'), "const a = 1;\n'use strict';\n");
  const a = S.audit({ root });
  const got = a.findings.map((f) => `${f.file}:${f.rule}`);
  assert.strictEqual(a.ok, false);
  assert.ok(got.includes('lib/broken.cjs:syntax'), 'a file that does not parse is a strict-mode finding');
  assert.ok(got.includes('lib/late.cjs:header'), 'a directive after code is not a directive');
  fs.rmSync(root, { recursive: true, force: true });
});

test('module resolution is strict: one exact file inside the console, or refused', () => {
  const path = require('path');
  const lib = path.join(S.ROOT, 'lib');
  assert.strictEqual(S.resolve('./strict.cjs', lib), path.join(lib, 'strict.cjs'));
  assert.throws(() => S.resolve('./strict', lib), /no explicit extension/);
  assert.throws(() => S.resolve('./nope.cjs', lib), /names no file/);
  assert.throws(() => S.resolve('strict.cjs', lib), /not relative/);
  assert.throws(() => S.resolve('../../../etc/passwd.cjs', lib), /leaves/);
  assert.throws(() => S.resolve('./lib', lib), /no explicit extension/);
});

test('one run list: chronos test, npm test and every file on disk agree', () => {
  const fs = require('fs'); const path = require('path');
  const root = path.join(__dirname, '..');
  const M = require('./manifest.cjs').files;
  const bin = fs.readFileSync(path.join(root, 'bin', 'chronos.cjs'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(bin, /test\/manifest\.cjs/, 'chronos test must read the one run list');
  assert.match(pkg.scripts.test, /chronos\.cjs test/, 'npm test must run the same suite, not a subset');
  const disk = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.cjs')).map((f) => 'test/' + f).sort();
  assert.deepStrictEqual(M.slice().sort(), disk, 'every test file on disk is in the run list, and nothing else');
  assert.strictEqual(new Set(M).size, M.length, 'no test file is listed twice');
});

test('the planted-bug harness is not a green light, and runs on a sealed tree', () => {
  // Two ways the instrument itself lied before 2026-11-29: it exited 0 with survivors, and it crashed with EACCES
  // on every code file `chronos seal` had made read-only. Both are reproduced here on a throwaway copy, never on
  // the live tree (which other test files read while node --test runs them in parallel).
  const fs = require('fs'); const os = require('os'); const path = require('path'); const cp = require('child_process');
  const root = path.join(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mutant-'));
  fs.cpSync(root, dir, { recursive: true, filter: (s) => !s.includes('node_modules') && !/\.(tgz|gz)$/.test(s) });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
  const H = path.join(dir, 'test', 'mutate.cjs');
  const NAME = 'two venues with one id merge silently';
  const VENUES = path.join(dir, 'test', 'venues.test.cjs');
  const SOURCE = path.join(dir, 'lib', 'venues.cjs');
  const real = fs.readFileSync(VENUES, 'utf8');
  fs.chmodSync(SOURCE, 0o444); // exactly what a sealed tree looks like
  const run = () => cp.spawnSync(process.execPath, [H, dir], { cwd: dir, encoding: 'utf8', env: { ...process.env, MUTANT_ONLY: NAME } });
  fs.writeFileSync(VENUES, "'use strict';\nconst test = require('node:test');\ntest('nothing', () => {});\n");
  const blind = run();
  assert.match(blind.stdout, /SURVIVED/, 'a mutant no test can fail must be named as a survivor');
  assert.notStrictEqual(blind.status, 0, 'a surviving mutant must make the harness exit non-zero');
  fs.writeFileSync(VENUES, real);
  const hit = run();
  assert.match(hit.stdout, /KILLED/, 'venues.test.cjs must kill a duplicate-id mutant on a read-only file');
  assert.strictEqual(hit.status, 0, 'a fully killed run exits 0');
  assert.strictEqual(fs.statSync(SOURCE).mode & 0o777, 0o444, 'the sealed read-only mode is restored');
  assert.ok(fs.readFileSync(SOURCE, 'utf8').includes('if (seen.has(v.id)) throw'), 'the original source is restored');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bare JSON.parse sites fail with context', () => {
  const fs = require('fs'); const path = require('path');
  const checks = [
    ['lib/agentllm.cjs', 'not valid JSON'],
    ['lib/deploy.cjs', 'mustReadJson'],
    ['lib/docs.cjs', 'mustParseJson'],
    ['lib/device.cjs', 'release archive unreadable'],
    ['lib/v2probe.cjs', 'mustReadJson'],
    ['lib/live.cjs', 'mustReadJson'],
  ];
  for (const [f, mark] of checks) {
    const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.ok(s.includes(mark), `${f} must fail closed with context (${mark})`);
  }
});

test('no tracked file is empty: an empty file is a missing file that still ships', () => {
  const { execFileSync } = require('child_process'); const fs = require('fs'); const path = require('path');
  const root = path.join(__dirname, '..');
  let list;
  try { list = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch (_) { return; } // a tarball install has no git index to compare
  const empty = list.split('\0').filter(Boolean).filter((p) => { try { return fs.statSync(path.join(root, p)).size === 0; } catch (_) { return true; } });
  assert.deepStrictEqual(empty, [], 'tracked but empty (or missing on disk): ' + empty.join(', '));
});

test('one address pattern: every 0x-address check comes from lib/addr.cjs', () => {
  const fs = require('fs'); const path = require('path');
  const root = path.join(__dirname, '..');
  const offenders = [];
  for (const dir of ['lib', 'tui', 'bin']) for (const f of fs.readdirSync(path.join(root, dir))) {
    if (!f.endsWith('.cjs') || (dir === 'lib' && f === 'addr.cjs')) continue;
    fs.readFileSync(path.join(root, dir, f), 'utf8').split('\n').forEach((line, i) => {
      if (/0x\[0-9a-fA-F\]{40}|0x\[0-9a-f\]{40}/.test(line)) offenders.push(`${dir}/${f}:${i + 1}: ${line.trim().slice(0, 80)}`);
    });
  }
  assert.deepStrictEqual(offenders, [], 'address regex outside lib/addr.cjs:\n' + offenders.join('\n'));
  // the two behaviours stay distinct: mixed case is an address, mixed case is never a "lowercase" address
  const A = require('../lib/addr.cjs');
  const mixed = '0x' + 'aB'.repeat(20), lower = '0x' + 'ab'.repeat(20);
  assert.ok(A.isAddress(mixed) && A.isAddress(lower));
  assert.ok(!A.ADDR_LOWER.test(mixed) && A.ADDR_LOWER.test(lower));
  assert.ok(!A.isAddress('0x' + 'ab'.repeat(19)) && !A.isAddress('') && !A.isAddress(null));
  assert.ok(A.ADDR_OR_OFF.test('off') && A.ADDR_OR_OFF.test(lower) && !A.ADDR_OR_OFF.test('0x12'));
});

test('the power laws are ingested whole: 48 numbered laws, each bound to a rule or refused', () => {
  const fs = require('fs'); const path = require('path');
  const root = path.join(__dirname, '..');
  const laws = fs.readFileSync(path.join(root, 'docs', 'reference', 'POWER-48.md'), 'utf8');
  const nums = [...laws.matchAll(/^\|\s*(\d{1,2})\s*\|/gm)].map((m) => Number(m[1]));
  assert.deepStrictEqual(nums, Array.from({ length: 48 }, (_, i) => i + 1), 'POWER-48 must carry laws 1..48, once each, in order');
  // the repo keeps POLICIES.md at the top, and a built release carries a copy beside the console folder's contents
  const polPath = [path.join(root, '..', '..', 'POLICIES.md'), path.join(root, 'POLICIES.md')].find((p) => fs.existsSync(p));
  assert.ok(polPath, 'POLICIES.md is where the laws are bound (repo root, or shipped in the release)');
  const pol = fs.readFileSync(polPath, 'utf8');
  const at = pol.indexOf('## 12. The 48 laws');
  assert.ok(at > 0, 'POLICIES.md has the §12 binding table');
  const bound = [...pol.slice(at).matchAll(/^\|\s*(\d{1,2})\s*\|/gm)].map((m) => Number(m[1]));
  assert.deepStrictEqual(bound, Array.from({ length: 48 }, (_, i) => i + 1), 'POLICIES §12 binds every law 1..48, once each');
  // a binding names a real policy row or is an explicit refusal
  const rows = [...pol.slice(at).matchAll(/^\|\s*(\d{1,2})\s*\|\s*([^|]+?)\s*\|/gm)];
  const BINDS = /\b(N[1-8]|G1|T1|INT|S0|GAS|PROFIT|SLIP|DD|LIVE|F1|F6|F7|RATE|PROV|BENCH|TEST|BROWSER|LOG|WAIT|API|ENV|HOOK)\b|refused/;
  for (const [, n, target] of rows) assert.match(target, BINDS, `law ${n} must name a policy row or be refused`);
});
