# Backup DB terenkripsi + latihan restore

Workflow `.github/workflows/db-backup.yml` (v3.28) mem-backup database
produksi setiap hari pukul 04.30 WIB dan bisa dijalankan manual
(**Actions → Backup DB terenkripsi + latihan restore → Run workflow**).

Isi backup: skema `public` (semua data aplikasi) dan `auth` (akun,
identitas Google, faktor MFA) dalam format `pg_dump --format=custom`,
plus hitungan baris tabel kunci sebelum dan sesudah dump. Data sesi dan
token auth sengaja TIDAK ikut (`--exclude-table-data`):
`auth.refresh_tokens`, `auth.sessions`, `auth.mfa_amr_claims`,
`auth.mfa_challenges`, `auth.flow_state`, `auth.one_time_tokens`,
`auth.audit_log_entries`. Strukturnya tetap ikut; sesudah restore,
pengguna cukup login ulang.

Bundel dienkripsi dengan [age](https://age-encryption.org) ke dua
penerima: kunci publik pemilik dan kunci efemeral yang dibuat job itu
sendiri. Job yang sama lalu memulihkan bundel ke Postgres 17 sekali
pakai memakai kunci efemeral, mencocokkan hitungan baris, dan menghapus
kunci efemeral. Kunci privat pemilik tidak pernah ada di GitHub.

Yang TIDAK ikut: file Storage (foto struk di bucket), secret Edge
Functions, isi Vault, jadwal pg_cron, dan konfigurasi Auth dashboard.
Itu didokumentasikan terpisah (`docs/AUTH-CONFIG.md`,
`supabase/schedule.sql`, `docs/ROTASI-KUNCI.md`).

Selama secret di bawah belum diisi, workflow tetap hijau dengan notice
"Backup DB dilewati". Hijau tanpa notice = backup + latihan restore
benar-benar jalan.

## Kenapa wajib terenkripsi, dan kenapa artifact opt-in

Repo ini **publik**. Log, ringkasan job, dan artifact workflow bisa
dilihat dan diunduh akun GitHub mana pun, dan unduhan itu bisa disimpan
penyerang selamanya (simpan sekarang, coba buka nanti). Karena itu:

- dump tidak pernah diunggah tanpa enkripsi;
- **upload artifact mati secara bawaan.** Hanya aktif bila variabel
  repo `BACKUP_UPLOAD_ARTIFACT` bernilai `true` (Settings → Secrets and
  variables → Actions → Variables). Tanpa itu, workflow tetap
  membuktikan backup bisa dibuat dan dipulihkan, tetapi bundelnya ikut
  hilang bersama runner;
- arsip jangka panjang sebaiknya disimpan di storage privat milik
  pemilik (mis. drive pribadi atau bucket privat), tetap dalam bentuk
  terenkripsi, bukan sebagai artifact repo publik;
- log dan ringkasan hanya berisi status cocok/tidak per tabel, tanpa
  angka baris, ukuran dump, atau teks error pg_restore;
- connection string masuk ke container `postgres:17` lewat env, jadi
  tidak muncul di argumen `docker run` maupun log. Di dalam container,
  `psql`/`pg_dump` menerimanya sebagai argumen proses; itu dapat
  diterima karena runner dan container sekali pakai. `tar` dan `age`
  dijalankan tanpa variabel URL itu di environment-nya.

Siapa pun yang memegang kunci privat age pemilik bisa membaca backup.
Simpan kunci privat di pengelola password, bukan di repo.

## Langkah pemilik mengisi secret (sekali)

### 1. Buat pasangan kunci age khusus backup

Di komputer sendiri (bukan server bersama):

```bash
# Windows: winget install FiloSottile.age   macOS: brew install age
age-keygen -o mykeuguech-backup.agekey
```

Perintah itu mencetak `Public key: age1...`. age 1.3 ke atas membuat
kunci post-quantum hybrid secara bawaan (`age1pq1...`, kunci privat
`AGE-SECRET-KEY-PQ-1...`); itu yang disarankan karena bundel bisa
disimpan orang lalu dicoba dibuka bertahun-tahun kemudian. Workflow
membuat kunci efemeral sejenis dengan kunci pemilik (age menolak
campuran penerima PQ dan X25519 klasik), jadi kedua jenis didukung.
Untuk restore manual, pakai age 1.3 atau lebih baru.

File `mykeuguech-backup.agekey` berisi kunci privat. Simpan file itu di
pengelola password + satu salinan offline. Simpan di luar folder repo
dan jangan pernah commit. Kunci privat ini TIDAK diisi ke GitHub.

### 2. Ambil connection string session pooler

Supabase Dashboard → project → **Connect** → **Session pooler**
(bukan "Direct connection": runner GitHub tidak punya IPv6). Bentuknya:

```
postgresql://postgres.<PROJECT_REF>:<PASSWORD_DB>@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres
```

Ganti `<PASSWORD_DB>` dengan password database (Settings → Database →
Reset password bila lupa; reset memutus koneksi lain yang memakai
password lama). Role `postgres` dibutuhkan karena dump membaca skema
`auth`.

### 3. Buat Environment `backup` dan isi secret di sana

Secret backup disimpan di Environment, bukan secret repo, supaya hanya
job yang memakai Environment itu dari branch `main` yang bisa
membacanya.

1. GitHub repo → **Settings → Environments → New environment** → nama
   `backup` → **Configure environment**.
2. **Deployment branches and tags** → **Selected branches and tags** →
   tambahkan aturan branch `main`. Jangan tambahkan required reviewer:
   run terjadwal akan menunggu persetujuan setiap hari.
3. Di bagian **Environment secrets** → **Add environment secret**:

| Nama secret (Environment `backup`) | Isi |
| --- | --- |
| `SUPABASE_DB_URL` | connection string langkah 2 |
| `BACKUP_ENCRYPTION_PUBLIC_KEY` | baris `age1...` / `age1pq1...` dari langkah 1 |

Bila secret yang sama pernah dibuat sebagai secret repo, hapus versi
repo-nya supaya hanya Environment `backup` yang menyimpannya.

4. Opsional, hanya bila memang ingin menyimpan bundel terenkripsi
   sebagai artifact 7 hari (lihat risiko di atas): **Settings → Secrets
   and variables → Actions → Variables → New repository variable**,
   nama `BACKUP_UPLOAD_ARTIFACT`, nilai `true`.

### 4. Jalankan sekali manual

Actions → **Backup DB terenkripsi + latihan restore** → **Run
workflow** (branch `main`). Harapan: job **Backup DB terenkripsi +
latihan restore** hijau tanpa notice "dilewati", dengan tabel status
"cocok" untuk `auth.users`, `public.profiles`, `public.transactions`,
`public.wallets`, dan tabel kunci lain di ringkasan run. Artifact
`db-backup-encrypted` hanya muncul bila langkah 3.4 diaktifkan.

## Arsip otomatis ke bucket privat (G8, opsional)

Sesudah latihan restore lolos, workflow bisa menyalin bundel yang sama
(`.tar.age` + `.sha256`, tetap terenkripsi) ke bucket privat
S3-compatible di prefix `db-backup/`. Tanpa secret di bawah, langkah ini
dilewati dengan notice dan perilaku workflow sama seperti sebelumnya.
Bila hanya sebagian secret yang diisi, job merah supaya konfigurasi
setengah jadi tidak terlihat seperti backup tersimpan.

Dua pilihan yang ditimbang:

| Opsi | Kelebihan | Kekurangan | Status |
| --- | --- | --- | --- |
| **Cloudflare R2** (atau S3-compatible lain) lewat `aws s3 cp --endpoint-url` | Di luar Supabase, jadi bencana di project Supabase tidak ikut menghapus arsip; token bisa dibatasi ke satu bucket dengan izin tulis saja; lifecycle rule bawaan; AWS CLI sudah ada di runner GitHub | Butuh akun Cloudflare dan empat secret | **Diimplementasikan** |
| Supabase Storage bucket privat (Storage API + service key) | Tidak perlu layanan baru | Arsip tinggal di project yang sama dengan yang di-backup; butuh kunci service_role di GitHub (akses penuh DB), jauh lebih luas dari yang perlu | Tidak dipakai |

### Langkah pemilik (R2)

1. Cloudflare Dashboard → **R2** → **Create bucket** (mis.
   `mykeuguech-db-backup`), lokasi otomatis, akses publik **tetap mati**.
2. **R2 → Manage API tokens → Create API token**: izin **Object Read &
   Write**, *Specify bucket* → hanya bucket tadi, TTL sesuai kebiasaan
   rotasi. Catat *Access Key ID*, *Secret Access Key*, dan endpoint
   `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.
3. Retensi lewat lifecycle bucket, bukan workflow: bucket → **Settings →
   Object lifecycle rules → Add rule** → prefix `db-backup/` → *Delete
   objects* sesudah **35 hari** (harian = sekitar 35 bundel). Untuk
   cadangan bulanan lebih lama, pindahkan satu bundel per bulan secara
   manual ke prefix lain di luar aturan itu.
4. GitHub → Settings → Environments → `backup` → **Environment
   secrets**:

| Nama secret (Environment `backup`) | Isi |
| --- | --- |
| `BACKUP_S3_BUCKET` | nama bucket langkah 1 |
| `BACKUP_S3_ENDPOINT` | endpoint langkah 2 (wajib `https://`) |
| `BACKUP_S3_ACCESS_KEY_ID` | Access Key ID langkah 2 |
| `BACKUP_S3_SECRET_ACCESS_KEY` | Secret Access Key langkah 2 |

5. Jalankan workflow manual sekali. Ringkasan run menulis "Arsip bucket
   privat: <nama bundel> tersimpan di prefix db-backup/", dan objeknya
   terlihat di bucket.

Workflow memakai region `auto` dan mematikan checksum tambahan AWS CLI
(`AWS_REQUEST_CHECKSUM_CALCULATION=when_required`) karena R2 tidak
mendukung semua algoritmanya. Untuk penyedia S3-compatible lain, isi
endpoint penyedia itu; region `auto` mungkin perlu diganti di workflow.

Kunci R2 hanya bisa menulis/membaca bucket itu dan isinya terenkripsi
age, jadi kebocoran kunci R2 tidak membuka data. Kunci privat age tetap
hanya di pengelola password pemilik.

## Backup manual ke storage privat

Untuk arsip jangka panjang tanpa artifact publik, jalankan skrip yang
sama di komputer sendiri (butuh Docker + age, Linux/macOS/WSL):

```bash
export SUPABASE_DB_URL='<connection string langkah 2>'   # ketik sendiri, jangan simpan di riwayat bersama
export BACKUP_ENCRYPTION_PUBLIC_KEY='age1...'
mkdir -p ~/arsip-mykeuguech
BACKUP_OUT=~/arsip-mykeuguech bash scripts/db-backup.sh
unset SUPABASE_DB_URL
```

Bundel `.tar.age` + `.sha256` di `~/arsip-mykeuguech` lalu dipindah ke
storage privat.

## Restore manual / restore sungguhan

Butuh Docker, age 1.3+, dan bundel `.tar.age` (dari artifact opt-in,
bucket R2 `db-backup/`, atau arsip privat pemilik).

```bash
# 1. Jalankan Postgres 17 kosong.
docker run -d --name mk-drill -e POSTGRES_PASSWORD=drill-only postgres:17
# 2. Pulihkan + cocokkan hitungan (skrip yang sama dengan CI), memakai
#    kunci privat pemilik.
BACKUP_FILE=./mykeuguech-db-<UTC>.tar.age \
AGE_IDENTITY_FILE=./mykeuguech-backup.agekey \
PG_CONTAINER=mk-drill \
  bash scripts/db-restore-drill.sh
```

Hasil ada di database `drill` container `mk-drill`. Untuk restore ke
project Supabase baru (bencana), lihat urutan di
`docs/RENCANA-PINDAH-REGION-SINGAPURA.md` bagian "Pindah data": dump
yang sama dipakai, tetapi skema `auth` dipulihkan dengan
`--data-only` ke project yang skema auth-nya sudah dibuat Supabase.

## Rantai pasok

- age 1.4.0 dipasang dari arsip rilis resmi dengan SHA-256 terpin
  (`scripts/install-age.sh`, berisi `age` dan `age-keygen`). Hash itu
  diambil dari unduhan pertama 27 Des 2026 (trust on first use) dan
  belum diverifikasi dari sumber kedua. Pemilik sebaiknya memverifikasi
  sekali, mis. mengunduh arsip yang sama dari jaringan lain lalu
  membandingkan `sha256sum`, atau memeriksa bukti transparansi rilis
  age (`.proof`) dengan alat yang disarankan proyek age.
- Image Postgres dipin ke digest indeks multi-arch `postgres:17`
  (17.12) di `scripts/db-backup.sh` dan service container workflow.
  Menaikkan versi = ganti digest di kedua tempat bersamaan.

## Batas yang diketahui

- Hitungan baris diambil sebelum dan sesudah `pg_dump` (bukan dalam
  snapshot yang sama). Latihan restore lolos bila hitungan hasil
  restore ada di antara keduanya; aktivitas tinggi tepat saat backup
  bisa membuat latihan gagal palsu. Jalankan ulang workflow.
- Objek khusus Supabase (event trigger, publikasi realtime, peran
  internal) bisa gagal dibuat di Postgres biasa. Itu dicatat sebagai
  jumlah "error objek" dan tidak menggagalkan latihan selama data
  tabel kunci lengkap.
- Tanpa `BACKUP_UPLOAD_ARTIFACT=true` dan tanpa secret `BACKUP_S3_*`
  workflow hanya membuktikan backup + restore berjalan; salinan yang
  bisa dipulihkan harus disimpan pemilik di storage privat.
