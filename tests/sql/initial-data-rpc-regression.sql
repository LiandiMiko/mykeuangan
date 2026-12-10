\set ON_ERROR_STOP on
-- Tambal lag putaran 2 langkah 4: RPC get_initial_data + indeks +
-- bungkus (select auth.uid()) policy. Disposable full-chain
-- fixture; every row is rolled back.
begin;
insert into auth.users(id, email) values
  ('80000000-0000-0000-0000-000000000001', 'initial-rpc-a@example.test'),
  ('80000000-0000-0000-0000-000000000002', 'initial-rpc-b@example.test');
-- Trigger onboarding membuat profil aktif; pastikan eksplisit.
insert into public.profiles(id, email, status) values
  ('80000000-0000-0000-0000-000000000001', 'initial-rpc-a@example.test', 'active'),
  ('80000000-0000-0000-0000-000000000002', 'initial-rpc-b@example.test', 'active')
on conflict (id) do update set status = 'active';

insert into public.transactions(id, user_id, tanggal, tipe, kategori, nominal, keterangan)
values
  ('80000000-0000-0000-0000-000000000011', '80000000-0000-0000-0000-000000000001',
   current_date, 'Pengeluaran', 'Makan', 50000, 'milik A'),
  ('80000000-0000-0000-0000-000000000012', '80000000-0000-0000-0000-000000000002',
   current_date, 'Pengeluaran', 'Makan', 99000, 'milik B');
insert into public.settings(user_id, key, value)
values ('80000000-0000-0000-0000-000000000001', 'payrollDay', '25')
on conflict (user_id, key) do update set value = excluded.value;

-- Guard grant: anon/public ditolak, authenticated boleh.
do $$
begin
  if has_function_privilege('anon', 'public.get_initial_data()', 'execute') then
    raise exception 'anon bisa execute get_initial_data';
  end if;
  if has_function_privilege('public', 'public.get_initial_data()', 'execute') then
    raise exception 'public bisa execute get_initial_data';
  end if;
  if not has_function_privilege('authenticated', 'public.get_initial_data()', 'execute') then
    raise exception 'authenticated tidak bisa execute get_initial_data';
  end if;
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'get_initial_data'
      and p.prosecdef
  ) then
    raise exception 'get_initial_data harus SECURITY INVOKER';
  end if;
  if not exists (select 1 from pg_indexes
                 where schemaname = 'public' and indexname = 'recurring_user_idx') then
    raise exception 'indeks recurring(user_id) hilang';
  end if;
  if not exists (select 1 from pg_indexes
                 where schemaname = 'public' and indexname = 'assets_user_idx') then
    raise exception 'indeks assets(user_id) hilang';
  end if;
  -- Tidak ada policy public tersisa dengan auth.uid() tanpa bungkus
  -- initplan (deparse Postgres: "( SELECT auth.uid() AS uid)").
  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') || coalesce(with_check, '')) like '%auth.uid()%'
      and (coalesce(qual, '') || coalesce(with_check, '')) not like '%SELECT auth.uid()%'
  ) then
    raise exception 'masih ada policy auth.uid() tanpa (select ...)';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '80000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
declare
  v jsonb := public.get_initial_data();
  k text;
begin
  foreach k in array array['transactions','categories','entities','assets',
    'budgets','recurring','settings','snapshots','wallets','transfers',
    'goals','asset_history','goal_history','receipt_attachments'] loop
    if jsonb_typeof(v -> k) is distinct from 'array' then
      raise exception 'kunci % bukan array: %', k, v -> k;
    end if;
  end loop;
  if not (v -> 'transactions' @> '[{"id":"80000000-0000-0000-0000-000000000011"}]'::jsonb) then
    raise exception 'transaksi pemilik hilang dari RPC: %', v -> 'transactions';
  end if;
  if v -> 'transactions' @> '[{"id":"80000000-0000-0000-0000-000000000012"}]'::jsonb then
    raise exception 'transaksi pengguna lain bocor lewat RPC';
  end if;
  if not (v -> 'settings' @> '[{"key":"payrollDay","value":"25"}]'::jsonb) then
    raise exception 'settings pemilik hilang dari RPC: %', v -> 'settings';
  end if;
end $$;
reset role;
rollback;
