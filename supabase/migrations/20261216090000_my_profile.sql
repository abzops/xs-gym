-- One small portrait per gym login. No public URLs or access to other people's photos.
create table private.profile_photos (
  staff_id uuid primary key references public.gym_staff(id) on delete cascade,
  jpeg bytea not null check (octet_length(jpeg) between 100 and 98304
    and substring(jpeg from 1 for 3) = decode('ffd8ff','hex')
    and right(encode(jpeg,'hex'),4) = 'ffd9')
);
alter table private.profile_photos enable row level security;
revoke all on private.profile_photos from public, anon, authenticated;

create function public.my_profile(p_gym uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', s.display_name, 'login', coalesce(s.username,s.email),
    'photo', replace(encode(f.jpeg,'base64'), chr(10), ''),
    'months', (select p.months from public.saas_payments p where p.gym_id=s.gym_id
      and p.status='paid' and p.period_start <= now() and p.period_end > now()
      order by p.period_start desc limit 1))
  from public.gym_staff s left join private.profile_photos f on f.staff_id=s.id
  where s.user_id=auth.uid() and s.gym_id=p_gym and s.status='active'
$$;

-- NULL leaves the photo untouched. Empty string removes it.
create function public.save_my_profile(p_gym uuid, p_name text, p_photo text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  perform private.require(p_gym,'staff.read');
  update public.gym_staff set display_name=private.staff_name_check(p_name)
    where user_id=auth.uid() and gym_id=p_gym and status='active' returning id into strict sid;
  if p_photo='' then
    delete from private.profile_photos where staff_id=sid;
  elsif p_photo is not null then
    if length(p_photo)>131072 then raise exception 'XS422: photo too large'; end if;
    insert into private.profile_photos(staff_id,jpeg) values(sid,decode(p_photo,'base64'))
      on conflict(staff_id) do update set jpeg=excluded.jpeg;
  end if;
  perform private.audit(p_gym,'profile.updated','gym_staff',sid,
    jsonb_build_object('photo_changed',p_photo is not null));
  return public.my_profile(p_gym);
end;
$$;
revoke all on function public.my_profile(uuid), public.save_my_profile(uuid,text,text) from public, anon;
grant execute on function public.my_profile(uuid), public.save_my_profile(uuid,text,text) to authenticated;
