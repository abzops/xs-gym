-- Starter only for now (1 Jan 2027). Undo: supabase/rollback/20270101120000_starter_only.down.sql.
--  * A plan has a mark "can be bought". Starter yes; Growth and Pro no. They stay visible (is_public), with their
--    prices, trial and limits unchanged; trials and gyms already on them are not touched.
--  * Checkout and plan changes refuse a plan that can't be bought, except renewing the plan the gym last paid for.
--    A payment that was already started is still applied when its money arrives.
--  * One setting for "write to us" (more_contact), shown to gyms bigger than Starter.
--  * Texts that sent owners to an upgrade now say it can't be bought at the moment.

alter table public.saas_plans add column can_buy boolean not null default true;
update public.saas_plans set can_buy = false where id in ('growth', 'pro');

alter table public.saas_billing_settings add column more_contact text;
update public.saas_billing_settings set more_contact = support_email;

create function private.saas_more_contact()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(more_contact, support_email) from public.saas_billing_settings limit 1;
$$;
revoke all on function private.saas_more_contact() from public, anon, authenticated;

-- Can this gym buy this plan now? Yes if the plan can be bought, or if it is the plan of the gym's
-- last paid period (a renewal of what it pays for).
create function private.saas_can_buy(p_gym uuid, p_plan text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select pl.can_buy from public.saas_plans pl where pl.id = p_plan), false)
      or coalesce((select v.plan_id = p_plan from public.saas_periods p join public.saas_plan_versions v on v.id = p.plan_version_id
                    where p.gym_id = p_gym and p.kind = 'paid' and p.status in ('active', 'closed')
                    order by p.ends_at desc limit 1), false);
$$;
revoke all on function private.saas_can_buy(uuid, text) from public, anon, authenticated;

create or replace function public.public_pricing()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pl.id, 'name', pl.display_name, 'can_buy', pl.can_buy, 'tagline', pl.tagline, 'rank', pl.rank,
        'version', v.version, 'provisional', v.provisional or v.status <> 'active',
        'monthly_paise', v.monthly_price_paise, 'annual_paise', v.annual_price_paise, 'trial_days', v.trial_days,
        'features', v.features, 'member_limit', v.member_limit, 'staff_limit', v.staff_limit, 'branch_limit', v.branch_limit,
        'addons', v.addons_allowed) order by pl.sort)
      from public.saas_plans pl
      cross join lateral (select * from public.saas_plan_versions x where x.plan_id = pl.id and x.status in ('active', 'draft')
                          order by (x.status = 'active') desc, x.version desc limit 1) v
      where pl.is_public and pl.is_active), '[]'::jsonb),
    'features', (select jsonb_agg(to_jsonb(f) order by f.sort) from public.saas_features f),
    'addons', (select jsonb_agg(to_jsonb(a)) from public.saas_addons a where a.status <> 'retired'),
    'terms', (select jsonb_build_object('trial_days', default_trial_days, 'gst_status', gst_status, 'prices_include_gst', prices_include_gst,
                                        'gst_rate_bp', gst_rate_bp, 'payment_terms', payment_terms, 'support_email', support_email, 'more_contact', coalesce(more_contact, support_email),
                                        'grace_days', past_due_days + grace_days)
              from public.saas_billing_settings));
$$;

-- Checkout and plan change: the present functions move to private and are called after the check.
alter function public.prepare_saas_checkout(uuid, text, text) set schema private;
alter function private.prepare_saas_checkout(uuid, text, text) rename to prepare_saas_checkout_core;
revoke all on function private.prepare_saas_checkout_core(uuid, text, text) from public, anon, authenticated;
alter function public.schedule_plan_change(uuid, text, text) set schema private;
alter function private.schedule_plan_change(uuid, text, text) rename to schedule_plan_change_core;
revoke all on function private.schedule_plan_change_core(uuid, text, text) from public, anon, authenticated;

create function public.prepare_saas_checkout(p_gym uuid, p_plan text, p_cycle text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_billing(p_gym);
  if not private.saas_can_buy(p_gym, p_plan) then
    raise exception 'XS422: this plan is not available at the moment. Please choose Starter.' using errcode = '22023';
  end if;
  return private.prepare_saas_checkout_core(p_gym, p_plan, p_cycle);
end;
$$;
create function public.schedule_plan_change(p_gym uuid, p_plan text, p_cycle text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_billing(p_gym);
  if not private.saas_can_buy(p_gym, p_plan) then
    raise exception 'XS422: this plan is not available at the moment. Please choose Starter.' using errcode = '22023';
  end if;
  return private.schedule_plan_change_core(p_gym, p_plan, p_cycle);
end;
$$;
revoke all on function public.prepare_saas_checkout(uuid, text, text) from public, anon;
grant execute on function public.prepare_saas_checkout(uuid, text, text) to authenticated;
revoke all on function public.schedule_plan_change(uuid, text, text) from public, anon;
grant execute on function public.schedule_plan_change(uuid, text, text) to authenticated;

-- Texts that sent owners to an upgrade
create or replace function private.enforce_member_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_limit int := (private.saas_version(new.gym_id)).member_limit;
begin
  if new.status <> 'active' or v_limit is null then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'active' then return new; end if;
  if private.active_member_count(new.gym_id) >= v_limit then
    raise exception 'XS402: your XS Gym plan allows % active members. For a bigger gym, please write to us at %.', v_limit, private.saas_more_contact()
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function private.enforce_staff_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_limit int := (private.saas_version(new.gym_id)).staff_limit;
begin
  if new.status <> 'active' or new.role = 'owner' or v_limit is null then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'active' and old.role <> 'owner' then return new; end if;
  if private.active_staff_count(new.gym_id) >= v_limit then
    raise exception 'XS402: your XS Gym plan allows % staff logins. For more, please write to us at %.', v_limit, private.saas_more_contact()
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function private.enforce_enquiries_entitlement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.entitled(new.gym_id, 'enquiries') then
    raise exception 'XS402: Enquiries are not in your plan, and no plan with them can be bought at the moment.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.gym_analytics(p_gym uuid, p_months int default 6)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.entitled(p_gym, 'analytics') then
    raise exception 'XS402: Analytics is not in your plan, and no plan with it can be bought at the moment.' using errcode = 'P0001';
  end if;
  return private.gym_analytics_core(p_gym, p_months);
end;
$$;

-- Our admin page can change the "write to us" contact (empty: the support address).
create or replace function public.admin_update_billing_settings(p_patch jsonb, p_reason text)
returns public.saas_billing_settings language plpgsql security definer set search_path = '' as $$
declare b public.saas_billing_settings; r public.saas_billing_settings; k text; v_reason text := private.require_reason(p_reason);
begin
  perform private.require_platform('owner');
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('default_trial_days', 'trial_plan_id', 'past_due_days', 'grace_days', 'expired_access', 'test_payments_grant_access',
                 'allow_provisional_checkout', 'gst_status', 'gstin', 'gst_rate_bp', 'prices_include_gst', 'sac_code', 'legal_name',
                 'supplier_address', 'supplier_state_code', 'support_email', 'invoice_prefix', 'payment_terms', 'more_contact') then
      raise exception 'XS422: % cannot be changed here', k using errcode = '22023';
    end if;
  end loop;
  select * into b from public.saas_billing_settings where id for update;
  r := jsonb_populate_record(b, p_patch);
  r.updated_at := now(); r.updated_by := auth.uid();
  if r.gst_status = 'registered' and r.gstin is null then raise exception 'XS422: enter the GSTIN to mark GST as registered' using errcode = '22023'; end if;
  update public.saas_billing_settings s set
    default_trial_days = r.default_trial_days, trial_plan_id = r.trial_plan_id, past_due_days = r.past_due_days, grace_days = r.grace_days,
    expired_access = r.expired_access, test_payments_grant_access = r.test_payments_grant_access,
    allow_provisional_checkout = r.allow_provisional_checkout, gst_status = r.gst_status, gstin = r.gstin, gst_rate_bp = r.gst_rate_bp,
    prices_include_gst = r.prices_include_gst, sac_code = r.sac_code, legal_name = r.legal_name, supplier_address = r.supplier_address,
    supplier_state_code = r.supplier_state_code, support_email = r.support_email, invoice_prefix = r.invoice_prefix,
    payment_terms = r.payment_terms, more_contact = nullif(btrim(r.more_contact), ''), updated_at = r.updated_at, updated_by = r.updated_by
  where s.id returning * into r;
  perform private.admin_log('settings.update', 'billing_settings', 'singleton', v_reason, to_jsonb(b), to_jsonb(r));
  return r;
end;
$$;
