\o /dev/null
-- Housekeeping of 31 Dec (20261231090000_hardening). Runs after test_terms.sql (gymC, owner d1, manager d2).
-- 1. XS AI: counted per person and gym, per hour and day of the gym's own clock; over a limit nothing is counted.
-- private.xs_ai_take_at takes a set moment; public.xs_ai_take is the same at now().
create function t.take(p_user text, p_at text) returns jsonb language sql as $$
  select set_config('request.jwt.claim.sub', p_user, false);
  select private.xs_ai_take_at(t.id('gymC'), p_at::timestamptz);
$$;
create function t.takes(p_user text, p_at text, p_n int) returns text language sql as $$
  select string_agg(t.take(p_user, p_at) ->> 'ok', ',') from generate_series(1, p_n);
$$;
update public.gyms set timezone = 'Asia/Kolkata' where id = t.id('gymC');
update private.xs_ai_limits set person_per_hour = 3, person_per_day = 5, gym_per_hour = 4, gym_per_day = 100;
-- 00:10 India time (18:40 UTC the day before): the first hour of the day has a limit too
select t.eq(t.takes('00000000-0000-0000-0000-0000000000d1', '2027-01-05 00:10+05:30', 4), 'true,true,true,false', 'xs ai: 00:10 stops after the hourly limit');
select t.eq(t.take('00000000-0000-0000-0000-0000000000d1', '2027-01-05 00:10+05:30') ->> 'scope', 'person', 'xs ai: the person''s limit is named');
select t.eq(t.take('00000000-0000-0000-0000-0000000000d1', '2027-01-05 00:10+05:30') ->> 'period', 'hour', 'xs ai: per hour');
select t.eq((t.take('00000000-0000-0000-0000-0000000000d1', '2027-01-05 00:10+05:30') ->> 'retry_at')::timestamptz, '2027-01-05 01:00+05:30'::timestamptz, 'xs ai: opens again at 01:00 India time');
select t.eq(t.take('00000000-0000-0000-0000-0000000000d2', '2027-01-05 00:10+05:30') ->> 'ok', 'true', 'xs ai: another person in the gym can still ask');
select t.eq(t.take('00000000-0000-0000-0000-0000000000d2', '2027-01-05 00:10+05:30') ->> 'scope', 'gym', 'xs ai: then the gym''s hourly limit stops everybody');
select t.eq((select sum(n)::int from private.xs_ai_use where gym_id = t.id('gymC')), 4, 'xs ai: refused requests are not counted');
-- 00:40: still the same India hour
select t.eq(t.take('00000000-0000-0000-0000-0000000000d2', '2027-01-05 00:40+05:30') ->> 'ok', 'false', 'xs ai: 00:40 is the same hour as 00:10');
-- 01:05: new hour, and the earlier hour counts toward the day (d1 has 3, the day limit is 5)
select t.eq(t.takes('00000000-0000-0000-0000-0000000000d1', '2027-01-05 01:05+05:30', 3), 'true,true,false', 'xs ai: new hour opens; the day counts the hours before');
select t.eq(t.take('00000000-0000-0000-0000-0000000000d1', '2027-01-05 01:05+05:30') ->> 'period', 'day', 'xs ai: per day');
select t.eq((t.take('00000000-0000-0000-0000-0000000000d1', '2027-01-05 01:05+05:30') ->> 'retry_at')::timestamptz, '2027-01-06 00:00+05:30'::timestamptz, 'xs ai: the day opens again at India midnight');
-- 23:50 the same day: still refused; 00:05 the next day: open again
select t.eq(t.take('00000000-0000-0000-0000-0000000000d1', '2027-01-05 23:50+05:30') ->> 'ok', 'false', 'xs ai: 23:50 is still the same day');
select t.eq(t.take('00000000-0000-0000-0000-0000000000d1', '2027-01-06 00:05+05:30') ->> 'ok', 'true', 'xs ai: 00:05 the next day starts again');
-- the public function counts at the present moment
update private.xs_ai_limits set person_per_hour = 40, person_per_day = 200, gym_per_hour = 120, gym_per_day = 600;
delete from private.xs_ai_use;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
select t.eq(public.xs_ai_take(t.id('gymC')) ->> 'ok', 'true', 'xs ai: counted now');
select t.fails($$select private.xs_ai_take_at(t.id('gymC'), now() - interval '1 day')$$, 'permission denied', 'xs ai: the set-clock function is not for the app');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d9', false);
select t.fails($$select public.xs_ai_take(t.id('gymC'))$$, 'XS403', 'xs ai: only staff of the gym');
select t.fails($$select * from private.xs_ai_use$$, 'permission denied', 'xs ai: counts are not readable');
select t.fails($$update private.xs_ai_limits set person_per_day = 100000$$, 'permission denied', 'xs ai: limits cannot be changed from the app');
reset role;
set role anon;
select t.fails($$select public.xs_ai_take(t.id('gymC'))$$, 'permission denied', 'xs ai: not without sign-in');
reset role;
select t.eq((select sum(n)::int from private.xs_ai_use where gym_id = t.id('gymC')), 1, 'xs ai: refused calls did not count');
delete from private.xs_ai_use;

-- 2. Staff by email: the account's email must be confirmed.
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-0000000000e9', 'new.e@test.local', null);
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
select t.fails($$select public.save_staff(t.id('gymC'), 'new.e@test.local', 'reception')$$, 'XS404: no account uses that email', 'staff: unconfirmed email gets the same answer as an unknown one');
select t.fails($$select public.save_staff(t.id('gymC'), 'nobody.e@test.local', 'reception')$$, 'XS404: no account uses that email', 'staff: unknown email');
reset role;
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-0000000000e9';
set role authenticated;
select t.eq((public.save_staff(t.id('gymC'), 'new.e@test.local', 'reception')).role, 'reception', 'staff: confirmed email added');
reset role;

-- 3. Billing tables: no direct changes by the app's roles; reads keep their row rules.
-- (Supabase opens new tables to the API roles; the test copy does not, so that is done here first.)
do $$ declare t text; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and (c.relname like 'saas\_%' or c.relname = 'platform_admins')
  loop execute format('grant select, insert, update, delete, truncate on public.%I to anon, authenticated', t); end loop; end $$;
select t.eq(has_table_privilege('authenticated', 'public.saas_payments', 'INSERT'), true, 'billing: (test copy opened like Supabase)');
select t.eq(has_table_privilege('anon', 'public.platform_admins', 'INSERT'), true, 'platform admins: (test copy opened like Supabase)');
select t.eq(private.close_billing_writes() >= 22, true, 'billing: every billing table and platform admins closed');
select t.eq((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['anon', 'authenticated']) r(role),
  unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p(priv)
  where n.nspname = 'public' and c.relkind = 'r' and (c.relname like 'saas\_%' or c.relname = 'platform_admins') and has_table_privilege(r.role, c.oid, p.priv)), 0,
  'billing and platform admins: no insert, update, delete or truncate for anon or authenticated');
select t.eq(has_table_privilege('authenticated', 'public.saas_payments', 'SELECT'), true, 'billing: reads still allowed (row rules decide)');
\o
select 'HARDENING TESTS PASSED' as result;
