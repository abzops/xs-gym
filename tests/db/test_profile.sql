-- Runs after test_billing.sql on the isolated database.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',false);
select t.eq(public.save_my_profile(t.id('gymC'),'Demo Owner',encode(decode('ffd8ff'||repeat('00',100)||'ffd9','hex'),'base64'))->>'name','Demo Owner','profile: own name');
select t.eq(public.my_profile(t.id('gymC'))->>'months','12','profile: active period');
select t.eq(public.my_profile(t.id('gymC'))->>'photo' is not null,true,'profile: saved');
select t.fails($$select public.save_my_profile(t.id('gymC'),'Bad Image','YWJj')$$,'check constraint','profile: malformed photo');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d2',false);
select t.eq(public.my_profile(t.id('gymC'))->>'photo' is null,true,'profile: photo private');
select t.fails($$select * from private.profile_photos$$,'permission denied','profile: no direct access');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',false);
select t.eq(public.save_my_profile(t.id('gymC'),'Demo Owner','')->>'photo' is null,true,'profile: removed');
reset role;
