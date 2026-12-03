'use strict';
// POLICIES.md §18. `chronos test` is the one command nothing skips, so the ledger check lives here as well as in the
// trigger script: an interrupted item cannot be left behind by simply not calling `node tooling/triggers.mjs`.
// An installed copy has no repository above it and no ledger to be stale — it says so, with both paths, rather than
// passing silently.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..', '..');
const LEDGER = path.join(REPO, 'OPEN-WORK.json');
const TOOL = path.join(REPO, 'tooling', 'openwork.mjs');

test('no interrupted work is carried into this change-set', (t) => {
  if (!fs.existsSync(LEDGER) || !fs.existsSync(TOOL)) {
    return t.skip(`not a repository checkout: ${LEDGER} is absent, so an installed copy has no ledger — nothing here can be left open (run from the repository to check it)`);
  }
  const r = spawnSync(process.execPath, [TOOL, 'check'], { cwd: REPO, encoding: 'utf8', timeout: 60000 });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  assert.strictEqual(r.status, 0, `the ledger has open work that must be finished before new work:\n${out}\n\nnode tooling/openwork.mjs list   then finish each item and: node tooling/openwork.mjs done <id> --proof "<output>"`);
  assert.match(out, /open work:/, 'the check says what it found, so a silent pass is impossible');
});
