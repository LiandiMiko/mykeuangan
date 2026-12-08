-- Audit pasca update besar v3.21.1 (H, P2): drift grant produksi.
--
-- Temuan: tabel lama di schema public masih memberi grant ke anon
-- (warisan default privileges Supabase), lima fungsi workspace
-- SECURITY DEFINER hanya di-revoke dari PUBLIC (grant eksplisit anon
-- bertahan — pelajaran Wave 4), dan transaction_attachments perlu
-- dirapikan ulang ke select/insert/delete untuk authenticated.
--
-- Migrasi ini defensif + idempoten: semua objek dicek keberadaannya
-- dulu (to_regclass/to_regprocedure — BUKAN to_regproc yang tidak
-- menerima daftar argumen), jadi aman dijalankan ulang dan aman di
-- lingkungan yang sebagian objeknya belum ada.
--
-- Default privileges: objek BARU di public tidak lagi otomatis
-- memberi grant ke anon/authenticated. Konsekuensi untuk migrasi
-- berikutnya (WAJIB diingat): setiap tabel/fungsi baru harus
--   1. enable row level security + policy eksplisit, dan
--   2. grant eksplisit seminimal mungkin (mis. select/insert/update/
--      delete ke authenticated; execute fungsi ke authenticated
--      dan/atau service_role),
--      revoke dari public, anon bila tidak untuk publik.
-- service_role SENGAJA tidak dicabut: edge functions mengandalkannya.
-- Lupa grant = gagal lantang (permission denied), bukan terbuka
-- diam-diam — itu perilaku yang diinginkan.
begin;

-- 1) Semua tabel (termasuk partitioned) lama di public: anon tidak
--    punya urusan langsung dengan tabel aplikasi (akses publik lewat
--    edge function / RPC yang memang dibuka eksplisit).
do $$
declare
  r record;
begin
  for r in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
  loop
    execute format('revoke all on table public.%I from anon', r.relname);
  end loop;
  -- Sequence lama juga: anon tidak perlu nextval/currval.
  for r in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'S'
  loop
    execute format('revoke all on sequence public.%I from anon', r.relname);
  end loop;
end;
$$;

-- 2) Lima fungsi workspace SECURITY DEFINER: revoke execute dari
--    public DAN anon (revoke PUBLIC saja tidak menghapus grant
--    eksplisit anon), lalu pastikan authenticated tetap bisa —
--    fungsi-fungsi ini dipakai klien login + policy RLS workspace.
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'public.get_workspace_members_info(uuid)',
    'public.create_shared_workspace(text)',
    'public.is_workspace_member(uuid,text)',
    'public.create_workspace_invite(uuid,text)',
    'public.join_workspace_by_code(text)'
  ]
  loop
    if to_regprocedure(sig) is not null then
      execute format('revoke execute on function %s from public, anon', sig);
      execute format('grant execute on function %s to authenticated', sig);
    end if;
  end loop;
end;
$$;

-- 3) transaction_attachments: authenticated hanya select/insert/
--    delete (foto struk tidak pernah di-update dari klien).
do $$
begin
  if to_regclass('public.transaction_attachments') is not null then
    revoke all on table public.transaction_attachments from public, anon, authenticated;
    grant select, insert, delete on table public.transaction_attachments to authenticated;
    grant all on table public.transaction_attachments to service_role;
  end if;
end;
$$;

-- 4) Default privileges: objek baru tidak otomatis terbuka.
--    Diterapkan untuk role pembuat objek yang dikenal (postgres =
--    role migrasi Supabase; supabase_admin bila ada) + role saat ini.
--    Kegagalan privilege pada satu role tidak menggagalkan migrasi,
--    tetapi dicatat sebagai notice agar terlihat di log deploy.
do $$
declare
  v_role text;
begin
  foreach v_role in array array['postgres', 'supabase_admin']
  loop
    if exists (select 1 from pg_roles where rolname = v_role) then
      begin
        execute format(
          'alter default privileges for role %I in schema public revoke all on tables from anon, authenticated',
          v_role);
        execute format(
          'alter default privileges for role %I in schema public revoke all on sequences from anon, authenticated',
          v_role);
        execute format(
          'alter default privileges for role %I in schema public revoke execute on functions from public, anon, authenticated',
          v_role);
      exception when insufficient_privilege then
        raise notice 'grant_hardening: default privileges untuk role % tidak bisa diubah oleh %', v_role, current_user;
      end;
    end if;
  end loop;
end;
$$;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

commit;
