-- Gelombang 1 v3.27: tulis transaksi dalam satu round-trip.
--
-- Latar: klien web menambah transaksi lewat insert PostgREST lalu
-- syncPeriod() (baca SEMUA settings + mungkin upsert currentPeriod) =
-- 2-3 round-trip ke ap-southeast-2. Edit menambah resolveExpectedVersion
-- (baca versi) sebelum update bersyarat = 3-4 round-trip. Kegagalan
-- syncPeriod sesudah insert juga membuat klien melihat error padahal
-- transaksi sudah tersimpan. RPC di bawah melakukan semuanya di server
-- dalam satu transaksi database.
--
--   add_transaction_v2(p_row, p_idempotency_key)
--     -> { transaction, currentPeriod, replayed }
--   update_transaction_v2(p_id, p_row, p_expected_version)
--     -> { status: 'ok', transaction, currentPeriod }
--      | { status: 'conflict', current }   versi server bergerak
--      | { status: 'missing' }              baris hilang / bukan milik
--
-- Makna sama dengan jalur lama (web/supabase-records.js):
--   * p_row = keluaran trxRow() klien; kolom yang tidak ada di p_row
--     tidak ditulis (wallet_id hanya masuk SET bila dikirim, jadi
--     trigger "update of wallet_id" berjalan persis seperti PATCH lama).
--   * Kunci idempotensi antrean offline: insert ulang yang ditolak
--     unique index (user_id, idempotency_key) mengembalikan baris yang
--     sudah ada (replayed=true), bukan error. Unique violation lain
--     tetap dilempar apa adanya (kode 23505).
--   * Periode: sync_current_period_for_date() = cycleFor()+syncPeriod()
--     klien (payrollDay > 1 dan tanggal >= payrollDay -> bulan
--     berikutnya; currentPeriod hanya maju, dibandingkan byte-wise
--     seperti string JS). Upsert-nya monoton (tidak pernah mundur
--     walau dua tulis bersamaan).
--   * p_expected_version: angka = update hanya bila versi sama (MK_CONFLICT
--     di klien bila tidak); NULL = versi terkini (jalur 'force' dan
--     fetch-first lama), dibaca di bawah kunci baris FOR UPDATE.
--
-- Keamanan: SECURITY INVOKER — RLS "own rows" + is_active_user()
-- pemanggil berlaku persis seperti PATCH/INSERT PostgREST lama, juga
-- semua trigger transaksi (dompet bawaan, kunci saldo, mata uang,
-- versi, aktivitas). search_path kosong + nama terkualifikasi.
-- EXECUTE hanya authenticated. Filter user_id = auth.uid() eksplisit
-- sebagai lapis kedua di atas RLS.
--
-- Urutan deploy: klien punya fallback ke jalur lama bila RPC belum
-- terpasang (PGRST202/404), jadi web boleh live sebelum migrasi ini.
begin;
set local lock_timeout = '5s';

create or replace function public.sync_current_period_for_date(p_tanggal date)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_payroll text;
  v_pd      numeric := 1;
  v_year    int;
  v_month   int;
  v_cycle   text;
  v_current text;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_tanggal is null then
    select s.value into v_current from public.settings s
     where s.user_id = v_uid and s.key = 'currentPeriod';
    return coalesce(v_current, '');
  end if;

  -- Number(payrollDay) || 1 di klien: teks angka desimal -> nilainya,
  -- selain itu (kosong, rusak, 0) -> 1.
  select s.value into v_payroll from public.settings s
   where s.user_id = v_uid and s.key = 'payrollDay';
  if v_payroll ~ '^\s*[+-]?([0-9]+[.]?[0-9]*|[.][0-9]+)([eE][+-]?[0-9]+)?\s*$' then
    v_pd := btrim(v_payroll)::numeric;
  end if;
  if v_pd = 0 then
    v_pd := 1;
  end if;

  v_year := extract(year from p_tanggal)::int;
  v_month := extract(month from p_tanggal)::int;
  if v_pd > 1 and extract(day from p_tanggal) >= v_pd then
    v_month := v_month + 1;
    if v_month > 12 then
      v_month := 1;
      v_year := v_year + 1;
    end if;
  end if;
  v_cycle := v_year::text || '-' || lpad(v_month::text, 2, '0');

  select s.value into v_current from public.settings s
   where s.user_id = v_uid and s.key = 'currentPeriod';
  if v_current is not null and v_current <> ''
     and (v_cycle collate "C") <= (v_current collate "C") then
    return v_current;
  end if;

  insert into public.settings as s (user_id, key, value)
  values (v_uid, 'currentPeriod', v_cycle)
  on conflict (user_id, key) do update
    set value = excluded.value
    where s.value = '' or (s.value collate "C") < (excluded.value collate "C");

  select s.value into v_current from public.settings s
   where s.user_id = v_uid and s.key = 'currentPeriod';
  return coalesce(v_current, '');
end;
$$;

create or replace function public.add_transaction_v2(
  p_row jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_key      text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_tx       public.transactions%rowtype;
  v_replayed boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception 'Data transaksi tidak valid.' using errcode = '22023';
  end if;

  begin
    insert into public.transactions (
      user_id, tanggal, tipe, kategori, nominal, keterangan,
      wallet_id, legacy_id, split_group_id, source, idempotency_key
    ) values (
      v_uid,
      (p_row ->> 'tanggal')::date,
      p_row ->> 'tipe',
      p_row ->> 'kategori',
      (p_row ->> 'nominal')::numeric,
      coalesce(p_row ->> 'keterangan', ''),
      (p_row ->> 'wallet_id')::uuid,
      p_row ->> 'legacy_id',
      (p_row ->> 'split_group_id')::uuid,
      'web',
      v_key
    )
    returning * into v_tx;
  exception when unique_violation then
    if v_key is null then
      raise;
    end if;
    select t.* into v_tx from public.transactions t
     where t.user_id = v_uid and t.idempotency_key = v_key;
    if not found then
      raise;
    end if;
    v_replayed := true;
  end;

  return jsonb_build_object(
    'transaction', jsonb_build_object(
      'id', v_tx.id, 'tanggal', v_tx.tanggal, 'tipe', v_tx.tipe,
      'kategori', v_tx.kategori, 'nominal', v_tx.nominal,
      'keterangan', v_tx.keterangan, 'wallet_id', v_tx.wallet_id,
      'version', v_tx.version),
    'currentPeriod', public.sync_current_period_for_date(v_tx.tanggal),
    'replayed', v_replayed
  );
end;
$$;

create or replace function public.update_transaction_v2(
  p_id uuid,
  p_row jsonb,
  p_expected_version integer default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cur public.transactions%rowtype;
  v_tx  public.transactions%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_id is null or p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception 'Data transaksi tidak valid.' using errcode = '22023';
  end if;

  select t.* into v_cur from public.transactions t
   where t.id = p_id and t.user_id = v_uid
   for update;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;
  if p_expected_version is not null and v_cur.version <> p_expected_version then
    return jsonb_build_object('status', 'conflict', 'current', jsonb_build_object(
      'id', v_cur.id, 'tanggal', v_cur.tanggal, 'tipe', v_cur.tipe,
      'kategori', v_cur.kategori, 'nominal', v_cur.nominal,
      'keterangan', v_cur.keterangan, 'wallet_id', v_cur.wallet_id,
      'version', v_cur.version));
  end if;

  if p_row ? 'wallet_id' then
    update public.transactions t set
      tanggal = (p_row ->> 'tanggal')::date,
      tipe = p_row ->> 'tipe',
      kategori = p_row ->> 'kategori',
      nominal = (p_row ->> 'nominal')::numeric,
      keterangan = coalesce(p_row ->> 'keterangan', ''),
      wallet_id = (p_row ->> 'wallet_id')::uuid,
      legacy_id = case when p_row ? 'legacy_id' then p_row ->> 'legacy_id' else t.legacy_id end,
      split_group_id = case when p_row ? 'split_group_id'
                            then (p_row ->> 'split_group_id')::uuid else t.split_group_id end
     where t.id = p_id and t.user_id = v_uid
    returning * into v_tx;
  else
    update public.transactions t set
      tanggal = (p_row ->> 'tanggal')::date,
      tipe = p_row ->> 'tipe',
      kategori = p_row ->> 'kategori',
      nominal = (p_row ->> 'nominal')::numeric,
      keterangan = coalesce(p_row ->> 'keterangan', ''),
      legacy_id = case when p_row ? 'legacy_id' then p_row ->> 'legacy_id' else t.legacy_id end,
      split_group_id = case when p_row ? 'split_group_id'
                            then (p_row ->> 'split_group_id')::uuid else t.split_group_id end
     where t.id = p_id and t.user_id = v_uid
    returning * into v_tx;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'transaction', jsonb_build_object(
      'id', v_tx.id, 'tanggal', v_tx.tanggal, 'tipe', v_tx.tipe,
      'kategori', v_tx.kategori, 'nominal', v_tx.nominal,
      'keterangan', v_tx.keterangan, 'wallet_id', v_tx.wallet_id,
      'version', v_tx.version),
    'currentPeriod', public.sync_current_period_for_date(v_tx.tanggal)
  );
end;
$$;

revoke all on function public.sync_current_period_for_date(date) from public, anon;
grant execute on function public.sync_current_period_for_date(date) to authenticated;
revoke all on function public.add_transaction_v2(jsonb, text) from public, anon;
grant execute on function public.add_transaction_v2(jsonb, text) to authenticated;
revoke all on function public.update_transaction_v2(uuid, jsonb, integer) from public, anon;
grant execute on function public.update_transaction_v2(uuid, jsonb, integer) to authenticated;

commit;
