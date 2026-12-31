// PURPOSE: Enterprise.test module or file in chronos-console.
'use strict';
// ENTERPRISE.md is the requirements checklist, and this test is what keeps it honest: every evidence path must exist,
// every status is one of three words, and every release-gate step must be claimed by a requirement. A row that says
// "met" while its file is gone fails here instead of being believed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const FILE = path.join(REPO, 'ENTERPRISE.md');
const STATUS = new Set(['met', 'partial', 'owner']);

const rows = () => fs.readFileSync(FILE, 'utf8').split('\n').filter((l) => /^\|\s*E\d+\s*\|/.test(l))
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
  .map(([id, requirement, evidence, status]) => ({ id, requirement, evidence, status, paths: [...evidence.matchAll(/`([^`]+)`/g)].map((m) => m[1]) }));

/** a path in the doc may be at the repo root or inside the console; both are checked, neither is guessed */
const exists = (p) => fs.existsSync(path.join(REPO, p)) || fs.existsSync(path.join(ROOT, p));

test('every enterprise requirement names evidence that exists', (t) => {
  if (!fs.existsSync(FILE)) return t.skip('installed copy: ENTERPRISE.md is not shipped');
  const list = rows();
  assert.ok(list.length >= 20, `the checklist has ${list.length} requirements; a professional checklist is not three lines`);
  for (const r of list) {
    assert.ok(r.requirement && r.requirement.length > 10, `${r.id} has no requirement text`);
    assert.ok(r.paths.length >= 1, `${r.id} names no evidence path`);
    for (const p of r.paths) assert.ok(exists(p), `${r.id}: evidence ${p} does not exist`);
    assert.ok(STATUS.has(r.status), `${r.id}: status "${r.status}" is not met, partial or owner`);
  }
});

test('every release-gate step is claimed by an enterprise requirement', (t) => {
  if (!fs.existsSync(FILE)) return t.skip('installed copy: ENTERPRISE.md is not shipped');
  const src = fs.readFileSync(FILE, 'utf8');
  const claimed = new Set([...src.matchAll(/^\|\s*`([a-z-]+)`\s*\|\s*E\d+\s*\|/gm)].map((m) => m[1]));
  const steps = require('../lib/releasegate.cjs').STEPS.map((s) => s[0]);
  assert.deepStrictEqual([...claimed].sort(), [...steps].sort(), 'the gate coverage table must name every gate step exactly once');
});

test('a partial or owner requirement says what is missing', (t) => {
  if (!fs.existsSync(FILE)) return t.skip('installed copy: ENTERPRISE.md is not shipped');
  const src = fs.readFileSync(FILE, 'utf8');
  const open = rows().filter((r) => r.status !== 'met');
  assert.ok(open.length >= 1, 'the checklist admits at least one gap while V3 is undeployed');
  for (const r of open) assert.ok(new RegExp(`\\*\\*${r.id}\\*\\*`).test(src), `${r.id} is ${r.status} but has no "what is missing" note`);
});

test('the checklist claims no certification it does not have', (t) => {
  if (!fs.existsSync(FILE)) return t.skip('installed copy: ENTERPRISE.md is not shipped');
  const src = fs.readFileSync(FILE, 'utf8');
  assert.match(src, /No SOC 2, ISO 27001 or third-party security audit is claimed/, 'the limits of the claim are stated');
});
