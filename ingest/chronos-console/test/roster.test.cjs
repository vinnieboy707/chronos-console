// PURPOSE: Roster.test module or file in chronos-console.
'use strict';
// The roster: every cell and agent with its purpose and idle state, Genie as the only delegator and acceptor, the shared
// store every cell reads, and the lifecycle that ends in dormant. Nothing here invents a fact or moves anything.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../lib/roster.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'roster-'));
const NOW = Date.parse('2026-11-30T20:00:00.000Z');
const mk = () => new R.Roster({ dataDir: tmp(), now: () => NOW });

test('roster: every cell and agent, with a purpose, capabilities and a standard idle state', () => {
  const r = mk(); const s = r.summary();
  assert.strictEqual(s.cells, 20, '15 engine cells + 5 specialty cells');
  assert.strictEqual(s.engine, 15);
  assert.strictEqual(s.specialty, 5);
  assert.strictEqual(s.agents, 28, 'the overseer + 5 engine agents + 8 team agents + 7 specialists + 7 departments');
  assert.strictEqual(s.overseer, 'genie');
  for (const c of r.list()) {
    assert.ok(c.purpose && c.purpose.length > 20, `${c.id} says what it is for`);
    assert.ok(Array.isArray(c.can) && c.can.length, `${c.id} names what it can do`);
    assert.ok(['available', 'report'].includes(c.idle), `${c.id} has a standard idle state`);
    assert.match(c.idleLabel, /available for a task|reportReady to submit/);
  }
  // the two the owner named: error resolution and the property-deed scan, the latter honest about being unbuilt
  const errors = r.cell('HEX-16-ERRORS'); assert.match(errors.purpose, /error/);
  const deeds = r.cell('HEX-20-DEEDS'); assert.strictEqual(deeds.built, 'planned'); assert.match(deeds.needs, /HERITAGEDEED_API_KEY/);
  // every agent names what it serves, and all of them start idle
  for (const a of r.roster()) { assert.ok(a.purpose); assert.match(a.idleLabel, /available for a task|reportReady to submit/); }
});

test('only Genie delegates, wakes, accepts or rejects', () => {
  const r = mk();
  assert.throws(() => r.assign('HEX-01-ENGINE', 'scan', { by: 'HEX-01-ENGINE' }), /Genie alone/);
  assert.throws(() => r.delegate('scan the pools', { by: 'team:sre' }), /Genie alone/);
  assert.throws(() => r.accept('HEX-01-ENGINE', 'ok', { by: 'HEX-01-ENGINE' }), /Genie alone/);
  assert.throws(() => r.wake('HEX-01-ENGINE', { by: 'specialist:ops' }), /Genie alone/);
  // the Genie picks the cell from the objective when none is named
  const d = r.delegate('a node is rate limited and returning 429');
  assert.strictEqual(d.ok, true);
  assert.strictEqual(d.chosen, 'HEX-02-NODES');
});

test('lifecycle: active → submitted (self-checked) → dormant when Genie accepts', () => {
  const r = mk(); const id = 'HEX-16-ERRORS';
  assert.strictEqual(r.assign(id, 'clear the open incidents', { by: 'genie' }).state, 'active');
  // a cell cannot submit before it is active, and a report with no evidence fails its own check
  assert.match(r.submit('HEX-01-ENGINE', 'nothing to say', { selfCheck: { passed: true } }).why, /only an active cell/);
  const weak = r.selfCheck(id, 'it is broken');
  assert.strictEqual(weak.passed, false);
  assert.match(r.submit(id, 'it is broken', { selfCheck: weak }).why, /quality check/);
  const good = r.selfCheck(id, 'rpc-unreachable: the ladder tried failover-node and the node answered; evidence chronos nodes');
  assert.strictEqual(good.passed, true);
  const sub = r.submit(id, 'rpc-unreachable: failover-node worked; evidence chronos nodes', { selfCheck: good });
  assert.strictEqual(sub.state, 'submitted');
  assert.strictEqual(sub.sha256.length, 64);
  // Genie accepts: the cell is dormant and its accepted report keeps the hash
  const acc = r.accept(id, 'verified by the next scan', { by: 'genie' });
  assert.strictEqual(acc.state, 'dormant');
  assert.strictEqual(r.cell(id).state, 'dormant');
  assert.strictEqual(r.cell(id).report.sha256, sub.sha256);
  // a secret-looking report never passes the self-check
  assert.strictEqual(r.selfCheck(id, 'the key is 0x' + 'ab'.repeat(32) + ' and chronos reads it').passed, false);
});

test('a rejected report goes back to work, and three rejections escalate to the owner', () => {
  const r = mk(); const id = 'HEX-17-CODE-AUDIT';
  r.assign(id, 'audit the tree', { by: 'genie' });
  for (let i = 0; i < 3; i++) {
    const rep = `attempt ${i}: chronos release-check names the failing step`;
    r.submit(id, rep, { selfCheck: r.selfCheck(id, rep) });
    const rej = r.reject(id, 'the evidence does not show the gate output', { by: 'genie' });
    assert.strictEqual(rej.attempts, i + 1);
    assert.strictEqual(rej.state, i < 2 ? 'active' : 'available');
  }
  assert.strictEqual(r.cell(id).escalated, true, 'the owner sees it after three');
});

test('one cell learns, every cell knows: a hash-chained shared store', () => {
  const r = mk();
  assert.strictEqual(r.learn({ cell: 'HEX-20-DEEDS', fact: 'the county recorder answers at the public search page', source: 'Drive dossier' }).ok, true);
  assert.strictEqual(r.learn({ cell: 'HEX-16-ERRORS', fact: 'a 429 on the second provider means the plan pace, not the node' }).ok, true);
  // the same lines, in the same order, whoever asks
  assert.deepStrictEqual(r.context(), r.context());
  assert.match(r.context().join('\n'), /county recorder/);
  assert.strictEqual(r.verify().ok, true);
  assert.strictEqual(r.summary().learned, 2);
  // a tampered fact breaks its own link: the store says so instead of returning it as truth
  const file = path.join(r.dataDir, 'genie', 'learned.jsonl');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const row = JSON.parse(lines[0]); row.fact = 'the county recorder never answers';
  lines[0] = JSON.stringify(row); fs.writeFileSync(file, lines.join('\n') + '\n');
  assert.strictEqual(r.verify().ok, false);
});

test('the team, department and specialist lists come from their own modules, never a copy', () => {
  const team = require('../lib/team.cjs');
  const company = require('../lib/company.cjs');
  const foresight = require('../lib/foresight.cjs');
  assert.deepStrictEqual(R.TEAM_AGENTS.map((a) => a.id), team.AGENTS.map((a) => 'team:' + a.id));
  assert.deepStrictEqual(R.TEAM_AGENTS.map((a) => a.purpose), team.AGENTS.map((a) => a.mandate));
  assert.deepStrictEqual(R.DEPARTMENT_AGENTS.map((a) => a.id), Object.keys(company.DEPARTMENTS).map((k) => 'dept:' + k));
  assert.deepStrictEqual(R.DEPARTMENT_AGENTS.map((a) => a.title), Object.values(company.DEPARTMENTS).map((d) => d.title));
  assert.deepStrictEqual(R.SPECIALIST_AGENTS.map((a) => a.id), foresight.SPECIALISTS.map((s) => 'specialist:' + s.id));
  for (const a of [...R.TEAM_AGENTS, ...R.DEPARTMENT_AGENTS]) {
    assert.ok(a.can.length, `${a.id} names what it can do, from its own triggers or logs`);
    assert.match(a.source, /^lib\/(team|company)\.cjs$/, `${a.id} says where it comes from`);
  }
});

test('assign names a target the same way kindOf does: a cell or an agent, never engine, specialty or crew', () => {
  const r = mk();
  for (const id of ['HEX-16-ERRORS', 'HEX-20-DEEDS', 'genie', 'engine:watchdog', 'team:sre', 'specialist:auditor', 'dept:risk']) {
    const a = r.assign(id, 'report the current state', { by: 'genie' });
    assert.strictEqual(a.ok, true, `${id} was assigned`);
    assert.strictEqual(a.kind, r.kindOf(id), `${id} reports the kind kindOf uses`);
    assert.ok(a.kind === 'cell' || a.kind === 'agent');
  }
});

test('every agent has its own idle → active → submitted → dormant life', () => {
  const r = mk(); const id = 'team:sre';
  assert.strictEqual(r.kindOf(id), 'agent');
  assert.strictEqual(r.entry(id).state, 'available');
  assert.match(r.entry(id).idleLabel, /available for a task/);
  assert.throws(() => r.assign(id, 'settle the stale scans', { by: 'team:data' }), /Genie alone/);
  assert.strictEqual(r.assign(id, 'settle the stale scans', { by: 'genie' }).state, 'active');
  assert.match(r.entry(id).idleLabel, /active — settle the stale scans/);
  const rep = 'sre: scan-now cleared the stale window; evidence chronos hive HEX-01-ENGINE';
  assert.strictEqual(r.submit(id, rep, { selfCheck: r.selfCheck(id, rep) }).state, 'submitted');
  assert.match(r.entry(id).idleLabel, /waiting for Genie/);
  assert.strictEqual(r.accept(id, 'verified by the next scan', { by: 'genie' }).state, 'dormant');
  assert.match(r.entry(id).idleLabel, /dormant — report accepted/);
  assert.strictEqual(r.summary().agentDormant, 1);
  // waking one agent returns it to its own idle and moves no cell
  assert.strictEqual(r.wake(id, { by: 'genie' }).state, 'available');
  assert.strictEqual(r.summary().agentActive, 0);
  assert.strictEqual(r.cell('HEX-01-ENGINE').state, 'reportReady');
  // locking parks all 28 agents at their idle too, not just the cells
  const locked = r.lockAll();
  assert.strictEqual(locked.agentsLocked, 28);
  assert.strictEqual(locked.locked, 20);
  assert.strictEqual(r.roster().every((a) => a.state === 'available'), true);
  // an agent that Genie has working is kept, like a cell
  r.assign('specialist:auditor', 'audit the seal', { by: 'genie' });
  assert.strictEqual(r.lockAll().agentsKept, 1);
  assert.strictEqual(r.entry('specialist:auditor').state, 'active');
});

test('prepare builds a standing report for every cell and locks the idle state without waking work in flight', () => {
  const r = mk();
  r.assign('HEX-05-EXECUTION', 'make the executor ready', { by: 'genie' });
  const p = r.prepare({ facts: {} });
  assert.strictEqual(p.prepared, 20);
  const five = r.cell('HEX-05-EXECUTION');
  assert.strictEqual(five.state, 'active', 'a cell with an objective is not parked');
  assert.strictEqual(five.objective, 'make the executor ready');
  const deeds = r.cell('HEX-20-DEEDS');
  assert.match(deeds.report.line, /not built/);
  const lock = r.lockAll();
  assert.strictEqual(lock.locked, 20);
  assert.strictEqual(lock.kept, 1, 'the active cell is kept');
  assert.strictEqual(r.cell('HEX-05-EXECUTION').state, 'active');
  // the render ends on the one rule: Genie alone delegates, and nothing sends
  assert.match(r.render({ facts: {} }).join('\n'), /Only Genie assigns/);
});

test('a report that opens with a cell id is still a report: one word is the target, the rest is the body', () => {
  const P = R.parseCellsArgs;
  // this was the failure: the body opened with HEX-, the target filter ran over every word, and submit then refused the
  // emptied text as “the cell’s own quality check did not pass”
  const argv = ['submit', 'HEX-17-CODE-AUDIT', 'HEX-17-CODE-AUDIT gate report for v2.9.62, chronos release-check --fresh exit 0'];
  const sub = P(argv);
  assert.strictEqual(sub.action, 'submit');
  assert.strictEqual(sub.id, 'HEX-17-CODE-AUDIT');
  const body = sub.text(1);
  assert.strictEqual(body, argv.slice(2).join(' '), 'every word of the body survives');
  // and the cell can actually hand it in
  const r = mk(); r.assign('HEX-17-CODE-AUDIT', 'audit the 2.9.62 tree', { by: 'genie' });
  const check = r.selfCheck('HEX-17-CODE-AUDIT', body);
  assert.strictEqual(check.passed, true, 'the report is long enough and names its evidence');
  assert.strictEqual(r.submit('HEX-17-CODE-AUDIT', body, { selfCheck: check }).state, 'submitted');
  // a body that names the overseer or another cell keeps those words too
  assert.strictEqual(P(['accept', 'HEX-17-CODE-AUDIT', 'genie verified the gate, team:sre agreed']).text(1), 'genie verified the gate, team:sre agreed');
  // the target is found once, after the action, and the body is what follows
  const a = P(['assign', 'HEX-16-ERRORS', 'clear the open 429 incidents']);
  assert.strictEqual(a.id, 'HEX-16-ERRORS');
  assert.strictEqual(a.text(1), 'clear the open 429 incidents');
  // no target at all is reported as none, never as an empty body
  assert.strictEqual(P(['submit', 'the gate passed']).id, null);
  // --from and --source values are neither the body nor the target
  const learn = P(['learn', 'a 429 is the plan pace', '--from', 'HEX-02-NODES', '--source', 'chronos nodes']);
  assert.strictEqual(learn.text(1), 'a 429 is the plan pace');
  assert.strictEqual(learn.opt('from'), 'HEX-02-NODES');
});
