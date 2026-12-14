-- PROJECT LOOP — one stream of events every project writes, one stream of instructions every project reads and closes.
-- Idempotent: running it twice changes nothing. Apply with `chronos migrate`, or paste it into the Supabase SQL editor.
-- A separate file from server/schema.sql on purpose: schema.sql is the deployed baseline the release gate fingerprints,
-- and a migration that has not been applied must never be reported as applied.
--
-- Ported from honeycomb/supabase/sql/project_loop.sql (project_events, project_instructions, one open instruction per
-- action, closed once) and widened to every project that runs as code. Rules kept here:
--   * writes go only through the three doors below; nobody inserts into the tables directly
--   * every event says its mode (live, shadow or mock), so a simulated result can never pass for a real one
--   * an event with an idempotency key is stored once per project
--   * a project holds at most one open instruction per action; an instruction is closed once and never reopened
--   * closing an instruction is the project's feedback: its status and result say what happened
--   * the owner reads everything and may instruct any project; signed-out visitors read nothing

-- ── the projects ────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.loop_projects (
  project text primary key check (project ~ '^[a-z][a-z0-9_]{1,31}$'),
  purpose text not null,
  expected_seconds integer check (expected_seconds is null or expected_seconds > 0),
  instruction_limit_hours integer not null default 24 check (instruction_limit_hours > 0),
  kinds text[],
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
comment on column public.loop_projects.expected_seconds is
  'Longest silence before the project counts as quiet. Null means the project is not watched (the portal writes only when the owner acts).';
comment on column public.loop_projects.kinds is
  'Event kinds this project may write. Null means any kind; a list closes the door on every other kind.';

insert into public.loop_projects (project, purpose, expected_seconds, instruction_limit_hours, kinds) values
  ('chronos', 'Arbitrum flash-loan engine (chronos-console)', 300, 2,
    array['heartbeat', 'opportunity', 'shadow_run', 'execution', 'study_result', 'mode_change', 'alert', 'status']),
  ('keeper', 'Base and Ethereum liquidation keeper (aave-keeper-base)', 300, 2,
    array['heartbeat', 'liquidation_found', 'liquidation_sent', 'send_refused', 'revert', 'keeper_down', 'finding', 'alert', 'status']),
  ('honeycomb', 'Reviewer: VP and council (honeycomb)', 600, 4,
    array['heartbeat', 'finding', 'proposal', 'vote', 'alert', 'status']),
  ('research', 'Research loop (honeycomb-research)', 1800, 24,
    array['heartbeat', 'finding', 'rival_seen', 'plan', 'alert', 'status']),
  ('relay', 'Phone and device relay (relay-worker)', 900, 4,
    array['heartbeat', 'owner_note', 'owner_reply', 'alert', 'status']),
  ('portal', 'Owner portal (chronos-portal)', null, 24,
    array['approval_decided', 'income_recorded', 'status'])
on conflict (project) do nothing;

-- ── the event stream ────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.project_events (
  id bigint generated always as identity primary key,
  ts timestamptz not null default now(),
  project text not null references public.loop_projects (project),
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{1,47}$'),
  severity text not null check (severity in ('debug', 'info', 'warn', 'error', 'fatal')),
  mode text not null check (mode in ('live', 'shadow', 'mock')),
  subject text not null default '' check (length(subject) <= 200),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  correlation_id uuid,
  idempotency_key text check (idempotency_key is null or length(idempotency_key) between 1 and 128)
);
create unique index if not exists project_events_once on public.project_events (project, idempotency_key)
  where idempotency_key is not null;
create index if not exists project_events_project_ts on public.project_events (project, ts desc);
create index if not exists project_events_kind_ts on public.project_events (kind, ts desc);
create index if not exists project_events_correlation on public.project_events (correlation_id)
  where correlation_id is not null;

-- ── the instruction stream (and its feedback) ───────────────────────────────────────────────────────────────────
create table if not exists public.project_instructions (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  to_project text not null references public.loop_projects (project),
  from_actor text not null check (from_actor ~ '^[a-z][a-z0-9_]{1,31}$'),
  action text not null check (action ~ '^[a-z][a-z0-9_]{1,47}$'),
  reason text not null default '' check (length(reason) <= 500),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  correlation_id uuid,
  status text not null default 'open' check (status in ('open', 'done', 'refused', 'expired')),
  closed_at timestamptz,
  result jsonb,
  constraint project_instructions_closed check ((status = 'open') = (closed_at is null))
);
create unique index if not exists project_instructions_one_open on public.project_instructions (to_project, action)
  where status = 'open';
create index if not exists project_instructions_inbox on public.project_instructions (to_project, created_at)
  where status = 'open';
create index if not exists project_instructions_correlation on public.project_instructions (correlation_id)
  where correlation_id is not null;

-- ── who may read ────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.loop_projects enable row level security;
alter table public.project_events enable row level security;
alter table public.project_instructions enable row level security;
revoke all on public.loop_projects, public.project_events, public.project_instructions from anon, authenticated;
grant select on public.loop_projects, public.project_events, public.project_instructions to authenticated;
drop policy if exists owner_read on public.loop_projects;
create policy owner_read on public.loop_projects for select to authenticated using (is_owner());
drop policy if exists owner_read on public.project_events;
create policy owner_read on public.project_events for select to authenticated using (is_owner());
drop policy if exists owner_read on public.project_instructions;
create policy owner_read on public.project_instructions for select to authenticated using (is_owner());

-- ── door 1: write one event (server side only: the ingest and relay-agent functions) ─────────────────────────────
create or replace function public.loop_event_write(
  p_project text, p_kind text, p_severity text, p_mode text, p_subject text, p_payload jsonb,
  p_correlation_id uuid default null, p_idempotency_key text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  pr public.loop_projects;
  v_id bigint;
begin
  select * into pr from public.loop_projects where project = p_project;
  if pr is null then return jsonb_build_object('ok', false, 'code', 'unknown_project', 'project', p_project); end if;
  if not pr.enabled then return jsonb_build_object('ok', false, 'code', 'project_disabled', 'project', p_project); end if;
  if pr.kinds is not null and not (p_kind = any (pr.kinds)) then
    return jsonb_build_object('ok', false, 'code', 'kind_not_allowed', 'project', p_project, 'kind', p_kind, 'allowed', to_jsonb(pr.kinds));
  end if;
  if p_mode is null or p_mode not in ('live', 'shadow', 'mock') then
    return jsonb_build_object('ok', false, 'code', 'bad_mode', 'expected', 'live, shadow or mock', 'saw', p_mode);
  end if;
  begin
    insert into public.project_events (project, kind, severity, mode, subject, payload, correlation_id, idempotency_key)
    values (p_project, p_kind, coalesce(p_severity, 'info'), p_mode, coalesce(p_subject, ''), coalesce(p_payload, '{}'::jsonb),
            p_correlation_id, p_idempotency_key)
    on conflict (project, idempotency_key) where idempotency_key is not null do nothing
    returning id into v_id;
  exception when check_violation then
    return jsonb_build_object('ok', false, 'code', 'bad_field', 'detail', sqlerrm);
  end;
  if v_id is null then
    select id into v_id from public.project_events where project = p_project and idempotency_key = p_idempotency_key;
    return jsonb_build_object('ok', true, 'id', v_id, 'duplicate', true);
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'duplicate', false);
end $$;
revoke all on function public.loop_event_write(text, text, text, text, text, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.loop_event_write(text, text, text, text, text, jsonb, uuid, text) to service_role;

-- ── door 2: give a project one instruction (server side, or the owner from the portal) ──────────────────────────
create or replace function public.loop_instruction_write(
  p_to_project text, p_from text, p_action text, p_reason text, p_payload jsonb, p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  pr public.loop_projects;
  v_from text := p_from;
  v_open bigint;
  v_id bigint;
begin
  -- a signed-in caller is the owner or nobody, and always writes as the owner
  if coalesce(auth.role(), '') = 'authenticated' then
    if not public.is_owner() then return jsonb_build_object('ok', false, 'code', 'not_owner'); end if;
    v_from := 'owner';
  end if;
  select * into pr from public.loop_projects where project = p_to_project;
  if pr is null then return jsonb_build_object('ok', false, 'code', 'unknown_project', 'project', p_to_project); end if;
  if not pr.enabled then return jsonb_build_object('ok', false, 'code', 'project_disabled', 'project', p_to_project); end if;
  select id into v_open from public.project_instructions
    where to_project = p_to_project and action = p_action and status = 'open';
  if v_open is not null then
    return jsonb_build_object('ok', false, 'code', 'already_open', 'id', v_open);
  end if;
  begin
    insert into public.project_instructions (to_project, from_actor, action, reason, payload, correlation_id)
    values (p_to_project, v_from, p_action, coalesce(p_reason, ''), coalesce(p_payload, '{}'::jsonb), p_correlation_id)
    returning id into v_id;
  exception
    when unique_violation then
      select id into v_open from public.project_instructions
        where to_project = p_to_project and action = p_action and status = 'open';
      return jsonb_build_object('ok', false, 'code', 'already_open', 'id', v_open);
    when check_violation then
      return jsonb_build_object('ok', false, 'code', 'bad_field', 'detail', sqlerrm);
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.loop_instruction_write(text, text, text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.loop_instruction_write(text, text, text, text, jsonb, uuid) to authenticated, service_role;

-- ── door 3: the project closes its own instruction; this is its feedback ────────────────────────────────────────
create or replace function public.loop_instruction_close(p_id bigint, p_project text, p_status text, p_result jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ins public.project_instructions;
begin
  if p_status is null or p_status not in ('done', 'refused') then
    return jsonb_build_object('ok', false, 'code', 'bad_status', 'expected', 'done or refused', 'saw', p_status);
  end if;
  select * into ins from public.project_instructions where id = p_id for update;
  if ins is null then return jsonb_build_object('ok', false, 'code', 'unknown_instruction', 'id', p_id); end if;
  if ins.to_project <> p_project then
    return jsonb_build_object('ok', false, 'code', 'not_yours', 'id', p_id, 'belongs_to', ins.to_project);
  end if;
  if ins.status <> 'open' then
    return jsonb_build_object('ok', false, 'code', 'already_closed', 'id', p_id, 'status', ins.status);
  end if;
  update public.project_instructions set status = p_status, closed_at = now(), result = coalesce(p_result, '{}'::jsonb)
    where id = p_id;
  return jsonb_build_object('ok', true, 'id', p_id, 'status', p_status);
end $$;
revoke all on function public.loop_instruction_close(bigint, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.loop_instruction_close(bigint, text, text, jsonb) to service_role;

-- ── health: one row per project, what the portal and command-board read ─────────────────────────────────────────
create or replace view public.loop_health with (security_invoker = true) as
  select
    p.project,
    p.enabled,
    p.expected_seconds,
    e.last_event,
    h.last_heartbeat,
    case when h.last_heartbeat is null then null
         else extract(epoch from now() - h.last_heartbeat)::int end as quiet_seconds,
    coalesce(x.errors_last_hour, 0) as errors_last_hour,
    coalesce(i.open_instructions, 0) as open_instructions,
    i.oldest_open,
    case
      when not p.enabled then 'disabled'
      when p.expected_seconds is null then 'unwatched'
      when h.last_heartbeat is null or h.last_heartbeat < now() - make_interval(secs => p.expected_seconds) then 'quiet'
      when coalesce(x.errors_last_hour, 0) > 0 then 'errors'
      when i.oldest_open < now() - make_interval(hours => p.instruction_limit_hours) then 'stuck'
      else 'ok'
    end as state
  from public.loop_projects p
  left join lateral (select max(ts) as last_event from public.project_events where project = p.project) e on true
  left join lateral (select max(ts) as last_heartbeat from public.project_events
                     where project = p.project and kind = 'heartbeat') h on true
  left join lateral (select count(*)::int as errors_last_hour from public.project_events
                     where project = p.project and severity in ('error', 'fatal') and ts > now() - interval '1 hour') x on true
  left join lateral (select count(*)::int as open_instructions, min(created_at) as oldest_open from public.project_instructions
                     where to_project = p.project and status = 'open') i on true;
revoke all on public.loop_health from anon, authenticated;
grant select on public.loop_health to authenticated;

-- ── retention: events leave after 30 days, closed instructions after 90; an open instruction never leaves ──────
create or replace function public.chronos_loop_prune(p_event_days int default 30, p_closed_days int default 90)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare a integer; b integer;
begin
  delete from public.project_events where ts < now() - make_interval(days => p_event_days);
  get diagnostics a = row_count;
  delete from public.project_instructions
    where status <> 'open' and closed_at < now() - make_interval(days => p_closed_days);
  get diagnostics b = row_count;
  return jsonb_build_object('project_events', a, 'project_instructions', b);
end $$;
revoke all on function public.chronos_loop_prune(int, int) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'chronos-loop-prune') then
    perform cron.unschedule('chronos-loop-prune');
  end if;
  perform cron.schedule('chronos-loop-prune', '29 11 * * *', 'select public.chronos_loop_prune()');
end $$;

-- ── live updates to the portal: both streams on the realtime publication, added once ────────────────────────────
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['project_events', 'project_instructions'] loop
      if not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
