'use strict';
// Portal grants (ported from Freebuff 2.9.72–2.9.75): server/schema.sql revokes anon on every table and view it
// creates and takes anon out of the default privileges, and verify-real's portal-grants check compares the deployed
// database with that promise. A relation a signed-out visitor may select is a leak even when it returns no rows.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const G = require('../lib/grants.cjs');
const RC = require('../lib/realcheck.cjs');

test('server/schema.sql revokes anon on every relation it creates; the pending fix closes the default privileges for later tables', () => {
  const exp = G.expected();
  assert.ok(exp.relations.length >= 20, `only ${exp.relations.length} relations found`);
  assert.deepStrictEqual(exp.relations.filter((r) => r.anonOpen !== false).map((r) => `${r.name} (${r.kind})`), [], 'each relation is revoked from anon');
  // the catch-all revoke waits in server/pending until the owner deploys it (the shipped schema must be the deployed one)
  const flat = fs.readFileSync(path.join(__dirname, '..', 'server', 'pending', 'anon-default-privileges.sql'), 'utf8').replace(/\s+/g, ' ');
  assert.match(flat, /revoke all on all tables in schema public from anon;/);
  assert.match(flat, /revoke all on all sequences in schema public from anon;/);
  assert.match(flat, /alter default privileges in schema public revoke all on tables from anon;/, 'a table created later must not start readable');
  assert.match(flat, /alter default privileges in schema public revoke all on sequences from anon;/);
  assert.doesNotMatch(flat, /alter default privileges[^;]*\bgrant\b[^;]*\banon\b/i);
  // the parser itself: a view with no revoke is named, and a later grant to anon re-opens a revoked table
  const leaky = G.expected('create or replace view public.leaky as select 1;');
  assert.deepStrictEqual(leaky.relations.map((r) => r.anonOpen), [null]);
  assert.match(G.report(G.differences(leaky, [])).join('; '), /server\/schema\.sql creates leaky \(view\) and never revokes anon on it/);
  assert.strictEqual(G.expected('create table public.t (id int); revoke all on public.t from anon, authenticated; grant select on public.t to anon;').relations[0].anonOpen, true);
});

// stand-in for your Supabase project's REST endpoint; its real counterpart is verify-real's portal-grants
function fakePortal(mode) {
  return http.createServer((q, r) => {
    const t = q.url.split('/rest/v1/')[1].split('?')[0];
    if (mode.now === 'refused') { r.writeHead(401); return r.end('{"message":"Invalid API key"}'); }
    if (mode.now === 'leak' && t === 'payouts') { r.writeHead(200); return r.end('[{"amount_usd":1}]'); }
    if (mode.now === 'leak' && t === 'heartbeats') { r.writeHead(200); return r.end('[]'); }
    r.writeHead(401); r.end('{"code":"42501","message":"permission denied for table ' + t + '"}');
   return null; });
}

test('portal-grants: closed passes; a selectable relation fails with the schema\'s own revoke; a refused key is not run', async () => {
  const mode = { now: 'closed' };
  const srv = fakePortal(mode);
  await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-grants-'));
  process.env.CHRONOS_PORTAL_SUPABASE_URL = 'http://127.0.0.1:' + srv.address().port;
  try {
    const run = () => RC.CHECKS['portal-grants'].run({ dataDir });
    const ok = await run();
    assert.strictEqual(ok.status, RC.PASS, ok.detail);
    assert.ok(!fs.existsSync(path.join(dataDir, 'live', 'grants.sql')), 'a closed database leaves no block to paste');
    mode.now = 'leak';
    const leak = await run();
    assert.strictEqual(leak.status, RC.FAIL);
    assert.match(leak.detail, /may still select 2 of the \d+ relations/, 'the empty-but-selectable one counts too');
    assert.match(leak.detail, /1 of them return rows now \(payouts\)/);
    assert.match(leak.detail, /paste this into the deployed database[\s\S]*\nrevoke all on public\.payouts from anon, authenticated;/, 'the fix is printed, statement by statement');
    const block = fs.readFileSync(path.join(dataDir, 'live', 'grants.sql'), 'utf8');
    assert.match(block, /^revoke all on public\.\w+ from anon, authenticated;\n/, 'the fix file opens with a revoke, verbatim from the schema');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'live', 'grants.json'), 'utf8')).status, 'fail');
    mode.now = 'refused';
    const ref = await run();
    assert.strictEqual(ref.status, RC.SKIP, 'a refused key is never reported as 26 broken tables');
    assert.match(ref.detail, /CHRONOS_PORTAL_PUBLISHABLE_KEY/);
  } finally { delete process.env.CHRONOS_PORTAL_SUPABASE_URL; srv.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});
