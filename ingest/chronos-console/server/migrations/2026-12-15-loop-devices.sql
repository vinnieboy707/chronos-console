-- PURPOSE: LOOP DEVICES — each approved device speaks for one project. The ingest function's loop path and the decisions.
-- LOOP DEVICES — each approved device speaks for one project. The ingest function's loop path and the decisions
-- function's instruction ops take the project from the signing device's row, never from the request body.
-- Idempotent: running it twice changes nothing. Apply with `chronos migrate` or deploy/loop-deploy.sh, or paste it into
-- the Supabase SQL editor. Needs server/migrations/2026-12-14-project-loop.sql first (filename order does that).
-- A separate file from server/schema.sql on purpose: schema.sql is the deployed baseline the release gate fingerprints,
-- and a migration that has not been applied must never be reported as applied.
--
-- Rules kept here:
--   * every device already in public.devices is a chronos device (the default), so nothing that works today changes
--   * a device's project must be a row of loop_projects (foreign key): a device can never speak for a project that
--     does not exist, and the kinds that project may write are still checked by loop_event_write
--   * only the owner (or the server) moves a device to a project, through loop_device_assign(); a device cannot choose
--     its own project, because enrollment (server/functions/release, op enroll) does not take one

alter table public.devices add column if not exists project text not null default 'chronos'
  references public.loop_projects (project);
comment on column public.devices.project is
  'The project this device speaks for on the loop (ingest {loop:event}, decisions instructions/close). Set by the owner.';
create index if not exists devices_project_idx on public.devices (project);

-- ── the owner assigns a device (by its pairing code) to a project, and may approve it in the same act ────────────
create or replace function public.loop_device_assign(p_code text, p_project text, p_approve boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  pr public.loop_projects;
  dev public.devices;
begin
  -- a signed-in caller is the owner or nobody; the server (service role, the SQL editor) may always
  if coalesce(auth.role(), '') = 'authenticated' and not public.is_owner() then
    return jsonb_build_object('ok', false, 'code', 'not_owner');
  end if;
  select * into pr from public.loop_projects where project = p_project;
  if pr is null then return jsonb_build_object('ok', false, 'code', 'unknown_project', 'project', p_project); end if;
  if not pr.enabled then return jsonb_build_object('ok', false, 'code', 'project_disabled', 'project', p_project); end if;
  select * into dev from public.devices where code = p_code for update;
  if dev is null then return jsonb_build_object('ok', false, 'code', 'unknown_device', 'device_code', p_code); end if;
  if dev.status in ('denied', 'revoked') then
    return jsonb_build_object('ok', false, 'code', 'device_' || dev.status, 'device_code', p_code);
  end if;
  update public.devices
     set project = p_project,
         status = case when p_approve then 'approved' else status end,
         decided_at = case when p_approve and status <> 'approved' then now() else decided_at end
   where id = dev.id;
  return jsonb_build_object('ok', true, 'device', dev.id, 'name', dev.name, 'project', p_project,
                            'status', case when p_approve then 'approved' else dev.status end);
end $$;
revoke all on function public.loop_device_assign(text, text, boolean) from public, anon;
grant execute on function public.loop_device_assign(text, text, boolean) to authenticated, service_role;
