-- Undo 20261226120000_trial_30_days: new gyms get 14 days again. Trials already given keep their dates.
alter table public.saas_billing_settings alter column default_trial_days set default 14;
alter table public.saas_plan_versions alter column trial_days set default 14;
update public.saas_billing_settings set default_trial_days = 14 where id;
update public.saas_plan_versions set trial_days = 14 where plan_id in ('starter', 'growth', 'pro') and trial_days = 30;
