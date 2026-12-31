-- PURPOSE: LOOP FEEDBACK — the project loop on a timer: every 5 minutes the database reads loop_health and gives each project.
-- LOOP FEEDBACK — the project loop on a timer: every 5 minutes the database reads loop_health and gives each project
-- that needs it one instruction, emails you once, and expires what nobody closed in time.
-- Idempotent: running it twice changes nothing. Apply with `chronos migrate` or deploy/loop-deploy.sh, or paste it into
-- the Supabase SQL editor. Needs server/migrations/2026-12-14-project-loop.sql first (filename order does that).
-- A separate file from server/schema.sql on purpose: schema.sql is the deployed baseline the release gate fingerprints,
-- and a migration that has not been applied must never be reported as applied.
--
-- What loop_feedback() does, in this order, in one transaction:
--   1. reads loop_health (stuck first, before anything below opens or expires an instruction)
--   2. quiet   (a watched project that has reported a heartbeat before, and none within expected_seconds)
--              → action 'restart' to that project. For chronos the payload names the standby that should act: the
--              first by name of the standbys heard in the last 24 hours, the rule lib/roles.cjs uses for a takeover.
--              A project that has never sent a heartbeat is not started yet; the loop leaves it alone.
--   3. errors  (an error or fatal event in the last hour) → action 'investigate' to that project, with the newest five
--   4. stuck   (an open instruction older than its project's instruction_limit_hours, whatever else the project's
--              state is: a quiet project's unanswered restart is stuck too) → action 'escalate' to honeycomb, one
--              instruction naming every stuck project
--   5. expires every open instruction older than its project's instruction_limit_hours (status 'expired')
-- Rules kept here:
--   * every instruction goes through the door loop_instruction_write, so one open per (project, action) still holds
--   * the loop does not open the same action to the same project again while one it opened for that pair closed
--     within the project's instruction_limit_hours (a dead project gets one restart per window, not one per run)
--   * each new instruction files one alert in public.reports, the path every Chronos email already takes
--     (trigger chronos_email_report → chronos_email → Resend, server/schema.sql). It is critical (emailed) once per
--     (project, action) per 24 hours; a repeat inside that window is filed for the portal without an email, so the loop
--     can never use up the day's 40 emails and hide a different alert
--   * nothing here places a trade, signs, sends funds or changes a limit: an instruction is a request the project's own
--     allowlisted handler may refuse (lib/agents.cjs pollInstructions for chronos)

-- ── a project's standby, for a restart instruction to chronos ───────────────────────────────────────────────────
create or replace function public.loop_standby_for(p_project text) returns jsonb
language sql stable security definer set search_path = public as $$
  with seen as (
    select payload ->> 'service' as service, max(ts) as last_seen
    from public.project_events
    where project = p_project and kind in ('heartbeat', 'status') and ts > now() - interval '24 hours'
      and payload ->> 'role' = 'standby' and coalesce(payload ->> 'service', '') <> ''
    group by 1
  )
  select jsonb_build_object(
    'standby', (select service from seen order by service limit 1),
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('service', service, 'last_seen', last_seen) order by service) from seen), '[]'::jsonb),
    'rule', 'the first standby by name takes over (lib/roles.cjs)')
$$;
revoke all on function public.loop_standby_for(text) from public, anon, authenticated;

-- ── one alert in public.reports for one new instruction (emailed once per project and action per 24 h) ──────────
create or replace function public.loop_alert(p_project text, p_action text, p_id bigint, p_title text, p_text text, p_fix text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare emailed_recently boolean;
begin
  select exists (select 1 from public.reports where kind = 'alert' and critical and ts > now() - interval '24 hours'
                   and body ->> 'source' = 'loop' and body ->> 'project' = p_project and body ->> 'action' = p_action)
    into emailed_recently;
  insert into public.reports (day, kind, title, body, critical)
  values (to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM-DD'), 'alert', left(p_title, 200),
          jsonb_build_object('source', 'loop', 'project', p_project, 'action', p_action, 'instruction', p_id,
                             'text', left(p_text, 2000), 'fix', left(p_fix, 500)),
          not emailed_recently);
  return not emailed_recently;
end $$;
revoke all on function public.loop_alert(text, text, bigint, text, text, text) from public, anon, authenticated;

-- ── the timer's body ────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.loop_feedback() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  h record;
  r jsonb;
  v_payload jsonb;
  v_reason text;
  v_stuck jsonb;
  opened jsonb := '[]'::jsonb;
  refused jsonb := '[]'::jsonb;
  emails integer := 0;
  n_expired integer := 0;
begin
  -- stuck is read before anything is opened or expired: the same moment the quiet and errors states are read below
  select jsonb_agg(jsonb_build_object('project', s.project, 'oldest_open', s.oldest_open, 'open_instructions', s.open_instructions) order by s.project)
    into v_stuck from public.loop_health s join public.loop_projects p on p.project = s.project
   where s.enabled and s.oldest_open < now() - make_interval(hours => p.instruction_limit_hours);

  for h in
    select s.*, p.instruction_limit_hours, a.action, a.to_project
    from public.loop_health s
    join public.loop_projects p on p.project = s.project
    cross join lateral (values
      (case when s.state = 'quiet' and s.last_heartbeat is not null then 'restart' end, s.project),
      (case when s.state = 'errors' then 'investigate' end, s.project)) a(action, to_project)
    where a.action is not null
    order by s.project, a.action
  loop
    if exists (select 1 from public.project_instructions
               where to_project = h.to_project and action = h.action and from_actor = 'loop' and status <> 'open'
                 and closed_at > now() - make_interval(hours => h.instruction_limit_hours)) then
      refused := refused || jsonb_build_object('project', h.to_project, 'action', h.action, 'code', 'cooling_down');
      continue;
    end if;
    if h.action = 'restart' then
      v_reason := format('no heartbeat for %s s (expected every %s s)', h.quiet_seconds, h.expected_seconds);
      v_payload := jsonb_build_object('last_heartbeat', h.last_heartbeat, 'quiet_seconds', h.quiet_seconds,
                                      'expected_seconds', h.expected_seconds);
      if h.to_project = 'chronos' then v_payload := v_payload || public.loop_standby_for('chronos'); end if;
    else
      v_reason := format('%s error event(s) in the last hour', h.errors_last_hour);
      v_payload := jsonb_build_object('errors_last_hour', h.errors_last_hour, 'newest', coalesce((
        select jsonb_agg(jsonb_build_object('id', e.id, 'ts', e.ts, 'kind', e.kind, 'severity', e.severity, 'subject', e.subject) order by e.ts desc)
        from (select id, ts, kind, severity, subject from public.project_events
              where project = h.project and severity in ('error', 'fatal') and ts > now() - interval '1 hour'
              order by ts desc limit 5) e), '[]'::jsonb));
    end if;
    r := public.loop_instruction_write(h.to_project, 'loop', h.action, v_reason, v_payload);
    if coalesce((r ->> 'ok')::boolean, false) then
      opened := opened || jsonb_build_object('project', h.to_project, 'action', h.action, 'id', r -> 'id');
      if public.loop_alert(h.to_project, h.action, (r ->> 'id')::bigint,
           case h.action when 'restart' then 'Loop: ' || h.to_project || ' is quiet, restart asked'
                         else 'Loop: ' || h.to_project || ' has errors, investigation asked' end,
           v_reason || coalesce('. Standby to act: ' || (v_payload ->> 'standby'), ''),
           case h.action when 'restart' then 'chronos service status, then chronos service restart on the device named above'
                         else 'read the errors in the portal (Loop) and the engine log' end) then
        emails := emails + 1;
      end if;
    else
      refused := refused || jsonb_build_object('project', h.to_project, 'action', h.action, 'code', r ->> 'code');
    end if;
  end loop;

  -- stuck projects: one escalation to honeycomb that names every one of them
  if v_stuck is not null then
    if exists (select 1 from public.project_instructions p
               join public.loop_projects lp on lp.project = 'honeycomb'
               where p.to_project = 'honeycomb' and p.action = 'escalate' and p.from_actor = 'loop' and p.status <> 'open'
                 and p.closed_at > now() - make_interval(hours => lp.instruction_limit_hours)) then
      refused := refused || jsonb_build_object('project', 'honeycomb', 'action', 'escalate', 'code', 'cooling_down');
    else
      v_reason := format('%s project(s) with an instruction open past its limit', jsonb_array_length(v_stuck));
      r := public.loop_instruction_write('honeycomb', 'loop', 'escalate', v_reason, jsonb_build_object('stuck', v_stuck));
      if coalesce((r ->> 'ok')::boolean, false) then
        opened := opened || jsonb_build_object('project', 'honeycomb', 'action', 'escalate', 'id', r -> 'id');
        if public.loop_alert('honeycomb', 'escalate', (r ->> 'id')::bigint, 'Loop: instructions stuck, escalated to honeycomb',
             v_reason || ': ' || (select string_agg(x ->> 'project', ', ') from jsonb_array_elements(v_stuck) x),
             'open the portal (Loop) and close or answer each open instruction') then
          emails := emails + 1;
        end if;
      else
        refused := refused || jsonb_build_object('project', 'honeycomb', 'action', 'escalate', 'code', r ->> 'code');
      end if;
    end if;
  end if;

  -- what nobody closed in time is closed by the clock
  update public.project_instructions i
     set status = 'expired', closed_at = now(),
         result = jsonb_build_object('why', 'not closed within the project''s instruction_limit_hours', 'limit_hours', p.instruction_limit_hours)
    from public.loop_projects p
   where i.to_project = p.project and i.status = 'open'
     and i.created_at < now() - make_interval(hours => p.instruction_limit_hours);
  get diagnostics n_expired = row_count;

  return jsonb_build_object('opened', opened, 'not_opened', refused, 'emails', emails, 'expired', n_expired);
end $$;
revoke all on function public.loop_feedback() from public, anon, authenticated;

-- ── the timer: pg_cron, every 5 minutes (replaced, never doubled, when this file runs again) ────────────────────
do $$
begin
  if exists (select 1 from cron.job where jobname = 'chronos-loop-feedback') then
    perform cron.unschedule('chronos-loop-feedback');
  end if;
  perform cron.schedule('chronos-loop-feedback', '*/5 * * * *', 'select public.loop_feedback()');
end $$;
