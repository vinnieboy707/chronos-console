// PURPOSE: The project loop migration (ingest/chronos-console/server/migrations/2026-12-14-project-loop.sql) run on a real.
// The project loop migration (ingest/chronos-console/server/migrations/2026-12-14-project-loop.sql) run on a real
// Postgres, not read as text. A throwaway cluster is started in a temp folder; the only stand-ins are the four
// Supabase pieces a plain Postgres lacks (the anon, authenticated and service_role roles, auth.jwt() and auth.role(),
// the pg_cron job table, the supabase_realtime publication). Their real counterpart is the live project: after this
// migration is applied there, `chronos migrate` is followed by the checks in the pull request that adds this file.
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
const MIGRATION = join(ROOT, 'ingest/chronos-console/server/migrations/2026-12-14-project-loop.sql');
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

// is_owner() exactly as the deployed baseline defines it, so the policies are tested against the real definition
function isOwnerFromSchema() {
  const s = readFileSync(SCHEMA, 'utf8');
  const start = s.indexOf('CREATE OR REPLACE FUNCTION public.is_owner()');
  const end = s.indexOf('$function$', s.indexOf('$function$', start) + 1);
  assert.ok(start >= 0 && end > start, 'server/schema.sql still defines public.is_owner()');
  return s.slice(start, end + '$function$'.length) + ';';
}

const STANDINS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as
  $$ insert into cron.job (jobname, schedule, command) values (n, s, c)
     on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create function cron.unschedule(n text) returns boolean language sql as
  $$ with d as (delete from cron.job where jobname = n returning 1) select exists (select 1 from d) $$;
create publication supabase_realtime;
`;

let dir;
let port;
const psql = (sql, { role, claims } = {}) => {
  const pre = [];
  if (claims) pre.push(`set request.jwt.claims = '${JSON.stringify(claims)}';`);
  if (role) pre.push(`set role ${role};`);
  const r = spawnSync(join(BIN, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', pre.join(' ') + sql], { encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() };
};
const one = (sql, opts) => {
  const r = psql(sql, opts);
  assert.ok(r.ok, r.err);
  return r.out;
};
const json = (sql, opts) => JSON.parse(one(sql, opts));
const applyFile = (file) => {
  const r = spawnSync(join(BIN, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { encoding: 'utf8' });
  return { ok: r.status === 0, err: r.stderr.trim() };
};

const OWNER = { role: 'authenticated', app_metadata: { role: 'owner' } };
const STRANGER = { role: 'authenticated', app_metadata: {} };

test('project loop migration on a real Postgres', { skip: NO_PG }, async (t) => {
  dir = mkdtempSync(join(tmpdir(), 'loop-pg-'));
  port = 20000 + Math.floor(Math.random() * 20000);
  const init = spawnSync(join(BIN, 'initdb'), ['-D', join(dir, 'data'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8'], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  const start = spawnSync(join(BIN, 'pg_ctl'), ['-D', join(dir, 'data'), '-o', `-k ${dir} -p ${port} -c listen_addresses=''`, '-w', 'start', '-l', join(dir, 'log')], { encoding: 'utf8' });
  assert.equal(start.status, 0, start.stderr);
  t.after(() => {
    spawnSync(join(BIN, 'pg_ctl'), ['-D', join(dir, 'data'), '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
  });
  one(STANDINS + isOwnerFromSchema());

  await t.test('applies, and applies again with nothing changed', () => {
    const first = applyFile(MIGRATION);
    assert.ok(first.ok, first.err);
    const second = applyFile(MIGRATION);
    assert.ok(second.ok, second.err);
    assert.equal(one('select count(*) from public.loop_projects'), '6');
    assert.equal(one("select count(*) from cron.job where jobname = 'chronos-loop-prune'"), '1');
    assert.equal(one("select string_agg(tablename, ',' order by tablename) from pg_publication_tables where pubname = 'supabase_realtime'"), 'project_events,project_instructions');
  });

  await t.test('an event is stored once per idempotency key, and every refusal names its reason', () => {
    const a = json(`select public.loop_event_write('chronos', 'heartbeat', 'info', 'shadow', 'beat', '{"v":"2.9.99"}', null, 'beat-1')`);
    assert.equal(a.ok, true);
    assert.equal(a.duplicate, false);
    const b = json(`select public.loop_event_write('chronos', 'heartbeat', 'info', 'shadow', 'beat', '{}', null, 'beat-1')`);
    assert.deepEqual([b.ok, b.duplicate, b.id], [true, true, a.id]);
    assert.equal(one("select count(*) from public.project_events where idempotency_key = 'beat-1'"), '1');
    assert.equal(json(`select public.loop_event_write('nobody', 'status', 'info', 'live', '', '{}')`).code, 'unknown_project');
    assert.equal(json(`select public.loop_event_write('portal', 'heartbeat', 'info', 'live', '', '{}')`).code, 'kind_not_allowed');
    assert.equal(json(`select public.loop_event_write('chronos', 'status', 'info', null, '', '{}')`).code, 'bad_mode');
    assert.equal(json(`select public.loop_event_write('chronos', 'status', 'loud', 'live', '', '{}')`).code, 'bad_field');
    assert.equal(json(`select public.loop_event_write('chronos', 'status', 'info', 'live', '', '[1]')`).code, 'bad_field');
  });

  await t.test('one open instruction per action, closed once by its own project, and the close is the feedback', () => {
    const a = json(`select public.loop_instruction_write('chronos', 'honeycomb', 'restart', 'no heartbeat', '{}')`);
    assert.equal(a.ok, true);
    const again = json(`select public.loop_instruction_write('chronos', 'honeycomb', 'restart', 'still none', '{}')`);
    assert.deepEqual([again.ok, again.code, again.id], [false, 'already_open', a.id]);
    assert.equal(json(`select public.loop_instruction_close(${a.id}, 'keeper', 'done', '{}')`).code, 'not_yours');
    assert.equal(json(`select public.loop_instruction_close(${a.id}, 'chronos', 'open', '{}')`).code, 'bad_status');
    const done = json(`select public.loop_instruction_close(${a.id}, 'chronos', 'done', '{"restarted":true}')`);
    assert.equal(done.ok, true);
    assert.equal(one(`select result ->> 'restarted' from public.project_instructions where id = ${a.id}`), 'true');
    assert.equal(json(`select public.loop_instruction_close(${a.id}, 'chronos', 'refused', '{}')`).code, 'already_closed');
    assert.equal(json(`select public.loop_instruction_write('chronos', 'honeycomb', 'restart', 'again', '{}')`).ok, true);
    assert.equal(json(`select public.loop_instruction_write('nobody', 'owner', 'restart', '', '{}')`).code, 'unknown_project');
  });

  await t.test('the owner reads and instructs; a stranger and a signed-out visitor get nothing', () => {
    assert.notEqual(one('select count(*) from public.project_events', { role: 'authenticated', claims: OWNER }), '0');
    const o = json(`select public.loop_instruction_write('keeper', 'honeycomb', 'halt', 'owner says stop', '{}')`, { role: 'authenticated', claims: OWNER });
    assert.equal(o.ok, true);
    assert.equal(one(`select from_actor from public.project_instructions where id = ${o.id}`), 'owner');
    assert.equal(one('select count(*) from public.project_events', { role: 'authenticated', claims: STRANGER }), '0');
    assert.equal(json(`select public.loop_instruction_write('keeper', 'owner', 'tune', '', '{}')`, { role: 'authenticated', claims: STRANGER }).code, 'not_owner');
    const anon = psql('select count(*) from public.project_events', { role: 'anon' });
    assert.equal(anon.ok, false);
    assert.match(anon.err, /permission denied/);
    const forged = psql(`select public.loop_event_write('chronos', 'status', 'info', 'live', '', '{}')`, { role: 'authenticated', claims: OWNER });
    assert.equal(forged.ok, false);
    assert.match(forged.err, /permission denied/);
    const close = psql('select public.loop_instruction_close(1, \'chronos\', \'done\', \'{}\')', { role: 'authenticated', claims: OWNER });
    assert.equal(close.ok, false);
    // the server functions (ingest, relay-agent) call the doors as service_role, and the doors let them in
    const server = { role: 'service_role' };
    assert.equal(json(`select public.loop_event_write('keeper', 'status', 'info', 'shadow', 'from the server', '{}')`, { role: 'service_role', claims: server }).ok, true);
    const si = json(`select public.loop_instruction_write('keeper', 'honeycomb', 'tune', 'server side', '{}')`, { role: 'service_role', claims: server });
    assert.equal(si.ok, true);
    assert.equal(one(`select from_actor from public.project_instructions where id = ${si.id}`), 'honeycomb');
    assert.equal(json(`select public.loop_instruction_close(${si.id}, 'keeper', 'refused', '{"why":"outside allowlist"}')`, { role: 'service_role', claims: server }).ok, true);
  });

  await t.test('health names each project state', () => {
    one(`select public.loop_event_write('research', 'heartbeat', 'info', 'live', 'beat', '{}')`);
    one(`select public.loop_event_write('research', 'finding', 'error', 'live', 'rpc failed', '{}')`);
    const rows = Object.fromEntries(one('select project, state from public.loop_health order by project').split('\n').map((l) => l.split('|')));
    assert.equal(rows.chronos, 'ok');
    assert.equal(rows.keeper, 'quiet');
    assert.equal(rows.portal, 'unwatched');
    assert.equal(rows.research, 'errors');
    one("update public.loop_projects set enabled = false where project = 'relay'");
    assert.equal(one("select state from public.loop_health where project = 'relay'"), 'disabled');
    assert.equal(json(`select public.loop_event_write('relay', 'status', 'info', 'live', '', '{}')`).code, 'project_disabled');
  });

  await t.test('retention removes old events and old closed instructions, never an open one', () => {
    one("insert into public.project_events (ts, project, kind, severity, mode) values (now() - interval '40 days', 'chronos', 'status', 'info', 'live')");
    one("insert into public.project_instructions (created_at, to_project, from_actor, action) values (now() - interval '200 days', 'research', 'owner', 'old_open')");
    one("insert into public.project_instructions (created_at, to_project, from_actor, action, status, closed_at) values (now() - interval '200 days', 'research', 'owner', 'old_done', 'done', now() - interval '100 days')");
    const r = json('select public.chronos_loop_prune()');
    assert.deepEqual(r, { project_events: 1, project_instructions: 1 });
    assert.equal(one("select count(*) from public.project_instructions where action = 'old_open'"), '1');
  });
});
