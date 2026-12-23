-- Trial-end notice: one optional pay-by time per gym (Abhinand, 23 Dec 2026; first use: CHAOS COMBAT).
-- Empty for every gym by default, so nothing changes for anyone until Xelorsoft sets it.
--   * trial_ends_at stays as it is.
--   * Between trial_ends_at and trial_pay_by the gym keeps writing with its trial features
--     (the subscription is still TRIALING).
--   * After trial_pay_by it is view-only (EXPIRED), until it pays.
--   * Paying at any time starts the paid period at the later of now and trial_ends_at,
--     the same rule as any trial payment, and removes the notice.
-- Only the service role can set it, through set_trial_pay_by; each change is a plan event.
-- Undo: supabase/rollback/20261224090000_trial_pay_by.down.sql

alter table public.gym_subscriptions add column trial_pay_by timestamptz;
comment on column public.gym_subscriptions.trial_pay_by is
  'Optional: after the trial ends the gym keeps working until this time so it can pay. Set only with set_trial_pay_by.';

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
      -- A pay-by time (set by Xelorsoft for one gym) keeps the trial working until then.
      return case when now() < s.trial_ends_at or (s.trial_pay_by is not null and now() < s.trial_pay_by)
                  then 'TRIALING' else 'EXPIRED' end;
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


-- What the trial-end popup and banner show. null = show nothing.
create function private.saas_trial_notice(s public.gym_subscriptions, eff text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case
    when s.trial_pay_by is null or s.trial_ends_at is null or now() < s.trial_ends_at then null
    when s.complimentary_until is not null and now() < s.complimentary_until then null
    when eff = 'TRIALING' and now() < s.trial_pay_by then jsonb_build_object(
      'stage', case when (now() at time zone 'Asia/Kolkata')::date = (s.trial_pay_by at time zone 'Asia/Kolkata')::date
                    then 'last_day' else 'pay_by' end,
      'trial_ended_at', s.trial_ends_at, 'pay_by', s.trial_pay_by)
    when eff = 'EXPIRED' and s.current_period_end is null then jsonb_build_object(
      'stage', 'view_only', 'trial_ended_at', s.trial_ends_at, 'pay_by', s.trial_pay_by)
  end;
$$;
revoke all on function private.saas_trial_notice(public.gym_subscriptions, text) from public, anon, authenticated;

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
    'expired_access', cfg.expired_access,
    -- Trial ended, pay-by time set: what the app shows (dates from the server, never the phone).
    'trial_pay_by', s.trial_pay_by,
    'trial_notice', private.saas_trial_notice(s, eff),
    'server_now', now(),
    'today_ist', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'));
end;
$$;


-- Sets (or clears, with null) one gym's pay-by time. Service role only.
create function public.set_trial_pay_by(p_gym uuid, p_pay_by timestamptz, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.gym_subscriptions; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or length(v_reason) < 5 then
    raise exception 'XS422: give a reason (5 characters or more)' using errcode = '22023';
  end if;
  select * into s from public.gym_subscriptions where gym_id = p_gym for update;
  if not found then raise exception 'XS404: gym not found' using errcode = 'P0001'; end if;
  if s.trial_ends_at is null or s.state not in ('TRIALING', 'EXPIRED') or s.current_period_end is not null
     or (s.complimentary_until is not null and now() < s.complimentary_until) then
    raise exception 'XS409: a pay-by time is only for a trial that has not been paid' using errcode = 'P0001';
  end if;
  if p_pay_by is not null and (p_pay_by <= s.trial_ends_at or p_pay_by > s.trial_ends_at + interval '30 days') then
    raise exception 'XS422: pay-by must be after the trial end and within 30 days of it' using errcode = '22023';
  end if;
  update public.gym_subscriptions set trial_pay_by = p_pay_by, updated_at = now() where gym_id = p_gym;
  select * into s from public.gym_subscriptions where gym_id = p_gym;
  -- An ended trial that is inside its new pay-by time works again (EXPIRED → TRIALING is allowed).
  perform private.saas_set_state(p_gym,
    case when s.state = 'EXPIRED' and p_pay_by is not null and now() < p_pay_by then 'TRIALING'
         else private.saas_effective_state(s) end, 'trial.pay_by_set', 'admin',
    jsonb_build_object('trial_ends_at', s.trial_ends_at, 'pay_by', p_pay_by, 'reason', v_reason));
  return jsonb_build_object('gym_id', p_gym, 'trial_ends_at', s.trial_ends_at, 'trial_pay_by', p_pay_by,
    'state', (select state from public.gym_subscriptions where gym_id = p_gym));
end;
$$;
revoke all on function public.set_trial_pay_by(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.set_trial_pay_by(uuid, timestamptz, text) to service_role;
