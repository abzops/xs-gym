-- Undo 20270101120000_starter_only: every public plan can be bought again; texts as before.
drop function if exists public.prepare_saas_checkout(uuid, text, text);
drop function if exists public.schedule_plan_change(uuid, text, text);
alter function private.prepare_saas_checkout_core(uuid, text, text) rename to prepare_saas_checkout;
alter function private.prepare_saas_checkout(uuid, text, text) set schema public;
alter function private.schedule_plan_change_core(uuid, text, text) rename to schedule_plan_change;
alter function private.schedule_plan_change(uuid, text, text) set schema public;
revoke all on function public.prepare_saas_checkout(uuid, text, text) from public, anon;
grant execute on function public.prepare_saas_checkout(uuid, text, text) to authenticated;
revoke all on function public.schedule_plan_change(uuid, text, text) from public, anon;
grant execute on function public.schedule_plan_change(uuid, text, text) to authenticated;

create or replace function public.public_pricing()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pl.id, 'name', pl.display_name, 'tagline', pl.tagline, 'rank', pl.rank,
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
                                        'gst_rate_bp', gst_rate_bp, 'payment_terms', payment_terms, 'support_email', support_email,
                                        'grace_days', past_due_days + grace_days)
              from public.saas_billing_settings));
$$;

create or replace function private.enforce_member_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_limit int := (private.saas_version(new.gym_id)).member_limit;
begin
  if new.status <> 'active' or v_limit is null then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'active' then return new; end if;
  if private.active_member_count(new.gym_id) >= v_limit then
    raise exception 'XS402: your XS Gym plan allows % active members. Upgrade in Settings → Subscription to add more.', v_limit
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
    raise exception 'XS402: your XS Gym plan allows % staff logins. Upgrade in Settings → Subscription to add more.', v_limit
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function private.enforce_enquiries_entitlement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.entitled(new.gym_id, 'enquiries') then
    raise exception 'XS402: Enquiries are part of the Growth and Pro plans. Upgrade in Settings → Subscription.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.gym_analytics(p_gym uuid, p_months int default 6)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.entitled(p_gym, 'analytics') then
    raise exception 'XS402: Analytics is part of the Growth and Pro plans. Upgrade in Settings → Subscription.' using errcode = 'P0001';
  end if;
  return private.gym_analytics_core(p_gym, p_months);
end;
$$;

create or replace function public.admin_update_billing_settings(p_patch jsonb, p_reason text)
returns public.saas_billing_settings language plpgsql security definer set search_path = '' as $$
declare b public.saas_billing_settings; r public.saas_billing_settings; k text; v_reason text := private.require_reason(p_reason);
begin
  perform private.require_platform('owner');
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('default_trial_days', 'trial_plan_id', 'past_due_days', 'grace_days', 'expired_access', 'test_payments_grant_access',
                 'allow_provisional_checkout', 'gst_status', 'gstin', 'gst_rate_bp', 'prices_include_gst', 'sac_code', 'legal_name',
                 'supplier_address', 'supplier_state_code', 'support_email', 'invoice_prefix', 'payment_terms') then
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
    payment_terms = r.payment_terms, updated_at = r.updated_at, updated_by = r.updated_by
  where s.id returning * into r;
  perform private.admin_log('settings.update', 'billing_settings', 'singleton', v_reason, to_jsonb(b), to_jsonb(r));
  return r;
end;
$$;

drop function if exists private.saas_can_buy(uuid, text);
drop function if exists private.saas_more_contact();
alter table public.saas_billing_settings drop column if exists more_contact;
alter table public.saas_plans drop column if exists can_buy;
