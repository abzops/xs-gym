-- Terms acceptance before payment, and receipt settings (20261223120000_terms_acceptance). Runs after test_billing.sql.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
insert into t.ids select 'acc1', public.accept_saas_terms(t.id('gymC'), '2026-12-23-draft-v2');
reset role;
select t.eq((select user_id::text || '/' || version from public.saas_terms_acceptances where id = t.id('acc1')),
  '00000000-0000-0000-0000-0000000000d1/2026-12-23-draft-v2', 'terms: who accepted which version');
select t.eq((select accepted_at > now() - interval '1 minute' from public.saas_terms_acceptances where id = t.id('acc1')), true, 'terms: when it was accepted');
select t.eq((select count(*)::int from public.audit_logs where gym_id = t.id('gymC') and action = 'billing.terms_accepted'), 1, 'terms: acceptance audited');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d2', false);
select t.fails($$select public.accept_saas_terms(t.id('gymC'), '2026-12-23-draft-v2')$$, 'XS403', 'terms: only the owner accepts for the gym');
select t.fails($$insert into public.saas_terms_acceptances (gym_id, user_id, version) values (t.id('gymC'), auth.uid(), 'x')$$, 'permission denied', 'terms: no direct writes');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
select t.fails($$select public.accept_saas_terms(t.id('gymC'), '')$$, 'XS422', 'terms: version required');
reset role;
-- (earlier tests change the settings row, so the defaults are checked)
select t.eq((select string_agg(column_default, ' / ' order by column_name) from information_schema.columns
  where table_schema = 'public' and table_name = 'saas_billing_settings' and column_name in ('gst_status', 'legal_name')),
  '''not_registered''::text / ''Abhinand, trading as Xelorsoft''::text', 'receipts: not registered under GST, trading name');

