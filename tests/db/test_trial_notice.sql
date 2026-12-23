-- Trial-end notice and pay-by time (migration 20261224090000_trial_pay_by).
-- Runs after test_subscriptions.sql (reuses t.* helpers). Made-up gyms only.
-- Times are set relative to now(), so each block stands for one moment around
-- a trial that ends "31 Dec, 23:59" with pay-by "2 Jan, 23:59" (trial end + 2 days).
\set ON_ERROR_STOP on
set client_min_messages = notice;
\o /dev/null

reset role;
update public.saas_billing_settings set test_payments_grant_access = true;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000007a1', 'owner.chaos@test.local'),
  ('00000000-0000-0000-0000-0000000007a2', 'desk.chaos@test.local'),
  ('00000000-0000-0000-0000-0000000007b1', 'owner.other@test.local'),
  ('00000000-0000-0000-0000-0000000007c1', 'pay.dec28@test.local'),
  ('00000000-0000-0000-0000-0000000007c2', 'pay.jan01@test.local'),
  ('00000000-0000-0000-0000-0000000007c3', 'pay.jan02@test.local'),
  ('00000000-0000-0000-0000-0000000007c4', 'pay.jan05@test.local');

-- Puts a gym's trial at a moment: trial ends at now() + p_end, pay-by p_window after it (null = no pay-by).
create function t.trial_at(p_gym uuid, p_end interval, p_window interval) returns void language plpgsql security definer as $$
begin
  update public.gym_subscriptions set state = 'TRIALING', trial_ends_at = now() + p_end, trial_pay_by = null,
    current_period_start = null, current_period_end = null where gym_id = p_gym;
  if p_window is not null then
    perform public.set_trial_pay_by(p_gym, now() + p_end + p_window, 'Test: 2 extra days to pay');
  end if;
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
create function t.notice(p_gym uuid) returns text language sql as $$ select t.ent(p_gym)#>>'{trial_notice,stage}' $$;
create function t.pay(p_gym uuid, p_link text) returns jsonb language plpgsql security definer as $$
declare prep jsonb := public.prepare_saas_checkout(p_gym, 'starter', 'monthly');
begin
  perform t.record_link(prep, p_link, 'test');
  return public.apply_saas_payment(p_link, 'pay_' || p_link, (prep->>'amount_paise')::int);
end $$;
grant execute on all functions in schema t to service_role, authenticated;

do $$
declare k text; u uuid; n int := 0;
begin
  foreach k in array array['a1', 'b1', 'c1', 'c2', 'c3', 'c4'] loop
    n := n + 1;
    u := ('00000000-0000-0000-0000-0000000007' || k)::uuid;
    perform set_config('request.jwt.claim.sub', u::text, true);
    set local role authenticated;
    insert into t.ids select 'gym_' || k, id from public.create_gym('Notice Gym ' || k, '98000700' || lpad(n::text, 2, '0'));
    reset role;
  end loop;
end $$;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000007a1');
select public.save_staff(t.id('gym_a1'), 'desk.chaos@test.local', 'reception');
reset role;

-- ================================================================ empty by default
select t.eq((select count(*) from public.gym_subscriptions where trial_pay_by is not null)::int, 0, 'pay-by: empty for every gym by default');
select t.eq(t.ent(t.id('gym_a1'))->'trial_notice', 'null'::jsonb, 'pay-by: a running trial shows no notice');

-- ================================================================ only our service role can set it
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000007a1');
select t.fails($$select public.set_trial_pay_by(t.id('gym_a1'), now() + interval '20 days', 'owner tries')$$, 'permission denied', 'pay-by: the gym owner cannot set it');
select t.as_user('00000000-0000-0000-0000-0000000000f1');
select t.fails($$select public.set_trial_pay_by(t.id('gym_a1'), now() + interval '20 days', 'admin tries')$$, 'permission denied', 'pay-by: a signed-in Xelorsoft admin cannot set it either');
select t.fails($$update public.gym_subscriptions set trial_pay_by = now() where gym_id = t.id('gym_a1')$$, 'permission denied', 'pay-by: no direct table write');
reset role;
set role anon;
select t.fails($$select public.set_trial_pay_by(null, null, 'anon tries')$$, 'permission denied', 'pay-by: anon cannot set it');
reset role;
set role service_role;
select t.fails($$select public.set_trial_pay_by(t.id('gym_a1'), now() + interval '20 days', '')$$, 'XS422', 'pay-by: a reason is required');
select t.fails($$select public.set_trial_pay_by(t.id('gym_a1'), now() + interval '1 day', 'before the trial ends')$$, 'XS422', 'pay-by: must be after the trial end');
select t.fails($$select public.set_trial_pay_by(t.id('gym_a1'), now() + interval '60 days', 'too far away')$$, 'XS422', 'pay-by: within 30 days of the trial end');
reset role;

-- ================================================================ 31 Dec, 23:58 (trial still running)
select t.trial_at(t.id('gym_a1'), interval '90 seconds', interval '2 days');
select t.eq((select event || '/' || source from public.saas_subscription_events where gym_id = t.id('gym_a1') order by id desc limit 1),
  'trial.pay_by_set/admin', 'pay-by: the change is written in plan events');
select t.eq((select details->>'reason' from public.saas_subscription_events where gym_id = t.id('gym_a1') order by id desc limit 1),
  'Test: 2 extra days to pay', 'pay-by: the event keeps the reason');
select t.eq(private.can_write(t.id('gym_a1')), true, '31 Dec 23:58: gym writes');
select t.eq(t.notice(t.id('gym_a1')), null::text, '31 Dec 23:58: no notice yet');

-- ================================================================ 1 Jan (trial ended, pay-by tomorrow night)
select t.trial_at(t.id('gym_a1'), interval '-12 hours', interval '2 days');
select t.eq(t.ent(t.id('gym_a1'))->>'effective_state', 'TRIALING', '1 Jan: still a trial');
select t.eq(private.can_write(t.id('gym_a1')), true, '1 Jan: gym writes');
select t.eq(private.entitled(t.id('gym_a1'), 'xs_ai'), true, '1 Jan: keeps the trial features');
select t.eq(t.notice(t.id('gym_a1')), 'pay_by', '1 Jan: notice says "pay by"');
select t.eq((t.ent(t.id('gym_a1'))#>>'{trial_notice,pay_by}')::timestamptz = (t.sub(t.id('gym_a1'))).trial_pay_by, true, '1 Jan: pay-by time comes from the server');
select t.eq(t.ent(t.id('gym_a1'))->>'today_ist', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), '1 Jan: India date comes from the server');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000007a1');
insert into t.ids select 'mem_a1', id from public.create_member(t.id('gym_a1'), 'Window Member', '9000700001');
select t.eq((select count(*) from public.members where id = t.id('mem_a1'))::int, 1, '1 Jan: owner adds a member');
select t.as_user('00000000-0000-0000-0000-0000000007a2');
select t.eq(public.gym_entitlements(t.id('gym_a1'))#>>'{trial_notice,stage}', 'pay_by', '1 Jan: staff see the notice too');
select public.record_payment(t.id('gym_a1'), t.id('mem_a1'), 50000, 'cash', gen_random_uuid());
select t.eq((select count(*) from public.payments where member_id = t.id('mem_a1'))::int, 1, '1 Jan: staff record a payment');
select t.as_user('00000000-0000-0000-0000-0000000007b1');
select t.fails($$select public.gym_entitlements(t.id('gym_a1'))$$, 'XS403', 'another gym cannot read this notice');
reset role;
-- the hourly tick must not end the trial inside the window
set role service_role;
select public.billing_tick();
reset role;
select t.eq((t.sub(t.id('gym_a1'))).state, 'TRIALING', '1 Jan: hourly tick keeps the trial');

-- ================================================================ 2 Jan, 23:58 (last day)
select t.trial_at(t.id('gym_a1'), interval '-2 days' + interval '60 seconds', interval '2 days');
select t.eq(private.can_write(t.id('gym_a1')), true, '2 Jan 23:58: gym writes');
select t.eq(t.notice(t.id('gym_a1')), 'last_day', '2 Jan 23:58: notice says "last day"');

-- ================================================================ 3 Jan (after pay-by)
select t.trial_at(t.id('gym_a1'), interval '-3 days', interval '2 days');
select t.eq(t.ent(t.id('gym_a1'))->>'effective_state', 'EXPIRED', '3 Jan: trial over');
select t.eq(private.can_write(t.id('gym_a1')), false, '3 Jan: view-only');
select t.eq(t.notice(t.id('gym_a1')), 'view_only', '3 Jan: notice says "view only"');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000007a1');
select t.fails($$select public.create_member(t.id('gym_a1'), 'Too Late', '9000700002')$$, 'XS402', '3 Jan: cannot add members');
select t.eq((select count(*) from public.members where gym_id = t.id('gym_a1'))::int, 1, '3 Jan: nothing is deleted, members still readable');
reset role;
set role service_role;
select public.billing_tick();
reset role;
select t.eq((t.sub(t.id('gym_a1'))).state, 'EXPIRED', '3 Jan: hourly tick records the end');
-- paying after pay-by works and removes the notice
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000007a1');
select t.pay(t.id('gym_a1'), 'plink_notice_a1');
select t.eq(t.notice(t.id('gym_a1')), null::text, 'after payment: notice gone');
select t.eq(private.can_write(t.id('gym_a1')), true, 'after payment: gym writes again');
reset role;

-- ================================================================ another gym: no pay-by, sees nothing, ends as today
select t.trial_at(t.id('gym_b1'), interval '-12 hours', null);
select t.eq(private.can_write(t.id('gym_b1')), false, 'other gym: no pay-by, trial ended = view-only as today');
select t.eq(t.ent(t.id('gym_b1'))->'trial_notice', 'null'::jsonb, 'other gym: no notice');
select t.trial_at(t.id('gym_b1'), interval '5 days', null);
select t.eq(t.ent(t.id('gym_b1'))->'trial_notice', 'null'::jsonb, 'other gym: running trial, no notice');

-- ================================================================ paid-from dates
-- 28 Dec: trial still running → paid month starts when the trial ends (31 Dec 23:59).
select t.trial_at(t.id('gym_c1'), interval '3 days 23 hours', interval '2 days');
insert into t.money select 'c1_end', (t.sub(t.id('gym_c1'))).trial_ends_at::text;
set role authenticated; select t.as_user('00000000-0000-0000-0000-0000000007c1');
select t.pay(t.id('gym_c1'), 'plink_c1');
reset role;
select t.eq((select period_start::text from public.saas_payments where link_id = 'plink_c1'), (select v from t.money where k = 'c1_end'), 'paid 28 Dec: paid month starts at the trial end (31 Dec 23:59)');
select t.eq((select period_end = period_start + interval '1 month' from public.saas_payments where link_id = 'plink_c1'), true, 'paid 28 Dec: one month long');
select t.eq((t.sub(t.id('gym_c1'))).trial_ends_at::text, (select v from t.money where k = 'c1_end'), 'paid 28 Dec: trial end date unchanged');
select t.eq(t.notice(t.id('gym_c1')), null::text, 'paid 28 Dec: no notice');

-- 1 Jan: inside the window → paid month starts at the moment of payment.
select t.trial_at(t.id('gym_c2'), interval '-12 hours', interval '2 days');
insert into t.money select 'c2_end', (t.sub(t.id('gym_c2'))).trial_ends_at::text;
set role authenticated; select t.as_user('00000000-0000-0000-0000-0000000007c2');
select t.pay(t.id('gym_c2'), 'plink_c2');
reset role;
select t.eq((select abs(extract(epoch from period_start - now())) < 60 from public.saas_payments where link_id = 'plink_c2'), true, 'paid 1 Jan: paid month starts at payment');
select t.eq((t.sub(t.id('gym_c2'))).trial_ends_at::text, (select v from t.money where k = 'c2_end'), 'paid 1 Jan: trial end date unchanged');
select t.eq(t.notice(t.id('gym_c2')), null::text, 'paid 1 Jan: notice gone');
select t.eq((t.sub(t.id('gym_c2'))).state, 'ACTIVE', 'paid 1 Jan: active');

-- 2 Jan (last day) → paid month starts at the moment of payment.
select t.trial_at(t.id('gym_c3'), interval '-2 days' + interval '1 hour', interval '2 days');
set role authenticated; select t.as_user('00000000-0000-0000-0000-0000000007c3');
select t.pay(t.id('gym_c3'), 'plink_c3');
reset role;
select t.eq((select abs(extract(epoch from period_start - now())) < 60 from public.saas_payments where link_id = 'plink_c3'), true, 'paid 2 Jan: paid month starts at payment');
select t.eq(t.notice(t.id('gym_c3')), null::text, 'paid 2 Jan: notice gone');

-- 5 Jan (view-only) → paid month starts at the moment of payment.
select t.trial_at(t.id('gym_c4'), interval '-5 days', interval '2 days');
select t.eq(private.can_write(t.id('gym_c4')), false, 'paid 5 Jan: view-only before paying');
set role authenticated; select t.as_user('00000000-0000-0000-0000-0000000007c4');
select t.pay(t.id('gym_c4'), 'plink_c4');
reset role;
select t.eq((select abs(extract(epoch from period_start - now())) < 60 from public.saas_payments where link_id = 'plink_c4'), true, 'paid 5 Jan: paid month starts at payment');
select t.eq(private.can_write(t.id('gym_c4')), true, 'paid 5 Jan: writes again');
select t.eq(t.notice(t.id('gym_c4')), null::text, 'paid 5 Jan: notice gone');

-- ================================================================ an ended trial can be given a pay-by time
select t.trial_at(t.id('gym_b1'), interval '-12 hours', null);
set role service_role; select public.billing_tick(); reset role;
select t.eq((t.sub(t.id('gym_b1'))).state, 'EXPIRED', 'late pay-by: trial already marked ended');
select (t.sub(t.id('gym_b1'))).trial_ends_at + interval '2 days' as b1_pay_by \gset
set role service_role;
select public.set_trial_pay_by(t.id('gym_b1'), :'b1_pay_by', 'Set after the tick ran');
reset role;
select t.eq((t.sub(t.id('gym_b1'))).state, 'TRIALING', 'late pay-by: gym works again until pay-by');
set role service_role;
select public.set_trial_pay_by(t.id('gym_b1'), null, 'Clear the pay-by time');
reset role;
select t.eq(private.can_write(t.id('gym_b1')), false, 'cleared pay-by: back to view-only');
set role service_role;
select t.fails($$select public.set_trial_pay_by(t.id('gym_c2'), now() + interval '1 day', 'already paid')$$, 'XS409', 'pay-by: not for a gym that has paid');
reset role;

\echo 'ALL TRIAL NOTICE TESTS PASSED'
