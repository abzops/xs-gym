-- One list of paid periods per gym (QA "Gym release A, full test, 24 Dec 10:28", faults 1–6, and
-- Abhinand's rules of 24 Dec). The plan in force, when paid time ends, what an upgrade is worth and
-- what the pay page shows all come from this list, so they can never disagree.
--
-- Always true (checked by tests/db/test_periods.sql, QA's cases and a random test, after every step):
--   * cash paid − refunds taken = value used + value still ahead (credit moved by an upgrade is
--     written on both sides, so it is never counted twice and never lost);
--   * periods in use never overlap; a period's length = its value ÷ the plan price × its months;
--   * the dates and amount on the pay page are the ones applied (same function, same moment).
-- Rules:
--   * A normal payment, a renewal or a smaller plan is added after the end of what the gym has
--     (paid time, trial or free access). The old plan or trial stays in full until then.
--   * An upgrade (bigger plan, or yearly over monthly of the same plan) starts now, or when the
--     running trial or free access ends; it closes every paid period still ahead and takes their
--     exact remaining value as credit. Credit above the price becomes extra days.
--   * Paid after view-only began: the period starts at the payment time less the extra days the gym
--     really had (Abhinand: paid 5 Jan 10:00 for one month ends 3 Feb 10:00). A gym that ended before
--     this rule, or was closed by us, had fewer or none, and loses only those.
--   * A month is a full calendar month from the start of an unbroken run: 31 Jan, 28 Feb, 31 Mar.
--   * A cancelled plan gets the same 2 days to pay.
--   * Money is applied only against the periods it was quoted for; if they changed (another link
--     was paid first), it is added after the end for its cash alone. Two paid links = two values.
--   * A refund takes its value and its days away (from the period that holds its credit, if it was
--     upgraded), and later periods move earlier.
-- Undo: supabase/rollback/20261224150000_paid_periods.down.sql

create table public.saas_periods (
  id                    uuid primary key default gen_random_uuid(),
  gym_id                uuid not null references public.gyms (id) on delete cascade,
  payment_id            uuid unique references public.saas_payments (id) on delete cascade,
  plan_version_id       uuid not null references public.saas_plan_versions (id),
  billing_cycle         text not null check (billing_cycle in ('monthly', 'annual')),
  months                int  not null check (months > 0),
  starts_at             timestamptz not null,
  ends_at               timestamptz not null check (ends_at >= starts_at),
  list_paise            int  not null check (list_paise > 0),          -- price of the plan for these months
  cash_paise            int  not null default 0 check (cash_paise >= 0),        -- money paid for it (before tax)
  credit_in_paise       int  not null default 0 check (credit_in_paise >= 0),   -- value brought in by an upgrade
  refund_borne_paise    int  not null default 0 check (refund_borne_paise >= 0),-- refunds taken from this period
  refund_recorded_paise int  not null default 0,                         -- refunds on its own payment seen so far
  refund_excess_paise   int  not null default 0,                         -- refunded beyond what was still unused
  anchor_at             timestamptz not null,                            -- start of the unbroken run of full months
  anchor_months         int  not null default 0,                         -- months of that run before this period
  status                text not null default 'active' check (status in ('active', 'closed', 'refunded', 'cut')),
  kind                  text not null default 'paid' check (kind in ('paid', 'grant')),  -- grant: days given by hand, no money
  hand_cut              boolean not null default false,                  -- end moved earlier by hand
  closed_at             timestamptz,
  credit_out_paise      int  not null default 0 check (credit_out_paise >= 0),  -- value moved to an upgrade
  closed_by_payment     uuid references public.saas_payments (id),
  created_at            timestamptz not null default now()
);
create index saas_periods_gym_idx on public.saas_periods (gym_id, status, starts_at);
alter table public.saas_periods enable row level security;
revoke all on public.saas_periods from anon, authenticated;
comment on table public.saas_periods is 'Paid periods per gym: the one source for plan in force, paid end, upgrade credit and pay-page dates.';

-- Undone earlier and now applied again: the list comes back exactly as it was (never rebuilt from
-- payments, which would count money moved by an upgrade twice). Payments made while it was undone
-- are added below like any other.
do $$ begin
  if to_regclass('public.saas_periods_kept') is not null then
    -- (A plan version removed by an older undo is replaced by the current version of the same plan.)
    insert into public.saas_periods (id, gym_id, payment_id, plan_version_id, billing_cycle, months, starts_at, ends_at, list_paise, cash_paise, credit_in_paise, refund_borne_paise, refund_recorded_paise, refund_excess_paise, anchor_at, anchor_months, status, kind, hand_cut, closed_at, credit_out_paise, closed_by_payment, created_at)
    select k.id, k.gym_id, k.payment_id, coalesce((select v.id from public.saas_plan_versions v where v.id = k.plan_version_id),
                    (select v.id from public.saas_plan_versions v where v.plan_id = k.kept_plan_id order by (v.status = 'active') desc, v.version desc limit 1),
                    (select g.plan_version_id from public.gym_subscriptions g where g.gym_id = k.gym_id)), k.billing_cycle, k.months, k.starts_at, k.ends_at, k.list_paise, k.cash_paise, k.credit_in_paise, k.refund_borne_paise, k.refund_recorded_paise, k.refund_excess_paise, k.anchor_at, k.anchor_months, k.status, k.kind, k.hand_cut, k.closed_at, k.credit_out_paise, k.closed_by_payment, k.created_at
      from public.saas_periods_kept k
     where (k.payment_id is null or exists (select 1 from public.saas_payments p where p.id = k.payment_id))
       and (k.closed_by_payment is null or exists (select 1 from public.saas_payments p where p.id = k.closed_by_payment));
    drop table public.saas_periods_kept;
  end if;
end $$;

alter table public.saas_payments add column credit_from uuid[];
comment on column public.saas_payments.credit_from is 'Paid periods this upgrade was quoted against (for the record; the credit is worked out again when the money arrives).';
alter table public.gym_subscriptions add column free_plan_version_id uuid references public.saas_plan_versions (id);
comment on column public.gym_subscriptions.free_plan_version_id is 'Plan of the trial or free access, kept while paid periods are added after it.';

-- The trial's or free access's plan is remembered when it starts.
create function private.saas_free_plan_trg() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.free_plan_version_id is null and (new.state = 'TRIALING' or new.complimentary_until is not null) then
      new.free_plan_version_id := new.plan_version_id;
    end if;
  else
    if new.complimentary_until is not null and new.complimentary_until is distinct from old.complimentary_until then
      new.free_plan_version_id := new.plan_version_id;
    elsif new.state = 'TRIALING' and coalesce(current_setting('xs.period_sync', true), 'off') <> 'on'
          and (old.state is distinct from 'TRIALING' or new.plan_version_id is distinct from old.plan_version_id or new.free_plan_version_id is null) then
      new.free_plan_version_id := new.plan_version_id;
    end if;
  end if;
  return new;
end;
$$;
-- Named to run after the other row triggers that fill in state and plan.
create trigger zz_gym_subscriptions_free_plan before insert or update on public.gym_subscriptions
  for each row execute function private.saas_free_plan_trg();
-- (A trial or free access that a paid plan follows keeps its own plan in prior_plan_version_id until then.)
update public.gym_subscriptions set free_plan_version_id =
    case when prior_plan_version_id is not null and prior_until > now() and not (complimentary_until is not null and now() < complimentary_until)
         then prior_plan_version_id else plan_version_id end
 where state = 'TRIALING' or complimentary_until is not null
    or (trial_ends_at > now() and prior_plan_version_id is not null and prior_until > now());

-- Today's paid periods, as they are (no date changes).
insert into public.saas_periods (gym_id, payment_id, plan_version_id, billing_cycle, months, starts_at, ends_at, list_paise,
  cash_paise, credit_in_paise, refund_borne_paise, refund_recorded_paise, anchor_at, anchor_months, status)
select p.gym_id, p.id,
       coalesce(p.plan_version_id, (select id from public.saas_plan_versions where plan_id = 'launch' order by version limit 1)),
       coalesce(p.billing_cycle, case when p.months >= 12 then 'annual' else 'monthly' end), p.months,
       p.period_start, greatest(p.period_end, p.period_start),
       greatest(coalesce(p.list_price_paise, p.amount_paise + coalesce(p.credit_paise, 0)), 1),
       greatest(coalesce(p.list_price_paise, p.amount_paise + coalesce(p.credit_paise, 0)) - coalesce(p.credit_paise, 0), 0),
       coalesce(p.credit_paise, 0),
       least(coalesce(p.refunded_paise, 0), coalesce(p.list_price_paise, p.amount_paise + coalesce(p.credit_paise, 0))),
       coalesce(p.refunded_paise, 0), p.period_start, 0,
       case when p.amount_paise > 0 and coalesce(p.refunded_paise, 0) >= p.amount_paise then 'refunded' else 'active' end   -- refunded in full: no time
  from public.saas_payments p
 where p.status = 'paid' and coalesce(p.grants_access, true) and p.period_start is not null and p.period_end is not null
   and not exists (select 1 from public.saas_periods x where x.payment_id = p.id);


-- The payment terms text said "3 more days" and nothing about cancelling (QA, 24 Dec). The app now
-- writes this sentence itself, with the number from past_due_days, in the app's language; the stored
-- text is corrected too, unless someone already changed it by hand.
alter table public.saas_billing_settings alter column payment_terms set default
  'Plans are prepaid for one month or one year. Nothing renews or is charged automatically: you pay for the next period when you choose. There are no setup fees or hidden charges. When a trial or paid period ends, also after cancelling, the app works as usual for 2 more days so you can pay; after that your data stays safe and readable, and changes resume as soon as you pay.';
update public.saas_billing_settings set payment_terms =
  'Plans are prepaid for one month or one year. Nothing renews or is charged automatically: you pay for the next period when you choose. There are no setup fees or hidden charges. When a trial or paid period ends, also after cancelling, the app works as usual for 2 more days so you can pay; after that your data stays safe and readable, and changes resume as soon as you pay.'
 where payment_terms = 'Plans are prepaid for one month or one year. Nothing renews or is charged automatically: you pay for the next period when you choose. There are no setup fees or hidden charges. If a period ends unpaid, you keep full access for 3 more days; after that your data stays safe and readable, and changes resume as soon as you pay. Payments are not refundable once a period has started, except where the law requires.';

-- ---------------------------------------------------------------- helpers
create function private.saas_value(x public.saas_periods) returns int language sql immutable set search_path = '' as $$
  select x.cash_paise + x.credit_in_paise - x.refund_borne_paise;
$$;
-- Unused value of a period after p_at.
create function private.saas_ahead(x public.saas_periods, p_at timestamptz) returns int language sql immutable set search_path = '' as $$
  select case when x.ends_at <= p_at or x.ends_at <= x.starts_at then 0
              else floor(private.saas_value(x)::numeric * extract(epoch from (x.ends_at - greatest(p_at, x.starts_at)))
                         / extract(epoch from (x.ends_at - x.starts_at)))::int end;
$$;
-- The trial end that still counts: a trial running now, or one that paid periods were added after.
create function private.saas_trial_end(s public.gym_subscriptions) returns timestamptz language sql stable security definer set search_path = '' as $$
  select case
    when s.trial_ends_at is null or s.complimentary_until is not null then null
    when s.state = 'TRIALING' or (s.state = 'CANCELED' and s.cancel_from_state = 'TRIALING') then s.trial_ends_at
    when exists (select 1 from public.saas_periods x where x.gym_id = s.gym_id and x.starts_at = s.trial_ends_at) then s.trial_ends_at
  end;
$$;
create function private.saas_chain_end(p_gym uuid) returns timestamptz language sql stable security definer set search_path = '' as $$
  select max(ends_at) from public.saas_periods where gym_id = p_gym and status = 'active';
$$;

-- End of what the gym has paid for, or free access with an end date.
create or replace function private.saas_paid_end(s public.gym_subscriptions)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select nullif(greatest(coalesce(private.saas_chain_end(s.gym_id), '-infinity'::timestamptz),
                         coalesce(s.current_period_end, '-infinity'::timestamptz),
                         case when s.complimentary_until is not null and s.complimentary_until <> 'infinity' then s.complimentary_until
                              else '-infinity'::timestamptz end), '-infinity'::timestamptz);
$$;

-- Plan in force at p_at: free access, then the paid period covering it, then the trial, then the
-- last paid period (during the extra days).
create or replace function private.saas_version_id_at(s public.gym_subscriptions, p_at timestamptz)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    case when s.complimentary_until is not null and p_at < s.complimentary_until then coalesce(s.free_plan_version_id, s.plan_version_id) end,
    (select x.plan_version_id from public.saas_periods x where x.gym_id = s.gym_id and x.status = 'active'
       and x.starts_at <= p_at and p_at < x.ends_at order by x.starts_at desc limit 1),
    case when p_at < private.saas_trial_end(s) then coalesce(s.free_plan_version_id, s.plan_version_id) end,
    (select x.plan_version_id from public.saas_periods x where x.gym_id = s.gym_id and x.status = 'active'
       and x.starts_at <= p_at order by x.ends_at desc limit 1),
    s.plan_version_id);
$$;

create or replace function private.saas_state_at(s public.gym_subscriptions, p_at timestamptz)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  cfg public.saas_billing_settings := private.saas_settings();
  v_end timestamptz;
begin
  if s.state is null then return null; end if;
  if s.complimentary_until is not null and p_at < s.complimentary_until then return 'ACTIVE'; end if;
  case s.state
    when 'TRIALING' then
      return case when p_at < private.saas_extra_until(s.trial_ends_at) then 'TRIALING' else 'EXPIRED' end;
    when 'ACTIVE', 'PAST_DUE' then
      v_end := private.saas_paid_end(s);
      if v_end is null or p_at < v_end then return 'ACTIVE'; end if;
      if p_at < private.saas_extra_until(v_end) then return 'PAST_DUE'; end if;
      if p_at < private.saas_extra_until(v_end) + make_interval(days => cfg.grace_days) then return 'GRACE_PERIOD'; end if;
      return 'EXPIRED';
    when 'GRACE_PERIOD' then
      return case when s.grace_ends_at is not null and p_at < s.grace_ends_at then 'GRACE_PERIOD' else 'EXPIRED' end;
    when 'CANCELED' then
      -- Abhinand, 24 Dec: a cancelled plan gets the same 2 days to pay.
      -- Stays CANCELED (works as usual) through the 2 days, then view only. (Not PAST_DUE: the hourly
      -- job may not move a cancelled plan there, and one refused gym would stop the job for all.)
      if s.cancel_effective_at is null or p_at < private.saas_extra_until(s.cancel_effective_at) then return 'CANCELED'; end if;
      return 'EXPIRED';
    else
      return 'EXPIRED';
  end case;
end;
$$;

-- The notice: same rule for trials, paid plans, cancelled plans and free access with an end date.
create or replace function private.saas_end_notice(p_gym uuid, s public.gym_subscriptions, eff text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_end timestamptz; v_kind text; v_until timestamptz; v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_last_covered date; v_stage text; v_days int;
begin
  if coalesce((select status from public.gyms where id = p_gym), '') <> 'active' then return null; end if;   -- suspended by us
  if s.complimentary_until = 'infinity' then return null; end if;   -- free access with no end date
  if s.state = 'CANCELED' then
    v_kind := case when s.cancel_from_state = 'TRIALING' then 'trial' else 'plan' end; v_end := s.cancel_effective_at;
  elsif private.saas_paid_end(s) is not null and eff <> 'TRIALING' then
    v_kind := 'plan'; v_end := private.saas_paid_end(s);
  elsif s.trial_ends_at is not null then
    v_kind := 'trial'; v_end := s.trial_ends_at;
  else
    return null;
  end if;
  if v_end is null or v_end = 'infinity' then return null; end if;
  v_until := private.saas_extra_until(v_end);
  v_last_covered := ((v_end - interval '1 second') at time zone 'Asia/Kolkata')::date;
  if now() < v_end then
    v_days := v_last_covered - v_today;
    if v_days > (private.saas_settings()).past_due_days then return null; end if;
    v_stage := 'ending';
  elsif eff = 'EXPIRED' then
    v_stage := 'view_only';
  elsif now() < v_until then
    v_stage := case when v_today = ((v_until - interval '1 second') at time zone 'Asia/Kolkata')::date then 'last_day' else 'pay_by' end;
  else
    v_stage := 'view_only';
  end if;
  return jsonb_build_object('kind', v_kind, 'stage', v_stage, 'ends_at', v_end, 'days_left', v_days,
    'pay_by', v_until - interval '1 second', 'extra_days', (private.saas_settings()).past_due_days);
end;
$$;

-- ---------------------------------------------------------------- the one money function
-- What a payment for (plan version, cycle, months, price) does if the money arrives at p_at.
-- Quoting (pay page): p_credit_from and p_cash are null. Applying: the stored quote is passed in.
create function private.saas_plan_payment(s public.gym_subscriptions, p_ver uuid, p_cycle text, p_months int, p_list int,
  p_at timestamptz, p_credit_from uuid[] default null, p_cash int default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  cfg      public.saas_billing_settings := private.saas_settings();
  v_free   timestamptz := p_at;
  v_u      timestamptz;
  v_ahead  uuid[];
  v_first  public.saas_periods;
  v_last   public.saas_periods;
  v_up     boolean := false;
  v_credit int := 0; v_cash int; v_value int;
  v_start  timestamptz; v_end timestamptz; v_full timestamptz;
  v_anchor timestamptz; v_amonths int := 0;
  v_e      timestamptz; v_kind text; v_atpay boolean; v_valid timestamptz; v_vo timestamptz; v_had interval;
  v_rank_new int; v_rank_old int; v_plan_new text; v_plan_old text;
begin
  -- Free time running now (trial or free access with an end date): an upgrade waits for its end.
  if s.complimentary_until is not null and s.complimentary_until <> 'infinity' and p_at < s.complimentary_until then
    v_free := s.complimentary_until;
  elsif p_at < private.saas_trial_end(s) then
    v_free := private.saas_trial_end(s);
  end if;
  v_u := greatest(p_at, v_free);
  -- Paid periods still ahead (days given by hand are not money: they are kept and moved, not used as credit).
  select coalesce(array_agg(x.id order by x.starts_at), '{}') into v_ahead
    from public.saas_periods x where x.gym_id = s.gym_id and x.status = 'active' and x.kind = 'paid' and x.ends_at > v_u;
  select * into v_first from public.saas_periods x where x.gym_id = s.gym_id and x.status = 'active' and x.kind = 'paid' and x.ends_at > v_u order by x.starts_at limit 1;
  select pl.rank, pl.id into v_rank_new, v_plan_new from public.saas_plan_versions v join public.saas_plans pl on pl.id = v.plan_id where v.id = p_ver;
  if v_first.id is not null then
    select pl.rank, pl.id into v_rank_old, v_plan_old from public.saas_plan_versions v join public.saas_plans pl on pl.id = v.plan_id where v.id = v_first.plan_version_id;
    v_up := coalesce(v_rank_new, 0) > coalesce(v_rank_old, 0)
            or (v_plan_new = v_plan_old and p_cycle = 'annual' and v_first.billing_cycle = 'monthly');
  end if;
  -- Applying: the credit is worked out again from the periods ahead now (another payment or a refund
  -- may have come in between); the cash is what was paid. Two links for the same upgrade: the second
  -- finds the bigger plan already ahead, so it is added after the end for its cash (two values).

  if v_up then
    v_kind := 'upgrade';
    v_start := v_u;
    select coalesce(sum(private.saas_ahead(x, v_u)), 0)::int into v_credit from public.saas_periods x where x.id = any (v_ahead);
    v_cash := coalesce(p_cash, case when v_credit <= p_list - 100 then p_list - v_credit else p_list end);
    v_value := v_cash + v_credit;
    v_anchor := v_start;
    v_full := private.saas_add_months(v_start, p_months);
    v_end := v_start + (v_full - v_start) * (v_value::float8 / p_list);
    v_atpay := v_start = p_at;
    v_valid := case when v_u > p_at then v_u end;
  else
    v_credit := 0;
    v_cash := coalesce(p_cash, p_list);
    v_value := v_cash;
    -- End of what the gym has: paid time, trial or free access with an end date.
    -- A trial that already ended counts too, also after the hourly job marked it EXPIRED (QA, 24 Dec).
    v_e := nullif(greatest(coalesce(private.saas_paid_end(s), '-infinity'::timestamptz),
                           coalesce(private.saas_trial_end(s), '-infinity'::timestamptz),
                           case when s.trial_ends_at <= p_at and s.complimentary_until is null then s.trial_ends_at else '-infinity'::timestamptz end),
                  '-infinity'::timestamptz);
    if v_e is null then
      v_start := p_at; v_atpay := true;
    elsif p_at < private.saas_extra_until(v_e) then
      v_start := v_e; v_atpay := false; v_valid := private.saas_extra_until(v_e);
    else
      -- View-only already: from the payment time, less the extra days the gym really had. A gym that
      -- ended before this rule (view-only at once) or was closed by us had fewer, or none.
      select min(e.created_at) into v_vo from public.saas_subscription_events e
       where e.gym_id = s.gym_id and e.to_state = 'EXPIRED' and e.created_at >= v_e - interval '1 minute' and e.created_at <= p_at;
      v_had := greatest(interval '0', least(make_interval(days => cfg.past_due_days),
                 least(coalesce(v_vo, private.saas_extra_until(v_e)), private.saas_extra_until(v_e)) - v_e));
      v_start := p_at - v_had; v_atpay := true;
    end if;
    -- Continue an unbroken run of full months (31 Jan → 28 Feb → 31 Mar).
    select * into v_last from public.saas_periods x where x.gym_id = s.gym_id and x.status = 'active' order by x.ends_at desc limit 1;
    v_kind := 'new';
    if v_last.id is not null and v_start = v_last.ends_at then
      select pl.rank, pl.id into v_rank_old, v_plan_old from public.saas_plan_versions v join public.saas_plans pl on pl.id = v.plan_id where v.id = v_last.plan_version_id;
      -- A bigger plan straight after the old one is still called an upgrade (full price, no credit: nothing is left).
      v_kind := case when coalesce(v_rank_new, 0) > coalesce(v_rank_old, 0)
                       or (v_plan_new = v_plan_old and p_cycle = 'annual' and v_last.billing_cycle = 'monthly') then 'upgrade'
                     when v_plan_new = v_plan_old then 'renewal' else 'new' end;
    end if;
    if v_last.id is not null and v_last.ends_at = v_start and private.saas_clean(v_last) then
      v_anchor := v_last.anchor_at; v_amonths := v_last.anchor_months + v_last.months;
    else
      v_anchor := v_start; v_amonths := 0;
    end if;
    v_full := private.saas_add_months(v_anchor, v_amonths + p_months);
    v_end := case when v_value >= p_list then v_full else v_start + (v_full - v_start) * (v_value::float8 / p_list) end;
  end if;
  return jsonb_build_object('kind', v_kind, 'start', v_start, 'end', v_end, 'credit', v_credit, 'cash', v_cash, 'value', v_value,
    'credit_from', case when v_up then to_jsonb(v_ahead) else '[]'::jsonb end,
    'anchor_at', v_anchor, 'anchor_months', v_amonths, 'starts_at_payment', v_atpay, 'valid_until', v_valid,
    'carry', case when v_up and v_cash = p_list and v_credit > 0 then v_credit else 0 end,
    'bonus_seconds', case when v_value > p_list then greatest(0, floor(extract(epoch from (v_end - private.saas_add_months(v_start, p_months)))))::int else 0 end);
end;
$$;

-- A full, untouched paid month: the next one continues its run of calendar months.
create function private.saas_clean(x public.saas_periods) returns boolean language sql immutable set search_path = '' as $$
  select x.kind = 'paid' and not x.hand_cut and x.refund_borne_paise = 0 and private.saas_value(x) = x.list_paise;
$$;

-- Lays the active periods from p_after on end to end again from p_cursor, with calendar months
-- (after a refund took days out: 15 Jan, then 15 Feb, then 15 Mar, never 18 Mar).
create function private.saas_relay(p_gym uuid, p_after timestamptz, p_cursor timestamptz, p_skip uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.saas_periods; prev public.saas_periods; cur timestamptz := p_cursor; v_anchor timestamptz; v_am int; v_full timestamptz; v_end timestamptz;
begin
  select * into prev from public.saas_periods where gym_id = p_gym and status = 'active' and ends_at = p_cursor and id is distinct from p_skip
   order by starts_at desc limit 1;
  for x in select * from public.saas_periods where gym_id = p_gym and status = 'active' and starts_at >= p_after and id is distinct from p_skip
            order by starts_at, ends_at loop
    if x.kind = 'grant' or x.hand_cut then
      v_anchor := cur; v_am := 0; v_end := cur + (x.ends_at - x.starts_at);
    else
      if prev.id is not null and prev.ends_at = cur and private.saas_clean(prev) then
        v_anchor := prev.anchor_at; v_am := prev.anchor_months + prev.months;
      else
        v_anchor := cur; v_am := 0;
      end if;
      v_full := private.saas_add_months(v_anchor, v_am + x.months);
      v_end := case when private.saas_value(x) = x.list_paise then v_full
                    else cur + (v_full - cur) * (private.saas_value(x)::float8 / x.list_paise) end;
    end if;
    update public.saas_periods set starts_at = cur, ends_at = v_end, anchor_at = v_anchor, anchor_months = v_am where id = x.id
      returning * into prev;
    cur := v_end;
  end loop;
end;
$$;

-- The paid end moved by hand (admin page, "set expired", or straight in the table): later days are
-- given as a period of their own (no money), earlier means the periods after it are cut there.
create function private.saas_hand_end(p_gym uuid, p_end timestamptz) returns void language plpgsql security definer set search_path = '' as $$
declare v_chain timestamptz := private.saas_chain_end(p_gym); v_last public.saas_periods;
begin
  if v_chain is null or p_end is null or p_end = v_chain then return; end if;
  if p_end > v_chain then
    select * into v_last from public.saas_periods where gym_id = p_gym and status = 'active' order by ends_at desc limit 1;
    if v_last.kind = 'grant' then
      update public.saas_periods set ends_at = p_end where id = v_last.id;
    else
      insert into public.saas_periods (gym_id, payment_id, plan_version_id, billing_cycle, months, starts_at, ends_at, list_paise, cash_paise, anchor_at, kind)
      values (p_gym, null, v_last.plan_version_id, v_last.billing_cycle, 1, v_chain, p_end, 1, 0, v_chain, 'grant');
    end if;
  else
    update public.saas_periods set status = 'cut', closed_at = now() where gym_id = p_gym and status = 'active' and starts_at >= p_end;
    update public.saas_periods set ends_at = p_end, hand_cut = true where gym_id = p_gym and status = 'active' and ends_at > p_end;
  end if;
end;
$$;

-- Keeps the subscription's summary fields in step with the list.
create function private.saas_sync(p_gym uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_last public.saas_periods; v_cur public.saas_periods; s public.gym_subscriptions; v_to text;
begin
  select * into v_last from public.saas_periods where gym_id = p_gym and status = 'active' order by ends_at desc limit 1;
  if v_last.id is null then
    -- No paid time left (the only payment refunded in full): back to the trial's dates, or view only.
    select * into s from public.gym_subscriptions where gym_id = p_gym for update;
    if s.complimentary_until is not null or s.state not in ('ACTIVE', 'PAST_DUE', 'GRACE_PERIOD')
       or not exists (select 1 from public.saas_periods where gym_id = p_gym) then return; end if;
    v_to := case when s.trial_ends_at is not null then 'TRIALING' else 'EXPIRED' end;
    perform set_config('xs.period_sync', 'on', true);
    update public.gym_subscriptions set current_period_end = null, current_period_start = null, state = v_to,
      plan_version_id = coalesce(free_plan_version_id, plan_version_id), prior_plan_version_id = null, prior_until = null,
      past_due_since = null, grace_ends_at = null, updated_at = now()
     where gym_id = p_gym;
    perform set_config('xs.period_sync', 'off', true);
    insert into public.saas_subscription_events (gym_id, event, from_state, to_state, source, details)
    values (p_gym, 'payment.refunded_all', s.state, v_to, 'system', jsonb_build_object('trial_ends_at', s.trial_ends_at));
    return;
  end if;
  select * into v_cur from public.saas_periods where gym_id = p_gym and status = 'active' and ends_at > now() order by starts_at limit 1;
  perform set_config('xs.period_sync', 'on', true);
  update public.gym_subscriptions set
    current_period_end = v_last.ends_at,
    current_period_start = coalesce(v_cur.starts_at, v_last.starts_at),
    plan_version_id = v_last.plan_version_id, billing_cycle = v_last.billing_cycle,
    prior_plan_version_id = null, prior_until = null,
    updated_at = now()
  where gym_id = p_gym;
  perform set_config('xs.period_sync', 'off', true);
end;
$$;

-- When the paid end is moved by hand (admin "set expired", or straight in the table), the list follows
-- (QA, 24 Dec: an upgrade must not undo a date given by hand, and a date moved back stays back).
create function private.saas_period_end_moved() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('xs.period_sync', true), 'off') = 'on' then return new; end if;
  if new.current_period_end is null or new.current_period_end is not distinct from old.current_period_end then return new; end if;
  perform private.saas_hand_end(new.gym_id, new.current_period_end);
  return new;
end;
$$;
create trigger gym_subscriptions_period_end_moved before update of current_period_end on public.gym_subscriptions
  for each row execute function private.saas_period_end_moved();

-- A refund takes its value and its days away; later periods move earlier.
create function private.saas_period_refund(p_payment uuid) returns void language plpgsql security definer set search_path = '' as $$
declare per public.saas_periods; tgt public.saas_periods; v_ref int; v_amt int; d int; v_old int; v_take int; v_newend timestamptz; v_oldend timestamptz;
begin
  select refunded_paise, amount_paise into v_ref, v_amt from public.saas_payments where id = p_payment;
  select * into per from public.saas_periods where payment_id = p_payment for update;
  if not found then return; end if;
  -- Refunds are in rupees paid (tax included when charged); the period holds value before tax.
  v_ref := case when coalesce(v_amt, 0) <= 0 then 0 when v_ref >= v_amt then per.cash_paise
                else floor(coalesce(v_ref, 0)::numeric * per.cash_paise / v_amt)::int end;
  d := coalesce(v_ref, 0) - per.refund_recorded_paise;
  if d <= 0 then return; end if;
  update public.saas_periods set refund_recorded_paise = v_ref where id = per.id;
  tgt := per;
  while tgt.status = 'closed' and tgt.closed_by_payment is not null loop   -- its credit moved to an upgrade: take it from there
    select * into tgt from public.saas_periods where payment_id = tgt.closed_by_payment for update;
    exit when not found;
  end loop;
  if tgt.id is null or tgt.status <> 'active' then
    update public.saas_periods set refund_excess_paise = refund_excess_paise + d where id = per.id;
    return;
  end if;
  v_old := private.saas_value(tgt);
  v_take := least(d, private.saas_ahead(tgt, now()));
  if d > v_take then update public.saas_periods set refund_excess_paise = refund_excess_paise + (d - v_take) where id = per.id; end if;
  if v_take <= 0 then return; end if;
  v_oldend := tgt.ends_at;
  v_newend := tgt.starts_at + (tgt.ends_at - tgt.starts_at) * ((v_old - v_take)::float8 / v_old);
  update public.saas_periods set refund_borne_paise = refund_borne_paise + v_take, ends_at = v_newend,
         status = case when v_old - v_take = 0 then 'refunded' else status end
   where id = tgt.id;
  -- Later periods move up to the new end, each a full calendar month again.
  perform private.saas_relay(tgt.gym_id, v_oldend, v_newend, tgt.id);
  perform private.saas_sync(tgt.gym_id);
end;
$$;

create or replace function private.saas_refresh_refunds(p_payment uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ref int; v_amt int;
begin
  select coalesce(sum(amount_paise), 0) into v_ref from public.saas_refunds where payment_id = p_payment and status in ('processed', 'recorded');
  select amount_paise into v_amt from public.saas_payments where id = p_payment;
  update public.saas_payments set refunded_paise = least(v_ref, v_amt) where id = p_payment;
  update public.saas_invoices set refunded_paise = least(v_ref, v_amt),
         status = case when v_ref = 0 then 'paid' when v_ref >= v_amt then 'refunded' else 'partially_refunded' end
   where payment_id = p_payment;
  perform private.saas_period_refund(p_payment);
end;
$$;

revoke all on function private.saas_trial_end(public.gym_subscriptions), private.saas_value(public.saas_periods), private.saas_ahead(public.saas_periods, timestamptz),
  private.saas_chain_end(uuid), private.saas_plan_payment(public.gym_subscriptions, uuid, text, int, int, timestamptz, uuid[], int),
  private.saas_sync(uuid), private.saas_period_refund(uuid), private.saas_clean(public.saas_periods),
  private.saas_relay(uuid, timestamptz, timestamptz, uuid), private.saas_hand_end(uuid, timestamptz) from public, anon, authenticated;

-- Cancelling during the 2 extra days does not start them again (QA small point 1): access ends at the
-- end that already passed, so the same pay-by date stays.
create or replace function public.cancel_subscription(p_gym uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.gym_subscriptions; eff text; v_at timestamptz;
begin
  perform private.require_billing(p_gym);
  select * into s from public.gym_subscriptions where gym_id = p_gym for update;
  eff := private.saas_effective_state(s);
  if s.complimentary_until is not null and now() < s.complimentary_until then
    raise exception 'XS409: complimentary access has nothing to cancel' using errcode = 'P0001';
  end if;
  if eff not in ('TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD') then
    raise exception 'XS409: there is nothing to cancel' using errcode = 'P0001';
  end if;
  v_at := case when eff = 'TRIALING' then s.trial_ends_at
               else coalesce(private.saas_paid_end(s), private.saas_trial_end(s), s.trial_ends_at, now()) end;
  if eff <> s.state then perform private.saas_set_state(p_gym, eff, 'state.refreshed', 'system', '{}'::jsonb); end if;
  update public.gym_subscriptions set canceled_at = now(), cancel_effective_at = v_at,
         cancel_from_state = case when eff = 'TRIALING' or (eff = 'PAST_DUE' and private.saas_paid_end(s) is null) then 'TRIALING' else eff end,
         cancel_reason = left(nullif(btrim(p_reason), ''), 300), updated_at = now() where gym_id = p_gym;
  perform private.saas_set_state(p_gym, 'CANCELED', 'subscription.cancelled', 'owner',
    jsonb_build_object('effective_at', v_at, 'reason', left(nullif(btrim(p_reason), ''), 300)));
  return jsonb_build_object('cancelled', true, 'access_until', v_at);
end;
$$;

-- Admin "set plan" applies to a paying gym too (QA, 24 Dec): the plan of the time it has now and
-- ahead changes; the money and dates stay.
create or replace function public.admin_set_plan(p_gym uuid, p_version uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b jsonb; v_reason text := private.require_reason(p_reason);
begin
  perform private.require_platform('admin');
  if not exists (select 1 from public.saas_plan_versions where id = p_version) then raise exception 'XS422: unknown plan version' using errcode = '22023'; end if;
  b := private.admin_sub_snapshot(p_gym);
  update public.saas_periods set plan_version_id = p_version where gym_id = p_gym and status = 'active' and ends_at > now();
  perform set_config('xs.period_sync', 'on', true);
  update public.gym_subscriptions set plan_version_id = p_version,
         free_plan_version_id = case when free_plan_version_id is not null then p_version end, updated_at = now() where gym_id = p_gym;
  perform set_config('xs.period_sync', 'off', true);
  if not found then raise exception 'XS404: gym not found' using errcode = 'P0001'; end if;
  perform private.saas_set_state(p_gym, (select state from public.gym_subscriptions where gym_id = p_gym), 'plan.set_by_admin', 'admin',
    jsonb_build_object('version', p_version, 'reason', v_reason));
  perform private.admin_log('plan.set', 'gym', p_gym::text, v_reason, b, private.admin_sub_snapshot(p_gym));
  return private.admin_sub_snapshot(p_gym);
end;
$$;

-- ---------------------------------------------------------------- pay page, payment, entitlements
create or replace function public.prepare_saas_checkout(p_gym uuid, p_plan text, p_cycle text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  cfg    public.saas_billing_settings := private.saas_settings();
  s      public.gym_subscriptions;
  cur    public.saas_plan_versions;
  nv     public.saas_plan_versions;
  pl     public.saas_plans;
  g      public.gyms;
  eff    text;
  v_kind text;
  v_list int; v_credit int := 0; v_months int; v_start timestamptz; v_amount int;
  v_last public.saas_payments;
  v_email text; v_open int; v_cur_rank int;
  v_value int := 0; v_bonus int := 0; v_end timestamptz; v_valid timestamptz;
  r jsonb;
begin
  if auth.uid() is null then raise exception 'XS401: sign in required' using errcode = '42501'; end if;
  if not private.has_permission(p_gym, 'billing.manage') then
    raise exception 'XS403: only the gym owner can pay for XS Gym' using errcode = '42501';
  end if;
  if p_cycle not in ('monthly', 'annual') then raise exception 'XS422: choose monthly or yearly' using errcode = '22023'; end if;
  select * into pl from public.saas_plans where id = p_plan and is_public and is_active;
  if not found then raise exception 'XS422: that plan is not available' using errcode = '22023'; end if;
  select * into s from public.gym_subscriptions where gym_id = p_gym;
  select * into cur from public.saas_plan_versions where id = s.plan_version_id;
  select * into nv from public.saas_plan_versions where plan_id = p_plan and status = 'active';
  if not found then
    if not cfg.allow_provisional_checkout then
      raise exception 'XS503: % is not on sale yet', pl.display_name using errcode = 'P0001';
    end if;
    select * into nv from public.saas_plan_versions where plan_id = p_plan and status = 'draft' order by version desc limit 1;
    if not found then raise exception 'XS503: % is not on sale yet', pl.display_name using errcode = 'P0001'; end if;
  end if;
  -- Agreed terms: staying on (or paying ahead for) the plan you have keeps your version's prices.
  if cur.plan_id = p_plan and (case p_cycle when 'monthly' then cur.monthly_price_paise else cur.annual_price_paise end) is not null
     and s.current_period_end is not null   -- they have paid for this version before
     and not (s.complimentary_until is not null and now() < s.complimentary_until) then
    nv := cur;
  elsif s.pending_plan_version_id is not null and (select plan_id from public.saas_plan_versions where id = s.pending_plan_version_id) = p_plan then
    select * into nv from public.saas_plan_versions where id = s.pending_plan_version_id;
  end if;
  v_list := case p_cycle when 'monthly' then nv.monthly_price_paise else nv.annual_price_paise end;
  if v_list is null then raise exception 'XS422: % is not sold %', pl.display_name, case p_cycle when 'monthly' then 'monthly' else 'yearly' end using errcode = '22023'; end if;
  v_months := case p_cycle when 'monthly' then 1 else 12 end;

  -- One function decides kind, dates, credit and extra days, here and when the money arrives.
  r := private.saas_plan_payment(s, nv.id, p_cycle, v_months, v_list, now());
  v_kind := r->>'kind';
  v_credit := v_list - (r->>'cash')::int;            -- credit taken off the price (0 when it becomes extra days)
  v_amount := private.saas_gross(v_list - v_credit);
  v_start := (r->>'start')::timestamptz; v_end := (r->>'end')::timestamptz; v_valid := (r->>'valid_until')::timestamptz;
  v_bonus := (r->>'bonus_seconds')::int; v_value := (r->>'carry')::int;
  select * into g from public.gyms where id = p_gym;
  select count(*) into v_open from public.saas_payments where gym_id = p_gym and created_at > now() - interval '1 hour';
  if v_open >= 10 then
    raise exception 'XS429: too many payment attempts. Please wait a while and try again.' using errcode = 'P0001';
  end if;
  select email into v_email from auth.users where id = auth.uid();
  return jsonb_build_object(
    'gym_id', g.id, 'gym_name', g.name, 'gym_phone', g.phone, 'slug', g.slug, 'user_id', auth.uid(), 'email', v_email,
    'plan_id', pl.id, 'plan_name', pl.display_name, 'plan_version_id', nv.id, 'provisional', nv.provisional,
    'cycle', p_cycle, 'months', v_months, 'kind', v_kind,
    'list_price_paise', v_list, 'credit_paise', v_credit, 'amount_paise', v_amount,
    'tax_paise', (select tax from private.saas_tax(v_amount, (select state_code from public.saas_billing_profiles where gym_id = p_gym))),
    'period_start', v_start, 'period_end', v_end,
    -- unused paid days worth more than the price: their value and the extra time on the new period
    'carry_paise', v_value, 'bonus_seconds', v_bonus, 'bonus_days', floor(v_bonus / 86400.0)::int,
    'credit_from', r->'credit_from',
    'quote_valid_until', v_valid,
    -- true = the period starts when the money arrives (view-only already, or an upgrade while the plan runs);
    -- the pay page then says "Starts when you pay" and xs-billing does not compare the start time.
    'starts_at_payment', (r->>'starts_at_payment')::boolean,
    'gst_status', cfg.gst_status, 'prices_include_gst', cfg.prices_include_gst,
    -- legacy keys read by older xs-billing builds
    'price_code', case p_cycle when 'monthly' then 'monthly' else 'yearly' end, 'label', pl.display_name || case p_cycle when 'monthly' then ' monthly' else ' yearly' end);
end;
$$;

create or replace function public.apply_saas_payment(p_link_id text, p_payment_id text, p_amount_paise int, p_paid_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cfg    public.saas_billing_settings := private.saas_settings();
  p      public.saas_payments;
  s      public.gym_subscriptions;
  eff    text;
  v_ver  uuid; v_cycle text; v_kind text;
  v_from timestamptz; v_to timestamptz;
  v_inv  public.saas_invoices;
  v_grant boolean;
  v_at   timestamptz;   -- when the customer paid (Razorpay's time); now() = when we heard
  v_base public.gym_subscriptions;
  v_tick public.saas_subscription_events;
  v_list int; r jsonb;
begin
  select * into p from public.saas_payments where link_id = p_link_id for update;
  if not found then raise exception 'XS404: payment not found' using errcode = 'P0001'; end if;
  if p.status = 'paid' then
    return jsonb_build_object('applied', false, 'already', true, 'paid_until', p.period_end, 'gym_id', p.gym_id,
      'invoice', (select number from public.saas_invoices where payment_id = p.id));
  end if;
  if p_amount_paise is distinct from p.amount_paise then
    raise exception 'XS409: paid amount % does not match %', p_amount_paise, p.amount_paise using errcode = 'P0001';
  end if;

  select * into s from public.gym_subscriptions where gym_id = p.gym_id for update;
  -- Razorpay's payment time counts, not when the message reached us. A time that is in the
  -- future or before the link existed is not trusted: then the time we heard of it counts.
  v_at := case when p_paid_at is not null and p_paid_at <= now() + interval '5 minutes' and p_paid_at >= p.created_at - interval '5 minutes'
               then least(p_paid_at, now()) else now() end;
  -- If the hourly tick ended the plan after the customer had already paid, judge as before the tick.
  v_base := s;
  if s.state = 'EXPIRED' then
    -- The latest "ended by the tick" event, whatever came after it (a failed attempt, a reminder…).
    select * into v_tick from public.saas_subscription_events
     where gym_id = p.gym_id and event = 'subscription.expired' and source = 'tick' order by id desc limit 1;
    if v_tick.id is not null and v_tick.created_at > v_at and v_tick.from_state is not null
       and not exists (select 1 from public.saas_subscription_events e where e.gym_id = p.gym_id and e.id > v_tick.id
                       and e.to_state is distinct from 'EXPIRED' and e.to_state is not null) then
      v_base.state := v_tick.from_state;
    end if;
  end if;
  -- Test-mode payments grant access only in test databases or for Xelorsoft's test gyms.
  v_grant := coalesce(p.mode, 'test') = 'live' or cfg.test_payments_grant_access or coalesce(s.billing_test, false);
  eff := private.saas_state_at(v_base, v_at);
  v_ver := coalesce(p.plan_version_id, (select id from public.saas_plan_versions where plan_id = 'launch' and version = 1));
  v_cycle := coalesce(p.billing_cycle, case when p.months >= 12 then 'annual' else 'monthly' end);
  v_kind := p.kind;

  -- The same function the pay page used, at the time the customer paid, against the periods it was quoted for.
  v_list := coalesce(p.list_price_paise, p.amount_paise + coalesce(p.credit_paise, 0));
  r := private.saas_plan_payment(v_base, v_ver, v_cycle, p.months, v_list, v_at, coalesce(p.credit_from, '{}'::uuid[]),
                                 v_list - coalesce(p.credit_paise, 0));
  v_kind := r->>'kind';
  v_from := (r->>'start')::timestamptz; v_to := (r->>'end')::timestamptz;

  update public.saas_payments
     set status = 'paid', payment_id = coalesce(p_payment_id, payment_id), paid_at = v_at, confirmed_at = now(),
         period_start = v_from, period_end = v_to, plan_version_id = v_ver, billing_cycle = v_cycle, grants_access = v_grant, kind = v_kind
   where id = p.id;

  if v_grant then
    if v_kind = 'upgrade' then
      -- The periods it replaces are closed; their remaining value moves into the new period (same sum as the credit).
      update public.saas_periods x set status = 'closed', closed_at = now(), credit_out_paise = private.saas_ahead(x, v_from), closed_by_payment = p.id
       where x.id in (select (jsonb_array_elements_text(r->'credit_from'))::uuid);
    end if;
    insert into public.saas_periods (gym_id, payment_id, plan_version_id, billing_cycle, months, starts_at, ends_at, list_paise,
      cash_paise, credit_in_paise, anchor_at, anchor_months)
    values (p.gym_id, p.id, v_ver, v_cycle, p.months, v_from, v_to, v_list, (r->>'cash')::int, (r->>'credit')::int,
      (r->>'anchor_at')::timestamptz, (r->>'anchor_months')::int);
    if v_kind = 'upgrade' and v_from < v_to then
      -- Days given by hand that lay ahead are kept: they follow the new period (QA, 24 Dec).
      insert into public.saas_periods (gym_id, payment_id, plan_version_id, billing_cycle, months, starts_at, ends_at, list_paise, cash_paise, anchor_at, kind)
      select gym_id, null, plan_version_id, billing_cycle, months, v_from, ends_at, 1, 0, v_from, 'grant'
        from public.saas_periods where gym_id = p.gym_id and status = 'active' and kind = 'grant' and starts_at < v_from and ends_at > v_from;
      update public.saas_periods set ends_at = v_from where gym_id = p.gym_id and status = 'active' and kind = 'grant' and starts_at < v_from and ends_at > v_from;
      perform private.saas_relay(p.gym_id, v_from, v_to, (select id from public.saas_periods where payment_id = p.id));
    end if;
    -- EXPIRED/CANCELED/… → ACTIVE (validated); ACTIVE → ACTIVE is a renewal event.
    perform private.saas_set_state(p.gym_id, 'ACTIVE', 'payment.applied', 'gateway',
      jsonb_build_object('saas_payment_id', p.id, 'kind', v_kind, 'amount_paise', p.amount_paise, 'mode', p.mode,
                         'period_start', v_from, 'period_end', v_to, 'paid_at', v_at, 'confirmed_at', now(), 'credit_paise', (r->>'credit')::int));
    update public.gym_subscriptions set
      past_due_since = null, grace_ends_at = null,
      canceled_at = null, cancel_effective_at = null, cancel_reason = null, cancel_from_state = null,
      pending_plan_version_id = null, pending_cycle = null,
      complimentary_until = case when is_pilot then null else complimentary_until end,
      trial_eligible = false,
      updated_at = now()
    where gym_id = p.gym_id;
    perform private.saas_sync(p.gym_id);
  else
    insert into public.saas_subscription_events (gym_id, event, from_state, to_state, source, details)
    values (p.gym_id, 'payment.test_recorded', s.state, s.state, 'gateway',
            jsonb_build_object('saas_payment_id', p.id, 'note', 'Test-mode payment: recorded, access unchanged'));
  end if;

  v_inv := private.saas_issue_invoice(p.id);
  perform private.audit(p.gym_id, 'billing.paid', 'saas_payment', p.id,
    jsonb_build_object('amount_paise', p.amount_paise, 'months', p.months, 'mode', p.mode, 'kind', v_kind,
                       'payment_id', p_payment_id, 'paid_until', v_to, 'invoice', v_inv.number, 'grants_access', v_grant));
  return jsonb_build_object('applied', true, 'already', false, 'paid_until', v_to, 'gym_id', p.gym_id,
                            'invoice', v_inv.number, 'grants_access', v_grant);
end;
$$;

create or replace function public.gym_entitlements(p_gym uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s   public.gym_subscriptions;
  v   public.saas_plan_versions;
  pv  public.saas_plan_versions;
  cfg public.saas_billing_settings := private.saas_settings();
  eff text;
begin
  if not private.is_staff(p_gym) and private.platform_role() is null then
    raise exception 'XS403: you do not have permission to do this' using errcode = '42501';
  end if;
  select * into s from public.gym_subscriptions where gym_id = p_gym;
  if not found then return null; end if;
  select * into v from public.saas_plan_versions where id = private.saas_version_id_at(s, now());   -- trial or old plan until a period paid early starts
  select * into pv from public.saas_plan_versions where id = s.pending_plan_version_id;
  eff := private.saas_effective_state(s);
  return jsonb_build_object(
    'state', s.state, 'effective_state', eff, 'access', private.saas_access(p_gym),
    'can_write', private.can_write(p_gym),
    'plan_id', v.plan_id, 'plan_name', (select display_name from public.saas_plans where id = v.plan_id),
    'plan_version_id', v.id, 'plan_version', v.version, 'provisional', v.provisional,
    'features', v.features,
    'limits', jsonb_build_object('members', v.member_limit, 'staff', v.staff_limit, 'branches', v.branch_limit),
    'usage', jsonb_build_object('members', private.active_member_count(p_gym), 'staff', private.active_staff_count(p_gym)),
    'billing_cycle', s.billing_cycle,
    'trial_started_at', s.trial_started_at, 'trial_ends_at', s.trial_ends_at, 'trial_eligible', s.trial_eligible,
    'current_period_start', s.current_period_start, 'current_period_end', s.current_period_end,
    'past_due_since', case when eff in ('PAST_DUE', 'GRACE_PERIOD') then coalesce(s.past_due_since, s.current_period_end) end,
    'grace_ends_at', case when eff in ('PAST_DUE', 'GRACE_PERIOD')
      then coalesce(s.grace_ends_at, private.saas_extra_until(s.current_period_end) + make_interval(days => cfg.grace_days)) end,
    'cancel_effective_at', s.cancel_effective_at, 'canceled_at', s.canceled_at,
    'pending_plan_id', pv.plan_id, 'pending_cycle', s.pending_cycle,
    'complimentary_until', s.complimentary_until, 'is_pilot', s.is_pilot,
    'expired_access', cfg.expired_access,
    -- Plan-end notice (same rule for every gym). All dates from the server, never the phone.
    'extra_days', cfg.past_due_days,
    'end_notice', private.saas_end_notice(p_gym, s, eff),
    -- A paid period that starts later with another plan (paid early): shown on the Subscription page.
    'upcoming', (select jsonb_build_object('plan_id', v2.plan_id, 'plan_name', pl.display_name, 'cycle', x.billing_cycle, 'starts_at', x.starts_at)
                   from public.saas_periods x join public.saas_plan_versions v2 on v2.id = x.plan_version_id join public.saas_plans pl on pl.id = v2.plan_id
                  where x.gym_id = p_gym and x.status = 'active' and x.starts_at > now()
                    and x.plan_version_id is distinct from private.saas_version_id_at(s, now())
                  order by x.starts_at limit 1),
    'server_now', now(),
    'today_ist', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'));
end;
$$;

-- Paid dates changed by hand before this release are kept as they are (QA, 24 Dec: check live gyms
-- whose paid date differs from their last payment's end); refunds recorded while this was undone are
-- taken off; then each gym's summary is written from the list.
do $$ declare g record; p uuid; begin
  for g in select s.gym_id, s.current_period_end from public.gym_subscriptions s
            where s.current_period_end is not null and exists (select 1 from public.saas_periods x where x.gym_id = s.gym_id and x.status = 'active') loop
    perform private.saas_hand_end(g.gym_id, g.current_period_end);
  end loop;
  for p in select x.payment_id from public.saas_periods x join public.saas_payments y on y.id = x.payment_id
            where coalesce(y.refunded_paise, 0) > 0 and x.status <> 'refunded' loop
    perform private.saas_period_refund(p);
  end loop;
  for g in select distinct gym_id from public.saas_periods where status = 'active' loop perform private.saas_sync(g.gym_id); end loop;
end $$;
