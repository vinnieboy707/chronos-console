// PURPOSE: Sentinel.test module or file in chronos-console.
'use strict';
// The sentinel proposes and never acts. These tests hold it to that: a review finds what was injected, the same line
// twice is one finding, a state file that cannot be read is reported, and apply() refuses everything it should.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/sentinel.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-sentinel-'));

// every port stubbed: a test never reads the real logs, the real record or the real seal
const stub = (over = {}) => ({
  readText: () => '{"items":[]}',
  stat: () => ({ mtimeMs: 0 }),
  logPath: () => '/none/engine.out.log',
  logTail: () => ({ problems: [] }),
  readTelemetry: () => ({ events: [] }),
  summarise: () => ({ byKey: [] }),
  gauge: () => ({ state: 'idle' }),
  audit: () => ({ loops: [], problems: [] }),
  dueTiers: () => [],
  verify: () => ({ ok: true }),
  ...over,
});

test('every review is a described, read-only check with a cost', () => {
  const ids = S.REVIEWS.map((r) => r.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'review ids are unique');
  for (const r of S.REVIEWS) {
    assert.ok(typeof r.finds === 'string' && r.finds.length > 10, `${r.id} says what it finds`);
    assert.ok(['cheap', 'slow'].includes(r.cost), `${r.id} names its cost`);
    assert.strictEqual(typeof r.run, 'function', `${r.id} has a run`);
  }
  assert.strictEqual(S.REVIEWS.length >= 7, true, 'the seven reviews the assignment named are present');
});

test('a review finds an injected error line and writes state', () => {
  const dataDir = tmp();
  const r = S.review({ dataDir, now: Date.parse('2026-12-05T12:00:00Z'), deps: stub({ logTail: () => ({ problems: [{ id: 'crash', line: 'TypeError: boom' }] }) }) });
  assert.strictEqual(r.findings.length, 1);
  assert.strictEqual(r.findings[0].review, 'log-errors');
  assert.strictEqual(r.findings[0].severity, 'high');
  assert.match(r.findings[0].what, /boom/);
  assert.ok(fs.existsSync(path.join(dataDir, 'sentinel.json')), 'the state file is written');
  assert.deepStrictEqual(fs.readdirSync(dataDir).filter((f) => f.endsWith('.tmp')), [], 'no temporary file is left behind');
});

test('the same line twice is one finding, and a later review does not repeat it', () => {
  const dataDir = tmp();
  const deps = stub({ logTail: () => ({ problems: [{ id: 'errors', line: 'RPC refused 429' }] }) });
  const first = S.review({ dataDir, now: Date.parse('2026-12-05T12:00:00Z'), deps });
  const second = S.review({ dataDir, now: Date.parse('2026-12-05T12:10:00Z'), deps });
  assert.strictEqual(first.findings.length, 1);
  assert.strictEqual(second.findings.length, 0, 'a seen line is not reported again');
  assert.ok(second.ran.includes('log-errors'), 'the review still ran: silence is not a skip');
});

test('two different lines in one review are two findings', () => {
  const dataDir = tmp();
  const r = S.review({ dataDir, deps: stub({ logTail: () => ({ problems: [{ id: 'errors', line: 'a' }, { id: 'crash', line: 'b' }] }) }) });
  assert.strictEqual(r.findings.length, 2);
});

test('a log that stopped growing while calls were made is stale, and gap is reported', () => {
  const dataDir = tmp();
  const deps = stub({ stat: () => ({ mtimeMs: Date.parse('2026-12-05T09:00:00Z') }), readTelemetry: () => ({ events: [{ kind: 'api', at: '2026-12-05T11:00:00Z' }] }) });
  const r = S.review({ dataDir, now: Date.parse('2026-12-05T12:00:00Z'), graceMs: 0, deps });
  const f = r.findings.find((x) => x.review === 'log-stale');
  assert.ok(f, 'the stale log is a finding');
  assert.match(f.what, /last changed/);
});

test('a log that cannot be read is skipped with a reason, never silent', () => {
  const dataDir = tmp();
  const deps = stub({ stat: () => { const e = new Error('gone'); e.code = 'ENOENT'; throw e; } });
  const r = S.review({ dataDir, deps });
  assert.ok(r.skipped.some((k) => k.id === 'log-stale' && /ENOENT/.test(k.why)), 'the reason names the code');
});

test('an error state in the record is high, and a failing key is named', () => {
  const dataDir = tmp();
  const deps = stub({ gauge: () => ({ state: 'error', explain: 'the last 3 events failed' }), summarise: () => ({ byKey: [{ id: 'ETHERSCAN_API_KEY', calls: 8, failed: 3, errorRatePct: 38, hosts: ['api.etherscan.io'] }] }) });
  const r = S.review({ dataDir, deps });
  assert.strictEqual(r.findings.filter((f) => f.review === 'telemetry-error').length, 2);
  assert.ok(r.findings.some((f) => f.severity === 'high' && /error/.test(f.what)));
  assert.ok(r.findings.some((f) => /ETHERSCAN_API_KEY failed 3 of 8/.test(f.what)));
});

test('an open loop becomes a finding that names the loop', () => {
  const dataDir = tmp();
  const deps = stub({ audit: () => ({ loops: [{ id: 'schema', closed: false, missingFiles: ['server/DEPLOYED.json'] }], problems: [] }) });
  const r = S.review({ dataDir, deps });
  const f = r.findings.find((x) => x.review === 'loops-open');
  assert.ok(f && /schema/.test(f.what) && /DEPLOYED/.test(f.what));
  assert.strictEqual(f.fix.command, 'chronos loops');
});

test('a corrupt state file is reported and every finding is treated as new', () => {
  const dataDir = tmp();
  fs.writeFileSync(path.join(dataDir, 'sentinel.json'), '{not json');
  const deps = stub({ logTail: () => ({ problems: [{ id: 'errors', line: 'once' }] }) });
  const r = S.review({ dataDir, deps });
  assert.ok(r.stateProblem && /corrupt/.test(r.stateProblem), 'the corrupt file is named');
  assert.strictEqual(r.findings.length, 1, 'the review still produced its finding');
  assert.ok(r.skipped.some((k) => k.id === 'state'));
  // and the next review reads a state it can trust again
  const again = S.review({ dataDir, deps });
  assert.strictEqual(again.stateProblem, null);
  assert.strictEqual(again.findings.length, 0);
});

test('a review that throws is skipped with its own words while the others still run', () => {
  const dataDir = tmp();
  const deps = stub({ audit: () => { throw new Error('graph unavailable'); }, logTail: () => ({ problems: [{ id: 'crash', line: 'x' }] }) });
  const r = S.review({ dataDir, deps });
  assert.ok(r.skipped.some((k) => k.id === 'loops-open' && /graph unavailable/.test(k.why)));
  assert.strictEqual(r.findings.length, 1, 'the log review still reported');
});

test('idle() holds a review back inside the window and releases it at the boundary', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  const inWindow = S.idle({ now, lastAt: new Date(now - 60_000).toISOString(), idleSec: 900 });
  assert.strictEqual(inWindow.mayReview, false);
  assert.strictEqual(inWindow.waitSec, 840);
  const atBoundary = S.idle({ now, lastAt: new Date(now - 900_000).toISOString(), idleSec: 900 });
  assert.strictEqual(atBoundary.mayReview, true);
  assert.strictEqual(S.idle({ now }).mayReview, true, 'a first review is never held back');
  const unreadable = S.idle({ now, lastAt: 'yesterday-ish', idleSec: 900 });
  assert.strictEqual(unreadable.mayReview, true, 'an unreadable time does not block the review, it says so');
});

test('apply refuses an unknown finding, an unapproved one and a money action', () => {
  const dataDir = tmp();
  assert.throws(() => S.apply('nope', { approved: true, dataDir }), /no finding/);

  const r = S.review({ dataDir, deps: stub({ logTail: () => ({ problems: [{ id: 'errors', line: 'refused 429' }] }) }) });
  const id = r.findings[0].id;
  assert.throws(() => S.apply(id, { dataDir }), /not approved/);
  assert.throws(() => S.apply(id, { approved: 'yes', dataDir }), /not approved/);

  fs.writeFileSync(path.join(dataDir, 'sentinel.json'), JSON.stringify({
    at: new Date().toISOString(), seen: [], applied: [],
    findings: [{ id: 'money:1', review: 'seal-drift', severity: 'high', what: 'x', evidence: 'x', fix: { command: 'chronos deploy --v3', why: 'y' } }],
  }));
  assert.throws(() => S.apply('money:1', { approved: true, dataDir }), /money or publish action/);
});

test('apply runs the safe command it recorded and closes the finding', () => {
  const dataDir = tmp();
  const r = S.review({ dataDir, deps: stub({ dueTiers: () => [{ id: 'brief', cadence: 'daily', at: '07:30', due: true, why: 'a day passed' }] }) });
  const f = r.findings[0];
  const out = S.apply(f.id, { approved: true, dataDir, now: Date.parse('2026-12-05T12:00:00Z') });
  assert.strictEqual(out.applied, true);
  assert.strictEqual(out.command, 'chronos report brief');
  const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'sentinel.json'), 'utf8'));
  assert.deepStrictEqual(state.findings, [], 'the finding is no longer open');
  assert.strictEqual(state.applied.length, 1);
});

test('lines() names every finding, its fix and that nothing was acted on', () => {
  const dataDir = tmp();
  const r = S.review({ dataDir, deps: stub({ logTail: () => ({ problems: [{ id: 'crash', line: 'boom' }] }) }) });
  const text = S.lines(r);
  assert.match(text, /SENTINEL/);
  assert.ok(text.includes(r.findings[0].id), 'the finding id is printed so it can be applied');
  assert.match(text, /nothing was sent, spent or applied/);
});

test('a review of this repository runs without throwing and every finding is explained', () => {
  const dataDir = tmp();
  const r = S.review({ dataDir });
  const s = S.summary(r);
  assert.strictEqual(s.findings, r.findings.length);
  assert.strictEqual(s.high, r.findings.filter((f) => f.severity === 'high').length);
  for (const f of r.findings) {
    assert.ok(f.id && f.review && f.what && f.evidence, 'a finding carries its id, review, what and evidence');
    assert.ok(f.fix || f.severity === 'low', 'a finding says what to do, or is low and readable by hand');
  }
  assert.ok(Array.isArray(r.skipped));
});

test('the module makes no network call of its own', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sentinel.cjs'), 'utf8');
  assert.strictEqual(/\bfetch\s*\(/.test(src), false, 'no fetch');
  assert.strictEqual(/require\(['"]https?['"]\)/.test(src), false, 'no http client');
  assert.strictEqual(/\bchild_process\b/.test(src), false, 'apply records a command, it does not run one');
});
