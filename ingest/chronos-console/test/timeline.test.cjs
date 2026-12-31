// PURPOSE: Timeline.test module or file in chronos-console.
'use strict';
// The timeline is a claim about order, so every test here is an order test: the change-set sequence, the clock, and
// the audit that refuses a phase which needs something later. If the real repository is out of order, the last test
// fails and says so — it is not loosened to pass.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const T = require('../lib/timeline.cjs');
const R = require('../lib/reporttiers.cjs');

const TRIGGERS = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'tooling', 'triggers.mjs'), 'utf8');
const hasMoment = (m) => new RegExp(`(^|[\\s{])['"]?${m}['"]?\\s*:\\s*{`, 'm').test(TRIGGERS);
const clone = (x) => JSON.parse(JSON.stringify(x));

test('the change-set order is unique and strictly increasing', () => {
  const orders = T.PHASES.map((p) => p.order);
  assert.strictEqual(new Set(orders).size, orders.length);
  const sorted = [...orders].sort((a, b) => a - b);
  assert.deepStrictEqual(orders, sorted);
});

test('every phase requires only phases that come before it', () => {
  const byId = new Map(T.PHASES.map((p) => [p.id, p]));
  for (const p of T.PHASES) {
    for (const r of p.requires) assert.ok(byId.get(r).order < p.order, `${p.id} requires ${r}, which is not earlier`);
  }
  assert.deepStrictEqual(T.PHASES.find((p) => p.id === 'close').requires, ['push']);
});

test('every phase moment is a real moment in tooling/triggers.mjs', () => {
  for (const p of T.PHASES) assert.ok(hasMoment(p.moment), `${p.id}: "${p.moment}" is not a trigger moment`);
  for (const m of T.MOMENTS) assert.ok(hasMoment(m), `the module lists "${m}", which the trigger table does not define`);
});

test('every phase names its command and the proof it leaves', () => {
  for (const p of T.PHASES) {
    assert.ok(p.command && p.command.length > 3, `${p.id} has no command`);
    assert.ok(p.proves && p.proves.length > 10, `${p.id} leaves no proof`);
    assert.ok(p.blocks && p.blocks.length > 10, `${p.id} does not say what skipping it lets through`);
  }
});

test('the clock ids are unique and each cron line is the one its sentence implies', () => {
  const ids = T.DAILY.map((d) => d.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  for (const d of T.DAILY) assert.strictEqual(d.cron, T.cronFor(d), `${d.id}: sentence and cron disagree`);
});

test('the clock agrees with the report tiers the library actually ships', () => {
  const tier = (id) => R.TIERS.find((t) => t.id === id);
  assert.strictEqual(tier('brief').at, T.DAILY.find((d) => d.id === 'brief').at);
  assert.match(tier('weekly').at, /Monday 08:00/);
  assert.strictEqual(T.DAILY.find((d) => d.id === 'weekly').weekday, 1);
  assert.match(tier('board').at, /1st, 08:00/);
  assert.strictEqual(T.DAILY.find((d) => d.id === 'board').dayOfMonth, 1);
  assert.match(tier('status').cadence, /on demand/i);
});

test('the next run is computed, not printed', () => {
  const sat = Date.UTC(2026, 11, 5, 12, 0); // Saturday 12:00Z
  assert.strictEqual(new Date(T.nextRun({ at: '07:30' }, sat)).toISOString(), '2026-12-06T07:30:00.000Z');
  assert.strictEqual(new Date(T.nextRun({ weekday: 1, at: '08:00' }, sat)).toISOString(), '2026-12-07T08:00:00.000Z');
  assert.strictEqual(new Date(T.nextRun({ dayOfMonth: 1, at: '08:00' }, Date.UTC(2026, 11, 15, 0, 0))).toISOString(), '2027-01-01T08:00:00.000Z');
  assert.strictEqual(T.nextRun({ every: '30m' }, sat + 30000), Date.UTC(2026, 11, 5, 12, 30));
  assert.strictEqual(T.nextRun({ at: '07:30' }, Date.UTC(2026, 11, 6, 7, 0)), Date.UTC(2026, 11, 6, 7, 30));
  assert.strictEqual(T.nextRun({ at: '07:30' }, Date.UTC(2026, 11, 6, 8, 0)), Date.UTC(2026, 11, 7, 7, 30));
});

test('a phase that needs something later is one fault, named with its fix', () => {
  const phases = clone(T.PHASES);
  phases.find((p) => p.id === 'unlock').requires = ['push'];
  const a = T.audit({ phases });
  const f = a.faults.filter((x) => x.kind === 'requires-forward');
  assert.strictEqual(f.length, 1);
  assert.match(f[0].at, /unlock needs push/);
  assert.ok(f[0].fix.length > 10);
});

test('a duplicate order, an unknown moment and a missing command are each named', () => {
  const dup = clone(T.PHASES);
  dup[1].order = dup[0].order;
  assert.ok(T.audit({ phases: dup }).faults.some((x) => x.kind === 'duplicate-order'));

  const mom = clone(T.PHASES);
  mom[0].moment = 'whenever';
  assert.ok(T.audit({ phases: mom }).faults.some((x) => x.kind === 'unknown-moment'));

  const cmd = clone(T.PHASES);
  cmd[2].command = '';
  assert.ok(T.audit({ phases: cmd }).faults.some((x) => x.kind === 'no-command'));
});

test('a daily job that reads what runs after it is a fault', () => {
  const daily = [
    { id: 'reader', at: '07:30', cron: '30 7 * * *', command: 'x', produces: null, reads: 'data/thing.json' },
    { id: 'writer', at: '08:00', cron: '0 8 * * *', command: 'y', produces: 'data/thing.json', reads: null },
  ];
  // a fixed clock: between 07:30 and 08:00 the reader's next run is tomorrow and the producer's is today, so the
  // pair reads in the right order for that half hour and the answer must not depend on the hour this runs
  const now = Date.UTC(2026, 11, 5, 23, 30);
  assert.strictEqual(T.audit({ daily, now }).faults.filter((f) => f.kind === 'daily-order').length, 1);

  // the same pair in the right order is clean
  daily[0].at = '09:00'; daily[0].cron = '0 9 * * *';
  assert.strictEqual(T.audit({ daily, now }).faults.filter((f) => f.kind === 'daily-order').length, 0);
});

test('a cron line that disagrees with its own sentence is a fault', () => {
  const daily = clone(T.DAILY);
  daily.find((d) => d.id === 'brief').cron = '45 7 * * *';
  const f = T.audit({ daily }).faults.find((x) => x.kind === 'cron-drift');
  assert.ok(f);
  assert.match(f.why, /07:30/);
  assert.match(f.why, /45 7/);
});

test('the real repository is in order, with no contradiction left between a tier and its cron line', () => {
  const a = T.audit({ now: Date.UTC(2026, 11, 5, 12, 0) });
  assert.deepStrictEqual(a.faults, [], 'the repository fires out of order: ' + JSON.stringify(a.faults, null, 2));
  // the status tier is on demand and carries a Saturday safety copy; reporttiers now says exactly that, so the audit has
  // nothing to warn about. A warning here would mean the two sides drifted apart again.
  assert.deepStrictEqual(a.warnings, [], 'a cadence still contradicts its tier: ' + JSON.stringify(a.warnings, null, 2));
});

test('the schedule is soonest-first and the text names every phase', () => {
  const s = T.schedule(T.DAILY, { now: Date.UTC(2026, 11, 5, 12, 0) });
  assert.strictEqual(s[0].id, 'logwatch');
  assert.strictEqual(s[s.length - 1].id, 'board');
  for (let i = 1; i < s.length; i++) assert.ok(s[i].next >= s[i - 1].next);
  const text = T.lines({ now: Date.UTC(2026, 11, 5, 12, 0) }).join('\n');
  for (const p of T.PHASES) assert.match(text, new RegExp(`\\b${p.id}\\b`));
  assert.match(text, /ordering: none/);
});

// Every command the timeline names must be one the CLI dispatches. bin/chronos.cjs is read as text, never run: its
// top-level `case '<name>':` labels are the commands that exist. The logwatch line once scheduled a command nobody
// dispatches, so the device cron would have printed "unknown command" every 30 minutes and the review never ran.
const CLI = fs.readFileSync(path.join(__dirname, '..', 'bin', 'chronos.cjs'), 'utf8');
function dispatched(text) {
  const out = new Set();
  // the top-level switch is indented four spaces; nested switches inside a command are deeper and are not commands
  for (const line of text.split('\n')) {
    if (!/^ {4}case '/.test(line)) continue;
    for (const m of line.matchAll(/case '([a-z0-9][a-z0-9-]*)'\s*:/g)) out.add(m[1]);
  }
  return out;
}
// `chronos <sub>` and `node bin/chronos.cjs <sub>`, wherever they appear in a command string
function namedCommands(cmd) {
  const out = [];
  for (const m of String(cmd).matchAll(/(?:^|[\s&;|])(?:chronos|node bin\/chronos\.cjs)\s+([a-z0-9][a-z0-9-]*)(?:\s+([a-z0-9][a-z0-9-]*))?/g)) out.push({ sub: m[1], arg: m[2] || null });
  return out;
}
function unknownCommands(entries, cases, tiers) {
  const bad = [];
  for (const e of entries) {
    for (const n of namedCommands(e.command)) {
      if (!cases.has(n.sub)) bad.push(`${e.id}: "${e.command}" names "${n.sub}", which bin/chronos.cjs does not dispatch`);
      else if (n.sub === 'report' && n.arg && !tiers.includes(n.arg) && !['due', 'schedule'].includes(n.arg)) bad.push(`${e.id}: "chronos report ${n.arg}" is not a report tier`);
    }
  }
  return bad;
}

test('the CLI dispatch list is read from bin/chronos.cjs, not assumed', () => {
  const cases = dispatched(CLI);
  assert.ok(cases.size > 40, `expected the full command list, found ${cases.size}`);
  for (const known of ['watch-logs', 'report', 'monitor', 'unlock', 'seal']) assert.ok(cases.has(known), `${known} is dispatched`);
  assert.ok(!cases.has('logwatch'), 'there is no logwatch command; the review is watch-logs');
});

test('every command on the clock, off the clock and in the change-set is one the CLI dispatches', () => {
  const cases = dispatched(CLI);
  const tiers = R.TIERS.map((t) => t.id);
  const all = [...T.DAILY, ...T.UNSCHEDULED, ...T.PHASES];
  // every clock entry names at least one chronos command, so the check below cannot pass by finding nothing
  for (const d of T.DAILY) assert.ok(namedCommands(d.command).length >= 1, `${d.id}: names no chronos command`);
  assert.deepStrictEqual(unknownCommands(all, cases, tiers), []);
  assert.strictEqual(T.DAILY.find((d) => d.id === 'logwatch').command, 'chronos watch-logs');
});

test('the command check refuses a command the CLI does not dispatch, and a report tier that does not exist', () => {
  const cases = dispatched(CLI);
  const tiers = R.TIERS.map((t) => t.id);
  const daily = clone(T.DAILY);
  daily.find((d) => d.id === 'logwatch').command = 'chronos logwatch';
  daily.find((d) => d.id === 'brief').command = 'chronos report monthly';
  const bad = unknownCommands(daily, cases, tiers);
  assert.strictEqual(bad.length, 2, bad.join('\n'));
  assert.match(bad[0], /logwatch.*does not dispatch/);
  assert.match(bad[1], /report monthly.*not a report tier/);
});
