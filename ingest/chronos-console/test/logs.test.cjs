// PURPOSE: Logs.test module or file in chronos-console.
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
const HEALTH = require('../lib/health.cjs');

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

test('every writer builds its path from the reader, and the reader\'s verdict reaches the dashboard', () => {
  // 1. one definition of each path: no module may invent a .log path of its own
  const offenders = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'lib')).filter((x) => x.endsWith('.cjs') && x !== 'logs.cjs')) {
    fs.readFileSync(path.join(ROOT, 'lib', f), 'utf8').split('\n').forEach((line, i) => {
      if (/['"][\w.-]+\.log['"]/.test(line) && !line.includes('logPath(')) offenders.push(`lib/${f}:${i + 1}: ${line.trim().slice(0, 90)}`);
    });
  }
  assert.deepStrictEqual(offenders, [], 'a log path built outside lib/logs.cjs:\n' + offenders.join('\n'));
  assert.strictEqual(L.logPath('/d', 'engine'), path.join('/d', 'logs', 'engine.out.log'));
  assert.strictEqual(L.logPath('/d', 'crash'), path.join('/d', 'crash.log'));
  assert.strictEqual(L.logPath('/d', 'key-agent'), path.join('/d', 'keystore', 'agent.log'));
  assert.match(L.logPath('/d', 'drive', '/home/x'), /\/home\/x\/\.chronos\/logs\/rclone\.log$/);
  assert.throws(() => L.logPath('/d', 'nope'), /unknown log 'nope'/);

  // 2. only the last day counts: an old crash is history, a fresh one is a problem
  const dir = tmp(); const home = tmp();
  const crash = L.logPath(dir, 'crash'); fs.mkdirSync(path.dirname(crash), { recursive: true });
  fs.writeFileSync(crash, `${new Date(Date.now() - 3 * 86400000).toISOString()} old crash\n${new Date().toISOString()} new crash\n`);
  const r = L.recent(dir, { hours: 24, home });
  assert.strictEqual(r.problems.length, 1, 'only the fresh line is live');
  assert.match(r.problems[0].line, /new crash/);
  assert.ok(!r.problems.some((p) => /old crash/.test(p.line)));

  // 3. feedback: the reader's finding becomes a dashboard problem (and so reaches errors.log and the bell)
  const list = HEALTH.problems({ logIssues: [{ id: 'crash', line: 'uncaughtException: EPIPE' }] });
  const hit = list.find((p) => p.id === 'log:crash');
  assert.ok(hit, 'a recent log error is a problem, not just text in a file');
  assert.match(hit.msg, /EPIPE/);
});
