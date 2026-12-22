-- Rollback for 20261223090000_xs_ai_usage.sql. Removes the XS AI usage counter.
-- The xs-ai function keeps working without it (counting errors are only logged).
drop function if exists public.record_xs_ai_use(uuid, text, int);
drop table if exists public.xs_ai_usage;
