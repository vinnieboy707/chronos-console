'use strict';
// POLICIES.md §19: every check has a moment. These tests pin the two mechanical facts that make "100% of the time"
// true — the gate refuses packaging when a word drifts or interrupted work is unclosed, and the moment table names a
// real command for every trigger. A repository checkout has tooling/; an installed copy does not, and says so.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('the gate blocks packaging when a word drifts', () => {
  const src = read('lib/releasegate.cjs');
  assert.ok(/\['vocabulary',/.test(src), 'the gate has a vocabulary step');
  assert.ok(!/^\s*vocabulary:/m.test(src), 'the vocabulary step must never be cached');
});

test('the gate blocks packaging when interrupted work is unclosed', () => {
  const src = read('lib/releasegate.cjs');
  assert.ok(/\['openwork',/.test(src), 'the gate has an open-work step');
  assert.ok(!/^\s*openwork:/m.test(src), 'the open-work step must never be cached');
  assert.ok(/installed copy: the repository is not above this folder/.test(src), 'an installed copy says why it does not apply');
  assert.ok(/repository checkout at \$\{repo\} has no/.test(src), 'a checkout with no ledger fails instead of excusing itself');
});

test('every trigger names a moment and a real command', () => {
  const tool = path.join(REPO, 'tooling', 'triggers.mjs');
  if (!fs.existsSync(tool)) return; // an installed copy has no tooling/: the gate steps above are its enforcement
  const src = fs.readFileSync(tool, 'utf8');
  for (const event of ['prompt', 'first-edit', 'last-edit', 'seal', 'commit', 'push', 'publish', 'deploy', 'merge', 'update']) {
    assert.ok(src.includes(`  ${event}: {`) || src.includes(`  '${event}': {`), `trigger ${event} is missing`);
  }
  const names = new Set();
  for (const m of src.matchAll(/blocking: \[([^\]]*)\]/g)) {
    for (const raw of m[1].split(',')) { const n = raw.trim().replace(/'/g, ''); if (n) names.add(n); }
  }
  assert.ok(names.size >= 6, 'the table must name the checks it runs');
  for (const n of names) {
    assert.ok(src.includes(`  ${n}: `) || src.includes(`  '${n}': `), `trigger names ${n}, which is not in CHECKS`);
  }
});

test('the per-prompt contract is written down for the agent that runs it', () => {
  const agents = path.join(REPO, 'AGENTS.md');
  if (!fs.existsSync(agents)) return; // installed copy
  const src = fs.readFileSync(agents, 'utf8');
  assert.ok(/triggers\.mjs run prompt/.test(src), 'AGENTS.md starts a prompt with the prompt trigger');
  assert.ok(/VOCABULARY\.md/.test(src), 'AGENTS.md names the normative vocabulary');
  assert.ok(/openwork\.mjs done/.test(src), 'AGENTS.md closes the ledger item with proof');
  assert.ok(/escalate/.test(src), 'AGENTS.md states the split rule');
});
