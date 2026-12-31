// PURPOSE: Autoseal.test module or file in chronos-console.
'use strict';
// The staggered publisher must never commit an untracked file, never commit on a red gate, never run twice at once,
// and never act while someone is still editing. These tests pin those decisions with injected git/gate stand-ins.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('../lib/autoseal.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'as-'));
const gitOf = (status, { commitFails = false } = {}) => (args) => {
  if (args[0] === 'status') return { status: 0, stdout: status, stderr: '' };
  if (args[0] === 'commit') return commitFails ? { status: 1, stdout: '', stderr: 'nothing to commit' } : { status: 0, stdout: '[main abc1234] chore', stderr: '' };
  return { status: 0, stdout: '', stderr: '' };
};

test('parseStatus: tracked modifications only; untracked reported; conflicts block', () => {
  const s = A.parseStatus(' M lib/a.cjs\nM  lib/b.cjs\n?? scratch/x.txt\n?? chronos.tgz\nUU lib/c.cjs\n');
  assert.deepStrictEqual(s.tracked, ['lib/a.cjs', 'lib/b.cjs']);
  assert.deepStrictEqual(s.untracked, ['scratch/x.txt', 'chronos.tgz']);
  assert.deepStrictEqual(s.conflicts, ['lib/c.cjs']);
  assert.deepStrictEqual(A.parseStatus(''), { tracked: [], untracked: [], conflicts: [] });
});

test('dry run touches nothing, names the untracked it would leave out, and a clean tree is a no-op', () => {
  const root = tmp();
  const out = [];
  const r = A.once({ mode: 'dry-run', root, dataDir: root, idleSec: 0, git: gitOf(' M lib/a.cjs\n?? junk.txt\n'), log: (l) => out.push(l) });
  assert.strictEqual(r.did, 'nothing');
  assert.match(out.join('\n'), /would seal 1 tracked file/);
  assert.match(out.join('\n'), /junk\.txt/, 'the untracked file is named so nothing is swept silently');
  const clean = A.once({ mode: 'dry-run', root, dataDir: root, git: gitOf('?? junk.txt\n'), log: () => {} });
  assert.strictEqual(clean.did, 'nothing');
  assert.strictEqual(clean.why, 'clean');
});

test('a red gate refuses to commit; the lock makes a second run impossible', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(root, 'bin', 'chronos.cjs'), '// stand-in\n');
  const r = A.once({ mode: 'commit', root, dataDir: root, idleSec: 0, git: gitOf(' M lib/a.cjs\n'), gate: { check: () => ({ ok: false, results: [{ ok: false }] }) }, log: () => {} });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /gate failed/);
  const lock = A.acquire(root, { now: 1000 });
  assert.strictEqual(lock.ok, true);
  assert.strictEqual(A.acquire(root, { now: 2000 }).ok, false, 'a fresh lock blocks a second run');
  assert.strictEqual(A.acquire(root, { now: 1000 + 11 * 60000 }).ok, true, 'a stale lock is taken over');
  A.release(lock.file);
  assert.strictEqual(A.acquire(root, { now: 3000 }).ok, true, 'released lock is free');
});

test('an active edit window defers the run instead of sealing half a change', () => {
  const root = tmp();
  const f = path.join(root, 'a.cjs');
  fs.writeFileSync(f, 'x');
  const now = fs.statSync(f).mtimeMs + 5000;
  const r = A.once({ mode: 'seal', root, dataDir: root, now, idleSec: 60, git: gitOf(' M a.cjs\n'), log: () => {} });
  assert.strictEqual(r.did, 'nothing');
  assert.match(r.why, /not idle yet/);
});
