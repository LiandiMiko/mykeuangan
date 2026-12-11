# Anti-drift migrasi — runbook singkat

Latar: 11 Des 2026 ditemukan dua migrasi 5 Des belum terpasang
produksi selama 6 hari (5 RPC absen, FK workspace masih CASCADE,
email anggota bocor ke viewer). Data terdampak nol, tapi kelas
kegagalannya tidak boleh terulang diam-diam.

## Aturan migrasi baru (urutan aman)

1. Tulis `supabase/migrations/<14digit>_<nama>.sql` — idempotent
   (`if not exists` / `create or replace` / guard `to_regprocedure`,
   bukan `to_regproc`), revoke dari `public, anon` (bukan PUBLIC
   saja), grant seminimal mungkin.
2. Pasang ke produksi (Management API / MCP) dan probe objeknya
   sesudahnya (fungsi/tabel/ACL/FK benar-benar ada).
3. Catat buku besar: insert baris
   `supabase_migrations.schema_migrations (version, name, statements, created_by)`
   dengan version = timestamp file repo.
4. Tambah entri di `supabase/migrations-manifest.json`
   (`status: "applied"`, `ledgerVersion` = version baris buku besar).
5. Baru buat/merge PR. Gerbang CI `scripts/check-migration-drift.mjs`
   (job `verify`, required) GAGAL bila manifest tertinggal, status
   belum `applied`, atau RPC yang dipanggil klien tidak
   didefinisikan migrasi mana pun.

Catatan sejarah: 11 migrasi lama tercatat di buku besar dengan
timestamp waktu pasang via MCP (bukan timestamp file); 54 baris
di-backfill 11 Des 2026 sesudah objeknya terverifikasi ada, dengan
keterangan jujur di kolom `statements` — waktu pasang asli tidak
dikarang. `ledgerVersion` di manifest memetakan keduanya.

## Probe berkala

`.github/workflows/migration-drift-probe.yml` jalan Senin
09:17 WIB + manual: memanggil RPC `migration_drift_snapshot()`
(EXECUTE hanya `service_role`, migrasi `20261211120000`) dan
membandingkan buku besar + fungsi public produksi dengan manifest
dan RPC klien. Drift → satu issue terbuka berjudul tetap
(anti-spam: tidak membuat issue baru selama yang lama terbuka).

**Status 11 Des 2026: TERBLOKIR secret.** GitHub Actions belum
punya `SUPABASE_SERVICE_ROLE_KEY` (yang ada hanya
`SUPABASE_URL` + `SUPABASE_ANON_KEY`). Selama secret belum
ditambah pemilik repo dari dashboard Supabase, run probe
menyatakan TERBLOKIR di ringkasan dan hijau — itu bukan bukti
produksi bersih. Jangan pernah menempel service-role key di
chat/repo; masukkan langsung ke Settings → Secrets → Actions.

## Gerbang performa

`e2e/perf-gate.spec.js` (suite E2E required): Mode Demo, seed
5.000 transaksi, CPU diperlambat 4×, median pindah tab bersih
Histori/Budgeting/Dashboard < 300 ms dan render pertama panel
kotor < 2.000 ms (acuan v3.22.2 bersih 51–124 ms; regresi
v3.22.0 Histori 2.069 ms; run CI pertama PR #86 mengukur median
tab 26–35 ms + render pertama 67–319 ms, jadi ambang = margin
~6–10× angka runner), scroll Histori median ≥ 40 FPS tanpa
throttle CPU (CI terukur 60,5 FPS; acuan >50 FPS browser nyata).
Di VM lokal lambat gerbang bisa merah tanpa regresi.
