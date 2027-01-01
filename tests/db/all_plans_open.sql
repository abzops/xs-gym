-- The money tests written before "Starter only" (1 Jan 2027) buy and change every plan. They run with
-- all plans open, as sold then; test_starter_only.sql closes Growth and Pro again and tests that.
update public.saas_plans set can_buy = true;
