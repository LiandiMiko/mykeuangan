# Audit 091 · v3.39.1 · Kepatuhan lintas agen

Baseline 36223eb70f04556e50c1f4cd98f2e70ff4a0a299. Satu kandidat pada fix/kepatuhan-audit-3391. Audit lama tetap menjadi catatan historis. Ralatnya tercantum dalam serah terima.

## Implementasi

| ID | Perubahan |
|---|---|
| D1, I1 | Tunggu minimal enam hari kalender WIB sesudah pengingat dan periksa kembali permintaan pemulihan saat revalidasi. Kandidat SQL diuji terpisah sebelum dicatat sebagai migrasi. Cron tetap dijeda. |
| T1 | Pratinjau teks dan media terikat pemilik, chat, waktu dan nonce. Simpan atau batal mengonsumsi tepat satu baris. Edit memakai pembaruan bersyarat. Tombol lama ditolak. |
| K1, K2 | Kontras tombol Ramp. Pesan siklus akun dua bahasa di calon fungsi SQL, termasuk badan yang diteruskan ke Telegram. |
| K3, P4 | Pemilik memilih batas hari keenam dan publikasi otomatis dengan status QA tercatat. Ini bukan izin untuk merge atau mengaktifkan penghapusan. |
| K5–K8 | Kamus ID/EN untuk Mini App, evaluasi dan revisi. Aksi tombol didelegasikan. Hapus salinan hanya untuk pemilik setelah penghapusan akun berhasil. Logout biasa mempertahankan salinan. |

## Review keamanan

Review independen baca saja oleh agen review_keamanan. Perbaikan ditinjau ulang, termasuk pergantian akun selama IndexedDB.

| Lokasi dan skenario | Severity | Status |
|---|---|---|
| telegram-bot/index.ts, bukti gagal setelah transaksi masuk | medium | Kunci idempotensi per pratinjau dan arahan periksa riwayat. Kegagalan alert tidak mengulang simpan. |
| ui-feat-account.js, akun berubah selama penghapusan | medium | Pemilik dicek sebelum dan sesudah operasi asinkron. Tidak memakai ID terakhir untuk purge. |
| supabase-auth.js, berganti akun saat membuka DB | low | Cek ulang sebelum membersihkan PIN dan memperbarui widget. |
| ci-run-release-migrations.sh, regresi asli dapat tertutup kandidat | low | Uji fungsi lama lebih dulu lalu kandidat dan kasus terlambat. |
| ui-dashboard.js, status pengingat tertinggal saat ganti bahasa | low | Kunci terjemahan digunakan saat render ulang. |

## Verifikasi

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Sebelum | 12 gagal dari 65 | Tes akun, hapus Google dan konfirmasi baru terhadap baseline. Tes Telegram lama tidak punya API pratinjau baru. |
| UTC dan Asia/Jakarta | 74/74 per zona, terarah | node --test --test-concurrency=1 untuk account-cleanup, guardrail-dormancy, konfirmasi-telegram, guardrail-kartu-rilis, v339-review, google-only-delete-account |
| PR [#111](https://github.com/LiandiMiko/mykeuangan/pull/111), `899cc2d` | Lulus | [Verifikasi](https://github.com/LiandiMiko/mykeuangan/actions/runs/52573401733), [PostgreSQL, tiga job](https://github.com/LiandiMiko/mykeuangan/actions/runs/52573401830), [Deno](https://github.com/LiandiMiko/mykeuangan/actions/runs/52573401801), [Playwright 30/30](https://github.com/LiandiMiko/mykeuangan/actions/runs/52573401730). |
| `main` setelah merge, `0810c6c` | Lulus | [UTC dan Asia/Jakarta masing-masing 1.758/1.758, Pages 492e5fbfceba](https://github.com/LiandiMiko/mykeuangan/actions/runs/52576181422), [Deno](https://github.com/LiandiMiko/mykeuangan/actions/runs/52576181297), [publikasi Android](https://github.com/LiandiMiko/mykeuangan/actions/runs/52576181357). |
| [Playwright main](https://github.com/LiandiMiko/mykeuangan/actions/runs/52576181738) | 28 langsung, 2 setelah diulang | Ramp 390 dan 1280 px. Pengukuran tinggi tombol menghasilkan 43,999969482421875 px terhadap batas 44 px. Pemeriksaan warna lulus. |
| Supabase 30 Desember | Migrasi terverifikasi | `dormancy_grace`, ledger `20261230041041`. Isi fungsi sama dengan kandidat pada 0810c6c. Akses anon dan authenticated ditolak, service_role diizinkan. Cron cleanup tetap dijeda. Izin tercatat di docs/log-produksi.json. |
| Perangkat | Belum diverifikasi | QA HP fisik, Telegram nyata dan WebView masih terbuka. |

## Pemulihan

Sebelum merge batalkan kandidat. Sesudah merge, revert lewat PR dan terbitkan patch lebih tinggi untuk APK. Jangan turunkan versi Android. Bila Edge sudah dipasang, jeda job terkait dengan izin pemilik, pertahankan simulasi dan pulihkan fungsi terdahulu bersama dependensi serta konfigurasi JWT. Jangan aktifkan cleanup atau mengembalikan aturan lama yang dapat memperpendek jeda. Tombol lama dapat kedaluwarsa. Periksa riwayat sebelum membuat ulang draf. Penghapusan salinan setelah akun dihapus tidak bisa dibatalkan.

## Penyesuaian uji bahasa

Run 52572835401 pada 5126ef8 gagal karena U27 mencari teks literal di modul pengingat. Sesuai pedoman, teks berpindah ke kamus ID dan EN. Pengujian sekarang mewajibkan kedua kalimat yang tepat, pemanggilan kamus, escape HTML dan penyisipan petunjuk. Pemeriksaan sakelar ketika belum terhubung tetap berlaku.

## Rekonsiliasi migrasi

Run 52677053898 menemukan inventaris terpin belum memuat migrasi baru dan pembaca definisi fungsi mengasumsikan penutup SQL di awal baris. Inventaris ditambah dan tes kini memeriksa pembuka serta penutup tanpa syarat posisi baris. Berkas SQL tetap identik dengan kandidat yang diuji dan dipasang. Ketiga job PostgreSQL lulus pada run 52677053904.

## Verifikasi produksi 30 Desember 2026

[PR #112](https://github.com/LiandiMiko/mykeuangan/pull/112) masuk ke main pada `c6a5556`. [Verifikasi dan Pages](https://github.com/LiandiMiko/mykeuangan/actions/runs/52678937153) lulus dengan 1.758/1.758 per zona dan build `492e5fbfceba`. [Browser](https://github.com/LiandiMiko/mykeuangan/actions/runs/52678937179) lulus 29 langsung dan satu setelah diulang. Rilis Android tetap v3.39.1.

Kedua fungsi dipasang dari `0810c6c` dengan izin terpisah di `docs/log-produksi.json`. Status ACTIVE dan `verify_jwt=false` sesuai konfigurasi. Probe tanpa secret pada endpoint produksi menghasilkan hasil berikut.

| Fungsi | Berkas cocok | GET | OPTIONS | POST |
|---|---|---|---|---|
| account-cleanup v14 | 3/3 | 405 | 200 | 403 |
| telegram-bot v44 | 14/14 | 405 | 204 | 403 |

OPTIONS cleanup mengembalikan 200 sesuai handler, berbeda dari acuan umum 204. Setelah deploy, isi fungsi SQL tetap cocok dan cron cleanup tetap dijeda. Tidak ada perubahan DORMANCY_ENABLED, eksekusi job, atau transaksi uji. Uji Telegram nyata dan HP fisik belum dilakukan.
