-- Kandidat untuk regresi sintetis sebelum izin migrasi. Tidak diterapkan oleh deploy.
-- Sesudah dipasang lewat apply_migration (nama dormancy_rebase_schedule), berkas ini
-- pindah ke supabase/migrations/20261230140000_dormancy_rebase_schedule.sql dengan ledger di manifest (pola dormancy_grace:
-- 5126ef8 lalu 802ab8a).
--
-- D1-sisa (audit 094, 30 Des 2026). Belum dipasang ke produksi.
--
-- Dengan 20261230090000_dormancy_grace.sql, akun yang sudah >= 23 hari
-- tidak aktif saat DORMANCY_ENABLED dinyalakan di-suspend 6 hari sesudah
-- pengingat pertama, tetapi dormant_since tetap tanggal aktivitas lama.
-- Akibatnya peringatan akhir jatuh R+7 dan hapus R+8, bukan jadwal
-- pengingat 21/28, peringatan 29, hapus 30 di web/privacy.html dan
-- web/terms.html.
--
-- Salinan persis advance_dormancy dari dormancy_grace (signature,
-- security definer, search_path, revoke, grant, cek kalender 6 hari).
-- Bedanya hanya UPDATE cabang suspend:
--   dormant_since = greatest(base, hari ini - 20 pukul 00.00 WIB)
--   reminder_day  = least(reminder_day, 20)
-- Akun lama mulai dari hari ke-20 jadwal. Akun yang di-suspend tepat di
-- hari ke-20 tidak berubah karena greatest() memilih base.
create or replace function public.advance_dormancy(p_user uuid,p_action text,p_day int,p_preview boolean default true)
returns text language plpgsql security definer set search_path='' as $$
declare
 p public.profiles; signin timestamptz; base timestamptz; d int; prior int:=0;
 today date:=(now() at time zone 'Asia/Jakarta')::date;
 msg text; kind text; heading text; auto boolean;
begin
 select last_sign_in_at into signin from auth.users where id=p_user for share;
 if not found then return null; end if;
 select * into p from public.profiles where id=p_user and role='user' and deletion_claimed_at is null for update;
 if not found then return null; end if;
 auto:=p.status='suspended' and p.suspend_reason is not distinct from 'dormant_auto';
 if auto then
   if p.suspended_at is null or p.dormant_since is null then return null; end if;
   base:=p.dormant_since;
 elsif p.status='active' then base:=greatest(p.created_at,p.last_activity_at,signin);
 else return null; end if;
 d:=today-(base at time zone 'Asia/Jakarta')::date;
 if d is null or d<7 or p_day is distinct from d then return null; end if;
 if p.reminder_at>=base then prior:=coalesce(p.reminder_day,0); end if;
 if p_action='remind' then
   if auto then
     if d not in (21,28) or prior>=d then return null; end if;
     msg:=format('Akun ditangguhkan. Tersisa %s hari hingga jadwal penghapusan. Masuk untuk meminta bantuan admin. / Account suspended. Sign in to contact an administrator before deletion.',30-d);
   else
     if prior>0 and (d<>14 or prior>=14) then return null; end if;
     msg:=format('Tidak aktif %s hari. Masuk untuk mencegah penangguhan. Penangguhan paling cepat hari ke-20 dan minimal enam hari kalender setelah pengingat ini. / Sign in to avoid suspension. Suspension starts no earlier than day 20 and at least six calendar days after this reminder.',d);
   end if;
   heading:='Pengingat aktivitas'; kind:='dormant_reminder';
   if p_preview is not false then return msg; end if;
   update public.profiles set reminder_day=d,reminder_at=now() where id=p.id;
 elsif p_action='suspend' then
   if auto or d<20 or prior<7 or d-prior<6 or p.reminder_at is null
      or today-(p.reminder_at at time zone 'Asia/Jakarta')::date<6 then return null; end if;
   heading:='Akun ditangguhkan'; kind:='account_suspended';
   msg:='Data masih tersimpan. Masuk dan minta admin membuka akun sebelum penghapusan permanen, paling cepat hari ke-30. / Account suspended. Sign in to request reinstatement before permanent deletion, no earlier than day 30.';
   if p_preview is not false then return msg; end if;
   update public.profiles set status='suspended',suspend_reason='dormant_auto',dormant_since=greatest(base,((today-20)::timestamp at time zone 'Asia/Jakarta')),
     reminder_day=least(coalesce(reminder_day,0),20),final_warning_at=null,deletion_warning_sent_at=null where id=p.id;
   insert into public.admin_audit_logs(actor_email,action,target_user_id,target_email,details)
     values('system:account-cleanup','account_suspended_auto',p.id,p.email,jsonb_build_object('day',d));
 elsif p_action='warn' then
   if not auto or d<29 or p.final_warning_at is not null or (p.suspended_at at time zone 'Asia/Jakarta')::date>=today then return null; end if;
   heading:='Peringatan terakhir'; kind:='deletion_warning';
   msg:='Penghapusan permanen paling cepat besok pukul 02.00 WIB. Masuk sekarang untuk meminta admin membuka akun. Permintaan tertunda menunda penghapusan maksimal 7 hari dari jadwal awal. / Permanent deletion may start tomorrow at 02:00 WIB. Sign in now to request reinstatement. Pending requests delay deletion by up to seven days.';
   if p_preview is not false then return msg; end if;
   update public.profiles set final_warning_at=now(),deletion_warning_sent_at=now() where id=p.id;
 elsif p_action='delete' then
   if not auto or today<(p.suspended_at at time zone 'Asia/Jakarta')::date+2 or d<30 or p.final_warning_at is null or p.final_warning_at<=p.suspended_at
     or (p.final_warning_at at time zone 'Asia/Jakarta')::date>=today
     or (p.final_warning_at at time zone 'Asia/Jakarta')::date-(base at time zone 'Asia/Jakarta')::date<29
     or not exists(select 1 from public.user_notifications where user_id=p.id and type='deletion_warning' and created_at=p.final_warning_at)
     or ((d<37 or today<(p.suspended_at at time zone 'Asia/Jakarta')::date+9) and exists(select 1 from public.unsuspend_requests where user_id=p.id and status='pending'))
     then return null; end if;
   if p_preview is not false then return 'eligible'; end if;
   update public.profiles set deletion_claimed_at=now() where id=p.id;
   insert into public.admin_audit_logs(actor_email,action,target_user_id,target_email,details)
    values('system:account-cleanup','dormant_delete_claim',p.id,p.email,jsonb_build_object('day',d));
   return 'claimed';
 else return null; end if;
 insert into public.user_notifications(user_id,type,title,body,created_at) values(p.id,kind,heading,msg,now());
 if kind<>'dormant_reminder' then
   insert into public.admin_notifications(type,target_user_id,target_email,title,body)
    values(case when auto then 'deletion_warning' else 'account_suspended_auto' end,p.id,p.email,heading,msg);
 end if;
 return msg;
end $$;
revoke all on function public.advance_dormancy(uuid,text,int,boolean) from public,anon,authenticated;
grant execute on function public.advance_dormancy(uuid,text,int,boolean) to service_role;
