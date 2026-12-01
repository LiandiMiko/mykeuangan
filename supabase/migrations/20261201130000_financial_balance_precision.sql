-- Preserve financial rules and existing function privileges; no historical DML.
begin;
set local lock_timeout = '5s';
-- Read-only calculation. Caller retains responsibility for wallet row locks.
create or replace function public.wallet_balance_amount(p_user_id uuid,p_wallet_id uuid)
returns numeric language plpgsql security invoker set search_path = '' as $$
declare
  v_balance numeric;
  v_default_wallet_id uuid;
begin
  select w.id into v_default_wallet_id from public.wallets w
    where w.user_id=p_user_id order by w.sort,w.name limit 1;
  select coalesce(w.opening_balance,0)
    + coalesce((select sum(case
      when t.kategori ilike 'piutang%' then (case when t.tipe='Pemasukan' then t.nominal else -t.nominal end)
      when t.kategori ilike 'utang%' then (case when t.tipe='Pemasukan' then 0 else -t.nominal end)
      else (case when t.tipe='Pemasukan' then t.nominal else -t.nominal end)
      end) from public.transactions t where t.user_id=p_user_id
      and coalesce(t.wallet_id,v_default_wallet_id)=p_wallet_id),0)
    + coalesce((select sum(case
      when x.to_wallet=p_wallet_id then x.nominal
      when x.from_wallet=p_wallet_id then -(x.nominal+x.fee)
      else 0 end) from public.transfers x where x.user_id=p_user_id
      and (x.from_wallet=p_wallet_id or x.to_wallet=p_wallet_id)),0)
    into v_balance from public.wallets w where w.id=p_wallet_id and w.user_id=p_user_id;
  return v_balance;
end;
$$;
revoke all on function public.wallet_balance_amount(uuid,uuid) from public,anon;
grant execute on function public.wallet_balance_amount(uuid,uuid) to authenticated,service_role;

CREATE OR REPLACE FUNCTION public.wallet_balance_locked(p_wallet_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SET search_path TO 'public'
as $$
declare
  v_uid uuid := auth.uid();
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

  select public.wallet_balance_amount(v_uid,p_wallet_id) into v_balance;

  if v_balance is null then
    raise exception 'Wallet not found';
  end if;
  return v_balance;
end;
$$;

CREATE OR REPLACE FUNCTION public.validate_new_transfer_balance()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
as $$
declare
  v_balance numeric;
begin
  -- Source wallet already locked by BEFORE INSERT trigger.
  select public.wallet_balance_amount(new.user_id,new.from_wallet) into v_balance;
  if v_balance is null or v_balance < 0 then
    raise exception 'Saldo dompet asal tidak mencukupi untuk transfer ini.' using errcode = '23514';
  end if;
  return null;
end;
$$;

CREATE OR REPLACE FUNCTION public.transfer_between_wallets(p_from uuid, p_to uuid, p_nominal numeric, p_fee numeric, p_tanggal date, p_keterangan text, p_idempotency_key text)
 RETURNS TABLE(id uuid, tanggal date, kind text, from_wallet uuid, to_wallet uuid, nominal numeric, fee numeric, keterangan text)
 LANGUAGE plpgsql
 SET search_path TO 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_kind text;
  v_nominal numeric := coalesce(p_nominal, 0);
  v_fee numeric := coalesce(p_fee, 0);
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_existing public.transfers%rowtype;
  v_from public.wallets%rowtype;
  v_to public.wallets%rowtype;
  v_from_balance numeric;
  v_first_id uuid;
  v_second_id uuid;
  v_first_row public.wallets%rowtype;
  v_second_row public.wallets%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if p_from is null then
    raise exception 'Dompet asal wajib diisi.';
  end if;
  if p_from = p_to then
    raise exception 'Pilih dompet asal dan tujuan yang berbeda';
  end if;
  if v_nominal <= 0 or v_nominal > 999999999999.99 then
    raise exception 'Nominal harus lebih dari 0 dan tidak melebihi Rp 999.999.999.999,99.';
  end if;
  if v_fee < 0 or v_fee > 999999999999.99 then
    raise exception 'Biaya transfer tidak valid.';
  end if;
  if p_tanggal is null then
    raise exception 'Tanggal transfer tidak valid.';
  end if;
  v_kind := case when p_to is null then 'investasi' else 'transfer' end;

  -- Idempotency (pola Wave 2.5): retry dengan kunci yang sama adalah
  -- no-op — kembalikan baris yang sudah ada, jangan insert lagi.
  if v_key is not null then
    select * into v_existing
      from public.transfers
     where user_id = v_uid and idempotency_key = v_key;
    if found then
      return query select v_existing.id, v_existing.tanggal, v_existing.kind,
        v_existing.from_wallet, v_existing.to_wallet, v_existing.nominal,
        v_existing.fee, v_existing.keterangan;
      return;
    end if;
  end if;

  -- Kunci kedua dompet FOR UPDATE dalam urutan id (deadlock-safe).
  -- Urutan deterministik: transfer bersamaan atas dompet yang sama
  -- antre pada lock yang sama, jadi cek saldo di bawah ini selalu
  -- melihat transfer lain yang sudah commit.
  if p_to is null then
    select * into v_from from public.wallets as w where w.id = p_from for update;
    if not found or v_from.user_id <> v_uid then
      raise exception 'Dompet asal tidak ditemukan atau bukan milik Anda.';
    end if;
  else
    v_first_id := least(p_from, p_to);
    v_second_id := greatest(p_from, p_to);
    select * into v_first_row from public.wallets as w where w.id = v_first_id for update;
    if not found then
      raise exception 'Dompet tidak ditemukan atau bukan milik Anda.';
    end if;
    select * into v_second_row from public.wallets as w where w.id = v_second_id for update;
    if not found then
      raise exception 'Dompet tidak ditemukan atau bukan milik Anda.';
    end if;
    if v_first_row.user_id <> v_uid or v_second_row.user_id <> v_uid then
      raise exception 'Dompet tidak ditemukan atau bukan milik Anda.';
    end if;
    -- Tetapkan asal/tujuan berdasarkan id, bukan urutan lock.
    if v_first_row.id = p_from then
      v_from := v_first_row;
      v_to := v_second_row;
    else
      v_from := v_second_row;
      v_to := v_first_row;
    end if;
  end if;

  select public.wallet_balance_amount(v_uid,p_from) into v_from_balance;

  if v_from_balance is null then
    raise exception 'Dompet asal tidak ditemukan atau bukan milik Anda.';
  end if;
  if v_from_balance < v_nominal + v_fee then
    raise exception 'Saldo dompet asal tidak mencukupi untuk transfer ini.';
  end if;

  insert into public.transfers (user_id, tanggal, kind, from_wallet, to_wallet, nominal, fee, keterangan, idempotency_key)
  values (v_uid, p_tanggal, v_kind, p_from, p_to, v_nominal, v_fee, coalesce(p_keterangan, ''), v_key)
  returning transfers.id, transfers.tanggal, transfers.kind,
    transfers.from_wallet, transfers.to_wallet, transfers.nominal,
    transfers.fee, transfers.keterangan
  into id, tanggal, kind, from_wallet, to_wallet, nominal, fee, keterangan;
  return next;
  return;
exception
  when unique_violation then
    -- Balapan insert dengan kunci idempotency yang sama: ambil baris
    -- yang menang, jangan lempar duplikat ke klien.
    if v_key is not null then
      select * into v_existing
        from public.transfers
       where user_id = v_uid and idempotency_key = v_key;
      if found then
        return query select v_existing.id, v_existing.tanggal, v_existing.kind,
          v_existing.from_wallet, v_existing.to_wallet, v_existing.nominal,
          v_existing.fee, v_existing.keterangan;
        return;
      end if;
    end if;
    raise;
end;
$$;

CREATE OR REPLACE FUNCTION public.top_up_asset(p_asset_id uuid, p_amount numeric, p_price numeric DEFAULT NULL::numeric, p_quantity numeric DEFAULT NULL::numeric, p_wallet_id uuid DEFAULT NULL::uuid, p_date date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
  if not public.is_active_user() then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0
      or (p_price is not null and p_price < 0)
      or (p_quantity is not null and p_quantity < 0) then
    raise exception 'Invalid top-up amount, price, or quantity';
  end if;

  -- Normalize once to the same scale as asset value and transfer nominal.
  p_amount := round(p_amount, 2);
  if p_amount <= 0 then
    raise exception 'Nominal top-up setelah pembulatan harus lebih dari nol.';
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
      new_quantity := round(asset_row.quantity + added_quantity, 12);
      added_quantity := new_quantity - asset_row.quantity;
      if added_quantity <= 0 then
        raise exception 'Quantity top-up terlalu kecil untuk presisi aset.';
      end if;
      update public.assets
         set quantity = new_quantity,
             value = round(asset_row.value + p_amount, 2),
             buy_price = case
               when asset_row.quantity = 0 then round(p_amount / added_quantity, 4)
               when asset_row.buy_price > 0
                 then round((asset_row.quantity * asset_row.buy_price + p_amount) / new_quantity, 4)
               else round((asset_row.value + p_amount) / new_quantity, 4)
             end
       where id = p_asset_id and user_id = auth.uid();
    else
      update public.assets
         set value = round(asset_row.value + p_amount, 2)
       where id = p_asset_id and user_id = auth.uid();
    end if;
  else
    update public.assets
       set value = round(asset_row.value + p_amount, 2)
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

CREATE OR REPLACE FUNCTION public.liquidate_asset(p_asset_id uuid, p_amount numeric, p_quantity numeric DEFAULT NULL::numeric, p_wallet_id uuid DEFAULT NULL::uuid, p_date date DEFAULT NULL::date)
 RETURNS TABLE(id uuid, tanggal date, tipe text, kategori text, nominal numeric, keterangan text, wallet_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
  if not public.is_active_user() then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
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

  if sell_amount > round(asset_row.value, 2) then
    raise exception 'Nominal pencairan melebihi nilai aset saat ini.';
  end if;

  if lower(coalesce(asset_row.type, '')) in ('crypto', 'emas', 'usd')
      and p_quantity is not null and p_quantity > asset_row.quantity then
    raise exception 'Quantity pencairan melebihi jumlah aset saat ini.';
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
      sold_qty := round(p_quantity, 12);
    elsif asset_row.value > 0 then
      sold_qty := least(asset_row.quantity, asset_row.quantity * (sell_amount / asset_row.value));
    end if;
    remaining_qty := greatest(0, round(asset_row.quantity - sold_qty, 12));
    if remaining_qty = asset_row.quantity then
      raise exception 'Quantity pencairan terlalu kecil untuk presisi aset.';
    end if;
    -- Do not silently discard residual quantity or residual value.
    if (remaining_val = 0) <> (remaining_qty = 0) then
      raise exception 'Nominal dan quantity pencairan penuh tidak konsisten.';
    end if;

    if remaining_val = 0 and remaining_qty = 0 then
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
commit;
