-- QA "Gym release A, G1–G6, 24 Dec 2026" NO-GO faults, with QA's exact numbers.
-- Each block failed on a4b0b9f. Runs after test_end_days.sql (reuses t.gym, t.link, t.paid, t.trial_end, t.ent).
\set ON_ERROR_STOP on
set client_min_messages = notice;
-- The live database runs in UTC; the months fault only shows there.
set time zone 'UTC';
\o /dev/null

reset role;
-- The approved prices (₹499 / ₹4,990, ₹999 / ₹9,990, ₹1,999 / ₹19,990), GST not added.
update public.saas_plan_versions set monthly_price_paise = 49900, annual_price_paise = 499000 where plan_id = 'starter' and status = 'active';
update public.saas_plan_versions set monthly_price_paise = 99900, annual_price_paise = 999000 where plan_id = 'growth' and status = 'active';
update public.saas_plan_versions set monthly_price_paise = 199900, annual_price_paise = 1999000, status = 'active' where plan_id = 'pro' and version = (select max(version) from public.saas_plan_versions where plan_id = 'pro');
update public.saas_billing_settings set prices_include_gst = true, test_payments_grant_access = true;

-- A paid period bought earlier: plan, cycle, start, end (and the subscription on it).
create function t.paid_period(p_k text, p_plan text, p_cycle text, p_start timestamptz, p_end timestamptz, p_tag text default 'a') returns void language plpgsql security definer as $$
declare v uuid := (select id from public.saas_plan_versions where plan_id = p_plan and status = 'active');
        amt int := (select case p_cycle when 'annual' then annual_price_paise else monthly_price_paise end from public.saas_plan_versions where id = v);
begin
  insert into public.saas_payments (gym_id, price_code, months, amount_paise, created_by, link_id, mode, plan_version_id, billing_cycle, kind,
    list_price_paise, credit_paise, status, paid_at, period_start, period_end, grants_access)
  values (t.id('g_' || p_k), case p_cycle when 'annual' then 'yearly' else 'monthly' end, case p_cycle when 'annual' then 12 else 1 end, amt, t.id('u_' || p_k), 'plink_qa_' || p_k || '_' || p_tag, 'test', v, p_cycle, 'new',
    amt, 0, 'paid', p_start, p_start, p_end, true);
  insert into public.saas_periods (gym_id, payment_id, plan_version_id, billing_cycle, months, starts_at, ends_at, list_paise, cash_paise, anchor_at)
  select gym_id, id, v, p_cycle, months, p_start, p_end, amt, amt, p_start from public.saas_payments where link_id = 'plink_qa_' || p_k || '_' || p_tag;
  perform set_config('xs.period_sync', 'on', true);
  update public.gym_subscriptions set state = 'ACTIVE', plan_version_id = v, billing_cycle = p_cycle, trial_eligible = false,
    trial_ends_at = least(trial_ends_at, p_start),
    current_period_start = coalesce(least(current_period_start, p_start), p_start), current_period_end = greatest(coalesce(current_period_end, p_end), p_end),
    complimentary_until = null, prior_plan_version_id = null, prior_until = null
   where gym_id = t.id('g_' || p_k);
  perform set_config('xs.period_sync', 'off', true);
end $$;
create function t.plan_now(p_gym uuid) returns text language sql security definer as $$ select (private.saas_version(p_gym)).plan_id $$;
create function t.quote(p_k text, p_plan text, p_cycle text) returns jsonb language plpgsql security definer as $$
begin
  perform set_config('request.jwt.claim.sub', t.id('u_' || p_k)::text, false);
  return public.prepare_saas_checkout(t.id('g_' || p_k), p_plan, p_cycle);
end $$;
grant execute on all functions in schema t to service_role, authenticated;

-- ================================================================ fault 1: a plan paid early starts with its period
-- Trial (Pro) ends 31 Dec; the owner pays for Starter on 20 Dec. Pro stays until 31 Dec.
select t.gym('f1a'); select t.trial_end('f1a', now() + interval '11 days');
select t.link('f1a', 'starter', 'monthly');
select public.apply_saas_payment('plink_end_f1a', 'pay_f1a', (t.paid('f1a')).amount_paise, null);
select t.eq((t.paid('f1a')).period_start, (t.sub(t.id('g_f1a'))).trial_ends_at, 'fault 1: Starter paid on 20 Dec starts 31 Dec');
select t.eq(t.plan_now(t.id('g_f1a')), 'pro', 'fault 1: paid early for Starter, the trial (Pro) stays until the trial ends');
select t.eq(private.entitled(t.id('g_f1a'), 'xs_ai'), true, 'fault 1: XS AI stays until 31 Dec');
select t.eq(private.entitled(t.id('g_f1a'), 'analytics'), true, 'fault 1: analytics stay until 31 Dec');
select t.eq(t.ent(t.id('g_f1a'))->>'plan_id', 'pro', 'fault 1: the app shows Pro until 31 Dec');
-- the new period starts: Starter from then on
update public.gym_subscriptions set trial_ends_at = now() - interval '1 minute', current_period_start = now() - interval '1 minute', prior_until = now() - interval '1 minute',
  current_period_end = private.saas_add_months(now() - interval '1 minute', 1) where gym_id = t.id('g_f1a');
select t.eq(t.plan_now(t.id('g_f1a')), 'starter', 'fault 1: Starter once its period starts');
select t.eq(private.entitled(t.id('g_f1a'), 'xs_ai'), false, 'fault 1: XS AI closes with Starter');

-- A paid Pro gym, paid until 15 Feb, schedules Starter and pays 10 days early: Pro until 15 Feb.
select t.gym('f1b'); select t.paid_period('f1b', 'pro', 'monthly', now() - interval '21 days', now() + interval '10 days');
select set_config('request.jwt.claim.sub', t.id('u_f1b')::text, false);
select public.schedule_plan_change(t.id('g_f1b'), 'starter', 'monthly');
select t.link('f1b', 'starter', 'monthly');
select public.apply_saas_payment('plink_end_f1b', 'pay_f1b', (t.paid('f1b')).amount_paise, null);
select t.eq(t.plan_now(t.id('g_f1b')), 'pro', 'fault 1: Pro paid until 15 Feb stays Pro after paying early for Starter');
select t.eq(private.entitled(t.id('g_f1b'), 'xs_ai'), true, 'fault 1: XS AI stays until 15 Feb');
select t.eq((t.paid('f1b')).period_start, (select period_end from public.saas_payments where link_id = 'plink_qa_f1b_a'), 'fault 1: Starter starts when Pro ends');

-- ================================================================ fault 2: upgrade credit keeps every paid rupee
-- Growth, 31-day periods: 10 days left and the next month already paid, then Pro. Unused value ₹1,321.25.
select t.gym('f2a');
select t.paid_period('f2a', 'growth', 'monthly', now() - interval '21 days', now() + interval '10 days', 'a');
select t.paid_period('f2a', 'growth', 'monthly', now() + interval '10 days', now() + interval '41 days', 'b');
select t.quote('f2a', 'pro', 'monthly') as q2a \gset
select t.eq((:'q2a'::jsonb)->>'kind', 'upgrade', 'fault 2: Growth to Pro is an upgrade');
select t.eq(((:'q2a'::jsonb)->>'credit_paise')::int between 132120 and 132126, true, 'fault 2: 10 days left + next month paid = ₹1,321.25 credit (QA)');
select t.eq(((:'q2a'::jsonb)->>'amount_paise')::int, 199900 - ((:'q2a'::jsonb)->>'credit_paise')::int, 'fault 2: pays Pro less the credit');

-- 26 days left: ₹837.87 + ₹999 = ₹1,836.87 credit (₹837 was lost before).
select t.gym('f2b');
select t.paid_period('f2b', 'growth', 'monthly', now() - interval '5 days', now() + interval '26 days', 'a');
select t.paid_period('f2b', 'growth', 'monthly', now() + interval '26 days', now() + interval '57 days', 'b');
select t.eq((t.quote('f2b', 'pro', 'monthly')->>'credit_paise')::int between 183682 and 183688, true, 'fault 2: 26 days left + next month paid = ₹1,836.87 credit (QA)');

-- Starter yearly with 275 of 365 days left (₹3,759.58), then Pro monthly at ₹1,999: the price is paid
-- and the whole unused value becomes extra Pro days, shown before paying.
select t.gym('f2c');
select t.paid_period('f2c', 'starter', 'annual', now() - interval '90 days', now() + interval '275 days');
select t.quote('f2c', 'pro', 'monthly') as q2c \gset
select t.eq(((:'q2c'::jsonb)->>'carry_paise')::int between 375950 and 375960, true, 'fault 2: Starter yearly, 9 months left = ₹3,759 unused (QA)');
select t.eq(((:'q2c'::jsonb)->>'amount_paise')::int, 199900, 'fault 2: credit above the price: pay the Pro price');
select t.eq(((:'q2c'::jsonb)->>'bonus_days')::int between 56 and 59, true, 'fault 2: ₹3,759 becomes about 57 extra days of Pro, shown on the pay page');
select t.link('f2c', 'pro', 'monthly');
select t.eq((t.paid('f2c')).bonus_seconds > 0, true, 'fault 2: the extra time is stored with the payment');
select public.apply_saas_payment('plink_end_f2c', 'pay_f2c', 199900, null);
select t.eq(abs(extract(epoch from (t.paid('f2c')).period_end - ((:'q2c'::jsonb)->>'period_end')::timestamptz)) < 120, true, 'fault 2: Pro runs to the end shown on the pay page');
select t.eq(t.plan_now(t.id('g_f2c')), 'pro', 'fault 2: Pro starts at once');

-- ================================================================ fault 3: months on the India calendar
select t.eq(to_char(private.saas_add_months('2027-03-01 00:30+05:30', 1) at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'), '2027-04-01 00:30', 'fault 3: 1 March 00:30 + 1 month = 1 April (QA), not 29 March');
select t.eq(to_char(private.saas_add_months('2027-05-01 03:00+05:30', 1) at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), '2027-06-01', 'fault 3: 1 May early morning + 1 month = 1 June');
select t.eq(to_char(private.saas_add_months('2027-07-01 05:00+05:30', 1) at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), '2027-08-01', 'fault 3: 1 July early morning + 1 month = 1 August');
-- through a real payment at 1 March 00:30 India time (a view-only gym, so the period starts at payment)
select t.gym('f3'); select t.trial_end('f3', '2026-02-01 23:59:59+05:30');
select t.link('f3', 'starter', 'monthly', '2026-03-01 00:25+05:30');
select public.apply_saas_payment('plink_end_f3', 'pay_f3', (t.paid('f3')).amount_paise, '2026-03-01 00:30+05:30');
-- (Abhinand, 24 Dec: after view-only began, the period starts at payment less the 2 used days: 27 Feb 00:30 → 27 Mar 00:30.)
select t.eq(to_char((t.paid('f3')).period_end at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'), '2026-03-27 00:30', 'fault 3: paid 1 March 00:30 (view-only) runs to 27 March 00:30');
-- Abhinand's example (5 Jan 10:00 → 3 Feb 10:00), replayed a month earlier so the times are in the past:
-- trial ended 30 Nov, view-only, paid 5 Dec 10:00 for one month → ends 3 Jan 10:00.
select t.gym('r1'); select t.trial_end('r1', '2026-11-30 23:59:59+05:30');
select t.link('r1', 'starter', 'monthly', '2026-12-05 09:55+05:30');
select public.apply_saas_payment('plink_end_r1', 'pay_r1', (t.paid('r1')).amount_paise, '2026-12-05 10:00+05:30');
select t.eq(to_char((t.paid('r1')).period_end at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'), '03 Jan 10:00', 'rule 1: paid 5 Dec 10:00 after view-only ends 3 Jan 10:00');
select t.eq(to_char((t.quote('f2b', 'pro', 'annual')->>'period_end')::timestamptz at time zone 'Asia/Kolkata', 'HH24:MI'),
            to_char((t.quote('f2b', 'pro', 'annual')->>'period_start')::timestamptz at time zone 'Asia/Kolkata', 'HH24:MI'), 'fault 3: the pay page counts months the same way');

-- ================================================================ fault 4: free access and hand-made periods end
select t.gym('f4a');
update public.gym_subscriptions set state = 'ACTIVE', current_period_start = null, current_period_end = null, complimentary_until = now() - interval '10 days' where gym_id = t.id('g_f4a');
select t.eq(private.can_write(t.id('g_f4a')), false, 'fault 4: free access until 5 Feb is view-only in June (after its 2 days)');
select t.eq(t.ent(t.id('g_f4a'))#>>'{end_notice,stage}', 'view_only', 'fault 4: and says so');
update public.gym_subscriptions set complimentary_until = now() - interval '1 hour' where gym_id = t.id('g_f4a');
select t.eq(private.can_write(t.id('g_f4a')), true, 'fault 4: just after free access ends: the 2 days to pay');
select t.eq(t.ent(t.id('g_f4a'))#>>'{end_notice,stage}' in ('pay_by', 'last_day'), true, 'fault 4: with the pay-by notice');
select t.eq((t.quote('f4a', 'starter', 'monthly')->>'period_start')::timestamptz, (t.sub(t.id('g_f4a'))).complimentary_until, 'fault 4: paid in the 2 days, the plan starts when free access ended');
-- a gym made active by hand until a date (grandfathered as free access to that date)
select t.gym('f4b');
update public.gym_subscriptions set state = 'ACTIVE', current_period_start = null, current_period_end = null, complimentary_until = now() - interval '30 days' where gym_id = t.id('g_f4b');
select t.eq(private.can_write(t.id('g_f4b')), false, 'fault 4: made active by hand until a date: view-only after it and its 2 days');
-- never-ending free access (pilot) still never ends
update public.gym_subscriptions set complimentary_until = 'infinity' where gym_id = t.id('g_f4b');
select t.eq(private.can_write(t.id('g_f4b')), true, 'fault 4: free access with no end date keeps working');

-- ================================================================ small items
-- During the 2 days a smaller plan can be paid straight away (no "switch at period end" first).
select t.gym('s1'); select t.paid_period('s1', 'growth', 'monthly', now() - interval '31 days', now() - interval '1 hour');
select t.quote('s1', 'starter', 'monthly') as qs1 \gset
select t.eq((:'qs1'::jsonb)->>'kind', 'new', 'small: smaller plan in the 2 days is a new period');
select t.eq(((:'qs1'::jsonb)->>'period_start')::timestamptz, (t.sub(t.id('g_s1'))).current_period_end, 'small: it starts at the old end');
-- The link closes when the shown dates stop holding (the end of the last extra day).
select t.eq(((:'qs1'::jsonb)->>'quote_valid_until')::timestamptz, private.saas_extra_until((t.sub(t.id('g_s1'))).current_period_end), 'small: pay link closes at the end of the last day');
select t.eq(t.quote('f4b', 'starter', 'monthly')->'quote_valid_until', 'null'::jsonb, 'small: no limit when the period starts at payment');

\echo 'ALL QA G4 TESTS PASSED'
