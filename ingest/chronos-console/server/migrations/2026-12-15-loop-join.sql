-- PURPOSE: LOOP JOIN — how a new project joins the loop (one row here, one device), and the first one that does: cascade.
-- LOOP JOIN — how a new project joins the loop (one row here, one device), and the first one that does: cascade.
-- Idempotent: running it twice changes nothing. Apply with `chronos migrate` or deploy/loop-deploy.sh, or paste it into
-- the Supabase SQL editor. Needs 2026-12-14-project-loop.sql and 2026-12-15-loop-devices.sql first (filename order).
-- A separate file from server/schema.sql on purpose: schema.sql is the deployed baseline the release gate fingerprints,
-- and a migration that has not been applied must never be reported as applied.
--
-- A new project joins in two acts, both the owner's (docs/API.md, "A new project joins the loop"):
--   1. one row:    select public.loop_project_join('<name>', '<purpose>', array['heartbeat', ...], <expected_seconds or null>);
--   2. one device: the program enrolls a device (server/functions/release, op enroll), then
--                  select public.loop_device_assign('<pairing code>', '<name>', true);
-- Rules kept here:
--   * a join never overwrites a project that exists: the same row again is answered as a duplicate, a different one as
--     'exists', and changing a project afterwards is a deliberate update by the owner
--   * a watched project (expected_seconds set) must be allowed to write heartbeats, or the loop would call it quiet forever
--   * every kind has the shape the ingest route and the event table take

create or replace function public.loop_project_join(
  p_project text, p_purpose text, p_kinds text[], p_expected_seconds integer default null, p_instruction_limit_hours integer default 24
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  pr public.loop_projects;
  k text;
begin
  if coalesce(auth.role(), '') = 'authenticated' and not public.is_owner() then
    return jsonb_build_object('ok', false, 'code', 'not_owner');
  end if;
  if p_project is null or p_project !~ '^[a-z][a-z0-9_]{1,31}$' then
    return jsonb_build_object('ok', false, 'code', 'bad_project', 'expected', '2 to 32 lowercase letters, digits or _, starting with a letter', 'saw', p_project);
  end if;
  if coalesce(length(trim(p_purpose)), 0) = 0 then return jsonb_build_object('ok', false, 'code', 'no_purpose'); end if;
  if p_kinds is null or cardinality(p_kinds) = 0 then return jsonb_build_object('ok', false, 'code', 'no_kinds'); end if;
  foreach k in array p_kinds loop
    if k is null or k !~ '^[a-z][a-z0-9_]{1,47}$' then return jsonb_build_object('ok', false, 'code', 'bad_kind', 'saw', k); end if;
  end loop;
  if p_expected_seconds is not null and (p_expected_seconds <= 0 or not ('heartbeat' = any (p_kinds))) then
    return jsonb_build_object('ok', false, 'code', 'watched_needs_heartbeat',
      'detail', 'a project with expected_seconds must be allowed the kind heartbeat, and expected_seconds must be positive');
  end if;
  if p_instruction_limit_hours is null or p_instruction_limit_hours <= 0 then
    return jsonb_build_object('ok', false, 'code', 'bad_instruction_limit', 'saw', p_instruction_limit_hours);
  end if;
  select * into pr from public.loop_projects where project = p_project;
  if pr is not null then
    if pr.purpose = p_purpose and pr.kinds = p_kinds and pr.expected_seconds is not distinct from p_expected_seconds
       and pr.instruction_limit_hours = p_instruction_limit_hours then
      return jsonb_build_object('ok', true, 'project', p_project, 'duplicate', true);
    end if;
    return jsonb_build_object('ok', false, 'code', 'exists', 'project', p_project,
      'detail', 'a join never overwrites a project; change it with an update of loop_projects');
  end if;
  insert into public.loop_projects (project, purpose, expected_seconds, instruction_limit_hours, kinds)
  values (p_project, trim(p_purpose), p_expected_seconds, p_instruction_limit_hours, p_kinds);
  return jsonb_build_object('ok', true, 'project', p_project, 'duplicate', false);
end $$;
revoke all on function public.loop_project_join(text, text, text[], integer, integer) from public, anon;
grant execute on function public.loop_project_join(text, text, text[], integer, integer) to authenticated, service_role;

-- ── cascade: Cascade parcel leads. Not watched until it runs on a schedule; then the owner sets expected_seconds:
--    update public.loop_projects set expected_seconds = <its period in seconds × 2>, updated_at = now() where project = 'cascade';
do $$
declare r jsonb;
begin
  if not exists (select 1 from public.loop_projects where project = 'cascade') then
    r := public.loop_project_join('cascade', 'Cascade parcel leads (lead batches, parcel matches, title defects)',
      array['heartbeat', 'lead_batch', 'parcel_match', 'defect_found', 'alert', 'status'], null, 24);
    if not coalesce((r ->> 'ok')::boolean, false) then raise exception 'cascade did not join the loop: %', r; end if;
  end if;
end $$;
