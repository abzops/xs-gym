-- Starter only (20270101120000_starter_only). Runs last; reuses t.gym, t.paid_period, t.plink, t.ppay, t.quote, t.ent.
-- Made-up gyms only.
\set ON_ERROR_STOP on
set client_min_messages = notice;
\o /dev/null
reset role;
-- all_plans_open.sql opened every plan for the older money tests; back to the real marks.
update public.saas_plans set can_buy = (id not in ('growth', 'pro'));

-- What the pricing page gets: all three plans, Growth and Pro marked as not for sale, and the contact setting.
select t.eq((select string_agg((x->>'id') || ':' || (x->>'can_buy'), ',' order by (x->>'rank')::int) from jsonb_array_elements(public.public_pricing()->'plans') x),
  'starter:true,growth:false,pro:false', 'pricing: all three shown, only Starter can be bought');
select t.eq((select string_agg(x->>'monthly_paise', ',' order by (x->>'rank')::int) from jsonb_array_elements(public.public_pricing()->'plans') x),
  '49900,99900,199900', 'pricing: prices unchanged');
select t.eq(public.public_pricing()#>>'{terms,more_contact}', (select support_email from public.saas_billing_settings), 'pricing: "write to us" comes from one setting');
update public.saas_billing_settings set more_contact = 'bigger.gyms@test.local';
select t.eq(public.public_pricing()#>>'{terms,more_contact}', 'bigger.gyms@test.local', 'pricing: the setting can be changed without a release');

-- A gym on trial: Starter can be bought, Growth and Pro are refused, by hand too. The trial is unchanged.
select t.gym('so1');
select t.eq((t.ent(t.id('g_so1'))->>'state'), 'TRIALING', 'trial: a new gym is on trial');
select t.eq((t.ent(t.id('g_so1'))#>>'{features,analytics}')::boolean, true, 'trial: it still has everything');
select t.eq((t.quote('so1', 'starter', 'monthly')->>'plan_id'), 'starter', 'buy: Starter monthly can be bought');
select t.eq((t.quote('so1', 'starter', 'annual')->>'plan_id'), 'starter', 'buy: Starter yearly can be bought');
select t.fails($$select t.quote('so1', 'growth', 'monthly')$$, 'XS422: this plan is not available at the moment', 'buy: Growth refused');
select t.fails($$select t.quote('so1', 'pro', 'annual')$$, 'XS422: this plan is not available at the moment', 'buy: Pro refused');
set role authenticated;
select set_config('request.jwt.claim.sub', t.id('u_so1')::text, false);
select t.fails($$select public.prepare_saas_checkout(t.id('g_so1'), 'pro', 'monthly')$$, 'XS422: this plan is not available', 'buy: Pro refused when called by hand');
select t.fails($$select private.prepare_saas_checkout_core(t.id('g_so1'), 'pro', 'monthly')$$, 'permission denied', 'buy: the inner function is closed');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d2', false);
select t.fails($$select public.prepare_saas_checkout(t.id('g_so1'), 'growth', 'monthly')$$, 'XS403', 'buy: another person gets no hint about the plan');
reset role;

-- A gym that pays for Starter can't change to Growth or Pro later either.
select t.gym('so2'); select t.paid_period('so2', 'starter', 'monthly', now() - interval '5 days', private.saas_add_months(now() - interval '5 days', 1));
set role authenticated;
select set_config('request.jwt.claim.sub', t.id('u_so2')::text, false);
select t.fails($$select public.schedule_plan_change(t.id('g_so2'), 'growth', 'monthly')$$, 'XS422: this plan is not available', 'change: Growth refused');
select t.eq((public.schedule_plan_change(t.id('g_so2'), 'starter', 'annual'))->>'scheduled', 'true', 'change: Starter yearly still allowed');
reset role;

-- A gym that already pays for Growth may renew it (no such gym today).
select t.gym('so3'); select t.paid_period('so3', 'growth', 'monthly', now() - interval '20 days', private.saas_add_months(now() - interval '20 days', 1));
select t.eq((t.quote('so3', 'growth', 'monthly')->>'plan_id'), 'growth', 'renew: a gym paying for Growth may renew it');
select t.fails($$select t.quote('so3', 'pro', 'monthly')$$, 'XS422', 'renew: but not buy Pro');

-- A payment started before the close still arrives and is applied.
update public.saas_plans set can_buy = true where id = 'pro';
select t.plink('so4x', 'a', 'pro', 'monthly') from (select t.gym('so4x')) g;
update public.saas_plans set can_buy = false where id = 'pro';
select t.eq((t.ppay('so4x', 'a')).status, 'paid', 'started: a Pro payment begun before arrives and is applied');
select t.eq((t.ent(t.id('g_so4x'))->>'plan_id'), 'pro', 'started: the gym gets what it paid for');

-- Our own admin tools still set any plan.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false);
select public.admin_set_plan(t.id('g_so1'), (select id from public.saas_plan_versions where plan_id = 'growth' and status = 'active'), 'test: admin sets a plan');
reset role;
select t.eq((t.ent(t.id('g_so1'))->>'plan_id'), 'growth', 'admin: still sets any plan');

-- Texts: no "Upgrade in Settings" left; bigger gyms are asked to write to the one address.
select t.eq((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc like '%Upgrade in Settings%'), 0, 'texts: no function sends owners to an upgrade');
select t.eq((select prosrc like '%saas_more_contact%' from pg_proc where proname = 'enforce_member_limit'), true, 'texts: member limit names the contact');
select t.eq((select prosrc like '%saas_more_contact%' from pg_proc where proname = 'enforce_staff_limit'), true, 'texts: staff limit names the contact');
update public.saas_billing_settings set more_contact = null;
select t.eq(private.saas_more_contact(), (select support_email from public.saas_billing_settings), 'texts: without the setting, the support address');

-- Undo and upgrade again: plans, prices, periods and the paying gyms stay; the checks come back.
create table t.so_snap as select gym_id, plan_version_id, current_period_end, state from public.gym_subscriptions;
\ir ../../supabase/rollback/20270101120000_starter_only.down.sql
select t.eq((t.quote('so1', 'pro', 'monthly')->>'plan_id'), 'pro', 'undo: every plan can be bought again');
select t.eq((select count(*)::int from pg_proc where proname like '%prepare_saas_checkout_core%'), 0, 'undo: the inner function is gone');
\ir ../../supabase/migrations/20270101120000_starter_only.sql
\c
\o /dev/null
select t.eq((select count(*)::int from t.so_snap n join public.gym_subscriptions g using (gym_id)
  where (n.plan_version_id, n.current_period_end, n.state) is distinct from (g.plan_version_id, g.current_period_end, g.state)), 0, 'undo and upgrade: no gym changed');
select t.fails($$select t.quote('so1', 'pro', 'monthly')$$, 'XS422: this plan is not available', 'upgrade again: Pro refused again');
select t.eq((t.quote('so3', 'growth', 'monthly')->>'plan_id'), 'growth', 'upgrade again: renewal still allowed');
\o
select 'STARTER-ONLY TESTS PASSED' as result;
