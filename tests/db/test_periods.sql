-- Paid periods (migration 20261224150000_paid_periods): QA's exact cases from "Gym release A, full test,
-- 24 Dec 10:28" (faults 1–6) and a random test that checks the money rules after every step.
-- Runs after test_qa_g4.sql (reuses t.gym, t.paid_period, t.quote, prices ₹499/₹999/₹1,999). Made-up gyms only.
\set ON_ERROR_STOP on
set client_min_messages = notice;
\o /dev/null
reset role;
set time zone 'UTC';
update public.saas_billing_settings set test_payments_grant_access = true;

-- A pay link opened now by the gym's owner (k = gym key, n = link name). Returns the quote.
create function t.plink(p_k text, p_n text, p_plan text, p_cycle text) returns jsonb language plpgsql security definer as $$
declare q jsonb;
begin
  perform set_config('request.jwt.claim.sub', t.id('u_' || p_k)::text, false);
  q := public.prepare_saas_checkout(t.id('g_' || p_k), p_plan, p_cycle);
  perform t.record_link(q, 'plink_p_' || p_k || '_' || p_n, 'test');
  return q;
end $$;
create function t.ppay(p_k text, p_n text, p_at timestamptz default null) returns public.saas_payments language plpgsql security definer as $$
declare p public.saas_payments;
begin
  select * into p from public.saas_payments where link_id = 'plink_p_' || p_k || '_' || p_n;
  perform public.apply_saas_payment(p.link_id, 'pay_p_' || p_k || '_' || p_n, p.amount_paise, p_at);
  select * into p from public.saas_payments where id = p.id;
  return p;
end $$;
create function t.pp(p_k text, p_n text) returns public.saas_payments language sql as $$
  select * from public.saas_payments where link_id = 'plink_p_' || p_k || '_' || p_n $$;
create function t.per(p_k text, p_n text) returns public.saas_periods language sql as $$
  select x.* from public.saas_periods x join public.saas_payments p on p.id = x.payment_id where p.link_id = 'plink_p_' || p_k || '_' || p_n $$;
-- A refund recorded by us (as the admin page or Razorpay would).
create function t.refund(p_pay uuid, p_amount int) returns void language plpgsql security definer as $$
begin
  insert into public.saas_refunds (payment_id, gym_id, amount_paise, status, reason, source)
  select id, gym_id, p_amount, 'recorded', 'test', 'admin' from public.saas_payments where id = p_pay;
  perform private.saas_refresh_refunds(p_pay);
end $$;
-- Time passes for one gym: every date moves earlier (the periods move with the paid end).
create function t.age(p_gym uuid, p_by interval) returns void language plpgsql security definer as $$
begin
  update public.gym_subscriptions set
    trial_ends_at = trial_ends_at - p_by,
    complimentary_until = case when complimentary_until = 'infinity' then complimentary_until else complimentary_until - p_by end,
    cancel_effective_at = cancel_effective_at - p_by, canceled_at = canceled_at - p_by,
    current_period_start = current_period_start - p_by, current_period_end = current_period_end - p_by
   where gym_id = p_gym;
  -- A gym with no paid end yet: its periods (if any) still move.
  if (select current_period_end from public.gym_subscriptions where gym_id = p_gym) is null then
    update public.saas_periods set starts_at = starts_at - p_by, ends_at = ends_at - p_by, anchor_at = anchor_at - p_by where gym_id = p_gym;
  end if;
  update public.saas_payments set created_at = created_at - p_by, paid_at = paid_at - p_by, confirmed_at = confirmed_at - p_by,
    period_start = period_start - p_by, period_end = period_end - p_by where gym_id = p_gym;
end $$;

-- The rules that must always hold for one gym. Raises with the gym and the rule when one breaks.
create function t.check_gym(p_gym uuid, p_where text) returns int language plpgsql security definer as $$
declare s public.gym_subscriptions; x public.saas_periods; prev public.saas_periods; v_n int := 0; v_te timestamptz;
        v_in bigint; v_out bigint; v_rec bigint; v_borne bigint; v_ratio float8; v_cover uuid; v_plan uuid;
begin
  select * into s from public.gym_subscriptions where gym_id = p_gym;
  -- Credit moved by an upgrade is written on both sides: never counted twice, never lost.
  for x in select * from public.saas_periods where gym_id = p_gym and credit_in_paise > 0 loop
    select coalesce(sum(credit_out_paise), 0) into v_out from public.saas_periods where closed_by_payment = x.payment_id;
    if v_out <> x.credit_in_paise then raise exception 'INVARIANT % [%]: credit in % <> credit out %', p_gym, p_where, x.credit_in_paise, v_out; end if;
    v_n := v_n + 1;
  end loop;
  select coalesce(sum(credit_in_paise), 0), coalesce(sum(credit_out_paise) filter (where status = 'closed'), 0) into v_in, v_out
    from public.saas_periods where gym_id = p_gym;
  if v_in <> v_out then raise exception 'INVARIANT % [%]: total credit in % <> out %', p_gym, p_where, v_in, v_out; end if;
  -- Every refunded rupee is taken from a period, or recorded as more than was left.
  select coalesce(sum(refund_recorded_paise), 0) into v_rec from public.saas_periods where gym_id = p_gym;
  select coalesce(sum(refund_borne_paise), 0) + (select coalesce(sum(refund_excess_paise), 0) from public.saas_periods where gym_id = p_gym)
    into v_borne from public.saas_periods where gym_id = p_gym;
  if v_rec <> v_borne then raise exception 'INVARIANT % [%]: refunds % <> taken %', p_gym, p_where, v_rec, v_borne; end if;
  -- A period's value is never negative, and a closed period gave no more than it had.
  for x in select * from public.saas_periods where gym_id = p_gym loop
    if private.saas_value(x) < 0 then raise exception 'INVARIANT % [%]: negative value', p_gym, p_where; end if;
    if x.status = 'closed' and x.credit_out_paise > private.saas_value(x) then raise exception 'INVARIANT % [%]: gave % of %', p_gym, p_where, x.credit_out_paise, private.saas_value(x); end if;
  end loop;
  -- Periods in use never overlap; each lasts for its value (a month is 28 to 31 days).
  for x in select * from public.saas_periods where gym_id = p_gym and status = 'active' order by starts_at, ends_at loop
    if prev.id is not null and x.starts_at < prev.ends_at - interval '1 second' then
      raise exception 'INVARIANT % [%]: periods overlap (% < %)', p_gym, p_where, x.starts_at, prev.ends_at;
    end if;
    if private.saas_value(x) > 0 then
      v_ratio := extract(epoch from x.ends_at - x.starts_at) / (x.months * 30.44 * 86400 * private.saas_value(x)::float8 / x.list_paise);
      if v_ratio < 0.9 or v_ratio > 1.1 then raise exception 'INVARIANT % [%]: length % for value %/%', p_gym, p_where, x.ends_at - x.starts_at, private.saas_value(x), x.list_paise; end if;
    end if;
    prev := x;
  end loop;
  -- A trial's free days are never used up by paying: nothing paid starts before the trial ends.
  v_te := private.saas_trial_end(s);
  if v_te is not null and exists (select 1 from public.saas_periods where gym_id = p_gym and status = 'active' and starts_at < v_te - interval '1 second') then
    raise exception 'INVARIANT % [%]: a paid period starts inside the trial', p_gym, p_where;
  end if;
  -- The plan in force is the trial's or free access's while it runs, else the paid period's that covers today.
  v_plan := private.saas_version_id_at(s, now());
  if s.complimentary_until is not null and now() < s.complimentary_until then
    if v_plan is distinct from coalesce(s.free_plan_version_id, s.plan_version_id) then raise exception 'INVARIANT % [%]: free access plan lost', p_gym, p_where; end if;
  elsif v_te is not null and now() < v_te then
    if v_plan is distinct from coalesce(s.free_plan_version_id, s.plan_version_id) then raise exception 'INVARIANT % [%]: trial plan lost', p_gym, p_where; end if;
  else
    select plan_version_id into v_cover from public.saas_periods where gym_id = p_gym and status = 'active' and starts_at <= now() and now() < ends_at order by starts_at desc limit 1;
    if v_cover is not null and v_plan is distinct from v_cover then raise exception 'INVARIANT % [%]: plan in force is not the paid one', p_gym, p_where; end if;
  end if;
  -- The summary agrees with the list.
  if exists (select 1 from public.saas_periods where gym_id = p_gym and status = 'active')
     and s.current_period_end is distinct from private.saas_chain_end(p_gym) then
    raise exception 'INVARIANT % [%]: paid end % <> list end %', p_gym, p_where, s.current_period_end, private.saas_chain_end(p_gym);
  end if;
  return v_n;
end $$;
grant execute on all functions in schema t to service_role, authenticated;

-- ================================================================ QA 1: an upgraded plan is not counted again
-- Starter month running (20 of 31 days left), then Growth, then Pro on the same day.
select t.gym('q1'); select t.paid_period('q1', 'starter', 'monthly', now() - interval '11 days', now() + interval '20 days');
select t.plink('q1', 'g', 'growth', 'monthly'); select t.ppay('q1', 'g');
select t.eq((select status from public.saas_periods where gym_id = t.id('g_q1') and plan_version_id = (select id from public.saas_plan_versions where plan_id = 'starter' and status = 'active')), 'closed', 'QA 1: Starter is closed by the Growth upgrade');
select t.plink('q1', 'p', 'pro', 'monthly') as q1p \gset
-- Only Growth's unused value counts now: what is left of it, nothing of Starter again.
select t.eq(abs(((:'q1p'::jsonb)->>'credit_paise')::int - private.saas_ahead(t.per('q1', 'g'), now())) <= 2, true, 'QA 1: Pro credit = only what is left of Growth');
select t.eq(((:'q1p'::jsonb)->>'credit_paise')::int <= 99900, true, 'QA 1: credit never above what was paid for Growth plus Starter''s rest');
select t.ppay('q1', 'p');
select t.check_gym(t.id('g_q1'), 'QA 1');
select t.eq(t.plan_now(t.id('g_q1')), 'pro', 'QA 1: Pro now');

-- ================================================================ QA 2: refunded money is not given again
select t.gym('q2'); select t.paid_period('q2', 'growth', 'monthly', now() - interval '21 days', now() + interval '10 days');
select t.plink('q2', 'r', 'growth', 'monthly'); select t.ppay('q2', 'r');
select (t.sub(t.id('g_q2'))).current_period_end as q2end \gset
select t.refund((t.pp('q2', 'r')).id, 99900);
select t.eq((t.per('q2', 'r')).status, 'refunded', 'QA 2: a fully refunded renewal is gone');
select t.eq(abs(extract(epoch from (t.sub(t.id('g_q2'))).current_period_end - (now() + interval '10 days'))) < 120, true, 'QA 2: its days are taken away (back to the old end)');
select t.eq(abs((t.quote('q2', 'pro', 'monthly')->>'credit_paise')::int - private.saas_ahead((select x from public.saas_periods x where gym_id = t.id('g_q2') and status = 'active'), now())) <= 2, true, 'QA 2: refunded ₹999 gives no credit');
-- Half refund: half the value and half the days.
select t.gym('q2b'); select t.paid_period('q2b', 'growth', 'monthly', now() - interval '21 days', now() + interval '10 days');
select t.plink('q2b', 'r', 'growth', 'monthly'); select t.ppay('q2b', 'r');
select extract(epoch from (t.per('q2b', 'r')).ends_at - (t.per('q2b', 'r')).starts_at) as q2blen \gset
select t.refund((t.pp('q2b', 'r')).id, 49950);
select t.eq(private.saas_value(t.per('q2b', 'r')), 49950, 'QA 2: half refund leaves half the value');
select t.eq(abs(extract(epoch from (t.per('q2b', 'r')).ends_at - (t.per('q2b', 'r')).starts_at) - :q2blen / 2) < 120, true, 'QA 2: and half the days');
select t.check_gym(t.id('g_q2'), 'QA 2'); select t.check_gym(t.id('g_q2b'), 'QA 2b');
-- Refund of a payment whose value moved into an upgrade: taken from the upgrade.
select t.gym('q2c'); select t.paid_period('q2c', 'starter', 'monthly', now() - interval '1 day', now() + interval '30 days');
select t.plink('q2c', 'r', 'starter', 'monthly'); select t.ppay('q2c', 'r');
select t.plink('q2c', 'u', 'pro', 'monthly'); select t.ppay('q2c', 'u');
select private.saas_value(t.per('q2c', 'u')) as q2cv \gset
select t.refund((t.pp('q2c', 'r')).id, 49900);
select t.eq(private.saas_value(t.per('q2c', 'u')), :q2cv - 49900, 'QA 2: a refund of money moved into an upgrade is taken from the upgrade');
select t.check_gym(t.id('g_q2c'), 'QA 2c');

-- ================================================================ QA 3: a second early payment keeps the old plan
select t.gym('q3'); select t.paid_period('q3', 'pro', 'monthly', now() - interval '21 days', now() + interval '10 days');
select t.plink('q3', 'a', 'starter', 'monthly'); select t.ppay('q3', 'a');
select t.plink('q3', 'b', 'starter', 'monthly'); select t.ppay('q3', 'b');
select t.eq(t.plan_now(t.id('g_q3')), 'pro', 'QA 3: Pro paid to the end stays Pro after two early Starter payments');
select t.eq(abs(extract(epoch from (t.per('q3', 'a')).starts_at - (now() + interval '10 days'))) < 120, true, 'QA 3: first Starter starts when Pro ends');
select t.eq((t.per('q3', 'b')).starts_at, (t.per('q3', 'a')).ends_at, 'QA 3: second Starter starts when the first ends');
-- The same in a trial.
select t.gym('q3t');
select t.plink('q3t', 'a', 'starter', 'monthly'); select t.ppay('q3t', 'a');
select t.plink('q3t', 'b', 'starter', 'monthly'); select t.ppay('q3t', 'b');
select t.eq(t.plan_now(t.id('g_q3t')), 'pro', 'QA 3: in a trial, two early Starter payments keep the trial plan');
select t.eq((t.per('q3t', 'a')).starts_at, (t.sub(t.id('g_q3t'))).trial_ends_at, 'QA 3: first Starter starts when the trial ends');
select t.eq((t.per('q3t', 'b')).starts_at, (t.per('q3t', 'a')).ends_at, 'QA 3: second Starter follows it');
select t.check_gym(t.id('g_q3'), 'QA 3'); select t.check_gym(t.id('g_q3t'), 'QA 3t');

-- ================================================================ QA 4: paid early in a trial, then a bigger plan: free days kept
select t.gym('q4');
select t.plink('q4', 's', 'starter', 'monthly'); select t.ppay('q4', 's');
select t.plink('q4', 'p', 'pro', 'monthly') as q4p \gset
select t.eq(((:'q4p'::jsonb)->>'period_start')::timestamptz, (t.sub(t.id('g_q4'))).trial_ends_at, 'QA 4: Pro after an early Starter starts when the trial ends (pay page)');
select t.eq(((:'q4p'::jsonb)->>'credit_paise')::int, 49900, 'QA 4: the whole Starter payment is credit (nothing of it used yet)');
select t.ppay('q4', 'p');
select t.eq((t.per('q4', 'p')).starts_at, (t.sub(t.id('g_q4'))).trial_ends_at, 'QA 4: Pro starts when the trial ends');
select t.eq(t.plan_now(t.id('g_q4')), 'pro', 'QA 4: trial plan still in force');
-- Starter monthly, then Starter yearly
select t.gym('q4y');
select t.plink('q4y', 'm', 'starter', 'monthly'); select t.ppay('q4y', 'm');
select t.plink('q4y', 'y', 'starter', 'annual'); select t.ppay('q4y', 'y');
select t.eq((t.per('q4y', 'y')).starts_at, (t.sub(t.id('g_q4y'))).trial_ends_at, 'QA 4: Starter yearly after monthly starts when the trial ends');
select t.eq((t.per('q4y', 'y')).credit_in_paise, 49900, 'QA 4: the monthly payment is credit for the year');
select t.check_gym(t.id('g_q4'), 'QA 4'); select t.check_gym(t.id('g_q4y'), 'QA 4y');

-- ================================================================ QA 5: free access until a date
-- (a) Free Pro until 10 days from now; a smaller plan paid early keeps Pro until then.
select t.gym('q5');
update public.gym_subscriptions set state = 'ACTIVE', complimentary_until = now() + interval '10 days', trial_ends_at = now() - interval '20 days',
  plan_version_id = (select id from public.saas_plan_versions where plan_id = 'pro' and status = 'active') where gym_id = t.id('g_q5');
select t.plink('q5', 's', 'starter', 'monthly'); select t.ppay('q5', 's');
select t.eq(t.plan_now(t.id('g_q5')), 'pro', 'QA 5a: free Pro stays after paying early for Starter');
select t.eq(private.entitled(t.id('g_q5'), 'xs_ai'), true, 'QA 5a: XS AI stays until the free date');
select t.eq((t.per('q5', 's')).starts_at, (t.sub(t.id('g_q5'))).complimentary_until, 'QA 5a: Starter starts when free access ends');
-- (b) An older paid month and free access to a later date: works, says so, and gets the 2 days after the free date.
select t.gym('q5b');
select t.paid_period('q5b', 'starter', 'monthly', now() - interval '60 days', now() - interval '29 days');
update public.gym_subscriptions set complimentary_until = now() + interval '5 days',
  plan_version_id = (select id from public.saas_plan_versions where plan_id = 'pro' and status = 'active') where gym_id = t.id('g_q5b');
select t.eq(private.can_write(t.id('g_q5b')), true, 'QA 5b: free access with an older paid month works');
select t.eq(t.ent(t.id('g_q5b'))#>>'{end_notice,stage}', null, 'QA 5b: and does not say view only');
select t.eq(t.plan_now(t.id('g_q5b')), 'pro', 'QA 5b: free plan in force');
update public.gym_subscriptions set complimentary_until = now() - interval '1 hour' where gym_id = t.id('g_q5b');
select t.eq(private.can_write(t.id('g_q5b')), true, 'QA 5b: the 2 days after the free date');
select t.eq(t.ent(t.id('g_q5b'))#>>'{end_notice,stage}' in ('pay_by', 'last_day'), true, 'QA 5b: with the pay-by notice');
select t.check_gym(t.id('g_q5'), 'QA 5'); select t.check_gym(t.id('g_q5b'), 'QA 5b');

-- ================================================================ QA 6: two upgrade links both paid add two values
select t.gym('q6'); select t.paid_period('q6', 'growth', 'monthly', now() - interval '11 days', now() + interval '20 days');
select t.plink('q6', 'a', 'pro', 'monthly'); select t.plink('q6', 'b', 'pro', 'monthly');
select t.ppay('q6', 'a'); select t.ppay('q6', 'b');
select t.eq((t.per('q6', 'b')).credit_in_paise, 0, 'QA 6: the second link, quoted against periods already used, adds its cash alone');
select t.eq((t.per('q6', 'b')).starts_at, (t.per('q6', 'a')).ends_at, 'QA 6: it is added after the first');
select t.eq(private.saas_value(t.per('q6', 'a')) + private.saas_value(t.per('q6', 'b')),
            (t.pp('q6', 'a')).amount_paise + (t.pp('q6', 'b')).amount_paise + (t.per('q6', 'a')).credit_in_paise, 'QA 6: two payments = two values');
select t.check_gym(t.id('g_q6'), 'QA 6');

-- ================================================================ late payment: only the extra days really had
-- Trial ended 10 days ago, before the 2-day rule: the old daily job made it view-only at once.
select t.gym('old'); select t.trial_end('old', now() - interval '10 days');
update public.gym_subscriptions set state = 'EXPIRED' where gym_id = t.id('g_old');
insert into public.saas_subscription_events (gym_id, event, from_state, to_state, source, created_at)
values (t.id('g_old'), 'trial.expired', 'TRIALING', 'EXPIRED', 'tick', now() - interval '10 days' + interval '20 minutes');
select t.plink('old', 'a', 'starter', 'monthly'); select t.ppay('old', 'a');
select t.eq(abs(extract(epoch from (t.per('old', 'a')).starts_at - now())) < 60, true, 'late: trial ended before the rule (no extra days) starts at payment');
-- Ended under the rule, view-only after its 2 days: 2 days taken off.
select t.gym('new'); select t.trial_end('new', now() - interval '10 days');
select t.plink('new', 'a', 'starter', 'monthly'); select t.ppay('new', 'a');
select t.eq(abs(extract(epoch from (t.per('new', 'a')).starts_at - (now() - interval '2 days'))) < 60, true, 'late: ended under the rule, 2 used days taken off');
-- Plan closed by us one day after its end: only that one day is taken off.
select t.gym('cl'); select t.paid_period('cl', 'growth', 'monthly', now() - interval '40 days', now() - interval '10 days');
insert into public.saas_subscription_events (gym_id, event, from_state, to_state, source, created_at)
values (t.id('g_cl'), 'admin.set_state', 'PAST_DUE', 'EXPIRED', 'admin', now() - interval '9 days');
update public.gym_subscriptions set state = 'EXPIRED' where gym_id = t.id('g_cl');
select t.plink('cl', 'a', 'growth', 'monthly'); select t.ppay('cl', 'a');
select t.eq(abs(extract(epoch from (t.per('cl', 'a')).starts_at - (now() - interval '1 day'))) < 60, true, 'late: closed by us after 1 extra day, 1 day taken off');
select t.check_gym(t.id('g_old'), 'old'); select t.check_gym(t.id('g_cl'), 'closed');

-- ================================================================ month anchor: 31 Jan → 28 Feb → 31 Mar
select t.gym('ma');
select t.paid_period('ma', 'starter', 'monthly', '2026-12-31 23:59:59+05:30'::timestamptz - interval '1 month', '2026-12-31 23:59:59+05:30');
update public.saas_periods set anchor_at = '2026-10-31 23:59:59+05:30', anchor_months = 1 where gym_id = t.id('g_ma');
select t.plink('ma', '1', 'starter', 'monthly'); select t.ppay('ma', '1');
select t.plink('ma', '2', 'starter', 'monthly'); select t.ppay('ma', '2');
select t.plink('ma', '3', 'starter', 'monthly'); select t.ppay('ma', '3');
select t.eq(to_char((t.per('ma', '1')).ends_at at time zone 'Asia/Kolkata', 'DD Mon'), '31 Jan', 'months: 31 Dec + 1 = 31 Jan');
select t.eq(to_char((t.per('ma', '2')).ends_at at time zone 'Asia/Kolkata', 'DD Mon'), '28 Feb', 'months: then 28 Feb');
select t.eq(to_char((t.per('ma', '3')).ends_at at time zone 'Asia/Kolkata', 'DD Mon'), '31 Mar', 'months: then 31 Mar, not 28 Mar');

-- ================================================================ random: many gyms, hundreds of steps, rules checked after each
create table t.rnd (step int, gym text, action text, result text);
create function t.random_run(p_seed float8, p_gyms int, p_steps int) returns int language plpgsql security definer as $$
declare k text; g uuid; i int; j int; a float8; v_plan text; v_cycle text; q jsonb; p public.saas_payments; n int := 0; v_err text;
        v_before jsonb; v_after jsonb; v_lk text;
begin
  perform setseed(p_seed);
  for i in 1..p_gyms loop
    k := 'r' || floor(p_seed * 100)::int || '_' || i;
    g := t.gym(k);
    a := random();
    if a < 0.25 then        -- paid month already running
      v_before := jsonb_build_object('s', now() - make_interval(days => 1 + floor(random() * 29)::int));
      perform t.paid_period(k, (array['starter','growth','pro'])[1 + floor(random() * 3)::int], 'monthly',
        (v_before->>'s')::timestamptz, private.saas_add_months((v_before->>'s')::timestamptz, 1));
    elsif a < 0.35 then     -- free access until a date
      update public.gym_subscriptions set state = 'ACTIVE', complimentary_until = now() + make_interval(days => 1 + floor(random() * 20)::int), trial_ends_at = now() - interval '30 days' where gym_id = g;
    end if;                 -- else: trial running
  end loop;
  for j in 1..p_steps loop
    i := 1 + floor(random() * p_gyms)::int; k := 'r' || floor(p_seed * 100)::int || '_' || i; g := t.id('g_' || k); a := random();
    -- links made earlier count as older than an hour (the 10-an-hour limit is not what is tested here)
    update public.saas_payments set created_at = created_at - interval '1 hour' where gym_id = g and created_at > now() - interval '1 hour';
    v_plan := (array['starter','growth','pro'])[1 + floor(random() * 3)::int];
    v_cycle := case when random() < 0.2 then 'annual' else 'monthly' end;
    v_lk := 's' || j;
    begin
      if a < 0.40 then
        -- pay now: what was shown is what is applied; older periods are not cut unless this is an upgrade
        select coalesce(jsonb_object_agg(id, jsonb_build_array(starts_at, ends_at)), '{}') into v_before from public.saas_periods where gym_id = g and status = 'active';
        q := t.plink(k, v_lk, v_plan, v_cycle);
        p := t.ppay(k, v_lk);
        if abs(extract(epoch from p.period_start - (q->>'period_start')::timestamptz)) > 5 or abs(extract(epoch from p.period_end - (q->>'period_end')::timestamptz)) > 5 then
          raise exception 'INVARIANT % [step %]: shown % – %, applied % – %', g, j, q->>'period_start', q->>'period_end', p.period_start, p.period_end;
        end if;
        if p.kind <> 'upgrade' and exists (select 1 from jsonb_each(v_before) b join public.saas_periods x on x.id = b.key::uuid
             where x.status <> 'active' or x.ends_at <> (b.value->>1)::timestamptz) then
          raise exception 'INVARIANT % [step %]: a % payment changed an older period', g, j, p.kind;
        end if;
        insert into t.rnd values (j, k, 'pay ' || v_plan || ' ' || v_cycle, p.kind);
      elsif a < 0.50 then
        -- two links opened, both paid
        perform t.plink(k, v_lk || 'a', v_plan, v_cycle); perform t.plink(k, v_lk || 'b', v_plan, v_cycle);
        perform t.ppay(k, v_lk || 'a'); perform t.ppay(k, v_lk || 'b');
        if (select count(*) from public.saas_periods x join public.saas_payments y on y.id = x.payment_id
             where y.link_id in ('plink_p_' || k || '_' || v_lk || 'a', 'plink_p_' || k || '_' || v_lk || 'b') and private.saas_value(x) > 0) <> 2 then
          raise exception 'INVARIANT % [step %]: two paid links did not give two values', g, j;
        end if;
        insert into t.rnd values (j, k, 'two links ' || v_plan, 'ok');
      elsif a < 0.60 then
        -- late confirmation: paid 1–30 hours ago, confirmed now
        perform t.plink(k, v_lk, v_plan, v_cycle);
        update public.saas_payments set created_at = now() - make_interval(hours => 1 + floor(random() * 30)::int) where link_id = 'plink_p_' || k || '_' || v_lk;
        p := t.ppay(k, v_lk, (select created_at + interval '2 minutes' from public.saas_payments where link_id = 'plink_p_' || k || '_' || v_lk));
        insert into t.rnd values (j, k, 'late ' || v_plan, p.kind);
      elsif a < 0.72 then
        -- refund all or half of a random paid payment
        select * into p from public.saas_payments where gym_id = g and status = 'paid' and refunded_paise < amount_paise order by random() limit 1;
        if p.id is not null then
          perform t.refund(p.id, case when random() < 0.5 then p.amount_paise - p.refunded_paise else greatest(1, (p.amount_paise - p.refunded_paise) / 2) end);
          insert into t.rnd values (j, k, 'refund', 'ok');
        end if;
      elsif a < 0.76 then
        perform set_config('request.jwt.claim.sub', t.id('u_' || k)::text, false);
        perform public.cancel_subscription(g, 'test');
        insert into t.rnd values (j, k, 'cancel', 'ok');
      else
        -- time passes: 1 hour to 40 days
        perform t.age(g, make_interval(hours => 1 + floor(random() * 960)::int));
        insert into t.rnd values (j, k, 'time', 'ok');
      end if;
    exception when others then
      v_err := sqlerrm;
      if v_err like 'INVARIANT%' then raise; end if;
      -- Refused before payment (with a clear message) is allowed: record it.
      if v_err !~ '^XS[0-9]{3}' then raise exception 'step % (%): unexpected error: %', j, k, v_err; end if;
      insert into t.rnd values (j, k, 'refused', v_err);
    end;
    perform t.check_gym(g, 'step ' || j);
    n := n + 1;
  end loop;
  for i in 1..p_gyms loop perform t.check_gym(t.id('g_r' || floor(p_seed * 100)::int || '_' || i), 'final'); end loop;
  return n;
end $$;
grant execute on all functions in schema t to service_role, authenticated;
-- Rate limit (10 links an hour per gym) would refuse the random owner; the random test moves link times back.
update public.saas_billing_settings set test_payments_grant_access = true;
select t.eq(t.random_run(0.42, 30, 600), 600, 'random: 30 gyms, 600 steps, every rule held after every step');
select t.eq(t.random_run(0.77, 20, 400) >= 0, true, 'random: second seed, 20 gyms, 400 steps');
\o
select action, count(*) as steps, count(*) filter (where result = 'upgrade') as upgrades from t.rnd group by action order by 2 desc;
select left(result, 70) as refused_with, count(*) from t.rnd where action = 'refused' group by 1 order by 2 desc;
\echo 'ALL PAID-PERIOD TESTS PASSED'
