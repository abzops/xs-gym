-- Rollback for 20261223120000_terms_acceptance.sql. Acceptance records are removed:
-- export saas_terms_acceptances first if any real payment was made under them.
alter table public.saas_payments drop column if exists terms_acceptance_id;
drop function if exists public.accept_saas_terms(uuid, text);
drop table if exists public.saas_terms_acceptances;
alter table public.saas_billing_settings alter column gst_status set default 'unconfirmed';
alter table public.saas_billing_settings alter column legal_name set default 'Xelorsoft';
