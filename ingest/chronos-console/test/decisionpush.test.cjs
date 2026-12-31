// PURPOSE: Decisionpush.test module or file in chronos-console.
'use strict';
// Your decisions reach the engine by a push, not a 30 s poll. A message on Supabase Realtime topic chronos-decisions
// (sent by the approvals trigger, server/migrations/2026-12-14-supabase-triggers.sql) makes the engine read the signed
// decisions function at once; every (re)join of the topic reads once more (a push missed while the socket was down is
// caught); the engine's own read is the fallback, every CHRONOS_DECISIONS_POLL_SEC (300 s) while a proposal waits.
// A decision is a record (R2): each ref is acted on once, even after a crash mid-apply or a lost ack.
// Fakes: fakeDecisionsSync (the signed decisions function) and fakeDecisionSocket (the Realtime socket).
// Real counterpart, in this file: the real lib/relay.cjs Listener over the platform WebSocket to a local server that
// speaks the Supabase Realtime (Phoenix) protocol, and the real lib/sync.cjs call over the real fetch to a local
// decisions function that checks the device signature as the deployed one does; every request counted by the real
// call meter. Live: relay-realtime (chronos verify-real) joins your project's Realtime.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Agents, decisionsPollMs, PUSH_GAP_MS } = require('../lib/agents.cjs');
const RL = require('../lib/relay.cjs');
const CM = require('../lib/callmeter.cjs');
const SYNC = require('../lib/sync.cjs');
const { readExecPolicy } = require('../lib/execpolicy.cjs');
const MODE = require('../lib/mode.cjs');
const { bounded } = require('./bounded.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'decpush-'));
const today = (sent, reverted) => ({ day: MODE.utcDay(Date.now()), sent, reverted, netUsd: 0, gasUsd: 0, lossGasUsd: 0, consecutiveReverts: 0 });
// the policy these tests start from is the .env they write (EXEC_TIP_SHARE_BPS=5000), not the shipped default, so a
// change of default (5000 -> 1000 in 2.11.1) does not turn every proposal into 'you changed it meanwhile'
const { policy: POLICY } = readExecPolicy((k) => ({ EXEC_TIP_SHARE_BPS: '5000' })[k]);
const FN = 'https://abcdefghijklmnop.supabase.co/functions/v1/decisions';

function fakeDecisionsSync(meter) {
  const s = { enabled: true, rows: [], calls: [], decisions: [], failAck: 0,
    enqueue(t, r) { s.rows.push([t, r]); },
    async call(name, payload) {
      if (meter) meter.count(FN, { kind: 'fetch' });
      s.calls.push([name, payload.op, payload.ref || null]);
      if (payload.op === 'list') return { ok: true, decisions: s.decisions.filter((d) => !d.applied) };
      if (payload.op === 'ack') { if (s.failAck > 0) { s.failAck--; throw new Error('HTTP 503'); } const d = s.decisions.find((x) => x.ref === payload.ref); if (d) d.applied = payload.result; return { ok: true }; }
      return {};
    } };
  return s;
}
function setup({ pollMs, meter = null, dir = tmp() } = {}) {
  const envFile = path.join(dir, '.env'); if (!fs.existsSync(envFile)) fs.writeFileSync(envFile, 'EXEC_TIP_SHARE_BPS=5000\n', { mode: 0o600 });
  let t = Date.parse('2026-12-14T12:00:00Z');
  const sync = fakeDecisionsSync(meter);
  const a = new Agents({ dataDir: dir, envFile, sync, now: () => t, ...(pollMs ? { pollMs } : {}) });
  return { dir, envFile, sync, a, tick: (ms) => { t += ms; }, now: () => t };
}
const lists = (sync) => sync.calls.filter((c) => c[1] === 'list').length;
const env = (f) => fs.readFileSync(f, 'utf8');

test('decisions: the fallback read is 300 s by default, settable, never under 30 s', () => {
  assert.strictEqual(decisionsPollMs(() => undefined), 300000);
  assert.strictEqual(decisionsPollMs((k) => (k === 'CHRONOS_DECISIONS_POLL_SEC' ? '600' : undefined)), 600000);
  assert.strictEqual(decisionsPollMs(() => '5'), 30000, 'clamped to 30 s');
  assert.strictEqual(decisionsPollMs(() => 'junk'), 300000);
  assert.strictEqual(new Agents({ dataDir: tmp(), sync: null }).pollMs, 300000, 'the default without the setting');
});

test('decisions: a push for a ref this engine proposed reads at once; a foreign or junk ref never reads', async () => {
  const { a, sync, tick } = setup();
  assert.deepStrictEqual(await a.pollDecisions(), [], 'nothing proposed: nothing read');
  assert.strictEqual(lists(sync), 0);
  const ref = a.tune({ policy: POLICY, today: today(6, 3) });
  await a.pollDecisions(); assert.strictEqual(lists(sync), 1, 'a waiting proposal is read once at once');
  tick(1000); await a.pollDecisions(); assert.strictEqual(lists(sync), 1, 'then not again before the fallback interval');
  assert.strictEqual(a.decisionHint({ ref: 'f'.repeat(32) }), false, 'not our ref');
  assert.strictEqual(a.decisionHint({ ref: 'x' }), false); assert.strictEqual(a.decisionHint(null), false);
  tick(1000); await a.pollDecisions(); assert.strictEqual(lists(sync), 1, 'a push for another ref does not read');
  sync.decisions.push({ ref, status: 'approved' });
  assert.strictEqual(a.decisionHint({ ref }), true);
  tick(1); const done = await a.pollDecisions();
  assert.strictEqual(lists(sync), 2, 'the push read at once');
  assert.match(done[0].result, /^applied: EXEC_TIP_SHARE_BPS=6000/);
  assert.deepStrictEqual(a.decisionsStatus().pushes, 1); assert.strictEqual(a.decisionsStatus().ignored, 3);
});

test('decisions: a (re)join reads once; pushes in a burst read at most once per 2 s; the fallback reads every interval', async () => {
  const { a, sync, tick } = setup();
  assert.strictEqual(a.decisionsCatchUp(), false, 'nothing waits: a reconnect reads nothing');
  const ref = a.tune({ policy: POLICY, today: today(6, 3) });
  await a.pollDecisions(); assert.strictEqual(lists(sync), 1);
  tick(10000); assert.strictEqual(a.decisionsCatchUp(), true); await a.pollDecisions(); assert.strictEqual(lists(sync), 2, 'the reconnect read');
  for (let i = 0; i < 30; i++) { a.decisionHint({ ref }); await a.pollDecisions(); tick(100); }
  assert.strictEqual(lists(sync), 3, `30 pushes in 3 s: one read (${PUSH_GAP_MS} ms apart at most)`);
  tick(300000); await a.pollDecisions(); assert.strictEqual(lists(sync), 4, 'the fallback read after 300 s');
});

test('decisions: one ref is acted on once — a crash mid-apply is never applied again, a lost ack is only sent again', async () => {
  const dir = tmp();
  const one = setup({ dir });
  const ref = one.a.tune({ policy: POLICY, today: today(6, 3) });
  // the engine died inside apply(): the mark is on disk, the setting may or may not have been written
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'agents', 'state.json'), 'utf8'));
  st.proposals[ref].applying = Date.parse('2026-12-14T12:00:00Z'); fs.writeFileSync(path.join(dir, 'agents', 'state.json'), JSON.stringify(st));
  const two = setup({ dir });
  two.sync.decisions.push({ ref, status: 'approved' });
  const [d] = await two.a.pollDecisions();
  assert.match(d.result, /^not applied again: an earlier apply of this decision was interrupted/);
  assert.match(env(two.envFile), /EXEC_TIP_SHARE_BPS=5000/, 'the setting is not written a second time');
  assert.ok(two.sync.decisions[0].applied, 'and the decision is acknowledged');

  // a lost ack: the decision stays listed; the next read acknowledges it again and applies nothing
  const three = setup();
  const r3 = three.a.tune({ policy: POLICY, today: today(6, 3) });
  three.sync.decisions.push({ ref: r3, status: 'approved' }); three.sync.failAck = 1;
  const [x] = await three.a.pollDecisions();
  assert.match(x.result, /^applied/); assert.ok(!three.sync.decisions[0].applied, 'the ack was lost');
  fs.writeFileSync(three.envFile, 'EXEC_TIP_SHARE_BPS=5000\n'); // you set it back by hand meanwhile
  three.tick(300000); assert.deepStrictEqual(await three.a.pollDecisions(), [], 'nothing applied again');
  assert.match(env(three.envFile), /EXEC_TIP_SHARE_BPS=5000/);
  assert.strictEqual(three.sync.calls.filter((c) => c[1] === 'ack').length, 2, 'the ack was sent again');
  assert.ok(three.sync.decisions[0].applied);
  three.tick(300000); assert.deepStrictEqual(await three.a.pollDecisions(), []); assert.strictEqual(lists(three.sync), 2, 'acknowledged and nothing waits: no more reads');
});

test('decisions: calls per hour while a proposal waits, measured by the call meter: 120 → 12 (fake clock)', async (t) => {
  const run = async (pollMs, decideAtMin, push = true) => {
    let at = Date.parse('2026-12-14T12:00:00Z');
    const meter = CM.create({ now: () => at, dataDir: tmp(), log: () => {} });
    const x = setup({ pollMs, meter }); x.tick(0);
    const ref = x.a.tune({ policy: POLICY, today: today(6, 3) });
    let latencyMs = null;
    for (let s = 0; s < 3600; s++) { // one engine pass a second for an hour
      if (decideAtMin !== null && s === decideAtMin * 60 + 10) { x.sync.decisions.push({ ref, status: 'denied' }); if (push) x.a.decisionHint({ ref }); }
      const before = x.sync.calls.length; await x.a.pollDecisions();
      if (latencyMs === null && decideAtMin !== null && x.sync.calls.slice(before).some((c) => c[1] === 'ack')) latencyMs = s * 1000 - (decideAtMin * 60 + 10) * 1000;
      x.tick(1000); at += 1000;
    }
    return { calls: meter.window(CM.DAY_MIN, at).hosts['abcdefghijklmnop.supabase.co'].calls, lists: lists(x.sync), latencyMs };
  };
  const OLD_POLL_MS = 30000; // the read every 30 s before the push existed
  const before = await run(OLD_POLL_MS, null, false); const after = await run(decisionsPollMs(() => undefined), null);
  t.diagnostic(`measured, a proposal waiting the whole hour: decisions calls ${before.calls}/h → ${after.calls}/h`);
  assert.strictEqual(before.calls, 120); assert.strictEqual(after.calls, 12);
  // the owner decides at 30 min 10 s: the poll learned within 30 s; the push on the next pass
  const b2 = await run(OLD_POLL_MS, 30, false); const a2 = await run(decisionsPollMs(() => undefined), 30);
  t.diagnostic(`measured, decided at 30 min 10 s: calls ${b2.calls} → ${a2.calls}, decision applied after ${b2.latencyMs / 1000} s → ${a2.latencyMs / 1000} s`);
  assert.ok(a2.calls <= 9 && b2.calls >= 61, `${b2.calls} → ${a2.calls}`);
  assert.ok(a2.latencyMs <= 1000, 'the push is read on the next pass'); assert.ok(b2.latencyMs > a2.latencyMs);
});

test('relay listener: a second topic on the same socket gets its messages and a join call on every (re)join', async () => {
  const sockets = [];
  function fakeDecisionSocket(url) { this.url = url; this.sent = []; this.h = {}; sockets.push(this); }
  fakeDecisionSocket.prototype.on = function (ev, fn) { this.h[ev] = fn; };
  fakeDecisionSocket.prototype.send = function (s) { this.sent.push(JSON.parse(s)); };
  fakeDecisionSocket.prototype.close = function () {};
  const got = []; let joins = 0; const pools = [];
  const l = new RL.Listener({ url: 'wss://x.supabase.co/realtime/v1/websocket', WS: fakeDecisionSocket, onPools: (p) => pools.push(...p),
    topics: [{ topic: RL.DECISIONS_TOPIC, onMessage: (m) => got.push(m), onJoin: () => joins++ }] }).start();
  const ws = sockets[0]; ws.h.open();
  assert.deepStrictEqual(ws.sent.map((m) => [m.event, m.topic]), [['phx_join', 'realtime:chronos-pool-moves'], ['phx_join', 'realtime:chronos-decisions']]);
  ws.h.message({ data: JSON.stringify({ topic: 'realtime:chronos-decisions', event: 'phx_reply', payload: { status: 'ok' } }) });
  ws.h.message({ data: JSON.stringify({ topic: 'realtime:chronos-decisions', event: 'phx_reply', payload: { status: 'ok' } }) });
  assert.strictEqual(joins, 1, 'one join, one call');
  const ref = 'a'.repeat(32);
  ws.h.message({ data: JSON.stringify({ topic: 'realtime:chronos-decisions', event: 'broadcast', payload: { type: 'broadcast', event: 'decided', payload: { ref } } }) });
  ws.h.message({ data: JSON.stringify({ topic: 'realtime:chronos-decisions', event: 'broadcast', payload: { event: 'decided', ref, pools: ['0x' + '1'.repeat(40)] } }) });
  assert.deepStrictEqual(got.map((m) => m.ref), [ref, ref], 'both broadcast shapes');
  assert.deepStrictEqual(pools, [], 'a decisions message is never read as pool moves');
  assert.deepStrictEqual(l.status().topics['chronos-decisions'], { joined: true, joins: 1, messages: 2 });
  ws.h.close(); assert.strictEqual(l.status().topics['chronos-decisions'].joined, false);
  await bounded(new Promise((r) => setTimeout(r, 1100)), 3000, 'the reconnect');
  sockets[1].h.open(); sockets[1].h.message({ data: JSON.stringify({ topic: 'realtime:chronos-decisions', event: 'phx_reply', payload: { status: 'ok' } }) });
  assert.strictEqual(joins, 2, 'the rejoin calls again: a push missed while down is caught by a read');
  l.stop();
});

// ── REAL: the platform WebSocket to a local Realtime (Phoenix) server, the real fetch to a local decisions function ──
function realtimeServer() {
  return new Promise((resolve) => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    const st = { joins: [], clients: new Set(), wss };
    wss.on('connection', (c) => {
      st.clients.add(c); c.topics = new Set();
      c.on('close', () => st.clients.delete(c));
      c.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.event === 'phx_join') { c.topics.add(m.topic); st.joins.push(m.topic); c.send(JSON.stringify({ topic: m.topic, event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: m.ref })); }
        else if (m.event === 'heartbeat') c.send(JSON.stringify({ topic: 'phoenix', event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: m.ref }));
      });
    });
    // what the Realtime broadcast API (POST /realtime/v1/api/broadcast) delivers to every client joined on the topic
    st.broadcast = (topic, event, payload) => { for (const c of st.clients) if (c.topics.has('realtime:' + topic)) c.send(JSON.stringify({ topic: 'realtime:' + topic, event: 'broadcast', payload: { type: 'broadcast', event, payload }, ref: null })); };
    st.drop = () => { for (const c of st.clients) c.terminate(); };
    wss.on('listening', () => resolve({ st, url: `ws://127.0.0.1:${wss.address().port}/realtime/v1/websocket?apikey=sb_publishable_test&vsn=1.0.0` }));
  });
}
// the decisions function as deployed (server/functions/decisions/index.ts): device-signed POST, list or ack
function decisionsFunction() {
  return new Promise((resolve) => {
    const rows = []; const seen = [];
    const s = http.createServer((req, res) => {
      let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
        const pub = req.headers['x-device-pub'], ts = req.headers['x-chronos-ts'], sig = req.headers['x-chronos-sig'];
        let ok = false; try { ok = crypto.verify(null, Buffer.from(`${ts}.${b}`), crypto.createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' }), Buffer.from(sig, 'base64')); } catch (_) { ok = false; }
        const send = (code, j) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
        if (!ok || Math.abs(Date.now() - Number(ts)) > 60000) return send(401, { error: 'bad signature' });
        const q = JSON.parse(b); seen.push([req.url, q.op]);
        if (q.op === 'list') return send(200, { ok: true, decisions: rows.filter((r) => r.status !== 'pending' && !r.applied_at).map(({ ref, status }) => ({ ref, status })) });
        if (q.op === 'ack') { const r = rows.find((x) => x.ref === q.ref && !x.applied_at); if (r) { r.applied_at = new Date().toISOString(); r.applied_result = q.result; } return send(200, { ok: true }); }
        return send(400, { error: 'op must be list or ack' });
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, rows, seen, ingest: `http://127.0.0.1:${s.address().port}/functions/v1/ingest` }));
  });
}

test('REAL: a decision pushed over a real WebSocket is read over the real fetch and applied once; a missed push is caught on reconnect', async (t) => {
  require('../lib/device.cjs').key(); // this device's key (test copy, test/isolate.cjs)
  const rt = await realtimeServer(); const fn = await decisionsFunction();
  const meter = CM.create({ dataDir: tmp(), log: () => {} });
  const g = { fetch: globalThis.fetch }; CM.installOn(meter, { global: g });
  const sync = SYNC.createSync({ url: fn.ingest, dataDir: tmp(), fetchImpl: g.fetch });
  const dir = tmp(); const envFile = path.join(dir, '.env'); fs.writeFileSync(envFile, 'EXEC_TIP_SHARE_BPS=5000\n', { mode: 0o600 });
  const a = new Agents({ dataDir: dir, envFile, sync: { ...sync, enqueue: (tbl, row) => { if (tbl === 'approvals') fn.rows.push({ ...row, status: 'pending' }); } } });
  const ref1 = a.tune({ policy: POLICY, today: today(6, 3) });
  let stop = false; const loop = (async () => { while (!stop) { await a.pollDecisions(); await new Promise((r) => setTimeout(r, 50)); } })(); // the engine's pass
  const l = new RL.Listener({ url: rt.url, onPools: () => {}, topics: [{ topic: RL.DECISIONS_TOPIC, onMessage: (m) => a.decisionHint(m), onJoin: () => a.decisionsCatchUp() }] }).start();
  const until = async (what, f, ms = 8000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out waiting for ' + what); await new Promise((r) => setTimeout(r, 25)); } };
  const host = new URL(fn.ingest).host;
  const calls = () => (meter.window(60).hosts[host] || { calls: 0 }).calls;
  try {
    await until('the join and its catch-up read', () => fn.seen.length >= 1 && l.status().topics['chronos-decisions'].joined);
    assert.ok(rt.st.joins.includes('realtime:chronos-decisions'), 'the real socket joined the decisions topic');
    assert.deepStrictEqual(fn.seen.map((x) => x[1]), ['list'], 'one read on join');
    // the owner approves in the portal; the database trigger broadcasts the ref
    fn.rows.find((r) => r.ref === ref1).status = 'approved'; rt.st.broadcast('chronos-decisions', 'decided', { ref: ref1 });
    await until('the pushed decision applied', () => fn.rows.find((r) => r.ref === ref1).applied_at);
    assert.match(fs.readFileSync(envFile, 'utf8'), /EXEC_TIP_SHARE_BPS=6000/);
    assert.match(fn.rows.find((r) => r.ref === ref1).applied_result, /^applied/);
    // the same push again (a duplicate delivery): nothing is read, nothing is applied twice
    rt.st.broadcast('chronos-decisions', 'decided', { ref: ref1 }); await new Promise((r) => setTimeout(r, 300));
    assert.deepStrictEqual(fn.seen.map((x) => x[1]), ['list', 'list', 'ack']);
    // a second proposal is decided while the push is lost and the socket drops: the rejoin reads it
    const ref2 = a.tune({ policy: { ...POLICY, EXEC_TIP_SHARE_BPS: 6000 }, today: today(6, 3) });
    await new Promise((r) => setTimeout(r, PUSH_GAP_MS + 100));
    const seenBefore = fn.seen.length;
    fn.rows.find((r) => r.ref === ref2).status = 'approved'; // no broadcast reaches the engine
    rt.st.drop();
    await until('the reconnect catch-up applied the missed decision', () => fn.rows.find((r) => r.ref === ref2).applied_at, 10000);
    assert.match(fs.readFileSync(envFile, 'utf8'), /EXEC_TIP_SHARE_BPS=7000/);
    assert.ok(fn.seen.length - seenBefore <= 3, 'a read, maybe the proposal\'s own first read, and the ack');
    t.diagnostic(`measured over the real fetch: ${calls()} calls to the decisions function for 2 decisions (2 pushes, 2 joins); the 30 s poll made 120 an hour while a proposal waited`);
    assert.ok(calls() <= 7, `${calls()} calls`);
  } finally { stop = true; await loop; l.stop(); rt.st.wss.close(); fn.s.close(); }
});
