-- The free trial is 30 days for new gyms (Abhinand, 26 Dec 2026; it was 14).
-- New sign-ups only: this changes the setting, and no gym's own end date.
alter table public.saas_billing_settings alter column default_trial_days set default 30;
alter table public.saas_plan_versions alter column trial_days set default 30;
update public.saas_billing_settings set default_trial_days = 30 where id;
update public.saas_plan_versions set trial_days = 30 where plan_id in ('starter', 'growth', 'pro') and trial_days = 14;
