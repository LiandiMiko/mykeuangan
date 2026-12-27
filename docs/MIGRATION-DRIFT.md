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

Pra-registrasi (sejak v3.28): migrasi yang ditulis di branch tetapi
belum dipasang boleh langsung masuk manifest dengan
`"status": "pending"` dan `"ledgerVersion": null`. Gerbang tetap
merah (dua masalah per file: status bukan `applied` dan
`ledgerVersion` tidak valid), tetapi pesannya menyebut file mana yang
menunggu pemasangan, bukan "manifest tertinggal". Pemasang mengganti
keduanya sesudah langkah 2-3 di atas, di PR yang sama sebelum merge.

Catatan sejarah: 11 migrasi lama tercatat di buku besar dengan
timestamp waktu pasang via MCP (bukan timestamp file); 54 baris
di-backfill 11 Des 2026 sesudah objeknya terverifikasi ada, dengan
keterangan jujur di kolom `statements` — waktu pasang asli tidak
dikarang. `ledgerVersion` di manifest memetakan keduanya.

## Probe berkala

`.github/workflows/migration-drift-probe.yml` jalan Senin
09:17 WIB + manual: terhubung ke Postgres produksi sebagai
role `drift_probe_ro` (migrasi `20261215090200`, S5 15 Des
2026) yang **hanya** punya `SELECT` pada
`supabase_migrations.schema_migrations`, lalu membandingkan
buku besar itu dengan manifest repo. Drift → satu issue
terbuka berjudul tetap (anti-spam: tidak membuat issue baru
selama yang lama terbuka).

Sejak S5 probe **tidak lagi memakai `service_role`**: secret
CI yang bocor hanya membocorkan daftar versi/nama migrasi,
bukan data pengguna. Pemeriksaan "RPC klien terdefinisi
migrasi repo" tetap dijaga gerbang CI required di atas;
probe mingguan khusus membuktikan buku besar produksi
selaras manifest. RPC lama `migration_drift_snapshot()`
tetap ada untuk pemeriksaan manual admin, tapi workflow
tidak memakainya lagi.

**Status: TERBLOKIR secret sampai Liandi bertindak.**
GitHub Actions butuh secret `DRIFT_PROBE_DATABASE_URL`
(connection string session pooler sebagai `drift_probe_ro`;
password role dibuat Liandi sendiri sesudah migrasi S5
terpasang — langkah persisnya di `docs/ROTASI-KUNCI.md`).
Selama secret belum ada, run probe menyatakan TERBLOKIR di
ringkasan dan hijau — itu bukan bukti produksi bersih.
Jangan pernah menempel connection string/password di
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
