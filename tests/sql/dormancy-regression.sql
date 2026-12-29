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
do $$
declare u uuid:='84000000-0000-0000-0000-000000000001';
begin
 if has_function_privilege('authenticated','public.decide_unsuspend_request(uuid,uuid,uuid,boolean,text)','execute')
 or has_function_privilege('anon','public.request_unsuspend(text)','execute')
 or has_function_privilege('authenticated','public.advance_dormancy(uuid,text,int,boolean)','execute')
 or has_table_privilege('authenticated','public.unsuspend_requests','INSERT,UPDATE,DELETE') then raise exception 'unexpected grants'; end if;
 assert public.advance_dormancy(u,'delete',30,false) is null;
 assert public.advance_dormancy(u,'suspend',30,false) is null;
 assert public.advance_dormancy(u,'remind',30,true) is not null;
 assert public.advance_dormancy(u,'remind',30,false) is not null;
 assert public.advance_dormancy(u,'remind',30,false) is null;
 update public.profiles set reminder_at=now()-interval '16 days',reminder_day=14 where id=u;
 assert public.advance_dormancy(u,'suspend',30,false) is not null;
 -- D1: suspend terlambat memulai jadwal dari hari ke-20, bukan hari ke-30.
 assert exists(select 1 from public.profiles where id=u and reminder_day=14
   and (dormant_since at time zone 'Asia/Jakarta')::date=(now() at time zone 'Asia/Jakarta')::date-20);
 assert public.advance_dormancy(u,'warn',30,false) is null;
 -- Simulasi 10 hari berlalu sesudah suspend.
 update public.profiles set suspended_at=now()-interval '10 days',dormant_since=dormant_since-interval '10 days' where id=u;
 update auth.users set last_sign_in_at=now() where id=u;
 assert public.advance_dormancy(u,'warn',30,false) is not null;
 assert public.advance_dormancy(u,'warn',30,false) is null;
 assert public.advance_dormancy(u,'delete',30,false) is null;
 update public.profiles set final_warning_at=now()-interval '1 day' where id=u;
 assert public.advance_dormancy(u,'delete',30,false) is null;
 update public.user_notifications set created_at=now()-interval '1 day' where user_id=u and type='deletion_warning';
 assert public.advance_dormancy(u,'delete',30,true)='eligible';
end $$;

set local role authenticated;
set local request.jwt.claim.sub='84000000-0000-0000-0000-000000000001';
select public.touch_own_activity();
select public.request_unsuspend('test');
do $$ begin
 assert (public.own_dormancy()->>'status')='pending';
 begin perform public.request_unsuspend('duplicate'); raise exception 'duplicate admitted';
 exception when unique_violation then null; end;
end $$;
set local request.jwt.claim.sub='84000000-0000-0000-0000-000000000002';
do $$ begin assert not exists(select 1 from public.unsuspend_requests); end $$;
set local request.jwt.claim.sub='84000000-0000-0000-0000-000000000003';
do $$ begin assert exists(select 1 from public.get_admin_user_activity() where request_id is not null); end $$;
reset role;
set local request.jwt.claim.role='service_role';
do $$
declare u uuid:='84000000-0000-0000-0000-000000000001'; a uuid:='84000000-0000-0000-0000-000000000003';
begin
 assert public.advance_dormancy(u,'delete',30,false) is null;
 perform public.decide_unsuspend_request(u,(select id from public.unsuspend_requests where user_id=u),a,false,'review');
 perform set_config('request.jwt.claim.sub',u::text,true);
 begin perform public.request_unsuspend('early');
 exception when raise_exception then if sqlerrm<>'Wait 24 hours' then raise; end if; end;
 assert not exists(select 1 from public.unsuspend_requests where user_id=u and status='pending');
 update public.unsuspend_requests set decided_at=now()-interval '25 hours' where user_id=u;
 perform public.decide_unsuspend_request(u,public.request_unsuspend('retry'),a,true,'ok');
 assert exists(select 1 from public.profiles where id=u and status='active' and last_activity_at=now() and dormant_since is null and final_warning_at is null);
 assert public.advance_dormancy(u,'delete',30,false) is null;
 update public.profiles set status='suspended' where id=u;
 assert exists(select 1 from public.profiles where id=u and suspend_reason='manual');
 assert public.advance_dormancy(u,'delete',30,false) is null;
end $$;
-- Absolute cap is independent of the latest request time.
do $$
declare u uuid:='84000000-0000-0000-0000-000000000002';
begin
 update public.profiles set status='suspended',suspend_reason='dormant_auto',dormant_since=now()-interval '37 days' where id=u;
 update public.profiles set suspended_at=now()-interval '17 days',final_warning_at=now()-interval '8 days' where id=u;
 insert into public.user_notifications(user_id,type,title,body,created_at) values(u,'deletion_warning','test','test',now()-interval '8 days');
 insert into public.unsuspend_requests(user_id) values(u);
 assert public.advance_dormancy(u,'delete',37,false)='claimed';
 assert public.advance_dormancy(u,'delete',37,false) is null;
 begin
   update public.profiles set status='active' where id=u;
   raise exception 'claim was not locked';
 exception when raise_exception then if sqlerrm<>'Deletion in progress' then raise; end if; end;
end $$;

-- D1 (migrasi 20261229200000): akun yang sudah 100 hari tidak aktif saat
-- fitur dinyalakan. Pengingat dulu, suspend paling cepat 6 hari kemudian,
-- lalu jadwal hari 21/28 (pengingat), 29 (peringatan), 30 (hapus paling
-- cepat). Waktu dimajukan dengan memundurkan semua stempel akun sehari.
create function pg_temp.dormancy_shift(u uuid,n int) returns void language sql as $$
 update auth.users set last_sign_in_at=last_sign_in_at-make_interval(days=>n) where id=u;
 update public.profiles set reminder_at=reminder_at-make_interval(days=>n),
   suspended_at=suspended_at-make_interval(days=>n),dormant_since=dormant_since-make_interval(days=>n),
   final_warning_at=final_warning_at-make_interval(days=>n) where id=u;
 update public.user_notifications set created_at=created_at-make_interval(days=>n) where user_id=u;
$$;
insert into auth.users(id,email,last_sign_in_at) values
 ('84000000-0000-0000-0000-000000000004','backlog@example.test',now()-interval '100 days'),
 ('84000000-0000-0000-0000-000000000005','normal@example.test',now()-interval '20 days');
insert into public.profiles(id,email,status)
 select id,email,'active' from auth.users where email in ('backlog@example.test','normal@example.test')
 on conflict(id) do update set status='active';
update public.profiles set role='user',created_at=now()-interval '1000 days',last_activity_at=now()-interval '1000 days'
 where email in ('backlog@example.test','normal@example.test');
do $$
declare u uuid:='84000000-0000-0000-0000-000000000004'; k int;
 today date:=(now() at time zone 'Asia/Jakarta')::date;
begin
 assert public.advance_dormancy(u,'suspend',100,true) is null;
 assert public.advance_dormancy(u,'remind',100,false) is not null;
 for k in 1..5 loop
   perform pg_temp.dormancy_shift(u,1);
   assert public.advance_dormancy(u,'suspend',100+k,true) is null;
   assert public.advance_dormancy(u,'remind',100+k,true) is null;
 end loop;
 perform pg_temp.dormancy_shift(u,1);
 assert public.advance_dormancy(u,'suspend',106,false) is not null;
 assert exists(select 1 from public.profiles where id=u and status='suspended' and suspend_reason='dormant_auto'
   and (dormant_since at time zone 'Asia/Jakarta')::date=today-20 and reminder_day=20);
 assert public.advance_dormancy(u,'remind',20,true) is null;
 assert public.advance_dormancy(u,'warn',20,true) is null;
 assert public.advance_dormancy(u,'delete',20,true) is null;
 perform pg_temp.dormancy_shift(u,1);
 assert public.advance_dormancy(u,'remind',21,false) is not null;
 for k in 22..27 loop
   perform pg_temp.dormancy_shift(u,1);
   assert public.advance_dormancy(u,'remind',k,true) is null;
   assert public.advance_dormancy(u,'warn',k,true) is null;
   assert public.advance_dormancy(u,'delete',k,true) is null;
 end loop;
 perform pg_temp.dormancy_shift(u,1);
 assert public.advance_dormancy(u,'remind',28,false) is not null;
 perform pg_temp.dormancy_shift(u,1);
 assert public.advance_dormancy(u,'warn',29,false) is not null;
 assert public.advance_dormancy(u,'delete',29,true) is null;
 perform pg_temp.dormancy_shift(u,1);
 assert public.advance_dormancy(u,'delete',30,true)='eligible';
 assert (select count(*) from public.user_notifications where user_id=u and type='dormant_reminder')=3;
 assert (select count(*) from public.user_notifications where user_id=u and type='account_suspended')=1;
 assert (select count(*) from public.user_notifications where user_id=u and type='deletion_warning')=1;
end $$;
-- Akun normal yang di-suspend tepat di hari ke-20 tidak berubah jadwalnya.
do $$
declare u uuid:='84000000-0000-0000-0000-000000000005';
begin
 update public.profiles set reminder_day=14,reminder_at=now()-interval '6 days' where id=u;
 assert public.advance_dormancy(u,'suspend',20,false) is not null;
 assert exists(select 1 from public.profiles where id=u and status='suspended'
   and dormant_since=now()-interval '20 days' and reminder_day=14);
end $$;
rollback;
