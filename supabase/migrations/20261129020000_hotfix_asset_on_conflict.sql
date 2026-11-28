-- ============================================================
-- Hotfix Bug #2 (2026-11-29) — `create_asset_with_expense`
-- gagal TOTAL untuk pembelian aset DENGAN dompet.
--
-- Gejala live (TERBUKTI 2x, UI + RPC langsung): beli aset dengan
-- dompet -> HTTP 400, Postgres 42702:
--   column reference "tipe" is ambiguous
-- Aset TANPA dompet (tanpa expense) tidak kena.
--
-- REPRODUKSI DARI KODE (bukan tebakan):
--   * Definisi efektif fungsi ini adalah 20261128140000
--     (hotfix P0, PR #18), baris 420:
--       insert into public.categories (user_id, tipe, name)
--       values (auth.uid(), 'pengeluaran', 'Investasi')
--       on conflict (user_id, tipe, name) do nothing;
--     Baris yang sama sudah ada di definisi awal
--     20261117000000_wallets_asset_purchases.sql:82.
--   * RETURNS TABLE fungsi ini (baris 315-323 P0) mendeklarasikan
--     parameter OUT `tipe` (juga `kategori`, `tanggal`, dst).
--     Di dalam badan PL/pgSQL, nama `tipe` di daftar ON CONFLICT
--     bertabrakan dengan OUT param itu -> #variable_conflict ->
--     42702 saat fungsi dipanggil. Hotfix P0 memperbaiki referensi
--     telanjang lain (w.id / b.id / assets.id) tapi MELEWATKAN
--     daftar ON CONFLICT ini — pola yang sama yang lolos di audit
--     pertama P0 (situs keempat save_budget_checked).
--   * Nama constraint unik ASLI untuk categories(user_id, tipe,
--     name) TIDAK ADA di repo: tabel ini predates riwayat migrasi;
--     satu-satunya definisi adalah db/schema.sql:47-53 dengan
--     `unique (user_id, tipe, name)` TANPA nama eksplisit, jadi
--     Postgres memberi nama otomatis
--     `categories_user_id_tipe_name_key` — TAPI nama itu tidak boleh
--     ditebak, karena produksi bisa saja dibuat dari DDL lain
--     (nama berbeda / constraint ganda / unique index biasa).
--     Karena itu §0 di bawah TIDAK menebak: ia mencari constraint
--     UNIQUE yang mencakup persis kolom (user_id, tipe, name) di
--     pg_constraint, lalu me-rename-nya ke nama yang dipin
--     `categories_user_id_tipe_name_uniq` (atau membuatnya bila
--     belum ada). Baru sesudah itu kedua fungsi memakai
--     `ON CONFLICT ON CONSTRAINT <nama yang dipin>`.
--
-- TEMUAN SWEEP (wajib, pelajaran P0 — SEMUA fungsi RETURNS TABLE
-- diperiksa, definisi EFEKTIF; detail di laporan hotfix):
--   * create_asset_with_expense (P0:420) — BUG #2, diperbaiki §1.
--   * liquidate_asset (20261128040000:1143, definisi efektif) —
--     BUG SAMA PARAHNYA, diperbaiki §2: pencairan aset DENGAN dompet
--     (`on conflict (user_id, tipe, name)`, kategori 'Investasi'
--     tipe 'pemasukan') memakai OUT param `tipe` yang sama -> 42702.
--     Pencairan TANPA dompet tidak kena (cabang itu tidak insert
--     kategori). Fungsi ini TIDAK disentuh P0.
--   * 6 fungsi RETURNS TABLE lain (transfer_between_wallets,
--     save_budget_checked, search_user_transactions,
--     get_admin_platform_stats, get_admin_user_activity,
--     get_admin_notifications) — BERSIH: semua referensi SQL
--     terkualifikasi (w./b./t./f./n./p./c.) atau bahasa SQL murni.
--   * Fungsi non-TABLE dengan ON CONFLICT (restore_backup,
--     contribute_to_goal, rename_category_with_transactions,
--     handle_new_user, consume_telegram_pairing_attempt,
--     replace_telegram_pairing) — BERSIH: tidak ada variabel
--     se-scope bernama tipe/name/user_id/kategori/bulan/key/grp.
--   * ON CONFLICT top-level di migrasi (di luar badan fungsi) —
--     BERSIH by construction (tanpa scope variabel PL/pgSQL).
--
-- PERBAIKAN: `ON CONFLICT ON CONSTRAINT
-- categories_user_id_tipe_name_uniq` (bukan rename parameter OUT:
-- mengubah nama kolom hasil akan merusak klien — web memanggil RPC
-- dan membaca kolom `tipe`/`kategori`/dst dari baris hasil).
-- Kedua fungsi di bawah diambil UTUH dari definisi terakhirnya
-- (create_asset_with_expense dari P0 140000, liquidate_asset dari
-- 040000), hanya baris ON CONFLICT yang berubah. Grants TIDAK
-- berubah. Migrasi BARU: migrasi lama TIDAK diedit.
--
-- Idempotent: DO-block §0 no-op bila nama sudah dipin;
-- CREATE OR REPLACE FUNCTION + REVOKE/GRANT aman diulang.
-- Satu transaksi (begin/commit).
-- ============================================================

begin;

-- §0 Pin nama constraint unik categories(user_id, tipe, name).
--      Alasan: ON CONFLICT ON CONSTRAINT butuh nama yang PASTI ada
--      di produksi; nama otomatis Postgres tidak boleh ditebak.
--      Bila constraint sudah bernama demikian -> no-op. Bila ada
--      dengan nama lain -> rename. Bila belum ada sama sekali
--      (mis. hanya unique index biasa) -> buat. Bila data kotor
--      melanggar keunikan, statement ini GAGAL KERAS (fail-closed)
--      dan seluruh migrasi rollback — perbaiki data dulu.
do $$
declare
  v_conname text;
begin
  select c.conname into v_conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
   where n.nspname = 'public'
     and t.relname = 'categories'
     and c.contype = 'u'
     and (select array_agg(a.attname::text order by a.attname)
            from unnest(c.conkey) as k(attnum)
            join pg_attribute a
              on a.attrelid = c.conrelid
             and a.attnum = k.attnum
         ) = array['name', 'tipe', 'user_id']::text[]
   limit 1;

  if v_conname is null then
    alter table public.categories
      add constraint categories_user_id_tipe_name_uniq
      unique (user_id, tipe, name);
  elsif v_conname <> 'categories_user_id_tipe_name_uniq' then
    execute format(
      'alter table public.categories rename constraint %I to %I',
      v_conname, 'categories_user_id_tipe_name_uniq');
  end if;
end $$;

-- §1 create_asset_with_expense: "on conflict (user_id, tipe, name)"
--      -> "on conflict on constraint categories_user_id_tipe_name_uniq".
--      Satu-satunya baris yang berubah dari definisi P0 (140000).
create or replace function public.create_asset_with_expense(
  p_name text,
  p_type text,
  p_symbol text,
  p_quantity numeric,
  p_buy_price numeric,
  p_amount numeric,
  p_wallet_id uuid,
  p_date date default null
)
returns table (
  id uuid,
  tanggal date,
  tipe text,
  kategori text,
  nominal numeric,
  keterangan text,
  wallet_id uuid
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  asset_name text := nullif(btrim(p_name), '');
  asset_symbol text := upper(btrim(coalesce(p_symbol, '')));
  type_lower text := lower(coalesce(p_type, ''));
  purchase_amount numeric;
  asset_qty numeric := 0;
  asset_buy_price numeric := 0;
  v_asset_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if asset_name is null then
    raise exception 'Asset name is required';
  end if;
  if p_type is null or p_type not in ('Crypto', 'Emas', 'USD', 'Saham', 'Cash', 'Other') then
    raise exception 'Invalid asset type';
  end if;

  -- S13: guard negatif di depan — berlaku untuk SEMUA tipe. Sebelumnya
  -- Emas/USD diam-diam membuang buy_price negatif (dihitung ulang) dan
  -- cabang Saham/Cash/Other meloloskan quantity/buy_price negatif
  -- (nullif hanya menyaring nol).
  if (p_quantity is not null and p_quantity < 0)
      or (p_buy_price is not null and p_buy_price < 0) then
    raise exception 'Quantity dan harga beli aset tidak boleh negatif.';
  end if;

  perform 1
    from public.wallets
   where public.wallets.id = p_wallet_id and user_id = auth.uid()
   for key share;
  if not found then
    raise exception 'Wallet not found';
  end if;

  if type_lower = 'crypto' then
    if asset_symbol = '' or p_quantity is null or p_quantity <= 0
        or p_buy_price is null or p_buy_price <= 0 then
      raise exception 'Crypto symbol, quantity, and purchase price are required';
    end if;
    purchase_amount := round(p_quantity * p_buy_price, 2);
    asset_qty := p_quantity;
    asset_buy_price := p_buy_price;
  elsif type_lower in ('emas', 'usd') then
    if p_amount is null or p_amount <= 0 or p_quantity is null or p_quantity <= 0 then
      raise exception 'Unit quantity and purchase amount are required';
    end if;
    purchase_amount := round(p_amount, 2);
    if asset_symbol = '' then
      asset_symbol := case when type_lower = 'emas' then 'XAU' else 'USD' end;
    end if;
    asset_qty := p_quantity;
    asset_buy_price := case
      when p_buy_price is not null and p_buy_price > 0 then p_buy_price
      else round(purchase_amount / p_quantity, 4)
    end;
  else
    if p_amount is null or p_amount <= 0 then
      raise exception 'Purchase amount must be greater than zero';
    end if;
    purchase_amount := round(p_amount, 2);
    asset_qty := coalesce(nullif(p_quantity, 0), 0);
    asset_buy_price := coalesce(nullif(p_buy_price, 0), 0);
  end if;

  if purchase_amount <= 0 then
    raise exception 'Purchase amount must be greater than zero';
  end if;

  -- S12: trigger riwayat di-skip untuk INSERT ini; baris riwayat
  -- 'purchase' dicatat langsung di bawah (selalu, tidak tergantung wallet).
  perform set_config('app.asset_history_skip', '1', true);
  perform set_config('app.asset_history_source', 'purchase', true);

  insert into public.assets
    (user_id, name, type, symbol, quantity, buy_price, value)
  values
    (auth.uid(), asset_name, p_type, asset_symbol, asset_qty, asset_buy_price, purchase_amount)
  returning assets.id into v_asset_id;

  insert into public.asset_value_history
    (user_id, asset_id, asset_name, source,
     old_quantity, new_quantity, old_buy_price, new_buy_price,
     old_value, new_value, wallet_id)
  values
    (auth.uid(), v_asset_id, asset_name, 'purchase',
     null, asset_qty, null, asset_buy_price,
     null, purchase_amount, p_wallet_id);

  insert into public.categories (user_id, tipe, name)
  values (auth.uid(), 'pengeluaran', 'Investasi')
  on conflict on constraint categories_user_id_tipe_name_uniq do nothing;

  return query
    insert into public.transactions as inserted_transaction
      (user_id, tanggal, tipe, kategori, nominal, keterangan, source, wallet_id)
    values
      (auth.uid(), coalesce(p_date, current_date), 'Pengeluaran', 'Investasi',
       purchase_amount, 'Pembelian aset: ' || asset_name, 'web', p_wallet_id)
    returning inserted_transaction.id, inserted_transaction.tanggal,
      inserted_transaction.tipe, inserted_transaction.kategori,
      inserted_transaction.nominal, inserted_transaction.keterangan,
      inserted_transaction.wallet_id;
end;
$$;

revoke all on function public.create_asset_with_expense(text, text, text, numeric, numeric, numeric, uuid, date)
  from public, anon;
grant execute on function public.create_asset_with_expense(text, text, text, numeric, numeric, numeric, uuid, date)
  to authenticated;

-- §2 liquidate_asset: "on conflict (user_id, tipe, name)"
--      -> "on conflict on constraint categories_user_id_tipe_name_uniq".
--      Satu-satunya baris yang berubah dari definisi 040000.
--      Temuan sweep: pencairan aset DENGAN dompet gagal 42702 yang
--      sama (OUT param `tipe` vs kolom categories.tipe).
create or replace function public.liquidate_asset(
  p_asset_id uuid,
  p_amount numeric,
  p_quantity numeric default null,
  p_wallet_id uuid default null,
  p_date date default null
)
returns table (
  id uuid,
  tanggal date,
  tipe text,
  kategori text,
  nominal numeric,
  keterangan text,
  wallet_id uuid
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  asset_row public.assets%rowtype;
  asset_after public.assets%rowtype;
  v_found_after boolean := false;
  sell_amount numeric;
  sold_qty numeric := 0;
  remaining_val numeric;
  remaining_qty numeric := 0;
  v_old_quantity numeric;
  v_old_buy_price numeric;
  v_old_value numeric;
  v_new_quantity numeric;
  v_new_value numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  sell_amount := round(coalesce(p_amount, 0), 2);
  if sell_amount <= 0 then
    raise exception 'Nominal pencairan harus lebih dari nol.';
  end if;

  -- S13: quantity negatif ditolak tegas (bukan diam-diam diabaikan).
  if p_quantity is not null and p_quantity < 0 then
    raise exception 'Quantity pencairan tidak boleh negatif.';
  end if;

  select *
    into asset_row
    from public.assets
   where public.assets.id = p_asset_id and user_id = auth.uid()
   for update;

  if not found then
    raise exception 'Aset tidak ditemukan.';
  end if;

  if sell_amount > round(asset_row.value, 2) + 0.01 then
    raise exception 'Nominal pencairan melebihi nilai aset saat ini.';
  end if;

  v_old_quantity := asset_row.quantity;
  v_old_buy_price := asset_row.buy_price;
  v_old_value := asset_row.value;

  -- S12: tandai agar trigger riwayat tidak mencatat ganda.
  perform set_config('app.asset_history_skip', '1', true);
  perform set_config('app.asset_history_source', 'liquidate', true);
  perform set_config('app.asset_history_wallet_id', coalesce(p_wallet_id::text, ''), true);

  remaining_val := greatest(0, round(asset_row.value - sell_amount, 2));

  if lower(coalesce(asset_row.type, '')) in ('crypto', 'emas', 'usd') and asset_row.quantity > 0 then
    if p_quantity is not null and p_quantity > 0 then
      sold_qty := least(asset_row.quantity, p_quantity);
    elsif asset_row.value > 0 then
      sold_qty := least(asset_row.quantity, asset_row.quantity * (sell_amount / asset_row.value));
    end if;
    remaining_qty := greatest(0, round(asset_row.quantity - sold_qty, 8));

    if remaining_val <= 0 or remaining_qty <= 0.000000001 then
      delete from public.assets where public.assets.id = p_asset_id and user_id = auth.uid();
    else
      update public.assets
         set quantity = remaining_qty,
             value = remaining_val
       where public.assets.id = p_asset_id and user_id = auth.uid();
    end if;
  else
    if remaining_val <= 0 then
      delete from public.assets where public.assets.id = p_asset_id and user_id = auth.uid();
    else
      update public.assets
         set value = remaining_val
       where public.assets.id = p_asset_id and user_id = auth.uid();
    end if;
  end if;

  -- Nilai baru: baca ulang; bila aset terhapus seluruhnya, new_* = 0.
  select *
    into asset_after
    from public.assets
   where public.assets.id = p_asset_id and user_id = auth.uid();
  v_found_after := found;
  if v_found_after then
    v_new_quantity := asset_after.quantity;
    v_new_value := asset_after.value;
  else
    v_new_quantity := 0;
    v_new_value := 0;
  end if;

  -- S12: JEJAK SELALU DICATAT — tidak dibungkus `if p_wallet_id is not null`.
  insert into public.asset_value_history
    (user_id, asset_id, asset_name, source,
     old_quantity, new_quantity, old_buy_price, new_buy_price,
     old_value, new_value, wallet_id)
  values
    (auth.uid(), p_asset_id, asset_row.name, 'liquidate',
     v_old_quantity, v_new_quantity, v_old_buy_price,
     case when v_found_after then asset_after.buy_price else 0 end,
     v_old_value, v_new_value, p_wallet_id);

  if p_wallet_id is not null then
    perform 1
      from public.wallets
     where public.wallets.id = p_wallet_id and user_id = auth.uid()
     for key share;
    if not found then
      raise exception 'Dompet tujuan tidak ditemukan.';
    end if;

    insert into public.categories (user_id, tipe, name)
    values (auth.uid(), 'pemasukan', 'Investasi')
    on conflict on constraint categories_user_id_tipe_name_uniq do nothing;

    return query
      insert into public.transactions as inserted_tx
        (user_id, tanggal, tipe, kategori, nominal, keterangan, source, wallet_id)
      values
        (auth.uid(), coalesce(p_date, current_date), 'Pemasukan', 'Investasi',
         sell_amount, 'Pencairan aset: ' || asset_row.name, 'web', p_wallet_id)
      returning inserted_tx.id, inserted_tx.tanggal, inserted_tx.tipe,
        inserted_tx.kategori, inserted_tx.nominal, inserted_tx.keterangan,
        inserted_tx.wallet_id;
  end if;
end;
$$;

revoke all on function public.liquidate_asset(uuid, numeric, numeric, uuid, date) from public, anon;
grant execute on function public.liquidate_asset(uuid, numeric, numeric, uuid, date) to authenticated;

commit;
