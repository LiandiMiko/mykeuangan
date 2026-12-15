-- S5 (audit 15 Des 2026): role Postgres baca-saja untuk probe
-- drift migrasi mingguan, menggantikan rencana memakai
-- service_role di GitHub Actions.
--
-- Latar: probe drift (scripts/probe-migration-drift.mjs) butuh
-- membaca buku besar supabase_migrations.schema_migrations di
-- produksi. Memberi GitHub Actions kunci service_role berarti
-- satu secret CI yang bocor = akses penuh semua data pengguna
-- (BYPASSRLS). Role khusus ini hanya diberi SELECT pada SATU
-- tabel buku besar itu: secret CI yang bocor hanya membocorkan
-- daftar versi/nama migrasi.
--
-- Keamanan desain:
-- * Role dibuat TANPA password di repo ini. Password dibuat dan
--   dipasang sendiri oleh Liandi dari dashboard/SQL editor
--   (alter role drift_probe_ro with login password '...'),
--   lalu connection string-nya disimpan sebagai secret GitHub
--   Actions DRIFT_PROBE_DATABASE_URL. Tanpa password, role
--   tidak bisa login sama sekali.
-- * Migrasi ini idempotent dan TIDAK menyentuh login/password
--   role yang sudah ada: menjalankan ulang tidak mengunci
--   probe yang sudah dikonfigurasi Liandi.
-- * Atribut keras: NOBYPASSRLS, bukan superuser, tidak bisa
--   membuat role/database, batas 2 koneksi, statement timeout
--   15 detik, transaksi read-only secara bawaan.
-- * Grant eksplisit HANYA: USAGE skema supabase_migrations +
--   SELECT tabel schema_migrations. Tidak ada grant tabel
--   public/data pengguna. (Privileg bawaan PUBLIC Postgres —
--   mis. EXECUTE fungsi public yang memang dibuka untuk anon —
--   tetap warisan semua role; itu permukaan yang sama dengan
--   anon key publik, bukan akses data.)
-- * Gerbang drift CI yang required (scripts/check-migration-
--   drift.mjs di job verify) TIDAK berubah.
--
-- JANGAN diterapkan ke produksi tanpa persetujuan Liandi
-- (branch+PR; langkah password/secret di docs/ROTASI-KUNCI.md).
begin;

-- Deploy segar/fixture CI belum tentu punya skema buku besar
-- Supabase; buat bila belum ada (di produksi sudah ada = no-op,
-- bentuk kolom meniru tabel aslinya — pola migrasi 20261211120000).
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key,
  statements text[],
  name text,
  created_by text,
  idempotency_key text,
  rollback text[]
);

do $$
begin
  if not exists (
    select 1 from pg_roles where rolname = 'drift_probe_ro'
  ) then
    -- LOGIN tanpa password: tidak bisa masuk sampai Liandi
    -- memasang password sendiri di luar repo.
    create role drift_probe_ro
      login
      nosuperuser
      nocreatedb
      nocreaterole
      noreplication
      nobypassrls
      connection limit 2;
  end if;
end $$;

-- Tegaskan atribut keras walau role SUDAH ADA sebelum migrasi
-- ini dalam keadaan tereskalasi (tambal penantang ringan R-3).
-- Jalur pemasangan produksi (Management API, role postgres
-- bukan superuser) TIDAK bisa alter role ... nosuperuser
-- (42501, terbukti 15 Des 2026), jadi bentuk fail-closed-nya:
-- verifikasi atribut dan GAGALKAN migrasi bila role lama
-- tereskalasi — Liandi memperbaikinya dari dashboard, migrasi
-- tidak pernah meloloskan role berbahaya apa adanya.
-- Login/password TIDAK disentuh.
do $$
declare
  r record;
begin
  select rolsuper, rolcreatedb, rolcreaterole, rolreplication,
         rolbypassrls
    into r
    from pg_roles where rolname = 'drift_probe_ro';
  if r.rolsuper or r.rolcreatedb or r.rolcreaterole
     or r.rolreplication or r.rolbypassrls then
    raise exception
      'drift_probe_ro sudah ada dengan atribut tereskalasi; perbaiki dari dashboard lalu jalankan ulang migrasi';
  end if;
end $$;

alter role drift_probe_ro connection limit 2;

-- Pagar sesi role (aman dijalankan ulang; tidak menyentuh
-- password/login yang sudah dipasang Liandi).
alter role drift_probe_ro set statement_timeout = '15s';
alter role drift_probe_ro set default_transaction_read_only = on;
alter role drift_probe_ro set lock_timeout = '5s';

-- Cabut dulu semua akses eksplisit lama pada skema/tabel buku
-- besar dari role ini, lalu beri tepat yang dibutuhkan probe.
revoke all on schema supabase_migrations from drift_probe_ro;
revoke all on table supabase_migrations.schema_migrations
  from drift_probe_ro;
grant usage on schema supabase_migrations to drift_probe_ro;
grant select on table supabase_migrations.schema_migrations
  to drift_probe_ro;

-- Buku besar tidak boleh dibaca klien aplikasi.
revoke all on table supabase_migrations.schema_migrations
  from public, anon, authenticated;

commit;
