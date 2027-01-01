// PURPOSE: Loop.test module or file in chronos-console.
'use strict';
// The project loop, engine side (lib/loop.cjs, Agents.pollInstructions) and route side (the {loop:'event'} body of
// server/functions/ingest and the instructions/close ops of server/functions/decisions). Proven here: the loop's mode
// is the engine's and never live by default, one pass is one idempotency key, a failing writer never throws into the
// loop, a known instruction runs its allowlisted handler and is closed done, and an unknown one is closed refused with
// nothing run. The one stand-in is fakeSync: its real counterpart is the engine's signed sync client talking to your
// Supabase ingest and decisions functions (test/counterparts.json → device-service in chronos verify-real).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const LOOP = require('../lib/loop.cjs');
const { createBeat } = require('../lib/beat.cjs');
const { Agents } = require('../lib/agents.cjs');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'loop-'));

// Stand-in for lib/sync.cjs createSync (real: the signed client posting to your Supabase ingest and decisions functions).
// `answer(name, payload)` decides what each call returns or throws; every call is recorded.
function fakeSync(answer = async () => ({ ok: true })) {
  const s = { enabled: true, calls: [], rows: [], enqueue(t, r) { s.rows.push([t, r]); }, async call(name, payload) { s.calls.push([name, JSON.parse(JSON.stringify(payload))]); return answer(name, payload); } };
  return s;
}
const passRow = (pass, mode = 'SHADOW', extra = {}) => ({ service: 'chronos-engine@phone', ts: '2026-12-14T10:00:00.000Z', mode, version: '2.9.80', detail: { pass, lastBlock: 123, ...extra } });

test('the loop mode is the engine mode: only LIVE is live, everything else is shadow', () => {
  assert.strictEqual(LOOP.loopMode('LIVE'), 'live');
  assert.strictEqual(LOOP.loopMode('SHADOW'), 'shadow');
  for (const m of ['BOOT', 'unknown', undefined, null, '', 'live', 'Live', 'MOCK']) assert.strictEqual(LOOP.loopMode(m), 'shadow', `${m} must never read as live`);
  assert.strictEqual(LOOP.heartbeatEvent(passRow(3, 'LIVE'), 'r').mode, 'live');
  assert.strictEqual(LOOP.heartbeatEvent(passRow(3, 'SHADOW'), 'r').mode, 'shadow');
  assert.strictEqual(LOOP.heartbeatEvent(passRow(3, 'unknown'), 'r').mode, 'shadow');
  assert.strictEqual(LOOP.alertEvent({ id: 'x', title: 't', text: 'b', level: 'error' }, { mode: undefined }).mode, 'shadow');
  assert.strictEqual(LOOP.alertEvent({ id: 'x', title: 't', text: 'b', level: 'error' }, { mode: 'LIVE' }).mode, 'live');
});

test('one pass is one idempotency key; a boot row is a status event, never a heartbeat', () => {
  const a = LOOP.heartbeatEvent(passRow(7), 'run1'); const again = LOOP.heartbeatEvent(passRow(7), 'run1');
  assert.strictEqual(a.kind, 'heartbeat'); assert.strictEqual(a.subject, 'pass 7');
  assert.strictEqual(a.idempotency_key, again.idempotency_key, 'the same pass of the same run is stored once');
  assert.notStrictEqual(a.idempotency_key, LOOP.heartbeatEvent(passRow(8), 'run1').idempotency_key, 'each pass has its own key');
  assert.notStrictEqual(a.idempotency_key, LOOP.heartbeatEvent(passRow(7), 'run2').idempotency_key, 'a restarted run does not collide with the last one');
  assert.ok(a.idempotency_key.length >= 1 && a.idempotency_key.length <= 128);
  assert.deepStrictEqual(Object.keys(a).sort(), ['idempotency_key', 'kind', 'mode', 'payload', 'severity', 'subject'], 'a row never names its project');
  const boot = LOOP.heartbeatEvent({ service: 's', mode: 'BOOT', detail: { pass: 0, phase: 'seal', blocked: 'seal mismatch' } }, 'run1');
  assert.strictEqual(boot.kind, 'status', 'a boot is not a pass: the loop health must not read it as a running engine');
  assert.strictEqual(boot.mode, 'shadow'); assert.strictEqual(boot.severity, 'warn');
  assert.notStrictEqual(boot.idempotency_key, LOOP.heartbeatEvent({ service: 's', mode: 'BOOT', detail: { pass: 0, phase: 'boot' } }, 'run1').idempotency_key, 'each boot phase is its own event');
  const al = LOOP.alertEvent({ id: 'p:x', title: 'Chronos problem', text: 'feed down', level: 'error' }, { mode: 'SHADOW', now: 1 });
  assert.strictEqual(al.kind, 'alert'); assert.strictEqual(al.severity, 'error');
  assert.strictEqual(al.idempotency_key, LOOP.alertEvent({ id: 'p:x', title: 'Chronos problem', text: 'feed down', level: 'error' }, { mode: 'SHADOW', now: 1 }).idempotency_key);
  assert.notStrictEqual(al.idempotency_key, LOOP.alertEvent({ id: 'p:x', title: 'Chronos problem', text: 'feed down', level: 'error' }, { mode: 'SHADOW', now: 2 }).idempotency_key);
});

test('the mirror sends through the signed sync client as {loop:"event", rows} on the ingest route', async () => {
  const sync = fakeSync(async (name, p) => ({ ok: true, results: p.rows.map(() => ({ ok: true, id: 1, duplicate: false })) }));
  const m = LOOP.createLoopMirror({ sync, service: 'chronos-engine@phone', mode: () => 'SHADOW' });
  const r = await m.heartbeat(passRow(1));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(sync.calls.length, 1);
  const [name, body] = sync.calls[0];
  assert.strictEqual(name, 'ingest'); assert.strictEqual(body.loop, 'event');
  assert.strictEqual(body.rows.length, 1); assert.strictEqual(body.rows[0].kind, 'heartbeat'); assert.strictEqual(body.rows[0].mode, 'shadow');
  assert.ok(!('project' in body.rows[0]), 'the engine never names the project; the route fixes it');
  await m.alert({ id: 'a', title: 'Chronos problem', text: 'x', level: 'warn' });
  assert.strictEqual(sync.calls[1][1].rows[0].kind, 'alert'); assert.strictEqual(sync.calls[1][1].rows[0].severity, 'warn');
  assert.deepStrictEqual(m.status(), { held: 0, sent: 2, refused: 0, lastErr: null, paused: 0, pausedUntil: null });
});

test('a failing writer never throws: the rows wait (at most 100) and go out with the next push', async () => {
  let down = true;
  const sync = fakeSync(async (name, p) => { if (down) throw new Error('fetch failed'); return { ok: true, results: p.rows.map(() => ({ ok: true })) }; });
  const logs = []; const m = LOOP.createLoopMirror({ sync, service: 's', log: (l) => logs.push(l) });
  const r1 = await m.heartbeat(passRow(1));
  assert.strictEqual(r1.ok, false); assert.match(r1.why, /fetch failed/);
  for (let i = 2; i <= 150; i++) await m.heartbeat(passRow(i));
  assert.strictEqual(m.status().held, LOOP.MAX_ROWS, 'memory is bounded');
  down = false;
  await m.heartbeat(passRow(151));
  const last = sync.calls[sync.calls.length - 1][1].rows;
  assert.ok(last.length <= LOOP.MAX_ROWS);
  assert.strictEqual(m.status().held, 0, 'everything held went out');
  assert.strictEqual(last[last.length - 1].subject, 'pass 151');
  // a writer that throws before it returns a promise, a sync that is off, and no sync at all: each resolves
  const boom = LOOP.createLoopMirror({ sync: { enabled: true, call() { throw new Error('sync broke'); } } });
  assert.strictEqual((await boom.heartbeat(passRow(1))).ok, false);
  assert.strictEqual((await LOOP.createLoopMirror({ sync: { enabled: false, call: async () => ({}) } }).alert({ id: 'x' })).ok, false);
  assert.strictEqual((await LOOP.createLoopMirror({ sync: null }).heartbeat(null)).ok, false);
});

test('a refused request or row is dropped and named, never retried forever', async () => {
  const logs = [];
  const sync = fakeSync(async () => { throw new Error('HTTP 400 rows 1..100'); });
  const m = LOOP.createLoopMirror({ sync, log: (l) => logs.push(l) });
  await m.heartbeat(passRow(1));
  assert.strictEqual(m.status().held, 0); assert.strictEqual(m.status().refused, 1);
  assert.ok(logs.some((l) => /refused by the ingest route/.test(l)));
  const sync2 = fakeSync(async () => ({ ok: true, results: [{ ok: false, code: 'kind_not_allowed' }] }));
  const m2 = LOOP.createLoopMirror({ sync: sync2, log: (l) => logs.push(l) });
  await m2.heartbeat(passRow(2));
  assert.strictEqual(m2.status().refused, 1); assert.ok(logs.some((l) => /kind_not_allowed/.test(l)));
});

test('the heartbeat writer hands every row to the mirror, and a mirror that throws or rejects changes nothing', async () => {
  const seen = [];
  const answer = async (mirror) => createBeat({ get: () => undefined, service: 'chronos-engine@phone', version: '1', mirror }).write({ pass: 4, mode: 'SHADOW', lastBlock: 9 });
  const plain = await answer(null);
  assert.deepStrictEqual(await answer((row) => { seen.push(row); }), plain);
  assert.strictEqual(seen.length, 1); assert.strictEqual(seen[0].detail.pass, 4); assert.strictEqual(seen[0].mode, 'SHADOW');
  assert.deepStrictEqual(await answer(() => { throw new Error('mirror broke'); }), plain);
  assert.deepStrictEqual(await answer(async () => { throw new Error('mirror rejected'); }), plain);
  // end to end: the engine's beat with the real mirror over a failing sync still answers as without it
  const m = LOOP.createLoopMirror({ sync: fakeSync(async () => { throw new Error('offline'); }) });
  assert.deepStrictEqual(await answer(m.heartbeat), plain);
});

test('only alerts the notifier really sent are mirrored, and the notifier answer is unchanged', async () => {
  const pushed = [];
  const notifier = { send: async (n) => (n.id === 'repeat' ? { skipped: 'repeat' } : { via: ['termux'] }) };
  LOOP.mirrorAlerts(notifier, { alert: (n) => { pushed.push(n.id); throw new Error('mirror broke'); } });
  assert.deepStrictEqual(await notifier.send({ id: 'p:1', title: 't', text: 'x' }), { via: ['termux'] });
  assert.deepStrictEqual(await notifier.send({ id: 'repeat', title: 't', text: 'x' }), { skipped: 'repeat' });
  assert.deepStrictEqual(pushed, ['p:1']);
});

// ── instructions ─────────────────────────────────────────────────────────────────────────────────────────────────
function instructionSetup(instructions, { closeFails = false } = {}) {
  const dir = tmp(); let t = Date.parse('2026-12-14T12:00:00Z');
  const closes = []; let failClose = closeFails;
  const sync = fakeSync(async (name, p) => {
    if (name !== 'decisions') throw new Error('unexpected route ' + name);
    if (p.op === 'instructions') return { ok: true, instructions };
    if (p.op === 'close') { if (failClose) throw new Error('HTTP 503'); closes.push(p); return { ok: true, id: p.id, status: p.status }; }
    throw new Error('unexpected op ' + p.op);
  });
  const a = new Agents({ dataDir: dir, envFile: null, sync, now: () => t });
  const ran = [];
  const act = async (name) => { ran.push(name); if (name === 'reinit') throw new Error('no node reachable'); return 'feeds reconnected'; };
  return { a, sync, closes, ran, act, dir, tick: (ms) => { t += ms; }, heal: () => { failClose = false; } };
}
const ACTIONS = ['restart-feed', 'reinit', 'scan-now'];

test('a known instruction runs its allowlisted handler and is closed done with a short result', async () => {
  const s = instructionSetup([{ id: 11, action: 'restart_feed', reason: 'feed silent', payload: {}, created_at: '2026-12-14T11:59:00Z' }]);
  const done = await s.a.pollInstructions({ act: s.act, actions: ACTIONS });
  assert.deepStrictEqual(s.ran, ['restart-feed']);
  assert.strictEqual(s.closes.length, 1);
  assert.deepStrictEqual(s.closes[0], { op: 'close', id: 11, status: 'done', result: { handler: 'restart-feed', outcome: 'feeds reconnected' } });
  assert.strictEqual(done[0].status, 'done');
  const ev = fs.readFileSync(path.join(s.dir, 'agents', 'events.jsonl'), 'utf8');
  assert.match(ev, /instruction 11 restart_feed: done/);
});

test('an unknown instruction is closed refused and nothing is executed', async () => {
  const s = instructionSetup([
    { id: 21, action: 'drain_wallet', payload: { to: '0x0' } },
    { id: 22, action: 'restart_engine' }, // the daemon's handler exists but is not on the list the loop may run
    { id: 23, action: 'Restart_Feed' }, { id: 24, action: '../restart-feed' }, { id: 25 },
  ]);
  const done = await s.a.pollInstructions({ act: s.act, actions: ACTIONS });
  assert.deepStrictEqual(s.ran, [], 'nothing ran');
  assert.deepStrictEqual(s.closes.map((c) => [c.id, c.status, c.result.why]), [21, 22, 23, 24, 25].map((id) => [id, 'refused', 'no handler for this action']));
  assert.strictEqual(done.length, 5);
  // with no handler at all, even a known name is refused
  const s2 = instructionSetup([{ id: 31, action: 'restart_feed' }]);
  await s2.a.pollInstructions({ act: null, actions: ACTIONS });
  assert.deepStrictEqual(s2.closes.map((c) => c.status), ['refused']);
});

test('a handler that fails is closed refused with its error; a close that fails is retried without running again', async () => {
  const s = instructionSetup([{ id: 41, action: 'reinit' }]);
  await s.a.pollInstructions({ act: s.act, actions: ACTIONS });
  assert.deepStrictEqual(s.closes[0].result, { why: 'the handler failed', handler: 'reinit', error: 'no node reachable' });
  assert.strictEqual(s.closes[0].status, 'refused');
  const r = instructionSetup([{ id: 51, action: 'scan_now' }], { closeFails: true });
  assert.deepStrictEqual(await r.a.pollInstructions({ act: r.act, actions: ACTIONS }), [], 'not closed yet');
  assert.deepStrictEqual(r.ran, ['scan-now']);
  assert.deepStrictEqual(await r.a.pollInstructions({ act: r.act, actions: ACTIONS }), [], 'polled at most once a minute');
  r.heal(); r.tick(61000);
  const done = await r.a.pollInstructions({ act: r.act, actions: ACTIONS });
  assert.deepStrictEqual(r.ran, ['scan-now'], 'the handler ran once');
  assert.deepStrictEqual(done.map((d) => [d.id, d.status]), [[51, 'done']]);
  // an engine without the signed route asks nothing
  const off = new Agents({ dataDir: tmp(), envFile: null, sync: { enabled: false, call: async () => { throw new Error('must not be called'); } } });
  assert.deepStrictEqual(await off.pollInstructions({ act: s.act, actions: ACTIONS }), []);
  // the cloud not answering is logged, never thrown
  const logs = []; const down = new Agents({ dataDir: tmp(), envFile: null, log: (l) => logs.push(l), sync: fakeSync(async () => { throw new Error('HTTP 500'); }) });
  assert.deepStrictEqual(await down.pollInstructions({ act: s.act, actions: ACTIONS }), []);
  assert.ok(logs.some((l) => /instructions unavailable/.test(l)));
});

// ── the routes ───────────────────────────────────────────────────────────────────────────────────────────────────
function routePart(file, from, to, names) {
  const src = read(file);
  const start = src.indexOf(from); const end = src.indexOf('\n}\n', src.indexOf(to)) + 3;
  assert.ok(start > 0 && end > start, `${file} defines ${names.join(', ')}`);
  // the route's own lines, with the TypeScript types stripped by Node, loaded as a module: the same text Deno runs
  const js = require('module').stripTypeScriptTypes(src.slice(start, end));
  const out = path.join(tmp(), `${path.basename(path.dirname(file))}-part.cjs`);
  fs.writeFileSync(out, `'use strict';\n${js}\nmodule.exports = { ${names.join(', ')} };\n`);
  return require(out);
}
const loopValidator = () => routePart('server/functions/ingest/index.ts', 'const LOOP_KIND =', 'function loopRowProblem', ['loopRowProblem', 'LOOP_KIND']);

test('the ingest route checks each loop row field by field; which kinds a project may write is the door\'s check', () => {
  const { loopRowProblem: p, LOOP_KIND } = loopValidator();
  // every kind any project may write has the shape the route takes, so the door, not the route, decides by project
  const sql = read('server/migrations/2026-12-14-project-loop.sql');
  const kinds = [...sql.matchAll(/array\[([^\]]+)\]/g)].flatMap((m) => m[1].split(',').map((x) => x.trim().replace(/'/g, '')));
  assert.ok(kinds.length > 20 && kinds.includes('liquidation_sent') && kinds.includes('heartbeat'));
  for (const k of kinds) assert.ok(LOOP_KIND.test(k), k);
  const ok = { kind: 'heartbeat', severity: 'info', mode: 'shadow', subject: 'pass 1', payload: { pass: 1 }, idempotency_key: 'hb:x:1' };
  assert.strictEqual(p(ok), null);
  assert.strictEqual(p({ kind: 'alert', mode: 'live' }), null, 'severity, subject and payload are optional');
  assert.strictEqual(p({ ...ok, kind: 'liquidation_sent' }), null, 'a keeper kind passes the route; the door checks it against the device project');
  assert.strictEqual(p(LOOP.heartbeatEvent(passRow(1), 'r')), null, 'what the engine sends is accepted');
  assert.strictEqual(p(LOOP.alertEvent({ id: 'a', title: 't', text: 'x', level: 'error' }, { mode: 'LIVE' })), null);
  const bad = [
    [null, /object/], [[ok], /object/], [{ ...ok, kind: 'Heartbeat' }, /kind/], [{ ...ok, kind: undefined }, /kind/], [{ ...ok, kind: 'x' }, /kind/], [{ ...ok, kind: 'a'.repeat(49) }, /kind/], [{ ...ok, kind: 'drop table' }, /kind/],
    [{ ...ok, severity: 'critical' }, /severity/], [{ ...ok, mode: undefined }, /mode/], [{ ...ok, mode: 'LIVE' }, /mode/],
    [{ ...ok, subject: 'x'.repeat(201) }, /subject/], [{ ...ok, subject: 5 }, /subject/],
    [{ ...ok, payload: [] }, /payload/], [{ ...ok, payload: null }, /payload/], [{ ...ok, payload: 'x' }, /payload/], [{ ...ok, payload: { x: 'y'.repeat(8001) } }, /payload/],
    [{ ...ok, correlation_id: 'not-a-uuid' }, /correlation_id/], [{ ...ok, idempotency_key: '' }, /idempotency_key/], [{ ...ok, idempotency_key: 'k'.repeat(129) }, /idempotency_key/],
  ];
  for (const [row, why] of bad) assert.match(String(p(row)), why, JSON.stringify(row).slice(0, 80));
  assert.strictEqual(p({ ...ok, subject: 'x'.repeat(200), correlation_id: '123e4567-e89b-12d3-a456-426614174000' }), null);
});

// Stand-in for the service-role Supabase client (real: supabase-js against your project, where
// tooling/test/project-loop-steps.pg.test.mjs runs the same devices.project column and doors on a real Postgres).
function fakeDb(answer) { return { from: (t) => ({ select: (c) => ({ eq: (k, v) => ({ maybeSingle: async () => answer(t, c, k, v) }) }) }) }; }

test('both routes take the project from the signing device row, never from the body', async () => {
  for (const file of ['server/functions/ingest/index.ts', 'server/functions/decisions/index.ts']) {
    const { loopProjectOf } = routePart(file, 'async function loopProjectOf', 'async function loopProjectOf', ['loopProjectOf']);
    const asked = [];
    const db = fakeDb((t, c, k, v) => { asked.push([t, c, k, v]); return { data: { project: 'keeper' }, error: null }; });
    assert.deepStrictEqual(await loopProjectOf(db, 'dev-1'), { project: 'keeper' }, file);
    assert.deepStrictEqual(asked, [['devices', 'project', 'id', 'dev-1']], 'read by the device id the signature proved');
    // before 2026-12-15-loop-devices.sql there is no column: every device is chronos, as it was
    assert.deepStrictEqual(await loopProjectOf(fakeDb(() => ({ data: null, error: { message: 'column devices.project does not exist' } })), 'd'), { project: 'chronos' });
    // any other failure is an error, never a guess
    assert.match((await loopProjectOf(fakeDb(() => ({ data: null, error: { message: 'connection refused' } })), 'd')).error, /connection refused/);
    assert.match((await loopProjectOf(fakeDb(() => ({ data: null, error: null })), 'd')).error, /no project/);
  }
  const ing = read('server/functions/ingest/index.ts'); const dec = read('server/functions/decisions/index.ts');
  assert.match(ing, /const lp = await loopProjectOf\(db, a\.device\);\n\s+if \('error' in lp\) return out\(503,/);
  assert.match(ing, /db\.rpc\('loop_event_write', \{\n\s+p_project: lp\.project,/);
  assert.match(ing, /body\.rows\.length === 0 \|\| body\.rows\.length > 100\) return out\(400, \{ error: 'rows 1\.\.100' \}\)/);
  assert.match(ing, /p_payload: \{ \.\.\.payload, device: a\.device \}/, 'the device is the signer, never what the row claims');
  assert.match(ing, /const payload = row\.payload && [^\n]*row\.payload as DbRow : \{\}/, 'the payload comes from the signed row, with the device overwritten');
  assert.doesNotMatch(ing + dec, /(body|b|r)\.project\b|project_of_device|LOOP_PROJECT/, 'no route reads a project from the body');
  assert.match(dec, /from\('project_instructions'\)\.select\('id,action,reason,payload,created_at'\)\.eq\('to_project', loopProject\)\.eq\('status', 'open'\)[^\n]*\.limit\(20\)/);
  assert.match(dec, /db\.rpc\('loop_instruction_close', \{ p_id: b\.id, p_project: loopProject, p_status: b\.status, p_result: result \}\)/);
  assert.match(dec, /if \(b\.status !== 'done' && b\.status !== 'refused'\)/);
  // the doors exist with the arguments the routes pass
  const sql = read('server/migrations/2026-12-14-project-loop.sql');
  for (const a of ['p_project', 'p_kind', 'p_severity', 'p_mode', 'p_subject', 'p_payload', 'p_correlation_id', 'p_idempotency_key']) assert.match(sql.match(/function public\.loop_event_write\(([\s\S]*?)\) returns/)[1], new RegExp(a));
  for (const a of ['p_id', 'p_project', 'p_status', 'p_result']) assert.match(sql.match(/function public\.loop_instruction_close\(([^)]*)\)/)[1], new RegExp(a));
  // the column the routes read
  assert.match(read('server/migrations/2026-12-15-loop-devices.sql'), /alter table public\.devices add column if not exists project text not null default 'chronos'\n\s+references public\.loop_projects \(project\);/);
  // the auth helpers are untouched: the project lookup lives in the two loop routes only
  for (const f of ['alerts', 'insights', 'vault', 'decisions']) assert.strictEqual(read(`server/functions/${f}/auth.ts`), read('server/functions/ingest/auth.ts'));
});

test('the daemon mirrors through the one signed client and answers instructions only with its allowlisted handlers', () => {
  const d = read('lib/daemon.cjs');
  assert.match(d, /createLoopMirror\(\{ sync, /, 'the mirror reuses the engine sync client (same device key)');
  assert.match(d, /createBeat\(\{[^\n]*mirror: projectLoop\.heartbeat \}\)/);
  assert.match(d, /mirrorAlerts\(notifier, projectLoop\)/);
  assert.match(d, /pollInstructions\(\{ act: doAction, actions: TEAM_ACTIONS, me: 'chronos-engine@' \+ DV\.engineName\(\) \}\)/);
  const list = d.match(/const TEAM_ACTIONS = \[([^\]]+)\]/)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.ok(list.includes('restart-feed'));
  for (const a of list) assert.match(d, new RegExp(`case '${a}':`), `${a} has a handler in doAction`);
  assert.ok(!list.includes('restart-engine') && !list.includes('prune-logs'), 'the loop cannot restart the engine or rotate logs');
});

test('before the loop functions are deployed: the mirror says so once, pauses an hour, and the engine carries on', async () => {
  // what an ingest function deployed before the loop answers to {loop:'event'} (server/functions/ingest: body.table undefined)
  let t = Date.parse('2026-12-14T12:00:00Z'); const lines = [];
  const sync = fakeSync(async () => { throw new Error('HTTP 400 unknown table'); });
  const m = LOOP.createLoopMirror({ sync, log: (l) => lines.push(l), service: 'chronos-engine@phone', now: () => t });
  const r1 = await m.heartbeat(passRow(1));
  assert.strictEqual(r1.ok, false, 'resolves, never throws');
  for (let p = 2; p <= 12; p++) { t += 300000; const r = await m.heartbeat(passRow(p)); assert.strictEqual(r.ok, false); }
  assert.strictEqual(sync.calls.length, 1, 'one request, then the hour-long pause');
  assert.strictEqual(lines.length, 1, 'said once, not once per heartbeat');
  assert.match(lines[0], /deploy server\/functions\/ingest/);
  t += 3600000;
  await m.heartbeat(passRow(13));
  assert.strictEqual(sync.calls.length, 2, 'it tries again after the hour');
  assert.strictEqual(lines.length, 1, 'and still does not repeat itself');
});

test('before the loop functions are deployed: instructions are asked for once an hour, with one line naming the fix', async () => {
  // what a decisions function deployed before the loop answers to {op:'instructions'}
  const dir = tmp(); let t = Date.parse('2026-12-14T12:00:00Z'); const lines = [];
  const sync = fakeSync(async () => { throw new Error('HTTP 400 op must be list or ack'); });
  const a = new Agents({ dataDir: dir, envFile: null, sync, now: () => t, log: (l) => lines.push(l) });
  const ran = []; const act = async (n) => { ran.push(n); return 'ok'; };
  for (let i = 0; i < 30; i++) { assert.deepStrictEqual(await a.pollInstructions({ act, actions: ACTIONS }), []); t += 60000; }
  assert.strictEqual(sync.calls.length, 1, 'one ask in 30 minutes, not one a minute');
  assert.deepStrictEqual(ran, [], 'nothing runs');
  assert.strictEqual(lines.filter((l) => /decisions function does not know the loop yet/.test(l)).length, 1);
  t += 3600000;
  await a.pollInstructions({ act, actions: ACTIONS });
  assert.strictEqual(sync.calls.length, 2, 'asked again after the hour');
  assert.strictEqual(lines.filter((l) => /decisions function does not know the loop yet/.test(l)).length, 1, 'and said only once');
});

// ── step 3: the loop on a timer asks a quiet engine to restart ─────────────────────────────────────────────────────
test('restart maps onto the allowlisted reinit and restart-feed, in order, and is done when one of them answered', async () => {
  const { LOOP_ALIASES } = require('../lib/agents.cjs');
  assert.deepStrictEqual([...LOOP_ALIASES.restart], ['reinit', 'restart-feed']);
  const daemonActions = read('lib/daemon.cjs').match(/const TEAM_ACTIONS = \[([^\]]+)\]/)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
  for (const [alias, names] of Object.entries(LOOP_ALIASES)) for (const n of names) assert.ok(daemonActions.includes(n), `${alias} → ${n} is a handler the daemon already allowlists`);
  for (const n of Object.values(LOOP_ALIASES).flat()) assert.ok(!/send|sign|payout|deploy|approve|withdraw|restart-engine|shadow-only/.test(n), `${n} reaches no money path`);
  // the setup's reinit throws (no node reachable); restart-feed answers: done, and both outcomes are kept
  const s = instructionSetup([{ id: 41, action: 'restart', reason: 'no heartbeat for 1200 s', payload: { standby: 'chronos-engine@phone-a' } }]);
  const done = await s.a.pollInstructions({ act: s.act, actions: ACTIONS, me: 'chronos-engine@phone-a' });
  assert.deepStrictEqual(s.ran, ['reinit', 'restart-feed']);
  assert.strictEqual(done[0].status, 'done');
  assert.strictEqual(s.closes[0].result.handler, 'reinit+restart-feed');
  assert.match(s.closes[0].result.outcome, /^restart-feed: feeds reconnected$/);
  assert.deepStrictEqual(s.closes[0].result.handlers, [{ handler: 'reinit', error: 'no node reachable' }, { handler: 'restart-feed', outcome: 'feeds reconnected' }]);
  assert.deepStrictEqual([s.closes[0].result.standby, s.closes[0].result.by, s.closes[0].result.isNamedStandby], ['chronos-engine@phone-a', 'chronos-engine@phone-a', true]);
});

test('restart: every handler failing closes it refused; none allowlisted closes it refused with nothing run', async () => {
  const s = instructionSetup([{ id: 42, action: 'restart', payload: { standby: 'chronos-engine@phone-a' } }]);
  const fail = async (n) => { s.ran.push(n); throw new Error(`${n} failed`); };
  await s.a.pollInstructions({ act: fail, actions: ACTIONS, me: 'chronos-engine@laptop' });
  assert.strictEqual(s.closes[0].status, 'refused');
  assert.strictEqual(s.closes[0].result.why, 'the handler failed');
  assert.strictEqual(s.closes[0].result.isNamedStandby, false, 'another device answered: the result says so');
  const n = instructionSetup([{ id: 43, action: 'restart' }]);
  await n.a.pollInstructions({ act: n.act, actions: ['scan-now'] });
  assert.deepStrictEqual(n.ran, []);
  assert.deepStrictEqual(n.closes[0], { op: 'close', id: 43, status: 'refused', result: { why: 'no handler for this action' } });
  // an alias name is never looked up on the prototype
  const p = instructionSetup([{ id: 44, action: 'constructor' }, { id: 45, action: 'to_string' }]);
  await p.a.pollInstructions({ act: p.act, actions: ACTIONS });
  assert.deepStrictEqual(p.ran, []);
});

test('the heartbeat carries the device role, so the loop can name the standby; the daemon writes it', () => {
  const ev = LOOP.heartbeatEvent(passRow(5, 'SHADOW', { role: 'standby', acting: 'primary' }), 'r');
  assert.deepStrictEqual([ev.payload.role, ev.payload.acting], ['standby', 'primary']);
  const odd = LOOP.heartbeatEvent(passRow(6, 'SHADOW', { role: 'boss', acting: 1 }), 'r');
  assert.ok(!('role' in odd.payload) && !('acting' in odd.payload), 'only the two known roles are carried');
  const { portalDetail } = require('../lib/daemon.cjs');
  assert.deepStrictEqual((({ role, acting }) => ({ role, acting }))(portalDetail({ role: 'standby', acting: 'standby' }, tmp())), { role: 'standby', acting: 'standby' });
  assert.deepStrictEqual((({ role, acting }) => ({ role, acting }))(portalDetail({}, tmp())), { role: 'primary', acting: 'primary' }, 'no role file is a primary (lib/roles.cjs read)');
  assert.match(read('lib/daemon.cjs'), /detail: \{ boot: true, phase, pid: process\.pid, role: S\.role === 'standby' \? 'standby' : 'primary', acting: S\.acting === 'standby' \? 'standby' : 'primary'/);
});

test('the timer (2026-12-15-loop-feedback.sql) asks for restart, investigate and escalate, and names no money table', () => {
  const sql = read('server/migrations/2026-12-15-loop-feedback.sql');
  for (const a of ["'restart'", "'investigate'", "'escalate'"]) assert.ok(sql.includes(a), a);
  assert.match(sql, /cron\.schedule\('chronos-loop-feedback', '\*\/5 \* \* \* \*', 'select public\.loop_feedback\(\)'\)/);
  assert.match(sql, /public\.loop_instruction_write\(/, 'every instruction goes through the door');
  assert.match(sql, /insert into public\.reports \(day, kind, title, body, critical\)/, 'the email goes the way every Chronos email goes');
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /\b(executions|payouts|fee_ledger|chain_trade_intents|council_votes|approvals|net\.http_post)\b/);
});

// ── step 4: the income ledger ────────────────────────────────────────────────────────────────────────────────────
test('the income ledger books only a confirmed fill, live only, 30 % to the tax reserve, and says so on the loop', () => {
  const sql = read('server/migrations/2026-12-15-income-ledger.sql');
  const code = sql.replace(/--[^\n]*/g, '');
  assert.match(code, /if x\.status <> 'success' or x\.receipt_block is null then/, 'only a receipt-confirmed execution');
  assert.match(code, /if x\.net_usd is null then return/, 'never a figure without the realized net_usd');
  assert.match(code, /'chronos', 'execution', lower\(x\.tx_hash\), 'live', 'USD'/, 'an on-chain execution is live, in US dollars');
  assert.match(code, /p_tax_rate_bps integer default 3000/, 'policy T1: 30 %');
  assert.match(code, /from public\.income_ledger where mode = 'live'/, 'the totals count live only');
  assert.match(code, /loop_event_write\('chronos', 'income_recorded', 'info', 'live'/);
  assert.match(code, /'income:' \|\| lower\(x\.tx_hash\)/, 'one event per transaction');
  assert.match(code, /constraint income_ledger_once unique \(source, source_ref\)/);
  assert.doesNotMatch(code, /\b(shadow_runs|opportunities|route_stats)\b/, 'a quote or a shadow run never reaches the ledger');
  // the split matches lib/payout.cjs split(): rounded up, so the reserve is never short
  assert.match(read('lib/payout.cjs'), /\(net8 \* BigInt\(taxBps\) \+ 9999n\) \/ 10000n/);
  assert.match(code, /ceil\(v_amount \* p_tax_rate_bps \/ 10000\.0 \* 1000000\) \/ 1000000/);
});

// ── step 9: new projects join ────────────────────────────────────────────────────────────────────────────────────
test('cascade joins through the same door any new project uses, never overwriting a project that exists', () => {
  const sql = read('server/migrations/2026-12-15-loop-join.sql');
  assert.match(sql, /r := public\.loop_project_join\('cascade', 'Cascade parcel leads[^']*',\n\s+array\['heartbeat', 'lead_batch', 'parcel_match', 'defect_found', 'alert', 'status'\], null, 24\);/);
  assert.match(sql, /return jsonb_build_object\('ok', false, 'code', 'exists'/, 'a join never overwrites');
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /on conflict \(project\) do update|update public\.loop_projects/);
  // the IngestionWorker in this repository is a frozen history snapshot, not code that runs: it is not wired, and the docs say so
  assert.match(read('docs/API.md'), /Its IngestionWorker is not in this repository/);
  assert.ok(fs.existsSync(path.join(ROOT, '..', '..', 'history', 'hydra-termux', 'versions', 'v2.0.0-2026-10-23-vault', 'arbitrage_engine', 'workers', 'ingestion_worker.py')));
});
