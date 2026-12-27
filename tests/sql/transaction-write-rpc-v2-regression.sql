\set ON_ERROR_STOP on
-- Gelombang 1 v3.27: add_transaction_v2 / update_transaction_v2 /
-- sync_current_period_for_date. Disposable full-chain fixture; semua
-- baris di-rollback.
begin;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.add_transaction_v2(jsonb, text)',
    'public.update_transaction_v2(uuid, jsonb, integer)',
    'public.sync_current_period_for_date(date)'
  ] loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception 'anon bisa execute %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'execute') then
      raise exception 'authenticated tidak bisa execute %', f;
    end if;
    if (select p.prosecdef from pg_proc p where p.oid = f::regprocedure) then
      raise exception '% harus SECURITY INVOKER', f;
    end if;
  end loop;
end $$;

insert into auth.users(id, email) values
  ('83000000-0000-0000-0000-000000000001', 'tx-v2-a@example.test'),
  ('83000000-0000-0000-0000-000000000002', 'tx-v2-b@example.test');
insert into public.profiles(id, email, status) values
  ('83000000-0000-0000-0000-000000000001', 'tx-v2-a@example.test', 'active'),
  ('83000000-0000-0000-0000-000000000002', 'tx-v2-b@example.test', 'active')
on conflict (id) do update set status = 'active';
insert into public.wallets(id, user_id, name, sort, opening_balance) values
  ('83000000-0000-0000-0000-0000000000a1', '83000000-0000-0000-0000-000000000001', 'Uji RPC v2', 0, 1000000),
  ('83000000-0000-0000-0000-0000000000b1', '83000000-0000-0000-0000-000000000002', 'Uji RPC v2', 0, 1000000);
insert into public.settings(user_id, key, value) values
  ('83000000-0000-0000-0000-000000000001', 'payrollDay', '25')
on conflict (user_id, key) do update set value = excluded.value;
insert into public.transactions(id, user_id, tanggal, tipe, kategori, nominal, keterangan, wallet_id)
values ('83000000-0000-0000-0000-0000000000b9', '83000000-0000-0000-0000-000000000002',
        current_date, 'Pengeluaran', 'Makan', 1000, 'milik B', '83000000-0000-0000-0000-0000000000b1');

set local role authenticated;
select set_config('request.jwt.claim.sub', '83000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

do $$
declare
  r jsonb;
  r2 jsonb;
  v_id uuid;
begin
  -- Tambah: tanggal 26 dengan payrollDay 25 -> siklus bulan berikutnya.
  r := public.add_transaction_v2(jsonb_build_object(
    'tanggal', '2026-12-26', 'tipe', 'Pengeluaran', 'kategori', 'Makan',
    'nominal', 45000.5, 'keterangan', 'Bakso',
    'wallet_id', '83000000-0000-0000-0000-0000000000a1'), 'kunci-a');
  if r ->> 'currentPeriod' <> '2027-01' or (r ->> 'replayed')::boolean then
    raise exception 'periode/replay salah: %', r;
  end if;
  if (r -> 'transaction' ->> 'version')::int <> 1
     or (r -> 'transaction' ->> 'nominal')::numeric <> 45000.50
     or r -> 'transaction' ->> 'wallet_id' <> '83000000-0000-0000-0000-0000000000a1' then
    raise exception 'baris tambah salah: %', r;
  end if;
  v_id := (r -> 'transaction' ->> 'id')::uuid;
  if (select t.source from public.transactions t where t.id = v_id) <> 'web' then
    raise exception 'source harus web';
  end if;

  -- Replay kunci idempotensi: baris sama, tanpa baris baru.
  r2 := public.add_transaction_v2(jsonb_build_object(
    'tanggal', '2026-12-26', 'tipe', 'Pengeluaran', 'kategori', 'Makan',
    'nominal', 45000.5, 'keterangan', 'Bakso'), 'kunci-a');
  if not (r2 ->> 'replayed')::boolean or (r2 -> 'transaction' ->> 'id')::uuid <> v_id then
    raise exception 'replay idempotensi salah: %', r2;
  end if;
  if (select count(*) from public.transactions t where t.idempotency_key = 'kunci-a') <> 1 then
    raise exception 'replay membuat baris dobel';
  end if;

  -- Periode tidak pernah mundur.
  r2 := public.add_transaction_v2(jsonb_build_object(
    'tanggal', '2026-11-02', 'tipe', 'Pemasukan', 'kategori', 'Gaji',
    'nominal', 10, 'keterangan', ''), null);
  if r2 ->> 'currentPeriod' <> '2027-01' then
    raise exception 'periode mundur: %', r2;
  end if;
  if (select s.value from public.settings s where s.key = 'currentPeriod') <> '2027-01' then
    raise exception 'settings currentPeriod salah';
  end if;

  -- Unique violation selain kunci idempotensi tetap dilempar.
  perform public.add_transaction_v2(jsonb_build_object(
    'tanggal', '2026-12-01', 'tipe', 'Pemasukan', 'kategori', 'Gaji',
    'nominal', 1, 'keterangan', '', 'legacy_id', 'leg-v2'), null);
  begin
    perform public.add_transaction_v2(jsonb_build_object(
      'tanggal', '2026-12-01', 'tipe', 'Pemasukan', 'kategori', 'Gaji',
      'nominal', 1, 'keterangan', '', 'legacy_id', 'leg-v2'), null);
    raise exception 'legacy_id dobel lolos';
  exception when unique_violation then
    null;
  end;

  -- Ubah dengan versi benar -> versi naik; wallet_id tidak dikirim = tetap.
  r := public.update_transaction_v2(v_id, jsonb_build_object(
    'tanggal', '2026-12-10', 'tipe', 'Pengeluaran', 'kategori', 'Makan',
    'nominal', 50000, 'keterangan', 'Bakso besar'), 1);
  if r ->> 'status' <> 'ok' or (r -> 'transaction' ->> 'version')::int <> 2
     or r -> 'transaction' ->> 'wallet_id' <> '83000000-0000-0000-0000-0000000000a1'
     or r ->> 'currentPeriod' <> '2027-01' then
    raise exception 'update versi benar salah: %', r;
  end if;

  -- Versi basi -> conflict + baris kini, tanpa menulis.
  r := public.update_transaction_v2(v_id, jsonb_build_object(
    'tanggal', '2026-12-10', 'tipe', 'Pengeluaran', 'kategori', 'Makan',
    'nominal', 1, 'keterangan', 'timpa'), 1);
  if r ->> 'status' <> 'conflict' or (r -> 'current' ->> 'version')::int <> 2
     or (r -> 'current' ->> 'nominal')::numeric <> 50000 then
    raise exception 'konflik versi salah: %', r;
  end if;
  if (select t.nominal from public.transactions t where t.id = v_id) <> 50000 then
    raise exception 'konflik tetap menulis';
  end if;

  -- NULL = versi terkini (jalur force / fetch-first).
  r := public.update_transaction_v2(v_id, jsonb_build_object(
    'tanggal', '2026-12-10', 'tipe', 'Pengeluaran', 'kategori', 'Makan',
    'nominal', 51000, 'keterangan', 'force'), null);
  if r ->> 'status' <> 'ok' or (r -> 'transaction' ->> 'version')::int <> 3 then
    raise exception 'update force salah: %', r;
  end if;

  -- Baris pengguna lain / tidak ada -> missing, tidak tersentuh.
  r := public.update_transaction_v2('83000000-0000-0000-0000-0000000000b9', jsonb_build_object(
    'tanggal', '2026-12-10', 'tipe', 'Pengeluaran', 'kategori', 'Makan',
    'nominal', 1, 'keterangan', 'bajak'), null);
  if r ->> 'status' <> 'missing' then
    raise exception 'baris orang lain harus missing: %', r;
  end if;
end $$;
reset role;

do $$
begin
  if (select t.keterangan from public.transactions t
      where t.id = '83000000-0000-0000-0000-0000000000b9') <> 'milik B' then
    raise exception 'baris pengguna lain berubah';
  end if;
end $$;

-- Akun nonaktif: RLS menolak insert persis seperti jalur PostgREST lama.
update public.profiles set status = 'suspended'
 where id = '83000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub', '83000000-0000-0000-0000-000000000001', true);
do $$
begin
  begin
    perform public.add_transaction_v2(jsonb_build_object(
      'tanggal', '2026-12-01', 'tipe', 'Pemasukan', 'kategori', 'Gaji',
      'nominal', 1, 'keterangan', ''), null);
    raise exception 'akun nonaktif bisa menambah transaksi';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;
rollback;
