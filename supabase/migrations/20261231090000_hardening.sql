-- Housekeeping, 31 Dec 2026 (undo: supabase/rollback/20261231090000_hardening.down.sql).
--  1. XS AI use is counted per person and per gym, per hour and per day; over a limit, XS AI says so.
--  2. Adding staff by email needs an account whose email is confirmed.
--  3. Billing tables and the platform admin list are changed only through the database's own functions.

-- 1. XS AI use ------------------------------------------------------------------------------------
create table private.xs_ai_limits (
  id               boolean primary key default true check (id),
  person_per_hour  int not null default 40  check (person_per_hour > 0),
  person_per_day   int not null default 200 check (person_per_day > 0),
  gym_per_hour     int not null default 120 check (gym_per_hour > 0),
  gym_per_day      int not null default 600 check (gym_per_day > 0)
);
insert into private.xs_ai_limits default values;

-- One row per person, gym and clock hour of the gym's own time zone (so the day and its
-- first hour start at the gym's midnight, not in the middle of a UTC hour).
create table private.xs_ai_use (
  gym_id  uuid not null references public.gyms (id) on delete cascade,
  user_id uuid not null,
  hour    timestamp not null,   -- start of the hour, gym's local time
  n       int not null default 0,
  primary key (gym_id, user_id, hour)
);
create index xs_ai_use_gym_hour on private.xs_ai_use (gym_id, hour);

-- Takes one XS AI request for the signed-in person in this gym at the given moment. Over a limit it
-- takes nothing and says which limit and when it opens again: {ok, scope: person|gym, period: hour|day, limit, retry_at}.
create function private.xs_ai_take_at(p_gym uuid, p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_lim   private.xs_ai_limits;
  v_tz    text;
  v_local timestamp;
  v_hour  timestamp;
  v_day   timestamp;
  v_ph int; v_pd int; v_gh int; v_gd int;
  v_over  jsonb;
begin
  if v_uid is null then
    raise exception 'XS401: sign in required' using errcode = '42501';
  end if;
  select g.timezone into v_tz from public.gyms g
    join public.gym_staff s on s.gym_id = g.id and s.user_id = v_uid and s.status = 'active'
   where g.id = p_gym;
  if v_tz is null then
    raise exception 'XS403: you are not staff in this gym' using errcode = '42501';
  end if;
  -- one request at a time per gym, so two at once cannot both pass the last free place
  perform pg_advisory_xact_lock(hashtextextended('xs_ai_take:' || p_gym::text, 0));
  select * into v_lim from private.xs_ai_limits where id;
  v_local := p_now at time zone v_tz;
  v_hour := date_trunc('hour', v_local);
  v_day := date_trunc('day', v_local);

  select coalesce(sum(n) filter (where user_id = v_uid and hour = v_hour), 0),
         coalesce(sum(n) filter (where user_id = v_uid), 0),
         coalesce(sum(n) filter (where hour = v_hour), 0),
         coalesce(sum(n), 0)
    into v_ph, v_pd, v_gh, v_gd
    from private.xs_ai_use where gym_id = p_gym and hour >= v_day and hour < v_day + interval '1 day';

  v_over := case
    when v_pd >= v_lim.person_per_day then jsonb_build_object('scope', 'person', 'period', 'day', 'limit', v_lim.person_per_day, 'retry_at', (v_day + interval '1 day') at time zone v_tz)
    when v_gd >= v_lim.gym_per_day then jsonb_build_object('scope', 'gym', 'period', 'day', 'limit', v_lim.gym_per_day, 'retry_at', (v_day + interval '1 day') at time zone v_tz)
    when v_ph >= v_lim.person_per_hour then jsonb_build_object('scope', 'person', 'period', 'hour', 'limit', v_lim.person_per_hour, 'retry_at', (v_hour + interval '1 hour') at time zone v_tz)
    when v_gh >= v_lim.gym_per_hour then jsonb_build_object('scope', 'gym', 'period', 'hour', 'limit', v_lim.gym_per_hour, 'retry_at', (v_hour + interval '1 hour') at time zone v_tz)
  end;
  if v_over is not null then
    return jsonb_build_object('ok', false) || v_over;
  end if;

  insert into private.xs_ai_use (gym_id, user_id, hour, n) values (p_gym, v_uid, v_hour, 1)
  on conflict (gym_id, user_id, hour) do update set n = private.xs_ai_use.n + 1;
  delete from private.xs_ai_use where gym_id = p_gym and hour < v_day - interval '2 days';
  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function private.xs_ai_take_at(uuid, timestamptz) from public, anon, authenticated;

create function public.xs_ai_take(p_gym uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.xs_ai_take_at(p_gym, now());
$$;
revoke execute on function public.xs_ai_take(uuid) from public, anon;
grant execute on function public.xs_ai_take(uuid) to authenticated;

-- 2. Staff by email: confirmed accounts only -----------------------------------------------------
create or replace function public.save_staff(p_gym uuid, p_email text, p_role text, p_status text default 'active')
returns public.gym_staff language plpgsql security definer set search_path = '' as $$
declare
  v_user  auth.users;
  v_staff public.gym_staff;
begin
  perform private.require(p_gym, 'staff.manage');
  if p_role not in ('manager', 'reception', 'trainer') then
    raise exception 'XS422: role must be manager, reception or trainer' using errcode = '22023';
  end if;
  select * into v_user from auth.users where lower(email) = lower(btrim(p_email));
  -- (an account whose email is not confirmed gets the same answer as no account)
  if v_user.id is null or v_user.email_confirmed_at is null then
    raise exception 'XS404: no account uses that email. Ask them to sign up first, then add them.'
      using errcode = 'P0002';
  end if;
  if v_user.id = auth.uid() then
    raise exception 'XS422: you cannot change your own role' using errcode = '22023';
  end if;
  if exists (select 1 from public.gym_staff where gym_id = p_gym and user_id = v_user.id and role = 'owner') then
    raise exception 'XS403: the owner''s access cannot be changed here' using errcode = '42501';
  end if;

  insert into public.gym_staff (gym_id, user_id, role, status, email, display_name, created_by)
  values (p_gym, v_user.id, p_role, p_status, v_user.email,
          coalesce(v_user.raw_user_meta_data ->> 'display_name', split_part(v_user.email, '@', 1)), auth.uid())
  on conflict (gym_id, user_id) do update set role = excluded.role, status = excluded.status
  returning * into v_staff;

  perform private.audit(p_gym, 'staff.saved', 'gym_staff', v_staff.id,
    jsonb_build_object('email', v_staff.email, 'role', v_staff.role, 'status', v_staff.status));
  return v_staff;
end;
$$;

-- 3. Billing tables and platform admins: reads stay as they are; changes only through functions ---------------------
-- (a function, so a billing table added later can be closed the same way)
create function private.close_billing_writes()
returns int language plpgsql security definer set search_path = '' as $$
declare t text; v_n int := 0;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and (c.relname like 'saas\_%' or c.relname = 'platform_admins')
  loop
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function private.close_billing_writes() from public, anon, authenticated;
do $$ begin perform private.close_billing_writes(); end $$;
