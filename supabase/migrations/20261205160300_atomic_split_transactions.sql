-- Single ledger commit for split-category expenses/income, with durable replay.
begin;
set local lock_timeout = '5s';

create table if not exists public.split_transaction_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  payload_hash bytea not null,
  transaction_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (user_id, operation_id)
);
alter table public.split_transaction_receipts enable row level security;
revoke all on table public.split_transaction_receipts from public, anon, authenticated;

create or replace function public.add_split_transaction(
  p_operation_id uuid,
  p_tanggal date,
  p_tipe text,
  p_wallet_id uuid,
  p_total numeric,
  p_rows jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_hash bytea;
  v_receipt public.split_transaction_receipts%rowtype;
  v_wallet uuid := p_wallet_id;
  v_row jsonb;
  v_total numeric := 0;
  v_amount numeric;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_result jsonb;
  v_replay boolean;
begin
  if v_uid is null or not coalesce(public.is_active_user(), false) then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
  end if;
  if p_operation_id is null or p_tanggal is null
     or p_tanggal not between date '0001-01-01' and date '9999-12-31'
     or p_tipe is null or p_tipe not in ('Pemasukan', 'Pengeluaran')
     or p_total is null or p_total::text !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' or p_total <= 0
     or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Data split kategori tidak valid.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) not between 2 and 50 then
    raise exception 'Split kategori memerlukan 2 sampai 50 baris.' using errcode = '22023';
  end if;
  for v_row in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(v_row) is distinct from 'object'
       or jsonb_typeof(v_row -> 'kategori') is distinct from 'string'
       or char_length(btrim(v_row ->> 'kategori')) not between 1 and 80
       or coalesce(v_row ->> 'nominal', '') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
       or jsonb_typeof(v_row -> 'keterangan') is distinct from 'string'
       or char_length(v_row ->> 'keterangan') > 1000 then
      raise exception 'Baris split kategori tidak valid.' using errcode = '22023';
    end if;
    v_amount := (v_row ->> 'nominal')::numeric;
    if v_amount <= 0 then
      raise exception 'Nominal split harus lebih dari 0.' using errcode = '22023';
    end if;
    v_total := v_total + v_amount;
  end loop;
  if v_total <> p_total then
    raise exception 'Total pembagian kategori harus sama persis dengan nominal transaksi.' using errcode = '22023';
  end if;
  v_hash := sha256(convert_to(jsonb_build_array(p_tanggal, p_tipe, p_wallet_id, p_total::numeric(20,2), p_rows)::text, 'UTF8'));

  insert into public.split_transaction_receipts(user_id, operation_id, payload_hash)
  values(v_uid, p_operation_id, v_hash)
  on conflict (user_id, operation_id) do nothing;
  v_replay := not found;
  if v_replay then
    select r.* into strict v_receipt from public.split_transaction_receipts r
     where r.user_id = v_uid and r.operation_id = p_operation_id;
    if v_receipt.payload_hash <> v_hash then
      raise exception 'Kunci split kategori sudah digunakan untuk data yang berbeda.' using errcode = '23505';
    end if;
    v_ids := v_receipt.transaction_ids;
  else
    -- Resolve once, so every line posts to the same wallet.
    if v_wallet is null then
      select w.id into v_wallet from public.wallets w where w.user_id = v_uid
       order by w.sort, w.name, w.id limit 1;
    end if;
    perform 1 from public.wallets w where w.id = v_wallet and w.user_id = v_uid for update;
    if not found then
      raise exception 'Dompet tidak ditemukan atau bukan milik Anda.' using errcode = '23503';
    end if;

    for v_row in select value from jsonb_array_elements(p_rows) loop
      insert into public.transactions(user_id, tanggal, tipe, kategori, nominal, keterangan, source, wallet_id, split_group_id)
      values(v_uid, p_tanggal, p_tipe, btrim(v_row ->> 'kategori'), (v_row ->> 'nominal')::numeric(20,2),
             v_row ->> 'keterangan', 'web', v_wallet, p_operation_id)
      returning id into v_id;
      v_ids := array_append(v_ids, v_id);
    end loop;

    update public.split_transaction_receipts r set transaction_ids = v_ids
     where r.user_id = v_uid and r.operation_id = p_operation_id;
  end if;

  -- On replay return only existing rows, never restore rows the user deleted.
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'tanggal', t.tanggal, 'tipe', t.tipe, 'kategori', t.kategori,
    'nominal', t.nominal, 'keterangan', t.keterangan, 'wallet_id', t.wallet_id,
    'version', t.version, 'split_group_id', t.split_group_id
  ) order by ids.ordinality), '[]'::jsonb)
  into v_result from unnest(v_ids) with ordinality ids(id, ordinality)
  join public.transactions t on t.id = ids.id and t.user_id = v_uid;
  return jsonb_build_object('transactions', v_result, 'replayed', v_replay);
end;
$$;
revoke all on function public.add_split_transaction(uuid,date,text,uuid,numeric,jsonb) from public, anon, authenticated;
grant execute on function public.add_split_transaction(uuid,date,text,uuid,numeric,jsonb) to authenticated;
commit;
