-- Plan-end rule for every gym (Abhinand, 24 Dec 2026). Replaces the one-gym pay-by idea.
--   * ONE setting, saas_billing_settings.past_due_days, now 2: the extra days after ANY trial or
--     paid plan ends. Used by the database, the texts and the screens; no number in the code.
--   * The last extra day ends at 23:59:59 India time of (the last day the plan covered + 2 days).
--     An end time in the middle of a day counts that whole day as covered: a plan that ends
--     15 Jan 14:00 works until 17 Jan 23:59:59. An end at exactly 00:00 covers the day before.
--   * During the extra days the gym works normally; after them it is view-only.
--   * The extra days are not free: paid before the end, the new period starts at the end;
--     paid within the extra days, it starts when the old one ended; paid after view-only
--     began, it starts at the payment time.
--   * The time that counts is when the customer paid (Razorpay's payment time), not when the
--     message reached us; both are kept (paid_at, confirmed_at).
--   * The pay page and the payment use the same function (saas_period_start), so the dates
--     shown before paying are the dates applied.
--   * A trial that already ended and is stored as ended gets no new days; complimentary gyms
--     and gyms suspended by Xelorsoft see no notice.
--   * QA G4 fixes (24 Dec): a plan paid early starts with its period (the trial or old plan stays
--     until then); upgrade credit counts every paid day still ahead, and credit above the new price
--     becomes extra days; months are counted in India time; free access and hand-made periods end
--     on their date and then follow the same rule; a smaller plan can be paid during the extra days.
-- Undo: supabase/rollback/20261224090000_end_days.down.sql

alter table public.saas_billing_settings alter column past_due_days set default 2;
update public.saas_billing_settings set past_due_days = 2;
comment on column public.saas_billing_settings.past_due_days is
  'Extra days after any trial or paid plan ends (normal work, then view-only). Used by every screen and text.';
alter table public.saas_payments add column confirmed_at timestamptz;
comment on column public.saas_payments.paid_at is 'When the customer paid (Razorpay''s payment time).';
comment on column public.saas_payments.confirmed_at is 'When the payment reached XS Gym (webhook or check).';

-- The plan in force until a period paid early starts (QA fault 1): the trial or old plan.
alter table public.gym_subscriptions add column prior_plan_version_id uuid references public.saas_plan_versions (id),
  add column prior_until timestamptz;
comment on column public.gym_subscriptions.prior_plan_version_id is 'Plan that stays in force until prior_until, when a period paid early starts (trial or old plan).';
-- Credit above the new price becomes extra time on the new period (QA fault 2).
alter table public.saas_payments add column bonus_seconds int not null default 0 check (bonus_seconds >= 0);
comment on column public.saas_payments.bonus_seconds is 'Extra time added to this period from unused paid days worth more than its price.';

-- Months are counted on the India calendar (QA fault 3): 1 March 00:30 IST + 1 month = 1 April 00:30 IST.
create function private.saas_add_months(p_from timestamptz, p_months int)
returns timestamptz language sql immutable set search_path = '' as $$
  select ((p_from at time zone 'Asia/Kolkata') + make_interval(months => p_months)) at time zone 'Asia/Kolkata';
$$;

-- End of what the gym has (paid period, or free access with an end date) (QA fault 4).
create function private.saas_paid_end(s public.gym_subscriptions)
returns timestamptz language sql immutable set search_path = '' as $$
  select coalesce(s.current_period_end, case when s.complimentary_until is not null and s.complimentary_until <> 'infinity' then s.complimentary_until end);
$$;

-- Which plan version is in force at p_at.
create function private.saas_version_id_at(s public.gym_subscriptions, p_at timestamptz)
returns uuid language sql immutable set search_path = '' as $$
  -- Free access granted by Xelorsoft uses its own plan; an older plan only bridges to the period it was set for.
  select case when s.prior_until is not null and p_at < s.prior_until and s.prior_plan_version_id is not null
               and s.current_period_start is not distinct from s.prior_until
               and not (s.complimentary_until is not null and p_at < s.complimentary_until)
              then s.prior_plan_version_id else s.plan_version_id end;
$$;

create or replace function private.saas_version(p_gym uuid)
returns public.saas_plan_versions language sql stable security definer set search_path = '' as $$
  select v.* from public.gym_subscriptions s join public.saas_plan_versions v on v.id = private.saas_version_id_at(s, now()) where s.gym_id = p_gym;
$$;

-- Exclusive end of the extra days: midnight India time after the last extra day.
create function private.saas_extra_until(p_end timestamptz)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select case when p_end is null then null when p_end = 'infinity' then 'infinity'::timestamptz else
    (((p_end - interval '1 second') at time zone 'Asia/Kolkata')::date + (private.saas_settings()).past_due_days + 1)::timestamp
      at time zone 'Asia/Kolkata' end;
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
      -- Ended trials keep working until the last extra day (still TRIALING; the app shows the notice).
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
      return case when s.cancel_effective_at is not null and p_at < s.cancel_effective_at then 'CANCELED' else 'EXPIRED' end;
    else
      return 'EXPIRED';
  end case;
end;
$$;


create or replace function private.saas_effective_state(s public.gym_subscriptions)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  return private.saas_state_at(s, now());
end;
$$;


-- Where the next paid period starts if the money arrives at p_at. Used by the pay page
-- (prepare_saas_checkout, at now()) and by apply_saas_payment (at the payment time).
create function private.saas_period_start(s public.gym_subscriptions, p_kind text, p_at timestamptz)
returns timestamptz language plpgsql stable security definer set search_path = '' as $$
declare eff text := private.saas_state_at(s, p_at);
begin
  if s.is_pilot and s.complimentary_until is not null and p_at < s.complimentary_until then
    return case when s.complimentary_until = 'infinity' then p_at else s.complimentary_until end;
  end if;
  -- Upgrade while the plan is running: starts now (the unused part is credited).
  if p_kind = 'upgrade' and eff in ('ACTIVE', 'CANCELED') and private.saas_paid_end(s) is not null and p_at < private.saas_paid_end(s) then
    return p_at;
  end if;
  -- Trial, before its end or within the extra days: starts when the trial ends.
  if eff = 'TRIALING' or (eff = 'CANCELED' and s.cancel_from_state = 'TRIALING') then
    return coalesce(s.trial_ends_at, p_at);
  end if;
  -- Paid plan, before its end or within the extra days: starts when the old period ends.
  if eff in ('ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'CANCELED') and private.saas_paid_end(s) is not null then
    return private.saas_paid_end(s);
  end if;
  -- View-only already: starts at the payment time.
  return p_at;
end;
$$;

-- What the plan-end banner and popup show. null = nothing.
create function private.saas_end_notice(p_gym uuid, s public.gym_subscriptions, eff text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_end timestamptz; v_kind text; v_until timestamptz; v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_last_covered date; v_stage text; v_days int;
begin
  if coalesce((select status from public.gyms where id = p_gym), '') <> 'active' then return null; end if;   -- suspended by us
  if s.complimentary_until = 'infinity' then return null; end if;   -- free access with no end date
  if eff in ('TRIALING') or (eff = 'EXPIRED' and private.saas_paid_end(s) is null) then
    v_kind := 'trial'; v_end := s.trial_ends_at;
  elsif eff in ('ACTIVE', 'PAST_DUE', 'GRACE_PERIOD') or (eff = 'EXPIRED' and private.saas_paid_end(s) is not null) then
    v_kind := 'plan'; v_end := private.saas_paid_end(s);
  else
    return null;   -- cancelled: the owner chose to stop
  end if;
  if v_end is null or v_end = 'infinity' then return null; end if;
  -- A scheduled period that has not started yet is still "running".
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
revoke all on function private.saas_add_months(timestamptz, int), private.saas_paid_end(public.gym_subscriptions),
  private.saas_version_id_at(public.gym_subscriptions, timestamptz) from public, anon, authenticated;
revoke all on function private.saas_extra_until(timestamptz), private.saas_state_at(public.gym_subscriptions, timestamptz),
  private.saas_period_start(public.gym_subscriptions, text, timestamptz), private.saas_end_notice(uuid, public.gym_subscriptions, text)
  from public, anon, authenticated;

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
    'server_now', now(),
    'today_ist', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'));
end;
$$;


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

  eff := private.saas_effective_state(s);
  v_cur_rank := coalesce((select rank from public.saas_plans where id = cur.plan_id), 0);
  -- The payment that bought the current period (latest one that granted access)
  select * into v_last from public.saas_payments
   where gym_id = p_gym and status = 'paid' and coalesce(grants_access, true) order by period_end desc nulls last limit 1;

  if s.is_pilot and s.complimentary_until is not null and now() < s.complimentary_until then
    v_kind := 'new';
  elsif eff = 'TRIALING' or (eff = 'CANCELED' and s.cancel_from_state = 'TRIALING') then
    v_kind := 'new';
  elsif eff = 'EXPIRED' or s.current_period_end is null or v_last.id is null then
    v_kind := 'new';
  elsif eff in ('PAST_DUE', 'GRACE_PERIOD') and pl.rank < v_cur_rank then
    v_kind := 'new';   -- the period has already ended: a smaller plan just starts at the old end
  elsif cur.plan_id = p_plan and coalesce(s.billing_cycle, 'monthly') = p_cycle then
    v_kind := 'renewal';
  elsif s.pending_plan_version_id is not null and (select plan_id from public.saas_plan_versions where id = s.pending_plan_version_id) = p_plan
        and coalesce(s.pending_cycle, p_cycle) = p_cycle then
    v_kind := 'renewal';   -- scheduled downgrade paid in advance
  elsif pl.rank > v_cur_rank or (pl.rank = v_cur_rank and p_cycle = 'annual' and s.billing_cycle = 'monthly' and cur.plan_id = p_plan) then
    v_kind := 'upgrade';
    -- Every paid day still ahead counts: the rest of this period and any period paid in advance.
    select coalesce(floor(sum((p.amount_paise + p.credit_paise)::numeric
             * extract(epoch from (p.period_end - greatest(now(), p.period_start)))
             / nullif(extract(epoch from (p.period_end - p.period_start)), 0))), 0)::int
      into v_value
      from public.saas_payments p
     where p.gym_id = p_gym and p.status = 'paid' and coalesce(p.grants_access, true)
       and p.period_start is not null and p.period_end > now();
    if v_value <= v_list - 100 then
      v_credit := v_value;                    -- less than the new price: pay the difference
    else
      v_credit := 0; v_bonus := -1;           -- worth more: pay the price, all of it becomes extra days (below)
    end if;
  else
    raise exception 'XS409: to move to a smaller plan or monthly billing, schedule it in Subscription; it starts when the current period ends.'
      using errcode = 'P0001';
  end if;

  -- The same function decides the dates when the money arrives (apply_saas_payment).
  v_start := private.saas_period_start(s, v_kind, now());
  v_end := private.saas_add_months(v_start, v_months);
  if v_bonus = -1 then
    v_bonus := floor(v_value::numeric / v_list * extract(epoch from (v_end - v_start)))::int;
    v_end := v_end + make_interval(secs => v_bonus);
  end if;
  v_amount := private.saas_gross(v_list - v_credit);
  -- A fixed start holds until the old period's last extra day ends; the link closes then.
  v_valid := case when v_start <> now() then private.saas_extra_until(coalesce(private.saas_paid_end(s), s.trial_ends_at)) end;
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
    'carry_paise', case when v_bonus > 0 then v_value else 0 end, 'bonus_seconds', v_bonus, 'bonus_days', floor(v_bonus / 86400.0)::int,
    'quote_valid_until', v_valid,
    -- true = the period starts when the money arrives (view-only already, or an upgrade while the plan runs);
    -- the pay page then says "Starts when you pay" and xs-billing does not compare the start time.
    'starts_at_payment', v_start = now(),
    'gst_status', cfg.gst_status, 'prices_include_gst', cfg.prices_include_gst,
    -- legacy keys read by older xs-billing builds
    'price_code', case p_cycle when 'monthly' then 'monthly' else 'yearly' end, 'label', pl.display_name || case p_cycle when 'monthly' then ' monthly' else ' yearly' end);
end;
$$;


drop function public.apply_saas_payment(text, text, int);
create function public.apply_saas_payment(p_link_id text, p_payment_id text, p_amount_paise int, p_paid_at timestamptz default null)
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

  -- The period is decided with the same function the pay page used, at the time the customer paid.
  v_from := private.saas_period_start(v_base, v_kind, v_at);
  v_to := private.saas_add_months(v_from, p.months) + make_interval(secs => coalesce(p.bonus_seconds, 0));

  update public.saas_payments
     set status = 'paid', payment_id = coalesce(p_payment_id, payment_id), paid_at = v_at, confirmed_at = now(),
         period_start = v_from, period_end = v_to, plan_version_id = v_ver, billing_cycle = v_cycle, grants_access = v_grant
   where id = p.id;

  if v_grant then
    -- EXPIRED/CANCELED/… → ACTIVE (validated); ACTIVE → ACTIVE is a renewal event.
    perform private.saas_set_state(p.gym_id, 'ACTIVE', 'payment.applied', 'gateway',
      jsonb_build_object('saas_payment_id', p.id, 'kind', v_kind, 'amount_paise', p.amount_paise, 'mode', p.mode,
                         'period_start', v_from, 'period_end', v_to, 'paid_at', v_at, 'confirmed_at', now()));
    update public.gym_subscriptions set
      -- A period that starts later: the plan in force now (trial or old plan) stays until then.
      prior_plan_version_id = case
        when v_from > v_at and s.prior_until is not null and v_at < s.prior_until then s.prior_plan_version_id
        when v_from > v_at and v_ver is distinct from private.saas_version_id_at(s, v_at) then private.saas_version_id_at(s, v_at)
        end,
      prior_until = case
        when v_from > v_at and s.prior_until is not null and v_at < s.prior_until then s.prior_until
        when v_from > v_at and v_ver is distinct from private.saas_version_id_at(s, v_at) then v_from
        end,
      plan_version_id = v_ver, billing_cycle = v_cycle,
      current_period_start = v_from, current_period_end = v_to,
      past_due_since = null, grace_ends_at = null,
      canceled_at = null, cancel_effective_at = null, cancel_reason = null, cancel_from_state = null,
      pending_plan_version_id = case when pending_plan_version_id = v_ver then null else pending_plan_version_id end,
      pending_cycle = case when pending_plan_version_id = v_ver then null else pending_cycle end,
      complimentary_until = case when is_pilot then null else complimentary_until end,
      trial_eligible = false,
      updated_at = now()
    where gym_id = p.gym_id;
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
revoke all on function public.apply_saas_payment(text, text, int, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_saas_payment(text, text, int, timestamptz) to service_role;


create or replace function private.process_gateway_event(p_event text, p_payload jsonb, p_created_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  link jsonb := p_payload #> '{payment_link,entity}';
  pay  jsonb := p_payload #> '{payment,entity}';
  ref  jsonb := p_payload #> '{refund,entity}';
  dis  jsonb := p_payload #> '{dispute,entity}';
  sp   public.saas_payments;
  v_status text; r jsonb; v_rank int; v_old int;
begin
  if p_event = 'payment_link.paid' then
    if coalesce(link #>> '{notes,product}', 'xs-gym') <> 'xs-gym' then return jsonb_build_object('ignored', 'other product'); end if;
    begin
      r := public.apply_saas_payment(link ->> 'id', pay ->> 'id', coalesce((link ->> 'amount_paid')::int, (pay ->> 'amount')::int),
                                     case when pay ->> 'created_at' ~ '^\d+$' then to_timestamp((pay ->> 'created_at')::bigint) end);
    exception when others then
      if sqlerrm like 'XS404%' then return jsonb_build_object('ignored', 'unknown link'); end if;
      raise;
    end;
    return r;
  elsif p_event in ('payment_link.expired', 'payment_link.cancelled') then
    update public.saas_payments set status = case p_event when 'payment_link.expired' then 'expired' else 'cancelled' end
     where link_id = link ->> 'id' and status = 'created';
    return jsonb_build_object('updated', found);
  elsif p_event = 'payment.failed' then
    select * into sp from public.saas_payments
     where id::text = coalesce(pay #>> '{notes,saas_payment_id}', '') or (link is not null and link_id = link ->> 'id') limit 1;
    if sp.id is null and coalesce(pay #>> '{notes,product}', '') <> 'xs-gym' then return jsonb_build_object('ignored', 'not an XS Gym payment'); end if;
    insert into public.saas_payment_attempts (payment_id, gym_id, gateway_payment_id, amount_paise, method, error_code, error_description)
    values (sp.id, sp.gym_id, pay ->> 'id', (pay ->> 'amount')::int, pay ->> 'method', pay ->> 'error_code', left(pay ->> 'error_description', 300));
    if sp.id is not null then
      update public.saas_payments set failure_reason = left(pay ->> 'error_description', 300), failed_at = now() where id = sp.id and status = 'created';
      insert into public.saas_subscription_events (gym_id, event, source, details)
      values (sp.gym_id, 'payment.failed', 'gateway', jsonb_build_object('saas_payment_id', sp.id, 'error', pay ->> 'error_code'));
    end if;
    return jsonb_build_object('recorded', true);
  elsif p_event in ('refund.created', 'refund.processed', 'refund.failed') then
    select * into sp from public.saas_payments where payment_id = ref ->> 'payment_id';
    if not found then return jsonb_build_object('ignored', 'unknown payment'); end if;
    v_status := split_part(p_event, '.', 2);
    v_rank := case v_status when 'created' then 1 else 2 end;
    insert into public.saas_refunds as rf (payment_id, gym_id, gateway_refund_id, amount_paise, status, source)
    values (sp.id, sp.gym_id, ref ->> 'id', (ref ->> 'amount')::int, v_status, 'gateway')
    on conflict (gateway_refund_id) do update
      set status = case when (case rf.status when 'created' then 1 else 2 end) < v_rank then excluded.status else rf.status end,
          updated_at = now();
    perform private.saas_refresh_refunds(sp.id);
    return jsonb_build_object('refund', v_status);
  elsif p_event like 'payment.dispute.%' then
    select * into sp from public.saas_payments where payment_id = dis ->> 'payment_id';
    insert into public.saas_disputes as d (payment_id, gym_id, gateway_dispute_id, gateway_payment_id, amount_paise, status, reason_code, last_event_at)
    values (sp.id, sp.gym_id, dis ->> 'id', dis ->> 'payment_id', (dis ->> 'amount')::int, coalesce(dis ->> 'status', split_part(p_event, '.', 3)),
            dis ->> 'reason_code', p_created_at)
    on conflict (gateway_dispute_id) do update
      set status = excluded.status, amount_paise = excluded.amount_paise, last_event_at = excluded.last_event_at, updated_at = now()
      where d.last_event_at is null or excluded.last_event_at >= d.last_event_at;
    if sp.id is not null then
      insert into public.saas_subscription_events (gym_id, event, source, details)
      values (sp.gym_id, p_event, 'gateway', jsonb_build_object('dispute', dis ->> 'id', 'saas_payment_id', sp.id));
    end if;
    return jsonb_build_object('dispute', dis ->> 'id');
  end if;
  return jsonb_build_object('ignored', p_event);
end;
$$;


create or replace function public.billing_tick()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cfg public.saas_billing_settings := private.saas_settings();
  s   public.gym_subscriptions;
  eff text; n int := 0; q int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date; d int;
begin
  for s in select * from public.gym_subscriptions where state is not null for update skip locked loop
    eff := private.saas_effective_state(s);
    if eff is distinct from s.state and not (s.complimentary_until is not null and now() < s.complimentary_until) then
      if eff = 'PAST_DUE' then
        update public.gym_subscriptions set past_due_since = coalesce(past_due_since, current_period_end) where gym_id = s.gym_id;
      elsif eff = 'GRACE_PERIOD' then
        update public.gym_subscriptions set past_due_since = coalesce(past_due_since, current_period_end),
          grace_ends_at = coalesce(grace_ends_at, private.saas_extra_until(current_period_end) + make_interval(days => cfg.grace_days))
         where gym_id = s.gym_id;
      end if;
      perform private.saas_set_state(s.gym_id, eff, case eff when 'EXPIRED' then 'subscription.expired' when 'PAST_DUE' then 'renewal.missed'
        when 'GRACE_PERIOD' then 'grace.started' else 'state.refreshed' end, 'tick', '{}'::jsonb);
      n := n + 1;
    end if;
    -- Reminders (in-app now; email/WhatsApp delivery reads this queue later)
    if eff = 'TRIALING' then
      d := (s.trial_ends_at at time zone 'Asia/Kolkata')::date - v_today;
      if d in (7, 3, 1) then
        insert into public.saas_notifications (gym_id, kind, due_on, payload) values (s.gym_id, 'trial_ending_' || d, v_today,
          jsonb_build_object('trial_ends_at', s.trial_ends_at)) on conflict do nothing;
        q := q + 1;
      end if;
    elsif eff = 'ACTIVE' and s.current_period_end is not null and s.complimentary_until is null then
      d := (s.current_period_end at time zone 'Asia/Kolkata')::date - v_today;
      if d in (7, 3, 1) then
        insert into public.saas_notifications (gym_id, kind, due_on, payload) values (s.gym_id, 'renewal_due_' || d, v_today,
          jsonb_build_object('period_end', s.current_period_end)) on conflict do nothing;
        q := q + 1;
      end if;
    elsif eff in ('PAST_DUE', 'GRACE_PERIOD') then
      insert into public.saas_notifications (gym_id, kind, due_on, payload) values (s.gym_id, lower(eff), v_today,
        jsonb_build_object('period_end', s.current_period_end, 'access_until', private.saas_extra_until(s.current_period_end) + make_interval(days => cfg.grace_days)))
        on conflict do nothing;
    end if;
  end loop;
  return jsonb_build_object('transitions', n, 'reminders', q);
end;
$$;

