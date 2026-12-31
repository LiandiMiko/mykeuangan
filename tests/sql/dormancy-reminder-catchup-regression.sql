-- Synthetic CI only. No network, no deletion of auth users.
-- Q-26: pengingat 14/21/28 menyusul bila hari tepatnya terlewat, satu per
-- panggilan, tanpa dobel, dan penangguhan tidak pernah lebih cepat.
-- now() tetap selama transaksi, jadi waktu dimajukan dengan memundurkan
-- semua stempel milik akun (pg_temp.catchup_shift, pola
-- dormancy-rebase-schedule-regression.sql).
-- Gagal di advance_dormancy 20261230140000, lulus di kandidat Q-26.
begin;
create function pg_temp.catchup_shift(u uuid,n int) returns void language sql as $$
 update auth.users set last_sign_in_at=last_sign_in_at-make_interval(days=>n) where id=u;
 update public.profiles set reminder_at=reminder_at-make_interval(days=>n),
   suspended_at=suspended_at-make_interval(days=>n),dormant_since=dormant_since-make_interval(days=>n),
   final_warning_at=final_warning_at-make_interval(days=>n) where id=u;
 update public.user_notifications set created_at=created_at-make_interval(days=>n) where user_id=u;
$$;
insert into auth.users(id,email,last_sign_in_at) values
 ('84000000-0000-0000-0000-000000000010','miss14@example.test',now()-interval '15 days'),
 ('84000000-0000-0000-0000-000000000011','miss21@example.test',now()-interval '20 days'),
 ('84000000-0000-0000-0000-000000000012','miss2128@example.test',now()-interval '20 days'),
 ('84000000-0000-0000-0000-000000000013','prior7@example.test',now()-interval '20 days');
insert into public.profiles(id,email,status)
 select id,email,'active' from auth.users where email like 'miss%@example.test' or email='prior7@example.test'
 on conflict(id) do update set status='active';
update public.profiles set role='user',created_at=now()-interval '1000 days',last_activity_at=now()-interval '1000 days'
 where email like 'miss%@example.test' or email='prior7@example.test';

-- Hari 15 tanpa pengingat 14: pengingat 14 menyusul sekali, penangguhan
-- paling cepat enam hari kalender sesudahnya (hari 21, bukan hari 20).
do $$
declare u uuid:='84000000-0000-0000-0000-000000000010'; k int;
begin
 update public.profiles set reminder_day=7,reminder_at=now()-interval '8 days' where id=u;
 assert public.advance_dormancy(u,'remind',15,true) is not null, 'pengingat 14 menyusul di hari 15';
 assert public.advance_dormancy(u,'remind',15,false) is not null;
 assert public.advance_dormancy(u,'remind',15,false) is null, 'tidak ada pengingat dobel di hari yang sama';
 assert (select reminder_day from public.profiles where id=u)=15;
 for k in 16..20 loop
   perform pg_temp.catchup_shift(u,1);
   assert public.advance_dormancy(u,'remind',k,true) is null, format('tidak dobel di hari %s', k);
   assert public.advance_dormancy(u,'suspend',k,true) is null, format('belum ditangguhkan di hari %s', k);
 end loop;
 perform pg_temp.catchup_shift(u,1);
 assert public.advance_dormancy(u,'suspend',21,false) is not null, 'ditangguhkan enam hari sesudah pengingat susulan';
 assert (select count(*) from public.user_notifications where user_id=u and type='dormant_reminder')=1;
end $$;

-- reminder_day 7 di hari 20: penangguhan menunggu pengingat 14.
do $$
declare u uuid:='84000000-0000-0000-0000-000000000013';
begin
 update public.profiles set reminder_day=7,reminder_at=now()-interval '13 days' where id=u;
 assert public.advance_dormancy(u,'suspend',20,true) is null, 'tanpa pengingat 14 tidak ditangguhkan';
 assert public.advance_dormancy(u,'remind',20,true) is not null, 'pengingat 14 menyusul di hari 20';
end $$;

-- Tertangguh, pengingat 21 terlewat: menyusul di hari 22, lalu 28 normal.
do $$
declare u uuid:='84000000-0000-0000-0000-000000000011'; k int;
begin
 update public.profiles set reminder_day=14,reminder_at=now()-interval '6 days' where id=u;
 assert public.advance_dormancy(u,'suspend',20,false) is not null;
 perform pg_temp.catchup_shift(u,2);
 assert public.advance_dormancy(u,'remind',22,false) is not null, 'pengingat 21 menyusul di hari 22';
 assert public.advance_dormancy(u,'remind',22,false) is null, 'tidak dobel';
 for k in 23..27 loop
   perform pg_temp.catchup_shift(u,1);
   assert public.advance_dormancy(u,'remind',k,true) is null, format('tidak dobel di hari %s', k);
 end loop;
 perform pg_temp.catchup_shift(u,1);
 assert public.advance_dormancy(u,'remind',28,false) is not null, 'pengingat 28 tetap terkirim';
 assert (select count(*) from public.user_notifications where user_id=u and type='dormant_reminder')=2;
end $$;

-- Pengingat 21 dan 28 terlewat: satu pengingat di hari 28, hari 29 milik
-- peringatan akhir.
do $$
declare u uuid:='84000000-0000-0000-0000-000000000012';
begin
 update public.profiles set reminder_day=14,reminder_at=now()-interval '6 days' where id=u;
 assert public.advance_dormancy(u,'suspend',20,false) is not null;
 perform pg_temp.catchup_shift(u,8);
 assert public.advance_dormancy(u,'remind',28,false) is not null, 'satu pengingat susulan di hari 28';
 assert public.advance_dormancy(u,'remind',28,false) is null, 'bukan dua pengingat sekaligus';
 perform pg_temp.catchup_shift(u,1);
 assert public.advance_dormancy(u,'remind',29,true) is null, 'hari 29 bukan pengingat';
 assert public.advance_dormancy(u,'warn',29,false) is not null;
 assert (select count(*) from public.user_notifications where user_id=u and type='dormant_reminder')=1;
end $$;
rollback;
