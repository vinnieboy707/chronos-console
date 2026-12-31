// PURPOSE: The Supabase triggers migration (ingest/chronos-console/server/migrations/2026-12-14-supabase-triggers.sql) run on a.
// The Supabase triggers migration (ingest/chronos-console/server/migrations/2026-12-14-supabase-triggers.sql) run on a
// real Postgres, not read as text. A throwaway cluster is started in a temp folder. The approvals, reports and devices
// tables are taken from server/schema.sql itself (the deployed baseline), so the trigger and the functions are tested
// against the real definitions. The only stand-ins are the Supabase pieces a plain Postgres lacks: the anon,
// authenticated and service_role roles, the pg_cron job table, Vault's decrypted_secrets view and pg_net's
// net.http_post (which here records the request instead of sending it). Their real counterpart is the live project:
// after this migration is applied there, approving a proposal in the portal shows a row in net._http_response and the
// engine's log says it read the decision on the push (chronos status → relay.decisions.pushes).
//
// When no Postgres server binaries are on this machine the suite says so and names the folder it looked in; it does
// not pass by skipping silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIGRATION = join(ROOT, 'ingest/chronos-console/server/migrations/2026-12-14-supabase-triggers.sql');
const SCHEMA = join(ROOT, 'ingest/chronos-console/server/schema.sql');
const PG_ROOT = process.env.PG_BIN_ROOT || '/usr/lib/postgresql';

function findBin() {
  if (process.env.PG_BIN && existsSync(join(process.env.PG_BIN, 'initdb'))) return process.env.PG_BIN;
  if (!existsSync(PG_ROOT)) return null;
  const versions = readdirSync(PG_ROOT).filter((v) => existsSync(join(PG_ROOT, v, 'bin', 'initdb'))).sort((a, b) => Number(b) - Number(a));
  return versions.length ? join(PG_ROOT, versions[0], 'bin') : null;
}
const BIN = findBin();
const NO_PG = BIN ? false : `no Postgres server binaries (initdb) under ${PG_ROOT} or PG_BIN; install postgresql to run this suite`;

// one `create table public.<name> (...);` block from the deployed baseline, as written there
function tableFromSchema(name) {
  const s = readFileSync(SCHEMA, 'utf8');
  const start = s.indexOf(`create table public.${name} (`);
  assert.ok(start >= 0, `server/schema.sql still defines public.${name}`);
  const end = s.indexOf('\n);', start);
  return s.slice(start, end + 3);
}

const STANDINS = `
create extension if not exists pgcrypto;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as
  $$ insert into cron.job (jobname, schedule, command) values (n, s, c)
     on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create schema vault;
create table vault.standin_secrets (name text primary key, decrypted_secret text);
create view vault.decrypted_secrets as select name, decrypted_secret from vault.standin_secrets;
create schema net;
create table net.standin_requests (id bigserial primary key, url text, headers jsonb, body jsonb);
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 5000)
  returns bigint language sql as $$ insert into net.standin_requests (url, headers, body) values (url, headers, body) returning id $$;
`;

let dir; let port;
const psql = (sql, { role } = {}) => {
  const r = spawnSync(join(BIN, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', (role ? `set role ${role}; ` : '') + sql], { encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() };
};
const one = (sql, opts) => { const r = psql(sql, opts); assert.ok(r.ok, r.err); return r.out; };
const json = (sql, opts) => JSON.parse(one(sql, opts));
const applyFile = (file) => {
  const r = spawnSync(join(BIN, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { encoding: 'utf8' });
  return { ok: r.status === 0, err: r.stderr.trim() };
};
const REF = 'ab'.repeat(16);
const DEV = '11111111-2222-3333-4444-555555555555';
const EVT = 'cd'.repeat(16);

test('supabase triggers migration on a real Postgres', { skip: NO_PG }, async (t) => {
  dir = mkdtempSync(join(tmpdir(), 'sbtrig-pg-'));
  port = 20000 + Math.floor(Math.random() * 20000);
  const init = spawnSync(join(BIN, 'initdb'), ['-D', join(dir, 'data'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8'], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  const start = spawnSync(join(BIN, 'pg_ctl'), ['-D', join(dir, 'data'), '-o', `-k ${dir} -p ${port} -c listen_addresses=''`, '-w', 'start', '-l', join(dir, 'log')], { encoding: 'utf8' });
  assert.equal(start.status, 0, start.stderr);
  t.after(() => {
    spawnSync(join(BIN, 'pg_ctl'), ['-D', join(dir, 'data'), '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
  });
  one(STANDINS + ['approvals', 'reports', 'devices'].map(tableFromSchema).join('\n'));
  one(`insert into public.devices (id, name, pubkey, code, status) values ('${DEV}', 'phone', '${'A'.repeat(44)}', '1234', 'approved')`);

  await t.test('applies, and applies again with nothing changed', () => {
    const first = applyFile(MIGRATION); assert.ok(first.ok, first.err);
    const second = applyFile(MIGRATION); assert.ok(second.ok, second.err);
    assert.equal(one("select count(*) from pg_trigger where tgname = 'approvals_decided_broadcast_trg'"), '1');
    assert.equal(one("select count(*) from cron.job where jobname = 'chronos-delivery-keys-prune'"), '1');
  });

  await t.test('a decision posts only its ref on chronos-decisions, once, and only to your own project', () => {
    one(`insert into public.approvals (agent, kind, title, detail, ref) values ('tuner', 'limit', 'raise tip share', '{}', '${REF}')`);
    // no Vault entries yet: the decision is saved and nothing is posted
    one(`update public.approvals set status = 'approved', decided_at = now() where ref = '${REF}'`);
    assert.equal(one("select count(*) from net.standin_requests"), '0');
    assert.equal(one(`select status from public.approvals where ref = '${REF}'`), 'approved');
    one("insert into vault.standin_secrets values ('realtime_url', 'https://abcdefghijklmnop.supabase.co'), ('realtime_key', 'sb_publishable_test')");
    const ref2 = 'ef'.repeat(16);
    one(`insert into public.approvals (agent, kind, title, detail, ref) values ('tuner', 'limit', 'second', '{}', '${ref2}')`);
    one(`update public.approvals set title = 'renamed' where ref = '${ref2}'`); // not a decision: nothing posted
    assert.equal(one("select count(*) from net.standin_requests"), '0');
    one(`update public.approvals set status = 'denied', decided_at = now() where ref = '${ref2}'`);
    const req = json("select row_to_json(r) from net.standin_requests r");
    assert.equal(req.url, 'https://abcdefghijklmnop.supabase.co/realtime/v1/api/broadcast');
    assert.equal(req.headers.apikey, 'sb_publishable_test');
    assert.deepEqual(req.body, { messages: [{ topic: 'chronos-decisions', event: 'decided', payload: { ref: ref2 }, private: false }] }, 'the ref and nothing else');
    one(`update public.approvals set applied_at = now(), applied_result = 'denied: nothing changed' where ref = '${ref2}'`); // the engine's ack
    one(`update public.approvals set status = 'denied' where ref = '${ref2}'`); // the same status again
    assert.equal(one("select count(*) from net.standin_requests"), '1', 'one post per decision');
    // a Vault address that is not a Supabase project: the key is never sent there, and the decision still saves
    one("update vault.standin_secrets set decrypted_secret = 'https://evil.example' where name = 'realtime_url'");
    const ref3 = '01'.repeat(16);
    one(`insert into public.approvals (agent, kind, title, detail, ref) values ('tuner', 'limit', 'third', '{}', '${ref3}')`);
    one(`update public.approvals set status = 'approved' where ref = '${ref3}'`);
    assert.equal(one("select count(*) from net.standin_requests"), '1');
    assert.equal(one(`select status from public.approvals where ref = '${ref3}'`), 'approved');
  });

  await t.test('a push that fails never undoes your decision', () => {
    one("update vault.standin_secrets set decrypted_secret = 'https://abcdefghijklmnop.supabase.co' where name = 'realtime_url'");
    one("create or replace function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 5000) returns bigint language plpgsql as $$ begin raise exception 'pg_net queue full'; end $$");
    const ref4 = '02'.repeat(16);
    one(`insert into public.approvals (agent, kind, title, detail, ref) values ('tuner', 'limit', 'fourth', '{}', '${ref4}')`);
    const r = psql(`update public.approvals set status = 'approved' where ref = '${ref4}'`);
    assert.ok(r.ok, r.err); assert.match(r.err, /chronos_decision_broadcast: pg_net queue full/);
    assert.equal(one(`select status from public.approvals where ref = '${ref4}'`), 'approved');
  });

  await t.test('an alert redelivered with the same event_id is kept once; the alert and its key are kept together or not at all', () => {
    const rep = `'{"title":"Chronos needs you: engine stalled","critical":true,"body":{"kind":"escalated"}}'::jsonb`;
    assert.deepEqual(json(`select public.chronos_alert_once('${DEV}', '${EVT}', ${rep})`, { role: 'service_role' }), { ok: true, duplicate: false });
    assert.deepEqual(json(`select public.chronos_alert_once('${DEV}', '${EVT}', ${rep})`, { role: 'service_role' }), { ok: true, duplicate: true });
    assert.equal(one("select count(*) from public.reports where kind = 'alert'"), '1');
    assert.equal(one("select critical from public.reports"), 't');
    assert.equal(json(`select public.chronos_alert_once('${DEV}', 'short', ${rep})`).code, 'bad_event_id');
    assert.equal(json(`select public.chronos_alert_once('${DEV}', '${'0'.repeat(32)}', '{}'::jsonb)`).code, 'bad_report');
    // the report insert fails (a title the table refuses): the key is not kept either, so a retry can still apply it
    const bad = psql(`select public.chronos_alert_once('${DEV}', '${'9'.repeat(32)}', '{"title":"x","critical":"maybe"}'::jsonb)`);
    assert.equal(bad.ok, false);
    assert.equal(one(`select count(*) from public.delivery_keys where key = '${'9'.repeat(32)}'`), '0');
  });

  await t.test('signed-out visitors and the portal read no keys and cannot call the doors', () => {
    for (const role of ['anon', 'authenticated']) {
      const r = psql('select count(*) from public.delivery_keys', { role }); assert.equal(r.ok, false); assert.match(r.err, /permission denied/);
      const c = psql(`select public.chronos_alert_once('${DEV}', '${'7'.repeat(32)}', '{"title":"x"}'::jsonb)`, { role }); assert.equal(c.ok, false); assert.match(c.err, /permission denied/);
    }
    // the ingest function records a written batch_id as the service role, and a second record of it changes nothing
    one(`insert into public.delivery_keys (fn, device, key) values ('ingest', '${DEV}', '${'a'.repeat(24)}.0') on conflict do nothing`, { role: 'service_role' });
    one(`insert into public.delivery_keys (fn, device, key) values ('ingest', '${DEV}', '${'a'.repeat(24)}.0') on conflict do nothing`, { role: 'service_role' });
    assert.equal(one("select count(*) from public.delivery_keys where fn = 'ingest'"), '1');
    assert.equal(psql(`insert into public.delivery_keys (fn, device, key) values ('ingest', '${DEV}', 'not-a-key')`).ok, false);
  });

  await t.test('keys older than 7 days are pruned', () => {
    one(`insert into public.delivery_keys (fn, device, key, received_at) values ('alerts', '${DEV}', '${'5'.repeat(32)}', now() - interval '8 days')`);
    assert.equal(one('select public.chronos_delivery_keys_prune()'), '1');
    assert.equal(one(`select count(*) from public.delivery_keys where key = '${EVT}'`), '1', 'a fresh key stays');
  });
});
