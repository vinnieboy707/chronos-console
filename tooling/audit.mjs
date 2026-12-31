#!/usr/bin/env node
// PURPOSE: AUDIT — find duplicates, orphans and slow work before they become habits.
// AUDIT — find duplicates, orphans and slow work before they become habits.
//
//   node tooling/audit.mjs                 # the report
//   node tooling/audit.mjs --log <file>    # also rank the slowest tests in a node --test log
//
// It is read-only: it changes nothing and exits 0 unless `--strict` is passed, in which case a duplicate registration,
// an unregistered test file, a test with no assertion, or a gate step no trigger can reach exits 1.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(REPO, 'ingest', 'chronos-console');
const TEST_DIR = path.join(ROOT, 'test');
const strict = process.argv.includes('--strict');
const logAt = (flag) => { const i = process.argv.indexOf(flag); return i > -1 ? process.argv[i + 1] : null; };

const read = (p) => fs.readFileSync(p, 'utf8');
const findings = [];
const add = (kind, text) => findings.push({ kind, text });
const titles = new Map();
const bodies = new Map();
let assertions = 0, tests = 0;

// ---- tests ---------------------------------------------------------------------------------------------------------
const manifest = require(path.join(TEST_DIR, 'manifest.cjs')).files;
const manifestSet = new Set(manifest);
const onDisk = fs.readdirSync(TEST_DIR).filter((f) => f.endsWith('.test.cjs')).map((f) => `test/${f}`);
for (const f of onDisk) if (!manifestSet.has(f)) add('unregistered', `${f} runs nowhere: it is not in test/manifest.cjs`);
for (const f of manifestSet) if (!fs.existsSync(path.join(ROOT, f))) add('missing', `${f} is registered but does not exist`);
for (const f of manifest) if (manifest.filter((x) => x === f).length > 1) add('duplicate', `${f} is registered more than once`);

for (const f of manifest) {
  const src = read(path.join(ROOT, f));
  const blocks = src.split(/^test\(/m).slice(1);
  // a test may assert through a local helper (`throwsWith`), and that is still an assertion: count the helper's calls
  const helpers = [...src.matchAll(/(?:function|const)\s+(\w+)\s*[=(]/g)].map((m) => m[1])
    .filter((n) => {
      const at = src.search(new RegExp(`(?:function|const)\\s+${n}\\s*[=(]`));
      return at > -1 && /assert\./.test(src.slice(at, at + 400));
    });
  const asserts = (b) => (b.match(/assert\./g) || []).length + helpers.reduce((n, h) => n + (b.match(new RegExp(`\\b${h}\\(`, 'g')) || []).length, 0);
  for (const b of blocks) {
    tests += 1;
    assertions += asserts(b);
    const title = (b.match(/^(['`])((?:(?!\1).)+)\1/m) || [])[2];
    if (!title) continue;
    if (titles.has(title)) add('duplicate', `test title in ${f} repeats ${titles.get(title)}: ${title.slice(0, 70)}`);
    else titles.set(title, f);
    const body = b.replace(/^(['`]).*\1/, '').replace(/\s+/g, ' ').trim();
    if (body.length > 240) {
      const key = crypto.createHash('sha256').update(body).digest('hex');
      if (bodies.has(key)) add('duplicate', `test body in ${f} repeats ${bodies.get(key)}: ${title.slice(0, 70)}`);
      else bodies.set(key, f);
    }
    if (!asserts(b)) add('empty', `${f}: "${title.slice(0, 70)}" has no assertion`);
  }
}

// ---- gate and triggers ---------------------------------------------------------------------------------------------
const gate = require(path.join(ROOT, 'lib', 'releasegate.cjs')).STEPS.map((s) => s[0]);
const triggerSrc = read(path.join(REPO, 'tooling', 'triggers.mjs'));
const namedChecks = new Set([...triggerSrc.matchAll(/^\s{2}'?([a-z-]+)'?: sh\(/gm)].map((m) => m[1]));
const usedChecks = new Set([...triggerSrc.matchAll(/blocking: \[([^\]]*)\]/g)].flatMap((m) => m[1].split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean)));
for (const c of namedChecks) if (!usedChecks.has(c)) add('orphan', `trigger check "${c}" is defined but no moment runs it`);
for (const c of usedChecks) if (!namedChecks.has(c)) add('missing', `a trigger names "${c}", which is not defined`);
if (!triggerSrc.includes("'gate-fresh'")) add('orphan', 'no trigger runs the fresh gate');

// ---- policies and parameters ---------------------------------------------------------------------------------------
const policies = read(path.join(REPO, 'POLICIES.md'));
const sections = [...policies.matchAll(/^## .*$/gm)].map((m) => m[0]);
const seenSections = new Map();
for (const s of sections) {
  if (seenSections.has(s)) add('duplicate', `POLICIES.md repeats the heading ${s.slice(0, 60)}`);
  seenSections.set(s, 1);
}
const params = new Map();
for (const m of policies.matchAll(/`([A-Z][A-Z0-9_]{3,})`/g)) params.set(m[1], (params.get(m[1]) || 0) + 1);
const repeated = [...params.entries()].filter(([, n]) => n > 2).sort((a, b) => b[1] - a[1]);

// ---- docs ----------------------------------------------------------------------------------------------------------
const docsDir = path.join(ROOT, 'docs');
const docs = fs.existsSync(docsDir) ? fs.readdirSync(docsDir).filter((f) => f.endsWith('.md')) : [];
for (const f of docs) {
  const rootTwin = path.join(ROOT, f);
  // a docs home is not a duplicate of the project home; only identical bytes are two sources of truth
  if (fs.existsSync(rootTwin) && read(rootTwin) === read(path.join(docsDir, f))) add('duplicate', `docs/${f} and ${f} are byte-identical`);
}

// ---- slow tests ----------------------------------------------------------------------------------------------------
const log = logAt('--log');
const slow = [];
if (log && fs.existsSync(log)) {
  for (const line of read(log).split('\n')) {
    const m = line.match(/^(✔|✖|﹣) (.+?) \(([\d.]+)ms\)/);
    if (m) slow.push({ name: m[2], ms: Number(m[3]) });
  }
  slow.sort((a, b) => b.ms - a.ms);
}

// ---- report --------------------------------------------------------------------------------------------------------
const sec = (t) => console.log(`\n${t}`);
console.log('AUDIT — duplicates, orphans and slow work (read-only)');
sec(`tests: ${manifest.length} files · ${tests} tests · ${assertions} assertions · ${titles.size} unique titles`);
sec(`gate: ${gate.length} steps · triggers: ${namedChecks.size} checks · ${usedChecks.size} used`);
if (repeated.length) {
  sec('parameters named more than twice in POLICIES.md (check they are not two sources of truth):');
  for (const [k, n] of repeated.slice(0, 8)) console.log(`  ${String(n).padStart(2)}× ${k}`);
}
if (slow.length) {
  sec('slowest tests in the supplied log:');
  for (const s of slow.slice(0, 8)) console.log(`  ${(s.ms / 1000).toFixed(1).padStart(6)}s  ${s.name.slice(0, 90)}`);
  const over = slow.filter((s) => s.ms > 30000);
  if (over.length) console.log(`  ${over.length} test(s) over 30 s: the runner's per-test bound is what stops a hang`);
}
sec(findings.length ? `findings: ${findings.length}` : 'findings: none');
for (const f of findings.slice(0, 40)) console.log(`  [${f.kind}] ${f.text}`);
if (strict && findings.length) process.exit(1);
