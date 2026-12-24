-- Plan-end rule for every gym (migration 20261224090000_end_days). Made-up gyms only.
-- Runs after test_subscriptions.sql (reuses t.* helpers). Prints a table of payment cases.
\set ON_ERROR_STOP on
set client_min_messages = notice;
\o /dev/null

reset role;
update public.saas_billing_settings set test_payments_grant_access = true;
create table t.cases (n int primary key, label text, ends text, paid_at text, confirmed_at text, new_start text, new_end text, amount text);
create function t.ist(p timestamptz) returns text language sql as $$ select to_char(p at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') $$;

-- A fresh gym with its own owner. Returns the gym id.
create function t.gym(p_k text) returns uuid language plpgsql security definer as $$
declare u uuid := gen_random_uuid(); g uuid;
begin
  insert into auth.users (id, email) values (u, 'end.' || p_k || '@test.local');
  perform set_config('request.jwt.claim.sub', u::text, false);
  g := (public.create_gym('End Gym ' || p_k, '97' || lpad((abs(hashtext(p_k)) % 100000000)::text, 8, '0'))).id;
  insert into t.ids values ('g_' || p_k, g), ('u_' || p_k, u);
  return g;
end $$;
-- Owner opens the pay page at now() and a link is made; p_created backdates the link (to replay a past payment).
create function t.link(p_k text, p_plan text, p_cycle text, p_created timestamptz default null) returns jsonb language plpgsql security definer as $$
declare prep jsonb;
begin
  perform set_config('request.jwt.claim.sub', t.id('u_' || p_k)::text, false);
  prep := public.prepare_saas_checkout(t.id('g_' || p_k), p_plan, p_cycle);
  perform t.record_link(prep, 'plink_end_' || p_k, 'test');
  if p_created is not null then update public.saas_payments set created_at = p_created where link_id = 'plink_end_' || p_k; end if;
  return prep;
end $$;
create function t.paid(p_k text) returns public.saas_payments language sql as $$ select * from public.saas_payments where link_id = 'plink_end_' || p_k $$;
-- Records one row of the result table from the payment.
create function t.row(p_n int, p_label text, p_k text, p_end timestamptz) returns void language sql as $$
  insert into t.cases select p_n, p_label, t.ist(p_end), t.ist(p.paid_at), t.ist(p.confirmed_at), t.ist(p.period_start), t.ist(p.period_end), '₹' || (p.amount_paise / 100)
  from public.saas_payments p where p.link_id = 'plink_end_' || p_k $$;
-- Puts a gym on a trial that ends at p_end (still stored as TRIALING).
create function t.trial_end(p_k text, p_end timestamptz) returns void language sql security definer as $$
  update public.gym_subscriptions set state = 'TRIALING', trial_ends_at = p_end, current_period_start = null, current_period_end = null
  where gym_id = t.id('g_' || p_k) $$;
-- Puts a gym on a paid Starter month that ends at p_end, with the payment that bought it.
create function t.plan_end(p_k text, p_end timestamptz) returns void language plpgsql security definer as $$
declare v uuid := (select id from public.saas_plan_versions where plan_id = 'starter' and status = 'active');
begin
  perform set_config('xs.period_sync', 'on', true);
  update public.gym_subscriptions set state = 'ACTIVE', plan_version_id = v, billing_cycle = 'monthly', trial_eligible = false,
    trial_ends_at = least(trial_ends_at, p_end - interval '1 month'),
    current_period_start = p_end - interval '1 month', current_period_end = p_end where gym_id = t.id('g_' || p_k);
  perform set_config('xs.period_sync', 'off', true);
  delete from public.saas_periods where payment_id in (select id from public.saas_payments where link_id = 'plink_old_' || p_k);
  delete from public.saas_payments where link_id = 'plink_old_' || p_k;
  insert into public.saas_payments (gym_id, price_code, months, amount_paise, created_by, link_id, mode, plan_version_id, billing_cycle, kind,
    list_price_paise, credit_paise, status, paid_at, period_start, period_end, grants_access)
  values (t.id('g_' || p_k), 'monthly', 1, 49900, t.id('u_' || p_k), 'plink_old_' || p_k, 'test', v, 'monthly', 'new', 49900, 0, 'paid',
    p_end - interval '1 month', p_end - interval '1 month', p_end, true);
  insert into public.saas_periods (gym_id, payment_id, plan_version_id, billing_cycle, months, starts_at, ends_at, list_paise, cash_paise, anchor_at)
  select gym_id, id, v, 'monthly', 1, period_start, period_end, 49900, 49900, period_start from public.saas_payments where link_id = 'plink_old_' || p_k;
end $$;
-- Reads entitlements as a Xelorsoft viewer, then gives the caller back their own login.
create function t.ent(p_gym uuid) returns jsonb language plpgsql as $$
declare me text := current_setting('request.jwt.claim.sub', true); r jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f2', false);
  r := public.gym_entitlements(p_gym);
  perform set_config('request.jwt.claim.sub', coalesce(me, ''), false);
  return r;
end $$;
grant execute on all functions in schema t to service_role, authenticated;

-- A day boundary in India time, N days ago, at 23:59:59 (like "31 Dec, 23:59").
select ((((now() at time zone 'Asia/Kolkata')::date - 10)::timestamp + interval '23:59:59') at time zone 'Asia/Kolkata') as e10 \gset
select ((((now() at time zone 'Asia/Kolkata')::date - 1)::timestamp + interval '23:59:59') at time zone 'Asia/Kolkata') as e1 \gset

-- ================================================================ the rule
select t.eq((select past_due_days from public.saas_billing_settings), 2, 'one setting: 2 extra days');
select t.eq(t.ist(private.saas_extra_until('2026-12-31 23:59:59+05:30')), '03 Jan 2027 00:00', 'trial ends 31 Dec 23:59 → last day 2 Jan, until 23:59:59');
select t.eq(t.ist(private.saas_extra_until('2026-01-15 14:00+05:30')), '18 Jan 2026 00:00', 'end in the middle of a day: that day counts, works until 17 Jan 23:59:59');
select t.eq(t.ist(private.saas_extra_until('2027-01-01 00:00+05:30')), '03 Jan 2027 00:00', 'end at exactly midnight: covers the day before');
update public.saas_billing_settings set past_due_days = 3;
select t.eq(t.ist(private.saas_extra_until('2026-12-31 23:59:59+05:30')), '04 Jan 2027 00:00', 'changing the one setting moves every date');
update public.saas_billing_settings set past_due_days = 2;

-- ================================================================ notices (trial and paid plan)
select t.gym('n1');
select t.trial_end('n1', now() + interval '2 days');
select t.eq(t.ent(t.id('g_n1'))#>>'{end_notice,stage}', case when ((now() + interval '2 days' - interval '1 second') at time zone 'Asia/Kolkata')::date
  - (now() at time zone 'Asia/Kolkata')::date <= 2 then 'ending' end, 'trial ending in 2 days: "ends in 2 days" notice');
select t.eq(t.ent(t.id('g_n1'))#>>'{end_notice,kind}', 'trial', 'trial notice says free trial');
select t.trial_end('n1', now() + interval '6 days');
select t.eq(t.ent(t.id('g_n1'))->'end_notice', 'null'::jsonb, 'trial ending in 6 days: no notice yet');
select t.trial_end('n1', :'e1');
select t.eq(t.ent(t.id('g_n1'))#>>'{end_notice,stage}', 'pay_by', 'trial ended yesterday 23:59: first extra day, pay-by notice');
select t.eq(private.can_write(t.id('g_n1')), true, 'trial ended yesterday: works normally');
select t.eq(private.entitled(t.id('g_n1'), 'xs_ai'), true, 'trial ended yesterday: keeps trial features');
select t.trial_end('n1', :'e1'::timestamptz - interval '1 day');
select t.eq(t.ent(t.id('g_n1'))#>>'{end_notice,stage}', 'last_day', 'ended two days ago: last day');
select t.trial_end('n1', now() - interval '6 hours');
select t.eq(t.ent(t.id('g_n1'))#>>'{end_notice,stage}', case when (now() at time zone 'Asia/Kolkata')::date
  = ((private.saas_extra_until(now() - interval '6 hours') - interval '1 second') at time zone 'Asia/Kolkata')::date then 'last_day' else 'pay_by' end, 'ended 6 hours ago: pay-by notice');
select t.eq((t.ent(t.id('g_n1'))#>>'{end_notice,pay_by}')::timestamptz, private.saas_extra_until(now() - interval '6 hours') - interval '1 second', 'pay-by date from the server');
select t.trial_end('n1', :'e10');
select t.eq(private.can_write(t.id('g_n1')), false, 'trial ended 10 days ago: view-only');
select t.eq(t.ent(t.id('g_n1'))#>>'{end_notice,stage}', 'view_only', 'trial ended 10 days ago: view-only notice');
-- long-ago trial stored as ended (as the three-plans migration and the tick store it): no new days
update public.gym_subscriptions set state = 'EXPIRED', trial_ends_at = now() - interval '1 day' where gym_id = t.id('g_n1');
select t.eq(private.can_write(t.id('g_n1')), false, 'trial stored as ended gets no new days, even if it ended yesterday');

select t.gym('n2');
select t.plan_end('n2', now() + interval '1 day');
select t.eq(t.ent(t.id('g_n2'))#>>'{end_notice,stage}', 'ending', 'paid plan ending tomorrow: notice');
select t.eq(t.ent(t.id('g_n2'))#>>'{end_notice,kind}', 'plan', 'paid plan notice says plan');
select t.plan_end('n2', now() - interval '1 hour');
select t.eq(private.saas_effective_state(t.sub(t.id('g_n2'))), 'PAST_DUE', 'paid plan ended an hour ago: extra days');
select t.eq(private.can_write(t.id('g_n2')), true, 'paid plan ended an hour ago: works normally');
select t.eq(t.ent(t.id('g_n2'))#>>'{end_notice,stage}' in ('pay_by', 'last_day'), true, 'paid plan ended: pay-by notice');
select t.plan_end('n2', :'e10');
select t.eq(t.ent(t.id('g_n2'))#>>'{end_notice,stage}', 'view_only', 'paid plan ended 10 days ago: view-only notice');
select t.eq(private.can_write(t.id('g_n2')), false, 'paid plan ended 10 days ago: view-only');

-- complimentary and suspended
select t.gym('n3');
update public.gym_subscriptions set state = 'ACTIVE', complimentary_until = now() + interval '1 day', current_period_end = null where gym_id = t.id('g_n3');
select t.eq(t.ent(t.id('g_n3'))#>>'{end_notice,stage}', 'ending', 'free access ending tomorrow: "ends tomorrow" notice, like any plan');
update public.gym_subscriptions set complimentary_until = now() + interval '30 days' where gym_id = t.id('g_n3');
select t.eq(t.ent(t.id('g_n3'))->'end_notice', 'null'::jsonb, 'free access with a month left: no notice yet');
update public.gym_subscriptions set complimentary_until = 'infinity', is_pilot = true where gym_id = t.id('g_n3');
select t.eq(t.ent(t.id('g_n3'))->'end_notice', 'null'::jsonb, 'pilot gym sees nothing');
select t.gym('n4');
select t.trial_end('n4', now() - interval '6 hours');
update public.gyms set status = 'suspended' where id = t.id('g_n4');
select t.eq(private.can_write(t.id('g_n4')), false, 'gym suspended by us stays suspended during the extra days');
select t.eq(t.ent(t.id('g_n4'))->'end_notice', 'null'::jsonb, 'suspended gym sees no notice');

-- the hourly tick does not end a plan inside the extra days
select t.gym('n5');
select t.trial_end('n5', now() - interval '6 hours');
set role service_role; select public.billing_tick(); reset role;
select t.eq((t.sub(t.id('g_n5'))).state, 'TRIALING', 'tick keeps an ended trial working during the extra days');

-- ================================================================ payments: four cases, trial (end = 10 days ago, 23:59)
-- 1. Early: paid 3 days before the end → added after the end.
select t.gym('p1'); select t.trial_end('p1', :'e10');
select t.link('p1', 'starter', 'monthly', :'e10'::timestamptz - interval '3 days 1 minute');
select public.apply_saas_payment('plink_end_p1', 'pay_end_p1', (t.paid('p1')).amount_paise, :'e10'::timestamptz - interval '3 days');
select t.eq((t.paid('p1')).period_start, :'e10'::timestamptz, 'trial, paid early: starts at the trial end');
select t.row(1, 'Trial, paid early', 'p1', :'e10');

-- 2. Within the 2 days (the next afternoon) → starts when the trial ended.
select t.gym('p2'); select t.trial_end('p2', :'e10');
select t.link('p2', 'starter', 'monthly', :'e10'::timestamptz + interval '14 hours');
select public.apply_saas_payment('plink_end_p2', 'pay_end_p2', (t.paid('p2')).amount_paise, :'e10'::timestamptz + interval '15 hours');
select t.eq((t.paid('p2')).period_start, :'e10'::timestamptz, 'trial, paid within the extra days: starts when the trial ended');
select t.eq((t.paid('p2')).period_end, :'e10'::timestamptz + interval '1 month', 'trial, paid within: one month from the trial end');
select t.row(2, 'Trial, paid within the 2 days', 'p2', :'e10');

-- 3. At 23:58 on the last day → starts when the trial ended.
select t.gym('p3'); select t.trial_end('p3', :'e10');
select t.link('p3', 'starter', 'monthly', :'e10'::timestamptz + interval '2 days' - interval '5 minutes');
select public.apply_saas_payment('plink_end_p3', 'pay_end_p3', (t.paid('p3')).amount_paise, :'e10'::timestamptz + interval '2 days' - interval '1 minute');
select t.eq((t.paid('p3')).period_start, :'e10'::timestamptz, 'trial, paid 23:58 on the last day: starts when the trial ended');
select t.row(3, 'Trial, paid 23:58 last day', 'p3', :'e10');

-- 4. After view-only began → starts at the payment time less the 2 extra days already used (Abhinand, 24 Dec).
select t.gym('p4'); select t.trial_end('p4', :'e10');
select t.link('p4', 'starter', 'monthly', :'e10'::timestamptz + interval '5 days');
select public.apply_saas_payment('plink_end_p4', 'pay_end_p4', (t.paid('p4')).amount_paise, :'e10'::timestamptz + interval '5 days 10 hours');
select t.eq((t.paid('p4')).period_start, :'e10'::timestamptz + interval '3 days 10 hours', 'trial, paid after view-only: starts at payment less 2 used days');
select t.row(4, 'Trial, paid after view-only', 'p4', :'e10');

-- 5. Paid 23:58 on the last day, confirmed days later, after the tick had ended the trial.
select t.gym('p5'); select t.trial_end('p5', :'e10');
set role service_role; select public.billing_tick(); reset role;
select t.eq((t.sub(t.id('g_p5'))).state, 'EXPIRED', 'late confirmation: tick ended the trial first');
select t.link('p5', 'starter', 'monthly', :'e10'::timestamptz + interval '2 days' - interval '5 minutes');
-- The webhook carries Razorpay's payment time (created_at, seconds).
select (t.paid('p5')).amount_paise as a5 \gset
set role service_role;
select public.ingest_gateway_event('evt_end_p5', 'payment_link.paid', jsonb_build_object(
  'payment_link', jsonb_build_object('entity', jsonb_build_object('id', 'plink_end_p5', 'amount_paid', :a5, 'status', 'paid', 'notes', jsonb_build_object('product', 'xs-gym'))),
  'payment', jsonb_build_object('entity', jsonb_build_object('id', 'pay_end_p5', 'amount', :a5, 'status', 'captured',
    'created_at', extract(epoch from :'e10'::timestamptz + interval '2 days' - interval '1 minute')::bigint))), null);
reset role;
select t.eq((t.paid('p5')).paid_at, :'e10'::timestamptz + interval '2 days' - interval '1 minute', 'late confirmation: Razorpay payment time kept');
select t.eq((t.paid('p5')).confirmed_at > (t.paid('p5')).paid_at + interval '1 day', true, 'late confirmation: confirmation time kept too');
select t.eq((t.paid('p5')).period_start, :'e10'::timestamptz, 'late confirmation: worked out as if on time (starts at trial end)');
select t.eq(private.can_write(t.id('g_p5')), true, 'late confirmation: gym writes again');
select t.row(5, 'Trial, paid 23:58, confirmed days later', 'p5', :'e10');

-- 6. The same payment twice: no second period.
set role service_role;
select t.eq(public.apply_saas_payment('plink_end_p5', 'pay_end_p5', :a5, null)->>'already', 'true', 'same payment twice: no-op');
reset role;
select t.eq((select count(*) from public.saas_payments where gym_id = t.id('g_p5') and status = 'paid')::int, 1, 'same payment twice: one paid period');
select t.eq((t.sub(t.id('g_p5'))).current_period_end, :'e10'::timestamptz + interval '1 month', 'same payment twice: end date unchanged');

-- 5b. Same, but a failed attempt was logged after the tick: still judged as on time.
select t.gym('p5b'); select t.trial_end('p5b', :'e10');
set role service_role; select public.billing_tick(); reset role;
select t.link('p5b', 'starter', 'monthly', :'e10'::timestamptz + interval '2 days' - interval '5 minutes');
set role service_role;
select public.ingest_gateway_event('evt_end_p5b_fail', 'payment.failed', jsonb_build_object('payment', jsonb_build_object('entity', jsonb_build_object(
  'id', 'pay_bad_p5b', 'amount', 100, 'method', 'upi', 'error_code', 'BAD_REQUEST_ERROR', 'notes', jsonb_build_object('product', 'xs-gym')))), null);
reset role;
insert into public.saas_subscription_events (gym_id, event, source, details) values (t.id('g_p5b'), 'payment.failed', 'gateway', '{}');
select t.eq((select event from public.saas_subscription_events where gym_id = t.id('g_p5b') order by id desc limit 1), 'payment.failed', 'late confirmation: a failed attempt came after the tick');
select public.apply_saas_payment('plink_end_p5b', 'pay_end_p5b', (t.paid('p5b')).amount_paise, :'e10'::timestamptz + interval '2 days' - interval '1 minute');
select t.eq((t.paid('p5b')).period_start, :'e10'::timestamptz, 'late confirmation after a failed attempt: still starts at the trial end');
select t.row(6, 'Trial, paid 23:58, failed attempt logged, confirmed later', 'p5b', :'e10');

-- A payment time we cannot trust (in the future) falls back to when we heard of it.
select t.gym('p6'); select t.trial_end('p6', :'e10');
select t.link('p6', 'starter', 'monthly');
select public.apply_saas_payment('plink_end_p6', 'pay_end_p6', (t.paid('p6')).amount_paise, now() + interval '2 days');
select t.eq(abs(extract(epoch from (t.paid('p6')).paid_at - now())) < 60, true, 'payment time in the future: not trusted');

-- 7. Month end: a paid plan that ended 31 Jan, renewed within the extra days.
select t.gym('p7'); select t.plan_end('p7', '2026-01-31 23:59:59+05:30');
select t.link('p7', 'starter', 'monthly', '2026-02-01 09:00+05:30');
update public.saas_payments set kind = 'renewal' where link_id = 'plink_end_p7';
select public.apply_saas_payment('plink_end_p7', 'pay_end_p7', (t.paid('p7')).amount_paise, '2026-02-01 10:00+05:30');
select t.eq(t.ist((t.paid('p7')).period_start), '31 Jan 2026 23:59', 'month end: renewal starts when the old period ended');
select t.eq(t.ist((t.paid('p7')).period_end), '28 Feb 2026 23:59', 'month end: 31 Jan + 1 month = 28 Feb');
select t.row(7, 'Paid plan ended 31 Jan, renewed 1 Feb', 'p7', '2026-01-31 23:59:59+05:30');

-- 8. Yearly plan paid within the extra days of a trial.
select t.gym('p8'); select t.trial_end('p8', :'e10');
select t.link('p8', 'starter', 'annual', :'e10'::timestamptz + interval '1 day');
select public.apply_saas_payment('plink_end_p8', 'pay_end_p8', (t.paid('p8')).amount_paise, :'e10'::timestamptz + interval '1 day 2 hours');
select t.eq((t.paid('p8')).period_end, :'e10'::timestamptz + interval '12 months', 'yearly: 12 months from the trial end');
select t.row(8, 'Trial, yearly, paid within', 'p8', :'e10');

-- Paid plan: the same four cases (renewals), with the pay page at now() where the case needs it.
-- 9. Early (ends tomorrow).
select t.gym('p9'); select t.plan_end('p9', now() + interval '1 day');
select t.eq((t.link('p9', 'starter', 'monthly')->>'period_start')::timestamptz, (t.sub(t.id('g_p9'))).current_period_end, 'paid plan, early: pay page shows the start at the end');
select public.apply_saas_payment('plink_end_p9', 'pay_end_p9', (t.paid('p9')).amount_paise, null);
select t.eq((t.paid('p9')).period_start, (select period_end from public.saas_payments where link_id = 'plink_old_p9'), 'paid plan, early: added after the end');
select t.row(9, 'Paid plan, renewed early', 'p9', (select period_end from public.saas_payments where link_id = 'plink_old_p9'));

-- 10. Within the extra days (ended yesterday 23:59): pay page and payment agree.
select t.gym('p10'); select t.plan_end('p10', :'e1');
select (t.link('p10', 'starter', 'monthly')->>'period_start') as q10 \gset
select t.eq((public.prepare_saas_checkout(t.id('g_p10'), 'starter', 'monthly')->>'starts_at_payment')::boolean, false, 'quote: renewal within the extra days has a fixed start');
select public.apply_saas_payment('plink_end_p10', 'pay_end_p10', (t.paid('p10')).amount_paise, null);
select t.eq((t.paid('p10')).period_start, :'e1'::timestamptz, 'paid plan, within: starts when the old period ended');
select t.eq((t.paid('p10')).period_start, :'q10'::timestamptz, 'pay page dates = applied dates');
select t.row(10, 'Paid plan, renewed within the 2 days', 'p10', :'e1');

-- 11. Upgrade during the extra days: full price, from the old end, no credit.
select t.gym('p11'); select t.plan_end('p11', :'e1');
select t.link('p11', 'growth', 'monthly') as q11 \gset
select t.eq((:'q11'::jsonb)->>'kind', 'upgrade', 'upgrade within the extra days: kind upgrade');
select t.eq(((:'q11'::jsonb)->>'credit_paise')::int, 0, 'upgrade within: no credit (the old period is over)');
select public.apply_saas_payment('plink_end_p11', 'pay_end_p11', (t.paid('p11')).amount_paise, null);
select t.eq((t.paid('p11')).period_start, :'e1'::timestamptz, 'upgrade within: starts when the old period ended');
select t.eq((t.paid('p11')).period_start, ((:'q11'::jsonb)->>'period_start')::timestamptz, 'upgrade: pay page dates = applied dates');
select t.eq(private.entitled(t.id('g_p11'), 'analytics'), true, 'upgrade within: Growth features now');
select t.row(11, 'Upgrade Starter→Growth within the 2 days', 'p11', :'e1');

-- 12. After view-only (ended 10 days ago): new period from the payment time less the 2 used days.
select t.gym('p12'); select t.plan_end('p12', :'e10');
select t.link('p12', 'starter', 'monthly') as q12j \gset
select t.eq(((:'q12j'::jsonb)->>'starts_at_payment')::boolean, true, 'quote: view-only gym starts when it pays');
select public.apply_saas_payment('plink_end_p12', 'pay_end_p12', (t.paid('p12')).amount_paise, null);
select t.eq(abs(extract(epoch from (t.paid('p12')).period_start - (now() - interval '2 days'))) < 60, true, 'paid plan, after view-only: starts at payment less 2 used days');
select t.row(12, 'Paid plan, renewed after view-only', 'p12', :'e10');

-- 13. Upgrade while the plan still runs: starts now with credit for the unused part (as before).
select t.gym('p13'); select t.plan_end('p13', now() + interval '15 days');
select t.link('p13', 'growth', 'monthly') as q13 \gset
select t.eq(((:'q13'::jsonb)->>'credit_paise')::int > 0, true, 'upgrade while running: credit for the unused part');
select t.eq(((:'q13'::jsonb)->>'starts_at_payment')::boolean, true, 'quote: upgrade while running starts when it pays');
select public.apply_saas_payment('plink_end_p13', 'pay_end_p13', (t.paid('p13')).amount_paise, null);
select t.eq(abs(extract(epoch from (t.paid('p13')).period_start - now())) < 60, true, 'upgrade while running: starts now');
select t.row(13, 'Upgrade while the plan runs', 'p13', now() + interval '15 days');

\o
\echo
\echo 'Payment cases (India time):'
select n as "#", label as "case", ends as "end date", paid_at as "paid at", confirmed_at as "confirmed at", new_start as "new start", new_end as "new end", amount from t.cases order by n;
\echo 'ALL END-DAYS TESTS PASSED'
