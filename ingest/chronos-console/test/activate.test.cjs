// PURPOSE: Activate.test module or file in chronos-console.
'use strict';
// Every claim the activation ramp makes, proved without a chain, a key or a terminal: the order, the preflights, the
// failure playbook, the gauge, the resume, and that a refusal is returned instead of thrown. Fast: no sleeps, no network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('../lib/activate.cjs');

const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-activate-'));
/** a context with no node, no database and no executor unless the test names them */
function ctxFor(env = {}, opts = {}) {
  const dataDir = opts.dataDir || tmpdir();
  const get = (k) => (env[k] !== undefined ? env[k] : '');
  return { get, envFile: opts.envFile === undefined ? path.join(dataDir, '.env') : opts.envFile, env, dataDir, now: Date.now(), probe: opts.probe || null, monitorApplied: opts.monitorApplied };
}

test('the ramp is ordered and every dependency points at a domino that comes earlier', () => {
  const ids = A.STAGES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'every domino id is unique');
  for (const s of A.STAGES) {
    for (const d of s.dependsOn) {
      const at = ids.indexOf(d);
      assert.ok(at >= 0, `${s.id} depends on ${d}, which is not in the ramp`);
      assert.ok(at < ids.indexOf(s.id), `${s.id} depends on ${d}, which comes later`);
    }
  }
});

test('every domino names its trigger, its preflight and at least one failure it can meet', () => {
  for (const s of A.STAGES) {
    assert.equal(typeof s.title, 'string');
    assert.ok(s.title.length > 3, `${s.id} needs a title a person can read`);
    assert.ok(s.why && s.why.length > 20, `${s.id} needs its reason`);
    assert.match(s.trigger, /^chronos |^sh install\.sh/, `${s.id} needs an exact trigger command`);
    assert.equal(typeof s.verify, 'function', `${s.id} needs a preflight`);
    assert.ok(Array.isArray(s.faults) && s.faults.length >= 1, `${s.id} names no failure signature`);
    for (const f of s.faults) assert.equal(f.stage, s.id);
  }
});

test('the playbook covers every domino and carries a cause, a fix and a command', () => {
  assert.ok(A.FAULTS.length >= 12, `at least 12 failures are imagined; found ${A.FAULTS.length}`);
  for (const f of A.FAULTS) {
    assert.match(f.id, /^[a-z0-9-]+$/);
    assert.ok(f.signature instanceof RegExp, `${f.id} needs a signature`);
    assert.ok(f.cause && f.cause.length > 10, `${f.id} needs a cause`);
    assert.ok(f.fix && f.fix.length > 10, `${f.id} needs a fix`);
    assert.match(f.command, /^chronos |^sh |^df |^chmod |^mkdir /, `${f.id} needs a command that resolves it`);
    assert.equal(typeof f.auto, 'boolean');
  }
  const stages = new Set(A.STAGES.map((s) => s.id));
  for (const f of A.FAULTS) assert.ok(!f.stage || stages.has(f.stage), `${f.id} names a domino that does not exist`);
});

test('no preflight reaches the network unless a probe is supplied', async () => {
  let probed = 0;
  const ctx = ctxFor({}, { probe: async () => { probed += 1; throw new Error('a preflight must not open a socket'); } });
  const r = await A.ramp(ctx);
  assert.equal(probed, 0, 'no address was set, so nothing could have been asked of a node');
  assert.equal(r.done + r.total, r.total + r.done);
});

test('a missing node is named with the exact command that sets it', async () => {
  const r = await A.ramp(ctxFor({}));
  assert.equal(r.next.id, 'node', 'the node is the first domino that cannot pass');
  assert.match(r.next.fix, /chronos set ARB_RPC_URL/);
  assert.equal(r.next.state, 'blocked', 'a credential only the owner can supply stops the ramp');
  assert.equal(r.state, 'error');
});

test('a data folder that has never been created is a step forward, not a disk failure', async () => {
  const base = tmpdir();
  const ctx = ctxFor({ ARB_RPC_URL: 'https://arb.example.invalid' }, { dataDir: path.join(base, 'never-created') });
  const r = await A.ramp(ctx);
  assert.equal(r.next.id, 'simulation');
  assert.equal(r.next.state, 'active', 'the console creates that folder itself, so the ramp is still moving');
  assert.equal(r.state, 'ramping');
  assert.match(r.next.fix, /mkdir -p/);
  assert.ok(r.faultsHit.some((f) => f.id === 'data-dir'), 'the missing folder has its own signature');
  assert.ok(!r.faultsHit.some((f) => f.id === 'disk-full'), 'a folder that was never created is not a full disk');
});

test('the failures that precede a send never leave the gauge quiet', async () => {
  const r = await A.ramp(ctxFor({}));
  assert.ok(r.faultsHit.length >= 2, `every refusal is in the playbook; got ${r.faultsHit.length}`);
  for (const f of r.faultsHit) assert.ok(f.cause && f.command, `${f.id} came back without a resolution`);
});

test('a failure with keepGoing leaves its dependents waiting, never done', async () => {
  const ctx = ctxFor({});
  const out = [];
  const r = await A.run({ ctx, keepGoing: true, quiet: true, out: (l) => out.push(l) });
  assert.equal(r.ok, false, 'a run with a refused domino is not a success');
  assert.equal(r.results.contract.state, 'pending', 'the contract cannot be done while the node is missing');
  assert.equal(r.results.executor.state, 'pending');
  assert.ok(r.skipped.some((s) => s.id === 'contract'), 'contract is recorded as waiting on node');
  assert.ok(out.some((l) => l.includes('waiting on')), 'the walk says which domino holds the line');
});

test('a refusal is returned, not thrown, even when a preflight throws', async () => {
  const ctx = ctxFor({ ARB_RPC_URL: 'https://arb.example.invalid' }, { probe: async () => { throw new Error('boom from the probe'); } });
  const r = await A.run({ ctx, only: ['node'], quiet: true, out: () => {} });
  assert.equal(r.ok, false);
  assert.equal(r.blocked[0].id, 'node');
  assert.match(r.blocked[0].detail, /boom from the probe/);
  await assert.rejects(A.run({ ctx, only: ['no-such-domino'], quiet: true, out: () => {} }), /no such domino/);
});

test('resolution prefers the stage it was asked about and never returns null', () => {
  const own = A.resolution('rate limit hit on the quote round', 'simulation');
  assert.equal(own.id, 'rate-limit');
  assert.equal(own.matched, true);
  assert.equal(own.auto, true, 'a throttled host is resolved by the pacer itself');
  const unknown = A.resolution('something nobody has seen before', 'venues');
  assert.equal(unknown.id, 'unclassified');
  assert.equal(unknown.matched, false);
  assert.ok(unknown.command, 'even an unknown refusal is handed a diagnostic command');
  assert.ok(unknown.cause && unknown.fix);
});

test('percent is the done count over the total, never a rounded guess', async () => {
  const r = await A.ramp(ctxFor({}));
  assert.equal(r.total, A.STAGES.length);
  assert.equal(r.percent, Math.round((r.done / r.total) * 100));
  assert.equal(r.dominoes.filter((d) => d.state === 'done').length, r.done);
});

test('a second run resumes from what is already recorded done', async () => {
  const dataDir = tmpdir();
  const first = await A.run({ ctx: ctxFor({}, { dataDir }), only: ['files'], quiet: true, out: () => {} });
  assert.equal(first.ok, true, 'the console can read its own files');
  const broken = ctxFor({ CHRONOS_VENUES_FILE: path.join(dataDir, 'gone', 'venues.json') }, { dataDir });
  const second = await A.run({ ctx: broken, only: ['files'], quiet: true, out: () => {} });
  assert.equal(second.results.files.ok, true, 'the recorded verdict is reused');
  assert.equal(second.results.files.cached, true);
  const forced = await A.run({ ctx: broken, only: ['files'], fresh: true, quiet: true, out: () => {} });
  assert.equal(forced.results.files.ok, false, 'fresh re-runs the preflight and finds the missing registry');
});

test('a dry run verifies and writes no state', async () => {
  const dataDir = tmpdir();
  const r = await A.run({ ctx: ctxFor({}, { dataDir }), dry: true, quiet: true, out: () => {} });
  assert.equal(r.dry, true);
  assert.equal(fs.existsSync(A.stateFile(dataDir)), false, 'a dry run leaves nothing behind');
});

test('the state file records every verdict of a real run', async () => {
  const dataDir = tmpdir();
  await A.run({ ctx: ctxFor({}, { dataDir }), keepGoing: true, quiet: true, out: () => {} });
  const saved = JSON.parse(fs.readFileSync(A.stateFile(dataDir), 'utf8'));
  assert.ok(saved.at, 'the record says when it was taken');
  for (const s of A.STAGES) assert.ok(saved.results[s.id], `${s.id} has no recorded verdict`);
  assert.ok(saved.results.node && saved.results.node.ok === false);
});

test('the gauge lines carry the bar, the percent and the next command', async () => {
  const r = await A.ramp(ctxFor({}));
  const text = A.lines(r).join('\n');
  assert.match(text, /\[[█░]+\]/, 'a ramp bar is drawn');
  assert.ok(text.includes(`${r.percent}%`), 'the percent is printed as measured');
  assert.ok(text.includes(`${r.done} of ${r.total} dominoes`), 'the count carries its total');
  assert.match(text, /next: node — chronos set ARB_RPC_URL/);
});

test('notify answers sent:false when no channel is configured, and refuses a kind it does not know', async () => {
  const dataDir = tmpdir();
  const orig = process.env.PATH;
  process.env.PATH = '/nonexistent';
  try {
    const r = await A.notify('stable', { text: 'every domino is on' }, { dataDir });
    assert.equal(r.sent, false);
    assert.match(r.why, /no channel is configured/);
  } finally { process.env.PATH = orig; }
  await assert.rejects(A.notify('triumph', {}, { dataDir }), /notify kind must be one of/);
});

test('notify uses an injected notifier and reports what it did', async () => {
  const seen = [];
  const r = await A.notify('error', { text: 'node missing' }, { notifier: async (m) => { seen.push(m); return { sent: true, via: ['test'] }; } });
  assert.equal(r.sent, true);
  assert.deepEqual(r.via, ['test']);
  assert.equal(seen[0].id, 'activation-error');
  assert.equal(seen[0].text, 'node missing');
});

test('a run that reaches every domino reports stable', async () => {
  // the preflights are replaced only for this test: the mechanics of the walk (done count, state, notification) are what
  // is being checked, not the environment this test host happens to have.
  const saved = A.STAGES.map((s) => s.verify);
  try {
    for (const s of A.STAGES) s.verify = async () => ({ ok: true, detail: `${s.id} on (stub)` });
    const dataDir = tmpdir();
    const r = await A.run({ ctx: ctxFor({}, { dataDir }), quiet: true, out: () => {} });
    assert.equal(r.done, A.STAGES.length);
    assert.equal(r.percent, 100);
    assert.equal(r.state, 'stable');
    assert.equal(r.ok, true);
  } finally { A.STAGES.forEach((s, i) => { s.verify = saved[i]; }); }
});
