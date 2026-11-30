-- ============================================================
-- Sprint 1 Security Lockdown — item 6: cek saldo dompet di RPC
-- pengeluaran aset / goal (30 Nov 2026).
--
-- LUBANG (VERIFIKASI-SPRINT1.md §6, TERBUKTI dari definisi produksi):
--   create_asset_with_expense, top_up_asset, dan contribute_to_goal
--   hanya memeriksa dompet dengan `FOR KEY SHARE` dan TIDAK PERNAH
--   memeriksa saldo dompet. FOR KEY SHARE tidak berkonflik dengan
--   FOR UPDATE, jadi tidak menyerikan apa-apa: dua pembelian / top-up
--   / alokasi paralel (atau paralel dengan transfer) atas dompet yang
--   sama bisa sama-sama lolos dan membuat saldo turunan dompet
--   NEGATIF. restore_backup memeriksa saldo per-transfer, tapi
--   lewat SELECT biasa TANPA lock apa pun — balapan yang sama.
--   transfer_between_wallets SUDAH AMAN (lock deterministik FOR UPDATE
--   + cek saldo setelah lock) dan TIDAK DIUBAH di migrasi ini.
--
-- PERBAIKAN (pola yang sama dengan transfer):
--   §0 helper wallet_balance_locked(): kunci baris dompet FOR UPDATE
--       + cek kepemilikan, lalu hitung saldo turunan dengan rumus
--       yang IDENTIK dengan transfer_between_wallets. Lock dipegang
--       sampai transaksi pemanggil commit/rollback.
--   §1 create_asset_with_expense: kunci + cek saldo >= purchase_amount
--       SEBELUM mutasi apa pun (cek harus sesudah purchase_amount
--       diketahui dari cabang tipe).
--   §2 top_up_asset: kunci + cek saldo >= p_amount di depan (bila
--       dompet ada); cek dompet lama di akhir DIHAPUS (sudah dicek).
--   §3 liquidate_asset: uang MASUK — tidak butuh cek saldo, tapi
--       dompet tujuan dinaikkan dari FOR KEY SHARE ke FOR UPDATE
--       supaya pengeluaran paralel menyerikan diri terhadap pencairan.
--   §4 contribute_to_goal: kunci + cek saldo >= contrib_amount di
--       depan (bila dompet ada); cek dompet lama di akhir DIHAPUS.
--   §5 restore_backup: kunci SEMUA dompet di peta (urutan id menaik —
--       sama dengan transfer, jadi tanpa siklus deadlock) SEBELUM
--       insert apa pun; cek saldo per-transfer yang sudah ada kini
--       berjalan di bawah lock itu.
--
-- YANG TIDAK BERUBAH: signature + grant semua fungsi (tetap invoker,
--   EXECUTE authenticated); rumus saldo turunan (disalin persis dari
--   transfer); perilaku bila dompet NULL di top_up / goal / liquidate
--   (tanpa dompet = tanpa cek, seperti sebelumnya); pesan 'Wallet not
--   found' bila dompet tidak ada / bukan milik pemanggil.
--   Saldo yang SUDAH negatif di produksi (bila ada, dari lubang lama)
--   tidak diperbaiki migrasi ini — pembelian berikutnya dari dompet
--   itu akan ditolak (fail-closed) sampai saldonya pulih.
--
-- Idempotent: CREATE OR REPLACE FUNCTION + REVOKE/GRANT aman diulang.
-- Satu transaksi (begin/commit).
-- ============================================================

begin;

-- §0 Helper: kunci dompet FOR UPDATE + saldo turunan.
--   Dipanggil dari dalam RPC pengeluaran, di transaksi yang sama,
--   sehingga lock dipegang sampai RPC selesai (commit/rollback).
create or replace function public.wallet_balance_locked(p_wallet_id uuid)
returns numeric
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_default_wallet_id uuid;
  v_balance numeric;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  -- Kunci baris dompet + cek kepemilikan dalam satu langkah.
  -- FOR UPDATE (bukan FOR KEY SHARE): KEY SHARE tidak berkonflik
  -- dengan FOR UPDATE, jadi tidak menyerikan pengeluaran paralel —
  -- itulah lubang yang diperbaiki di sini.
  perform 1
    from public.wallets as w
   where w.id = p_wallet_id and w.user_id = v_uid
   for update;
  if not found then
    raise exception 'Wallet not found';
  end if;

  -- Dompet default (dipakai transaksi tanpa wallet_id, mengikuti
  -- trigger set_default_wallet): dompet pertama urutan sort, name.
  -- Sama persis dengan transfer_between_wallets.
  select w.id into v_default_wallet_id
    from public.wallets w
   where w.user_id = v_uid
   order by w.sort, w.name
   limit 1;

  -- Saldo turunan: saldo awal + transaksi + transfer. Rumus IDENTIK
  -- dengan transfer_between_wallets (050000/140000) — jangan diubah
  -- di satu tempat saja; bila rumus berubah, ubah keduanya.
  select coalesce(w.opening_balance, 0)
       + coalesce((
           select sum(case
             when t.kategori ilike 'piutang%' then (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
             when t.kategori ilike 'utang%' then (case when t.tipe = 'Pemasukan' then 0 else -t.nominal end)
             else (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
           end)
             from public.transactions t
            where t.user_id = v_uid
              and coalesce(t.wallet_id, v_default_wallet_id) = p_wallet_id
         ), 0)
       + coalesce((
           select sum(case
             when x.to_wallet = p_wallet_id then x.nominal
             when x.from_wallet = p_wallet_id then -(x.nominal + x.fee)
             else 0 end)
             from public.transfers x
            where x.user_id = v_uid
              and (x.from_wallet = p_wallet_id or x.to_wallet = p_wallet_id)
         ), 0)
    into v_balance
    from public.wallets w
   where w.id = p_wallet_id;

  if v_balance is null then
    raise exception 'Wallet not found';
  end if;
  return v_balance;
end;
$$;

revoke all on function public.wallet_balance_locked(uuid) from public, anon;
grant execute on function public.wallet_balance_locked(uuid) to authenticated;

-- §1 create_asset_with_expense: definisi efektif dari
-- 20261129020000_hotfix_asset_on_conflict.sql §1 (termasuk ON CONFLICT
-- ON CONSTRAINT categories_user_id_tipe_name_uniq). Perubahan Sprint 1:
--   (a) cek dompet FOR KEY SHARE di atas DIHAPUS — diganti kunci +
--       cek saldo di bawah, sesudah purchase_amount diketahui;
--   (b) v_balance ditambahkan ke deklarasi.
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
  v_balance numeric;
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

  -- Sprint 1 item 6: kunci dompet FOR UPDATE + cek saldo SETELAH lock,
  -- SEBELUM mutasi apa pun. Cek harus di sini (bukan di atas) karena
  -- purchase_amount baru diketahui sesudah cabang tipe. Dua pembelian
  -- paralel atas dompet yang sama antre di lock ini: yang kedua melihat
  -- saldo pasca-commit yang pertama, jadi hanya satu yang lolos bila
  -- dana tidak cukup untuk keduanya. Helper me-raise 'Wallet not
  -- found' bila dompet tidak ada / bukan milik pemanggil (perilaku lama
  -- dipertahankan; hanya urutan error yang berubah: validasi nominal
  -- kini didahulukan atas cek dompet).
  select public.wallet_balance_locked(p_wallet_id) into v_balance;
  if v_balance < purchase_amount then
    raise exception 'Saldo dompet tidak mencukupi untuk pembelian aset ini.';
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

-- §2 top_up_asset: definisi efektif dari 20261128040000_wave3_database.sql
-- (tidak ada redefinisi sesudahnya). Perubahan Sprint 1:
--   (a) kunci + cek saldo dompet (bila p_wallet_id tidak null) di depan,
--       SEBELUM mutasi apa pun — sebelumnya cek dompet FOR KEY SHARE
--       baru dilakukan di akhir, sesudah aset + riwayat ditulis, dan
--       tanpa cek saldo sama sekali;
--   (b) blok cek dompet lama di akhir DIHAPUS (sudah dicek di depan;
--       lock FOR UPDATE dipegang sampai transaksi selesai, jadi dompet
--       tidak bisa hilang di tengah jalan).
create or replace function public.top_up_asset(
  p_asset_id uuid,
  p_amount numeric,
  p_price numeric default null,
  p_quantity numeric default null,
  p_wallet_id uuid default null,
  p_date date default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  asset_row public.assets%rowtype;
  type_lower text;
  unit_price numeric;
  added_quantity numeric;
  new_quantity numeric;
  v_old_quantity numeric;
  v_old_buy_price numeric;
  v_old_value numeric;
  v_balance numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_amount is null or p_amount <= 0
      or (p_price is not null and p_price < 0)
      or (p_quantity is not null and p_quantity < 0) then
    raise exception 'Invalid top-up amount, price, or quantity';
  end if;

  select *
    into asset_row
    from public.assets
   where id = p_asset_id and user_id = auth.uid()
   for update;

  if not found then
    raise exception 'Asset not found';
  end if;

  -- Sprint 1 item 6: bila ada dompet sumber, kunci FOR UPDATE + cek
  -- saldo SETELAH lock, SEBELUM mutasi apa pun. Tanpa ini dua top-up
  -- paralel (atau top-up paralel dengan transfer/pembelian) atas
  -- dompet yang sama bisa sama-sama lolos dan membuat saldo negatif.
  -- Urutan lock: aset dulu, lalu dompet — sama di semua RPC yang
  -- menyentuh keduanya, jadi tanpa siklus deadlock.
  if p_wallet_id is not null then
    select public.wallet_balance_locked(p_wallet_id) into v_balance;
    if v_balance < p_amount then
      raise exception 'Saldo dompet tidak mencukupi untuk top-up aset ini.';
    end if;
  end if;

  v_old_quantity := asset_row.quantity;
  v_old_buy_price := asset_row.buy_price;
  v_old_value := asset_row.value;

  -- S12: tandai agar trigger riwayat tidak mencatat ganda; baris
  -- riwayat dicatat langsung di bawah — SELALU, tanpa syarat wallet.
  perform set_config('app.asset_history_skip', '1', true);
  perform set_config('app.asset_history_source', 'top_up', true);
  perform set_config('app.asset_history_wallet_id', coalesce(p_wallet_id::text, ''), true);

  type_lower := lower(coalesce(asset_row.type, ''));

  if type_lower in ('crypto', 'emas', 'usd') then
    unit_price := coalesce(
      nullif(p_price, 0),
      case
        when asset_row.quantity > 0 and asset_row.value > 0
          then asset_row.value / asset_row.quantity
        when asset_row.buy_price > 0
          then asset_row.buy_price
        else 0
      end
    );
    added_quantity := coalesce(
      nullif(p_quantity, 0),
      case when unit_price > 0 then p_amount / unit_price else 0 end
    );
    if type_lower = 'crypto' and added_quantity <= 0 then
      raise exception 'Crypto price or quantity is required';
    end if;

    if added_quantity > 0 then
      new_quantity := round(asset_row.quantity + added_quantity, 8);
      update public.assets
         set quantity = new_quantity,
             value = round(asset_row.value + p_amount),
             buy_price = case
               when asset_row.quantity = 0 then round(p_amount / added_quantity, 4)
               when asset_row.buy_price > 0
                 then round((asset_row.quantity * asset_row.buy_price + p_amount) / new_quantity, 4)
               else round((asset_row.value + p_amount) / new_quantity, 4)
             end
       where id = p_asset_id and user_id = auth.uid();
    else
      update public.assets
         set value = round(asset_row.value + p_amount)
       where id = p_asset_id and user_id = auth.uid();
    end if;
  else
    update public.assets
       set value = round(asset_row.value + p_amount)
     where id = p_asset_id and user_id = auth.uid();
  end if;

  -- Nilai baru dibaca ulang (satu-satunya sumber benar setelah UPDATE).
  select *
    into asset_row
    from public.assets
   where id = p_asset_id and user_id = auth.uid();

  -- S12: JEJAK SELALU DICATAT — tidak dibungkus `if p_wallet_id is not null`.
  insert into public.asset_value_history
    (user_id, asset_id, asset_name, source,
     old_quantity, new_quantity, old_buy_price, new_buy_price,
     old_value, new_value, wallet_id)
  values
    (auth.uid(), p_asset_id, asset_row.name, 'top_up',
     v_old_quantity, asset_row.quantity, v_old_buy_price, asset_row.buy_price,
     v_old_value, asset_row.value, p_wallet_id);

  if p_wallet_id is not null then
    -- Dompet sudah dikunci + dicek saldonya di atas (sebelum mutasi);
    -- di sini tinggal mencatat transfer keluarnya.
    insert into public.transfers
      (user_id, tanggal, kind, from_wallet, to_wallet, nominal, keterangan)
    values
      (auth.uid(), coalesce(p_date, current_date), 'investasi', p_wallet_id, null, p_amount,
       'Top-up ' || asset_row.name);
  end if;
end;
$$;

revoke all on function public.top_up_asset(uuid, numeric, numeric, numeric, uuid, date) from public, anon;
grant execute on function public.top_up_asset(uuid, numeric, numeric, numeric, uuid, date) to authenticated;

-- §3 liquidate_asset: definisi efektif dari
-- 20261129020000_hotfix_asset_on_conflict.sql §2 (termasuk ON CONFLICT
-- ON CONSTRAINT categories_user_id_tipe_name_uniq). Perubahan Sprint 1:
--   dompet tujuan FOR KEY SHARE -> FOR UPDATE. Pencairan adalah uang
--   MASUK, jadi tidak butuh cek saldo — tapi lock FOR UPDATE membuat
--   pengeluaran paralel atas dompet yang sama menyerikan diri terhadap
--   pencairan ini: mereka melihat saldo sesudah pencairan commit,
--   bukan saldo basi sebelum pencairan. (FOR KEY SHARE tidak
--   berkonflik dengan FOR UPDATE, jadi tanpa perubahan ini pencairan
--   dan pengeluaran bisa saling mendahului tanpa antre.)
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
    -- Sprint 1 item 6: FOR UPDATE, bukan FOR KEY SHARE (lihat catatan
    -- di kepala §3). Urutan lock: aset dulu, lalu dompet — sama dengan
    -- top_up_asset, jadi tanpa siklus deadlock.
    perform 1
      from public.wallets
     where public.wallets.id = p_wallet_id and user_id = auth.uid()
     for update;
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

-- §4 contribute_to_goal: definisi efektif dari
-- 20261128040000_wave3_database.sql (tidak ada redefinisi sesudahnya).
-- Perubahan Sprint 1:
--   (a) kunci + cek saldo dompet (bila p_wallet_id tidak null) di depan,
--       SEBELUM mutasi apa pun — sebelumnya cek dompet FOR KEY SHARE
--       baru dilakukan di akhir, sesudah goal + riwayat ditulis, dan
--       tanpa cek saldo sama sekali;
--   (b) blok cek dompet lama di akhir DIHAPUS (sudah dicek di depan).
create or replace function public.contribute_to_goal(
  p_goal_id uuid,
  p_amount numeric,
  p_wallet_id uuid default null,
  p_date date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  goal_row public.financial_goals%rowtype;
  tx_row public.transactions%rowtype;
  contrib_amount numeric := round(coalesce(p_amount, 0), 2);
  has_tx boolean := false;
  v_old_target numeric;
  v_old_current numeric;
  v_balance numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if contrib_amount <= 0 then
    raise exception 'Nominal alokasi target harus lebih dari nol.';
  end if;

  select *
    into goal_row
    from public.financial_goals
   where id = p_goal_id and user_id = auth.uid()
   for update;

  if not found then
    raise exception 'Target keuangan tidak ditemukan.';
  end if;

  -- Sprint 1 item 6: bila ada dompet sumber, kunci FOR UPDATE + cek
  -- saldo SETELAH lock, SEBELUM mutasi apa pun. Tanpa ini dua alokasi
  -- paralel (atau alokasi paralel dengan transfer/pembelian) atas
  -- dompet yang sama bisa sama-sama lolos dan membuat saldo negatif.
  -- Urutan lock: goal dulu, lalu dompet — konsisten di semua RPC.
  if p_wallet_id is not null then
    select public.wallet_balance_locked(p_wallet_id) into v_balance;
    if v_balance < contrib_amount then
      raise exception 'Saldo dompet tidak mencukupi untuk alokasi target ini.';
    end if;
  end if;

  v_old_target := goal_row.target_amount;
  v_old_current := goal_row.current_amount;

  -- S12: tandai agar trigger riwayat tidak mencatat ganda.
  perform set_config('app.goal_history_skip', '1', true);
  perform set_config('app.goal_history_source', 'goal', true);

  update public.financial_goals
     set current_amount = current_amount + contrib_amount
   where id = p_goal_id and user_id = auth.uid()
   returning * into goal_row;

  -- S12: JEJAK SELALU DICATAT — tidak dibungkus `if p_wallet_id is not null`.
  insert into public.financial_goal_history
    (user_id, goal_id, goal_name, source,
     old_target_amount, new_target_amount,
     old_current_amount, new_current_amount, actor)
  values
    (auth.uid(), p_goal_id, goal_row.name, 'goal',
     v_old_target, goal_row.target_amount,
     v_old_current, goal_row.current_amount, auth.uid());

  if p_wallet_id is not null then
    -- Dompet sudah dikunci + dicek saldonya di atas (sebelum mutasi);
    -- di sini tinggal mencatat transaksi pengeluarannya.
    insert into public.categories (user_id, tipe, name)
    values (auth.uid(), 'pengeluaran', 'Tabungan & Target')
    on conflict (user_id, tipe, name) do nothing;

    insert into public.transactions
      (user_id, tanggal, tipe, kategori, nominal, keterangan, source, wallet_id)
    values
      (auth.uid(), coalesce(p_date, current_date), 'Pengeluaran', 'Tabungan & Target',
       contrib_amount, 'Alokasi target: ' || goal_row.name, 'web', p_wallet_id)
    returning * into tx_row;
    has_tx := true;
  end if;

  return jsonb_build_object(
    'goal', jsonb_build_object(
      'id', goal_row.id,
      'name', goal_row.name,
      'targetAmount', goal_row.target_amount,
      'currentAmount', goal_row.current_amount,
      'targetDate', coalesce(to_char(goal_row.target_date, 'YYYY-MM-DD'), '')
    ),
    'transaction', case
      when has_tx then jsonb_build_object(
        'id', tx_row.id,
        'tanggal', to_char(tx_row.tanggal, 'YYYY-MM-DD'),
        'tipe', tx_row.tipe,
        'kategori', tx_row.kategori,
        'nominal', tx_row.nominal,
        'keterangan', tx_row.keterangan,
        'walletId', coalesce(tx_row.wallet_id::text, '')
      )
      else null
    end
  );
end;
$$;

revoke all on function public.contribute_to_goal(uuid, numeric, uuid, date) from public, anon;
grant execute on function public.contribute_to_goal(uuid, numeric, uuid, date) to authenticated;

-- §5 restore_backup: definisi efektif dari
-- 20261128060000_wave3_restore_rpc.sql. Perubahan Sprint 1:
--   kunci SEMUA dompet di peta (urutan id menaik) SEBELUM insert apa
--   pun — sebelumnya cek saldo per-transfer memakai SELECT biasa
--   tanpa lock, jadi balapan dengan pengeluaran paralel. Cek saldo
--   per-transfer yang sudah ada TIDAK diubah (tetap sesudah transaksi
--   backup masuk, karena saldo turunan transfer dihitung dari saldo
--   awal + transaksi); kini cek itu berjalan di bawah lock.
--   Urutan lock id menaik = urutan yang dipakai
--   transfer_between_wallets, jadi tanpa siklus deadlock dengan
--   transfer. Restore adalah operasi manual yang jarang — dompet
--   yang terkunci selama restore berjalan dapat diterima.
create or replace function public.restore_backup(p_payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_wallets jsonb := coalesce(p_payload -> 'wallets', '[]'::jsonb);
  v_categories jsonb := coalesce(p_payload -> 'categories', '[]'::jsonb);
  v_entities jsonb := coalesce(p_payload -> 'entities', '[]'::jsonb);
  v_transactions jsonb := coalesce(p_payload -> 'transactions', '[]'::jsonb);
  v_transfers jsonb := coalesce(p_payload -> 'transfers', '[]'::jsonb);
  v_budgets jsonb := coalesce(p_payload -> 'budgets', '[]'::jsonb);
  v_goals jsonb := coalesce(p_payload -> 'goals', '[]'::jsonb);
  v_recurring jsonb := coalesce(p_payload -> 'recurring', '[]'::jsonb);
  v_assets jsonb := coalesce(p_payload -> 'assets', '[]'::jsonb);
  v_due jsonb := coalesce(p_payload -> 'debtDueDates', '{}'::jsonb);
  v_ins_wallets int := 0;
  v_ins_categories int := 0;
  v_ins_entities int := 0;
  v_ins_tx int := 0;
  v_ins_transfers int := 0;
  v_ins_budgets int := 0;
  v_ins_goals int := 0;
  v_ins_recurring int := 0;
  v_ins_assets int := 0;
  v_n int;
  v_wallet_id uuid;
  v_from_id uuid;
  v_to_id uuid;
  v_balance numeric;
  v_default_wallet_id uuid;
  r record;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Payload restore tidak valid.';
  end if;

  -- ---- Dompet: insert (ON CONFLICT nama -> pakai yang sudah ada) ----
  -- Peta nama -> id disimpan di tabel temporer transaksi ini.
  create temp table if not exists _restore_wallet_map (wallet_name text primary key, wallet_id uuid) on commit drop;
  truncate _restore_wallet_map;
  for r in select * from jsonb_array_elements(v_wallets) loop
    if btrim(coalesce(r.value ->> 'name', '')) = '' then
      raise exception 'Nama dompet pada backup tidak valid.';
    end if;
    if coalesce((r.value ->> 'kind'), 'bank') not in ('bank', 'cash', 'ewallet') then
      raise exception 'Jenis dompet tidak valid: %', coalesce(r.value ->> 'kind', '');
    end if;
    if coalesce((r.value ->> 'openingBalance')::numeric, 0) < 0
       or coalesce((r.value ->> 'openingBalance')::numeric, 0) > 999999999999.99 then
      raise exception 'Saldo awal dompet tidak valid.';
    end if;
    insert into public.wallets (user_id, name, kind, opening_balance)
    values (v_uid, btrim(r.value ->> 'name'), coalesce(r.value ->> 'kind', 'bank'),
            coalesce((r.value ->> 'openingBalance')::numeric, 0))
    on conflict (user_id, name) do nothing;
    get diagnostics v_n = row_count;
    v_ins_wallets := v_ins_wallets + v_n;
    select w.id into v_wallet_id from public.wallets w
     where w.user_id = v_uid and w.name = btrim(r.value ->> 'name');
    insert into _restore_wallet_map (wallet_name, wallet_id)
    values (btrim(r.value ->> 'name'), v_wallet_id)
    on conflict (wallet_name) do nothing;
  end loop;
  -- Dompet yang sudah ada di akun (tidak ada di payload) tetap bisa
  -- dirujuk transaksi backup bila namanya cocok.
  insert into _restore_wallet_map (wallet_name, wallet_id)
  select w.name, w.id from public.wallets w where w.user_id = v_uid
  on conflict (wallet_name) do nothing;
  select m.wallet_id into v_default_wallet_id
    from _restore_wallet_map m
    join public.wallets w on w.id = m.wallet_id
   order by w.sort, w.name limit 1;

  -- Sprint 1 item 6: kunci SEMUA dompet di peta (urutan id menaik)
  -- SEBELUM insert apa pun. Pengeluaran paralel atas dompet mana pun
  -- di sini antre sampai restore commit/rollback, jadi cek saldo
  -- per-transfer di bawah selalu melihat keadaan terakhir.
  perform 1
    from public.wallets as w
   where w.user_id = v_uid
     and w.id in (select m.wallet_id from _restore_wallet_map m)
   order by w.id
   for update;

  -- ---- Kategori ----
  for r in select * from jsonb_array_elements(v_categories) loop
    if coalesce(r.value ->> 'tipe', '') not in ('Pemasukan', 'Pengeluaran', 'pemasukan', 'pengeluaran') then
      raise exception 'Tipe kategori tidak valid.';
    end if;
    if btrim(coalesce(r.value ->> 'name', '')) = '' then
      raise exception 'Nama kategori pada backup tidak valid.';
    end if;
    insert into public.categories (user_id, tipe, name)
    values (v_uid, lower(btrim(r.value ->> 'tipe')), btrim(r.value ->> 'name'))
    on conflict (user_id, tipe, name) do nothing;
    get diagnostics v_n = row_count;
    v_ins_categories := v_ins_categories + v_n;
  end loop;

  -- ---- Entitas (registry utang/piutang) ----
  for r in select * from jsonb_array_elements(v_entities) loop
    if coalesce(r.value ->> 'grp', '') not in ('UtangApp', 'UtangPerson', 'Piutang') then
      raise exception 'Grup entitas tidak valid: %', coalesce(r.value ->> 'grp', '');
    end if;
    if btrim(coalesce(r.value ->> 'name', '')) = '' then
      raise exception 'Nama entitas pada backup tidak valid.';
    end if;
    insert into public.entities (user_id, grp, name)
    values (v_uid, r.value ->> 'grp', btrim(r.value ->> 'name'))
    on conflict (user_id, grp, name) do nothing;
    get diagnostics v_n = row_count;
    v_ins_entities := v_ins_entities + v_n;
  end loop;

  -- ---- Transaksi (dedup: legacy_id, lalu fingerprint lengkap) ----
  for r in select * from jsonb_array_elements(v_transactions) loop
    if coalesce(r.value ->> 'tanggal', '') !~ '^\d{4}-\d{2}-\d{2}$'
       or coalesce(r.value ->> 'tipe', '') not in ('Pemasukan', 'Pengeluaran')
       or btrim(coalesce(r.value ->> 'kategori', '')) = ''
       or coalesce((r.value ->> 'nominal')::numeric, 0) <= 0
       or coalesce((r.value ->> 'nominal')::numeric, 0) > 999999999999.99 then
      raise exception 'Transaksi pada backup tidak valid (tanggal/tipe/kategori/nominal).';
    end if;
    -- Resolusi dompet BERDASARKAN NAMA; nama yang tidak dikenal
    -- menggagalkan SELURUH restore (atomic), bukan dialihkan diam-diam.
    if coalesce(r.value ->> 'walletName', '') <> '' then
      select m.wallet_id into v_wallet_id from _restore_wallet_map m
       where m.wallet_name = btrim(r.value ->> 'walletName');
      if v_wallet_id is null then
        raise exception 'Dompet tidak ditemukan: %', btrim(r.value ->> 'walletName');
      end if;
    else
      v_wallet_id := v_default_wallet_id;
    end if;
    insert into public.transactions (user_id, tanggal, tipe, kategori, nominal, keterangan, wallet_id, legacy_id, source)
    select v_uid, (r.value ->> 'tanggal')::date, r.value ->> 'tipe',
           btrim(r.value ->> 'kategori'), (r.value ->> 'nominal')::numeric,
           coalesce(r.value ->> 'keterangan', ''), v_wallet_id,
           nullif(btrim(coalesce(r.value ->> 'legacyId', '')), ''), 'import'
    where not exists (
      select 1 from public.transactions t where t.user_id = v_uid
        and ((r.value ->> 'legacyId') is not null and btrim(r.value ->> 'legacyId') <> ''
             and t.legacy_id = btrim(r.value ->> 'legacyId'))
    )
    and not exists (
      select 1 from public.transactions t where t.user_id = v_uid
        and t.tanggal = (r.value ->> 'tanggal')::date
        and t.tipe = r.value ->> 'tipe'
        and lower(btrim(t.kategori)) = lower(btrim(r.value ->> 'kategori'))
        and t.nominal = (r.value ->> 'nominal')::numeric
        and lower(btrim(t.keterangan)) = lower(btrim(coalesce(r.value ->> 'keterangan', '')))
        and coalesce(t.wallet_id, v_default_wallet_id) = coalesce(v_wallet_id, v_default_wallet_id)
    );
    get diagnostics v_n = row_count;
    v_ins_tx := v_ins_tx + v_n;
  end loop;

  -- ---- Transfer (dedup: legacy_id, lalu fingerprint; cek saldo) ----
  for r in select * from jsonb_array_elements(v_transfers) loop
    if coalesce(r.value ->> 'tanggal', '') !~ '^\d{4}-\d{2}-\d{2}$'
       or coalesce(r.value ->> 'kind', 'transfer') not in ('transfer', 'tarik_tunai', 'investasi')
       or coalesce((r.value ->> 'nominal')::numeric, 0) <= 0
       or coalesce((r.value ->> 'nominal')::numeric, 0) > 999999999999.99
       or coalesce((r.value ->> 'fee')::numeric, 0) < 0 then
      raise exception 'Transfer pada backup tidak valid (tanggal/jenis/nominal/biaya).';
    end if;
    v_from_id := null;
    v_to_id := null;
    if coalesce(r.value ->> 'fromWalletName', '') <> '' then
      select m.wallet_id into v_from_id from _restore_wallet_map m
       where m.wallet_name = btrim(r.value ->> 'fromWalletName');
      if v_from_id is null then
        raise exception 'Dompet asal transfer tidak ditemukan: %', btrim(r.value ->> 'fromWalletName');
      end if;
    end if;
    if coalesce(r.value ->> 'toWalletName', '') <> '' then
      select m.wallet_id into v_to_id from _restore_wallet_map m
       where m.wallet_name = btrim(r.value ->> 'toWalletName');
      if v_to_id is null then
        raise exception 'Dompet tujuan transfer tidak ditemukan: %', btrim(r.value ->> 'toWalletName');
      end if;
    end if;
    if v_from_id is null then
      raise exception 'Transfer pada backup tanpa dompet asal.';
    end if;
    if v_from_id = v_to_id and (r.value ->> 'kind') <> 'investasi' then
      raise exception 'Transfer dengan dompet asal dan tujuan yang sama.';
    end if;
    -- Cek saldo SETELAH transaksi backup masuk (saldo turunan).
    -- Sprint 1 item 6: cek ini kini berjalan di bawah lock FOR UPDATE
    -- atas semua dompet (di atas), jadi tidak lagi balapan dengan
    -- pengeluaran paralel.
    select coalesce(w.opening_balance, 0)
         + coalesce((select sum(case
             when t.kategori ilike 'piutang%' then (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
             when t.kategori ilike 'utang%' then (case when t.tipe = 'Pemasukan' then 0 else -t.nominal end)
             else (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end) end)
             from public.transactions t where t.user_id = v_uid
              and coalesce(t.wallet_id, v_default_wallet_id) = v_from_id), 0)
         + coalesce((select sum(case
             when x.to_wallet = v_from_id then x.nominal
             when x.from_wallet = v_from_id then -(x.nominal + x.fee) else 0 end)
             from public.transfers x where x.user_id = v_uid
              and (x.from_wallet = v_from_id or x.to_wallet = v_from_id)), 0)
      into v_balance from public.wallets w where w.id = v_from_id;
    if v_balance is null or v_balance < (r.value ->> 'nominal')::numeric + coalesce((r.value ->> 'fee')::numeric, 0) then
      raise exception 'Saldo dompet asal tidak mencukupi untuk transfer pada backup.';
    end if;
    insert into public.transfers (user_id, tanggal, kind, from_wallet, to_wallet, nominal, fee, keterangan, legacy_id)
    select v_uid, (r.value ->> 'tanggal')::date, coalesce(r.value ->> 'kind', 'transfer'),
           v_from_id, v_to_id, (r.value ->> 'nominal')::numeric,
           coalesce((r.value ->> 'fee')::numeric, 0), coalesce(r.value ->> 'keterangan', ''),
           nullif(btrim(coalesce(r.value ->> 'legacyId', '')), '')
    where not exists (
      select 1 from public.transfers x where x.user_id = v_uid
        and ((r.value ->> 'legacyId') is not null and btrim(r.value ->> 'legacyId') <> ''
             and x.legacy_id = btrim(r.value ->> 'legacyId'))
    )
    and not exists (
      select 1 from public.transfers x where x.user_id = v_uid
        and x.tanggal = (r.value ->> 'tanggal')::date
        and x.kind = coalesce(r.value ->> 'kind', 'transfer')
        and coalesce(x.from_wallet, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_from_id, '00000000-0000-0000-0000-000000000000'::uuid)
        and coalesce(x.to_wallet, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_to_id, '00000000-0000-0000-0000-000000000000'::uuid)
        and x.nominal = (r.value ->> 'nominal')::numeric
        and x.fee = coalesce((r.value ->> 'fee')::numeric, 0)
        and lower(btrim(x.keterangan)) = lower(btrim(coalesce(r.value ->> 'keterangan', '')))
    );
    get diagnostics v_n = row_count;
    v_ins_transfers := v_ins_transfers + v_n;
  end loop;

  -- ---- Budget ----
  for r in select * from jsonb_array_elements(v_budgets) loop
    if coalesce(r.value ->> 'bulan', '') !~ '^\d{4}-(0[1-9]|1[0-2])$'
       or btrim(coalesce(r.value ->> 'kategori', '')) = ''
       or coalesce((r.value ->> 'jumlah')::numeric, -1) < 0
       or coalesce((r.value ->> 'jumlah')::numeric, 0) > 999999999999.99 then
      raise exception 'Budget pada backup tidak valid (bulan/kategori/jumlah).';
    end if;
    insert into public.budgets (user_id, kategori, bulan, jumlah)
    values (v_uid, btrim(r.value ->> 'kategori'), r.value ->> 'bulan', (r.value ->> 'jumlah')::numeric)
    on conflict (user_id, kategori, bulan) do nothing;
    get diagnostics v_n = row_count;
    v_ins_budgets := v_ins_budgets + v_n;
  end loop;

  -- ---- Target keuangan (goals) ----
  for r in select * from jsonb_array_elements(v_goals) loop
    if btrim(coalesce(r.value ->> 'name', '')) = ''
       or coalesce((r.value ->> 'targetAmount')::numeric, 0) <= 0
       or coalesce((r.value ->> 'targetAmount')::numeric, 0) > 999999999999.99
       or coalesce((r.value ->> 'currentAmount')::numeric, 0) < 0 then
      raise exception 'Target keuangan pada backup tidak valid.';
    end if;
    insert into public.financial_goals (user_id, name, target_amount, current_amount, target_date)
    select v_uid, btrim(r.value ->> 'name'), (r.value ->> 'targetAmount')::numeric,
           coalesce((r.value ->> 'currentAmount')::numeric, 0),
           case when coalesce(r.value ->> 'targetDate', '') ~ '^\d{4}-\d{2}-\d{2}$'
                then (r.value ->> 'targetDate')::date else null end
    where not exists (
      select 1 from public.financial_goals g where g.user_id = v_uid
        and lower(btrim(g.name)) = lower(btrim(r.value ->> 'name'))
        and g.target_amount = (r.value ->> 'targetAmount')::numeric
    );
    get diagnostics v_n = row_count;
    v_ins_goals := v_ins_goals + v_n;
  end loop;

  -- ---- Jadwal rutin (recurring) ----
  for r in select * from jsonb_array_elements(v_recurring) loop
    if coalesce(r.value ->> 'tipe', '') not in ('Pemasukan', 'Pengeluaran')
       or btrim(coalesce(r.value ->> 'kategori', '')) = ''
       or coalesce((r.value ->> 'nominal')::numeric, 0) <= 0
       or coalesce((r.value ->> 'dayOfMonth')::int, 0) < 1
       or coalesce((r.value ->> 'dayOfMonth')::int, 0) > 31 then
      raise exception 'Jadwal rutin pada backup tidak valid.';
    end if;
    insert into public.recurring (user_id, tipe, kategori, nominal, keterangan, day_of_month, active)
    select v_uid, r.value ->> 'tipe', btrim(r.value ->> 'kategori'),
           (r.value ->> 'nominal')::numeric, coalesce(r.value ->> 'keterangan', ''),
           (r.value ->> 'dayOfMonth')::int, coalesce((r.value ->> 'active')::boolean, true)
    where not exists (
      select 1 from public.recurring x where x.user_id = v_uid
        and x.tipe = r.value ->> 'tipe'
        and lower(btrim(x.kategori)) = lower(btrim(r.value ->> 'kategori'))
        and x.nominal = (r.value ->> 'nominal')::numeric
        and x.day_of_month = (r.value ->> 'dayOfMonth')::int
    );
    get diagnostics v_n = row_count;
    v_ins_recurring := v_ins_recurring + v_n;
  end loop;

  -- ---- Aset ----
  for r in select * from jsonb_array_elements(v_assets) loop
    if btrim(coalesce(r.value ->> 'name', '')) = '' then
      raise exception 'Nama aset pada backup tidak valid.';
    end if;
    insert into public.assets (user_id, name, type, symbol, quantity, buy_price, value)
    select v_uid, btrim(r.value ->> 'name'),
           case when coalesce(r.value ->> 'type', '') in ('Crypto', 'Emas', 'USD', 'Saham', 'Cash', 'Other')
                then r.value ->> 'type' else 'Other' end,
           upper(btrim(coalesce(r.value ->> 'symbol', ''))),
           greatest(0, coalesce((r.value ->> 'quantity')::numeric, 0)),
           greatest(0, coalesce((r.value ->> 'buyPrice')::numeric, 0)),
           greatest(0, coalesce((r.value ->> 'value')::numeric, 0))
    where not exists (
      select 1 from public.assets a where a.user_id = v_uid
        and lower(btrim(a.type)) = lower(btrim(coalesce(r.value ->> 'type', 'Other')))
        and lower(btrim(a.name)) = lower(btrim(r.value ->> 'name'))
        and upper(btrim(a.symbol)) = upper(btrim(coalesce(r.value ->> 'symbol', '')))
    );
    get diagnostics v_n = row_count;
    v_ins_assets := v_ins_assets + v_n;
  end loop;

  -- ---- Jatuh tempo utang (settings.debtDueDates, digabung) ----
  if jsonb_typeof(v_due) = 'object' and v_due <> '{}'::jsonb then
    -- Validasi: setiap nilai harus tanggal valid.
    for r in select * from jsonb_each(v_due) loop
      if coalesce(r.value #>> '{}', '') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'Tanggal jatuh tempo utang tidak valid.';
      end if;
    end loop;
    insert into public.settings (user_id, key, value)
    values (v_uid, 'debtDueDates', v_due::text)
    on conflict (user_id, key) do update
      set value = (coalesce((settings.value)::jsonb, '{}'::jsonb) || excluded.value::jsonb)::text;
  end if;

  return jsonb_build_object(
    'inserted', jsonb_build_object(
      'wallets', v_ins_wallets, 'categories', v_ins_categories,
      'entities', v_ins_entities, 'transactions', v_ins_tx,
      'transfers', v_ins_transfers, 'budgets', v_ins_budgets,
      'goals', v_ins_goals, 'recurring', v_ins_recurring,
      'assets', v_ins_assets),
    'total', jsonb_build_object(
      'wallets', jsonb_array_length(v_wallets),
      'categories', jsonb_array_length(v_categories),
      'entities', jsonb_array_length(v_entities),
      'transactions', jsonb_array_length(v_transactions),
      'transfers', jsonb_array_length(v_transfers),
      'budgets', jsonb_array_length(v_budgets),
      'goals', jsonb_array_length(v_goals),
      'recurring', jsonb_array_length(v_recurring),
      'assets', jsonb_array_length(v_assets))
  );
end;
$$;

revoke all on function public.restore_backup(jsonb) from public, anon;
grant execute on function public.restore_backup(jsonb) to authenticated;

commit;
