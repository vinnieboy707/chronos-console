-- PURPOSE: AI MONITOR — one row per finding, one row per adjustment the owner approved.
-- AI MONITOR — one row per finding, one row per adjustment the owner approved.
-- Idempotent: running it twice changes nothing. Apply with `chronos migrate`, or paste it into the Supabase SQL editor.
-- It is a separate file from server/schema.sql on purpose: schema.sql is the deployed baseline the release gate
-- fingerprints, and a migration that has not been applied must never be reported as applied.
create table if not exists public.ai_findings (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  rule text not null,
  table_name text not null,
  severity text not null check (severity in ('high', 'medium', 'low')),
  message text not null,
  proposal_key text,
  proposal_value text,
  status text not null default 'open' check (status in ('open', 'approved', 'rejected', 'applied')),
  decided_at timestamptz,
  decided_by text
);
create index if not exists ai_findings_status_idx on public.ai_findings (status, at desc);
create index if not exists ai_findings_rule_idx on public.ai_findings (rule, at desc);

alter table public.ai_findings enable row level security;
drop policy if exists owner_read on public.ai_findings;
create policy owner_read on public.ai_findings for select to authenticated using (is_owner());
drop policy if exists owner_insert on public.ai_findings;
create policy owner_insert on public.ai_findings for insert to authenticated with check (is_owner());
drop policy if exists owner_decide on public.ai_findings;
create policy owner_decide on public.ai_findings for update to authenticated
  using (is_owner() and status = 'open')
  with check (is_owner() and status in ('approved', 'rejected'));

-- what the console reads to decide anything: open findings, newest first
create or replace view public.ai_open_findings as
  select id, at, rule, table_name, severity, message, proposal_key, proposal_value
  from public.ai_findings where status = 'open' order by at desc;

-- a decided finding is applied once, by the console, and the row says so
create or replace function public.chronos_ai_mark_applied(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.ai_findings set status = 'applied', decided_at = coalesce(decided_at, now())
  where id = p_id and status = 'approved';
  return found;
end $$;
revoke all on function public.chronos_ai_mark_applied(uuid) from public;
grant execute on function public.chronos_ai_mark_applied(uuid) to authenticated;

-- retention: decided rows older than 30 days leave; open rows never leave on their own
create or replace function public.chronos_ai_prune(p_days int default 30) returns int
language sql security definer set search_path = public as $$
  with gone as (
    delete from public.ai_findings
    where at < now() - make_interval(days => p_days) and status in ('applied', 'rejected')
    returning 1
  ) select count(*)::int from gone;
$$;
revoke all on function public.chronos_ai_prune(int) from public;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'chronos-ai-prune') then
    perform cron.unschedule('chronos-ai-prune');
  end if;
  perform cron.schedule('chronos-ai-prune', '23 4 * * *', 'select public.chronos_ai_prune()');
end $$;
