-- PURPOSE: SUPABASE TRIGGERS — your decisions pushed to the engine, and a redelivered event applied once.
-- SUPABASE TRIGGERS — your decisions pushed to the engine, and a redelivered event applied once.
-- Idempotent: running it twice changes nothing. Apply with `chronos migrate`, or paste it into the Supabase SQL editor.
-- A separate file from server/schema.sql on purpose: schema.sql is the deployed baseline the release gate fingerprints,
-- and a migration that has not been applied must never be reported as applied.
--
-- 1. chronos_decision_broadcast: when you approve or deny a proposal in the portal, the database posts the proposal's
--    ref (nothing else: no status, no action) on Supabase Realtime topic "chronos-decisions" through the broadcast API.
--    The engine (lib/agents.cjs) takes it as a hint and reads the signed decisions function at once; without it the
--    engine still reads on its own every 300 s. The broadcast goes through pg_net, not realtime.send: realtime.messages
--    has no partitions in this project, so a database-side realtime.send would be dropped silently (server/schema.sql,
--    pool_moves). It needs two Vault entries, both public values: realtime_url (https://<ref>.supabase.co) and
--    realtime_key (your publishable key). Without them nothing is posted and nothing fails: your decision is saved.
-- 2. delivery_keys: the idempotency keys of deliveries already applied, per function and device. The alerts function
--    stores an alert and its event_id in one transaction (chronos_alert_once), so a redelivered alert is applied once;
--    the ingest function records a batch_id after the batch is written and answers a redelivery without writing again.
--    Kept 7 days (cron job chronos-delivery-keys-prune).

-- ── 1. your decisions, pushed ────────────────────────────────────────────────────────────────────────────────────
-- pg_net and supabase_vault are already enabled by server/schema.sql (the email trigger and chronos_set_secret use them)

create or replace function public.chronos_decision_broadcast() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u text; k text;
begin
  begin
    select decrypted_secret into u from vault.decrypted_secrets where name = 'realtime_url' limit 1;
    select decrypted_secret into k from vault.decrypted_secrets where name = 'realtime_key' limit 1;
    -- only your own project's address: the key is never sent anywhere else
    if u is null or k is null or u !~ '^https://[a-z0-9-]+\.supabase\.co$' then return null; end if;
    perform net.http_post(
      url := u || '/realtime/v1/api/broadcast',
      headers := jsonb_build_object('apikey', k, 'Content-Type', 'application/json'),
      body := jsonb_build_object('messages', jsonb_build_array(jsonb_build_object(
        'topic', 'chronos-decisions', 'event', 'decided', 'payload', jsonb_build_object('ref', new.ref), 'private', false))));
  exception when others then
    -- a push that cannot be sent never undoes your decision: the engine reads it on its own within 300 s
    raise warning 'chronos_decision_broadcast: % (the engine reads your decision on its own)', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.chronos_decision_broadcast() from public, anon, authenticated;
drop trigger if exists approvals_decided_broadcast_trg on public.approvals;
create trigger approvals_decided_broadcast_trg
  after update of status on public.approvals
  for each row
  when (new.status in ('approved', 'denied') and old.status is distinct from new.status and new.ref is not null)
  execute function public.chronos_decision_broadcast();

-- ── 2. a redelivered event is applied once ───────────────────────────────────────────────────────────────────────
create table if not exists public.delivery_keys (
  fn text not null check (fn in ('alerts', 'ingest')),
  device uuid not null references public.devices(id) on delete cascade,
  key text not null check (key ~ '^[0-9a-f]{24,32}(\.[0-9]{1,3}[ab]{0,12})?$'),
  received_at timestamptz not null default now(),
  primary key (fn, device, key)
);
create index if not exists delivery_keys_received_idx on public.delivery_keys (received_at);
alter table public.delivery_keys enable row level security;
revoke all on public.delivery_keys from anon, authenticated;
grant select, insert, delete on public.delivery_keys to service_role;

-- an alert and its key in one transaction: both are kept, or neither. → { ok, duplicate } or { ok: false, code }
create or replace function public.chronos_alert_once(p_device uuid, p_event_id text, p_report jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_event_id is null or p_event_id !~ '^[0-9a-f]{32}$' then return jsonb_build_object('ok', false, 'code', 'bad_event_id'); end if;
  if p_report is null or jsonb_typeof(p_report) <> 'object' or coalesce(p_report->>'title', '') = '' then return jsonb_build_object('ok', false, 'code', 'bad_report'); end if;
  insert into public.delivery_keys (fn, device, key) values ('alerts', p_device, p_event_id) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', true, 'duplicate', true); end if;
  insert into public.reports (day, kind, title, body, critical)
    values (coalesce(p_report->>'day', to_char(now() at time zone 'utc', 'YYYY-MM-DD')), 'alert', left(p_report->>'title', 200),
            coalesce(p_report->'body', '{}'::jsonb), coalesce((p_report->>'critical')::boolean, false));
  return jsonb_build_object('ok', true, 'duplicate', false);
end $$;
revoke all on function public.chronos_alert_once(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.chronos_alert_once(uuid, text, jsonb) to service_role;

create or replace function public.chronos_delivery_keys_prune() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.delivery_keys where received_at < now() - interval '7 days';
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.chronos_delivery_keys_prune() from public, anon, authenticated;
select cron.schedule('chronos-delivery-keys-prune', '41 4 * * *', 'select public.chronos_delivery_keys_prune()');
