-- ============================================================
-- PROBE PRODUKSI — Hotfix Darurat Bug #1
-- tests/hotfix-darurat-bug1-probe.sql
--
-- Dijalankan TERPUSAT oleh koordinator sesudah migrasi
-- 20261129010000_hotfix_prevent_admin_lockout.sql diterapkan
-- di produksi. BUKAN bagian dari `node --test`.
--
-- CARA PAKAI (Supabase Dashboard -> SQL Editor, role postgres):
--   1. Isi <NON_ADMIN_UUID> dengan id user role='user' yang
--      aktif (ambil dari:
--        select id, email, role, status from public.profiles
--        order by role, created_at;)
--      dan <ADMIN_UUID> dengan id admin (lisandi.miko24@gmail.com).
--   2. Jalankan SELURUH skrip sekaligus. Semua probe berjalan
--      dalam SATU transaksi yang diakhiri ROLLBACK — TIDAK ADA
--      data produksi yang berubah (update last_activity_at
--      maupun percobaan demosi ikut di-rollback).
--   3. Baca NOTICE di panel hasil.
--
-- HASIL YANG DIHARAPKAN (sesudah migrasi terpasang):
--   PROBE 0: PASS — migrasi terpasang
--   PROBE 1: PASS — update last_activity_at non-admin berhasil
--   PROBE 2: PASS — demosi diri admin ditolak (P0001)
--   PROBE 3: PASS — deaktivasi diri admin ditolak (P0001)
--   PROBE 4: PASS — update last_activity_at admin berhasil
--   PROBE 5: PASS — touch_own_activity() sebagai non-admin berhasil
--
-- SEBELUM migrasi (untuk membuktikan probe ini mereproduksi
-- bug): PROBE 0 FAIL, PROBE 1 FAIL (P0001 "Admin tidak dapat
-- menonaktifkan..."), PROBE 5 FAIL (P0001 yang sama) — sementara
-- PROBE 2/3/4 tetap PASS. Bila skrip dijalankan sebelum migrasi
-- dan PROBE 1 PASS, berarti simulasi JWT-nya yang salah, bukan
-- bugnya yang hilang.
--
-- CARA KERJA SIMULASI: SQL Editor berjalan sebagai postgres
-- (melewati RLS), tetapi trigger tetap menyala dan auth.uid()
-- membaca request.jwt.claims — jadi set_config() dengan klaim
-- 'sub' + 'role' mensimulasikan JWT asli dengan tepat untuk
-- menguji trigger. Ini JAUH lebih dekat ke perilaku live
-- daripada node --test (di sana auth.uid() NULL sehingga bug
-- tidak pernah terpicu — bukti audit #4).
-- ============================================================

begin;

-- PROBE 0 — apakah migrasi hotfix sudah terpasang?
do $$
declare
  def text;
begin
  def := pg_get_functiondef('public.prevent_admin_lockout()'::regprocedure);
  if def like '%old.role = ''admin'' and old.id = auth.uid()%' then
    raise notice 'PROBE 0: PASS — migrasi hotfix terpasang (kondisi pertama memuat old.role = ''admin'')';
  else
    raise notice 'PROBE 0: FAIL — migrasi hotfix BELUM terpasang (kondisi pertama masih cacat)';
  end if;
end $$;

-- PROBE 1 — user biasa mengubah last_activity_at sendiri
-- (inilah yang dilakukan RPC touch_own_activity; sebelum
-- perbaikan: RAISE P0001).
do $$
declare
  rc int;
  v_ts timestamptz;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"<NON_ADMIN_UUID>","role":"authenticated"}', true);
  if auth.uid() is distinct from '<NON_ADMIN_UUID>'::uuid then
    raise notice 'PROBE 1: FAIL — auth.uid() tidak mengembalikan UUID non-admin (simulasi JWT gagal; periksa <NON_ADMIN_UUID>)';
    return;
  end if;
  update public.profiles
     set last_activity_at = now()
   where id = '<NON_ADMIN_UUID>'::uuid;
  get diagnostics rc = row_count;
  select last_activity_at into v_ts
    from public.profiles where id = '<NON_ADMIN_UUID>'::uuid;
  if rc = 1 and v_ts is not null then
    raise notice 'PROBE 1: PASS — update last_activity_at non-admin berhasil (% baris, last_activity_at=%)', rc, v_ts;
  else
    raise notice 'PROBE 1: FAIL — rc=%, last_activity_at=%', rc, v_ts;
  end if;
exception when others then
  raise notice 'PROBE 1: FAIL — % (%)', sqlerrm, sqlstate;
end $$;

-- PROBE 2 — admin mencoba menurunkan role dirinya sendiri:
-- HARUS tetap ditolak dengan P0001.
do $$
begin
  perform set_config('request.jwt.claims',
    '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
  update public.profiles
     set role = 'user'
   where id = '<ADMIN_UUID>'::uuid;
  raise notice 'PROBE 2: FAIL — demosi diri admin LOLOS (seharusnya ditolak P0001)';
exception when raise_exception then
  if sqlerrm like '%tidak dapat menonaktifkan atau menurunkan role%' then
    raise notice 'PROBE 2: PASS — demosi diri admin ditolak: %', sqlerrm;
  else
    raise notice 'PROBE 2: FAIL — ditolak tapi pesan lain: %', sqlerrm;
  end if;
end $$;

-- PROBE 3 — admin mencoba menonaktifkan dirinya sendiri:
-- HARUS tetap ditolak dengan P0001.
do $$
begin
  perform set_config('request.jwt.claims',
    '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
  update public.profiles
     set status = 'suspended'
   where id = '<ADMIN_UUID>'::uuid;
  raise notice 'PROBE 3: FAIL — deaktivasi diri admin LOLOS (seharusnya ditolak P0001)';
exception when raise_exception then
  if sqlerrm like '%tidak dapat menonaktifkan atau menurunkan role%' then
    raise notice 'PROBE 3: PASS — deaktivasi diri admin ditolak: %', sqlerrm;
  else
    raise notice 'PROBE 3: FAIL — ditolak tapi pesan lain: %', sqlerrm;
  end if;
end $$;

-- PROBE 4 — admin mengubah last_activity_at sendiri (yang
-- selama ini "kebetulan" bekerja): HARUS tetap berhasil.
do $$
declare
  rc int;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
  update public.profiles
     set last_activity_at = now()
   where id = '<ADMIN_UUID>'::uuid;
  get diagnostics rc = row_count;
  if rc = 1 then
    raise notice 'PROBE 4: PASS — update last_activity_at admin berhasil';
  else
    raise notice 'PROBE 4: FAIL — rc=%', rc;
  end if;
exception when others then
  raise notice 'PROBE 4: FAIL — % (%)', sqlerrm, sqlstate;
end $$;

-- PROBE 5 — jalur RPC yang sebenarnya: touch_own_activity()
-- sebagai user biasa (SECURITY DEFINER, auth.uid() dari klaim).
do $$
declare
  v_ts timestamptz;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"<NON_ADMIN_UUID>","role":"authenticated"}', true);
  perform public.touch_own_activity();
  select last_activity_at into v_ts
    from public.profiles where id = '<NON_ADMIN_UUID>'::uuid;
  if v_ts is not null then
    raise notice 'PROBE 5: PASS — touch_own_activity() sebagai non-admin berhasil, last_activity_at=%', v_ts;
  else
    raise notice 'PROBE 5: FAIL — RPC sukses tapi last_activity_at tetap NULL';
  end if;
exception when others then
  raise notice 'PROBE 5: FAIL — % (%)', sqlerrm, sqlstate;
end $$;

rollback;

-- Akhir skrip. Semua perubahan di-rollback: tidak ada data
-- produksi yang berubah. Bila semua PROBE 0–5 PASS, hotfix
-- terverifikasi di produksi dan cron mk-account-cleanup boleh
-- dijadwalkan ulang (supabase/schedule.sql, '0 19 * * *').
