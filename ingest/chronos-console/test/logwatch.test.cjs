// PURPOSE: Logwatch.test module or file in chronos-console.
'use strict';
// §15: one finding every 30 minutes, "nothing to report" included, and a finding that repeats three runs escalates once.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { LogWatch, review, STUCK_QUEUE_MS } = require('../lib/logwatch.cjs');

const NOW = Date.parse('2026-11-30T10:00:00Z');

test('a quiet engine still produces a finding, so silence is evidence', () => {
  const r = review({ now: NOW, narration: [new Date(NOW - 60000).toISOString() + ' scan ok'], ring: ['scan ok'] });
  assert.deepStrictEqual(r.findings, []);
  assert.strictEqual(r.text, 'log review: nothing to report');
});

test('an unresolved incident, a dead heartbeat and a stuck portal queue are all named', () => {
  const r = review({
    now: NOW,
    incidents: [{ id: 'i1', what: 'RPC 403', resolved: false }, { id: 'i2', what: 'fixed', resolved: true }],
    portal: { lastHeartbeatAt: NOW - 20 * 60000, pending: 4, lastFlushAt: NOW - STUCK_QUEUE_MS - 60000 },
  });
  const ids = r.findings.map((f) => f.id);
  assert.deepStrictEqual(ids, ['incident:i1', 'heartbeat', 'queue']);
  assert.ok(r.text.startsWith('log review: 3 finding(s)'));
});

test('an error line in the ring log is a warning with the line quoted', () => {
  const r = review({ now: NOW, ring: ['a', 'b', '2026-11-30T09:59:00Z fast re-check error timeout'] });
  assert.strictEqual(r.findings[0].id, 'ring:errors');
  assert.match(r.findings[0].text, /timeout/);
});

test('narration that stopped for over an hour is reported', () => {
  const r = review({ now: NOW, narration: [new Date(NOW - 3 * 3600000).toISOString() + ' last'], ring: [] });
  assert.ok(r.findings.some((f) => f.id === 'narration:stale'));
});

test('three consecutive runs escalate once, and a clean run resets the streak', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lw-')), 'state.json');
  const w = new LogWatch({ file, now: () => NOW, log: () => {} });
  const bad = { narration: [], ring: [], incidents: [{ id: 'x', what: 'boom', resolved: false }] };
  assert.deepStrictEqual(w.run(bad).escalated, []);
  assert.deepStrictEqual(w.run(bad).escalated, []);
  assert.deepStrictEqual(w.run(bad).escalated, ['incident:x']);
  w.run({ narration: [], ring: [], incidents: [] }); // clean
  assert.deepStrictEqual(w.run(bad).escalated, [], 'the streak restarted at one');
});

test('every run appends exactly one line to the narration, findings or not', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lw-')), 'state.json');
  const w = new LogWatch({ file, now: () => NOW, log: () => {} });
  w.run({ narration: [], ring: [], incidents: [] });
  w.run({ narration: [], ring: [], incidents: [] });
  const lines = fs.readFileSync(path.join(path.dirname(file), 'narration.jsonl'), 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 2);
  assert.match(lines[0], /watch-logs log review: nothing to report/);
});

test('a fresh BOOT row in the portal is a finding, not a quiet engine', () => {
  const LW = require('../lib/logwatch.cjs');
  const r = LW.review({ portal: { lastHeartbeatAt: NOW - 1000, mode: 'BOOT', phase: 'blocked', blocked: 'code differs from its seal' }, now: NOW });
  const h = r.findings.find((f) => f.id === 'heartbeat');
  assert.ok(h, 'the boot row is reported');
  assert.strictEqual(h.level, 'error');
  assert.match(h.text, /started and stopped/);
  assert.match(h.text, /code differs from its seal/);
  assert.doesNotMatch(h.text, /min old/, 'a fresh boot row is not reported as an old heartbeat');
});
