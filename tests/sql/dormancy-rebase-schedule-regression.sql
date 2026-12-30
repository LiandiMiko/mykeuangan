-- Synthetic CI only. No network, no deletion of auth users.
-- Audit 094 D1-sisa (migrasi 20261230140000): akun yang sudah lama tidak
-- aktif saat fitur dinyalakan menerima pengingat dulu, ditangguhkan
-- paling cepat 6 hari kemudian, lalu mengikuti jadwal hari 21/28
-- (pengingat), 29 (peringatan akhir), 30 (hapus paling cepat).
-- now() tetap selama transaksi, jadi waktu dimajukan dengan memundurkan
-- semua stempel milik akun (pg_temp.dormancy_shift).
-- Gagal di advance_dormancy versi dormancy_grace, lulus di versi baru.
begin;
create function pg_temp.dormancy_shift(u uuid,n int) returns void language sql as $$
 update auth.users set last_sign_in_at=last_sign_in_at-make_interval(days=>n) where id=u;
 update public.profiles set reminder_at=reminder_at-make_interval(days=>n),
   suspended_at=suspended_at-make_interval(days=>n),dormant_since=dormant_since-make_interval(days=>n),
   final_warning_at=final_warning_at-make_interval(days=>n) where id=u;
 update public.user_notifications set created_at=created_at-make_interval(days=>n) where user_id=u;
$$;
insert into auth.users(id,email,last_sign_in_at) values
 ('84000000-0000-0000-0000-000000000004','backlog@example.test',now()-interval '100 days'),
 ('84000000-0000-0000-0000-000000000005','normal@example.test',now()-interval '20 days'),
 ('84000000-0000-0000-0000-000000000006','late@example.test',null);
insert into public.profiles(id,email,status)
 select id,email,'active' from auth.users where email in ('backlog@example.test','normal@example.test','late@example.test')
 on conflict(id) do update set status='active';
update public.profiles set role='user',created_at=now()-interval '1000 days',last_activity_at=now()-interval '1000 days'
 where email in ('backlog@example.test','normal@example.test');
update public.profiles set role='user',created_at=now()-interval '30 days',last_activity_at=now()-interval '30 days'
 where email='late@example.test';

-- Akun hari ke-100: siklus penuh sampai eligible.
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

-- Akun normal yang ditangguhkan tepat di hari ke-20 tidak berubah jadwalnya.
do $$
declare u uuid:='84000000-0000-0000-0000-000000000005';
begin
 update public.profiles set reminder_day=14,reminder_at=now()-interval '6 days' where id=u;
 assert public.advance_dormancy(u,'suspend',20,false) is not null;
 assert exists(select 1 from public.profiles where id=u and status='suspended'
   and dormant_since=now()-interval '20 days' and reminder_day=14);
end $$;

-- Penangguhan terlambat di hari ke-30 juga dimulai dari hari ke-20:
-- tidak ada peringatan akhir di hari yang sama, pengingat hari ke-21 tetap terkirim.
do $$
declare u uuid:='84000000-0000-0000-0000-000000000006';
 today date:=(now() at time zone 'Asia/Jakarta')::date;
begin
 update public.profiles set reminder_day=14,reminder_at=now()-interval '16 days' where id=u;
 assert public.advance_dormancy(u,'suspend',30,false) is not null;
 assert exists(select 1 from public.profiles where id=u and reminder_day=14
   and (dormant_since at time zone 'Asia/Jakarta')::date=today-20);
 assert public.advance_dormancy(u,'warn',30,true) is null;
 assert public.advance_dormancy(u,'warn',20,true) is null;
 perform pg_temp.dormancy_shift(u,1);
 assert public.advance_dormancy(u,'remind',21,false) is not null;
end $$;
rollback;
