-- Undo 20261224150000_paid_periods: back to the plan-end rule's own money code (20261224090000).
-- Payments keep their stored dates. The list of paid periods is kept aside (saas_periods_kept), so
-- applying the migration again brings it back exactly, never rebuilt from payments (which would
-- count money moved by an upgrade twice).

-- The old code reads the plan from the subscription: the plan in force now stays in force until the
-- first period paid ahead with another plan starts (prior_plan_version_id / prior_until), as before.
-- While free access runs the old code uses plan_version_id for it, so that is the free plan then.
drop trigger gym_subscriptions_period_end_moved on public.gym_subscriptions;
update public.gym_subscriptions s set
    plan_version_id = case when v.free_now or v.next_start is null then v.now_plan else s.plan_version_id end,
    prior_plan_version_id = case when v.free_now or v.next_start is null then null else v.now_plan end,
    prior_until = case when v.free_now or v.next_start is null then null else v.next_start end,
    current_period_start = case when v.free_now or v.next_start is null then s.current_period_start else v.next_start end
  from (select g.gym_id, private.saas_version_id_at(g, now()) as now_plan,
               g.complimentary_until is not null and now() < g.complimentary_until as free_now,
               (select min(x.starts_at) from public.saas_periods x where x.gym_id = g.gym_id and x.status = 'active' and x.starts_at > now()
                  and x.plan_version_id is distinct from private.saas_version_id_at(g, now())) as next_start
          from public.gym_subscriptions g) v
 where v.gym_id = s.gym_id and (v.now_plan is distinct from s.plan_version_id or v.next_start is not null);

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

create or replace function private.saas_end_notice(p_gym uuid, s public.gym_subscriptions, eff text)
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

create or replace function private.saas_paid_end(s public.gym_subscriptions)
returns timestamptz language sql immutable set search_path = '' as $$
  select coalesce(s.current_period_end, case when s.complimentary_until is not null and s.complimentary_until <> 'infinity' then s.complimentary_until end);
$$;

create or replace function private.saas_version_id_at(s public.gym_subscriptions, p_at timestamptz)
returns uuid language sql immutable set search_path = '' as $$
  -- Free access granted by Xelorsoft uses its own plan; an older plan only bridges to the period it was set for.
  select case when s.prior_until is not null and p_at < s.prior_until and s.prior_plan_version_id is not null
               and s.current_period_start is not distinct from s.prior_until
               and not (s.complimentary_until is not null and p_at < s.complimentary_until)
              then s.prior_plan_version_id else s.plan_version_id end;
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
end;
$$;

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
  v_at := case eff when 'TRIALING' then s.trial_ends_at
                   when 'ACTIVE' then s.current_period_end
                   else now() end;
  -- bring a stale stored state up to date first (e.g. ACTIVE that is really PAST_DUE)
  if eff <> s.state then perform private.saas_set_state(p_gym, eff, 'state.refreshed', 'system', '{}'::jsonb); end if;
  update public.gym_subscriptions set canceled_at = now(), cancel_effective_at = v_at, cancel_from_state = eff,
         cancel_reason = left(nullif(btrim(p_reason), ''), 300), updated_at = now() where gym_id = p_gym;
  perform private.saas_set_state(p_gym, 'CANCELED', 'subscription.cancelled', 'owner',
    jsonb_build_object('effective_at', v_at, 'reason', left(nullif(btrim(p_reason), ''), 300)));
  return jsonb_build_object('cancelled', true, 'access_until', v_at);
end;
$$;

create or replace function public.admin_set_plan(p_gym uuid, p_version uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b jsonb; v_reason text := private.require_reason(p_reason);
begin
  perform private.require_platform('admin');
  if not exists (select 1 from public.saas_plan_versions where id = p_version) then raise exception 'XS422: unknown plan version' using errcode = '22023'; end if;
  b := private.admin_sub_snapshot(p_gym);
  update public.gym_subscriptions set plan_version_id = p_version, updated_at = now() where gym_id = p_gym;
  if not found then raise exception 'XS404: gym not found' using errcode = 'P0001'; end if;
  perform private.saas_set_state(p_gym, (select state from public.gym_subscriptions where gym_id = p_gym), 'plan.set_by_admin', 'admin',
    jsonb_build_object('version', p_version, 'reason', v_reason));
  perform private.admin_log('plan.set', 'gym', p_gym::text, v_reason, b, private.admin_sub_snapshot(p_gym));
  return private.admin_sub_snapshot(p_gym);
end;
$$;

drop function private.saas_period_refund(uuid);
drop function private.saas_period_end_moved();
drop function private.saas_sync(uuid);
drop function private.saas_relay(uuid, timestamptz, timestamptz, uuid);
drop function private.saas_hand_end(uuid, timestamptz);
drop function private.saas_clean(public.saas_periods);
drop function private.saas_plan_payment(public.gym_subscriptions, uuid, text, int, int, timestamptz, uuid[], int);
drop function private.saas_ahead(public.saas_periods, timestamptz);
drop function private.saas_value(public.saas_periods);
drop function private.saas_chain_end(uuid);
drop function private.saas_trial_end(public.gym_subscriptions);
drop trigger zz_gym_subscriptions_free_plan on public.gym_subscriptions;
drop function private.saas_free_plan_trg();
alter table public.gym_subscriptions drop column free_plan_version_id;
alter table public.saas_payments drop column credit_from;
alter table public.saas_billing_settings alter column payment_terms set default
  'Plans are prepaid for one month or one year. Nothing renews or is charged automatically: you pay for the next period when you choose. There are no setup fees or hidden charges. If a period ends unpaid, you keep full access for 3 more days; after that your data stays safe and readable, and changes resume as soon as you pay. Payments are not refundable once a period has started, except where the law requires.';
update public.saas_billing_settings set payment_terms = 'Plans are prepaid for one month or one year. Nothing renews or is charged automatically: you pay for the next period when you choose. There are no setup fees or hidden charges. If a period ends unpaid, you keep full access for 3 more days; after that your data stays safe and readable, and changes resume as soon as you pay. Payments are not refundable once a period has started, except where the law requires.'
 where payment_terms = 'Plans are prepaid for one month or one year. Nothing renews or is charged automatically: you pay for the next period when you choose. There are no setup fees or hidden charges. When a trial or paid period ends, also after cancelling, the app works as usual for 2 more days so you can pay; after that your data stays safe and readable, and changes resume as soon as you pay.';
drop table if exists public.saas_periods_kept;
create table public.saas_periods_kept as
  select x.*, v.plan_id as kept_plan_id from public.saas_periods x left join public.saas_plan_versions v on v.id = x.plan_version_id;
alter table public.saas_periods_kept enable row level security;
revoke all on public.saas_periods_kept from anon, authenticated;
comment on table public.saas_periods_kept is 'Paid periods kept aside by the undo of 20261224150000; applying it again restores them.';
drop table public.saas_periods;
