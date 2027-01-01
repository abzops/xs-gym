-- Undo 20261231090000_hardening: no XS AI counting, staff by email as before, billing and platform admin table grants as before (as on 31 Dec).
drop function if exists public.xs_ai_take(uuid);
drop function if exists private.xs_ai_take_at(uuid, timestamptz);
drop table if exists private.xs_ai_use;
drop table if exists private.xs_ai_limits;
drop function if exists private.close_billing_writes();

create or replace function public.save_staff(p_gym uuid, p_email text, p_role text, p_status text default 'active')
returns public.gym_staff language plpgsql security definer set search_path = '' as $$
declare
  v_user  auth.users;
  v_staff public.gym_staff;
begin
  perform private.require(p_gym, 'staff.manage');
  if p_role not in ('manager', 'reception', 'trainer') then
    raise exception 'XS422: role must be manager, reception or trainer' using errcode = '22023';
  end if;
  select * into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user.id is null then
    raise exception 'XS404: no account uses that email. Ask them to sign up first, then add them.'
      using errcode = 'P0002';
  end if;
  if v_user.id = auth.uid() then
    raise exception 'XS422: you cannot change your own role' using errcode = '22023';
  end if;
  if exists (select 1 from public.gym_staff where gym_id = p_gym and user_id = v_user.id and role = 'owner') then
    raise exception 'XS403: the owner''s access cannot be changed here' using errcode = '42501';
  end if;

  insert into public.gym_staff (gym_id, user_id, role, status, email, display_name, created_by)
  values (p_gym, v_user.id, p_role, p_status, v_user.email,
          coalesce(v_user.raw_user_meta_data ->> 'display_name', split_part(v_user.email, '@', 1)), auth.uid())
  on conflict (gym_id, user_id) do update set role = excluded.role, status = excluded.status
  returning * into v_staff;

  perform private.audit(p_gym, 'staff.saved', 'gym_staff', v_staff.id,
    jsonb_build_object('email', v_staff.email, 'role', v_staff.role, 'status', v_staff.status));
  return v_staff;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['saas_addons','saas_admin_audit','saas_billing_profiles','saas_billing_settings','saas_cost_model','saas_disputes',
    'saas_features','saas_gateway_events','saas_invoice_counters','saas_invoices','saas_notifications','saas_payment_attempts','saas_payments',
    'saas_plan_versions','saas_plans','saas_prices','saas_refunds','saas_subscription_events','saas_trial_registry','platform_admins'] loop
    if to_regclass('public.' || t) is not null then
      execute format('grant insert, update, delete, truncate on public.%I to anon, authenticated', t);
    end if;
  end loop;
  if to_regclass('public.saas_terms_acceptances') is not null then
    grant truncate on public.saas_terms_acceptances to anon, authenticated;
  end if;
end $$;
