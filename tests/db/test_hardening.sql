\o /dev/null
-- Housekeeping of 31 Dec (20261231090000_hardening). Runs after test_terms.sql (gymC, owner d1, manager d2).
-- 1. XS AI: counted per person and gym, per hour and day; over a limit nothing is counted.
update private.xs_ai_limits set person_per_hour = 3, person_per_day = 5, gym_per_hour = 4, gym_per_day = 100;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
select t.eq((select string_agg((public.xs_ai_take(t.id('gymC')) ->> 'ok'), ',') from generate_series(1, 4)), 'true,true,true,false', 'xs ai: person stops after the hourly limit');
select t.eq(public.xs_ai_take(t.id('gymC')) ->> 'scope', 'person', 'xs ai: the person''s limit is named');
select t.eq(public.xs_ai_take(t.id('gymC')) ->> 'period', 'hour', 'xs ai: per hour');
select t.eq((public.xs_ai_take(t.id('gymC')) ->> 'retry_at')::timestamptz, date_trunc('hour', now()) + interval '1 hour', 'xs ai: opens again at the next hour');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d2', false);
select t.eq(public.xs_ai_take(t.id('gymC')) ->> 'ok', 'true', 'xs ai: another person in the gym can still ask');
select t.eq(public.xs_ai_take(t.id('gymC')) ->> 'scope', 'gym', 'xs ai: then the gym''s hourly limit stops everybody');
reset role;
select t.eq((select sum(n)::int from private.xs_ai_use where gym_id = t.id('gymC')), 4, 'xs ai: refused requests are not counted');
-- daily limit: earlier hours today count toward the day
update private.xs_ai_use set hour = hour - interval '1 hour'
 where gym_id = t.id('gymC') and (now() at time zone 'Asia/Kolkata')::time >= '01:00';
update private.xs_ai_limits set person_per_hour = 100, gym_per_hour = 100, person_per_day = 3;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
select t.eq(public.xs_ai_take(t.id('gymC')) ->> 'period', 'day', 'xs ai: per day');
select t.eq(public.xs_ai_take(t.id('gymC')) ->> 'retry_at' is not null, true, 'xs ai: says when the day opens again');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d9', false);
select t.fails($$select public.xs_ai_take(t.id('gymC'))$$, 'XS403', 'xs ai: only staff of the gym');
select t.fails($$select * from private.xs_ai_use$$, 'permission denied', 'xs ai: counts are not readable');
reset role;
set role anon;
select t.fails($$select public.xs_ai_take(t.id('gymC'))$$, 'permission denied', 'xs ai: not without sign-in');
reset role;
update private.xs_ai_limits set person_per_hour = 40, person_per_day = 200, gym_per_hour = 120, gym_per_day = 600;
delete from private.xs_ai_use;

-- 2. Staff by email: the account's email must be confirmed.
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-0000000000e9', 'new.e@test.local', null);
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
select t.fails($$select public.save_staff(t.id('gymC'), 'new.e@test.local', 'reception')$$, 'XS422: that account has not confirmed', 'staff: unconfirmed email refused');
reset role;
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-0000000000e9';
set role authenticated;
select t.eq((public.save_staff(t.id('gymC'), 'new.e@test.local', 'reception')).role, 'reception', 'staff: confirmed email added');
reset role;

-- 3. Billing tables: no direct changes by the app's roles; reads keep their row rules.
-- (Supabase opens new tables to the API roles; the test copy does not, so that is done here first.)
do $$ declare t text; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'saas\_%'
  loop execute format('grant select, insert, update, delete, truncate on public.%I to anon, authenticated', t); end loop; end $$;
select t.eq(has_table_privilege('authenticated', 'public.saas_payments', 'INSERT'), true, 'billing: (test copy opened like Supabase)');
select t.eq(private.close_billing_writes() >= 21, true, 'billing: every billing table closed');
select t.eq((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['anon', 'authenticated']) r(role),
  unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p(priv)
  where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'saas\_%' and has_table_privilege(r.role, c.oid, p.priv)), 0,
  'billing: no insert, update, delete or truncate for anon or authenticated');
select t.eq(has_table_privilege('authenticated', 'public.saas_payments', 'SELECT'), true, 'billing: reads still allowed (row rules decide)');
\o
select 'HARDENING TESTS PASSED' as result;
