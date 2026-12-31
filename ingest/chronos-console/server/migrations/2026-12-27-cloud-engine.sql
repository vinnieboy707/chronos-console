-- PURPOSE: 2026-12-27 cloud engine loop: a minute pg_cron tick that calls the cloud-engine Edge Function through pg_net, the.
-- 2026-12-27 cloud engine loop: a minute pg_cron tick that calls the cloud-engine Edge Function through pg_net, the
-- cloud scan history table, and a loud cloud watchdog that alerts by ntfy and a critical report when the cloud
-- heartbeat stops updating or the schedule is missing. Nothing here signs, sends or moves money.
--
-- The scheduler key is never stored in this file: public.chronos_cloud_tick reads it from Supabase Vault
-- (secret name `chronos_cloud_key`; tools/cloudloop-setup.mjs writes it there and into the Edge Function secret
-- CHRONOS_CLOUD_KEY). With no secret the tick raises, the heartbeat goes stale, and the watchdog reports it.
-- Idempotent: run it again and it changes nothing except re-asserting both cron jobs.

-- ── cloud scan history: one row per pass, the measured routes with their gross, premium, gas and net ──────────
create table if not exists public.cloud_scans (
  id bigint generated always as identity primary key,
  ts timestamptz not null,
  block bigint not null,
  gas_gwei numeric,
  eth_usd numeric,
  premium_bps integer,
  routes jsonb not null default '[]'::jsonb,
  best_net_usd numeric,
  opportunities integer not null default 0
);
alter table public.cloud_scans enable row level security;
create index if not exists cloud_scans_ts_idx on public.cloud_scans (ts desc);
revoke all on public.cloud_scans from public, anon, authenticated;

-- ── watchdog state: one row per check, so one outage sends one alert and recovery sends one "back" alert ─────────
create table if not exists public.cloud_watch_state (
  check_name text primary key,
  down boolean not null default false,
  since timestamptz not null default now(),
  last_alert_at timestamptz
);
alter table public.cloud_watch_state enable row level security;
revoke all on public.cloud_watch_state from public, anon, authenticated;

-- ── the tick: POST the cloud-engine Edge Function through pg_net with the scheduler key from Vault ─────────────
create or replace function public.chronos_cloud_tick() returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare
  k text;
  req bigint;
begin
  select s.decrypted_secret into k from vault.decrypted_secrets s where s.name = 'chronos_cloud_key' limit 1;
  if k is null or k = '' then
    raise exception 'chronos_cloud_key is not set in Supabase Vault: run ingest/chronos-console/tools/cloudloop-setup.mjs';
  end if;
  select net.http_post(
    url := 'https://cgahfflzotplqsanetbb.supabase.co/functions/v1/cloud-engine',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-chronos-cloud-key', k),
    body := jsonb_build_object('trigger', 'pg_cron', 'version', '2.17.0'),
    timeout_milliseconds := 60000
  ) into req;
  return req;
end $$;
revoke all on function public.chronos_cloud_tick() from public, anon, authenticated;

-- ── the watchdog: every 5 minutes, check the schedule and the heartbeat; alert loudly (ntfy + critical report) ──
create or replace function public.chronos_cloud_watch() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_job record;
  v_ts timestamptz;
  v_mode text;
  v_pass integer;
  v_scan_ts timestamptz;
  v_age numeric;
  v_scan_age numeric;
  v_issues jsonb := '[]'::jsonb;
  v_prev public.cloud_watch_state;
  v_title text;
  v_text text;
  v_body jsonb;
  v_now timestamptz := now();
begin
  delete from public.cloud_scans where ts < now() - interval '7 days';

  select jobname, schedule, active into v_job from cron.job where jobname = 'chronos-cloud-engine';
  if v_job.jobname is null then
    v_issues := v_issues || jsonb_build_object('check', 'schedule', 'why', 'pg_cron job chronos-cloud-engine is missing');
  elsif not v_job.active then
    v_issues := v_issues || jsonb_build_object('check', 'schedule', 'why', 'pg_cron job chronos-cloud-engine is not active');
  elsif v_job.schedule <> '* * * * *' then
    v_issues := v_issues || jsonb_build_object('check', 'schedule', 'why', format('pg_cron job chronos-cloud-engine runs %s, not every minute', v_job.schedule));
  end if;

  select ts, mode, coalesce((detail ->> 'pass')::int, 0) into v_ts, v_mode, v_pass
    from public.heartbeats where service = 'chronos-engine@supabase-cloud';
  if v_ts is null then
    v_issues := v_issues || jsonb_build_object('check', 'heartbeat', 'why', 'no heartbeat row for chronos-engine@supabase-cloud');
  else
    v_age := round(extract(epoch from (v_now - v_ts))::numeric, 1);
    if v_mode = 'BOOT' then
      v_issues := v_issues || jsonb_build_object('check', 'heartbeat', 'why', 'cloud heartbeat is a BOOT row, not a pass');
    elsif v_age > 300 then
      v_issues := v_issues || jsonb_build_object('check', 'heartbeat', 'why', format('cloud heartbeat is %s s old (limit 300 s)', v_age));
    end if;
  end if;

  select ts into v_scan_ts from public.cloud_scans order by ts desc limit 1;
  if v_scan_ts is null then
    v_issues := v_issues || jsonb_build_object('check', 'scan', 'why', 'no row in public.cloud_scans yet');
  else
    v_scan_age := round(extract(epoch from (v_now - v_scan_ts))::numeric, 1);
    if v_scan_age > 300 then
      v_issues := v_issues || jsonb_build_object('check', 'scan', 'why', format('newest cloud scan is %s s old (limit 300 s)', v_scan_age));
    end if;
  end if;

  select * into v_prev from public.cloud_watch_state where check_name = 'cloud-engine';

  if jsonb_array_length(v_issues) > 0 then
    v_title := 'Chronos cloud engine DOWN';
    v_text := 'Cloud engine loop problem: ' || (select string_agg(x ->> 'why', '; ') from jsonb_array_elements(v_issues) x)
      || format('. Last heartbeat: %s. Fix: check pg_cron job chronos-cloud-engine, the cloud-engine Edge Function and the chronos_cloud_key secret.', coalesce(v_ts::text, 'never'));
    v_body := jsonb_build_object('source', 'cloud-watch', 'issues', v_issues, 'heartbeat_ts', v_ts, 'age_sec', v_age, 'pass', v_pass);
    if v_prev.check_name is null or not v_prev.down or v_prev.last_alert_at is null or v_prev.last_alert_at < v_now - interval '15 minutes' then
      insert into public.reports (day, kind, title, body, critical)
      values (to_char(v_now at time zone 'America/Los_Angeles', 'YYYY-MM-DD'), 'alert', left(v_title, 200), v_body, true);
      perform net.http_post(
        url := 'https://ntfy.sh',
        headers := jsonb_build_object('Content-Type', 'application/json'),
        body := jsonb_build_object('topic', 'chenzo-keeper-7f3a91bd', 'title', v_title, 'message', left(v_text, 1000), 'priority', 5, 'tags', jsonb_build_array('rotating_light')),
        timeout_milliseconds := 10000
      );
      insert into public.cloud_watch_state (check_name, down, since, last_alert_at)
      values ('cloud-engine', true, v_now, v_now)
      on conflict (check_name) do update
        set down = true,
            since = case when public.cloud_watch_state.down then public.cloud_watch_state.since else v_now end,
            last_alert_at = v_now;
      return jsonb_build_object('ok', false, 'alerted', true, 'issues', v_issues, 'age_sec', v_age, 'pass', v_pass);
    end if;
    return jsonb_build_object('ok', false, 'alerted', false, 'issues', v_issues, 'age_sec', v_age, 'pass', v_pass);
  end if;

  if v_prev.check_name is not null and v_prev.down then
    v_title := 'Chronos cloud engine back';
    v_text := format('Cloud engine loop is back: pass %s, heartbeat %s s old.', v_pass, coalesce(v_age::text, '?'));
    insert into public.reports (day, kind, title, body, critical)
    values (to_char(v_now at time zone 'America/Los_Angeles', 'YYYY-MM-DD'), 'alert', v_title, jsonb_build_object('source', 'cloud-watch', 'recovered', true, 'pass', v_pass, 'age_sec', v_age), false);
    perform net.http_post(
      url := 'https://ntfy.sh',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := jsonb_build_object('topic', 'chenzo-keeper-7f3a91bd', 'title', v_title, 'message', v_text, 'priority', 3, 'tags', jsonb_build_array('white_check_mark')),
      timeout_milliseconds := 10000
    );
    update public.cloud_watch_state set down = false, last_alert_at = v_now where check_name = 'cloud-engine';
    return jsonb_build_object('ok', true, 'recovered', true, 'age_sec', v_age, 'pass', v_pass);
  end if;

  return jsonb_build_object('ok', true, 'recovered', false, 'age_sec', v_age, 'pass', v_pass, 'issues', v_issues);
end $$;
revoke all on function public.chronos_cloud_watch() from public, anon, authenticated;

-- ── schedules: the cloud pass every minute, the watchdog every 5 minutes ───────────────────────────────────────
do $$
begin
  if exists (select 1 from cron.job where jobname = 'chronos-cloud-engine') then
    perform cron.unschedule('chronos-cloud-engine');
  end if;
  perform cron.schedule('chronos-cloud-engine', '* * * * *', 'select public.chronos_cloud_tick()');
  if exists (select 1 from cron.job where jobname = 'chronos-cloud-watch') then
    perform cron.unschedule('chronos-cloud-watch');
  end if;
  perform cron.schedule('chronos-cloud-watch', '*/5 * * * *', 'select public.chronos_cloud_watch()');
end $$;
