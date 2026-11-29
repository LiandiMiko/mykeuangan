# Audit 057 — Kunci PIN Mengikat Sesi + Privasi Widget (B1, A1, A2)

**Tanggal:** 30 November 2026
**Versi:** v3.20.30 (dari v3.20.29)
**Branch:** `feat/pin-widget-privacy` → PR (belum dibuat saat audit ini ditulis)
**Status:** SELESAI — implementasi + tes + build terverifikasi; menunggu verifikasi independen koordinator lalu merge
**Skor Konoha / pemindaian aislop:** tidak dijalankan dalam pengerjaan ini (di luar tugas yang diberikan; tidak ada skor yang dikarang)

## Status

Audit ulang v3.20.29 (30 Nov 2026, Prioritas 2) menemukan tiga celah di kunci PIN + widget Android:

- **B1 — PIN bisa dilewati:** `web/ui-feat-account.js:1052-1054` (`verifyAppPinIfEnabled()`) langsung `return true` bila `localStorage.getItem('mk_app_pin_hash')` kosong. Siapa pun yang menghapus dua kunci localStorage (`mk_app_pin_hash` + `mk_pin_lock_state_v1`, lewat DevTools / USB debugging) langsung masuk aplikasi tanpa PIN dan tanpa password — padahal sesi login + data sudah ada di perangkat.
- **A1 — widget memamerkan saldo meski terkunci PIN:** `web/widget-snapshot.js` tidak pernah memeriksa kunci PIN (`grep hideNominal/privacy` = 0); `scripts/android-widget/java/MkWidgetProvider.java:133` selalu merender saldo dari snapshot terakhir.
- **A2 — chip "＋ Catat" tidak terbaca:** warna `#059669` di atas putih = kontras 3,77:1 (gagal WCAG AA 4,5:1); padding 7dp atas/bawah ≈ 30dp total, di bawah target ketuk 48dp.

Audit ini mendokumentasikan perbaikan ketiganya. **Tidak ada perubahan server**: tanpa migrasi database, tanpa perubahan Edge Function — maka tidak ada probe akun demo (skill `supabase_demo_account_verification` tidak terpicu; alasannya dicatat di §Bukti Tes).

## Cakupan

- `web/ui-feat-offline.js` — `pinCrypto`: `derivePinSessionKek` (domain `mk-session-key:`, PBKDF2 600.000), `randomBytes`, `encryptWithKey`/`decryptWithKey` (+34/−0)
- `web/supabase-core.js` — storage adapter sadar-PIN (`pinAwareStorage`) di `createClient` (+158/−0)
- `web/ui-feat-account.js` — seksi "SESI TERIKAT PIN (B1)": bind/unlock/restore/unbind, `verifyAppPinIfEnabled` ditulis ulang, saklar saldo widget di modal Pengaturan Akun, snapshot "••••" saat PIN berubah/terkunci (+390/−5)
- `web/supabase-auth.js` — cabang PIN-first di `bootAuth`, `mk_session_pin_bound` di `LOGOUT_STORAGE_KEYS` (+33/−0)
- `web/widget-snapshot.js` — A1: kunci `mk_widget_show_balance`, masker "••••", snapshot bertopeng selalu menimpa saldo lama (+69/−0)
- `scripts/android-widget/java/MkWidgetProvider.java` — render "••••" bila `masked:true` (+16/−0)
- `scripts/android-widget/res-layout/mk_widget_4x2.xml` — padding chip 7dp → 12dp; `res-drawable/mk_widget_chip.xml` — `#059669` → `#047857` (+10/−0)
- `src/i18n.html` — 5 kunci baru ID + EN (`pin.session_bind_failed_text`, `pin.pin_reset_needed`, `pin.pin_reset_needed_text`, `widget.show_balance`, `widget.show_balance_hint`); `pin.app_hint` diperbarui ID + EN (+16/−0)
- `tests/pin-session-binding.test.js` — **BARU** (12 tes); `tests/widget-android.test.js` — +5 tes A1/A2; `tests/wave6b-nav-forms-flows.test.js`, `tests/wave6c-ui-copy-consistency.test.js` — penyesuaian hitungan/asersi yang berubah karena fitur ini (lihat §Perubahan Tes Lama)
- Version bump v3.20.30: `package.json`, `src/Index.html`, `src/updates.html` (kartu rilis baru 6 item, 30 Nov 2026; kartu v3.20.29 jadi `<details>`; label "Menampilkan **51 rilis**"), `README.md`, pin versi di 4 file tes
- **Di luar cakupan:** semua fitur/logika lain, keenam tema, migrasi Supabase, Edge Functions, `web/config.js`, file anti-slop lama, APK (dibangun CI setelah merge)

## Temuan Forensik / Akar Masalah

### 1. B1 — baris bypass lama, dan kenapa ia fatal
`verifyAppPinIfEnabled()` lama (pra-v3.20.30):

```js
const savedHash = localStorage.getItem('mk_app_pin_hash');
if (!savedHash) return true;   // <-- baris bypass (audit B1, :1052-1054)
```

Asumsi di balik baris itu — "hash kosong = PIN belum pernah diset" — salah di satu arah: hash kosong juga berarti **"hash dihapus"**. Hash PIN, kunci lock-state, DEK wrap, dan token sesi semuanya tinggal di localStorage/IndexedDB yang sama, yang bisa dihapus siapa pun yang memegang perangkat sebentar dengan DevTools/USB debugging. Token sesi (`sb-<ref>-auth-token`) tersimpan **plaintext**, jadi setelah bypass, penyerang bukan hanya melihat UI — ia memegang token login yang bisa dipakai memanggil Supabase langsung dari luar aplikasi.

### 2. B1 — pendekatan (a) DIPILIH, pendekatan (b) DITOLAK sebagai satu-satunya pertahanan
Dua pendekatan dipertimbangkan (sesuai tugas):

- **(a) Ikat sesi Supabase ke PIN** — token sesi dienkripsi kunci turunan PIN (AES-GCM 256-bit, PBKDF2 600.000 SHA-256, domain KEK `mk-session-key:` — domain berbeda dari DEK kunci Gemini `mk-data-key:`), pola yang sama dengan DEK di `web/ui-ai.js`. Envelope `mk-pin-session-v1:` (salt+IV+ciphertext) **MENGGANTIKAN** nilai `sb-<ref>-auth-token` di localStorage. Tanpa PIN yang benar, token tidak bisa dibaca dari storage mana pun — **DIPILIH**.
- **(b) Flag "PIN aktif" di server + paksa login ulang bila flag aktif tapi hash lokal hilang** — **DITOLAK sebagai satu-satunya pertahanan**: token tetap plaintext di localStorage, jadi penyerang dengan DevTools/USB debugging bisa menyalin token lalu memanggil Supabase langsung, melewati aplikasi sepenuhnya. Flag server hanya mengunci pintu depan; (a) mengunci brankasnya.

Verifikasi kelayakan (a) dilakukan SEBELUM menulis kode, terhadap bundle vendor `web/vendor/supabase.js` (@supabase/supabase-js 2.119.2, diambil `scripts/fetch-vendors.mjs`):

- auth-js **mendukung storage adapter async** (`await e.getItem/setItem`, helper `U`/`H`) — adapter sadar-PIN bisa dipakai tanpa menambal vendor.
- `_recoverAndRefresh` **TIDAK menghapus** sesi yang refresh-nya gagal — adapter boleh mengembalikan `null` tanpa KEK tanpa merusak sesi tersimpan.
- `_setSession` me-refresh token kedaluwarsa bila online dan error bila offline — perilaku offline untuk token kedaluwarsa sama seperti hari ini untuk sesi plaintext kedaluwarsa (pengguna diarahkan ke layar login).
- `_callRefreshToken` punya commit guard yang membuang token hasil rotasi bila bacaan storage berubah di tengah refresh — KEK dipertahankan di memori melewati idle-lock supaya refresh latar belakang tetap bisa menulis token rotasi (lihat §Desain).

### 3. B1 — cara kerja ikatan sesi (ringkas)
- **KEK sesi** diturunkan sekali per unlock (PBKDF2 600.000, salt acak 16 byte per envelope), disimpan **HANYA di memori** (holder di `window.__mkSb`), dihapus saat logout / PIN dihapus / tab ditutup. Adapter `getItem`/`setItem` memakai CryptoKey di memori — tidak ada PBKDF2 per bacaan (tanpa jank).
- **Adapter** (`pinAwareStorage`, diteruskan sebagai `auth: { storage }` ke `createClient`): hanya kunci `sb-<ref>-auth-token` (dan `-user`) yang dienkripsi bila terikat; kunci lain (PKCE verifier dsb.) lewat plaintext seperti biasa. Bila terikat dan KEK tidak ada: `getItem` → `null` (klien mengira belum ada sesi), `setItem` → tulisan **DIBUANG** (plaintext tidak pernah mendarat di disk). Bila PIN tidak aktif: passthrough plaintext persis seperti dulu.
- **Boot** (`bootAuth`): bila sesi terikat + hash ada → prompt PIN dulu, lalu `restorePinBoundSession()` (dekripsi envelope → `sb.auth.setSession`), lalu `finishLogin`. Bila restore gagal → jatuh ke layar login (bukan ke aplikasi terbuka).
- **Migrasi pengguna lama (tanpa reset paksa):** pengguna ber-PIN lama tetap membuka dengan PIN lamanya — saat unlock pertama setelah update, sesi di memori langsung diikat (envelope ditulis, plaintext dihapus). Tidak ada yang dipaksa membuat PIN baru.
- **Fail-closed saat set/ubah PIN:** `bindCurrentSessionToPin` mengembalikan status `'bound' | 'no-session' | 'failed'`. `'failed'` (klien ada tapi sesi tidak bisa dibaca / kripto gagal) → hash **TIDAK ditulis** — PIN yang tidak mengikat sesi adalah gembok palsu. `'no-session'` (tidak ada klien Supabase sama sekali — hanya terjadi di sandbox tes; di produksi login sendiri butuh `__mkSb`, dan pengikatan dicoba lagi saat unlock pertama setelah login) bukan kegagalan: tidak ada token yang perlu dilindungi.
- **Jalur pemulihan (tanpa jalan buntu):** lupa PIN → alur lama (3 lockout / 15 kegagalan → verifikasi ulang password akun → reset PIN). Hash hilang tapi envelope ada → aplikasi **TIDAK** terbuka; boot pergi ke login password, lalu verifikasi ulang password menghapus ikatan dan pengguna membuat PIN baru. Envelope rusak/hilang → login password. Data server tidak dienkripsi PIN, jadi password akun selalu memulihkan akses.

### 4. B1 — apa yang MASIH TIDAK dilindungi (jujur dicatat)
- **Sesi di memori selama tab hidup:** setelah PIN benar, token ada di memori proses (dan DOM menampilkan data) sampai tab ditutup — ini batas screen-lock, sama seperti data di DOM. Menutup tab menghapus KEK.
- **Penyerang yang tahu PIN** (atau password akun): PIN/password yang benar membuka segalanya, seperti semua kunci.
- **Penghitung lock-state IndexedDB** masih bisa dihapus (residual pra-ada); yang tidak bisa lagi adalah **membuka aplikasi** tanpa PIN — tokennya sendiri kini tidak bisa dibaca.
- **Token dicuri dari memori proses** lewat debugging aktif saat tab terbuka — di luar jangkauan pertahanan storage.

### 5. A1 — widget: default saklar, hierarki masker, snapshot basi
Keputusan desain: **saklar "Tampilkan saldo di widget" default MATI bila PIN aktif, NYALA bila tanpa PIN**. Alasan: pengguna ber-PIN sudah menyatakan peduli privasi perangkat; saldo di layar kunci/home adalah kebocoran paling senyap (terlihat tanpa membuka aplikasi). Pilihan eksplisit pengguna (`'1'`/`'0'` di `mk_widget_show_balance`) **tidak pernah** ditimpa default.

Hierarki masker (mana pun benar → "••••"): (a) aplikasi terkunci PIN, (b) `hideNominal` (ikon mata) aktif, (c) saklar widget mati. **Kunci selalu menang atas saklar** — saklar ON pun tidak menampilkan saldo saat terkunci.

Snapshot basi ditutup: `buildWidgetSnapshot` bila termasker **selalu** mengembalikan shell bertopeng (saldo + `runway.safeDaily` di-nol-kan, status/hari/sisa dompet dipertahankan) — tidak pernah `null` — sehingga menimpa snapshot lama berisi saldo. Snapshot bertopeng didorong saat PIN diset/diubah dan saat aplikasi terkunci (`lockForIdle`). Native lama (APK lama + snapshot baru): teks placeholder "Buka aplikasi untuk memuat saldo" — tidak ada saldo bocor, hanya belum menampilkan "••••" (butuh build native baru).

### 6. A2 — chip "＋ Catat"
`#059669` → `#047857` (kontras putih 3,77:1 → **5,48:1**, lolos WCAG AA 4,5:1); padding chip 7dp → 12dp atas/bawah (≈48dp total dengan font padding). Tes menghitung kontras di dalam tes (≥4,5:1, kewarasan <5,6) dan memeriksa padding 12dp — bukan sekadar mencocokkan string.

### 7. Dua bug yang ditemukan tes (dan diperbaiki saat pengerjaan)
- **`unlockPinSession` tidak meng-await bind (bug kritis, ditemukan tes migrasi):** refaktor status-string mengubah `return bindCurrentSessionToPin(pin)` menjadi `return bindCurrentSessionToPin(pin) !== 'failed'` — membandingkan **Promise** dengan string (selalu `true`) dan bind berjalan di latar belakang setelah pemanggil lanjut. Tes migrasi gagal ("sesi harus terikat setelah unlock pertama") sampai diperbaiki menjadi `return (await bindCurrentSessionToPin(pin)) !== 'failed'`. Pelajaran: perbandingan hasil fungsi async tanpa `await` selalu lolos diam-diam — tes migrasi end-to-end (bukan hanya unit bind) yang menangkapnya.
- **Tes PIN lama gagal karena bind fail-closed di sandbox tanpa `__mkSb`:** sandbox tes lama memuat `ui-feat-account.js` tanpa `supabase-core.js`, jadi `__mkSb` tidak ada dan bind mengembalikan gagal → `saveInitialAppPin`/`applyAccountSettingsUpdate` menolak. Perbaikan: bedakan `'no-session'` (tidak ada klien sama sekali → lanjut, tidak ada token yang dilindungi) dari `'failed'` (klien ada tapi sesi/kripto gagal → fail-closed). Perilaku produksi tidak berubah (`__mkSb` selalu ada di sana); tes lama 15 tes PIN kembali lolos tanpa diubah.

## Perubahan Tes Lama (yang disesuaikan, bukan dihapus)
- `tests/wave2-sessions.test.js` (T4): komentar saya di dalam blok `LOGOUT_STORAGE_KEYS` mengandung literal `auth-token` yang dilanggar asersi tes (`doesNotMatch /auth-token/` — tes membuktikan token TIDAK ada di daftar kunci itu, sapuan pola yang menutupnya). Komentar ditulis ulang ("kunci token GoTrue") — kode tidak berubah.
- `tests/wave6b-nav-forms-flows.test.js` (6B-U13): asersi `if (bioOk && hasPinDataKey())` diperluas ke `if (bioOk && hasPinDataKey() && (!hasPinBoundSession() || hasPinSessionKey()))` — aturan yang sama (biometrik saja tidak cukup) kini juga menuntut KEK sesi di memori.
- `tests/wave6c-ui-copy-consistency.test.js`: kamus 541 → **546** (5 kunci baru v3.20.30); grup `pin.*` 44 → **47** (3 kunci pin baru); total "Item B" 89 → **92**. Kunci baru ditambahkan ke daftar kunci yang diperiksa kedua bahasanya.
- `tests/widget-android.test.js`: asersi warna lama kini mengabaikan komentar XML dulu (komentar saya menyebut `#059669` lama).

## Bukti Tes

- **BARU `tests/pin-session-binding.test.js` — 12 tes, lolos WIB:** passthrough plaintext tanpa PIN; bind menulis envelope + adapter mendekripsi saat KEK ada; adapter tanpa KEK (getItem null, setItem dibuang); **REGRESI B1** (hash dihapus + envelope ada → `verifyAppPinIfEnabled` false bila pemulihan password dibatalkan; true + ikatan dihapus bila password benar); reload tab tetap meminta PIN (shortcut sessionStorage tidak melewati gerbang); PIN salah + lockout tercatat; **migrasi pengguna lama** (PIN lama membuka, sesi terikat saat unlock pertama); set PIN fail-closed bila bind gagal (hash tidak ditulis); hapus PIN mengembalikan plaintext + menghapus KEK; restore sesi di boot via `setSession`; envelope rusak → ikatan dihapus fail-closed; pagar statis (baris bypass lama hilang, jalur baru ada, domain KEK terpisah).
- **Perluasan `tests/widget-android.test.js` — 13 tes, lolos WIB:** shell snapshot bertopeng; matriks masking (tanpa PIN → tampil; terkunci → masker; PIN + unlocked + belum pilih → masker; PIN + unlocked + saklar ON → tampil; saklar ON tapi terkunci → masker; hideNominal → masker; saklar OFF → masker); push snapshot bertopeng; asersi native Java bertopeng; kontras chip ≥4,5:1 + padding 12dp.
- **Suite penuh `node --test` (764 tes):** WIB **758 lolos, 6 gagal** (104,5 dtk); UTC **758 lolos, 6 gagal** (109,2 dtk). Ke-6 gagal itu SEMUA tes 5.2x (`wave5-build-reproducibility.test.js`: 5.2a, 5.2a2, 5.2g, 5.2b, 5.2c, 5.2d) dan **pra-ada di lingkungan ini, bukan regresi**: gagal dengan `node_modules/esbuild harus ada di repo (jalankan npm install)` — worktree ini tidak punya `node_modules`, dan `npm install` diblokir sandbox VM (EPERM chown). **Dibuktikan di base**: worktree bersih `origin/main` 4894d7b gagal 6 tes yang sama (+5.2e karena vendor belum di-fetch). CI menjalankan `npm ci`, jadi esbuild ada di sana — CI adalah penentu untuk ke-6 tes ini.
- **`npm run check:syntax`:** lolos (122 JS/MJS, 14 TS, 3 inline HTML).
- **Build `node build.mjs`:** OK — `dist/version.json` v3.20.30 / versionCode 3020030 / releaseId 2026-11-30-v3.20.30; SW precache **88 entri** (6 shell + 24 vendor + 58 app, TETAP seperti v3.20.29); `dist/index.html` 455 KB. Catatan: build tanpa minifikasi di VM ini (esbuild tidak ada — lihat 5.2x di atas); CI meminifikasi.
- **Tanpa probe akun demo:** tidak ada migrasi, Edge Function, atau kebijakan RLS yang disentuh — seluruh perubahan di klien (web + widget native). Tidak ada sesi pengguna asli yang dipakai.

## Yang Belum Diverifikasi (butuh Liandi / HP fisik)
- Widget + PIN di HP fisik dengan data asli: widget bertopeng saat terkunci, perilaku saklar, kontras/ukuran chip "＋ Catat" di perangkat, PIN membuka sesi setelah reload tab, interplay unlock biometrik.
- Build APK + widget native baru (CI setelah merge) — snapshot "••••" butuh native build baru; APK lama menampilkan placeholder, bukan saldo.
- 6 tes 5.2x di CI (lihat §Bukti Tes) — lolosnya diputuskan CI, bukan VM ini.

## Change Log (per file, FINAL)

- `web/ui-feat-offline.js` (+34): `derivePinSessionKek` (PBKDF2 600.000, domain `mk-session-key:`), `randomBytes`, `encryptWithKey`/`decryptWithKey` (alias helper envelope AES-GCM generik), `SESSION_KEK_ITERATIONS`.
- `web/supabase-core.js` (+158): `pinAwareStorage` — adapter storage sadar-PIN untuk `createClient`; enkripsi hanya kunci token/`-user` bila terikat; getItem null + setItem dibuang tanpa KEK; passthrough bila PIN tidak aktif; `computeAuthStorageKey` parsing string murni (tanpa `new URL` — `URL` tidak ada di konteks vm Node); ekspor `setPinSessionKey`/`getPinSessionKey`/`hasPinSessionKey`/`clearPinSessionKey`/`getAuthStorageKey`/`pinSessionStorage` di `window.__mkSb`.
- `web/ui-feat-account.js` (+390/−5): seksi "SESI TERIKAT PIN (B1)" — `bindCurrentSessionToPin` (status `'bound'|'no-session'|'failed'`), `unlockPinSession`, `restorePinBoundSession`, `unbindSessionFromPin`, `hasPinBoundSession`, `clearPinSessionBinding`, `clearPinSessionKey`, `pushWidgetSnapshotAfterPinChange`; `verifyAppPinIfEnabled` ditulis ulang (hash hilang + envelope → verifikasi ulang password, tidak pernah `return true`; shortcut sessionStorage diabaikan bila terikat tanpa KEK; cabang hash-legacy ikut menghapus ikatan; cabang biometrik menuntut DEK + KEK); `applyAccountSettingsUpdate` bind-first fail-closed + menyimpan saklar widget + mendorong snapshot; handler hapus PIN memanggil `unbindSessionFromPin`; `saveInitialAppPin` bind-first fail-closed + mendorong snapshot; `lockForIdle` mendorong snapshot bertopeng; modal Pengaturan Akun: checkbox `#acc-widget-balance` ("Tampilkan saldo di widget"); ekspor `__mkFeat.pinSession` (+ `clearPinSessionKey`).
- `web/supabase-auth.js` (+33): `bootAuth` cabang PIN-first (prompt PIN → restore sesi → `finishLogin`; gagal → `showLogin`); `mk_session_pin_bound` di `LOGOUT_STORAGE_KEYS` + KEK dihapus saat logout.
- `web/widget-snapshot.js` (+69): `WIDGET_SHOW_BALANCE_KEY='mk_widget_show_balance'`, `MASKED_TEXT='••••'`, `isPinActive/isPinLocked/isWidgetBalanceShown/isWidgetBalanceMasked` (default tampil hanya bila tanpa PIN); `buildWidgetSnapshot` mengembalikan shell bertopeng (bukan null) sehingga menimpa snapshot lama; `collectWidgetSnapshotData` meneruskan `masked`.
- `scripts/android-widget/java/MkWidgetProvider.java` (+16): `buildViews` — `snap.optBoolean("masked", false)` → saldo "Saldo ••••", safeDaily "••••/hari"; status/hari/dompet dipertahankan; snapshot v1 lama tanpa `masked` default tidak bertopeng.
- `scripts/android-widget/res-layout/mk_widget_4x2.xml` (+4/−0): padding chip 7dp → 12dp. `res-drawable/mk_widget_chip.xml` (+6/−0): `#059669` → `#047857`.
- `src/i18n.html` (+16): 5 kunci baru ID + EN (lihat §Cakupan); `pin.app_hint` ID + EN menyebut enkripsi sesi login (frasa "mengenkripsi snapshot" dipertahankan — disyaratkan `tests/pin-encryption-gating.test.js:397-400`).
- `tests/pin-session-binding.test.js` (**BARU**, 12 tes): lihat §Bukti Tes.
- `tests/widget-android.test.js` (+168): 5 tes baru A1/A2 + penyesuaian asersi warna lama (abaikan komentar XML).
- `tests/wave6b-nav-forms-flows.test.js` (+5/−0): 6B-U13 diperluas (KEK sesi).
- `tests/wave6c-ui-copy-consistency.test.js` (+14): kamus 541→546, `pin.*` 44→47, "Item B" 89→92.
- `tests/wave2-sessions.test.js`: TIDAK diubah — hanya komentar di `web/supabase-auth.js` yang disesuaikan agar T4 lolos.
- `package.json`, `src/Index.html`, `src/updates.html`, `README.md`: version bump v3.20.30 (lihat §Version Bump).
- `tests/android-m3-ui.test.js`, `tests/pro-web-ui.test.js`, `tests/wave-v320-upgrades.test.js`: pin versi 3.20.30.

## Version Bump
- `package.json`: `3.20.29` → `3.20.30` (versionCode Android terhitung otomatis 3020030).
- `src/Index.html`: meta + badge nav v3.20.30.
- `src/updates.html`: `data-latest-release="2026-11-30-v3.20.30"`, `data-latest-version="v3.20.30"`, "Versi saat ini: Update v3.20.30", label "Menampilkan 51 rilis", kartu `<article>` baru v3.20.30 (6 item, 30 Nov 2026); kartu v3.20.29 menjadi `<details>` (6 item, ringkasan "29 Nov 2026").
- `README.md`: header + badge v3.20.30, nama file APK v3.20.30, entri changelog baru (30 November 2026) di atas entri v3.20.29.
