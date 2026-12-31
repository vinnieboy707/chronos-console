-- PURPOSE: INCOME LEDGER — every confirmed execution books one income row by business, split 30 % to the tax reserve, and says so.
-- INCOME LEDGER — every confirmed execution books one income row by business, split 30 % to the tax reserve, and says so
-- on the project loop (kind income_recorded). The portal reads the totals from one view.
-- Idempotent: running it twice changes nothing. Apply with `chronos migrate` or deploy/loop-deploy.sh, or paste it into
-- the Supabase SQL editor. Needs server/migrations/2026-12-14-project-loop.sql first (filename order does that).
-- A separate file from server/schema.sql on purpose: schema.sql is the deployed baseline the release gate fingerprints,
-- and a migration that has not been applied must never be reported as applied.
--
-- What was there before: public.revenue_entries (server/schema.sql), the portal's "Other income" ledger, where you enter
-- income from your other businesses by hand with its evidence. It stays as it is. Chronos's own income had no ledger:
-- public.executions holds each trade's realized net_usd (per tx, from its receipt, lib/realized.cjs) and a
-- tax_reserve_usd the engine computed, but nothing turned a confirmed execution into an income row.
--
-- Rules kept here (R7, docs/skills/R7-profit-and-positions.md):
--   * only a fill counts: an execution books income only when its status is 'success' and it has a receipt block and a
--     net_usd. Those rows come only from lib/realized.cjs, which reads the receipt and your contract's Arbitrage event.
--     A quote, an opportunity or a shadow run never reaches this table.
--   * live and shadow are kept apart: every row says its mode, and income_totals counts mode 'live' only. A shadow or
--     mock row can be stored (for a comparison) but is never income; income_not_counted shows it apart.
--   * a loss is booked too (amount below zero, tax reserve zero): a ledger that keeps only wins hides what was lost
--   * amounts are numeric with an explicit currency (USD for executions: net_usd is in US dollars), six decimals
--   * the tax reserve is tax_rate_bps of a positive amount (3000 = 30 %, policy T1), rounded UP to the sixth decimal,
--     the same direction lib/payout.cjs split() rounds: the reserve is never short
--   * one row per execution, ever: the first confirmed figure is kept. A later change of that execution's net_usd is not
--     booked again (the row is an entry, not a running total); its detail keeps the figure it booked
--   * writes go only through income_record_execution(); nobody inserts into the table directly; the owner reads

-- ── the ledger ──────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.income_ledger (
  id bigint generated always as identity primary key,
  recorded_at timestamptz not null default now(),
  earned_at timestamptz,
  business text not null check (business ~ '^[a-z][a-z0-9_]{1,31}$'),
  source text not null check (source in ('execution')),
  source_ref text not null check (length(source_ref) between 1 and 128),
  mode text not null check (mode in ('live', 'shadow', 'mock')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount numeric(20, 6) not null,
  tax_rate_bps integer not null check (tax_rate_bps between 0 and 10000),
  tax_reserve numeric(20, 6) not null check (tax_reserve >= 0),
  keep numeric(20, 6) not null,
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  constraint income_ledger_once unique (source, source_ref),
  constraint income_ledger_split check (
    tax_reserve = case when amount > 0 then ceil(amount * tax_rate_bps / 10000.0 * 1000000) / 1000000 else 0 end
    and keep = amount - tax_reserve)
);
comment on table public.income_ledger is
  'Income booked from confirmed executions, one row each, split to the tax reserve. Only mode live is income.';
create index if not exists income_ledger_business_earned on public.income_ledger (business, earned_at desc);

alter table public.income_ledger enable row level security;
revoke all on public.income_ledger from anon, authenticated;
grant select on public.income_ledger to authenticated;
drop policy if exists owner_read on public.income_ledger;
create policy owner_read on public.income_ledger for select to authenticated using (is_owner());

-- chronos may now say income_recorded on the loop (the portal project already may)
update public.loop_projects set kinds = kinds || array['income_recorded'], updated_at = now()
 where project = 'chronos' and kinds is not null and not ('income_recorded' = any (kinds));

-- ── the one door: book one confirmed execution ──────────────────────────────────────────────────────────────────
create or replace function public.income_record_execution(p_tx_hash text, p_tax_rate_bps integer default 3000)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  x public.executions;
  v_amount numeric(20, 6);
  v_reserve numeric(20, 6);
  v_id bigint;
  v_event jsonb;
begin
  if p_tax_rate_bps is null or p_tax_rate_bps < 0 or p_tax_rate_bps > 10000 then
    return jsonb_build_object('ok', false, 'code', 'bad_tax_rate', 'expected', '0..10000 bps', 'saw', p_tax_rate_bps);
  end if;
  select * into x from public.executions where tx_hash = p_tx_hash;
  if x is null then return jsonb_build_object('ok', false, 'code', 'unknown_execution', 'tx_hash', p_tx_hash); end if;
  if x.tx_hash !~ '^0x[0-9a-fA-F]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'not_a_transaction', 'tx_hash', x.tx_hash);
  end if;
  if x.status <> 'success' or x.receipt_block is null then
    return jsonb_build_object('ok', false, 'code', 'not_confirmed', 'status', x.status, 'receipt_block', x.receipt_block);
  end if;
  if x.net_usd is null then return jsonb_build_object('ok', false, 'code', 'not_priced', 'tx_hash', x.tx_hash); end if;

  v_amount := round(x.net_usd, 6);
  v_reserve := case when v_amount > 0 then ceil(v_amount * p_tax_rate_bps / 10000.0 * 1000000) / 1000000 else 0 end;
  insert into public.income_ledger (earned_at, business, source, source_ref, mode, currency, amount, tax_rate_bps, tax_reserve, keep, detail)
  values (coalesce(x.sent_at, x.updated_at), 'chronos', 'execution', lower(x.tx_hash), 'live', 'USD', v_amount, p_tax_rate_bps,
          v_reserve, v_amount - v_reserve,
          jsonb_build_object('route_key', x.route_key, 'receipt_block', x.receipt_block, 'gas_usd', x.gas_usd,
                             'profit_usd', x.profit_usd, 'engine_tax_reserve_usd', x.tax_reserve_usd))
  on conflict (source, source_ref) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.income_ledger where source = 'execution' and source_ref = lower(x.tx_hash);
    return jsonb_build_object('ok', true, 'id', v_id, 'duplicate', true);
  end if;

  -- the loop hears it once (the idempotency key is the transaction)
  v_event := public.loop_event_write('chronos', 'income_recorded', 'info', 'live',
    left(format('income %s USD (tax reserve %s) from %s', v_amount, v_reserve, left(x.tx_hash, 12)), 200),
    jsonb_build_object('ledger_id', v_id, 'business', 'chronos', 'tx_hash', lower(x.tx_hash), 'currency', 'USD',
                       'amount', v_amount, 'tax_reserve', v_reserve, 'keep', v_amount - v_reserve, 'tax_rate_bps', p_tax_rate_bps),
    null, 'income:' || lower(x.tx_hash));
  return jsonb_build_object('ok', true, 'id', v_id, 'duplicate', false, 'event', v_event);
end $$;
revoke all on function public.income_record_execution(text, integer) from public, anon, authenticated;

-- ── every confirmed execution books itself (the ingest function upserts executions by tx_hash) ─────────────────
create or replace function public.income_on_execution() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'success' and new.receipt_block is not null and new.net_usd is not null then
    perform public.income_record_execution(new.tx_hash);
  end if;
  return null;
end $$;
revoke all on function public.income_on_execution() from public, anon, authenticated;
drop trigger if exists income_on_execution on public.executions;
create trigger income_on_execution after insert or update of status, receipt_block, net_usd on public.executions
  for each row execute function public.income_on_execution();

-- executions confirmed before this file ran are booked now (once: the ledger refuses a second row per transaction)
select public.income_record_execution(tx_hash) from public.executions
 where status = 'success' and receipt_block is not null and net_usd is not null;

-- ── what the portal reads: totals by business and currency, income only (mode live) ─────────────────────────────
-- source 'execution' is this ledger; source 'manual' is your Other income ledger (revenue_entries), whose entries are
-- real money with evidence: its tax reserve is the one you entered, or the same 30 % split rounded up to the cent when
-- you entered none (tax_reserve_rule says which).
create or replace view public.income_totals with (security_invoker = true) as
  select business, currency, source, tax_reserve_rule,
         count(*)::int as entries,
         sum(amount) as amount,
         sum(tax_reserve) as tax_reserve,
         sum(keep) as keep,
         min(earned_at) as first_at,
         max(earned_at) as last_at
  from (
    select business, currency, 'execution'::text as source, 'tax_rate_bps of a positive amount, rounded up'::text as tax_reserve_rule,
           amount, tax_reserve, keep, earned_at
      from public.income_ledger where mode = 'live'
    union all
    select r.business, r.currency, 'manual', case when r.tax_reserved is null then '30 % split, rounded up to the cent' else 'as entered' end,
           r.amount, t.reserve, r.amount - t.reserve, r.received_on::timestamptz
      from public.revenue_entries r
      cross join lateral (select coalesce(r.tax_reserved, round(ceil(r.amount * 30) / 100, 2)) as reserve) t
  ) x
  group by business, currency, source, tax_reserve_rule;
revoke all on public.income_totals from anon, authenticated;
grant select on public.income_totals to authenticated;

-- shadow and mock rows, apart: never income, shown only so a comparison never has to mix them in
create or replace view public.income_not_counted with (security_invoker = true) as
  select business, currency, mode, count(*)::int as entries, sum(amount) as amount
    from public.income_ledger where mode <> 'live'
   group by business, currency, mode;
revoke all on public.income_not_counted from anon, authenticated;
grant select on public.income_not_counted to authenticated;
