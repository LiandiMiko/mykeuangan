-- Gelombang 5 update besar: multi-mata-uang per dompet.
-- Dompet lama semuanya IDR (default kolom), angka lama tidak
-- bergeser: agregat IDR identik, saldo valas terpisah per mata
-- uang, konversi hanya kurs manual pengguna (settings
-- currencyRatesManual, tanpa tabel/kurs eksternal baru).
-- Mata uang dompet dikunci sejak dibuat (trigger) supaya histori
-- tidak ditafsir ulang. Transaksi mewarisi mata uang dompetnya
-- di server (trigger), klien tidak bisa memalsukannya.
-- Transfer beda mata uang wajib nominal masuk (to_nominal);
-- kurs tersirat = to_nominal / nominal tercatat apa adanya.
begin;
set local lock_timeout = '5s';

alter table public.wallets
  add column if not exists currency text not null default 'IDR';
alter table public.transactions
  add column if not exists currency text not null default 'IDR';
alter table public.transfers
  add column if not exists to_nominal numeric,
  add column if not exists from_currency text not null default 'IDR',
  add column if not exists to_currency text not null default 'IDR',
  add column if not exists exchange_rate numeric;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'wallets_currency_check') then
    alter table public.wallets add constraint wallets_currency_check
      check (currency in ('IDR','USD','SGD','EUR','GBP','AUD','JPY','MYR','CNY','USDT','USDC'));
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'transactions_currency_check') then
    alter table public.transactions add constraint transactions_currency_check
      check (currency in ('IDR','USD','SGD','EUR','GBP','AUD','JPY','MYR','CNY','USDT','USDC'));
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'transfers_currency_check') then
    alter table public.transfers add constraint transfers_currency_check
      check (from_currency in ('IDR','USD','SGD','EUR','GBP','AUD','JPY','MYR','CNY','USDT','USDC')
         and to_currency in ('IDR','USD','SGD','EUR','GBP','AUD','JPY','MYR','CNY','USDT','USDC')
         and (to_nominal is null or (to_nominal > 0 and to_nominal <= 999999999999.99))
         and (exchange_rate is null or exchange_rate > 0)
         and (from_currency = to_currency or to_nominal is not null));
  end if;
end;
$$;

-- Backfill jujur dari dompet pemilik (data lama: semua IDR,
-- jadi ini no-op untuk histori yang ada).
update public.transactions t
   set currency = w.currency
  from public.wallets w
 where w.id = t.wallet_id and w.user_id = t.user_id
   and t.currency is distinct from w.currency;
-- (Subquery, bukan LEFT JOIN di FROM: alias tabel target UPDATE tidak
-- boleh direferensikan dari klausa JOIN — CI migrasi membuktikannya.)
update public.transfers x
   set from_currency = coalesce(
         (select fw.currency from public.wallets fw
           where fw.id = x.from_wallet and fw.user_id = x.user_id), 'IDR'),
       to_currency = coalesce(
         (select tw.currency from public.wallets tw
           where tw.id = x.to_wallet and tw.user_id = x.user_id),
         (select fw.currency from public.wallets fw
           where fw.id = x.from_wallet and fw.user_id = x.user_id), 'IDR')
 where x.from_currency is distinct from coalesce(
         (select fw.currency from public.wallets fw
           where fw.id = x.from_wallet and fw.user_id = x.user_id), 'IDR')
    or x.to_currency is distinct from coalesce(
         (select tw.currency from public.wallets tw
           where tw.id = x.to_wallet and tw.user_id = x.user_id),
         (select fw.currency from public.wallets fw
           where fw.id = x.from_wallet and fw.user_id = x.user_id), 'IDR');

-- Mata uang dompet tidak bisa diubah setelah dibuat.
create or replace function public.prevent_wallet_currency_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.currency is distinct from old.currency then
    raise exception 'Mata uang dompet tidak bisa diubah setelah dompet dibuat. Buat dompet baru dengan mata uang yang benar, lalu transfer saldonya.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.prevent_wallet_currency_change() from public, anon;
drop trigger if exists wallets_currency_immutable on public.wallets;
create trigger wallets_currency_immutable
  before update of currency on public.wallets
  for each row execute function public.prevent_wallet_currency_change();

-- Transaksi mewarisi mata uang dompetnya (server yang menentukan).
create or replace function public.sync_transaction_currency()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_currency text;
begin
  if new.wallet_id is not null then
    select w.currency into v_currency
      from public.wallets w
     where w.id = new.wallet_id and w.user_id = new.user_id;
    if v_currency is not null then
      new.currency := v_currency;
    end if;
  end if;
  new.currency := coalesce(nullif(btrim(new.currency), ''), 'IDR');
  return new;
end;
$$;
revoke all on function public.sync_transaction_currency() from public, anon;
drop trigger if exists transactions_sync_currency on public.transactions;
create trigger transactions_sync_currency
  before insert or update of wallet_id, currency on public.transactions
  for each row execute function public.sync_transaction_currency();

-- Saldo dompet: sisi masuk transfer memakai to_nominal.
create or replace function public.wallet_balance_amount(p_user_id uuid, p_wallet_id uuid)
returns numeric
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_balance numeric;
  v_default_wallet_id uuid;
begin
  select w.id into v_default_wallet_id from public.wallets w
    where w.user_id = p_user_id order by w.sort, w.name limit 1;
  select coalesce(w.opening_balance, 0)
    + coalesce((select sum(case
      when t.kategori ilike 'piutang%' then (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
      when t.kategori ilike 'utang%' then (case when t.tipe = 'Pemasukan' then 0 else -t.nominal end)
      else (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
      end) from public.transactions t where t.user_id = p_user_id
      and coalesce(t.wallet_id, v_default_wallet_id) = p_wallet_id), 0)
    + coalesce((select sum(case
      when x.to_wallet = p_wallet_id then coalesce(x.to_nominal, x.nominal)
      when x.from_wallet = p_wallet_id then -(x.nominal+x.fee)
      else 0 end) from public.transfers x where x.user_id = p_user_id
      and (x.from_wallet = p_wallet_id or x.to_wallet = p_wallet_id)), 0)
    into v_balance from public.wallets w where w.id = p_wallet_id and w.user_id = p_user_id;
  return v_balance;
end;
$$;
revoke all on function public.wallet_balance_amount(uuid, uuid) from public, anon;
grant execute on function public.wallet_balance_amount(uuid, uuid) to authenticated, service_role;

-- Transfer: tanda tangan baru dengan p_to_nominal (default null,
-- panggilan lama tetap cocok). Tanda tangan lama di-drop supaya
-- tidak ada overload ambigu.
drop function if exists public.transfer_between_wallets(uuid, uuid, numeric, numeric, date, text, text);
create function public.transfer_between_wallets(
  p_from uuid, p_to uuid, p_nominal numeric, p_fee numeric,
  p_tanggal date, p_keterangan text, p_idempotency_key text,
  p_to_nominal numeric default null
)
returns table(id uuid, tanggal date, kind text, from_wallet uuid, to_wallet uuid,
              nominal numeric, fee numeric, keterangan text,
              to_nominal numeric, from_currency text, to_currency text, exchange_rate numeric)
language plpgsql
security invoker
set search_path = ''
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
  v_to_nominal numeric;
  v_rate numeric;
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
    raise exception 'Nominal transfer harus lebih dari 0.';
  end if;
  if v_fee < 0 or v_fee > 999999999999.99 then
    raise exception 'Biaya transfer tidak valid.';
  end if;
  if p_tanggal is null then
    raise exception 'Tanggal transfer tidak valid.';
  end if;
  v_kind := case when p_to is null then 'investasi' else 'transfer' end;

  if v_key is not null then
    select * into v_existing
      from public.transfers
     where user_id = v_uid and idempotency_key = v_key;
    if found then
      return query select v_existing.id, v_existing.tanggal, v_existing.kind,
        v_existing.from_wallet, v_existing.to_wallet, v_existing.nominal,
        v_existing.fee, v_existing.keterangan, v_existing.to_nominal,
        v_existing.from_currency, v_existing.to_currency, v_existing.exchange_rate;
      return;
    end if;
  end if;

  if p_to is null then
    select * into v_from from public.wallets as w where w.id = p_from for update;
    if not found or v_from.user_id <> v_uid then
      raise exception 'Dompet asal tidak ditemukan atau bukan milik Anda.';
    end if;
    v_to := v_from;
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
    if v_first_row.id = p_from then
      v_from := v_first_row;
      v_to := v_second_row;
    else
      v_from := v_second_row;
      v_to := v_first_row;
    end if;
  end if;

  -- Nilai aset dicatat dalam IDR: top-up aset dari dompet valas
  -- akan mencampur mata uang, jadi ditolak di server juga.
  if p_to is null and v_from.currency <> 'IDR' then
    raise exception 'Dompet % tidak bisa dipakai untuk aset bernilai Rupiah. Transfer dulu ke dompet Rupiah dengan nominal masuk yang jelas.', v_from.currency;
  end if;

  if v_from.currency is distinct from v_to.currency then
    if p_to_nominal is null or p_to_nominal <= 0 or p_to_nominal > 999999999999.99 then
      raise exception 'Transfer beda mata uang wajib mengisi nominal yang masuk ke dompet tujuan (%).', v_to.currency;
    end if;
    v_to_nominal := p_to_nominal;
    v_rate := v_to_nominal / v_nominal;
  else
    if p_to_nominal is not null and p_to_nominal <> v_nominal then
      raise exception 'Nominal masuk transfer semata uang harus sama dengan nominal keluar.';
    end if;
    v_to_nominal := null;
    v_rate := null;
  end if;

  select public.wallet_balance_amount(v_uid, p_from) into v_from_balance;
  if v_from_balance is null then
    raise exception 'Dompet asal tidak ditemukan atau bukan milik Anda.';
  end if;
  if v_from_balance < v_nominal + v_fee then
    raise exception 'Saldo dompet asal tidak mencukupi untuk transfer ini.';
  end if;

  insert into public.transfers (user_id, tanggal, kind, from_wallet, to_wallet, nominal, fee,
                                keterangan, idempotency_key, to_nominal, from_currency, to_currency, exchange_rate)
  values (v_uid, p_tanggal, v_kind, p_from, p_to, v_nominal, v_fee, coalesce(p_keterangan, ''), v_key,
          v_to_nominal, v_from.currency, v_to.currency, v_rate)
  returning transfers.id, transfers.tanggal, transfers.kind,
    transfers.from_wallet, transfers.to_wallet, transfers.nominal,
    transfers.fee, transfers.keterangan, transfers.to_nominal,
    transfers.from_currency, transfers.to_currency, transfers.exchange_rate
  into id, tanggal, kind, from_wallet, to_wallet, nominal, fee, keterangan,
       to_nominal, from_currency, to_currency, exchange_rate;
  return next;
  return;
exception
  when unique_violation then
    if v_key is not null then
      select * into v_existing
        from public.transfers
       where user_id = v_uid and idempotency_key = v_key;
      if found then
        return query select v_existing.id, v_existing.tanggal, v_existing.kind,
          v_existing.from_wallet, v_existing.to_wallet, v_existing.nominal,
          v_existing.fee, v_existing.keterangan, v_existing.to_nominal,
          v_existing.from_currency, v_existing.to_currency, v_existing.exchange_rate;
        return;
      end if;
    end if;
    raise;
end;
$$;
revoke all on function public.transfer_between_wallets(uuid, uuid, numeric, numeric, date, text, text, numeric) from public, anon;
grant execute on function public.transfer_between_wallets(uuid, uuid, numeric, numeric, date, text, text, numeric) to authenticated;

-- Hapus dompet: pengganti wajib semata uang (saldo awal +
-- histori tidak boleh dicampur mata uang lain).
create or replace function public.delete_wallet(p_wallet_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_deleted public.wallets%rowtype;
  v_replacement public.wallets%rowtype;
  v_default_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  select w.* into v_deleted
  from public.wallets w
  where w.id = p_wallet_id and w.user_id = v_user_id
  for update;
  if not found then
    raise exception 'Dompet tidak ditemukan.';
  end if;

  select w.id into v_default_id
  from public.wallets w
  where w.user_id = v_user_id
  order by w.sort, w.name
  limit 1;

  select w.* into v_replacement
  from public.wallets w
  where w.user_id = v_user_id and w.id <> p_wallet_id
    and w.currency = v_deleted.currency
    and w.opening_balance + v_deleted.opening_balance >= 0
  order by w.sort, w.name
  limit 1
  for update;
  if not found then
    if not exists (select 1 from public.wallets w where w.user_id = v_user_id and w.id <> p_wallet_id) then
      raise exception 'Minimal harus ada satu dompet aktif.';
    end if;
    if not exists (select 1 from public.wallets w
                    where w.user_id = v_user_id and w.id <> p_wallet_id
                      and w.currency = v_deleted.currency) then
      raise exception 'Dompet ini bermata uang % dan tidak ada dompet pengganti semata uang. Buat dompet % lain dulu sebelum menghapus.',
        v_deleted.currency, v_deleted.currency using errcode = '23514';
    end if;
    raise exception 'Saldo awal gabungan semua calon dompet pengganti negatif.'
      using errcode = '23514', constraint = 'wallets_opening_balance_nonnegative';
  end if;

  update public.transactions
  set wallet_id = v_replacement.id
  where user_id = v_user_id
    and (wallet_id = p_wallet_id or (wallet_id is null and v_default_id = p_wallet_id));

  with collapsed as (
    delete from public.transfers
    where user_id = v_user_id
      and (from_wallet = p_wallet_id or to_wallet = p_wallet_id)
      and from_wallet in (p_wallet_id, v_replacement.id)
      and to_wallet in (p_wallet_id, v_replacement.id)
    returning id, tanggal, from_wallet, to_wallet, nominal, fee, keterangan
  )
  insert into public.transactions (user_id, wallet_id, tanggal, tipe, kategori, nominal, keterangan, legacy_id)
  select v_user_id, v_replacement.id, tanggal, 'Pengeluaran', 'Biaya Transfer', fee,
    format('%s → %s (%s)%s',
      case when from_wallet = p_wallet_id then v_deleted.name else v_replacement.name end,
      case when to_wallet = p_wallet_id then v_deleted.name else v_replacement.name end,
      nominal, case when keterangan <> '' then ': ' || keterangan else '' end),
    'wallet-merge-fee:' || id::text
  from collapsed
  where fee > 0;

  update public.transfers
  set from_wallet = case when from_wallet = p_wallet_id then v_replacement.id else from_wallet end,
      to_wallet = case when to_wallet = p_wallet_id then v_replacement.id else to_wallet end
  where user_id = v_user_id and (from_wallet = p_wallet_id or to_wallet = p_wallet_id);

  update public.wallets
  set opening_balance = v_replacement.opening_balance + v_deleted.opening_balance
  where id = v_replacement.id and user_id = v_user_id;

  delete from public.wallets where id = p_wallet_id and user_id = v_user_id;
end;
$$;
revoke all on function public.delete_wallet(uuid) from public, anon;
grant execute on function public.delete_wallet(uuid) to authenticated;

-- Agregat server (Gelombang 1): wallets_total kini eksplisit
-- total dompet IDR; total per mata uang + utang/piutang per
-- mata uang ditambahkan. Untuk data lama (semua IDR) semua
-- angka lama identik.
create or replace function public.get_financial_aggregates()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select jsonb_build_object(
    'wallet_balances', coalesce((
      select jsonb_object_agg(w.id::text, public.wallet_balance_amount(v_uid, w.id))
      from public.wallets w
      where w.user_id = v_uid
    ), '{}'::jsonb),
    'wallet_currencies', coalesce((
      select jsonb_object_agg(w.id::text, w.currency)
      from public.wallets w
      where w.user_id = v_uid
    ), '{}'::jsonb),
    'wallet_totals_by_currency', coalesce((
      select jsonb_object_agg(currency, total)
      from (
        select w.currency as currency,
               sum(public.wallet_balance_amount(v_uid, w.id)) as total
        from public.wallets w
        where w.user_id = v_uid
        group by w.currency
      ) per_currency
    ), '{}'::jsonb),
    'wallets_total', coalesce((
      select sum(public.wallet_balance_amount(v_uid, w.id))
      from public.wallets w
      where w.user_id = v_uid and w.currency = 'IDR'
    ), 0),
    'piutang_total', coalesce((
      select sum(case when t.tipe = 'Pengeluaran' then t.nominal else -t.nominal end)
      from public.transactions t
      where t.user_id = v_uid and t.currency = 'IDR' and t.kategori ilike 'piutang%'
    ), 0),
    'utang_total', coalesce((
      select sum(case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
      from public.transactions t
      where t.user_id = v_uid and t.currency = 'IDR'
        and t.kategori ilike 'utang%'
        and t.kategori not ilike 'piutang%'
    ), 0),
    'debt_by_currency', coalesce((
      select jsonb_object_agg(currency, jsonb_build_object('utang', utang, 'piutang', piutang))
      from (
        select t.currency as currency,
          coalesce(sum(case when t.kategori ilike 'utang%' and t.kategori not ilike 'piutang%'
            then (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end) else 0 end), 0) as utang,
          coalesce(sum(case when t.kategori ilike 'piutang%'
            then (case when t.tipe = 'Pengeluaran' then t.nominal else -t.nominal end) else 0 end), 0) as piutang
        from public.transactions t
        where t.user_id = v_uid
          and (t.kategori ilike 'utang%' or t.kategori ilike 'piutang%')
        group by t.currency
      ) per_currency
    ), '{}'::jsonb),
    'debt_balances', coalesce((
      select jsonb_object_agg(grp, names)
      from (
        select grp, jsonb_object_agg(name, total) as names
        from (
          select
            case
              when t.kategori ilike 'utangapp - %' then 'UtangApp'
              when t.kategori ilike 'utangperson - %' then 'UtangPerson'
              else 'Piutang'
            end as grp,
            substring(t.kategori from position(' - ' in t.kategori) + 3) as name,
            sum(case
              when t.kategori ilike 'piutang - %'
                then (case when t.tipe = 'Pengeluaran' then t.nominal else -t.nominal end)
              else (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
            end) as total
          from public.transactions t
          where t.user_id = v_uid and t.currency = 'IDR'
            and t.kategori ~* '^(UtangApp|UtangPerson|Piutang) - .+$'
          group by grp, name
        ) per_name
        group by grp
      ) per_group
    ), '{}'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;
revoke all on function public.get_financial_aggregates() from public, anon;
grant execute on function public.get_financial_aggregates() to authenticated;

-- Restore atomik: dompet/transaksi/transfer/kurs membawa mata
-- uang (transaksi diwarisi trigger dari dompet tujuannya).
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
  v_rates jsonb := coalesce(p_payload -> 'currencyRates', '{}'::jsonb);
  v_wallet_currency text;
  v_from_currency text;
  v_to_currency text;
  v_to_nominal numeric;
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
    v_wallet_currency := upper(btrim(coalesce(r.value ->> 'currency', 'IDR')));
    if v_wallet_currency not in ('IDR','USD','SGD','EUR','GBP','AUD','JPY','MYR','CNY','USDT','USDC') then
      raise exception 'Mata uang dompet pada backup tidak didukung: %', v_wallet_currency;
    end if;
    -- Honor an existing destination wallet name (including spelling/case) but
    -- do not attach credit history to an incompatible account silently.
    select w.id into v_wallet_id from public.wallets w
     where w.user_id = v_uid and lower(w.name) = lower(v_wallet_name)
     order by (w.name = v_wallet_name) desc, w.id limit 1;
    if v_wallet_id is null then
      insert into public.wallets (user_id, name, kind, currency, opening_balance, credit_limit, billing_day, due_day)
      values (v_uid, v_wallet_name, v_wallet_kind, v_wallet_currency,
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
    if not exists (
      select 1 from public.wallets w
       where w.id = v_wallet_id and w.user_id = v_uid and w.currency = v_wallet_currency
    ) then
      raise exception 'Mata uang dompet berbeda dari dompet tujuan pada backup: %', v_wallet_name;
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
    select w.currency into v_from_currency from public.wallets w where w.id = v_from_id and w.user_id = v_uid;
    if v_to_id is not null then
      select w.currency into v_to_currency from public.wallets w where w.id = v_to_id and w.user_id = v_uid;
    else
      v_to_currency := v_from_currency;
    end if;
    v_to_nominal := (r.value ->> 'toNominal')::numeric;
    if v_from_currency is distinct from v_to_currency
       and (v_to_nominal is null or v_to_nominal <= 0 or v_to_nominal > 999999999999.99) then
      raise exception 'Transfer beda mata uang pada backup tanpa nominal masuk yang valid.';
    end if;
    if v_from_currency = v_to_currency then
      v_to_nominal := null;
    end if;
    select public.wallet_balance_amount(v_uid,v_from_id) into v_balance;
    if v_balance is null or v_balance < (r.value ->> 'nominal')::numeric + coalesce((r.value ->> 'fee')::numeric,0) then
      raise exception 'Saldo dompet asal tidak mencukupi untuk transfer pada backup.';
    end if;
    insert into public.transfers (user_id, tanggal, kind, from_wallet, to_wallet, nominal, fee, keterangan, legacy_id,
                                  to_nominal, from_currency, to_currency, exchange_rate)
    select v_uid, (r.value ->> 'tanggal')::date, coalesce(r.value ->> 'kind', 'transfer'),
           v_from_id, v_to_id, (r.value ->> 'nominal')::numeric,
           coalesce((r.value ->> 'fee')::numeric, 0), coalesce(r.value ->> 'keterangan', ''),
           nullif(btrim(coalesce(r.value ->> 'legacyId', '')), ''),
           v_to_nominal, v_from_currency, v_to_currency,
           case when v_to_nominal is not null then v_to_nominal / (r.value ->> 'nominal')::numeric else null end;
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
                                  frequency, is_subscription, anchor_date, interval_count, ends_on, skipped_dates)
    select v_uid, r.value ->> 'tipe', btrim(r.value ->> 'kategori'),
           (r.value ->> 'nominal')::numeric, coalesce(r.value ->> 'keterangan', ''),
           (r.value ->> 'dayOfMonth')::int, coalesce((r.value ->> 'active')::boolean, true),
           nullif(r.value ->> 'lastRun','')::date, v_frequency,
           coalesce((r.value ->> 'isSubscription')::boolean, false), v_anchor_date,
           least(12, greatest(1, coalesce((r.value ->> 'intervalCount')::int, 1))),
           nullif(r.value ->> 'endsOn', '')::date,
           coalesce((select array_agg(x::date) from jsonb_array_elements_text(coalesce(r.value -> 'skippedDates', '[]'::jsonb)) x), '{}'::date[])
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

  -- Kurs manual dari backup: hanya mengisi yang belum ada di akun
  -- (kurs pengguna saat ini menang). Validasi bentuk dasar saja;
  -- klien menormalisasi ulang saat membaca.
  if jsonb_typeof(v_rates) = 'object' and v_rates <> '{}'::jsonb then
    insert into public.settings (user_id, key, value)
    values (v_uid, 'currencyRatesManual', v_rates::text)
    on conflict (user_id, key) do update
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
