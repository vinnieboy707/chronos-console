// PURPOSE: Openwork.test module or file in chronos-console.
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
// A checkout has the repository above the console; an installed copy has only the console folder. That difference
// decides the verdict, not the absence itself: a missing ledger in a checkout is a deleted rule, not a platform fact.
const IS_CHECKOUT = fs.existsSync(path.join(REPO, '.git')) || fs.existsSync(path.join(REPO, 'ingest', 'chronos-console', 'package.json'));

test('no interrupted work is carried into this change-set', (t) => {
  const missing = [LEDGER, TOOL].filter((p) => !fs.existsSync(p));
  if (missing.length) {
    if (IS_CHECKOUT) {
      assert.fail(`repository checkout at ${REPO} has no ${missing.map((p) => path.basename(p)).join(' or ')}: the ledger or its tool was deleted, and interrupted work cannot be recovered from a file that is not there (POLICIES.md §18). Restore it, then run chronos test again.`);
    }
    return t.skip(`installed copy: ${LEDGER} is absent because the repository is not above this folder — a device has no ledger to leave open`);
  }
  const r = spawnSync(process.execPath, [TOOL, 'check'], { cwd: REPO, encoding: 'utf8', timeout: 60000 });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  assert.strictEqual(r.status, 0, `the ledger has open work that must be finished before new work:\n${out}\n\nnode tooling/openwork.mjs list   then finish each item and: node tooling/openwork.mjs done <id> --proof "<output>"`);
  assert.match(out, /open work:/, 'the check says what it found, so a silent pass is impossible');
});
