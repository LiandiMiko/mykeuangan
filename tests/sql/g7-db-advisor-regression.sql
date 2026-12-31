\set ON_ERROR_STOP on
-- Gelombang 7 saran advisor: indeks FK, policy initplan, hak EXECUTE
-- count_activation_step. Disposable full-chain fixture; semua baris
-- di-rollback.
begin;

do $$
declare
  v_fk record;
  v_missing text[] := '{}';
  v_qual text;
  v_proc regprocedure := 'public.count_activation_step(text)'::regprocedure;
begin
  -- 1. Setiap FK di lima tabel advisor punya indeks valid dengan kolom FK
  --    sebagai kolom terdepan (kriteria lint unindexed_foreign_keys).
  for v_fk in
    select c.conrelid::regclass::text as tbl, c.conname, c.conkey
    from pg_constraint c
    where c.contype = 'f'
      and c.conname in ('admin_audit_logs_actor_user_id_fkey', 'telegram_chats_user_id_fkey',
                        'telegram_pairings_user_id_fkey', 'unsuspend_requests_decided_by_fkey',
                        'workspace_invites_created_by_fkey')
  loop
    if not exists (
      select 1 from pg_index i
      where i.indrelid = v_fk.tbl::regclass and i.indisvalid
        and (i.indkey::int2[])[0:array_length(v_fk.conkey, 1) - 1] = v_fk.conkey
    ) then
      v_missing := v_missing || v_fk.conname::text;
    end if;
  end loop;
  assert cardinality(v_missing) = 0, format('FK tanpa indeks terdepan: %s', v_missing);
  assert (select count(*) from pg_constraint where contype = 'f' and conname in (
    'admin_audit_logs_actor_user_id_fkey', 'telegram_chats_user_id_fkey',
    'telegram_pairings_user_id_fkey', 'unsuspend_requests_decided_by_fkey',
    'workspace_invites_created_by_fkey')) = 5, 'kelima FK advisor ada di fixture';
  assert (select count(*) from pg_indexes where schemaname = 'public' and indexname in (
    'idx_admin_audit_logs_actor_user_id', 'idx_telegram_chats_user_id',
    'idx_telegram_pairings_user_id', 'idx_unsuspend_requests_decided_by',
    'idx_workspace_invites_created_by')) = 5, 'lima indeks kandidat terpasang';

  -- 2. Policy select owner: auth.uid() hanya dalam subquery (initplan),
  --    perintah, role, dan permissive tidak berubah.
  select qual into v_qual from pg_policies
  where schemaname = 'public' and tablename = 'workspace_invites'
    and policyname = 'workspace_invites_select_owner';
  assert v_qual is not null, 'workspace_invites_select_owner ada';
  assert v_qual ~ 'SELECT auth\.uid\(\)', format('auth.uid() terbungkus select: %s', v_qual);
  assert regexp_replace(v_qual, 'SELECT auth\.uid\(\)', '', 'g') !~ 'auth\.', format('tidak ada auth.<fn>() telanjang: %s', v_qual);
  assert v_qual ~ 'is_workspace_member\(workspace_id, ''owner''::text\)', 'syarat pemilik workspace tetap';
  assert exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'workspace_invites'
      and policyname = 'workspace_invites_select_owner'
      and cmd = 'SELECT' and roles = array['authenticated']::name[]
      and permissive = 'PERMISSIVE' and with_check is null
  ), 'policy tetap FOR SELECT TO authenticated, permissive';
  assert (select count(*) from pg_policies
          where schemaname = 'public' and tablename = 'workspace_invites') = 2,
    'workspace_invites tetap dua policy (select dan delete owner)';

  -- 3. count_activation_step: anon boleh (funnel sebelum login),
  --    authenticated dan PUBLIC tidak; tetap definer dengan search_path tetap.
  assert has_function_privilege('anon', v_proc, 'execute'), 'anon tetap boleh mengirim langkah funnel';
  assert not has_function_privilege('authenticated', v_proc, 'execute'), 'authenticated tidak diberi EXECUTE';
  assert not exists (
    select 1 from pg_proc p, aclexplode(p.proacl) a
    where p.oid = v_proc and a.grantee = 0
  ), 'PUBLIC tidak punya EXECUTE';
  assert (select prosecdef from pg_proc where oid = v_proc), 'tetap security definer';
  assert (select proconfig from pg_proc where oid = v_proc) = array['search_path=public'], 'search_path tetap';
  assert obj_description(v_proc, 'pg_proc') ~ 'Sengaja bisa dipanggil anon', 'alasan anon tercatat di katalog';
end $$;

-- Perilaku anon: allowlist menolak langkah asing, langkah sah bertambah,
-- plafon harian menahan hitungan.
set local role anon;
do $$
begin
  begin
    perform public.count_activation_step('drop_table');
    raise exception 'langkah asing diterima';
  exception when others then
    assert sqlerrm = 'Unknown activation step', format('pesan tolak tak terduga: %s', sqlerrm);
  end;
  perform public.count_activation_step('app_open');
  perform public.count_activation_step('app_open');
end $$;
reset role;

do $$
declare
  v_day date := (now() at time zone 'Asia/Jakarta')::date;
begin
  assert (select count from public.activation_counts where day = v_day and step = 'app_open') >= 2,
    'dua panggilan anon tercatat';
  update public.activation_counts set count = 10000 where day = v_day and step = 'app_open';
end $$;

set local role anon;
select public.count_activation_step('app_open');
reset role;

do $$
begin
  assert (select count from public.activation_counts
          where day = (now() at time zone 'Asia/Jakarta')::date and step = 'app_open') = 10000,
    'plafon 10000 per langkah per hari menahan hitungan';
end $$;

rollback;
