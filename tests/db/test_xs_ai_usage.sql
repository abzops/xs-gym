-- XS AI usage counter (20261223090000_xs_ai_usage). Runs after test_core.sql.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select public.record_xs_ai_use(t.id('gymA'), 'rules');
select public.record_xs_ai_use(t.id('gymA'), 'rules');
select public.record_xs_ai_use(t.id('gymA'), 'ai', 2);
select t.eq((select rule_answers || '/' || ai_answers || '/' || model_calls from public.xs_ai_usage where gym_id = t.id('gymA')), '2/1/2', 'xs-ai usage: rules and AI counted apart');
select t.eq((select month from public.xs_ai_usage where gym_id = t.id('gymA')) = date_trunc('month', now() at time zone 'Asia/Kolkata')::date, true, 'xs-ai usage: one row per gym per month');
select public.record_xs_ai_use(t.id('gymA'), 'ai', 500);
select t.eq((select model_calls from public.xs_ai_usage where gym_id = t.id('gymA')), 12, 'xs-ai usage: model calls per answer capped');
select t.fails($$select public.record_xs_ai_use(t.id('gymA'), 'free')$$, 'XS400', 'xs-ai usage: unknown kind refused');
select t.fails($$insert into public.xs_ai_usage (gym_id, month) values (t.id('gymA'), '2027-01-01')$$, 'permission denied', 'xs-ai usage: no direct writes');
-- Another gym's owner can neither count for gym A nor see its usage.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
select t.fails($$select public.record_xs_ai_use(t.id('gymA'), 'ai')$$, 'XS403', 'xs-ai usage: only staff of the gym can count');
select t.eq((select count(*)::int from public.xs_ai_usage where gym_id = t.id('gymA')), 0, 'xs-ai usage: other gyms cannot read it');
reset role;
