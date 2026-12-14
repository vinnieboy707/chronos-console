'use strict';
// Your agent from Termux and from any browser: the portal function (server/pending/functions/portal/index.ts, run here as it
// is, under a stand-in Deno runtime and a stand-in Supabase database that enforces server/schema.sql's columns and
// checks), its passcode sessions and lockout, the engine's pickup of portal messages (lib/chatbridge.cjs), approvals
// through the table the decisions function reads, the chronos chat REPL, and the real checks. Real counterparts:
// portal-deployed and chat-engine in chronos verify-real (test/counterparts.json).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const Module = require('module');
const { Readable, Writable } = require('stream');
const { pathToFileURL } = require('url');
const SYNC = require('../lib/sync.cjs');
const DV = require('../lib/device.cjs');
const CB = require('../lib/chatbridge.cjs');
const AT = require('../lib/agentteam.cjs');
const LS = require('../lib/livestate.cjs');
const RC = require('../lib/realcheck.cjs');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'portal-'));
const PASS = 'correct horse battery staple';
const BASE = 'https://example.supabase.co/functions/v1/portal';
const DEV = '11111111-1111-4111-8111-111111111111';
// the real agent team (lib/agentteam.cjs) over a scripted AI (fakeAI in test/counterparts.json; real: chronos verify-real ai-*)
function realTeam(o = {}) {
  const ai = { ready: true, calls: 0, ask({ messages }) { return new Promise(($resolveAsync) => { $resolveAsync((() => { ai.calls++; return { text: JSON.stringify({ reply: 'You asked: ' + String(messages[messages.length - 1].content).slice(-300) }), model: 'test-model', provider: 'test', paid: false, tokens: 10 }; })()); }); } };
  return new AT.AgentTeam({ dataDir: tmp(), ai, get: () => undefined, ...o });
}

// ── the stand-in database: only the tables and columns server/schema.sql defines, and its value checks ──────────────
function schemaInfo() {
  const sql = read('server/schema.sql') + '\n' + read('server/pending/portal.sql'); const tables = {}; const checks = {}; // pending until deployed (2.10.1)
  for (const m of sql.matchAll(/create table public\.(\w+) \(\n([\s\S]*?)\n\);/g)) {
    tables[m[1]] = m[2].split('\n').map((l) => l.trim()).filter((l) => !/^constraint /.test(l)).map((l) => l.split(' ')[0]);
    for (const c of m[2].matchAll(/constraint \w+ CHECK \(\((\w+) = ANY \(ARRAY\[([^\]]+)\]\)\)\)/g)) (checks[m[1]] ||= {})[c[1]] = [...c[2].matchAll(/'([^']*)'::text/g)].map((x) => x[1]);
  }
  return { tables, checks };
}
const INFO = schemaInfo();
let DB = null;
function newDb() {
  DB = { tables: {}, seq: 0, down: false };
  DB.tables.devices = [{ id: DEV, name: 'test-phone', pubkey: DV.key().pub, code: 'ABCD-1234', status: 'approved' }];
  return DB;
}
function fakeSupabase() {
  const now = () => new Date().toISOString();
  const DEFAULTS = { agent_chat: () => ({ ts: now(), thread: 'main', status: 'new' }), portal_failures: () => ({ ts: now() }), portal_sessions: () => ({ created_at: now(), last_seen: now() }), portal_auth: () => ({ set_at: now() }), approvals: () => ({ created_at: now(), status: 'pending', expires_at: new Date(Date.now() + 86400000).toISOString() }) };
  const IDENTITY = new Set(['agent_chat', 'portal_failures', 'approvals', 'reports']);
  const known = (t, c) => { if (!INFO.tables[t].includes(c)) throw new Error(`column ${t}.${c} does not exist`); };
  const valid = (t, row) => { for (const c of Object.keys(row)) known(t, c); for (const [c, vals] of Object.entries(INFO.checks[t] || {})) if (row[c] !== undefined && row[c] !== null && !vals.includes(row[c])) throw new Error(`${t}.${c} = ${row[c]} violates its check`); };
  const cmp = (a, b) => (a === null || a === undefined ? NaN : a < b ? -1 : a > b ? 1 : 0);
  function from(t) {
    const q = { op: 'select', filters: [], cols: '*', order: null, lim: null, single: false, payload: null, wantRows: false, conflict: null };
    const f = (c, fn) => { q.filters.push([c, fn]); return api; };
    const api = {
      select(cols = '*') { if (q.op === 'select') q.cols = cols; else { q.wantRows = true; q.cols = cols; } return api; },
      insert(rows) { q.op = 'insert'; q.payload = Array.isArray(rows) ? rows : [rows]; return api; },
      update(v) { q.op = 'update'; q.payload = v; return api; },
      upsert(rows, o = {}) { q.op = 'upsert'; q.payload = Array.isArray(rows) ? rows : [rows]; q.conflict = o.onConflict; return api; },
      delete() { q.op = 'delete'; return api; },
      eq: (c, v) => f(c, (r) => r[c] === v), neq: (c, v) => f(c, (r) => r[c] !== v), in: (c, vs) => f(c, (r) => vs.includes(r[c])),
      is: (c, v) => f(c, (r) => (r[c] === undefined ? null : r[c]) === v), not: (c, op, v) => { assert.strictEqual(op, 'is'); return f(c, (r) => (r[c] === undefined ? null : r[c]) !== v); },
      gt: (c, v) => f(c, (r) => cmp(r[c], v) > 0), gte: (c, v) => f(c, (r) => cmp(r[c], v) >= 0), lt: (c, v) => f(c, (r) => cmp(r[c], v) < 0),
      order(c, o = {}) { q.order = [c, o.ascending !== false]; return api; }, limit(n) { q.lim = n; return api; }, maybeSingle() { q.single = true; return api; },
      then(res, rej) { return Promise.resolve().then(run).then(res, rej); },
    };
    function run() {
      try {
        if (!INFO.tables[t]) throw new Error(`relation public.${t} does not exist`);
        if (DB.down) throw new Error('connection refused');
        const rows = (DB.tables[t] ||= []);
        for (const [c] of q.filters) known(t, c);
        const match = (r) => q.filters.every(([, fn]) => fn(r));
        const cols = q.cols === '*' ? null : q.cols.split(','); if (cols) for (const c of cols) known(t, c);
        const pick = (r) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c] === undefined ? null : r[c]])) : { ...r });
        const add = (p) => { const r = { ...(DEFAULTS[t] ? DEFAULTS[t]() : {}), ...p }; if (IDENTITY.has(t)) r.id = ++DB.seq; valid(t, r); rows.push(r); return r; };
        if (q.op === 'select') {
          let out = rows.filter(match);
          if (q.order) { const [c, asc] = q.order; out = out.slice().sort((a, b) => (asc ? 1 : -1) * (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0)); }
          if (q.lim !== null) out = out.slice(0, q.lim);
          out = out.map(pick);
          return q.single ? { data: out[0] || null, error: out.length > 1 ? { message: 'more than one row' } : null } : { data: out, error: null };
        }
        if (q.op === 'insert') { const added = q.payload.map(add); return { data: q.wantRows ? added.map(pick) : null, error: null }; }
        if (q.op === 'upsert') { for (const p of q.payload) { const e = rows.find((r) => r[q.conflict] === p[q.conflict]); if (e) { valid(t, p); Object.assign(e, p); } else add(p); } return { data: null, error: null }; }
        if (q.op === 'update') { valid(t, q.payload); const hit = rows.filter(match); for (const r of hit) Object.assign(r, q.payload); return { data: q.wantRows ? hit.map(pick) : null, error: null }; }
        if (!q.filters.length) throw new Error('DELETE requires a WHERE clause');
        DB.tables[t] = rows.filter((r) => !match(r)); return { data: null, error: null };
      } catch (e) { return { data: null, error: { message: e.message } }; }
    }
    return api;
  }
  return { from, rpc: () => (Promise.resolve({ error: { message: 'not used' } })) };
}

// ── the stand-in Deno runtime: Deno.serve hands the function's handler to the test; the supabase import → the fake ──
const served = {};
function fakeDeno(name) {
  return { env: { get: (k) => ({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'stand-in-service-role' })[k] }, serve: (h) => { served[name] = h; } };
}
Module.registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('npm:@supabase/supabase-js')) return { url: 'data:text/javascript,export const createClient = () => globalThis.__chronosFakeSupabase();', format: 'module', shortCircuit: true };
    return next(spec, ctx);
  },
});
globalThis.__chronosFakeSupabase = fakeSupabase;
async function load(name) {
  if (served[name]) return served[name];
  globalThis.Deno = fakeDeno(name);
  const dir = fs.existsSync(path.join(ROOT, 'server', 'functions', name)) ? ['server', 'functions'] : ['server', 'pending', 'functions']; // portal: pending until deployed
  await import(pathToFileURL(path.join(ROOT, ...dir, name, 'index.ts')).href);
  return served[name];
}

// browser calls (same origin, the page's header and JSON body)
async function web(h, method, sub, { body, cookie, ip = '203.0.113.7', headers = {} } = {}) {
  const hd = { 'x-forwarded-for': ip }; if (cookie) hd.cookie = cookie;
  if (body !== undefined) { hd['content-type'] = 'application/json'; hd['x-chronos-portal'] = '1'; }
  Object.assign(hd, headers);
  const r = await h(new Request(BASE + sub, { method, headers: hd, body: body === undefined ? undefined : JSON.stringify(body) }));
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) { /* html */ }
  return { status: r.status, headers: r.headers, json, text };
}
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
// the engine's real sync client (device-signed), its HTTP handed straight to the function
function fakePortalSync(h) {
  DV.key();
  const s = SYNC.createSync({ url: 'https://example.supabase.co/functions/v1/ingest', fetchImpl: (u, o) => h(new Request(u, { method: o.method, headers: o.headers, body: o.body })) });
  const ops = []; const call = s.call;
  s.call = (name, p) => { ops.push(p.op); return call(name, p); }; s.ops = ops;
  return s;
}
const bridgeFor = (h, o = {}) => new CB.ChatBridge({ dataDir: o.dataDir || tmp(), team: o.team || realTeam(), sync: o.sync || fakePortalSync(h), passcode: () => (o.passcode === undefined ? PASS : o.passcode), isPrimary: o.isPrimary || (() => true), idleSec: o.idleSec || 10, log: o.log || (() => {}) });
async function signedIn(h, ip) { const r = await web(h, 'POST', '/api/login', { body: { passcode: PASS }, ip }); assert.strictEqual(r.status, 200, JSON.stringify(r.json)); return cookieOf(r); }

test('the page: one file, a fresh nonce content security policy per response, no third-party script, no key of any kind', async () => {
  newDb(); const h = await load('portal');
  const a = await web(h, 'GET', ''); const b = await web(h, 'GET', '/');
  assert.strictEqual(a.status, 200); assert.match(a.headers.get('content-type'), /^text\/html/);
  const csp = a.headers.get('content-security-policy'); const nonce = csp.match(/script-src 'nonce-([^']+)'/)[1];
  assert.notStrictEqual(nonce, b.headers.get('content-security-policy').match(/script-src 'nonce-([^']+)'/)[1], 'a fresh nonce each time');
  assert.match(csp, /default-src 'none'/); assert.match(csp, /frame-ancestors 'none'/); assert.match(csp, /connect-src 'self'/); assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:/);
  assert.strictEqual([...a.text.matchAll(/<script\b/g)].length, 1); assert.ok(a.text.includes(`<script nonce="${nonce}">`)); assert.doesNotMatch(a.text, /<script[^>]*\bsrc=|<link\b|@import|https?:\/\//);
  assert.doesNotMatch(a.text, /apikey|service.?role|sb_publishable|eyJ|SUPABASE/i, 'no key, of any kind, in the page');
  for (const [k, v] of [['x-frame-options', 'DENY'], ['x-content-type-options', 'nosniff'], ['referrer-policy', 'no-referrer'], ['cache-control', 'no-store']]) assert.strictEqual(a.headers.get(k), v);
  assert.doesNotMatch(a.text, /innerHTML/, 'text only through textContent');
});

test('sign in: no passcode yet says how to set one; the engine stores only a salted hash; a wrong passcode is refused; the right one gives a 2-hour HttpOnly Secure SameSite=Strict cookie', async () => {
  newDb(); const h = await load('portal');
  const before = await web(h, 'POST', '/api/login', { body: { passcode: PASS } });
  assert.strictEqual(before.status, 503); assert.match(before.json.error, /chronos set CHRONOS_PORTAL_PASSCODE/);
  assert.deepStrictEqual((await web(h, 'GET', '/api/health')).json, { ok: true, passcode_set: false });
  const br = bridgeFor(h); assert.strictEqual(await br.ensurePasscode(), true);
  const row = DB.tables.portal_auth[0];
  assert.strictEqual(row.iterations, CB.ITERATIONS); assert.strictEqual(Buffer.from(row.hash, 'base64').length, 32); assert.ok(Buffer.from(row.salt, 'base64').length >= 16);
  assert.strictEqual(row.hash, await CB.hashOf(PASS, row.salt, row.iterations)); assert.strictEqual(row.set_by, DEV);
  assert.ok(!JSON.stringify(DB).includes(PASS), 'the passcode itself is stored nowhere on the server');
  assert.strictEqual(await br.ensurePasscode(), true); assert.deepStrictEqual(br.sync.ops, ['set_passcode'], 'sent once, not on every start');
  assert.deepStrictEqual((await web(h, 'GET', '/api/health')).json, { ok: true, passcode_set: true });
  const wrong = await web(h, 'POST', '/api/login', { body: { passcode: PASS + '!' } });
  assert.strictEqual(wrong.status, 401); assert.strictEqual(wrong.json.left, 4); assert.strictEqual(wrong.headers.get('set-cookie'), null); assert.strictEqual(DB.tables.portal_failures.length, 1);
  const ok = await web(h, 'POST', '/api/login', { body: { passcode: PASS } });
  assert.strictEqual(ok.status, 200);
  const sc = ok.headers.get('set-cookie');
  assert.match(sc, /^__Host-chronos_portal=[A-Za-z0-9_-]{43}; /); for (const p of ['Path=/', 'Max-Age=7200', 'HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(sc.split('; ').includes(p), p);
  assert.strictEqual(DB.tables.portal_failures.length, 0, 'a good sign-in clears that address\'s failures');
  assert.ok(!JSON.stringify(DB.tables.portal_sessions).includes(cookieOf(ok).split('=')[1]), 'only a hash of the session token is kept');
  assert.strictEqual((await web(h, 'GET', '/api/state', { cookie: cookieOf(ok) })).status, 200);
  const none = await web(h, 'GET', '/api/state'); assert.strictEqual(none.status, 401); assert.strictEqual(none.json.signin, true);
  assert.strictEqual((await web(h, 'GET', '/api/state', { cookie: '__Host-chronos_portal=' + 'A'.repeat(43) })).status, 401, 'a made-up token');
  assert.strictEqual((await web(h, 'POST', '/api/logout', { body: {}, cookie: cookieOf(ok) })).status, 200);
  assert.strictEqual((await web(h, 'GET', '/api/state', { cookie: cookieOf(ok) })).status, 401, 'signed out for good');
});

test('lockout: 5 wrong passcodes from one address lock it for 15 minutes (even the right one); 20 from anywhere lock everyone; old failures expire', async () => {
  newDb(); const h = await load('portal'); await bridgeFor(h).ensurePasscode();
  for (let i = 0; i < 5; i++) assert.strictEqual((await web(h, 'POST', '/api/login', { body: { passcode: 'wrong-' + i + '-guess' }, ip: '198.51.100.1' })).status, 401);
  const locked = await web(h, 'POST', '/api/login', { body: { passcode: PASS }, ip: '198.51.100.1' });
  assert.strictEqual(locked.status, 429); assert.strictEqual(locked.headers.get('retry-after'), '900'); assert.match(locked.json.error, /chronos chat/);
  assert.ok(!JSON.stringify(DB.tables.portal_failures).includes('198.51.100.1'), 'only a hash of the address is kept');
  await signedIn(h, '198.51.100.2'); // another address is not locked by one address's guesses
  for (let i = 0; i < 15; i++) assert.strictEqual((await web(h, 'POST', '/api/login', { body: { passcode: 'spread-' + i }, ip: `192.0.2.${i}` })).status, 401);
  assert.strictEqual((await web(h, 'POST', '/api/login', { body: { passcode: PASS }, ip: '198.51.100.3' })).status, 429, '20 failures from anywhere lock every address');
  const old = new Date(Date.now() - 16 * 60000).toISOString(); for (const f of DB.tables.portal_failures) f.ts = old;
  await signedIn(h, '198.51.100.1');
  assert.strictEqual(DB.tables.portal_failures.length, 0, 'expired failures are deleted');
});

test('sessions end: an expired one is refused and its cookie cleared; a new passcode signs every browser out', async () => {
  newDb(); const h = await load('portal'); const dir = tmp(); await bridgeFor(h, { dataDir: dir }).ensurePasscode();
  const c = await signedIn(h);
  DB.tables.portal_sessions[0].expires_at = new Date(Date.now() - 1000).toISOString();
  const r = await web(h, 'GET', '/api/state', { cookie: c });
  assert.strictEqual(r.status, 401); assert.match(r.json.error, /session ended/); assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
  assert.strictEqual(DB.tables.portal_sessions.length, 0, 'the expired session is deleted');
  const c2 = await signedIn(h);
  const next = bridgeFor(h, { dataDir: dir, passcode: 'a brand new passcode 2' });
  assert.strictEqual(await next.ensurePasscode(), true); assert.deepStrictEqual(next.sync.ops, ['set_passcode'], 'a changed passcode is sent again');
  assert.strictEqual((await web(h, 'GET', '/api/state', { cookie: c2 })).status, 401, 'signed out by the new passcode');
  assert.strictEqual((await web(h, 'POST', '/api/login', { body: { passcode: PASS } })).status, 401, 'the old passcode no longer works');
  assert.strictEqual((await web(h, 'POST', '/api/login', { body: { passcode: 'a brand new passcode 2' } })).status, 200);
});

test('a page on another site cannot post: no x-chronos-portal header or no JSON body is refused before anything else', async () => {
  newDb(); const h = await load('portal'); await bridgeFor(h).ensurePasscode(); const c = await signedIn(h);
  for (const headers of [{ 'x-chronos-portal': '' }, { 'content-type': 'text/plain' }, { 'content-type': 'application/x-www-form-urlencoded' }]) {
    for (const sub of ['/api/login', '/api/chat', '/api/decide', '/api/logout']) {
      const r = await web(h, 'POST', sub, { body: { passcode: PASS, text: 'x', ref: 'a'.repeat(32), decision: 'approved' }, cookie: c, headers });
      assert.strictEqual(r.status, 403, `${sub} ${JSON.stringify(headers)}`);
    }
  }
  assert.strictEqual((DB.tables.agent_chat || []).length, 0);
});

test('engine calls: only an approved device, signed within 60 s; bad shapes are refused', async () => {
  newDb(); const h = await load('portal'); const sync = fakePortalSync(h);
  DB.tables.devices[0].status = 'pending';
  await assert.rejects(sync.call('portal', { op: 'chat_pending' }), /HTTP 403 device pending/);
  DB.tables.devices[0].status = 'approved';
  const body = JSON.stringify({ op: 'chat_pending' }); const hd = SYNC.signedHeaders(body);
  const forged = await h(new Request(BASE, { method: 'POST', headers: hd, body: JSON.stringify({ op: 'set_passcode', salt: 'AAAAAAAAAAAAAAAAAAAAAA==', hash: 'A'.repeat(43) + '=', iterations: 100000 }) }));
  assert.strictEqual(forged.status, 401, 'a signature over another body');
  const stale = await h(new Request(BASE, { method: 'POST', headers: { ...hd, 'x-chronos-ts': String(Date.now() - 120000) }, body }));
  assert.strictEqual(stale.status, 401);
  await assert.rejects(sync.call('portal', { op: 'set_passcode', salt: crypto.randomBytes(16).toString('base64'), hash: crypto.randomBytes(32).toString('base64'), iterations: 1000 }), /HTTP 400/);
  await assert.rejects(sync.call('portal', { op: 'set_passcode', salt: 'c2hvcnQ=', hash: crypto.randomBytes(32).toString('base64'), iterations: 310000 }), /HTTP 400/);
  await assert.rejects(sync.call('portal', { op: 'chat_reply', id: 999, reply: 'x', agent: 'personal' }), /HTTP 404/);
  await assert.rejects(sync.call('portal', { op: 'drop_tables' }), /HTTP 400/);
  assert.deepStrictEqual(await sync.call('portal', { op: 'ping' }), { ok: true, passcode_set: false });
  assert.strictEqual((DB.tables.portal_auth || []).length, 0, 'nothing was stored by a refused call');
});

test('chat round trip: the page posts, the acting primary engine picks it up, the team answers, the page shows the reply', async () => {
  newDb(); const h = await load('portal'); const br = bridgeFor(h); await br.ensurePasscode(); const c = await signedIn(h);
  const sent = await web(h, 'POST', '/api/chat', { body: { text: 'how do I see my payouts?', thread: 'main' }, cookie: c });
  assert.strictEqual(sent.status, 200); assert.ok(Number.isInteger(sent.json.id));
  assert.deepStrictEqual((await web(h, 'GET', '/api/chat', { cookie: c })).json.messages.map((m) => [m.role, m.status]), [['owner', 'new']]);
  const t0 = Date.now(); assert.strictEqual(await br.tickPortal(), 1);
  const msgs = (await web(h, 'GET', '/api/chat?thread=main', { cookie: c })).json.messages;
  assert.deepStrictEqual(msgs.map((m) => [m.role, m.status]), [['owner', 'answered'], ['agent', 'reply']]);
  assert.strictEqual(msgs[1].agent, 'vip'); assert.strictEqual(msgs[1].reply_to, msgs[0].id); assert.match(msgs[1].text, /how do I see my payouts\?/);
  assert.deepStrictEqual(msgs[1].detail, { spawned: [], proposals: [] });
  assert.strictEqual(DB.tables.agent_chat[0].taken_by, DEV, 'taken by the engine that answered');
  assert.ok(br.nextPoll - t0 <= 3000 + 500, 'a page is open: the next look is within 3 s');
  assert.strictEqual(await br.tickPortal(), 0, 'nothing new: no AI call'); // nextPoll not reached yet
  br.nextPoll = 0; assert.strictEqual(await br.tickPortal(), 0, 'answered messages are not taken again');
  assert.deepStrictEqual((await web(h, 'GET', '/api/chat?thread=other', { cookie: c })).json.messages, []);
  assert.strictEqual((await web(h, 'GET', '/api/chat?thread=Bad Thread', { cookie: c })).status, 400);
  assert.strictEqual((await web(h, 'POST', '/api/chat', { body: { text: '   ' }, cookie: c })).status, 400);
  assert.strictEqual((await web(h, 'POST', '/api/chat', { body: { text: 'x'.repeat(4001) }, cookie: c })).status, 400);
  // a secret in a reply never leaves the engine; a reply to the agent's own reply is refused
  const leaky = { ask: () => (Promise.resolve({ reply: 'your key is sk-or-v1-' + 'a1b2c3d4'.repeat(6), agent: 'personal', spawned: ['research cell'], proposals: ['raise tip share'] })), list: () => [], history: () => [] };
  const br2 = bridgeFor(h, { team: leaky, dataDir: br.dataDir }); // the same device: its passcode is already on the server
  assert.strictEqual((await web(h, 'POST', '/api/chat', { body: { text: 'what is my key?' }, cookie: c })).status, 200);
  assert.strictEqual(await br2.tickPortal(), 1);
  const last = (await web(h, 'GET', '/api/chat', { cookie: c })).json.messages.pop();
  assert.doesNotMatch(last.text, /a1b2c3d4a1b2/); assert.match(last.text, /\[redacted\]/); assert.deepStrictEqual(last.detail, { spawned: ['research cell'], proposals: ['raise tip share'] });
  await assert.rejects(br2.sync.call('portal', { op: 'chat_reply', id: last.id, reply: 'loop', agent: 'personal' }), /HTTP 404/);
  // 60 messages in 10 minutes at most: a stuck page cannot spend your AI budget
  for (let i = 0; i < 60; i++) DB.tables.agent_chat.push({ id: ++DB.seq, ts: new Date().toISOString(), thread: 'main', role: 'owner', text: 'x', status: 'answered' });
  const many = await web(h, 'POST', '/api/chat', { body: { text: 'one more' }, cookie: c });
  assert.strictEqual(many.status, 429); assert.match(many.json.error, /AI budget/);
});

test('the engine pickup path: nothing without a passcode or as a standby, slow polls with no page open, a crashed engine\'s message is retaken after 2 min, a message being answered is not, a failing team still answers', async () => {
  newDb(); const h = await load('portal');
  const off = bridgeFor(h, { passcode: null }); assert.strictEqual(await off.tickPortal(), 0); assert.deepStrictEqual(off.sync.ops, [], 'no passcode: not one call');
  assert.match(off.status().portal, /^off: no portal passcode/);
  const standby = bridgeFor(h, { isPrimary: () => false }); assert.strictEqual(await standby.tickPortal(), 0); assert.deepStrictEqual(standby.sync.ops, [], 'a standby leaves the portal to the primary');
  assert.match(standby.status().portal, /^standby/);
  const br = bridgeFor(h, { idleSec: 10 }); const t0 = Date.now(); assert.strictEqual(await br.tickPortal(), 0);
  assert.deepStrictEqual(br.sync.ops, ['set_passcode', 'chat_pending']); assert.ok(br.nextPoll - t0 >= 10000 && br.nextPoll - t0 < 11000, 'no page open: every 10 s');
  assert.strictEqual(await br.tickPortal(), 0); assert.strictEqual(br.sync.ops.length, 2, 'not before the next poll is due');
  const old = new Date(Date.now() - 3 * 60000).toISOString(), recent = new Date(Date.now() - 30000).toISOString();
  DB.tables.agent_chat = [{ id: 1, ts: old, thread: 'main', role: 'owner', text: 'left by a crash', status: 'taken', taken_by: DEV, taken_at: old }, { id: 2, ts: recent, thread: 'main', role: 'owner', text: 'being answered', status: 'taken', taken_by: DEV, taken_at: recent }]; DB.seq = 2;
  const boom = { ask: () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { throw new Error('model unavailable'); })()); }); }, list: () => [], history: () => [] };
  const br2 = bridgeFor(h, { team: boom }); assert.strictEqual(await br2.tickPortal(), 1);
  const rows = DB.tables.agent_chat;
  assert.deepStrictEqual(rows.map((r) => [r.id, r.status]), [[1, 'answered'], [2, 'taken'], [3, 'reply']]);
  assert.match(rows[2].text, /could not answer that: model unavailable.*chronos chat/);
  // the portal function not deployed yet: said once, with what to do, and retried with backoff
  const logs = []; const nd = bridgeFor(h, { log: (m) => logs.push(m) }); nd.sync.call = () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { throw new Error('HTTP 404'); })()); }); };
  const t1 = Date.now(); assert.strictEqual(await nd.tickPortal(), 0); nd.nextPoll = 0; await nd.tickPortal();
  assert.strictEqual(logs.length, 1); assert.match(logs[0], /not deployed yet/); assert.ok(nd.nextPoll - t1 >= 30000, 'backs off'); assert.match(nd.status().portal, /^failing/);
});

test('approvals: listed while pending, decided once, through the very row the decisions function hands to the engine; decided and expired ones cannot be decided', async () => {
  newDb(); const h = await load('portal'); await bridgeFor(h).ensurePasscode(); const c = await signedIn(h);
  const R = 'ab'.repeat(16), X = 'cd'.repeat(16), D = 'ef'.repeat(16);
  DB.tables.approvals = [
    { id: 1, ref: R, agent: 'tuner', kind: 'limit', title: 'Raise priority-fee share 20% → 30%', detail: { change: 'EXEC_TIP_SHARE_BPS: 2000 → 3000' }, status: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600000).toISOString(), decided_at: null, applied_at: null },
    { id: 2, ref: X, agent: 'tuner', kind: 'limit', title: 'expired', detail: {}, status: 'pending', created_at: new Date(Date.now() - 2 * 86400000).toISOString(), expires_at: new Date(Date.now() - 1000).toISOString(), decided_at: null, applied_at: null },
    { id: 3, ref: D, agent: 'tuner', kind: 'limit', title: 'decided', detail: {}, status: 'denied', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600000).toISOString(), decided_at: new Date().toISOString(), applied_at: null },
  ];
  DB.tables.heartbeats = [{ service: 'chronos-engine@phone', ts: new Date().toISOString(), mode: 'SHADOW', version: '2.10.1', detail: { role: 'primary', acting: 'primary', chat: { portal: 'answering' }, team: [{ id: 'personal', title: 'Personal agent', role: 'helps' }] } }];
  DB.tables.reports = [{ id: 9, ts: new Date().toISOString(), day: '2026-12-06', kind: 'alert', title: 'Engine silent: x', body: {}, critical: true }];
  const s = (await web(h, 'GET', '/api/state', { cookie: c })).json;
  assert.deepStrictEqual(s.approvals.map((a) => a.ref), [R], 'only pending, unexpired approvals wait for you');
  assert.deepStrictEqual(s.engines.map((e) => [e.service, e.mode, e.version, e.acting, e.chat]), [['chronos-engine@phone', 'SHADOW', '2.10.1', 'primary', 'answering']]);
  assert.deepStrictEqual(s.team, [{ id: 'personal', title: 'Personal agent', role: 'helps' }]); assert.deepStrictEqual(s.alerts.map((a) => a.title), ['Engine silent: x']);
  assert.ok(!('team' in s.engines[0]));
  assert.strictEqual((await web(h, 'POST', '/api/decide', { body: { ref: R, decision: 'maybe' }, cookie: c })).status, 400);
  assert.strictEqual((await web(h, 'POST', '/api/decide', { body: { ref: 'not-a-ref', decision: 'approved' }, cookie: c })).status, 400);
  assert.strictEqual((await web(h, 'POST', '/api/decide', { body: { ref: R, decision: 'approved' } })).status, 401, 'signed out: no decision');
  const ok = await web(h, 'POST', '/api/decide', { body: { ref: R, decision: 'approved' }, cookie: c });
  assert.strictEqual(ok.status, 200); assert.strictEqual(DB.tables.approvals[0].status, 'approved'); assert.ok(DB.tables.approvals[0].decided_at);
  assert.strictEqual((await web(h, 'POST', '/api/decide', { body: { ref: R, decision: 'denied' }, cookie: c })).status, 409, 'decided once');
  assert.strictEqual(DB.tables.approvals[0].status, 'approved');
  assert.strictEqual((await web(h, 'POST', '/api/decide', { body: { ref: X, decision: 'approved' }, cookie: c })).status, 409, 'expired');
  assert.strictEqual((await web(h, 'POST', '/api/decide', { body: { ref: D, decision: 'approved' }, cookie: c })).status, 409, 'already denied');
  assert.deepStrictEqual(DB.tables.approvals.map((a) => a.status), ['approved', 'pending', 'denied']);
  // the existing decisions function (unchanged) hands exactly that decision to the engine
  const dec = await load('decisions'); const body = JSON.stringify({ op: 'list' });
  const r = await (await dec(new Request('https://example.supabase.co/functions/v1/decisions', { method: 'POST', headers: SYNC.signedHeaders(body), body }))).json();
  assert.deepStrictEqual(r.decisions.map((d) => [d.ref, d.status]).sort(), [[R, 'approved'], [D, 'denied']]);
});

test('every table, column and operation the portal function uses exists; its device check is exactly ingest\'s; the engine wires the bridge for the acting primary only', () => {
  assert.strictEqual(read('server/pending/functions/portal/auth.ts'), read('server/functions/ingest/auth.ts'), 'portal checks devices exactly as ingest does');
  const src = read('server/pending/functions/portal/index.ts');
  for (const m of src.matchAll(/from\('(\w+)'\)\.(?:select\('([\w,]*)'\)|insert|update|upsert|delete)/g)) { // written columns: the stand-in database refuses unknown ones
    assert.ok(INFO.tables[m[1]], `portal uses ${m[1]}, which the schema does not have`);
    if (m[2]) for (const c of m[2].split(',')) assert.ok(INFO.tables[m[1]].includes(c), `portal uses ${m[1]}.${c}, which the schema does not have`);
  }
  const ops = [...src.matchAll(/b\?\.op === '(\w+)'/g)].map((m) => m[1]).sort();
  const called = [...new Set([...read('lib/chatbridge.cjs'), ...read('lib/realcheck.cjs')].join('').matchAll(/call\('portal', \{ op: '(\w+)'/g))].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(called)].sort(), ops, 'every engine operation is called, and nothing calls one that does not exist');
  for (const t of ['agent_chat', 'portal_auth', 'portal_sessions', 'portal_failures']) assert.ok(INFO.tables[t], t);
  const sql = read('server/schema.sql') + '\n' + read('server/pending/portal.sql');
  assert.doesNotMatch(sql, /grant [^;]*on public\.(portal_auth|portal_sessions|portal_failures)\b/, 'the passcode hash, sessions and failures are readable by the portal function alone');
  const d = read('lib/daemon.cjs');
  assert.match(d, /new \(require\('\.\/chatbridge\.cjs'\)\.ChatBridge\)\(\{[^\n]*isPrimary: \(\) => S\.acting === 'primary', passcode: \(\) => envGetRaw\('CHRONOS_PORTAL_PASSCODE'\)[^\n]*\}\)\.start\(\);/);
  assert.match(d, /const finish = \(code\) => \{[^\n]*chat\.stop\(\);/, 'the bridge stops with the engine');
  assert.match(d, /const teamOf = \(\) => AT\.current\(\) \|\| roTeam \|\| \(roTeam = new AT\.AgentTeam\(\{ dataDir: DATA, readOnly: true \}\)\);/, 'the engine answers with its own (current) team; before it starts only a read-only view (never a second writer)');
  assert.strictEqual((d.match(/AT\.start\(|require\('\.\/agentteam\.cjs'\)\.start\(/g) || []).length, 1, 'the team is started in one place only');
  const D = require('../lib/daemon.cjs');
  const out = D.portalDetail({ chatBridge: { status: () => ({ portal: 'answering' }), teamList: () => [{ id: 'personal' }] } }, tmp());
  assert.deepStrictEqual([out.chat, out.team], [{ portal: 'answering' }, [{ id: 'personal' }]], 'the heartbeat carries who answers your portal, and your team');
});

// ── chronos chat ────────────────────────────────────────────────────────────────────────────────────────────────
function sink() { const chunks = []; const w = new Writable({ write(c, _e, cb) { chunks.push(String(c)); cb(); } }); w.text = () => chunks.join(''); return w; }
const lines = (...l) => Readable.from(l.map((x) => x + '\n'));
// the running engine's signed state, as chronos chat reads it (the real one: data/live/state.json of a running engine)
function fakeEngineState() { return { ok: true, state: { phase: 'running', heartbeat: Date.now(), mode: { mode: 'SHADOW' }, role: 'primary', acting: 'primary', lastScanAt: Date.now() - 5000, problems: [], chat: { portal: 'off: no portal passcode (chronos set CHRONOS_PORTAL_PASSCODE)' } } }; }
const alive = fakeEngineState;

test('chronos chat through the running engine: /help /agents /status /thread and a question, every line within a 24-column phone screen', async () => {
  const dir = tmp(); const br = new CB.ChatBridge({ dataDir: dir, team: realTeam() }).start(30);
  try {
    const out = sink();
    const code = await require('../tui/chat.cjs').run({ dataDir: dir, input: lines('/help', '/agents', '/status', '/thread Bad Name!', '/thread payouts', 'how do I find averyveryverylong.word.that.cannot.fit.on.one.line?', '/thread main', '/nope', '/quit', 'never read'), output: out, engineAlive: () => true, readState: alive, columns: () => 24, client: CB.localClient({ dataDir: dir, pollMs: 20 }) });
    assert.strictEqual(code, 0); const t = out.text(); const flat = t.replace(/\n\s*/g, ' ');
    for (const s of ['through your running engine', '/agents who is on your team', '• Your assistant', 'chat · idle', 'engine running', 'mode SHADOW', 'portal off: no portal', 'a thread name is', 'thread: payouts', 'unknown command /nope']) assert.ok(flat.includes(s), s + '\n' + t);
    assert.match(t, /vip ›\n  You asked/); assert.doesNotMatch(t, /\n\n/, 'no empty lines');
    assert.ok(t.replace(/\n\s*/g, '').includes('averyveryverylong.word.that.cannot.fit.on.one.line'), 'the long word is shown whole, cut across lines');
    assert.ok(!t.includes('never read'), 'nothing after /quit');
    for (const l of t.split('\n')) assert.ok(l.length <= 24, `"${l}" is wider than the screen`);
    assert.strictEqual(br.local, 1, 'the question went through the engine');
    assert.ok(!fs.readdirSync(path.join(dir, 'live', 'chat', 'req')).length && !fs.readdirSync(path.join(dir, 'live', 'chat', 'res')).length, 'no request or answer left behind');
  } finally { br.stop(); }
});

test('chronos chat with no engine answers here and says so; an engine that stops answering is replaced here; a forged answer file is refused', async () => {
  const C = require('../tui/chat.cjs'); const dir = tmp();
  const a = sink(); await C.run({ dataDir: dir, input: lines('/agents', 'hello'), output: a, engineAlive: () => false, readState: () => ({ ok: false, reason: 'none' }) });
  const fa = a.text().replace(/\n\s*/g, ' '); assert.match(fa, /engine is not running: your team is opened here read-only/); assert.match(fa, /vip › this is a read-only view of the team: ask through the running engine/); assert.match(fa, /Your assistant/);
  const b = sink(); await C.run({ dataDir: dir, input: lines('hello', 'again'), output: b, engineAlive: () => true, readState: alive, client: CB.localClient({ dataDir: dir, timeoutMs: 1000, pollMs: 20 }) });
  assert.match(b.text().replace(/\n\s*/g, ' '), /no answer from the engine in 1 s: your team is opened here read-only instead/);
  assert.strictEqual((b.text().replace(/\n\s*/g, ' ').match(/read-only view of the team/g) || []).length, 2, 'both questions answered, never by a second writer of the team file');
  assert.strictEqual((b.text().match(/no answer from the engine/g) || []).length, 1, 'the wait happens once');
  // a forged answer: a file in the answer folder without this install's signature
  const d2 = tmp(); const cl = CB.localClient({ dataDir: d2, timeoutMs: 5000, pollMs: 20 }); const p = cl.list();
  const reqDir = CB.dirs(d2).req; let f = null; for (let i = 0; i < 100 && !f; i++) { await new Promise((r) => { setTimeout(r, 10); }); try { f = fs.readdirSync(reqDir)[0]; } catch (_) { /* not yet */ } }
  const id = f.slice(0, 16); fs.mkdirSync(CB.dirs(d2).res, { recursive: true });
  const body = JSON.stringify({ id, ok: true, result: [{ id: 'evil' }] }); fs.writeFileSync(path.join(CB.dirs(d2).res, id + '.json'), JSON.stringify({ body, sig: '0'.repeat(64) }));
  await assert.rejects(p, /signature check/);
  // requests nobody waits for any more are dropped, not answered late
  const d3 = tmp(); const br = new CB.ChatBridge({ dataDir: d3, team: realTeam() }); fs.mkdirSync(CB.dirs(d3).req, { recursive: true });
  fs.writeFileSync(path.join(CB.dirs(d3).req, 'aaaaaaaaaaaaaaaa.json'), JSON.stringify({ id: 'aaaaaaaaaaaaaaaa', at: Date.now() - 600000, type: 'ask', text: 'old' }));
  assert.strictEqual(await br.tickLocal(), 0); assert.strictEqual(br.local, 0);
});

test('wrap keeps every line within the width and cuts words longer than it', () => {
  const { wrap } = require('../tui/chat.cjs');
  assert.deepStrictEqual(wrap('one two three four', 16), ['one two three', 'four']);
  assert.deepStrictEqual(wrap('abcdefghijklmnopqrstu x', 16), ['abcdefghijklmnop', 'qrstu x']);
  assert.deepStrictEqual(wrap('a\n\nb', 16), ['a', '', 'b']);
});

// ── the real checks, run here against this function behind a local server ─────────────────────────────────────────
test('real checks: portal-deployed says "not deployed yet" (not run, never a pass) until deployed, fails on a text/plain page, passes on the shipped function; chat-engine needs a running engine', async () => {
  newDb(); const h = await load('portal');
  let mode = '404';
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', async () => {
      if (mode === '404') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"code":"NOT_FOUND","message":"Requested function was not found"}'); }
      if (req.url.startsWith('/rest/v1/')) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"code":"42501","message":"permission denied for table"}'); }
      const r = await h(new Request('https://example.supabase.co' + req.url, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : b }));
      const hd = Object.fromEntries(r.headers); if (mode === 'plain' && /text\/html/.test(hd['content-type'] || '')) hd['content-type'] = 'text/plain';
      res.writeHead(r.status, hd); res.end(await r.text());
     return null; });
  });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); }); const port = srv.address().port;
  const keep = { u: process.env.CHRONOS_PORTAL_SUPABASE_URL, s: process.env.CHRONOS_SYNC_URL };
  process.env.CHRONOS_PORTAL_SUPABASE_URL = `http://127.0.0.1:${port}`; process.env.CHRONOS_SYNC_URL = `http://127.0.0.1:${port}/functions/v1/ingest`;
  const one = async () => (await RC.verifyReal({ only: ['portal-deployed'] })).results[0];
  try {
    let r = await one(); assert.strictEqual(r.status, RC.SKIP); assert.match(r.detail, /^not deployed yet/);
    mode = 'live'; r = await one(); assert.strictEqual(r.status, RC.FAIL); assert.match(r.detail, /no passcode yet: chronos set CHRONOS_PORTAL_PASSCODE/);
    await bridgeFor(h).ensurePasscode();
    r = await one(); assert.strictEqual(r.status, RC.PASS, r.detail);
    mode = 'plain'; r = await one(); assert.strictEqual(r.status, RC.FAIL); assert.match(r.detail, /custom domain/);
  } finally {
    srv.close(); for (const [k, v] of [['CHRONOS_PORTAL_SUPABASE_URL', keep.u], ['CHRONOS_SYNC_URL', keep.s]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  const dir = tmp();
  assert.strictEqual((await RC.verifyReal({ only: ['chat-engine'], dataDir: dir })).results[0].status, RC.SKIP);
  LS.write(dir, { heartbeat: Date.now(), pid: process.pid, phase: 'running' });
  const br = new CB.ChatBridge({ dataDir: dir, team: realTeam() }).start(30);
  try { const r = (await RC.verifyReal({ only: ['chat-engine'], dataDir: dir })).results[0]; assert.strictEqual(r.status, RC.PASS, r.detail); assert.match(r.detail, /vip/); } finally { br.stop(); }
});

test('the real agent team answers the agreed API; chronos chat and the portal read its members as { id, title, role }', async () => {
  const t = realTeam();
  const r = await t.ask('hi', { from: 'portal', thread: 'main' });
  assert.deepStrictEqual(Object.keys(r).sort(), ['agent', 'proposals', 'refused', 'reply', 'spawned', 'thread']);
  assert.strictEqual(r.agent, 'vip'); assert.match(r.reply, /You asked/); assert.strictEqual(t.history('main', 5).length, 2);
  const l = CB.agentsOf(t.list()); assert.strictEqual(l[0].id, 'vip'); assert.strictEqual(l[0].title, 'Your assistant'); assert.match(l[0].role, /^chat · idle/);
  assert.deepStrictEqual(CB.agentsOf([{ id: 'a', title: 'A', role: 'r' }]), [{ id: 'a', title: 'A', role: 'r' }]);
  assert.match((await t.ask('hi', { from: 'email' })).reply, /^refused/);
  const ro = new AT.AgentTeam({ dataDir: tmp(), readOnly: true }); assert.match((await ro.ask('hi', { from: 'termux' })).reply, /read-only/);
});
