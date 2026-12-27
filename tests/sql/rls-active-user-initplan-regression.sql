\set ON_ERROR_STOP on
-- Gelombang 1 v3.27: policy RLS memakai (select public.is_active_user())
-- (initplan), makna tetap: akun aktif melihat barisnya sendiri, akun
-- nonaktif tidak melihat apa pun. Disposable full-chain fixture; semua
-- baris di-rollback.
begin;

do $$
declare
  v_bare int;
  v_wrapped int;
begin
  -- Deparse Postgres untuk bentuk terbungkus:
  -- "( SELECT is_active_user() AS is_active_user)".
  select count(*) into v_bare
  from pg_policies
  where schemaname = 'public'
    and regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''),
                       'SELECT (public\.)?is_active_user\(\)', '', 'g')
        ~ 'is_active_user\(\)';
  if v_bare <> 0 then
    raise exception 'masih ada % policy public dengan is_active_user() telanjang', v_bare;
  end if;

  select count(*) into v_wrapped
  from pg_policies
  where schemaname = 'public'
    and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'SELECT (public\.)?is_active_user\(\)';
  if v_wrapped <> 16 then
    raise exception 'harap 16 policy public terbungkus, dapat %', v_wrapped;
  end if;

  -- Perintah + role tetap sama seperti definisi asal.
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and policyname = 'own rows'
      and (cmd <> 'ALL' or roles <> array['authenticated']::name[] or permissive <> 'PERMISSIVE')
  ) then
    raise exception 'policy own rows berubah perintah/role/permissive';
  end if;
  if (select count(*) from pg_policies
      where schemaname = 'public' and policyname = 'own rows') <> 11 then
    raise exception 'jumlah policy own rows bukan 11';
  end if;
  if (select cmd from pg_policies where schemaname = 'public'
        and tablename = 'telegram_chats' and policyname = 'users_read_own_chats') <> 'SELECT' then
    raise exception 'users_read_own_chats bukan FOR SELECT';
  end if;
  if (select string_agg(policyname || ':' || cmd, ',' order by policyname)
      from pg_policies where schemaname = 'public' and tablename = 'transaction_attachments')
     <> 'own rows delete:DELETE,own rows insert:INSERT,own rows select:SELECT' then
    raise exception 'policy transaction_attachments berubah';
  end if;
  if (select cmd from pg_policies where schemaname = 'public'
        and tablename = 'workspace_members'
        and policyname = 'workspace_members_delete_owner_or_self') <> 'DELETE' then
    raise exception 'workspace_members_delete_owner_or_self bukan FOR DELETE';
  end if;
end $$;

insert into auth.users(id, email) values
  ('81000000-0000-0000-0000-000000000001', 'rls-initplan-a@example.test'),
  ('81000000-0000-0000-0000-000000000002', 'rls-initplan-b@example.test');
insert into public.profiles(id, email, status) values
  ('81000000-0000-0000-0000-000000000001', 'rls-initplan-a@example.test', 'active'),
  ('81000000-0000-0000-0000-000000000002', 'rls-initplan-b@example.test', 'active')
on conflict (id) do update set status = 'active';
insert into public.transactions(id, user_id, tanggal, tipe, kategori, nominal, keterangan)
values
  ('81000000-0000-0000-0000-000000000011', '81000000-0000-0000-0000-000000000001',
   current_date, 'Pengeluaran', 'Makan', 10000, 'milik A'),
  ('81000000-0000-0000-0000-000000000012', '81000000-0000-0000-0000-000000000002',
   current_date, 'Pengeluaran', 'Makan', 20000, 'milik B');

set local role authenticated;
select set_config('request.jwt.claim.sub', '81000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  if (select count(*) from public.transactions) <> 1 then
    raise exception 'akun aktif harus melihat tepat barisnya sendiri';
  end if;
  if not exists (select 1 from public.transactions
                 where id = '81000000-0000-0000-0000-000000000011') then
    raise exception 'baris pemilik hilang';
  end if;
end $$;
reset role;

update public.profiles set status = 'suspended'
where id = '81000000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', '81000000-0000-0000-0000-000000000001', true);
do $$
begin
  if exists (select 1 from public.transactions) then
    raise exception 'akun nonaktif tidak boleh melihat baris apa pun';
  end if;
  begin
    insert into public.transactions(user_id, tanggal, tipe, kategori, nominal, keterangan)
    values ('81000000-0000-0000-0000-000000000001', current_date,
            'Pengeluaran', 'Makan', 1, 'harus ditolak');
    raise exception 'insert akun nonaktif lolos RLS';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;
rollback;
