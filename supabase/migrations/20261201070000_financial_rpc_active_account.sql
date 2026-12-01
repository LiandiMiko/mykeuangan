-- Require active profiles in financial SECURITY DEFINER RPCs.
-- Preserve all other behavior, argument defaults, grants and return contracts.
begin;
set local lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.contribute_to_goal(p_goal_id uuid, p_amount numeric, p_wallet_id uuid DEFAULT NULL::uuid, p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if not public.is_active_user() then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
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
$function$;

CREATE OR REPLACE FUNCTION public.create_asset_with_expense(p_name text, p_type text, p_symbol text, p_quantity numeric, p_buy_price numeric, p_amount numeric, p_wallet_id uuid, p_date date DEFAULT NULL::date)
 RETURNS TABLE(id uuid, tanggal date, tipe text, kategori text, nominal numeric, keterangan text, wallet_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if not public.is_active_user() then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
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
$function$;

CREATE OR REPLACE FUNCTION public.liquidate_asset(p_asset_id uuid, p_amount numeric, p_quantity numeric DEFAULT NULL::numeric, p_wallet_id uuid DEFAULT NULL::uuid, p_date date DEFAULT NULL::date)
 RETURNS TABLE(id uuid, tanggal date, tipe text, kategori text, nominal numeric, keterangan text, wallet_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.top_up_asset(p_asset_id uuid, p_amount numeric, p_price numeric DEFAULT NULL::numeric, p_quantity numeric DEFAULT NULL::numeric, p_wallet_id uuid DEFAULT NULL::uuid, p_date date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

-- Existing trigger bindings remain valid; clients cannot create new bindings.
revoke execute on function public.chain_admin_audit_log_entry() from public, anon, authenticated;
revoke execute on function public.prevent_admin_audit_logs_mutation() from public, anon, authenticated;
revoke execute on function public.prevent_admin_lockout() from public, anon, authenticated;
revoke execute on function public.record_asset_value_change() from public, anon, authenticated;
revoke execute on function public.record_financial_goal_change() from public, anon, authenticated;
revoke execute on function public.bump_version() from public, anon, authenticated;
revoke execute on function public.set_default_wallet() from public, anon, authenticated;
commit;
