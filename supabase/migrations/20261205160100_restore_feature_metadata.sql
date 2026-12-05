-- Versioned, atomic personal restore. Legacy clients keep their original RPC.
-- No existing financial record is rewritten by applying this migration.
begin;
set local lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.restore_backup_v2(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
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
  v_wallet_kind text;
  v_wallet_name text;
  v_credit_limit numeric;
  v_rollover_cap numeric;
  v_frequency text;
  v_anchor_date date;
  v_from_id uuid;
  v_to_id uuid;
  v_balance numeric;
  v_default_wallet_id uuid;
  r record;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if not public.is_active_user() then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or (p_payload -> 'schemaVersion') is distinct from '2'::jsonb then
    raise exception 'Versi skema restore tidak didukung.';
  end if;

  -- Serialize restore calls for the same account, including accounts without wallets.
  perform pg_advisory_xact_lock(hashtextextended('restore_backup:' || v_uid::text, 0));

  -- ---- Dompet: insert (ON CONFLICT nama -> pakai yang sudah ada) ----
  -- Peta nama -> id disimpan di tabel temporer transaksi ini.
  create temp table if not exists _restore_wallet_map_v2 (wallet_name text primary key, wallet_id uuid) on commit drop;
  truncate _restore_wallet_map_v2;
  for r in select * from jsonb_array_elements(v_wallets) loop
    if btrim(coalesce(r.value ->> 'name', '')) = '' then
      raise exception 'Nama dompet pada backup tidak valid.';
    end if;
    v_wallet_kind := coalesce(r.value ->> 'kind', 'bank');
    if v_wallet_kind not in ('bank', 'cash', 'ewallet', 'credit_card', 'paylater') then
      raise exception 'Jenis dompet tidak valid: %', v_wallet_kind;
    end if;
    v_credit_limit := (r.value ->> 'creditLimit')::numeric;
    if v_credit_limit is not null and (v_credit_limit < 0 or v_credit_limit > 999999999999.99
         or v_credit_limit <> round(v_credit_limit, 2)) then
      raise exception 'Limit kredit pada backup tidak valid.';
    end if;
    if coalesce((r.value ->> 'openingBalance')::numeric, 0) < 0
       or coalesce((r.value ->> 'openingBalance')::numeric, 0) > 999999999999.99 then
      raise exception 'Saldo awal dompet tidak valid.';
    end if;
    v_wallet_name := btrim(r.value ->> 'name');
    -- Honor an existing destination wallet name (including spelling/case) but
    -- do not attach credit history to an incompatible account silently.
    select w.id into v_wallet_id from public.wallets w
     where w.user_id = v_uid and lower(w.name) = lower(v_wallet_name)
     order by (w.name = v_wallet_name) desc, w.id limit 1;
    if v_wallet_id is null then
      insert into public.wallets (user_id, name, kind, opening_balance, credit_limit, billing_day, due_day)
      values (v_uid, v_wallet_name, v_wallet_kind,
              coalesce((r.value ->> 'openingBalance')::numeric, 0),
              v_credit_limit, (r.value ->> 'billingDay')::smallint, (r.value ->> 'dueDay')::smallint)
      on conflict (user_id, name) do nothing;
      get diagnostics v_n = row_count;
      v_ins_wallets := v_ins_wallets + v_n;
      select w.id into v_wallet_id from public.wallets w
       where w.user_id = v_uid and w.name = v_wallet_name;
    end if;
    if r.value ->> 'kind' is not null and not exists (
      select 1 from public.wallets w
       where w.id = v_wallet_id and w.user_id = v_uid and w.kind = v_wallet_kind
    ) then
      raise exception 'Jenis dompet berbeda dari dompet tujuan pada backup: %', v_wallet_name;
    end if;
    insert into _restore_wallet_map_v2 (wallet_name, wallet_id)
    values (btrim(r.value ->> 'name'), v_wallet_id)
    on conflict (wallet_name) do nothing;
  end loop;
  -- Dompet yang sudah ada di akun (tidak ada di payload) tetap bisa
  -- dirujuk transaksi backup bila namanya cocok.
  insert into _restore_wallet_map_v2 (wallet_name, wallet_id)
  select w.name, w.id from public.wallets w where w.user_id = v_uid
  on conflict (wallet_name) do nothing;
  select m.wallet_id into v_default_wallet_id
    from _restore_wallet_map_v2 m
    join public.wallets w on w.id = m.wallet_id
   order by w.sort, w.name limit 1;

  -- Sprint 1 item 6: kunci SEMUA dompet di peta (urutan id menaik)
  -- SEBELUM insert apa pun. Pengeluaran paralel atas dompet mana pun
  -- di sini antre sampai restore commit/rollback, jadi cek saldo
  -- per-transfer di bawah selalu melihat keadaan terakhir.
  perform 1
    from public.wallets as w
   where w.user_id = v_uid
     and w.id in (select m.wallet_id from _restore_wallet_map_v2 m)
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
      select m.wallet_id into v_wallet_id from _restore_wallet_map_v2 m
       where m.wallet_name = btrim(r.value ->> 'walletName');
      if v_wallet_id is null then
        raise exception 'Dompet tidak ditemukan: %', btrim(r.value ->> 'walletName');
      end if;
    else
      v_wallet_id := v_default_wallet_id;
    end if;
    insert into public.transactions (user_id, tanggal, tipe, kategori, nominal, keterangan, wallet_id, legacy_id, source, split_group_id)
    select v_uid, (r.value ->> 'tanggal')::date, r.value ->> 'tipe',
           btrim(r.value ->> 'kategori'), (r.value ->> 'nominal')::numeric,
           coalesce(r.value ->> 'keterangan', ''), v_wallet_id,
           nullif(btrim(coalesce(r.value ->> 'legacyId', '')), ''), 'import',
           nullif(r.value ->> 'splitGroupId', '')::uuid
    where not exists (
      select 1 from public.transactions t where t.user_id = v_uid
        and ((r.value ->> 'legacyId') is not null and btrim(r.value ->> 'legacyId') <> ''
             and (t.legacy_id = btrim(r.value ->> 'legacyId') or t.id::text = btrim(r.value ->> 'legacyId')))
    )
    and (nullif(btrim(coalesce(r.value ->> 'legacyId','')), '') is not null or not exists (
      select 1 from public.transactions t where t.user_id = v_uid
        and t.tanggal = (r.value ->> 'tanggal')::date
        and t.tipe = r.value ->> 'tipe'
        and lower(btrim(t.kategori)) = lower(btrim(r.value ->> 'kategori'))
        and t.nominal = (r.value ->> 'nominal')::numeric
        and lower(btrim(t.keterangan)) = lower(btrim(coalesce(r.value ->> 'keterangan', '')))
        and coalesce(t.wallet_id, v_default_wallet_id) = coalesce(v_wallet_id, v_default_wallet_id)
    ));
    get diagnostics v_n = row_count;
    v_ins_tx := v_ins_tx + v_n;
  end loop;

  -- ---- Transfer (dedup: legacy_id, lalu fingerprint; cek saldo) ----
  for r in select * from jsonb_array_elements(v_transfers) loop
    if coalesce(r.value ->> 'tanggal', '') !~ '^\d{4}-\d{2}-\d{2}$'
       or coalesce(r.value ->> 'kind', 'transfer') not in ('transfer', 'tarik_tunai', 'investasi')
       or coalesce((r.value ->> 'nominal')::numeric, 0) <= 0
       or coalesce((r.value ->> 'nominal')::numeric, 0) > 999999999999.99
       or coalesce((r.value ->> 'fee')::numeric, 0) < 0
       or coalesce((r.value ->> 'fee')::numeric, 0) > 999999999999.99 then
      raise exception 'Transfer pada backup tidak valid (tanggal/jenis/nominal/biaya).';
    end if;
    v_from_id := null;
    v_to_id := null;
    if coalesce(r.value ->> 'fromWalletName', '') <> '' then
      select m.wallet_id into v_from_id from _restore_wallet_map_v2 m
       where m.wallet_name = btrim(r.value ->> 'fromWalletName');
      if v_from_id is null then
        raise exception 'Dompet asal transfer tidak ditemukan: %', btrim(r.value ->> 'fromWalletName');
      end if;
    end if;
    if coalesce(r.value ->> 'toWalletName', '') <> '' then
      select m.wallet_id into v_to_id from _restore_wallet_map_v2 m
       where m.wallet_name = btrim(r.value ->> 'toWalletName');
      if v_to_id is null then
        raise exception 'Dompet tujuan transfer tidak ditemukan: %', btrim(r.value ->> 'toWalletName');
      end if;
    end if;
    if v_from_id is null then
      raise exception 'Transfer pada backup tanpa dompet asal.';
    end if;
    if v_from_id = v_to_id then
      raise exception 'Transfer dengan dompet asal dan tujuan yang sama.';
    end if;
    if exists (
      select 1 from public.transfers x where x.user_id = v_uid
        and ((r.value ->> 'legacyId') is not null and btrim(r.value ->> 'legacyId') <> ''
             and (x.legacy_id = btrim(r.value ->> 'legacyId') or x.id::text = btrim(r.value ->> 'legacyId')))
    )
    or (nullif(btrim(coalesce(r.value ->> 'legacyId','')), '') is null and exists (
      select 1 from public.transfers x where x.user_id = v_uid
        and x.tanggal = (r.value ->> 'tanggal')::date
        and x.kind = coalesce(r.value ->> 'kind', 'transfer')
        and coalesce(x.from_wallet, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_from_id, '00000000-0000-0000-0000-000000000000'::uuid)
        and coalesce(x.to_wallet, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_to_id, '00000000-0000-0000-0000-000000000000'::uuid)
        and x.nominal = (r.value ->> 'nominal')::numeric
        and x.fee = coalesce((r.value ->> 'fee')::numeric, 0)
        and lower(btrim(x.keterangan)) = lower(btrim(coalesce(r.value ->> 'keterangan', '')))
    )) then
      continue;
    end if;
    select public.wallet_balance_amount(v_uid,v_from_id) into v_balance;
    if v_balance is null or v_balance < (r.value ->> 'nominal')::numeric + coalesce((r.value ->> 'fee')::numeric,0) then
      raise exception 'Saldo dompet asal tidak mencukupi untuk transfer pada backup.';
    end if;
    insert into public.transfers (user_id, tanggal, kind, from_wallet, to_wallet, nominal, fee, keterangan, legacy_id)
    select v_uid, (r.value ->> 'tanggal')::date, coalesce(r.value ->> 'kind', 'transfer'),
           v_from_id, v_to_id, (r.value ->> 'nominal')::numeric,
           coalesce((r.value ->> 'fee')::numeric, 0), coalesce(r.value ->> 'keterangan', ''),
           nullif(btrim(coalesce(r.value ->> 'legacyId', '')), '');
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
    v_rollover_cap := (r.value ->> 'rolloverCap')::numeric;
    if v_rollover_cap is not null and (v_rollover_cap < 0 or v_rollover_cap > 999999999999.99
         or v_rollover_cap <> round(v_rollover_cap, 2)) then
      raise exception 'Batas rollover pada backup tidak valid.';
    end if;
    insert into public.budgets (user_id, kategori, bulan, jumlah, rollover_enabled, rollover_cap)
    values (v_uid, btrim(r.value ->> 'kategori'), r.value ->> 'bulan', (r.value ->> 'jumlah')::numeric,
            coalesce((r.value ->> 'rolloverEnabled')::boolean, false), v_rollover_cap)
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
       or coalesce((r.value ->> 'nominal')::numeric, 0) > 999999999999.99
       or coalesce((r.value ->> 'dayOfMonth')::int, 0) < 1
       or coalesce((r.value ->> 'dayOfMonth')::int, 0) > 31 then
      raise exception 'Jadwal rutin pada backup tidak valid.';
    end if;
    v_frequency := coalesce(r.value ->> 'frequency', 'monthly');
    if v_frequency not in ('weekly', 'biweekly', 'monthly', 'yearly') then
      raise exception 'Frekuensi jadwal rutin pada backup tidak didukung.';
    end if;
    v_anchor_date := nullif(r.value ->> 'anchorDate', '')::date;
    insert into public.recurring (user_id, tipe, kategori, nominal, keterangan, day_of_month, active, last_run,
                                  frequency, is_subscription, anchor_date)
    select v_uid, r.value ->> 'tipe', btrim(r.value ->> 'kategori'),
           (r.value ->> 'nominal')::numeric, coalesce(r.value ->> 'keterangan', ''),
           (r.value ->> 'dayOfMonth')::int, coalesce((r.value ->> 'active')::boolean, true),
           nullif(r.value ->> 'lastRun','')::date, v_frequency,
           coalesce((r.value ->> 'isSubscription')::boolean, false), v_anchor_date
    where not exists (
      select 1 from public.recurring x where x.user_id = v_uid
        and x.tipe = r.value ->> 'tipe'
        and lower(btrim(x.kategori)) = lower(btrim(r.value ->> 'kategori'))
        and x.nominal = (r.value ->> 'nominal')::numeric
        and x.day_of_month = (r.value ->> 'dayOfMonth')::int
        and lower(btrim(x.keterangan)) = lower(btrim(coalesce(r.value ->> 'keterangan','')))
        -- A legacy record lacks schedule metadata, so use its original
        -- fingerprint; versioned records may have distinct schedules.
        and ((not (r.value ? 'frequency') and not (r.value ? 'anchorDate'))
          or (x.frequency = v_frequency and x.anchor_date is not distinct from v_anchor_date))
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
      -- Existing due dates win, including when another tab updates the record.
      set value = (excluded.value::jsonb || coalesce((settings.value)::jsonb, '{}'::jsonb))::text;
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
revoke all on function public.restore_backup_v2(jsonb) from public, anon;
grant execute on function public.restore_backup_v2(jsonb) to authenticated;
commit;
