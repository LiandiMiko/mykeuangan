-- Gelombang 1 v3.27: bungkus public.is_active_user() di policy RLS
-- menjadi (select public.is_active_user()).
--
-- Latar: 20261210040000_initial_data_rpc sudah membungkus auth.uid()
-- menjadi initplan, tetapi is_active_user() masih dipanggil per baris
-- (fungsi STABLE tanpa argumen; tiap panggilan membaca profiles).
-- Dengan subquery skalar, planner menghitungnya sekali per query.
-- Fungsi tidak punya argumen dan tidak bergantung pada baris, jadi
-- hasilnya identik: makna policy tidak berubah.
--
-- Cakupan = semua policy aktif yang memakai is_active_user() menurut
-- rekonstruksi rantai migrasi repo (19 policy):
--   - 11 "own rows" FOR ALL (20261115040200 + financial_goals 20261116000000)
--   - users_read_own_chats FOR SELECT (20261128030000)
--   - 3 policy transaction_attachments select/insert/delete (20261208010000)
--   - workspace_members_delete_owner_or_self FOR DELETE (20261203120000)
--   - 3 policy storage.objects lampiran struk (20261208010000, bila skema
--     storage ada)
-- Policy lain yang dulu memakainya sudah di-drop (telegram_pairings
-- users_manage_own_pairings, workspaces_insert/delete_owner).
--
-- Perintah (FOR ...), role (TO authenticated), dan sifat permissive
-- disalin persis dari definisi asalnya; ekspresi USING/WITH CHECK
-- persis versi 20261210040000, hanya is_active_user() yang dibungkus.
-- DROP POLICY IF EXISTS + CREATE dalam satu transaksi: idempotent dan
-- tidak ada jeda tanpa policy yang terlihat transaksi lain.
begin;
set local lock_timeout = '5s';

do $$
declare
  t text;
begin
  foreach t in array array[
    'settings', 'categories', 'entities', 'transactions', 'assets',
    'budgets', 'portfolio_snapshots', 'recurring', 'wallets', 'transfers',
    'financial_goals'
  ] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using (user_id = (select auth.uid()) and (select public.is_active_user()))
         with check (user_id = (select auth.uid()) and (select public.is_active_user()))',
      t
    );
  end loop;
end $$;

drop policy if exists "users_read_own_chats" on public.telegram_chats;
create policy "users_read_own_chats" on public.telegram_chats
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()));

drop policy if exists "own rows select" on public.transaction_attachments;
create policy "own rows select" on public.transaction_attachments
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()));
drop policy if exists "own rows insert" on public.transaction_attachments;
create policy "own rows insert" on public.transaction_attachments
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_active_user()));
drop policy if exists "own rows delete" on public.transaction_attachments;
create policy "own rows delete" on public.transaction_attachments
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()));

drop policy if exists workspace_members_delete_owner_or_self on public.workspace_members;
create policy workspace_members_delete_owner_or_self on public.workspace_members
  for delete to authenticated
  using (
    (select public.is_active_user())
    and (
      user_id = (select auth.uid())
      or public.is_workspace_member(workspace_id, 'owner')
    )
    and role <> 'owner'
  );

-- Policy storage.objects hanya ada bila skema storage terpasang
-- (produksi ya, harness CI lokal tidak) — guard sama seperti
-- migrasi lampiran struk asalnya.
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute $receipt$
      drop policy if exists "receipt attachments select own" on storage.objects;
      create policy "receipt attachments select own" on storage.objects
        for select to authenticated
        using (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = (select auth.uid())::text
          and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
          and (select public.is_active_user())
        );
      drop policy if exists "receipt attachments insert own" on storage.objects;
      create policy "receipt attachments insert own" on storage.objects
        for insert to authenticated
        with check (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = (select auth.uid())::text
          and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
          and (select public.is_active_user())
          and exists (
            select 1 from public.transaction_attachments a
            where a.storage_path = name and a.user_id = (select auth.uid())
          )
        );
      drop policy if exists "receipt attachments delete own" on storage.objects;
      create policy "receipt attachments delete own" on storage.objects
        for delete to authenticated
        using (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = (select auth.uid())::text
          and (select public.is_active_user())
        );
    $receipt$;
  end if;
end;
$$;

commit;
