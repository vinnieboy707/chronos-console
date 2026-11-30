'use strict';
// Every log the console writes is read by lib/logs.cjs (and `chronos logs` exits 1 when one holds an error). Before
// 2.9.21 six of the eight were write-only: nothing in the product opened crash.log, errors.log, notifications.log,
// update.log, keystore/agent.log or the Drive log, so a failure could sit in a file forever.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../lib/logs.cjs');

const ROOT = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'logs-'));

test('every .log this console writes has a reader, and the reader labels, redacts and flags each file', () => {
  // 1. static: a new write-only log fails here
  const names = new Set(L.FILES.map((f) => f.name));
  const missing = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'lib')).filter((x) => x.endsWith('.cjs') && x !== 'logs.cjs')) {
    const src = fs.readFileSync(path.join(ROOT, 'lib', f), 'utf8');
    for (const m of src.matchAll(/['"]([\w.-]+\.log)['"]/g)) {
      const base = path.basename(m[1]);
      if (!names.has(base)) missing.push(`lib/${f}: ${m[1]} is written but lib/logs.cjs does not read it`);
    }
  }
  assert.deepStrictEqual(missing, [], 'logs nobody reads:\n' + missing.join('\n'));

  // 2. runtime: each path is read back, labelled with its file, and a secret in it is redacted on the way out
  const dir = tmp(); const home = tmp();
  const key = '0x' + 'ab'.repeat(32);
  for (const f of L.FILES) {
    const p = L.fileOf(dir, f, home);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, f.id === 'engine' ? `scan ok\nleaked ${key}\n`
      : f.id === 'engine-errors' ? 'boom\n'
      : f.id === 'crash' ? 'uncaughtException: boom\n'
      : f.id === 'errors' ? 'PROBLEM integrity code differs from its seal\n'
      : f.id === 'notifications' ? 'sent to phone\n'
      : `line for ${f.id}\n`);
  }
  const r = L.tail(dir, { lines: 10, home });
  assert.deepStrictEqual(r.files.map((f) => f.id), L.FILES.map((f) => f.id), 'every log is read, in one fixed order');
  for (const f of r.files) {
    assert.ok(f.lines.length >= 1, `${f.id} was not read`);
    assert.ok(!f.lines.join('\n').includes(key), `${f.id} leaked a key`);
    assert.ok(!f.error, `${f.id}: ${f.error}`);
  }
  assert.deepStrictEqual(r.problems.map((p) => p.id), ['engine-errors', 'crash', 'errors'], 'an error stream, a crash and a PROBLEM are error lines; a notification that worked is not');
  assert.ok(r.problems.some((p) => p.line.includes('boom')));
  assert.ok(!r.problems.some((p) => p.id === 'notifications'), 'a delivered notification is not a problem');

  // 3. a folder with no logs is quiet, not an error
  const empty = L.tail(tmp(), { lines: 5, home: tmp() });
  assert.deepStrictEqual(empty.problems, []);
  assert.ok(empty.files.every((f) => f.error === 'not written yet'));

  // 4. what counts as an error per file: a crash is a crash, a notice is only an error when it says so
  assert.ok(L.critical('crash', 'anything at all'));
  assert.ok(L.critical('engine-errors', 'stderr line'));
  assert.ok(L.critical('notifications', 'webhook:fail'));
  assert.ok(L.critical('errors', 'PROBLEM integrity code differs from its seal'));
  assert.ok(!L.critical('notifications', 'sent to phone'));
  assert.ok(!L.critical('engine', 'scan complete: 12 pools'));
});
