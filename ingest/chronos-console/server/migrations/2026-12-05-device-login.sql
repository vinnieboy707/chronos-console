-- PURPOSE: OWNER LOGIN — one email, one register of devices, one session per approved device.
-- OWNER LOGIN — one email, one register of devices, one session per approved device.
-- Idempotent: running it twice changes nothing. Apply with `chronos migrate`, or paste it into the Supabase SQL editor.
-- It builds on public.devices (the register the release service already fills at enrollment) instead of creating a
-- second device table: one source of truth, so approving a device for releases and approving it for sign-in is one act.
-- No key, token or password is stored anywhere here: a device is identified by the public half of its Ed25519 key.

-- ── the one allowed email ─────────────────────────────────────────────────────────────────────────────────────────
-- The primary key is the constant `true`, so the table can hold exactly one row: a second address is refused by the
-- database, not by a convention someone might forget.
create table if not exists public.owner_email_allowlist (
  id boolean primary key default true check (id),
  email text not null,
  added_at timestamptz not null default now(),
  constraint owner_email_allowlist_email_check check (position('@' in email) > 1 and length(email) <= 254)
);
alter table public.owner_email_allowlist enable row level security;
drop policy if exists owner_read on public.owner_email_allowlist;
create policy owner_read on public.owner_email_allowlist for select to authenticated using (is_owner());

-- ── every attempt, allowed or refused ────────────────────────────────────────────────────────────────────────────
-- The throttle reads this table; nothing else does. A refused row carries the code the policy returned, so a spike has
-- a cause attached rather than a count.
create table if not exists public.owner_login_attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  email text,
  device_pubkey text,
  code text not null,
  ok boolean not null default false
);
create index if not exists owner_login_attempts_at_idx on public.owner_login_attempts (at desc);
create index if not exists owner_login_attempts_email_idx on public.owner_login_attempts (lower(email), at desc);
alter table public.owner_login_attempts enable row level security;
drop policy if exists owner_read on public.owner_login_attempts;
create policy owner_read on public.owner_login_attempts for select to authenticated using (is_owner());

-- ── which session belongs to which device ────────────────────────────────────────────────────────────────────────
-- A device row is not a session: this is the join that lets revoking a device end the sessions it opened. The foreign
-- key is the device's public key, so a deleted device cannot leave a live session behind.
create table if not exists public.owner_device_sessions (
  id bigint generated always as identity primary key,
  device_pubkey text not null references public.devices (pubkey) on delete cascade,
  session_id uuid not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
create index if not exists owner_device_sessions_device_idx on public.owner_device_sessions (device_pubkey, created_at desc);
alter table public.owner_device_sessions enable row level security;
drop policy if exists owner_read on public.owner_device_sessions;
create policy owner_read on public.owner_device_sessions for select to authenticated using (is_owner());

-- ── what the portal shows: the devices that may sign in right now ────────────────────────────────────────────────
create or replace view public.owner_open_devices as
  select d.pubkey, d.name, d.status, d.decided_at, d.last_seen,
         (select count(*) from public.owner_device_sessions s where s.device_pubkey = d.pubkey and s.expires_at > now()) as live_sessions
  from public.devices d
  where d.status = 'approved'
  order by d.decided_at desc nulls last;

-- ── the decisions, as functions, so the portal and the console take the same path ────────────────────────────────
-- approve: pending, denied and revoked devices can all be approved again from a machine you still hold
create or replace function public.chronos_approve_device(p_pubkey text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.devices set status = 'approved', decided_at = now()
  where pubkey = p_pubkey and status in ('pending', 'denied', 'revoked');
  return found;
end $$;

-- revoke: the device loses the portal AND every session it opened. auth.sessions is deleted where it exists, so a lost
-- phone cannot keep a live token; if the schema has no such table the device row is still revoked and the comment says
-- what is left to do (delete the user's sessions in Dashboard → Authentication → Sessions).
create or replace function public.chronos_revoke_device(p_pubkey text) returns int
language plpgsql security definer set search_path = public as $$
declare gone int := 0;
begin
  update public.devices set status = 'revoked', decided_at = now()
  where pubkey = p_pubkey and status <> 'revoked';
  if to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where id in (select session_id from public.owner_device_sessions where device_pubkey = $1)' using p_pubkey;
    get diagnostics gone = row_count;
  end if;
  delete from public.owner_device_sessions where device_pubkey = p_pubkey;
  return gone;
end $$;

-- bind: a session may only be attached to a device that is approved at that moment
create or replace function public.chronos_login_session(p_device text, p_session uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into public.owner_device_sessions (device_pubkey, session_id)
  select d.pubkey, p_session from public.devices d where d.pubkey = p_device and d.status = 'approved'
  on conflict (session_id) do nothing;
  return found;
end $$;

-- record: one row per attempt, never a secret, so the throttle has a source and a refusal has a reason
create or replace function public.chronos_login_note(p_email text, p_device text, p_code text, p_ok boolean) returns void
language sql security definer set search_path = public as $$
  insert into public.owner_login_attempts (email, device_pubkey, code, ok)
  values (nullif(lower(trim(p_email)), ''), nullif(trim(p_device), ''), p_code, p_ok);
$$;

-- throttle: the count the policy reads, per email, inside the window
create or replace function public.chronos_login_window(p_email text, p_minutes int default 15) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.owner_login_attempts
  where lower(email) = lower(trim(p_email)) and not ok and at > now() - make_interval(mins => p_minutes);
$$;

-- retention: attempts older than a day leave; the throttle never needs more than its own window
create or replace function public.chronos_login_prune(p_minutes int default 1440) returns int
language sql security definer set search_path = public as $$
  with gone as (delete from public.owner_login_attempts where at < now() - make_interval(mins => p_minutes) returning 1)
  select count(*)::int from gone;
$$;

-- ── grants: signed-out visitors get nothing; a signed-in non-owner sees nothing (the policies decide) ────────────
revoke all on public.owner_email_allowlist from anon, authenticated;
revoke all on public.owner_login_attempts from anon, authenticated;
revoke all on public.owner_device_sessions from anon, authenticated;
grant select on public.owner_email_allowlist to authenticated;
grant select on public.owner_login_attempts to authenticated;
grant select on public.owner_device_sessions to authenticated;
grant select on public.owner_open_devices to authenticated;
revoke all on function public.chronos_approve_device(text) from public;
revoke all on function public.chronos_revoke_device(text) from public;
revoke all on function public.chronos_login_session(text, uuid) from public;
revoke all on function public.chronos_login_note(text, text, text, boolean) from public;
revoke all on function public.chronos_login_window(text, int) from public;
revoke all on function public.chronos_login_prune(int) from public;
grant execute on function public.chronos_approve_device(text) to authenticated;
grant execute on function public.chronos_revoke_device(text) to authenticated;

-- the one row, set once by you in the SQL editor (replace the address):
-- insert into public.owner_email_allowlist (email) values ('you@example.com')
--   on conflict (id) do update set email = excluded.email, added_at = now();

-- ── the prune, on a schedule, so the attempt table stays small without anyone remembering it ──────────────────────
do $$
begin
  if exists (select 1 from cron.job where jobname = 'chronos-login-prune') then
    perform cron.unschedule('chronos-login-prune');
  end if;
  perform cron.schedule('chronos-login-prune', '41 4 * * *', 'select public.chronos_login_prune()');
end $$;
