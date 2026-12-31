#!/usr/bin/env node
// PURPOSE: Policy/parameter consistency: POLICIES.md and the code must say the same thing.
// Policy/parameter consistency: POLICIES.md and the code must say the same thing.
// POLICIES.md is the only policy document (consolidated 2026-11-30, see its §11): the policy matrix, the provider
// quota budgets and the file/review contract were merged into it. A rule the document and the code describe
// differently is a conflict even when no git marker exists; a retired policy file coming back is a conflict too.
// Exit 1 on the first disagreement.
//
// usage: node tooling/lib/policy-consistency.mjs [repoRoot]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..'));
const PKG = path.join(ROOT, 'ingest', 'chronos-console');
const POL = path.join(ROOT, 'POLICIES.md');
const require_ = createRequire(path.join(PKG, 'package.json'));

const problems = [];
const fail = (m) => problems.push(m);
const read = (p) => fs.readFileSync(p, 'utf8');
const num = (s) => Number(String(s).replace(/[,\s]/g, ''));
const word = (n) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'][n] || String(n);
const pol = read(POL);

// ---- 1. execution policy: code is the source of truth -------------------
const execCode = read(path.join(PKG, 'lib', 'execpolicy.cjs'));
const execEntries = [...execCode.matchAll(/\{ key: '([A-Z0-9_]+)', def: ([^,]+), min: ([^,]+), max: ([^,]+)/g)]
  .map((m) => ({ key: m[1], def: num(m[2]), min: num(m[3]), max: num(m[4]) }));
if (execEntries.length < 10) fail(`execpolicy: parsed only ${execEntries.length} bounds entries`);

const tableRows = (doc) => {
  const out = new Map();
  for (const line of doc.split('\n')) {
    const m = line.match(/^\| `([A-Z0-9_]+)` \| ([^|]+?) \| ([^|]+?) \|$/);
    if (m) out.set(m[1], { def: m[2].trim(), range: m[3].trim() });
  }
  return out;
};
const polRows = tableRows(pol);
for (const e of execEntries) {
  const row = polRows.get(e.key);
  if (!row) { fail(`POLICIES.md: missing parameter row for ${e.key}`); continue; }
  const d = String(row.def).replace(/[`,]/g, '').trim();
  if (num(d) !== e.def) fail(`POLICIES.md: ${e.key} default ${d} but code says ${e.def}`);
  const r = row.range.match(/([0-9][0-9,.]*)\s*(?:–|-|to)\s*([0-9][0-9,.]*)/);
  if (!r) { if (!/auto|shadow/.test(row.range)) fail(`POLICIES.md: ${e.key} range "${row.range}" is not numeric and not an enum`); continue; }
  if (num(r[1]) !== e.min || num(r[2]) !== e.max) fail(`POLICIES.md: ${e.key} range ${r[1]}–${r[2]} but code says ${e.min}–${e.max}`);
}

// ---- 2. required money settings: code list == the document --------------
const cfg = read(path.join(PKG, 'lib', 'config.cjs'));
const block = cfg.slice(cfg.indexOf('const REQUIRED_NUMBERS'), cfg.indexOf('const REQUIRED_LISTS'));
const required = [...block.matchAll(/^\s{2}([A-Z0-9_]+):/gm)].map((m) => m[1]);
const ladder = (cfg.match(/REQUIRED_LISTS\s*=\s*\{([^}]*)\}/) || [, ''])[1].match(/[A-Z0-9_]{3,}/g) || [];
for (const k of [...required, ...ladder]) if (!pol.includes(k)) fail(`POLICIES.md: required money setting ${k} is not named`);
if (!new RegExp(`${required.length} required numbers|${word(required.length)} required`, 'i').test(pol)) fail(`POLICIES.md: does not state the count (${required.length}) of required numbers`);

// ---- 3. pacer gaps: code values appear in the document ------------------
const { DEFAULT_GAPS } = require_(path.join(PKG, 'lib', 'apipace.cjs'));
for (const [host, ms] of Object.entries(DEFAULT_GAPS)) {
  if (host === 'DEFAULT') continue;
  if (!new RegExp(`${ms}\\s*ms`).test(pol)) fail(`POLICIES.md: pacer ${host} ${ms} ms missing`);
  if (!/blockscout|etherscan|alchemy|openrouter|supabase|firecrawl/.test(host)) continue;
  if (!pol.toLowerCase().includes(host.split('.').slice(-2).join('.').replace('api.', ''))) fail(`POLICIES.md: pacer host ${host} missing`);
}
if (!/firecrawl/i.test(pol)) fail('POLICIES.md: firecrawl pacer gap missing');

// ---- 4. tuning defaults -------------------------------------------------
const envKeys = read(path.join(PKG, 'lib', 'envkeys.cjs'));
for (const key of ['SCAN_CONCURRENCY', 'SCAN_PARALLEL', 'QUOTE_BATCH', 'QUOTE_BATCH_MAX', 'MARKET_CACHE_MIN']) {
  const m = envKeys.match(new RegExp(`key: '${key}'[^}]*def: '([0-9]+)'`));
  if (!m) { fail(`envkeys: ${key} missing or has no numeric default`); continue; }
  const pair = new RegExp(`\`${key}\`\\s*${m[1]}\\b`);
  if (!pair.test(pol)) fail(`POLICIES.md: ${key} default ${m[1]} missing`);
}

// ---- 5. foresight + spend + T1 -----------------------------------------
const fore = read(path.join(PKG, 'lib', 'foresight.cjs'));
const steps = Number((fore.match(/const STEPS = (\d+)/) || [])[1]);
if (!Number.isFinite(steps)) fail('foresight: STEPS not found');
else if (!new RegExp(`CHRONOS_FORESIGHT_STEPS\`?\\s*${steps}\\b`).test(pol)) fail(`POLICIES.md: foresight steps ${steps} missing`);
const spend = read(path.join(PKG, 'lib', 'spend.cjs'));
const cap = (spend.match(/DEFAULT_CAP_USD = ([\d.]+)/) || [])[1];
const ai = (spend.match(/DEFAULT_AI_CALL_USD = ([\d.]+)/) || [])[1];
for (const [name, v] of [['CHRONOS_DAILY_SPEND_CAP_USD', cap], ['CHRONOS_AI_CALL_USD', ai]]) {
  if (!new RegExp(`${name}\`?\\s*${v}\\b`).test(pol)) fail(`POLICIES.md: ${name} default ${v} missing`);
}
const t1 = (read(path.join(PKG, 'lib', 'policies.cjs')).match(/t1 !== (\d+)/) || [])[1];
if (t1 !== '3000') fail(`policies.cjs: T1 must be enforced at 3000 bps (found ${t1})`);
if (!/`POLICY_T1_TAX_BPS`\s*\*\*must be 3000\*\*|POLICY_T1_TAX_BPS.*3000/.test(pol)) fail('POLICIES.md: T1 3000 rule missing');

// ---- 6. T1 base: code charges gross − gas; the document must say so -----
const realized = read(path.join(PKG, 'lib', 'realized.cjs'));
if (!/Math\.max\(0, out\.totalNetUsd\) \* taxBps/.test(realized)) fail('realized.cjs: T1 base is no longer (gross − gas)');
for (const [name, doc] of [['POLICIES.md', pol], ['policies.cjs', read(path.join(PKG, 'lib', 'policies.cjs'))]]) {
  if (/30% of (?:verified )?gross profit|3000 bps of verified gross profit/i.test(doc)) fail(`${name}: T1 says "gross profit" but the code taxes gross − gas`);
}
if (!/net of gas/.test(pol)) fail('POLICIES.md: T1 base does not say "net of gas"');

// ---- 7. every POLICY_* token and every parameter row is real ------------
const codeFiles = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!['node_modules', 'data', 'vendor'].includes(e.name)) walk(p); } else if (/\.(cjs|mjs)$/.test(e.name)) codeFiles.push(p); } };
walk(path.join(PKG, 'lib')); walk(path.join(PKG, 'bin')); walk(path.join(PKG, 'tui'));
// Four knobs this file documents are read by the root tooling, not by the console: the prompt trigger's
// CHRONOS_VOCAB_STRICT and the honeycomb minimums, and the ledger's OPENWORK_STALE_HOURS. Without these three files
// the reverse check reported four conflicts on a correct policy file (found 2026-12-05, before this line existed).
for (const f of ['triggers.mjs', 'openwork.mjs', 'plan.mjs']) { const p = path.join(PKG, '..', '..', 'tooling', f); if (fs.existsSync(p)) codeFiles.push(p); }
const codeText = codeFiles.map((f) => read(f)).join('\n');
// reverse direction: a documented knob the code does not read is just as inconsistent as an undocumented one
for (const key of polRows.keys()) if (!codeText.includes(key)) fail(`POLICIES.md: documents ${key} but no code reads it`);
const tokens = (s) => new Set([...s.matchAll(/\bPOLICY_[A-Z0-9_]{2,}\b/g)].map((m) => m[0]));
for (const t of tokens(pol)) if (!codeText.includes(t)) fail(`POLICIES.md: ${t} is named but no code reads it`);
for (const t of tokens(codeText)) if (!pol.includes(t)) fail(`POLICIES.md: code reads ${t} but the policy file does not name it`);

// ---- 8. bounded waits: policy row, helper and guard are wired -----------
const waitsFile = path.join(PKG, 'test', 'waits.test.cjs');
const helperFile = path.join(PKG, 'test', 'bounded.cjs');
if (!fs.existsSync(waitsFile)) fail('test/waits.test.cjs: the bounded-wait guard is missing');
if (!fs.existsSync(helperFile)) fail('test/bounded.cjs: the bounded() helper is missing');
if (!/test\/waits\.test\.cjs/.test(read(path.join(PKG, 'test', 'manifest.cjs')))) fail('test/manifest.cjs: the waits guard is not in the one run list');
if (!/\|\s*WAIT\s*\|/.test(pol)) fail('POLICIES.md: no WAIT policy row (bounded test waits)');
for (const [file, ms] of [['walletbridge.test.cjs', '5000'], ['narrate.test.cjs', '5000'], ['engine-service.test.cjs', '15000']]) {
  if (!read(path.join(PKG, 'test', file)).includes(ms)) fail(`test/${file}: the documented ${ms} ms bound is not used`);
}

// ---- 9. logs: every log the console writes has one reader ---------------
const logsFile = path.join(PKG, 'lib', 'logs.cjs');
if (!fs.existsSync(logsFile)) fail('lib/logs.cjs: the log reader is missing (every written log must be read)');
if (!/case 'logs'/.test(read(path.join(PKG, 'bin', 'chronos.cjs')))) fail("bin/chronos.cjs: no 'logs' command (chronos logs)");
if (!/test\/logs\.test\.cjs/.test(read(path.join(PKG, 'test', 'manifest.cjs')))) fail('test/manifest.cjs: the logs guard is not in the one run list');
if (!/\|\s*LOG\s*\|/.test(pol)) fail('POLICIES.md: no LOG policy row (every log is read)');
for (const n of ['engine.out.log', 'engine.err.log', 'crash.log', 'errors.log', 'notifications.log', 'update.log', 'release-tests.log', 'agent.log', 'rclone.log']) {
  if (!read(logsFile).includes(n)) fail(`lib/logs.cjs: does not read ${n}`);
}

// ---- 10. browser tests: one loader, an explicit skip, the docs wired -----
const browserLoader = path.join(PKG, 'test', 'browser.cjs');
if (!fs.existsSync(browserLoader)) fail('test/browser.cjs: the optional-Playwright loader is missing');
const wb = read(path.join(PKG, 'test', 'walletbridge.test.cjs'));
if (!/require\('\.\/browser\.cjs'\)/.test(wb)) fail('test/walletbridge.test.cjs: does not use test/browser.cjs (one loader, one skip rule)');
if (!/t\.skip\(b\.why\)/.test(wb)) fail("test/walletbridge.test.cjs: a browser test must skip with the loader's reason, never silently return");
if (!/\|\s*BROWSER\s*\|/.test(pol)) fail('POLICIES.md: no BROWSER policy row (real browser, explicit skip)');
if (!/playwright\.dev\/docs\/library/.test(read(path.join(PKG, 'docs', 'TESTING.md')))) fail('docs/TESTING.md: the Playwright setup (and its docs) is missing');
const pkgJson = JSON.parse(read(path.join(PKG, 'package.json')));
if (!pkgJson.devDependencies || !pkgJson.devDependencies.playwright) fail('package.json: playwright must be a dev dependency (the browser tests need it)');

// ---- 11. versions agree --------------------------------------------------
const pkgVersion = JSON.parse(read(path.join(PKG, 'package.json'))).version;
if (!new RegExp(`^## ${pkgVersion.replace(/\./g, '\\.')} —`, 'm').test(read(path.join(PKG, 'CHANGELOG.md')))) {
  fail(`CHANGELOG.md: no "## ${pkgVersion} —" entry for package.json version`);
}

// ---- 12. no git conflict markers in tracked files -----------------------
const tracked = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
for (const f of tracked) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  const st = fs.statSync(p);
  if (!st.isFile() || st.size > 2_000_000) continue;
  const s = read(p);
  if (/^<<<<<<< /m.test(s) || /^>>>>>>> /m.test(s) || /^=======$/m.test(s)) fail(`${f}: git conflict marker`);
}

// ---- 13. one policy source: the retired files stay retired ---------------
const RETIRED = [
  'tooling/org/POLICY-MATRIX.md',
  'tooling/org/API-QUOTA-POLICY.md',
  'tooling/org/FEEDBACK-POLICY.md',
  'ingest/chronos-console/docs/OPERATING-POLICIES.md',
];
for (const rel of RETIRED) if (fs.existsSync(path.join(ROOT, rel))) fail(`${rel}: retired policy document is back (its rules live in POLICIES.md §11)`);
const named = [];
const walkNames = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'vendor', 'data'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkNames(p);
    else if (e.name === 'POLICIES.md') named.push(path.relative(ROOT, p));
  }
};
walkNames(ROOT);
if (named.length !== 1 || named[0] !== 'POLICIES.md') fail(`expected exactly one POLICIES.md at the repo root, found: ${named.join(', ') || 'none'}`);
if (!/POLICIES\.md/.test(read(path.join(ROOT, 'tooling', 'org', 'README.md')))) fail('tooling/org/README.md: does not point at the single policy source (POLICIES.md)');

// ---- 14. merged invariants cannot be dropped silently -------------------
// the 2026-11-30 merge lost fifteen claims the first time; each one now has a phrase a later edit must keep
const CLAIMS = [
  ['contract floor', /endBalance >= startBalance \+ fee \+ minProfit/],
  ['contract reverts', /reverts unless/],
  ['callback rule', /only from the pool being swapped/],
  ['EIP-55 addresses', /EIP-55/],
  ['fee-0 upper bound', /fee 0 as an upper bound/],
  ['no ABI reuse', /no ABI reuse across families/],
  ['zero-depth dropped by discovery', /dropped by discovery/],
  ['F6 status vocabulary', /not-probeable/],
  ['engine-env vs tool', /engine-env/],
  ['one probe implementation', /one implementation, three callers/],
  ['change-set batching', /Batch every independent read and edit/],
  ['one commit with proof', /commits once, with its proof/],
  ['quota: websockets', /newHeads/],
  ['quota: usage endpoint', /Get API Usage/],
  ['quota: pooler and Vault', /Pooler: 200 clients/],
  ['strategy reference', /POWER-48\.md/],
  ['node retry on 429/402', /minScanInterval/],
  ['F1 ten-step plan', /plan10\(\)/],
  ['secrets never emailed', /never printed, echoed, logged, emailed, synced/],
];
for (const [name, re] of CLAIMS) if (!re.test(pol)) fail(`POLICIES.md: the merged invariant "${name}" is missing`);

// ---- 15. the restored invariants are provable from code, not only from this file ----
const sol = read(path.join(PKG, 'contract', 'ChronosFlashArbV2.sol'));
if (!/uint256 required = startBal \+ fee \+ minProfit;/.test(sol)) fail('ChronosFlashArbV2.sol: the endBalance floor (start + fee + minProfit) is gone');
if (!/if \(endBal < required\) revert Unprofitable\(endBal, required\);/.test(sol)) fail('ChronosFlashArbV2.sol: no revert below the floor');
if (!/msg\.sender != _activePool/.test(sol)) fail('ChronosFlashArbV2.sol: the swap callback is no longer active-pool-only');
const catalogSrc = read(path.join(PKG, 'lib', 'catalog.cjs'));
if (!/ethers\.getAddress\(v\)/.test(catalogSrc)) fail('lib/catalog.cjs: the address setting no longer normalises with getAddress()');
const chainSrc = read(path.join(PKG, 'lib', 'chain.cjs'));
if (!/fee 0 \(an upper bound/.test(chainSrc)) fail('lib/chain.cjs: the fee-0 upper bound for dynamic-fee pools is gone');
const laws = read(path.join(PKG, 'docs', 'reference', 'POWER-48.md'));
const lawNums = [...laws.matchAll(/^\|\s*(\d{1,2})\s*\|/gm)].map((m) => Number(m[1]));
const ONE_TO_48 = Array.from({ length: 48 }, (_, i) => i + 1);
if (lawNums.join(',') !== ONE_TO_48.join(',')) fail('docs/reference/POWER-48.md: not exactly laws 1..48, once each, in order');
const lawAt = pol.indexOf('## 12. The 48 laws');
if (lawAt < 0) fail('POLICIES.md: the §12 law binding is missing');
else if ([...pol.slice(lawAt).matchAll(/^\|\s*(\d{1,2})\s*\|/gm)].map((m) => Number(m[1])).join(',') !== ONE_TO_48.join(',')) {
  fail('POLICIES.md §12: does not bind laws 1..48, once each, in order');
}

// ---- 16. the purpose, the gain rule and the lanes parameter are enforced, not remembered ----
const at13 = pol.indexOf('## 13. What this is');
if (at13 < 0) fail('POLICIES.md: section 13 (purpose, GAIN, LANES) is missing');
if (!/\*\*GAIN — every change-set states what it gained/.test(pol)) fail('POLICIES.md: the GAIN rule was dropped');
if (!/\*\*LANES — work is split and run at once/.test(pol)) fail('POLICIES.md: the LANES parameter was dropped');
if (!/\*\*AUTOSEAL — the change-set closure runs staggered/.test(pol)) fail('POLICIES.md: the AUTOSEAL rule was dropped');
if (!/CHRONOS_AUTOSEAL_IDLE_SEC/.test(read(path.join(PKG, 'lib', 'envkeys.cjs')))) fail('lib/envkeys.cjs: the autoseal idle window is no longer documented');
if (!/tracked files only|add', '-u/.test(read(path.join(PKG, 'lib', 'autoseal.cjs')))) fail('lib/autoseal.cjs: the tracked-only rule is gone');
const envkeysSrc = read(path.join(PKG, 'lib', 'envkeys.cjs'));
if (!/CHRONOS_TEST_CONCURRENCY/.test(envkeysSrc)) fail('lib/envkeys.cjs: the lanes knob is no longer documented');
if (!/test-concurrency=\$\{conc\}/.test(read(path.join(PKG, 'bin', 'chronos.cjs')))) fail('bin/chronos.cjs: the test command no longer runs lanes');

// ---- report -------------------------------------------------------------
if (problems.length) {
  console.log(`policy consistency: ${problems.length} conflict(s)`);
  for (const p of problems) console.log('  ✗ ' + p);
  process.exit(1);
}
console.log('✓ one policy file agrees with the code (exec bounds, money keys, pacer, tuning, foresight, spend, T1, POLICY_* tokens, waits, logs, browser, version, no conflict markers, retired documents absent)');
