// PURPOSE: Plan.test module or file in chronos-console.
'use strict';
// POLICIES.md §21: a plan is dependency-ordered, longest task first, with a whole-minute estimate on every open item.
// Each case below is a plan that looks reasonable and is not; the tool refuses it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..', '..');
const PLAN = path.join(REPO, 'tooling', 'plan.mjs');
const hasTool = fs.existsSync(PLAN);

function ledger(items) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-plan-'));
  const file = path.join(dir, 'OPEN-WORK.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, items: items.map((x, i) => ({ state: 'open', opened: `2026-12-0${i + 1}T00:00:00.000Z`, next: 'do it', ...x })) }, null, 2));
  return { dir, file };
}
const run = (args, file) => spawnSync(process.execPath, [PLAN, ...args, '--ledger', file], { encoding: 'utf8' });

test('the plan is dependency-first, then longest first', { skip: hasTool ? false : 'installed copy: tooling/ is not shipped' }, () => {
  const t = ledger([
    { id: 'short', estimateMin: 5 },
    { id: 'long', estimateMin: 60 },
    { id: 'medium', estimateMin: 20 },
    { id: 'after-long', estimateMin: 90, dependsOn: ['long'] },
  ]);
  try {
    const r = run(['list', '--json'], t.file);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).map((x) => x.id), ['long', 'after-long', 'medium', 'short'],
      'a dependency runs first only when it is ready; among ready work the longest starts first');
    const next = run(['next'], t.file);
    assert.strictEqual(next.stdout.trim(), 'long');
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('a plan without a whole-minute estimate is refused, not ordered by guess', { skip: hasTool ? false : 'installed copy: tooling/ is not shipped' }, () => {
  const t = ledger([{ id: 'estimated', estimateMin: 10 }, { id: 'vague' }]);
  try {
    const r = run(['check'], t.file);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /vague: open with no whole-minute estimate/);
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('a zero, fractional or non-numeric estimate is refused', { skip: hasTool ? false : 'installed copy: tooling/ is not shipped' }, () => {
  const t = ledger([{ id: 'zero', estimateMin: 0 }, { id: 'half', estimateMin: 2.5 }, { id: 'text', estimateMin: 'soon' }]);
  try {
    const r = run(['check'], t.file);
    assert.strictEqual(r.status, 1);
    for (const id of ['zero', 'half', 'text']) assert.match(r.stderr, new RegExp(`${id}: open with no whole-minute estimate`));
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('a dependency that does not exist, and a cycle, are refused', { skip: hasTool ? false : 'installed copy: tooling/ is not shipped' }, () => {
  const ghost = ledger([{ id: 'a', estimateMin: 5, dependsOn: ['missing'] }]);
  const cycle = ledger([{ id: 'a', estimateMin: 5, dependsOn: ['b'] }, { id: 'b', estimateMin: 5, dependsOn: ['a'] }]);
  try {
    const g = run(['check'], ghost.file);
    assert.strictEqual(g.status, 1);
    assert.match(g.stderr, /dependsOn missing, which is not in the ledger/);
    const c = run(['check'], cycle.file);
    assert.strictEqual(c.status, 1);
    assert.match(c.stderr, /dependency cycle/);
  } finally { fs.rmSync(ghost.dir, { recursive: true, force: true }); fs.rmSync(cycle.dir, { recursive: true, force: true }); }
});

test('the repository ledger is orderable and carries a real total', { skip: hasTool ? false : 'installed copy: tooling/ is not shipped' }, () => {
  const r = spawnSync(process.execPath, [PLAN, 'check'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^✓ plan: \d+ open, .*order is dependency-then-longest/);
  const listed = spawnSync(process.execPath, [PLAN, 'list'], { encoding: 'utf8' });
  assert.strictEqual(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /PLAN — dependencies first, then longest first/);
});
