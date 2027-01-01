#!/usr/bin/env node
// PURPOSE: Operator script that runs conformance check for chronos-console.
// conformance-check.mjs — reads AGENTS.md (the root rulebook) and the canonical
// numbered rule list, then checks this repository against every applicable rule.
// It fails listing each BROKEN rule id and title. Read-only.
//
//   node scripts/conformance-check.mjs [--root DIR]
//
// Exit 0: every applicable rule is met (N/A rules are named with a reason).
// Exit 1: at least one rule is BROKEN; each prints as `BROKEN Rxx: <title> — <detail>`.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
const ri = argv.indexOf('--root');
const ROOT = resolve(ri !== -1 && argv[ri + 1] ? argv[ri + 1] : process.cwd());

const broken = [];
const na = [];
let checked = 0;
function ok() { checked += 1; }
function brokenRule(id, title, detail) { checked += 1; broken.push(`${id}: ${title} — ${detail}`); }
function notApplicable(id, reason) { na.push(`${id}: ${reason}`); }
function check(id, title, condition, detail) {
  if (condition) ok(); else brokenRule(id, title, detail);
}
function read(rel) { try { return readFileSync(join(ROOT, rel), 'utf8'); } catch { return null; } }
function isFile(rel) { const p = join(ROOT, rel); try { return statSync(p).isFile(); } catch { return false; } }
function list(rel) { try { return readdirSync(join(ROOT, rel)); } catch { return []; } }
function run(args, cwd = ROOT, timeout = 60000) {
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout });
  return { code: r.status === null ? 1 : r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

const TITLES = {
  R01: 'every commit has a handoff note and the real hooks are installed',
  R02: 'a work item is claimed before work and a held item cannot be claimed twice',
  R03: 'wrapup checks commit, docs, push and green tests',
  R04: 'the completeness rule is enforced by the open-work ledger check',
  R05: 'a version release needs a passing final-pass record',
  R06: 'R1 money-safe-coding is carried and has a failing test',
  R07: 'failed reads are reported FAILED, never zero (accuracy rule R8)',
  R08: 'R2 honeycomb-ops: ledger tables are named and only a fill counts',
  R09: 'R4 measured-edge is carried and has a failing test',
  R10: 'R7 profit-and-positions is carried and has a failing test',
  R14: 'chain id, contract address and secret rules match the repo facts',
  R16: 'the full gate is one command that exits non-zero on any failure',
  R19: 'every trigger and rule file the root names exists',
  R20: 'model fallback routing exists and is covered by a test',
  R21: 'every served edge function has an entry point and a server test',
  R22: 'connected apps are read-only and no key or token is in the tree',
  R23: 'no @ts-ignore or @ts-nocheck; any stays at the parse boundary',
  R24: 'strict typecheck and strict lint configs are present',
  R25: 'no empty catch in tooling or scripts',
  R26: 'no secret in the tree',
  R27: 'every command written for Chenzo is one line',
  R29: 'shadow mode is the default',
  R30: 'money limits live in the policy file and a test enforces them',
  R31: 'generated blocks are machine-checked and never hand-edited',
  R32: 'every behaviour claim has a red-then-green proof',
  R33: 'the known-error ledger names a guarding test for every past fault',
  R34: 'env names are canonical, documented and required names fail closed',
  R35: 'the known-errors gate runs in the repo gate',
  R36: 'profit tracking books only fills, never quotes',
  R37: 'verify:strict runs the whole standard end to end',
  R45: 'no tx.origin or selfdestruct in contract code, no removed oracle sentinel',
  R49: 'every package.json script entry point resolves',
  R50: 'runtime output is never committed',
  R51: 'docs/COVERAGE_MAP.md maps every export and names the gaps',
  R52: 'every vocabulary term and policy has a definition, a source and a test',
  R53: 'a conformance check exists and reads AGENTS.md rules',
  R54: 'one command runs all checks and exits non-zero on any failure',
  R55: 'the README purpose header and verified status are present',
};

// ---- 0. the root AGENTS.md and its required anchors -------------------------
const agents = read('AGENTS.md');
if (agents === null) {
  for (const id of ['R01', 'R04', 'R14', 'R19', 'R52']) brokenRule(id, TITLES[id], 'AGENTS.md is missing');
  emit();
}
const ANCHORS = [
  ['R01', '## 0. Shared handoff'],
  ['R04', '## 5. Definition of complete and the work standard'],
  ['R06', 'R1 is always on'],
  ['R08', 'R2 is on wherever the console records a decision'],
  ['R09', 'R4-measured-edge'],
  ['R10', 'R7-profit-and-positions'],
  ['R14', '| Chain | Arbitrum One, chain id 42161 |'],
  ['R14', '0x31837899Aa8e17a5EF802A17e86149216545D076'],
  ['R52', 'POLICIES.md'],
  ['R52', 'VOCABULARY.md'],
  ['R19', 'docs/skills/TRIGGERS.md'],
];
for (const [id, anchor] of ANCHORS) {
  if (!agents.includes(anchor)) brokenRule(id, TITLES[id], `AGENTS.md does not carry the required rule anchor ${JSON.stringify(anchor)}`);
}

// ---- 1. shared handoff (R01-R03, R05) --------------------------------------
const handoffTest = read('.agents/test/handoff.test.mjs') || '';
check('R01', TITLES.R01,
  isFile('.agents/handoff.mjs') && isFile('.githooks/pre-commit') && isFile('.githooks/pre-push')
    && handoffTest.includes('a commit with no handoff entry is refused by the real pre-commit hook'),
  'the handoff script, pre-commit and pre-push hooks, or the no-entry refusal test is missing');
check('R02', TITLES.R02,
  handoffTest.includes('a second agent cannot claim or commit on an item another agent holds'),
  'no test proves a held item cannot be claimed or committed by a second agent');
check('R03', TITLES.R03,
  handoffTest.includes('wrapup fails until the work is committed, documented and pushed, then passes'),
  'no test proves wrapup fails until committed, documented and pushed');
check('R05', TITLES.R05,
  isFile('RELEASING.md') && handoffTest.includes('release-check refuses without a changelog section'),
  'RELEASING.md or the release-check refusal test is missing');

// ---- 2. completeness rule and open-work ledger (R04) ------------------------
let openWorkOk = false;
try {
  const ow = JSON.parse(read('OPEN-WORK.json') || 'null');
  const items = ow && Array.isArray(ow.items) ? ow.items : null;
  openWorkOk = Array.isArray(items) && items.length > 0
    && items.filter((i) => i.state === 'open').every((i) => typeof i.next === 'string' && i.next.trim().length > 0)
    && items.filter((i) => i.state === 'closed').every((i) => typeof i.proof === 'string' && i.proof.trim().length > 0);
} catch { openWorkOk = false; }
check('R04', TITLES.R04, isFile('tooling/openwork.mjs') && openWorkOk,
  'tooling/openwork.mjs is missing or OPEN-WORK.json has an open item with no next action / a closed item with no proof');

// ---- 3. rule files and their mapped tests (R06-R10, R27) ---------------------
const ruleMapRaw = read('docs/skills/rule-tests.json');
let ruleMap = null;
try { ruleMap = JSON.parse(ruleMapRaw || 'null'); } catch { ruleMap = null; }
function ruleEntry(id) { return ruleMap && Array.isArray(ruleMap.rules) ? ruleMap.rules.find((r) => r && r.id === id) : null; }
function entryValid(id) {
  const e = ruleEntry(id);
  if (!e || typeof e.covers !== 'string' || e.covers.trim().length < 8) return false;
  if (!e.ruleFile || !isFile(e.ruleFile)) return false;
  if (!Array.isArray(e.tests) || e.tests.length === 0) return false;
  return e.tests.every((t) => t && typeof t.file === 'string' && isFile(t.file)
    && typeof t.name === 'string' && (read(t.file) || '').includes(t.name));
}
function ruleTestNamed(id, needle) {
  const e = ruleEntry(id);
  return Boolean(e && Array.isArray(e.tests) && e.tests.some((t) => t && typeof t.name === 'string' && t.name.includes(needle)));
}
check('R06', TITLES.R06, isFile('docs/skills/R1-money-safe-coding.md') && entryValid('R1'),
  'docs/skills/R1-money-safe-coding.md or its rule-tests.json entry (with existing tests) is missing');
check('R07', TITLES.R07, isFile('docs/skills/R8-accuracy-and-persistence.md') && entryValid('R8') && isFile('ingest/chronos-console/lib/accuracy.cjs'),
  'the R8 accuracy rule file, its mapped test, or lib/accuracy.cjs is missing');
{
  const r2 = read('docs/skills/R2-honeycomb-ops.md') || '';
  check('R08', TITLES.R08, isFile('docs/skills/R2-honeycomb-ops.md') && entryValid('R2')
    && r2.includes('chain_trade_intents') && r2.includes('fee_ledger'),
    'the R2 rule file/test is missing or the ledger tables are not named in the R2 rule');
}
check('R09', TITLES.R09, isFile('docs/skills/R4-measured-edge.md') && entryValid('R4') && isFile('tooling/lib/profit-paths.mjs'),
  'the R4 rule file, its mapped test, or tooling/lib/profit-paths.mjs is missing');
check('R10', TITLES.R10, isFile('docs/skills/R7-profit-and-positions.md') && entryValid('R7') && isFile('ingest/chronos-console/lib/realized.cjs'),
  'the R7 rule file, its mapped test, or lib/realized.cjs is missing');
check('R27', TITLES.R27, ruleTestNamed('R1', 'every command written for Chenzo is one line'),
  'the one-line command test is not mapped to R1 in docs/skills/rule-tests.json');

// ---- 4. repo facts: chain, contract, secrets (R14, R22, R26) ----------------
{
  const state = `${read('MAINNET-STATE.md') || ''}\n${read('ingest/chronos-console/contracts/v2/ChronosFlashArbV2.json') || ''}`;
  const addr = '31837899aa8e17a5ef802a17e86149216545d076';
  check('R14', TITLES.R14,
    agents.includes('chain id 42161') && state.toLowerCase().includes(addr),
    'the chain id 42161 or the live contract address is not stated in AGENTS.md and the authority files');
}
function walkText(dir, acc = [], skip = new Set(['node_modules', '.git', 'vendor', 'history', 'fixtures', 'integrity-fixtures', 'out', 'dist'])) {
  const full = join(ROOT, dir);
  if (!existsSync(full)) return acc;
  for (const name of readdirSync(full)) {
    if (skip.has(name)) continue;
    const p = join(full, name);
    const s = statSync(p);
    if (s.isDirectory()) walkText(join(dir, name), acc, skip);
    else if (/\.(cjs|mjs|js|ts|md|json|yml|yaml|sh|sol)$/.test(name) && s.size < 4 * 1024 * 1024) acc.push(join(dir, name));
  }
  return acc;
}
const scanFiles = [...walkText('ingest/chronos-console/lib'), ...walkText('ingest/chronos-console/bin'),
  ...walkText('ingest/chronos-console/tui'), ...walkText('ingest/chronos-console/server'),
  ...walkText('tooling'), ...walkText('scripts'), ...walkText('docs'),
  ...list('').filter((n) => /\.(md|json|yml|yaml)$/.test(n)).map((n) => n)];
const SECRET_RE = [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, /\bghp_[A-Za-z0-9]{30,}\b/, /\bsk-[A-Za-z0-9]{32,}\b/];
const secretHits = [];
for (const f of scanFiles) {
  if (/\.test\./.test(f) || /\/test\//.test(f)) continue;
  const text = read(f);
  if (!text) continue;
  if (SECRET_RE.some((re) => re.test(text))) secretHits.push(f);
}
check('R22', TITLES.R22, secretHits.length === 0, `secret-shaped text found in ${secretHits.slice(0, 5).join(', ')}`);
check('R26', TITLES.R26, secretHits.length === 0
  && ruleTestNamed('R1', 'no key-shaped secret sits in a tracked code file'),
  'a secret-shaped value is in the tree, or the R1 no-secret test is not mapped');
{
  const tsFiles = walkText('ingest/chronos-console/server').filter((f) => f.endsWith('.ts'))
    .concat(walkText('tooling/api').filter((f) => f.endsWith('.ts')));
  const bad = [];
  for (const f of tsFiles) {
    const t = read(f) || '';
    if (/@ts-ignore|@ts-nocheck/.test(t)) bad.push(`${f}: suppression`);
    if (/:\s*any\b|as any\b/.test(t) && !/server\/functions\/[^/]+\/index\.ts$/.test(f)) bad.push(`${f}: any outside parse boundary`);
  }
  check('R23', TITLES.R23, bad.length === 0, bad.slice(0, 5).join('; ') || 'type suppression or any outside a parse boundary');
}

// ---- 5. gate, strict config, scripts (R16, R24, R37, R49, R54) --------------
let pkg = {};
try { pkg = JSON.parse(read('package.json') || '{}'); } catch { pkg = {}; }
const scripts = pkg.scripts || {};
check('R16', TITLES.R16, scripts.verify === 'node tooling/verify.mjs verify' && isFile('tooling/verify.mjs'),
  'package.json verify script or tooling/verify.mjs is missing');
check('R24', TITLES.R24, isFile('tooling/jsconfig.strict.json') && isFile('tooling/.eslintrc.strict.cjs')
  && Boolean(scripts.lint) && Boolean(scripts.typecheck),
  'strict typecheck/lint configs or scripts are missing');
check('R37', TITLES.R37, typeof scripts['verify:strict'] === 'string' && scripts['verify:strict'].length > 0,
  'package.json has no verify:strict script');
check('R54', TITLES.R54, typeof scripts['check:all'] === 'string' && scripts['check:all'].length > 0,
  'package.json has no check:all script');
{
  const missing = [];
  for (const [name, cmd] of Object.entries(scripts)) {
    for (const m of String(cmd).matchAll(/([A-Za-z0-9_./-]+\.(?:mjs|cjs|js|py))/g)) {
      const rel = m[1].startsWith('ingest/') ? m[1] : m[1];
      if (!isFile(rel) && !isFile(`tooling/${rel}`)) missing.push(`${name} → ${rel}`);
    }
  }
  check('R49', TITLES.R49, missing.length === 0, `scripts point at missing files: ${missing.slice(0, 5).join(', ')}`);
}

// ---- 6. edge functions and model routing (R20, R21) --------------------------
{
  const fns = list('ingest/chronos-console/server/functions');
  const bad = fns.filter((d) => statSync(join(ROOT, 'ingest/chronos-console/server/functions', d)).isDirectory() && !isFile(`ingest/chronos-console/server/functions/${d}/index.ts`));
  check('R21', TITLES.R21, fns.length > 0 && bad.length === 0 && isFile('ingest/chronos-console/test/server.test.cjs'),
    bad.length ? `functions without index.ts: ${bad.join(', ')}` : 'no functions or server.test.cjs is missing');
}
{
  const llm = read('ingest/chronos-console/lib/llm.cjs') || '';
  const tests = readdirSync(join(ROOT, 'ingest/chronos-console/test')).filter((f) => f.endsWith('.test.cjs'));
  const referenced = tests.some((f) => { const t = read(`ingest/chronos-console/test/${f}`) || ''; return t.includes('llm') || t.includes('agentmodel'); });
  check('R20', TITLES.R20, /fallback/i.test(llm) && referenced,
    'lib/llm.cjs does not describe a fallback chain or no test references it');
}

// ---- 7. silent catches and contracts (R25, R45) -----------------------------
{
  const files = [...walkText('tooling/lib'), ...walkText('scripts'), ...list('tooling').filter((n) => n.endsWith('.mjs')).map((n) => `tooling/${n}`)];
  const hits = [];
  for (const f of files) {
    if (/\/test\//.test(f)) continue;
    const t = read(f) || '';
    if (/catch\s*(\([^)]*\))?\s*\{\s*\}/.test(t)) hits.push(f);
  }
  check('R25', TITLES.R25, hits.length === 0, `empty catch in ${hits.slice(0, 5).join(', ')}`);
}
{
  const sol = [...walkText('ingest/chronos-console/contracts').filter((f) => f.endsWith('.sol')),
    ...walkText('ingest/chronos-console/contract').filter((f) => f.endsWith('.sol'))];
  const bad = [];
  for (const f of sol) {
    const raw = read(f) || '';
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    if (/\btx\.origin\b/.test(code)) bad.push(`${f}: tx.origin`);
    if (/\bselfdestruct\b/.test(code)) bad.push(`${f}: selfdestruct`);
    if (/PriceOracleSentinel/.test(code)) bad.push(`${f}: PriceOracleSentinel`);
  }
  check('R45', TITLES.R45, sol.length > 0 && bad.length === 0,
    bad.length ? bad.slice(0, 5).join('; ') : 'no contract source found to check');
}

// ---- 8. shadow default, policy, env, profit (R29-R36) ------------------------
{
  const policies = read('POLICIES.md') || '';
  const mode = read('ingest/chronos-console/lib/mode.cjs') || '';
  check('R29', TITLES.R29, /Shadow by default/i.test(policies) && /mode\s*=\s*'SHADOW'/.test(mode),
    'POLICIES.md does not state Shadow by default or lib/mode.cjs does not default to SHADOW');
  const pc = run(['tooling/lib/policy-consistency.mjs']);
  check('R30', TITLES.R30, isFile('ingest/chronos-console/test/params_floor.test.cjs') && pc.code === 0,
    pc.code === 0 ? 'the params_floor floor test is missing' : `policy-consistency failed: ${pc.out.trim().split('\n').slice(-3).join(' | ')}`);
  const readme = read('README.md') || '';
  check('R31', TITLES.R31, isFile('tooling/lib/stats-gate.mjs') && readme.includes('GENERATED:'),
    'stats-gate.mjs or the GENERATED blocks in README.md are missing');
  check('R32', TITLES.R32, isFile('tooling/test/conformance.test.cjs') && (read('tooling/test/conformance.test.cjs') || '').includes('BROKEN'),
    'the conformance self-test proving red and green is missing');
  check('R33', TITLES.R33, isFile('docs/KNOWN-ERRORS.md') && isFile('tooling/lib/known-errors.mjs'),
    'docs/KNOWN-ERRORS.md or tooling/lib/known-errors.mjs is missing');
  check('R34', TITLES.R34, isFile('ENV-LEDGER.md') && isFile('ingest/chronos-console/lib/envkeys.cjs') && isFile('ingest/chronos-console/docs/CONFIGURATION.md'),
    'ENV-LEDGER.md, lib/envkeys.cjs or docs/CONFIGURATION.md is missing');
  check('R35', TITLES.R35, (read('tooling/verify.mjs') || '').includes('known-errors') && isFile('tooling/lib/known-errors.mjs'),
    'the known-errors gate is not run by the repo gate');
  check('R36', TITLES.R36, isFile('ingest/chronos-console/lib/realized.cjs') && isFile('docs/MONEY-PLAN.md') && entryValid('R7'),
    'lib/realized.cjs, docs/MONEY-PLAN.md or the R7 fill-only test is missing');
}

// ---- 9. triggers, rules, coverage, vocabulary/policies (R19, R50-R53, R55) ---
{
  const triggers = read('docs/skills/TRIGGERS.md') || '';
  const linked = [...new Set([...triggers.matchAll(/docs\/skills\/[A-Za-z0-9_.-]+\.md/g)].map((m) => m[0]))];
  const missing = linked.filter((p) => !isFile(p));
  check('R19', TITLES.R19, linked.length > 0 && missing.length === 0,
    `TRIGGERS.md links missing skill files: ${missing.slice(0, 5).join(', ')}`);
}
{
  let tracked = null;
  const g = spawnSync('git', ['-C', ROOT, 'ls-files'], { encoding: 'utf8' });
  if (g.status === 0) tracked = g.stdout.split('\n').filter(Boolean);
  const bad = tracked ? tracked.filter((f) => /^(logs|state|dist)\//.test(f)) : [];
  check('R50', TITLES.R50, bad.length === 0, `runtime output is tracked: ${bad.slice(0, 5).join(', ')}`);
}
{
  const cov = read('docs/COVERAGE_MAP.md') || '';
  check('R51', TITLES.R51, cov.includes('## Gap') && cov.includes('GAP'), 'docs/COVERAGE_MAP.md is missing or names no gap section');
}
{
  const vocab = read('VOCABULARY.md') || '';
  const idxRows = [...vocab.matchAll(/^\| (\d+) \| ([^|]+) \|/gm)].map((m) => ({ n: m[1], word: m[2].trim() }));
  const sections = new Set([...vocab.matchAll(/^## (\d+)\. /gm)].map((m) => m[1]));
  const missingTerms = idxRows.filter((r) => !sections.has(r.n));
  const vocabTest = read('ingest/chronos-console/test/vocabulary.test.cjs') || '';
  const policies = read('POLICIES.md') || '';
  const policyRows = [];
  const PID = /^(?:N\d|G\d|T\d|INT|S0|GAS|PROFIT|SLIP|DD|LIVE|F\d(?:–F\d)?|RATE|PROV|BENCH|TEST|BROWSER|LOG|WAIT|API|ENV|HOOK)$/;
  for (const line of policies.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.length < 4 || !PID.test(cells[0])) continue;
    policyRows.push({ id: cells[0], rule: cells[1], enforcer: cells[cells.length - 2], proof: cells[cells.length - 1], cells });
  }
  const badPolicy = policyRows.filter((r) => r.cells.some((c) => !c) || !r.rule || !r.enforcer || !r.proof);
  const enumerated = [...policies.matchAll(/`((?:ingest\/chronos-console\/)?(?:lib|test|server|tooling)\/[A-Za-z0-9_./*-]+\.(?:cjs|mjs|ts|json|sql))`/g)]
    .map((m) => m[1]).filter((p) => !/\*/.test(p));
  const missingEnforcers = enumerated.filter((p) => !isFile(p) && !isFile(`ingest/chronos-console/${p}`));
  const completeAt = vocab.indexOf('## 44. complete');
  const completeEnd = completeAt < 0 ? -1 : vocab.indexOf('\n## ', completeAt + 5);
  const completeBody = completeAt < 0 ? '' : vocab.slice(completeAt, completeEnd < 0 ? vocab.length : completeEnd);
  const completeMissing = ['exited 0', 'every test passed', 'strict lint clean', 'strict TypeScript clean', 'strict Python clean', 'not complete', 'out of date']
    .filter((clause) => !completeBody.includes(clause));
  const completeOk = completeAt >= 0 && completeMissing.length === 0 && vocabTest.includes('§44 complete');
  check('R52', TITLES.R52,
    idxRows.length >= 40 && missingTerms.length === 0 && vocabTest.length > 0 && completeOk
      && policyRows.length >= 25 && badPolicy.length === 0 && missingEnforcers.length === 0
      && ruleMap !== null && isFile('docs/skills/rule-tests.json'),
    [
      completeOk ? '' : `VOCABULARY.md §44 complete is missing or weakened: ${completeMissing.join(', ') || 'no enforcing test'}`,
      missingTerms.length ? `vocabulary terms with no definition section: ${missingTerms.map((r) => `${r.n} ${r.word}`).join(', ')}` : '',
      policyRows.length < 25 ? `policy table has only ${policyRows.length} rows` : '',
      badPolicy.length ? `policy rows missing an enforcer or proof: ${badPolicy.map((r) => r.id).join(', ')}` : '',
      missingEnforcers.length ? `policy names missing files: ${missingEnforcers.slice(0, 5).join(', ')}` : '',
      vocabTest.length === 0 ? 'vocabulary.test.cjs is missing' : '',
    ].filter(Boolean).join('; ') || 'vocabulary or policy check failed');
}
check('R53', TITLES.R53, isFile('scripts/conformance-check.mjs') && agents.includes('Every rule and policy carries a test'),
  'scripts/conformance-check.mjs is missing or AGENTS.md dropped the rule-test rule');
{
  const readme = read('README.md') || '';
  check('R55', TITLES.R55, readme.includes('**Purpose (plain words):**') && readme.includes('**Status, verified'),
    'README.md lacks the purpose header or the verified status line');
}

// ---- rules carried by the keeper only (not applicable here) ------------------
for (const [id, reason] of [
  ['R11', 'keeper profit-floor policy.json does not exist here; the console floor is MIN_NET_PROFIT_USD (R30)'],
  ['R12', 'keeper on-chain setMinProfitBps owner script is not in this repo'],
  ['R13', 'keeper OWNER_GAS_CEILING_USD owner-call ceiling is not in this repo'],
  ['R15', 'keeper eth_getCode/operator() pre-send check; the console uses R1 refusal tests and shadow simulation'],
  ['R17', 'this repo has no docs/standards byte copies; shared skill blocks are checked by scripts/check-agent-rules.mjs'],
  ['R18', 'tiered agent boards live in aave-keeper-base; not carried here'],
  ['R28', 'no terminal pickup box in this repo'],
  ['R38', 'active-listening heartbeat parts are keeper-only'],
  ['R39', 'continuous runner lock is keeper-only'],
  ['R40', 'continuous runner dry-run/no_sender is keeper-only'],
  ['R41', 'flash-lender fee taxonomy is keeper-only'],
  ['R42', 'continuous runner dead-stop exit 3 is keeper-only'],
  ['R43', 'keeper systemd/Termux supervision is keeper-only'],
  ['R44', 'the ten fire guardrails are keeper-only'],
  ['R46', 'root-file layout allowlist is keeper-only; this repo uses package.json scripts (R49)'],
  ['R47', 'repo docs are checked by `chronos docs --check`; there is no root docs/INDEX.md'],
  ['R48', 'markdown lint of root docs is keeper-only; this repo checks its docs with `chronos docs --check`'],
]) notApplicable(id, reason);

emit();

function emit() {
  if (broken.length > 0) {
    for (const line of broken) console.error(`BROKEN ${line}`);
    console.error(`conformance: ${broken.length} broken rule(s) of ${checked} checked (${na.length} not applicable)`);
    process.exit(1);
  }
  console.log(`conformance: ok — ${checked} rule(s) checked, ${na.length} not applicable, 0 broken`);
  process.exit(0);
}
