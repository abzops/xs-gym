-- Undo 20261224090000_end_days: back to 3 days after a paid plan, none after a trial, and
-- the payment time = when we heard of it. paid_at keeps the Razorpay time already stored.
update public.saas_billing_settings set past_due_days = 3;
alter table public.saas_billing_settings alter column past_due_days set default 3;

create or replace function private.saas_effective_state(s public.gym_subscriptions)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  cfg public.saas_billing_settings := private.saas_settings();
  v_end timestamptz;
begin
  if s.state is null then return null; end if;
  if s.complimentary_until is not null and now() < s.complimentary_until then return 'ACTIVE'; end if;
  case s.state
    when 'TRIALING' then
      return case when now() < s.trial_ends_at then 'TRIALING' else 'EXPIRED' end;
    when 'ACTIVE', 'PAST_DUE' then
      v_end := s.current_period_end;
      if v_end is null or now() < v_end then return 'ACTIVE'; end if;
      if now() < v_end + make_interval(days => cfg.past_due_days) then return 'PAST_DUE'; end if;
      if now() < v_end + make_interval(days => cfg.past_due_days + cfg.grace_days) then return 'GRACE_PERIOD'; end if;
      return 'EXPIRED';
    when 'GRACE_PERIOD' then
      return case when s.grace_ends_at is not null and now() < s.grace_ends_at then 'GRACE_PERIOD' else 'EXPIRED' end;
    when 'CANCELED' then
      return case when s.cancel_effective_at is not null and now() < s.cancel_effective_at then 'CANCELED' else 'EXPIRED' end;
    else
      return 'EXPIRED';
  end case;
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
  select * into v from public.saas_plan_versions where id = s.plan_version_id;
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
      then coalesce(s.grace_ends_at, s.current_period_end + make_interval(days => cfg.past_due_days + cfg.grace_days)) end,
    'cancel_effective_at', s.cancel_effective_at, 'canceled_at', s.canceled_at,
    'pending_plan_id', pv.plan_id, 'pending_cycle', s.pending_cycle,
    'complimentary_until', s.complimentary_until, 'is_pilot', s.is_pilot,
    'expired_access', cfg.expired_access);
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
    v_kind := 'new'; v_start := greatest(now(), case when s.complimentary_until = 'infinity' then now() else s.complimentary_until end);
  elsif eff = 'TRIALING' or (eff = 'CANCELED' and s.cancel_from_state = 'TRIALING') then
    v_kind := 'new'; v_start := greatest(now(), s.trial_ends_at);
  elsif eff = 'EXPIRED' or s.current_period_end is null or v_last.id is null then
    v_kind := 'new'; v_start := now();
  elsif cur.plan_id = p_plan and coalesce(s.billing_cycle, 'monthly') = p_cycle then
    v_kind := 'renewal'; v_start := greatest(now(), s.current_period_end);
  elsif s.pending_plan_version_id is not null and (select plan_id from public.saas_plan_versions where id = s.pending_plan_version_id) = p_plan
        and coalesce(s.pending_cycle, p_cycle) = p_cycle then
    v_kind := 'renewal'; v_start := greatest(now(), s.current_period_end);   -- scheduled downgrade paid in advance
  elsif pl.rank > v_cur_rank or (pl.rank = v_cur_rank and p_cycle = 'annual' and s.billing_cycle = 'monthly' and cur.plan_id = p_plan) then
    v_kind := 'upgrade'; v_start := now();
    if now() < s.current_period_end and s.current_period_start is not null and s.current_period_start < now() then
      v_credit := floor((v_last.amount_paise + v_last.credit_paise) *
                  extract(epoch from (s.current_period_end - now())) / extract(epoch from (s.current_period_end - s.current_period_start)))::int;
    elsif s.current_period_start is not null and s.current_period_start >= now() then
      v_credit := v_last.amount_paise + v_last.credit_paise;   -- period not started yet: all of it
    end if;
    v_credit := least(greatest(v_credit, 0), v_list - 100);
  else
    raise exception 'XS409: to move to a smaller plan or monthly billing, schedule it in Subscription; it starts when the current period ends.'
      using errcode = 'P0001';
  end if;

  v_amount := private.saas_gross(v_list - v_credit);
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
    'period_start', v_start, 'period_end', v_start + make_interval(months => v_months),
    'gst_status', cfg.gst_status, 'prices_include_gst', cfg.prices_include_gst,
    -- legacy keys read by older xs-billing builds
    'price_code', case p_cycle when 'monthly' then 'monthly' else 'yearly' end, 'label', pl.display_name || case p_cycle when 'monthly' then ' monthly' else ' yearly' end);
end;
$$;


drop function public.apply_saas_payment(text, text, int, timestamptz);
create function public.apply_saas_payment(p_link_id text, p_payment_id text, p_amount_paise int)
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
  -- Test-mode payments grant access only in test databases or for Xelorsoft's test gyms.
  v_grant := coalesce(p.mode, 'test') = 'live' or cfg.test_payments_grant_access or coalesce(s.billing_test, false);
  eff := private.saas_effective_state(s);
  v_ver := coalesce(p.plan_version_id, (select id from public.saas_plan_versions where plan_id = 'launch' and version = 1));
  v_cycle := coalesce(p.billing_cycle, case when p.months >= 12 then 'annual' else 'monthly' end);
  v_kind := p.kind;

  -- The period is decided now, from the subscription as it is when the money arrives.
  if v_kind = 'upgrade' and eff in ('ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'CANCELED') then
    v_from := now();
  elsif s.is_pilot and s.complimentary_until is not null and now() < s.complimentary_until then
    v_from := case when s.complimentary_until = 'infinity' then now() else s.complimentary_until end;
  elsif eff = 'TRIALING' or (eff = 'CANCELED' and s.cancel_from_state = 'TRIALING') then
    v_from := greatest(now(), s.trial_ends_at);
  elsif eff in ('ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'CANCELED') and s.current_period_end is not null then
    v_from := greatest(now(), s.current_period_end);
  else
    v_from := now();
  end if;
  v_to := v_from + make_interval(months => p.months);

  update public.saas_payments
     set status = 'paid', payment_id = coalesce(p_payment_id, payment_id), paid_at = now(),
         period_start = v_from, period_end = v_to, plan_version_id = v_ver, billing_cycle = v_cycle, grants_access = v_grant
   where id = p.id;

  if v_grant then
    -- EXPIRED/CANCELED/… → ACTIVE (validated); ACTIVE → ACTIVE is a renewal event.
    perform private.saas_set_state(p.gym_id, 'ACTIVE', 'payment.applied', 'gateway',
      jsonb_build_object('saas_payment_id', p.id, 'kind', v_kind, 'amount_paise', p.amount_paise, 'mode', p.mode,
                         'period_start', v_from, 'period_end', v_to));
    update public.gym_subscriptions set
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

revoke all on function public.apply_saas_payment(text, text, int) from public, anon, authenticated;
grant execute on function public.apply_saas_payment(text, text, int) to service_role;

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
      r := public.apply_saas_payment(link ->> 'id', pay ->> 'id', coalesce((link ->> 'amount_paid')::int, (pay ->> 'amount')::int));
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
          grace_ends_at = coalesce(grace_ends_at, current_period_end + make_interval(days => cfg.past_due_days + cfg.grace_days))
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
        jsonb_build_object('period_end', s.current_period_end, 'access_until', s.current_period_end + make_interval(days => cfg.past_due_days + cfg.grace_days)))
        on conflict do nothing;
    end if;
  end loop;
  return jsonb_build_object('transitions', n, 'reminders', q);
end;
$$;


drop function private.saas_end_notice(uuid, public.gym_subscriptions, text);
create or replace function private.saas_version(p_gym uuid)
returns public.saas_plan_versions language sql stable security definer set search_path = '' as $$
  select v.* from public.gym_subscriptions s join public.saas_plan_versions v on v.id = s.plan_version_id where s.gym_id = p_gym;
$$;

drop function private.saas_version_id_at(public.gym_subscriptions, timestamptz);
drop function private.saas_paid_end(public.gym_subscriptions);
drop function private.saas_add_months(timestamptz, int);
alter table public.gym_subscriptions drop column prior_plan_version_id, drop column prior_until;
alter table public.saas_payments drop column bonus_seconds;
drop function private.saas_period_start(public.gym_subscriptions, text, timestamptz);
drop function private.saas_state_at(public.gym_subscriptions, timestamptz);
drop function private.saas_extra_until(timestamptz);
alter table public.saas_payments drop column confirmed_at;
