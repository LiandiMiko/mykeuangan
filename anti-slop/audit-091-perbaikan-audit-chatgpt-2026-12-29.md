# Audit 091 · Perbaikan temuan audit ulang v3.30.0–v3.39.0

Dasar `origin/main` `36223eb` (v3.39.0, PR #110). Branch `worktree-agent-a5878439dc4704999`, commit kode `4a2f02b` dan `bd62086`. Penulis: Claude (Opus 5.5).

Catatan ini memperbaiki temuan D1, T1, I1, dan I2 dari audit ulang di [`docs/SERAH-TERIMA.md`](../docs/SERAH-TERIMA.md). Nomor versi tidak naik dan tidak ada rilis APK. Tidak ada migrasi yang dipasang, tidak ada fungsi yang di-deploy, dan `DORMANCY_ENABLED` serta cron `mk-account-cleanup` tidak disentuh.

## Implementasi

| ID | Perubahan |
|---|---|
| D1 | Migrasi baru `supabase/migrations/20261229200000_dormancy_backlog_schedule.sql` mengganti `public.advance_dormancy` dengan signature, `security definer`, `search_path=''`, revoke, dan grant yang sama. Hanya cabang `suspend` yang berubah: (a) syarat tambahan `d-prior<6` → `return null`; (b) saat suspend, `dormant_since = greatest(base, (today-20) WIB)` dan `reminder_day = least(coalesce(reminder_day,0), 20)`. Akun lama menjalani pengingat 21/28, peringatan 29, dan hapus paling cepat 30. Akun yang di-suspend tepat di hari ke-20 tidak berubah (`greatest` = `base`). Migrasi `20261228160000_dormancy.sql` tidak diedit. |
| D1 | `supabase/functions/account-cleanup/logic.ts` `classifyUser`: cabang suspend akun aktif mensyaratkan `days - prior >= SUSPEND_GAP` (6). Penahanan karena permintaan buka akun kini meniru SQL secara penuh: hari < 37 **atau** kurang dari 9 hari sejak suspend (`HOLD_AFTER_SUSPEND`). Sebelumnya hanya syarat hari 37. |
| D1 | Manifest (`status: "pending"`, `ledgerVersion: null`), README Step 80 ("Belum terpasang") dan pohon migrasi, `tests/sprint1-isolasi-dokumen.test.js`, dan `tests/sql/ci-run-release-migrations.sh`. Migrasi baru dipasang ulang sesudah `20261228160000_dormancy.sql` diulang, sebelum `dormancy-regression.sql`. |
| D1 | `web/privacy.html` dan `web/terms.html`: satu kalimat transisi di paragraf ID dan satu di paragraf EN. Isinya: akun yang sudah lama tidak aktif saat penghapusan otomatis mulai dijalankan menerima pengingat dulu, ditangguhkan paling cepat 6 hari kemudian, lalu mengikuti jadwal hari ke-21 sampai ke-30 (hari penangguhan dihitung hari ke-20). Klaim lain tidak berubah. |
| I1 | `account-cleanup/index.ts`: `fetchPendingRequestUserIds()` membaca `unsuspend_requests` berstatus `pending` (satu query service-role, berhalaman 1000) dan mengisi `user.pending`. Akun yang ditahan berhenti di `classifyUser`, sebelum `captureBotToken` mendekripsi token bot. Gagal membaca = throw, sama dengan `fetchProfiles`. Kode mati `nextDayDate` dan rujukan `revalidateDeletion` dihapus, indentasi blok hapus dirapikan. |
| T1 | Modul baru `supabase/functions/telegram-bot/confirm.ts` menjadi satu-satunya pintu pratinjau konfirmasi alur lama (teks bebas, foto, voice). `startPreview` memberi setiap pending `nonce` 12 hex acak dan `uid` pemilik. Semua tombol membawa nonce: `confirm_save`, `confirm_cancel`, `confirm_back`, `confirm_wallet`, `confirm_edit_cat`, dan `set_cat_<idx>` (paling panjang 29 byte). |
| T1 | Simpan: `delete … eq(chat_id).eq(kind,'pending').eq(payload->>uid).eq(payload->>nonce).gt(expires_at).select('payload').maybeSingle()`, pola `take()` di `wizard.ts`. Hasil null → "Sudah disimpan atau pratinjau kedaluwarsa", tanpa menyimpan. `saveTx(c, p, 'tgconfirm:'+nonce)` membuat indeks unik `(user_id, idempotency_key)` menjadi pagar kedua. |
| T1 | Batal memakai delete bersyarat nonce yang sama. Kembali, ubah kategori, dan ganti dompet hanya berlaku bila `pending.nonce === n` dan `pending.uid === c.uid`; kalau tidak, balasannya "Pratinjau ini sudah diganti, pakai pesan terbaru". Ubah kategori dan ganti dompet menulis draf dengan nonce baru lewat update bersyarat nonce lama (compare-and-swap), sehingga tombol pratinjau sebelumnya ikut basi. Callback lama tanpa nonce ditolak dengan pesan ramah, tanpa menyimpan atau menghapus. |
| T1 | `index.ts` mendelegasikan ke `handleConfirmCallback`. `ai.ts` dan `commands.ts` memanggil `startPreview`. `confirmPreview` pindah dari `ai.ts` ke `confirm.ts`. |
| T6 | `tests/wave2-telegram-personal-bot.test.js`: `BOT_FILES` auto-discover semua `telegram-bot/*.ts`. Dua kueri sistem di `reminders-bot.ts` yang kini ikut diaudit dicatat di allowlist beserta alasannya (housekeeping `reminder_deliveries` per `sent_at`, dan `profiles` kandidat pengingat yang sudah opt-in). |
| I2 | `web/supabase-auth.js` `purgeLocalRevisions(uid)`: saat logout (sesudah pemeriksaan antrean offline lolos) dan saat hapus akun berhasil (kedua alur hapus akun keluar lewat `logout({force:true, purgeDeletedAccount:true})`), salinan akun yang keluar dibuang dari IndexedDB `mk-personal-revisions`. `indexedDB.deleteDatabase` dipanggil bila tidak ada salinan akun lain yang tersisa. Fungsi selalu resolve dan dibatasi 3 detik. |
| Tes | `tests/account-cleanup.test.js`: kasus yang hilang dipulihkan (tanpa tanggal → skip; isi pesan peringatan; larangan `console.log` di `index.ts` dan `logic.ts`; akun ditahan tanpa `final_warning_at` di hari ≥30 tidak dihapus; backlog d=100). Ditambah tes penahanan 9 hari, tes "migrasi D1 hanya mengubah cabang suspend" (badan lama dan baru dibandingkan sesudah baris suspend dibuang), dan tes wiring I1. Impor mati dirapikan. `tests/langkah9-revalidasi-delete.test.js`: impor `revalidateDeletion` dihapus. |
| Tes | Baru: `tests/audit091-telegram-konfirmasi-nonce.test.js` (8 tes, `confirm.ts` dijalankan apa adanya dengan `telegram_pending` tiruan) dan `tests/audit091-revisi-lokal-dibersihkan.test.js` (5 tes, IndexedDB tiruan). `tests/sql/dormancy-regression.sql`: kasus d=100 dan akun normal hari 20. |

## Review keamanan

Reviewer independen: **belum**. Review akan dikerjakan agen lain yang tidak menulis kode ini, dalam mode hanya baca. Tabel di bawah berisi temuan asal dan status perbaikannya. Temuan baru dari review ditambahkan di sini beserta status perbaikannya.

| Temuan | Severity | Status |
|---|---|---|
| D1: akun lama → suspend H+1, peringatan H+2, hapus H+3 bila `DORMANCY_ENABLED=true`, bertentangan dengan Privasi/Syarat | medium | Diperbaiki di branch (SQL + Edge + kebijakan). Menunggu pemasangan migrasi dan deploy `account-cleanup`. |
| T1: konfirmasi Telegram lama tidak atomik; ketuk ganda mencatat dua kali; Simpan di pratinjau lama menyimpan draf terbaru | low | Diperbaiki di branch. Menunggu deploy `telegram-bot`. |
| I1: `user.pending` tidak pernah diisi; akun yang ditahan didekripsi token botnya setiap run | info | Diperbaiki di branch. Menunggu deploy `account-cleanup`. |
| I2: revisi lokal terenkripsi di IndexedDB tidak dihapus saat logout atau hapus akun | info | Diperbaiki di branch. Ikut rilis web berikutnya. |

Catatan untuk reviewer:
- **Otorisasi:** `advance_dormancy` tetap `security definer`, `search_path=''`, EXECUTE hanya `service_role`. Grant diperiksa regresi SQL dan `tests/account-cleanup.test.js`.
- **IDOR lewat callback Telegram:** pending kini terikat `uid` selain `chat_id`. Nonce bukan rahasia otorisasi. Fungsinya membedakan pratinjau, sedangkan otorisasi tetap dari chat yang terhubung.
- **Penghapusan data:** cabang `delete` dan seluruh syarat klaim tidak berubah. Tes pembanding badan fungsi lama dan baru menguncinya.
- **Perbedaan sengaja dari instruksi I2:** `deleteDatabase` hanya dipanggil bila tidak ada salinan akun lain di perangkat. Alasannya: database ini menyimpan salinan beberapa akun (kunci = uid). Menghapusnya utuh saat satu akun dihapus akan membuang cadangan lokal akun lain yang tidak terkait. Untuk perangkat dengan satu akun, hasilnya sama dengan `deleteDatabase` langsung.

## Verifikasi

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Suite penuh `TZ=UTC` | terbukti | 1758/1758 lulus pada `bd62086`, checkout LF terpisah, 172 berkas `tests/*.test.js` tanpa `migration-drift-gate`, sesudah `npm run build:css` dan `npm run build` |
| Suite penuh `TZ=Asia/Jakarta` | terbukti | 1758/1758 lulus pada `bd62086`, perintah dan berkas sama |
| Guardrail (`tests/guardrail-*.test.js`) | terbukti | Termasuk di suite di atas. Baseline hanya naik (lihat di bawah) |
| `migration-drift-gate` | sengaja merah | `scripts/check-migration-drift.mjs` hanya melaporkan `20261229200000_dormancy_backlog_schedule.sql status='pending'` dan `ledgerVersion` null. Ini perilaku yang diharapkan sebelum pemasangan (komentar manifest). Di Windows, berkas tes ini memang gagal untuk alasan lain |
| Regresi SQL `fresh-feature` | teruji sintetis | `tests/sql/ci-run-release-migrations.sh` tanpa diubah, di klaster PostgreSQL 17.7 lokal sekali pakai (shim `docker exec` ke `127.0.0.1`), exit 0, 101 berkas diterapkan |
| Regresi SQL `upgrade-v32052` | teruji sintetis | Sama, exit 0, 103 berkas diterapkan termasuk seed dan verify upgrade |
| Regresi SQL gagal di kode lama | terbukti | `dormancy-regression.sql` dengan `advance_dormancy` lama gagal di asersi D1 pertama. Blok d=100 saja gagal di `suspend` hari 101 |
| Tes T1 gagal di semantik lama | terbukti | Salinan `confirm.ts` yang dikembalikan ke pola lama (getTemp → saveTx → hapus tanpa nonce) gagal di 4 tes perilaku dan 1 tes wiring |
| Tes D1 gagal di `logic.ts` lama | terbukti | `logic.ts` dari `36223eb` mengembalikan `suspend` di hari 101–106; yang baru `skip` sampai hari 105 |
| `deno lint` / `deno check --frozen` (`account-cleanup`, `telegram-bot`) | belum diverifikasi | Deno tidak terpasang di mesin ini. Pemeriksa impor lokal: semua nama yang diimpor dipakai dan diekspor modul sumbernya. Bukti resmi menunggu workflow `edge-functions.yml` |
| Docker `postgres:17` | belum diverifikasi | Docker Desktop mati. Diganti klaster PostgreSQL 17 lokal (di atas). CI `database-regression.yml` menjadi acuan |
| Run Actions | belum ada | Branch belum di-push |
| Probe produksi | tidak berlaku | Tidak ada perubahan produksi |
| Bot Telegram nyata dan IndexedDB di browser/WebView | belum diverifikasi | Hanya teruji sintetis dengan tiruan |

**Baseline `tests/guardrail-baseline.json`** (semua naik, tidak ada yang turun):
- `tests/account-cleanup.test.js`: 13/72 → 23/130.
- `tests/wave2-telegram-personal-bot.test.js`: 25/76 → 26/79.
- `tests/sql/dormancy-regression.sql`: 22 → 46 assert.
- Berkas baru: `tests/audit091-telegram-konfirmasi-nonce.test.js` 11/56 dan `tests/audit091-revisi-lokal-dibersihkan.test.js` 5/25.

**Tes lama yang disesuaikan, tanpa melonggarkan:**
- `tests/sql/dormancy-regression.sql`, kasus akun yang di-suspend di hari 30: perilakunya memang sengaja berubah (D1). Akun kini ditaruh di hari ke-20, jadi asersinya memeriksa `dormant_since` hari ke-20 dan menolak `warn` hari 30 sesaat sesudah suspend. Simulasi 10 hari berlalu sekarang ikut memundurkan `dormant_since`. Asersi peringatan dan klaim sesudahnya tetap sama.
- `tests/aturan-kategori-langkah3.test.js`: pemeriksaan penanda `p.ruleNote` di pratinjau kini membaca `confirm.ts`, tempat pratinjau dipindahkan.
- Harness vm di `rotasi-kunci-s1-s2-s5`, `v328-gelombang2-backend`, `wave3-edge-functions`, dan `wave5-execution-tests` memuat `confirm.ts` sesudah `planning.ts`.
- Migrasi baru ditutup `end;\n$$;` supaya pembaca definisi efektif di `tests/sprint1-wallet-balance-checks.test.js` menemukannya.

## Pemulihan

**Revert kode:** `git revert bd62086 4a2f02b` (beserta commit catatan ini) sebelum merge. Sesudah merge, revert merge commit-nya. Tidak ada perubahan skema tabel atau data.

**Revert produksi** bila migrasi sudah terpasang dan terjadi regresi:
- Jalankan ulang isi `create or replace function public.advance_dormancy` dari `20261228160000_dormancy.sql` sebagai migrasi baru. Fungsi lama kembali aktif. Kolom tidak berubah, sehingga tidak ada data yang perlu dipulihkan. Akun yang sudah di-suspend dengan `dormant_since` hari ke-20 tetap mengikuti jadwal 21–30 dari titik itu.
- `account-cleanup` dan `telegram-bot` bisa di-deploy ulang dari `36223eb` (v13 dan v43 identik dengan commit itu).
- Selama `DORMANCY_ENABLED` tidak disetel dan `mk-account-cleanup` dijeda, `advance_dormancy` hanya dipanggil dalam mode preview, jadi migrasi ini tidak mengubah data apa pun.

**Urutan produksi** (semuanya atas izin pemilik per tindakan, dicatat di `docs/log-produksi.json`, dan suite penuh hijau di CI pada commit yang dipasang):
1. Migrasi `20261229200000_dormancy_backlog_schedule` lewat MCP `apply_migration` dengan nama `dormancy_backlog_schedule`. Catat `ledgerVersion`, ubah manifest ke `applied` dan README Step 80 ke "Sudah terpasang". Drift gate menjadi hijau.
2. Merge ke `main`.
3. Deploy `account-cleanup` dari `main`: `index.ts`, `logic.ts`, `../_shared/supabase-key-from-env.ts`, `verify_jwt = false`. Probe: POST tanpa `x-cron-secret` → 403, OPTIONS → 200, GET → 405. Satu run `x-dry-run: true` untuk preview jumlah backlog.
4. Deploy `telegram-bot` dari `main`: `ai.ts`, `chart.ts`, `commands.ts`, `confirm.ts`, `core.ts`, `index.ts`, `jobs.ts`, `menu.ts`, `navigation.ts`, `planning.ts`, `reminders-bot.ts`, `reminders.ts`, `wallets.ts`, `wizard.ts`, `../_shared/supabase-key-from-env.ts`, `verify_jwt = false`. Probe: POST tanpa secret → 403, OPTIONS → 204, GET → 405.

Migrasi aman dipasang sebelum `account-cleanup` baru: `classifyUser` lama hanya mengusulkan suspend lebih awal, dan SQL yang baru menolaknya. Pratinjau Telegram yang terkirim sebelum deploy `telegram-bot` tidak punya nonce, jadi tombolnya dijawab dengan pesan "versi lama" dan tidak menyimpan apa pun.

## Belum diverifikasi dan catatan

- `deno lint`, `deno check --frozen`, dan Docker `postgres:17` menunggu CI.
- Alur Telegram nyata (ketuk ganda di klien Telegram, pesan lama sebelum deploy) belum dicoba di bot sungguhan.
- `purgeLocalRevisions` belum dicoba di Chrome/WebView Android sungguhan. `deleteDatabase` yang berstatus `blocked` (tab lain masih membuka database) dianggap terjadwal dan logout tetap jalan.
- Tanggal "Diperbarui: 28 Desember 2026" di Privasi/Syarat tidak diubah, karena dikunci tes dan instruksi melarang mengubah klaim lain. Pemilik bisa memutuskan apakah tanggal itu dinaikkan saat kalimat transisi mulai berlaku.
- `tests/audit-kritis1-auto-delete.test.js` masih mengimpor nama yang sudah tidak ada di `logic.ts` (`hasValidWarning`, `userWarningNotification`, `telegramWarningText`). Nama itu tidak dipakai di tes tersebut, tetapi belum dirapikan di sini.
