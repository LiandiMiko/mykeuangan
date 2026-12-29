-- Synthetic CI only. No network, no deletion of auth users.
begin;
insert into auth.users(id,email) values
 ('84000000-0000-0000-0000-000000000001','sleep@example.test'),
 ('84000000-0000-0000-0000-000000000002','other@example.test'),
 ('84000000-0000-0000-0000-000000000003','review@example.test');
insert into public.profiles(id,email,status)
 select id,email,'active' from auth.users where email in ('sleep@example.test','other@example.test','review@example.test')
 on conflict(id) do update set status='active';
update public.profiles set role='admin' where email='review@example.test';
update public.profiles set role='user',created_at=now()-interval '30 days',last_activity_at=now()-interval '30 days'
 where email in ('sleep@example.test','other@example.test');
-- Hari ke-100: pengingat terlambat tidak boleh memicu suspend keesokan hari.

do $$
declare u uuid:='84000000-0000-0000-0000-000000000001';
begin
 update auth.users set last_sign_in_at=null where id=u;
 update public.profiles set created_at=now()-interval '100 days', last_activity_at=now()-interval '100 days' where id=u;
 assert public.advance_dormancy(u,'remind',100,false) is not null;
 for i in 1..5 loop
   update public.profiles set reminder_at=now()-i*interval '1 day',reminder_day=100-i where id=u;
   assert public.advance_dormancy(u,'suspend',100,false) is null;
 end loop;
 update public.profiles set reminder_at=now()-interval '1 day',reminder_day=7 where id=u;
 assert public.advance_dormancy(u,'suspend',100,true) is null;
 update public.profiles set reminder_at=now()-interval '6 days',reminder_day=99 where id=u;
 assert public.advance_dormancy(u,'suspend',100,true) is null;
 update public.profiles set reminder_at=now()-interval '6 days',reminder_day=94 where id=u;
 assert public.advance_dormancy(u,'suspend',100,true) is not null;
 assert public.advance_dormancy(u,'suspend',100,false) is not null;
end $$;
rollback;
