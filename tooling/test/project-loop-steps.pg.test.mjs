// PURPOSE: The project loop's later steps on a real Postgres, not read as text: step 3 (server/migrations/2026-12-15-loop-feedback.sql,.
// The project loop's later steps on a real Postgres, not read as text: step 3 (server/migrations/2026-12-15-loop-feedback.sql,
// the timer that opens instructions, emails and expires), step 4 (2026-12-15-income-ledger.sql, income booked from
// confirmed executions), step 5 (2026-12-15-loop-devices.sql, each device speaks for one project) and step 9
// (2026-12-15-loop-join.sql, a new project joins; cascade is the first), applied after step 1 (2026-12-14-project-loop.sql), in filename order, twice. A throwaway
// cluster is started in a temp folder.
//
// The reports, executions, revenue_entries and devices tables (with their row-level security, policies and grants), the email path (email_log, chronos_email, the chronos_email_report trigger) and is_owner() are taken
// from server/schema.sql itself (the deployed baseline), so an alert the loop files is tested against the real trigger
// that emails it. The only stand-ins are the Supabase pieces a plain Postgres lacks: the anon, authenticated and
// service_role roles, auth.jwt()/auth.role() and auth.users, the pg_cron job table, the supabase_realtime publication,
// Vault's decrypted_secrets view and pg_net's net.http_post (which here records the request instead of sending it).
// Their real counterpart is the live project: after deploy/loop-deploy.sh applies these files there, its own check reads
// loop_health and cron.job, and an alert the loop files shows a row in email_log with sent = true.
//
// When no Postgres server binaries are on this machine the suite says so and names the folder it looked in; it does
// not pass by skipping silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIG = join(ROOT, 'ingest/chronos-console/server/migrations');
const LOOP_FILES = ['2026-12-14-project-loop.sql', '2026-12-15-income-ledger.sql', '2026-12-15-loop-devices.sql', '2026-12-15-loop-feedback.sql', '2026-12-15-loop-join.sql'];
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

const schema = () => readFileSync(SCHEMA, 'utf8');
// one `create table public.<name> (...);` block from the deployed baseline, as written there
function tableFromSchema(name) {
  const s = schema();
  const start = s.indexOf(`create table public.${name} (`);
  assert.ok(start >= 0, `server/schema.sql still defines public.${name}`);
  return s.slice(start, s.indexOf('\n);', start) + 3);
}
// a table's row-level security, policies, revokes and grants, each statement exactly as the baseline writes it
function accessFromSchema(name) {
  const re = new RegExp(`^(alter table|create policy \\w+ on|revoke all on|grant [a-z, ()_]+ on) public\\.${name} .*;$`, 'i');
  const lines = schema().split('\n').filter((l) => re.test(l));
  assert.ok(lines.length >= 3, `server/schema.sql still sets the access of public.${name}`);
  return lines.join('\n');
}
function isOwnerFromSchema() {
  const s = schema();
  const start = s.indexOf('CREATE OR REPLACE FUNCTION public.is_owner()');
  const end = s.indexOf('$function$', s.indexOf('$function$', start) + 1);
  assert.ok(start >= 0 && end > start, 'server/schema.sql still defines public.is_owner()');
  return s.slice(start, end + '$function$'.length) + ';';
}
// the email path exactly as the baseline defines it: email_log, chronos_email, chronos_email_report and its trigger
// (the `create extension pg_net` line is the one piece left out: net.http_post is the stand-in below)
function emailPathFromSchema() {
  const s = schema();
  const start = s.indexOf('create table public.email_log (');
  const trig = 'create trigger chronos_email_report after insert on public.reports for each row execute function public.chronos_email_report();';
  const end = s.indexOf(trig);
  assert.ok(start >= 0 && end > start, 'server/schema.sql still defines the email path (email_log … chronos_email_report)');
  return s.slice(start, end + trig.length);
}

const STANDINS = `
create extension if not exists pgcrypto;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_app_meta_data jsonb, created_at timestamptz default now());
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
create schema vault;
create table vault.standin_secrets (name text primary key, decrypted_secret text);
create view vault.decrypted_secrets as select name, decrypted_secret from vault.standin_secrets;
create schema net;
create table net.standin_requests (id bigserial primary key, url text, headers jsonb, body jsonb);
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 5000)
  returns bigint language sql as $$ insert into net.standin_requests (url, headers, body) values (url, headers, body) returning id $$;
`;

let dir; let port;
const psql = (sql, { role, claims } = {}) => {
  const pre = [];
  if (claims) pre.push(`set request.jwt.claims = '${JSON.stringify(claims)}';`);
  if (role) pre.push(`set role ${role};`);
  const r = spawnSync(join(BIN, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', pre.join(' ') + sql], { encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() };
};
const one = (sql, opts) => { const r = psql(sql, opts); assert.ok(r.ok, r.err); return r.out; };
const json = (sql, opts) => JSON.parse(one(sql, opts));
const applyFile = (file) => {
  const r = spawnSync(join(BIN, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { encoding: 'utf8' });
  return { ok: r.status === 0, err: r.stderr.trim() };
};
const applySql = (sql) => { const f = join(dir, `inline-${Math.random().toString(16).slice(2)}.sql`); writeFileSync(f, sql); const r = applyFile(f); assert.ok(r.ok, r.err); };
// an event as old as the test needs: the doors stamp now(), so the clock is moved on the row afterwards
const eventAt = (project, kind, severity, mode, ago, payload = {}) => {
  const w = json(`select public.loop_event_write('${project}', '${kind}', '${severity}', '${mode}', 'test', '${JSON.stringify(payload)}'::jsonb)`);
  assert.equal(w.ok, true, JSON.stringify(w));
  one(`update public.project_events set ts = now() - interval '${ago}' where id = ${w.id}`);
  return w.id;
};
const feedback = () => json('select public.loop_feedback()');
const TX = (n) => '0x' + String(n).padStart(64, 'a');
const OWNER = { role: 'authenticated', app_metadata: { role: 'owner' } };
const DEV_OLD = '11111111-1111-4111-8111-111111111111';
const DEV_KEEPER = '22222222-2222-4222-8222-222222222222';
// what the ingest and decisions functions do for a loop request: read the signing device's project, then call the door
const projectOf = (id) => one(`select project from public.devices where id = '${id}'`);
const STRANGER = { role: 'authenticated', app_metadata: {} };
const open = (project, action) => one(`select count(*) from public.project_instructions where to_project = '${project}' and action = '${action}' and status = 'open'`);

test('project loop steps on a real Postgres', { skip: NO_PG }, async (t) => {
  dir = mkdtempSync(join(tmpdir(), 'loop-steps-pg-'));
  port = 20000 + Math.floor(Math.random() * 20000);
  const init = spawnSync(join(BIN, 'initdb'), ['-D', join(dir, 'data'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8'], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  const start = spawnSync(join(BIN, 'pg_ctl'), ['-D', join(dir, 'data'), '-o', `-k ${dir} -p ${port} -c listen_addresses=''`, '-w', 'start', '-l', join(dir, 'log')], { encoding: 'utf8' });
  assert.equal(start.status, 0, start.stderr);
  t.after(() => {
    spawnSync(join(BIN, 'pg_ctl'), ['-D', join(dir, 'data'), '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
  });
  applySql([STANDINS, isOwnerFromSchema(), ...['reports', 'executions', 'revenue_entries', 'devices'].flatMap((t) => [tableFromSchema(t), accessFromSchema(t)]), emailPathFromSchema(), ''].join('\n'));
  // a device enrolled before devices.project existed (as server/functions/release op enroll writes it)
  one(`insert into public.devices (id, name, pubkey, code, status) values ('${DEV_OLD}', 'chronos-engine@laptop', '${'A'.repeat(60)}', 'OLD1-OLD1', 'approved')`);
  // an execution confirmed before the ledger existed: the migration books it when it runs
  one(`insert into public.executions (tx_hash, sent_at, route_key, status, receipt_block, net_usd, profit_usd, gas_usd) values ('${TX(1)}', now() - interval '2 days', 'r1', 'success', 100, 12.5, 13, 0.5)`);
  // the email path's own inputs: a Resend key and the owner's address (stand-in values; the request is only recorded)
  one("insert into vault.standin_secrets values ('resend_api_key', 're_standin_0000000000'), ('alert_email', 'owner@example.invalid')");

  await t.test('every loop migration applies in filename order, and again with nothing changed', () => {
    for (let pass = 0; pass < 2; pass++) for (const f of LOOP_FILES) { const r = applyFile(join(MIG, f)); assert.ok(r.ok, `${f} (pass ${pass + 1}): ${r.err}`); }
    assert.equal(one("select schedule from cron.job where jobname = 'chronos-loop-feedback'"), '*/5 * * * *');
    assert.equal(one("select count(*) from cron.job where jobname like 'chronos-loop-%'"), '2');
    assert.equal(one("select count(*) from pg_trigger where tgname = 'income_on_execution'"), '1');
    for (const f of ['loop_feedback()', 'loop_alert(text, text, bigint, text, text, text)', 'loop_standby_for(text)', 'income_record_execution(text, integer)', 'income_on_execution()']) {
      assert.equal(one(`select has_function_privilege('authenticated', 'public.${f}', 'execute')`), 'f', `${f} is server-side only`);
    }
  });

  await t.test('step 3: a quiet chronos gets one restart naming its standby, and one email', () => {
    eventAt('chronos', 'heartbeat', 'info', 'shadow', '20 minutes', { service: 'chronos-engine@laptop', role: 'primary', acting: 'primary' });
    eventAt('chronos', 'heartbeat', 'info', 'shadow', '25 minutes', { service: 'chronos-engine@phone-b', role: 'standby', acting: 'standby' });
    eventAt('chronos', 'status', 'info', 'shadow', '30 minutes', { service: 'chronos-engine@phone-a', role: 'standby', acting: 'standby' });
    assert.equal(one("select state from public.loop_health where project = 'chronos'"), 'quiet');
    const r = feedback();
    assert.deepEqual(r.opened.map((x) => `${x.project}:${x.action}`), ['chronos:restart']);
    assert.equal(r.emails, 1);
    const ins = json("select row_to_json(i) from public.project_instructions i where to_project = 'chronos' and action = 'restart' and status = 'open'");
    assert.equal(ins.from_actor, 'loop');
    assert.equal(ins.payload.standby, 'chronos-engine@phone-a', 'the first standby by name, as lib/roles.cjs takes over');
    assert.deepEqual(ins.payload.candidates.map((c) => c.service), ['chronos-engine@phone-a', 'chronos-engine@phone-b']);
    assert.ok(ins.payload.quiet_seconds >= 1200);
    // the alert went through the real trigger and the real chronos_email: one email_log row, one recorded request
    assert.equal(one("select count(*) from public.reports where body ->> 'source' = 'loop' and critical"), '1');
    assert.equal(one("select count(*) from public.email_log where sent and subject like 'Loop: chronos is quiet%'"), '1');
    assert.equal(one("select count(*) from net.standin_requests where url = 'https://api.resend.com/emails'"), '1');
  });

  await t.test('step 3: a second run opens nothing new: one open instruction per project and action', () => {
    const r = feedback();
    assert.deepEqual(r.opened, []);
    assert.ok(r.not_opened.some((x) => x.project === 'chronos' && x.action === 'restart' && x.code === 'already_open'));
    assert.equal(r.emails, 0);
    assert.equal(open('chronos', 'restart'), '1');
  });

  await t.test('step 3: a project that never sent a heartbeat is not started, and the loop leaves it alone', () => {
    assert.equal(one("select state from public.loop_health where project = 'keeper'"), 'quiet');
    assert.equal(open('keeper', 'restart'), '0');
  });

  await t.test('step 3: errors ask the project to investigate, with its newest errors', () => {
    eventAt('research', 'heartbeat', 'info', 'live', '1 minute');
    eventAt('research', 'finding', 'error', 'live', '2 minutes', { rpc: 'timeout' });
    const r = feedback();
    assert.deepEqual(r.opened.map((x) => `${x.project}:${x.action}`), ['research:investigate']);
    const p = json("select payload from public.project_instructions where to_project = 'research' and action = 'investigate' and status = 'open'");
    assert.equal(p.errors_last_hour, 1);
    assert.equal(p.newest[0].kind, 'finding');
  });

  await t.test('step 3: an instruction left open past its limit escalates to honeycomb once, then expires', () => {
    one("update public.project_instructions set created_at = now() - interval '3 hours' where to_project = 'chronos' and action = 'restart' and status = 'open'");
    const r = feedback();
    assert.ok(r.opened.some((x) => x.project === 'honeycomb' && x.action === 'escalate'), JSON.stringify(r));
    const esc = json("select payload from public.project_instructions where to_project = 'honeycomb' and action = 'escalate' and status = 'open'");
    assert.deepEqual(esc.stuck.map((s) => s.project), ['chronos']);
    assert.equal(r.expired, 1);
    assert.equal(one("select status from public.project_instructions where to_project = 'chronos' and action = 'restart' order by id desc limit 1"), 'expired');
    assert.equal(one("select result ->> 'limit_hours' from public.project_instructions where to_project = 'chronos' and action = 'restart' order by id desc limit 1"), '2');
  });

  await t.test('step 3: a closed loop instruction cools down for the project\'s window; then one more restart, not emailed again within 24 h', () => {
    let r = feedback();
    assert.ok(r.not_opened.some((x) => x.project === 'chronos' && x.action === 'restart' && x.code === 'cooling_down'), JSON.stringify(r));
    assert.equal(open('chronos', 'restart'), '0');
    one("update public.project_instructions set closed_at = now() - interval '3 hours' where to_project = 'chronos' and action = 'restart'");
    r = feedback();
    assert.ok(r.opened.some((x) => x.project === 'chronos' && x.action === 'restart'));
    assert.equal(one("select count(*) from public.reports where body ->> 'project' = 'chronos' and body ->> 'action' = 'restart'"), '2', 'filed for the portal both times');
    assert.equal(one("select count(*) from public.reports where body ->> 'project' = 'chronos' and body ->> 'action' = 'restart' and critical"), '1', 'emailed once in 24 h');
  });

  await t.test('step 3: an engine closes its restart, and nothing the loop does reaches money', () => {
    const id = one("select id from public.project_instructions where to_project = 'chronos' and action = 'restart' and status = 'open'");
    assert.equal(json(`select public.loop_instruction_close(${id}, 'chronos', 'done', '{"handlers":["reinit"]}')`).ok, true);
    const src = readFileSync(join(MIG, '2026-12-15-loop-feedback.sql'), 'utf8').replace(/--[^\n]*/g, '');
    assert.doesNotMatch(src, /\b(executions|payouts|fee_ledger|chain_trade_intents|council_votes|approvals)\b/, 'the timer touches no money table');
  });

  await t.test('step 4: an execution confirmed before the ledger existed was booked once when the file ran (twice)', () => {
    const row = json(`select row_to_json(l) from public.income_ledger l where source_ref = '${TX(1)}'`);
    assert.deepEqual([row.business, row.mode, row.currency, Number(row.amount), Number(row.tax_reserve), Number(row.keep), row.tax_rate_bps], ['chronos', 'live', 'USD', 12.5, 3.75, 8.75, 3000]);
    assert.equal(one('select count(*) from public.income_ledger'), '1');
    assert.equal(one(`select count(*) from public.project_events where kind = 'income_recorded' and idempotency_key = 'income:${TX(1)}'`), '1');
  });

  await t.test('step 4: only a fill books income: pending, reverted, unpriced and a non-transaction never do', () => {
    one(`insert into public.executions (tx_hash, route_key, status) values ('${TX(2)}', 'r2', 'pending')`);
    one(`insert into public.executions (tx_hash, route_key, status, receipt_block, net_usd) values ('${TX(3)}', 'r3', 'reverted', 101, -0.4)`);
    one(`insert into public.executions (tx_hash, route_key, status, receipt_block) values ('${TX(4)}', 'r4', 'success', 102)`);
    one(`insert into public.executions (tx_hash, route_key, status, receipt_block, net_usd) values ('quote-not-a-tx', 'r5', 'success', 103, 99)`);
    one(`insert into public.executions (tx_hash, route_key, status, net_usd) values ('${TX(6)}', 'r6', 'success', 5)`);
    assert.equal(one('select count(*) from public.income_ledger'), '1');
    assert.equal(json(`select public.income_record_execution('quote-not-a-tx')`).code, 'not_a_transaction');
    assert.equal(json(`select public.income_record_execution('${TX(2)}')`).code, 'not_confirmed');
    assert.equal(json(`select public.income_record_execution('${TX(4)}')`).code, 'not_priced');
    assert.equal(json(`select public.income_record_execution('${TX(1)}', 12000)`).code, 'bad_tax_rate');
  });

  await t.test('step 4: a pending execution confirmed by its receipt books once; the upsert again books nothing', () => {
    one(`update public.executions set status = 'success', receipt_block = 104, net_usd = 0.333333 where tx_hash = '${TX(2)}'`);
    const row = json(`select row_to_json(l) from public.income_ledger l where source_ref = '${TX(2)}'`);
    assert.deepEqual([Number(row.amount), Number(row.tax_reserve), Number(row.keep)], [0.333333, 0.1, 0.233333], '30 % rounded up: the reserve is never short');
    // the ingest function upserts by tx_hash: the same row again, and a changed figure, book nothing new
    one(`insert into public.executions (tx_hash, route_key, status, receipt_block, net_usd) values ('${TX(2)}', 'r2', 'success', 104, 0.5) on conflict (tx_hash) do update set net_usd = excluded.net_usd, updated_at = now()`);
    assert.equal(one(`select count(*) from public.income_ledger where source_ref = '${TX(2)}'`), '1');
    assert.equal(one(`select amount from public.income_ledger where source_ref = '${TX(2)}'`), '0.333333', 'the first confirmed figure is kept');
    const ev = json(`select payload from public.project_events where kind = 'income_recorded' and idempotency_key = 'income:${TX(2)}'`);
    assert.deepEqual([ev.business, ev.currency, Number(ev.tax_reserve)], ['chronos', 'USD', 0.1]);
    assert.equal(one(`select mode from public.project_events where idempotency_key = 'income:${TX(2)}'`), 'live');
  });

  await t.test('step 4: a confirmed loss is booked too, with no tax reserve', () => {
    one(`insert into public.executions (tx_hash, route_key, status, receipt_block, net_usd) values ('${TX(7)}', 'r7', 'success', 105, -1.25)`);
    assert.deepEqual(one(`select amount || '|' || tax_reserve || '|' || keep from public.income_ledger where source_ref = '${TX(7)}'`), '-1.250000|0.000000|-1.250000');
  });

  await t.test('step 4: income_totals counts live only, by business and currency, with your Other income beside it', () => {
    // a shadow row stored for a comparison: never income
    one(`insert into public.income_ledger (business, source, source_ref, mode, currency, amount, tax_rate_bps, tax_reserve, keep) values ('chronos', 'execution', 'shadow-1', 'shadow', 'USD', 1000, 3000, 300, 700)`);
    one(`insert into public.revenue_entries (received_on, business, amount, currency, method, evidence) values ('2026-12-01', 'Cleaning', 100.01, 'USD', 'bank', 'invoice 17')`);
    one(`insert into public.revenue_entries (received_on, business, amount, currency, method, evidence, tax_reserved) values ('2026-12-02', 'Cleaning', 50, 'USD', 'bank', 'invoice 18', 20)`);
    const rows = Object.fromEntries(one(`select source || ':' || tax_reserve_rule, entries || '|' || amount || '|' || tax_reserve || '|' || keep from public.income_totals order by 1`, { role: 'authenticated', claims: OWNER }).split('\n').map((l) => l.split('|').length === 5 ? [l.split('|')[0], l.split('|').slice(1).join('|')] : [l, '']));
    assert.equal(rows['execution:tax_rate_bps of a positive amount, rounded up'], '3|11.583333|3.850000|7.733333', 'two confirmed gains and one confirmed loss; the shadow row left out');
    assert.equal(rows['manual:30 % split, rounded up to the cent'], '1|100.01|30.01|70.00');
    assert.equal(rows['manual:as entered'], '1|50.00|20.00|30.00');
    assert.equal(one(`select entries || '|' || amount from public.income_not_counted where mode = 'shadow'`, { role: 'authenticated', claims: OWNER }), '1|1000.000000');
  });

  await t.test('step 4: only the owner reads the ledger; nobody writes it but the door', () => {
    assert.equal(one('select count(*) from public.income_ledger', { role: 'authenticated', claims: STRANGER }), '0');
    assert.equal(one('select count(*) from public.income_totals', { role: 'authenticated', claims: STRANGER }), '0');
    const anon = psql('select count(*) from public.income_totals', { role: 'anon' });
    assert.equal(anon.ok, false); assert.match(anon.err, /permission denied/);
    const ins = psql(`insert into public.income_ledger (business, source, source_ref, mode, currency, amount, tax_rate_bps, tax_reserve, keep) values ('chronos', 'execution', 'x', 'live', 'USD', 1, 3000, 0.3, 0.7)`, { role: 'authenticated', claims: OWNER });
    assert.equal(ins.ok, false); assert.match(ins.err, /permission denied/);
    const door = psql(`select public.income_record_execution('${TX(1)}')`, { role: 'authenticated', claims: OWNER });
    assert.equal(door.ok, false); assert.match(door.err, /permission denied/);
    // the split is a constraint, not a convention
    const bad = psql(`insert into public.income_ledger (business, source, source_ref, mode, currency, amount, tax_rate_bps, tax_reserve, keep) values ('chronos', 'execution', 'y', 'live', 'USD', 10, 3000, 2, 8)`);
    assert.equal(bad.ok, false); assert.match(bad.err, /income_ledger_split/);
  });

  await t.test('step 5: every device already enrolled is a chronos device; a new one is too until the owner assigns it', () => {
    assert.equal(projectOf(DEV_OLD), 'chronos');
    one(`insert into public.devices (id, name, pubkey, code) values ('${DEV_KEEPER}', 'keeper@base-vm', '${'B'.repeat(60)}', 'KEEP-ER01')`);
    assert.equal(projectOf(DEV_KEEPER), 'chronos');
    assert.equal(one(`select status from public.devices where id = '${DEV_KEEPER}'`), 'pending');
  });

  await t.test('step 5: only the owner assigns a device to a project, by its pairing code, and may approve it in one act', () => {
    assert.equal(json(`select public.loop_device_assign('KEEP-ER01', 'keeper', true)`, { role: 'authenticated', claims: STRANGER }).code, 'not_owner');
    const anon = psql(`select public.loop_device_assign('KEEP-ER01', 'keeper', true)`, { role: 'anon' });
    assert.equal(anon.ok, false); assert.match(anon.err, /permission denied/);
    assert.equal(json(`select public.loop_device_assign('KEEP-ER01', 'nobody', true)`, { role: 'authenticated', claims: OWNER }).code, 'unknown_project');
    assert.equal(json(`select public.loop_device_assign('NOPE-NOPE', 'keeper', true)`, { role: 'authenticated', claims: OWNER }).code, 'unknown_device');
    const r = json(`select public.loop_device_assign('KEEP-ER01', 'keeper', true)`, { role: 'authenticated', claims: OWNER });
    assert.deepEqual([r.ok, r.project, r.status], [true, 'keeper', 'approved']);
    assert.equal(projectOf(DEV_KEEPER), 'keeper');
    assert.equal(one(`select decided_at is not null from public.devices where id = '${DEV_KEEPER}'`), 't');
    // a device can never point at a project that does not exist
    const fk = psql(`update public.devices set project = 'nobody' where id = '${DEV_KEEPER}'`);
    assert.equal(fk.ok, false); assert.match(fk.err, /foreign key/);
    // a denied or revoked device is not moved
    one(`update public.devices set status = 'revoked' where id = '${DEV_OLD}'`);
    assert.equal(json(`select public.loop_device_assign('OLD1-OLD1', 'keeper', true)`).code, 'device_revoked');
    one(`update public.devices set status = 'approved' where id = '${DEV_OLD}'`);
  });

  await t.test('step 5: a loop event signed by the keeper device lands as keeper, checked against keeper\'s kinds', () => {
    const asKeeper = (kind) => json(`select public.loop_event_write('${projectOf(DEV_KEEPER)}', '${kind}', 'info', 'shadow', 'from the keeper', '{"device":"${DEV_KEEPER}"}', null, 'k-${kind}')`, { role: 'service_role', claims: { role: 'service_role' } });
    assert.equal(asKeeper('liquidation_sent').ok, true);
    assert.equal(asKeeper('heartbeat').ok, true);
    const refused = asKeeper('opportunity');
    assert.deepEqual([refused.ok, refused.code], [false, 'kind_not_allowed'], 'a chronos kind from a keeper device is refused');
    const asChronos = json(`select public.loop_event_write('${projectOf(DEV_OLD)}', 'liquidation_sent', 'info', 'shadow', '', '{}')`);
    assert.equal(asChronos.code, 'kind_not_allowed', 'and a keeper kind from a chronos device');
    assert.equal(one(`select count(*) from public.project_events where project = 'keeper' and payload ->> 'device' = '${DEV_KEEPER}'`), '2');
    // the keeper reads and closes only its own instructions (the decisions function passes the device's project)
    const ins = json(`select public.loop_instruction_write('keeper', 'owner', 'tune', 'from the owner', '{}')`);
    assert.equal(json(`select public.loop_instruction_close(${ins.id}, '${projectOf(DEV_OLD)}', 'done', '{}')`).code, 'not_yours');
    assert.equal(json(`select public.loop_instruction_close(${ins.id}, '${projectOf(DEV_KEEPER)}', 'done', '{}')`).ok, true);
  });

  await t.test('step 9: cascade joined once, unwatched until it runs on a schedule, with its own kinds', () => {
    const c = json("select row_to_json(p) from public.loop_projects p where project = 'cascade'");
    assert.deepEqual(c.kinds, ['heartbeat', 'lead_batch', 'parcel_match', 'defect_found', 'alert', 'status']);
    assert.equal(c.expected_seconds, null);
    assert.equal(one("select state from public.loop_health where project = 'cascade'"), 'unwatched');
    assert.equal(json(`select public.loop_event_write('cascade', 'lead_batch', 'info', 'live', '42 leads', '{"county":"Mendocino","leads":42}', null, 'lb-1')`).ok, true);
    assert.equal(json(`select public.loop_event_write('cascade', 'opportunity', 'info', 'live', '', '{}')`).code, 'kind_not_allowed');
    // the file ran twice at the top of this suite; once more changes nothing either
    const r = applyFile(join(MIG, '2026-12-15-loop-join.sql')); assert.ok(r.ok, r.err);
    assert.equal(one("select count(*) from public.loop_projects where project = 'cascade'"), '1');
  });

  await t.test('step 9: any new project joins with one row and one device, and a join never overwrites', () => {
    const join = (args, opts) => json(`select public.loop_project_join(${args})`, opts);
    assert.equal(join(`'example', 'An example', array['heartbeat','status'], 600`, { role: 'authenticated', claims: STRANGER }).code, 'not_owner');
    assert.equal(join(`'Bad Name', 'x', array['status']`).code, 'bad_project');
    assert.equal(join(`'example', '  ', array['status']`).code, 'no_purpose');
    assert.equal(join(`'example', 'x', array[]::text[]`).code, 'no_kinds');
    assert.equal(join(`'example', 'x', array['Status']`).code, 'bad_kind');
    assert.equal(join(`'example', 'x', array['status'], 600`).code, 'watched_needs_heartbeat', 'a watched project must be allowed heartbeats');
    const ok = join(`'example', 'An example', array['heartbeat','status'], 600`, { role: 'authenticated', claims: OWNER });
    assert.deepEqual([ok.ok, ok.duplicate], [true, false]);
    assert.deepEqual(join(`'example', 'An example', array['heartbeat','status'], 600`).duplicate, true);
    assert.equal(join(`'example', 'Something else', array['status']`).code, 'exists');
    assert.equal(join(`'chronos', 'taken over', array['status']`).code, 'exists', 'an existing project is never overwritten');
    // the one device
    one(`insert into public.devices (name, pubkey, code) values ('example@box', '${'C'.repeat(60)}', 'EXMP-0001')`);
    assert.equal(json(`select public.loop_device_assign('EXMP-0001', 'example', true)`, { role: 'authenticated', claims: OWNER }).ok, true);
    const dev = one("select id from public.devices where code = 'EXMP-0001'");
    assert.equal(json(`select public.loop_event_write('${projectOf(dev)}', 'heartbeat', 'info', 'shadow', 'first beat', '{}')`).ok, true);
    assert.equal(one("select state from public.loop_health where project = 'example'"), 'ok');
  });
});
