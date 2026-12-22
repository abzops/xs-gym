-- XS AI usage per gym per month (XS AI engine, 22 Dec 2026).
--
-- Every XS AI answer is counted here by the xs-ai function, split into
--   rule_answers  fixed command rules (no AI cost)
--   ai_answers    the AI model was used
--   model_calls   AI model requests behind those answers (cost driver)
-- so AI cost per gym is known. Counting never limits anything: plan limits are
-- not part of this migration.
--
-- Rollback: supabase/rollback/20261223090000_xs_ai_usage.down.sql

create table public.xs_ai_usage (
  gym_id        uuid not null references public.gyms (id) on delete cascade,
  month         date not null check (month = date_trunc('month', month)::date),
  rule_answers  int  not null default 0 check (rule_answers >= 0),
  ai_answers    int  not null default 0 check (ai_answers >= 0),
  model_calls   int  not null default 0 check (model_calls >= 0),
  updated_at    timestamptz not null default now(),
  primary key (gym_id, month)
);
comment on table public.xs_ai_usage is 'XS AI answers per gym per month: fixed rules (free) vs AI model (paid).';

alter table public.xs_ai_usage enable row level security;
-- Staff of the gym and Xelorsoft admins can read; nobody writes directly.
create policy xs_ai_usage_read on public.xs_ai_usage for select to authenticated
  using (private.is_staff(gym_id) or private.platform_role() is not null);
revoke insert, update, delete on public.xs_ai_usage from anon, authenticated;
grant select on public.xs_ai_usage to authenticated;

-- Called by the xs-ai function with the signed-in person's token. Only active
-- staff of the gym can count, only for that gym, at most a few model calls each.
create function public.record_xs_ai_use(p_gym uuid, p_kind text, p_model_calls int default 0)
returns void language plpgsql security definer set search_path = '' as $$
declare v_month date := (date_trunc('month', now() at time zone 'Asia/Kolkata'))::date;
begin
  if auth.uid() is null then raise exception 'XS401: sign in required' using errcode = '42501'; end if;
  if not private.is_staff(p_gym) then raise exception 'XS403: you are not staff in this gym' using errcode = '42501'; end if;
  if p_kind not in ('rules', 'ai') then raise exception 'XS400: kind must be rules or ai' using errcode = '22023'; end if;
  insert into public.xs_ai_usage as u (gym_id, month, rule_answers, ai_answers, model_calls)
  values (p_gym, v_month, (p_kind = 'rules')::int, (p_kind = 'ai')::int, greatest(0, least(coalesce(p_model_calls, 0), 10)))
  on conflict (gym_id, month) do update set
    rule_answers = u.rule_answers + excluded.rule_answers,
    ai_answers   = u.ai_answers + excluded.ai_answers,
    model_calls  = u.model_calls + excluded.model_calls,
    updated_at   = now();
end;
$$;
revoke all on function public.record_xs_ai_use(uuid, text, int) from public, anon;
grant execute on function public.record_xs_ai_use(uuid, text, int) to authenticated;
