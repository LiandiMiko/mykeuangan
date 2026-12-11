-- Tambal drift migrasi (11 Des 2026): probe drift berkala read-only.
--
-- Latar: dua migrasi 5 Des (split atomik + lifecycle workspace)
-- ternyata belum terpasang produksi selama 6 hari tanpa ada yang
-- tahu — buku besar supabase_migrations.schema_migrations hanya
-- berisi 11 dari 65 migrasi repo dan tidak ada pemeriksa berkala.
-- Sesudah tambal + backfill buku besar (54 baris dicatat dengan
-- keterangan jujur, waktu pasang asli tidak dikarang), fungsi ini
-- memberi snapshot read-only untuk dibandingkan dengan manifest
-- repo (supabase/migrations-manifest.json) oleh
-- scripts/probe-migration-drift.mjs yang dijalankan terjadwal
-- dari GitHub Actions (.github/workflows/migration-drift-probe.yml).
--
-- Keamanan: SECURITY DEFINER hanya untuk membaca dua katalog
-- (buku besar migrasi + nama fungsi public). EXECUTE hanya untuk
-- service_role — dicabut dari public, anon, dan authenticated
-- (pelajaran Wave 4: revoke dari PUBLIC saja tidak menghapus grant
-- eksplisit anon, jadi ketiganya disebut). Tidak mengembalikan
-- data pengguna apa pun: hanya versi/nama migrasi dan nama fungsi.
-- Idempotent: aman dijalankan ulang.

begin;

-- Deploy segar/fixture CI belum tentu punya skema buku besar
-- Supabase; buat bila belum ada (di produksi sudah ada = no-op,
-- bentuk kolom meniru tabel aslinya).
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key,
  statements text[],
  name text,
  created_by text,
  idempotency_key text,
  rollback text[]
);

create or replace function public.migration_drift_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'ledger', coalesce((
      select jsonb_agg(
               jsonb_build_object('version', s.version, 'name', s.name)
               order by s.version)
        from supabase_migrations.schema_migrations s
    ), '[]'::jsonb),
    'functions', coalesce((
      select jsonb_agg(distinct p.proname)
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.migration_drift_snapshot()
  from public, anon, authenticated;
grant execute on function public.migration_drift_snapshot()
  to service_role;

commit;
