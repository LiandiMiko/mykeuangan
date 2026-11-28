-- ============================================================
-- HOTFIX Bug #4 (2026-11-29): hapus akun GAGAL untuk user yang
-- punya >= 1 aset (dan, pola sama, >= 1 financial goal).
--
-- Bukti live (A/B akun demo, tim tes 2026-11-29): user demo dengan
-- 1 aset Emas -> hapus akun "Database error deleting user"; hapus
-- aset via REST (204) -> percobaan hapus akun yang sama BERHASIL
-- (0 baris di 7 tabel). Akar masalah (kode + pola FK/trigger):
-- trigger AFTER DELETE trg_asset_value_history /
-- trg_financial_goal_history menyisipkan baris riwayat dengan
-- user_id = OLD.user_id SAAT cascade DELETE FROM auth.users sedang
-- berjalan, padahal baris auth.users itu sudah dihapus duluan dalam
-- statement yang sama -> FK asset_value_history_user_id_fkey /
-- financial_goal_history_user_id_fkey (ON DELETE CASCADE) gagal ->
-- seluruh DELETE di-rollback.
--
-- Jalur perbaikan yang dipilih: (a) guard di KEDUA fungsi trigger
-- (di bawah), BUKAN (b) hapus aset/goal eksplisit di delete-account.
-- Alasan: (a) menutup SEMUA pemanggil auth.admin.deleteUser
-- sekaligus — delete-account, account-cleanup (cron auto-hapus
-- akun dormant, yang memanggil deleteUser langsung), dan
-- admin-user-ops — tanpa mengubah satu pun edge function; (b)
-- saja TIDAK menutup account-cleanup kecuali cleanup juga diubah,
-- dan (b) punya race (aset/goal dibuat di antara hapus eksplisit
-- dan deleteUser -> gagal lagi). Perilaku normal TIDAK berubah:
-- guard hanya aktif untuk TG_OP = 'DELETE' saat baris auth.users
-- sudah tidak ada; hapus/ubah aset atau goal biasa (user masih
-- ada) tetap mencatat riwayat seperti sebelumnya.
--
-- Perubahan: HANYA guard di awal kedua fungsi di bawah (badan
-- fungsi selebihnya disalin verbatim dari definisi efektif di
-- 20261128040000_wave3_database.sql). TIDAK ada perubahan
-- signature, trigger, RLS, policy, atau grants. Migrasi LAMA
-- tidak diedit. Idempotent: CREATE OR REPLACE FUNCTION +
-- REVOKE/GRANT + DO-block verifikasi aman diulang. Satu transaksi
-- (begin/commit).
-- ============================================================

begin;

-- §1 record_asset_value_change(): guard DELETE saat user sudah tidak ada.
create or replace function public.record_asset_value_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source text := coalesce(nullif(current_setting('app.asset_history_source', true), ''), 'manual');
  v_wallet uuid := nullif(current_setting('app.asset_history_wallet_id', true), '')::uuid;
begin
  -- HOTFIX Bug #4 (2026-11-29): hapus akun user yang punya aset/goal
  -- GAGAL ("Database error deleting user"). Alur gagalnya:
  --   DELETE FROM auth.users
  --     -> ON DELETE CASCADE menghapus baris public.assets
  --     -> trigger AFTER DELETE trg_asset_value_history menyisipkan
  --        baris ke public.asset_value_history dengan
  --        user_id = OLD.user_id
  --     -> FK asset_value_history_user_id_fkey (ON DELETE CASCADE)
  --        tidak menemukan lagi baris auth.users itu (sudah dihapus
  --        duluan dalam statement yang sama) -> FK violation ->
  --        seluruh DELETE FROM auth.users di-rollback.
  --   Baris riwayat itu pun toh ikut terhapus via CASCADE bersama
  --   usernya, jadi melewatinya saat user sudah tidak ada TIDAK
  --   menghilangkan data apa pun. Guard ini HANYA berlaku untuk
  --   TG_OP = 'DELETE' saat baris auth.users sudah tidak ada:
  --   hapus aset biasa (user masih ada) TETAP mencatat riwayat.
  --   Guard yang sama ada di record_financial_goal_change() (§2).
  --   Perbaikan di trigger ini menutup SEMUA pemanggil deleteUser
  --   sekaligus (delete-account, account-cleanup, admin-user-ops)
  --   tanpa mengubah edge function mana pun, dan tanpa race antara
  --   hapus aset/goal eksplisit dan deleteUser.
  if tg_op = 'DELETE'
     and not exists (select 1 from auth.users where id = old.user_id) then
    return old;
  end if;
  -- RPC sudah mencatat barisnya sendiri (lihat §5 di bawah): jangan ganda.
  if current_setting('app.asset_history_skip', true) = '1' then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  if tg_op = 'UPDATE'
     and old.quantity is not distinct from new.quantity
     and old.buy_price is not distinct from new.buy_price
     and old.value is not distinct from new.value then
    return new;
  end if;
  if v_source not in ('purchase', 'top_up', 'liquidate', 'price_refresh', 'manual', 'goal') then
    v_source := 'manual';
  end if;

  insert into public.asset_value_history (
    user_id, asset_id, asset_name, source,
    old_quantity, new_quantity, old_buy_price, new_buy_price,
    old_value, new_value, wallet_id
  ) values (
    coalesce(new.user_id, old.user_id),
    coalesce(new.id, old.id),
    coalesce(new.name, old.name, ''),
    v_source,
    case when tg_op = 'INSERT' then null else old.quantity end,
    case when tg_op = 'DELETE' then null else new.quantity end,
    case when tg_op = 'INSERT' then null else old.buy_price end,
    case when tg_op = 'DELETE' then null else new.buy_price end,
    case when tg_op = 'INSERT' then null else old.value end,
    case when tg_op = 'DELETE' then null else new.value end,
    v_wallet
  );
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

revoke all on function public.record_asset_value_change() from public, anon;
grant execute on function public.record_asset_value_change() to authenticated, service_role;

-- §2 record_financial_goal_change(): guard yang sama untuk goal.
create or replace function public.record_financial_goal_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source text := coalesce(nullif(current_setting('app.goal_history_source', true), ''), 'manual');
begin
  -- HOTFIX Bug #4 (2026-11-29): pola yang sama dengan §1 untuk target
  -- keuangan. DELETE FROM auth.users -> CASCADE menghapus baris
  -- public.financial_goals -> trigger AFTER DELETE
  -- trg_financial_goal_history menyisipkan baris ke
  -- public.financial_goal_history dengan user_id = OLD.user_id ->
  -- FK financial_goal_history_user_id_fkey tidak menemukan lagi
  -- baris auth.users itu -> FK violation -> rollback total.
  -- Guard DELETE-di-bawah ini hanya aktif saat baris auth.users
  -- sudah tidak ada; ubah/hapus goal biasa (user masih ada) TETAP
  -- mencatat riwayat seperti sebelumnya.
  if tg_op = 'DELETE'
     and not exists (select 1 from auth.users where id = old.user_id) then
    return old;
  end if;
  if current_setting('app.goal_history_skip', true) = '1' then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  if tg_op = 'UPDATE'
     and old.target_amount is not distinct from new.target_amount
     and old.current_amount is not distinct from new.current_amount then
    return new;
  end if;
  if v_source not in ('goal', 'manual') then
    v_source := 'manual';
  end if;

  insert into public.financial_goal_history (
    user_id, goal_id, goal_name, source,
    old_target_amount, new_target_amount,
    old_current_amount, new_current_amount, actor
  ) values (
    coalesce(new.user_id, old.user_id),
    coalesce(new.id, old.id),
    coalesce(new.name, old.name, ''),
    v_source,
    case when tg_op = 'INSERT' then null else old.target_amount end,
    case when tg_op = 'DELETE' then null else new.target_amount end,
    case when tg_op = 'INSERT' then null else old.current_amount end,
    case when tg_op = 'DELETE' then null else new.current_amount end,
    auth.uid()
  );
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

revoke all on function public.record_financial_goal_change() from public, anon;
grant execute on function public.record_financial_goal_change() to authenticated, service_role;

-- §3 Verifikasi fail-closed di dalam migrasi: definisi efektif kedua
-- fungsi HARUS memuat guard, dan kedua trigger HARUS masih ada.
-- Bila salah satu gagal, seluruh migrasi rollback (satu transaksi).
do $$
declare
  v_asset text := pg_get_functiondef('public.record_asset_value_change()'::regprocedure);
  v_goal  text := pg_get_functiondef('public.record_financial_goal_change()'::regprocedure);
begin
  if strpos(v_asset, 'not exists (select 1 from auth.users where id = old.user_id)') = 0 then
    raise exception 'hotfix-bug4: guard DELETE hilang dari record_asset_value_change()';
  end if;
  if strpos(v_goal, 'not exists (select 1 from auth.users where id = old.user_id)') = 0 then
    raise exception 'hotfix-bug4: guard DELETE hilang dari record_financial_goal_change()';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_asset_value_history') then
    raise exception 'hotfix-bug4: trigger trg_asset_value_history hilang';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_financial_goal_history') then
    raise exception 'hotfix-bug4: trigger trg_financial_goal_history hilang';
  end if;
end $$;

commit;
