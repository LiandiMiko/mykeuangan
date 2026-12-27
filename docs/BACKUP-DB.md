# Backup DB terenkripsi + latihan restore

Workflow `.github/workflows/db-backup.yml` (v3.28) mem-backup database
produksi setiap hari pukul 04.30 WIB dan bisa dijalankan manual
(**Actions → Backup DB terenkripsi + latihan restore → Run workflow**).

Isi backup: skema `public` (semua data aplikasi) dan `auth` (akun,
identitas Google, sesi) dalam format `pg_dump --format=custom`, plus
hitungan baris tabel kunci sebelum dan sesudah dump. Bundel dienkripsi
dengan [age](https://age-encryption.org) ke kunci publik pemilik, lalu
disimpan sebagai artifact `db-backup-encrypted` selama 7 hari.

Yang TIDAK ikut: file Storage (foto struk di bucket), secret Edge
Functions, isi Vault, jadwal pg_cron, dan konfigurasi Auth dashboard.
Itu didokumentasikan terpisah (`docs/AUTH-CONFIG.md`,
`supabase/schedule.sql`, `docs/ROTASI-KUNCI.md`).

Selama secret di bawah belum diisi, workflow tetap hijau dengan notice
"Backup DB dilewati". Hijau tanpa notice = backup benar-benar jalan.

## Kenapa wajib terenkripsi

Repo ini **publik**. Log, ringkasan job, dan artifact workflow bisa
diunduh orang lain. Karena itu:

- dump tidak pernah diunggah tanpa enkripsi;
- log dan ringkasan hanya berisi status cocok/tidak per tabel, tanpa
  angka baris, ukuran dump, atau teks error pg_restore;
- connection string hanya lewat env ke container `postgres:17`, tidak
  pernah sebagai argumen baris perintah.

Siapa pun yang memegang kunci privat age bisa membaca backup. Simpan
kunci privat di pengelola password, bukan di repo.

## Langkah pemilik mengisi secret (sekali)

### 1. Buat pasangan kunci age khusus backup

Di komputer sendiri (bukan server bersama):

```bash
# Windows: winget install FiloSottile.age   macOS: brew install age
age-keygen -o mykeuguech-backup.agekey
```

Perintah itu mencetak `Public key: age1...`. age 1.3 ke atas membuat
kunci post-quantum hybrid secara bawaan (`age1pq1...`, kunci privat
`AGE-SECRET-KEY-PQ-1...`); itu yang disarankan karena artifact repo
publik bisa disimpan orang lalu dicoba dibuka bertahun-tahun kemudian.
Workflow memasang age 1.4.0 terpin (`scripts/install-age.sh`), jadi
kunci PQ maupun X25519 klasik sama-sama didukung. Untuk restore manual,
pakai age 1.3 atau lebih baru.

File `mykeuguech-backup.agekey` berisi kunci privat. Simpan file itu di
pengelola password + satu salinan offline. Simpan di luar folder repo
dan jangan pernah commit.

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

### 3. Isi GitHub Secrets

GitHub repo → **Settings → Secrets and variables → Actions → New
repository secret**:

| Nama secret | Isi | Wajib |
| --- | --- | --- |
| `SUPABASE_DB_URL` | connection string langkah 2 | ya |
| `BACKUP_ENCRYPTION_PUBLIC_KEY` | baris `age1...` dari langkah 1 | ya |
| `BACKUP_ENCRYPTION_PRIVATE_KEY` | isi lengkap file `.agekey` (baris `AGE-SECRET-KEY-...`) | tidak; tanpa ini latihan restore dilewati |

Pertimbangan `BACKUP_ENCRYPTION_PRIVATE_KEY`: latihan restore otomatis
butuh kunci privat di GitHub Secrets. Secret hanya terbaca workflow di
repo ini (tidak oleh PR dari fork), tetapi siapa pun yang bisa
mengubah workflow di branch repo ini bisa membacanya. Bila itu tidak
bisa diterima, kosongkan secret ini dan lakukan latihan restore manual
(bagian di bawah) sebulan sekali.

### 4. Jalankan sekali manual

Actions → **Backup DB terenkripsi + latihan restore** → **Run
workflow**. Harapan:

- job **Backup DB terenkripsi** hijau, artifact `db-backup-encrypted`
  muncul di halaman run;
- job **Latihan restore backup** hijau dengan tabel status "cocok"
  untuk `auth.users`, `public.profiles`, `public.transactions`,
  `public.wallets`, dan tabel kunci lain.

## Latihan restore manual / restore sungguhan

Butuh Docker dan age di komputer sendiri.

```bash
# 1. Unduh artifact db-backup-encrypted dari halaman run, ekstrak zip-nya.
# 2. Jalankan Postgres 17 kosong.
docker run -d --name mk-drill -e POSTGRES_PASSWORD=drill-only postgres:17
# 3. Pulihkan + cocokkan hitungan (skrip yang sama dengan CI).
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

## Batas yang diketahui

- Hitungan baris diambil sebelum dan sesudah `pg_dump` (bukan dalam
  snapshot yang sama). Latihan restore lolos bila hitungan hasil
  restore ada di antara keduanya; aktivitas tinggi tepat saat backup
  bisa membuat latihan gagal palsu. Jalankan ulang workflow.
- Objek khusus Supabase (event trigger, publikasi realtime, peran
  internal) bisa gagal dibuat di Postgres biasa. Itu dicatat sebagai
  jumlah "error objek" dan tidak menggagalkan latihan selama data
  tabel kunci lengkap.
- Artifact hanya 7 hari. Untuk arsip lebih lama, unduh artifact
  mingguan ke penyimpanan pribadi (tetap terenkripsi).
