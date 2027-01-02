// Menggabungkan src/*.html (pengganti <?!= include('x') ?> Apps Script)
// + web/config.js + modul web/*.js  →  dist/index.html + dist/app/*.js
// Gelombang 7b / T12: modul app TIDAK lagi di-inline ke index.html.
// Tiap modul ditulis (diminifikasi, kecuali config.js verbatim) ke
// dist/app/<nama>.js dan dimuat lewat <script src> sinkron dengan urutan
// yang SAMA PERSIS seperti dulu — CSP script-src bisa menghapus
// 'unsafe-inline'/'unsafe-eval' tanpa mengubah perilaku runtime.
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import { stripHtmlComments } from './scripts/strip-html-comments.mjs';
import {
  DERIVED_VENDOR_FILES,
  VENDOR_MANIFEST,
  verifyAllVendors,
  verifyPlusJakartaFontFiles,
  verifyVendorFile
} from './scripts/fetch-vendors.mjs';

// Gelombang 5.2 / Q4 — minifikasi modul web/*.js yang dimuat sebagai
// file eksternal dist/app/*.js.
// esbuild ter-pin sebagai devDependency (package.json + package-lock.json;
// JANGAN npx tanpa pin). Diimpor lewat require agar build tetap jalan
// bila node_modules belum ter-install (mis. repo temp pada tes Wave 3.4
// yang disalin tanpa node_modules): dalam kasus itu build lanjut TANPA
// minifikasi dengan peringatan ke stderr — build nyata (npm install sudah
// jalan, termasuk CI) selalu meminifikasi. Tes Wave 5.2 menyalin esbuild
// ke repo temp dan mengassert minifikasi benar-benar terjadi.
const require = createRequire(import.meta.url);
let esbuildTransformSync = null;
try {
  ({ transformSync: esbuildTransformSync } = require('esbuild'));
} catch {
  process.stderr.write('⚠️  Peringatan: esbuild tidak ditemukan — build lanjut TANPA minifikasi. Jalankan npm install untuk build produksi.\n');
}

// Minifikasi SATU modul web/*.js yang akan dimuat sebagai file
// eksternal dist/app/*.js. HANYA modul itu yang diminifikasi: file
// vendor TIDAK disentuh (sudah minified + hash ter-pin di
// VENDOR_MANIFEST) dan web/config.js TIDAK disentuh (ditulis verbatim
// ke dist/app/config.js). esbuild minify mempertahankan nama top-level
// (modul-modul ini berkomunikasi lewat global), jadi pemendekan hanya
// menyentuh variabel lokal, spasi, dan komentar. Gagal minifikasi =
// build gagal.
function minifyModule(source, file) {
  if (!esbuildTransformSync) return source;
  try {
    // target es2020: source sudah memakai ?. dan ??, jadi tidak ada
    // penurunan level bahasa yang bisa memecah WebView lama melebihi
    // yang sudah dipakai source itu sendiri.
    return esbuildTransformSync(source, { loader: 'js', minify: true, target: 'es2020' }).code;
  } catch (err) {
    throw new Error(`Minifikasi gagal untuk web/${file}: ${err.message}`);
  }
}

const SRC = 'src';
const WEB = 'web';
const OUT = 'dist';
const VENDOR_ROOT = path.join(WEB, 'vendor');
// Wave 3.4 / S24–S25: TIDAK ada lagi fallback CDN untuk vendor. Semua
// vendor WAJIB self-hosted di web/vendor/ dan terverifikasi hash-nya
// (lihat verifyRequiredVendorFiles di bawah). Build gagal dengan jelas
// kalau ada vendor yang hilang/rusak — tidak ada lagi CDN diam-diam.

const WEB_MODULES = [
  // Gelombang 4: error-messages.js HARUS dimuat pertama — semua modul
  // (ui-state.js showActionError, supabase-auth.js, dsb.) memakainya
  // untuk menyaring pesan error sebelum ditampilkan ke pengguna.
  'error-messages.js',
  // Gelombang 7d: lazy-vendors.js HARUS kedua — semua consumer lazy-load
  // (ui-shell.js, ui-assets.js, ui-export.js, ui-feat-charts.js)
  // memanggil ensureChart/ensureJsPdf/ensureFlatpickr darinya.
  'lazy-vendors.js',
  // Gelombang 1 roadmap 7 Des 2026: pemuat modul lazy (view berat).
  'lazy-modules.js',
  'native-bridge.js',
  // FASE B (audit dashboard saran 10): snapshot-push widget Android.
  'widget-snapshot.js',
  'finance-analysis-core.js',
  'finance-analysis-portfolio.js',
  'finance-analysis-ai.js',
  'finance-analysis-backup.js',
  'finance-analysis.js',
  'finance-pro.js',
  // v3.40 Gelombang 4: logika murni log transfer + ringkasan
  // "Ditabung & diinvestasikan" (Dashboard dimuat pertama, jadi eager).
  'riwayat-log.js',
  // v3.28: pencatat error klien (listener dipasang sebelum modul UI).
  'client-error-reporter.js',
];

const UI_CORE_MODULES = [
  'ui-state.js',
  // Sistem motion WAAPI (ui-motion.js) — sebelum ui-shell
  // supaya switchView bisa memanggil mkMotion.enterView.
  'ui-motion.js',
  'ui-delegated-actions.js',
  'ui-shell.js',
  // Backsound tema Pixel (v3.20.61) — setelah ui-shell: setTheme
  // memanggil mkPixelBgm.sync() saat tema berganti.
  'ui-pixel-bgm.js',
  'ui-dashboard.js',
  'ui-calendar.js',
  'ui-wallets.js',
  'ui-form.js',
  'ui-budget.js',
  'ui-recurring.js'
  // Gelombang 2 v3.28: ui-zakat.js (panel Zakat di Budgeting + banner
  // haul) pindah ke LAZY_MODULES — dimuat saat Budgeting dibuka.
];

const UI_FEATURES_MODULES = [
  // Gelombang 7c: sync-conflict.js HARUS sebelum ui-feat-offline.js —
  // flush antrean memakai dialog/parkir konflik darinya.
  'sync-conflict.js',
  'ui-feat-offline.js',
  'ui-feat-cache.js',
  'ui-feat-ai.js',
  'ui-feat-charts.js',
  'ui-feat-updates.js',
  'ui-feat-modals.js',
  'ui-feat-analytics.js',
  'ui-feat-account.js',
  'ui-feat-recurring.js',
  'ui-feat-hooks.js',
  // Gelombang 2: lampiran foto struk (setelah hooks: memakai alur submit).
  'ui-feat-receipt.js',
  'ui-feat-native-ux.js',
  // Gelombang 2 v3.28: ui-feat-onboarding.js pindah ke LAZY_MODULES —
  // dimuat hanya bila wizard/kartu "Mulai di sini" memang perlu tampil.
  // Langkah 6 Catat Cepat: panel pengingat opt-in bot Telegram.
  // Langkah 8 Catat Cepat: instrumentasi aktivasi anonim +
  // sakelar opt-out Pengaturan (panel dirender modul ini).
  'ui-activation.js'
];

const UI_PRO_MODULES = [
  'ui-pro-quick.js',
  'ui-pro-hooks.js'
];

// Gelombang 7b / T12 — registrasi Service Worker (web/sw-register.js).
// Dulu blok <script> inline di akhir src/Index.html; kini modul
// eksternal yang dimuat PALING AKHIR (setelah semua UI_PRO) karena
// memakai window.showPwaUpdateToast dari ui-feat-updates.js.
const APP_TAIL_MODULES = ['sw-register.js'];

// Gelombang 1 roadmap 7 Des 2026 (muat bertahap): modul view/fitur
// berat yang TIDAK dimuat di muka. File tetap ditulis ke dist/app/
// dan ter-precache SW (offline tetap jalan), tapi tanpa tag
// <script> di index.html — web/lazy-modules.js memuatnya saat
// view dibuka / aksi dipanggil. Daftar ini HARUS sama dengan
// LAZY_MODULE_FILES di web/lazy-modules.js (tes muat-bertahap).
const LAZY_MODULES = [
  'ui-assets.js',
  'ui-asset-ops.js',
  'ui-debts.js',
  'ui-reports.js',
  'ui-feat-settings.js',
  'ui-reminders.js',
  'transaction-import.js',
  'ui-admin.js',
  'ui-ai.js',
  'ui-export.js',
  // Gelombang 2 v3.28: restore backup dipisah dari
  // finance-analysis-backup.js (eager) — wajib SEBELUM ui-feat-backup.js.
  'finance-analysis-restore.js',
  'ui-feat-backup.js',
  'ui-pro-palette.js',
  'ui-pro-reports.js',
  'ui-pro-insights.js',
  // Gelombang 2 v3.28: zakat + onboarding tidak lagi dieksekusi saat boot.
  'ui-zakat.js',
  'ui-feat-onboarding.js',
  // v3.29: amplop Ramadan (sheet + ringkasan musim, lewat proxy
  // berpagar) dan form/aksi target emas dalam gram.
  'ui-amplop-ramadan.js',
  'ui-goal-gold.js',
  // Gelombang 3 v3.29: Kilas Balik tahunan + Lampiran SPT 1770 S
  // (hanya membaca data; dimuat saat pintu masuknya diketuk).
  'ui-kilas-balik.js',
  'ui-lampiran-spt.js',
  // Gelombang 4 v3.40: usulan kurs harian (panel Pengaturan, hanya
  // bila ada dompet valas) + ekspor data lengkap UU PDP.
  'ui-kurs-usulan.js',
  'ui-ekspor-pdp.js',
  // v3.40: PayLater & kartu kredit di halaman Utang + pelacak arisan
  // (lewat proxy berpagar di lazy-modules.js).
  'ui-kredit.js',
  'ui-arisan.js', 'ui-shopping.js',
  // v3.40 Gelombang 4: detail transfer, pola tagihan Budgeting, kartu +
  // notifikasi H-3 (proxy berpagar di web/lazy-modules.js).
  'ui-riwayat-mutasi.js',
  'ui-pola-tagihan.js',
  'ui-jatuh-tempo.js',
  // Gelombang 2 v3.28: pemilih ikon/emoji kategori (Kelola Kategori).
  'ui-category-icons.js'
];

const SUPABASE_MODULES = [
  // Wave 3.1 / S5: password-policy.js HARUS dimuat pertama — semua
  // consumer password/PIN (supabase-auth-ui.js, supabase-auth.js,
  // supabase-admin.js, ui-feat-account.js) membacanya saat load.
  // Tanpa ini mereka diam-diam fallback ke cek panjang saja.
  'password-policy.js',
  'supabase-core.js',
  'supabase-auth-ui.js',
  'supabase-auth.js',
  'supabase-records.js',
  'supabase-receipts.js',
  'supabase-planning.js',
  'supabase-portfolio.js',
  'supabase-admin.js',
  'supabase-api.js'
];

const CDN_TO_LOCAL_VENDOR = [
  ['https://cdn.jsdelivr.net/npm/sweetalert2@11.14.5/dist/sweetalert2.all.min.js', 'sweetalert2.all.min.js'],
  // Tambal lemot 10 Des 2026: GSAP dicabut — motion kini WAAPI/rAF
  // (web/ui-motion.js), tidak ada vendor animasi di muatan awal.
  ['https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/flatpickr.min.css', 'flatpickr.min.css'],
  ['https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/plugins/monthSelect/style.css', 'monthSelect-style.css'],
  ['https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/flatpickr.min.js', 'flatpickr.min.js'],
  ['https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/plugins/monthSelect/index.js', 'monthSelect-index.js'],
  ['https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/l10n/id.js', 'flatpickr-id.js'],
  ['https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js', 'jspdf.umd.min.js'],
  ['https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/5.0.9/jspdf.plugin.autotable.min.js', 'jspdf.plugin.autotable.min.js'],
  ['https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js', 'chart.umd.min.js']
];

function read(name) {
  const file = path.join(SRC, name + '.html');
  if (!fs.existsSync(file)) {
    throw new Error(`File ${file} tidak ditemukan.`);
  }
  return fs.readFileSync(file, 'utf8');
}

// Gelombang 7b / T12 — eksternalisasi modul app. Isi file dikumpulkan
// di appFiles (path relatif di dist/ -> konten) dan ditulis ke dist/
// SETELAH dist/ dibersihkan (lihat alur utama di bawah); tag yang
// dikembalikan adalah <script defer src="./app/..."> (Gelombang 7d:
// defer, bukan sinkron lagi) — urutan eksekusi tetap SAMA PERSIS
// seperti saat modul masih di-inline (paritas perilaku), karena defer
// menjaga urutan dokumen. Urutan pemanggilan = urutan load.
const appFiles = new Map();
function emitAppScript(file, code) {
  appFiles.set(`app/${file}`, code);
  // Gelombang 7d (P4): semua modul app dimuat dengan `defer` — unduhan
  // berjalan paralel dengan parsing HTML dan eksekusi tetap BERURUTAN
  // (defer menjaga urutan dokumen), tepat sebelum DOMContentLoaded.
  // Dulu sinkron: parser tertahan 56 file sebelum DOMContentLoaded.
  // Catatan: tag supabase.js (resolveSupabaseTag) SENGAJA tetap sinkron
  // — web/delete-account.html memanggil window.supabase.createClient
  // dari skrip inline saat parse, jadi supabase.js harus sudah ada
  // sebelum skrip inline itu jalan.
  return `<script defer src="./app/${file}"></script>`;
}
function emitAppScripts(files) {
  return files
    .map((f) => emitAppScript(f, minifyModule(fs.readFileSync(path.join(WEB, f), 'utf8'), f)))
    .join('\n');
}

// Gelombang 1 roadmap 7 Des 2026: modul lazy ditulis ke dist/app/
// (dan ter-precache SW lewat appAssets) TANPA tag <script> —
// web/lazy-modules.js yang memuatnya saat dibutuhkan.
function emitLazyAppScripts(files) {
  for (const f of files) {
    appFiles.set(`app/${f}`, minifyModule(fs.readFileSync(path.join(WEB, f), 'utf8'), f));
  }
  return '';
}

// Gelombang 1: halaman Updates (src/updates.html, ~326 KB riwayat
// rilis) tidak lagi di-inline ke index.html. Index hanya membawa
// placeholder #view-updates + meta rilis terakhir (badge/bell tetap
// jalan tanpa memuat isinya); isi penuh ditulis build ke
// dist/updates.html dan di-fetch ui-feat-updates.js saat view
// Pembaruan pertama dibuka. File itu ter-precache SW, jadi tetap
// tersedia offline.
function updatesPlaceholder(updatesHtml) {
  const release = (updatesHtml.match(/data-latest-release="([^"]+)"/) || [])[1] || '';
  const version = (updatesHtml.match(/data-latest-version="([^"]+)"/) || [])[1] || '';
  return `<div id="view-updates" class="view-section space-y-6 hide fade-in" data-latest-release="${release}" data-latest-version="${version}" data-updates-lazy="1">`
    + '<div class="mk-skeleton rounded-3xl h-40" aria-hidden="true"></div>'
    + '<p class="text-sm text-slate-500 dark:text-slate-400" data-i18n="updates.loading">Memuat riwayat pembaruan…</p></div>';
}

// Gelombang 7b / T12 — kamus I18N. Sumber tetap src/i18n.html (tes
// i18n membaca blok <script>-nya dari sana); build mengekstrak isinya,
// diminifikasi seperti modul lain, dan menulisnya ke
// dist/app/i18n-dict.js. Tag <script src> yang dikembalikan dipasang di
// <head> SEBELUM semua modul — `const I18N` di script klasik tetap
// terlihat oleh script klasik berikutnya asal urutan dijaga.
//
// Tambal lag 2 langkah 3 (cold start): kamus bahasa tak aktif
// (EN, ~separuh dari 132 KB kamus) TIDAK lagi ikut parse jalur
// muat pertama. i18n-dict.js eager hanya membawa kamus ID
// (default) + helper bahasa; kamus EN ditulis ke
// dist/app/i18n-en.js TANPA tag <script> (tetap ter-precache SW
// lewat appAssets, jadi offline/lokal di APK) dan dimuat malas
// oleh ensureLangDict() di helper saat EN aktif/dipilih.
// Pemisahan memakai evaluasi blok sumber di sandbox build
// (localStorage/document stub) + JSON.stringify kamus — paritas
// kunci ID/EN tetap dijaga tes i18n-build dari sumber yang sama.
function emitI18nDict() {
  const html = read('i18n');
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('src/i18n.html tidak memuat blok <script> kamus I18N.');
  const script = m[1];
  const helpersAt = script.indexOf('/* ============================================================\n   LANGUAGE STATE & HELPERS');
  if (helpersAt < 0) throw new Error('src/i18n.html tidak memuat blok helper LANGUAGE STATE & HELPERS.');
  const dictCode = script.slice(0, helpersAt);
  const helpers = script.slice(helpersAt);
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] }
  };
  const dicts = vm.runInNewContext(`${dictCode}\n({ id: I18N.id, en: I18N.en });`, sandbox);
  if (!dicts || !dicts.id || !dicts.en) throw new Error('Kamus I18N id/en tidak terbaca dari src/i18n.html.');
  appFiles.set('app/i18n-en.js', minifyModule(`I18N.en = ${JSON.stringify(dicts.en)};`, 'i18n-en.js'));
  const eager = `const I18N = { id: ${JSON.stringify(dicts.id)} };\n${helpers}`;
  return emitAppScript('i18n-dict.js', minifyModule(eager, 'i18n-dict.js'));
}

// Wave 3.4 / S24–S25: vendor WAJIB ada + terverifikasi. Tidak ada fallback
// CDN dan tidak ada lagi pemuatan lewat document-write — kalau supabase.js
// lokal hilang, kosong, atau hash-nya tidak cocok, build GAGAL dengan
// pesan yang jelas.
function resolveSupabaseTag() {
  const entry = VENDOR_MANIFEST.find((e) => e.file === 'supabase.js');
  verifyVendorFile(entry);
  return '<script src="./vendor/supabase.js"></script>';
}

// Wave 3.4 / S24–S25: semua rewrite CDN → vendor lokal bersifat WAJIB.
// Dulu: tag CDN dibiarkan kalau file lokal tidak ada (silent fallback).
// Sekarang: file vendor hilang/kosong → build throw menyebut nama file.
// Penjaga akhir (regex src/href) memastikan tidak satu pun URL CDN
// lolos ke dist — termasuk kalau pola replace di styles.html berubah.
function rewriteLocalVendorTags(html) {
  let out = html;
  const interCss = path.join(VENDOR_ROOT, 'inter', 'inter.css');
  if (!fs.existsSync(interCss) || fs.statSync(interCss).size === 0) {
    throw new Error('Vendor tidak ada/kosong: web/vendor/inter/inter.css — jalankan node scripts/fetch-vendors.mjs.');
  }
  out = out.replace(
    /<link[^>]*href="https:\/\/fonts\.googleapis\.com\/css2\?family=Inter:[^"]*"[^>]*>/i,
    '<link rel="stylesheet" href="./vendor/inter/inter.css">'
  );
  const phWeights = ['regular', 'bold', 'fill'];
  const missingPh = phWeights.filter((w) => {
    const f = path.join(VENDOR_ROOT, 'phosphor', w, 'style.css');
    return !fs.existsSync(f) || fs.statSync(f).size === 0;
  });
  if (missingPh.length) {
    throw new Error(`Vendor Phosphor tidak lengkap: ${missingPh.map((w) => `web/vendor/phosphor/${w}/style.css`).join(', ')} — jalankan node scripts/fetch-vendors.mjs.`);
  }
  const links = phWeights.map((w) => `<link rel="stylesheet" href="./vendor/phosphor-subset/${w}/style.css">`).join('\n');
  // Gelombang 7d (P5/P6): link di atas mengarah ke SUBSET Phosphor
  // (web/phosphor-subset/, dibuat scripts/subset-phosphor.mjs) — file
  // lengkap di web/vendor/phosphor/ tetap diverifikasi sebagai SUMBER
  // subset (lihat verifyRequiredVendorFiles), tapi TIDAK lagi dikirim
  // ke browser (tidak disalin ke dist/ — lihat copyVendorDir).
  out = out.replace(/<script[^>]*src="https:\/\/unpkg\.com\/@phosphor-icons\/web@2\.1\.1"[^>]*><\/script>/i, links);
  // Tema Pixel: Press Start 2P + VT323 (v2) self-hosted di web/pixel/
  // (ter-commit, mengikuti pola subset Phosphor — BUKAN di web/vendor/
  // yang gitignored). Tag fontsource di atas hanya jangkar source;
  // build gagal jelas kalau pixel.css/woff2 hilang atau kosong.
  const pixelCss = path.join(WEB, 'pixel', 'pixel.css');
  const pixelWoff2 = path.join(WEB, 'pixel', 'press-start-2p-latin-400-normal.woff2');
  const pixelWoff2Body = path.join(WEB, 'pixel', 'vt323-latin-400-normal.woff2');
  for (const [f, label] of [[pixelCss, 'web/pixel/pixel.css'], [pixelWoff2, 'web/pixel/press-start-2p-latin-400-normal.woff2'], [pixelWoff2Body, 'web/pixel/vt323-latin-400-normal.woff2']]) {
    if (!fs.existsSync(f) || fs.statSync(f).size === 0) {
      throw new Error(`Tema Pixel tidak lengkap: ${label} tidak ada/kosong — file ter-commit di web/pixel/.`);
    }
  }
  out = out.replace(
    /<link[^>]*href="https:\/\/cdn\.jsdelivr\.net\/npm\/@fontsource\/press-start-2p@5\.2\.5\/index\.css"[^>]*>/i,
    '<link rel="stylesheet" href="./vendor/pixel/pixel.css">'
  );
  // Sprint 1 UX (v3.20.34) — Plus Jakarta Sans (font heading Modern
  // Fintech Premium) self-hosted di web/plus-jakarta/ (ter-commit,
  // mengikuti pola web/mission/). Tag fontsource di atas hanya jangkar
  // source; diganti menjadi ./vendor/plus-jakarta/plus-jakarta.css —
  // build gagal jelas kalau css/woff2 hilang atau kosong/hash salah.
  const plusJakartaCss = path.join(WEB, 'plus-jakarta', 'plus-jakarta.css');
  const plusJakartaWoff2 = path.join(WEB, 'plus-jakarta', 'plus-jakarta-sans-latin-wght-normal.woff2');
  for (const [f, label] of [[plusJakartaCss, 'web/plus-jakarta/plus-jakarta.css'], [plusJakartaWoff2, 'web/plus-jakarta/plus-jakarta-sans-latin-wght-normal.woff2']]) {
    if (!fs.existsSync(f) || fs.statSync(f).size === 0) {
      throw new Error(`Font Plus Jakarta Sans tidak lengkap: ${label} tidak ada/kosong — file ter-commit di web/plus-jakarta/.`);
    }
  }
  out = out.replace(
    /<link[^>]*href="https:\/\/cdn\.jsdelivr\.net\/npm\/@fontsource-variable\/plus-jakarta-sans@5\.2\.5\/index\.css"[^>]*>/i,
    '<link rel="stylesheet" href="./vendor/plus-jakarta/plus-jakarta.css">'
  );
  for (const [cdnUrl, relFile] of CDN_TO_LOCAL_VENDOR) {
    const full = path.join(VENDOR_ROOT, relFile);
    if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
      throw new Error(`Vendor tidak ada/kosong: web/vendor/${relFile} — jalankan node scripts/fetch-vendors.mjs.`);
    }
    out = out.replaceAll(cdnUrl, `./vendor/${relFile}`);
  }
  const leftoverCdn = out.match(/(?:src|href)\s*=\s*"https:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|cdn\.tailwindcss\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)[^"]*"/i);
  if (leftoverCdn) {
    throw new Error(`Tag CDN tersisa setelah rewrite vendor: ${leftoverCdn[0]} — periksa src/styles.html dan CDN_TO_LOCAL_VENDOR.`);
  }
  return out;
}

// Wave 3.4 / S25: gerbang vendor di awal build — SEBELUM ada output dist/.
// Memeriksa setiap entri VENDOR_MANIFEST (ada + tidak kosong + hash
// sha256/sha384 cocok), file turunan (inter.css), dan tailwind.min.css.
// Gagal → throw berisi daftar lengkap file bermasalah.
function verifyRequiredVendorFiles() {
  const problems = [];
  try {
    verifyAllVendors();
  } catch (err) {
    problems.push(String(err.message || err));
  }
  for (const derived of DERIVED_VENDOR_FILES) {
    const dest = path.join(VENDOR_ROOT, derived.file);
    if (!fs.existsSync(dest)) problems.push(`Vendor tidak ada: ${dest} (${derived.note})`);
    else if (fs.statSync(dest).size === 0) problems.push(`Vendor kosong: ${dest} (${derived.note})`);
  }
  const tailwindCss = path.join(VENDOR_ROOT, 'tailwind.min.css');
  if (!fs.existsSync(tailwindCss)) problems.push(`Vendor tidak ada: ${tailwindCss} (dibuat oleh npm run build:css)`);
  else if (fs.statSync(tailwindCss).size === 0) problems.push(`Vendor kosong: ${tailwindCss} (dibuat oleh npm run build:css)`);
  // Gelombang 7d (P5/P6): subset Phosphor ter-commit di
  // web/phosphor-subset/ (bukan di web/vendor/ yang gitignored) —
  // build gagal bila hilang/kosong; regenerasi: node scripts/subset-phosphor.mjs.
  for (const [w, fontFile] of [['regular', 'Phosphor.woff2'], ['bold', 'Phosphor-Bold.woff2'], ['fill', 'Phosphor-Fill.woff2']]) {
    for (const f of [path.join('web', 'phosphor-subset', w, 'style.css'), path.join('web', 'phosphor-subset', w, fontFile)]) {
      if (!fs.existsSync(f)) problems.push(`Subset Phosphor tidak ada: ${f} (jalankan node scripts/subset-phosphor.mjs)`);
      else if (fs.statSync(f).size === 0) problems.push(`Subset Phosphor kosong: ${f}`);
    }
  }
  // Tema Pixel: font Press Start 2P + VT323 (v2) ter-commit di
  // web/pixel/ (bukan di web/vendor/ yang gitignored) — build gagal
  // bila hilang/kosong.
  for (const f of [path.join('web', 'pixel', 'pixel.css'), path.join('web', 'pixel', 'press-start-2p-latin-400-normal.woff2'), path.join('web', 'pixel', 'vt323-latin-400-normal.woff2'), path.join('web', 'pixel', 'pixel-backsound.mp3')]) {
    if (!fs.existsSync(f)) problems.push(`Tema Pixel tidak ada: ${f} (file ter-commit di web/pixel/)`);
    else if (fs.statSync(f).size === 0) problems.push(`Tema Pixel kosong: ${f}`);
  }
  // Sprint 1 UX (v3.20.34) — Plus Jakarta Sans ter-commit di
  // web/plus-jakarta/ — build gagal bila hilang/kosong/hash tidak cocok.
  try {
    verifyPlusJakartaFontFiles();
  } catch (err) {
    problems.push(String(err.message || err));
  }
  if (problems.length) {
    throw new Error(`Build dibatalkan — vendor tidak lengkap / tidak terverifikasi:\n- ${problems.join('\n- ')}\nJalankan: node scripts/fetch-vendors.mjs && npm run build:css`);
  }
}

function copyVendorDir(srcDir, dstDir, relBase) {
  if (!fs.existsSync(srcDir)) return [];
  const collected = [];
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    // Gelombang 7b / T12: tailwind.min.css TIDAK lagi dilewati — sejak
    // blok Play CDN diganti <link> ke ./vendor/tailwind.min.css, file
    // ini harus ikut tersalin ke dist/vendor/ (dan ter-precache SW)
    // supaya halaman tetap ber-style saat offline.
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    const relPath = `${relBase}/${entry.name}`;
    // Gelombang 7d (P5/P6): file Phosphor LENGKAP tidak disalin ke
    // dist/ — browser hanya menerima subset (web/phosphor-subset/,
    // disalin terpisah di bawah). File lengkap tetap diperlukan saat
    // build sebagai sumber subset (verifyRequiredVendorFiles).
    if (entry.isDirectory() && relBase === './vendor' && entry.name === 'phosphor') continue;
    if (entry.isDirectory()) {
      collected.push(...copyVendorDir(srcPath, dstPath, relPath));
    } else if (entry.isFile()) {
      fs.mkdirSync(dstDir, { recursive: true });
      fs.copyFileSync(srcPath, dstPath);
      collected.push(relPath);
    }
  }
  return collected;
}

const HTML_ENTITY_MAP = {
  '&amp;': '&',
  '&times;': '×',
  '&rarr;': '→',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' '
};

function stripHtmlEntities(str) {
  return String(str || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:amp|times|rarr|lt|gt|quot|nbsp|#39);/g, (entity) => HTML_ENTITY_MAP[entity] || entity)
    .replace(/\s+/g, ' ')
    .trim();
}

// Gelombang 5.2 / Q12 — skema versionCode BARU: major*1000000 +
// minor*1000 + patch (tahan hingga minor/patch 999). Skema lama
// (major*10000+minor*100+patch) bertabrakan bila minor/patch mencapai
// 100 (mis. 3.100.0 = 3.0.100 = 40000). Nilai HARUS naik monoton dari
// 32008 (3.20.8 skema lama): 3.20.9 baru = 3020009 > 32008. Skema ini
// diduplikasi di scripts/patch-android-project.mjs (computeAndroidVersion)
// — ubah keduanya bersamaan.
function parseVersionCode(ver) {
  const m = String(ver || '').trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i);
  if (!m) return 0;
  return Number(m[1] || 0) * 1000000 + Number(m[2] || 0) * 1000 + Number(m[3] || 0);
}

// Gelombang 5.2 / Q13 — reproduksibilitas: builtAt deterministik bila
// SOURCE_DATE_EPOCH diset (standar reproducible-builds.org: detik sejak
// epoch UTC). Tanpa env itu, pakai waktu sekarang seperti dulu. Dengan
// SOURCE_DATE_EPOCH yang sama, dua build menghasilkan version.json yang
// identik (diuji di tests/wave5-build-reproducibility.test.js).
function buildTimestamp() {
  const sde = process.env.SOURCE_DATE_EPOCH;
  if (sde !== undefined && sde !== '') {
    const epochMs = Number(sde) * 1000;
    if (!Number.isFinite(epochMs) || epochMs < 0) {
      throw new Error(`SOURCE_DATE_EPOCH tidak valid: ${JSON.stringify(sde)} (harus detik sejak epoch, >= 0).`);
    }
    return new Date(epochMs).toISOString();
  }
  return new Date().toISOString();
}

function extractLatestReleaseMeta(updatesHtml) {
  const releaseMatch = updatesHtml.match(/data-latest-release="([^"]+)"/);
  const articleMatch = updatesHtml.match(/<article\b[^>]*data-release-card[^>]*>([\s\S]*?)<\/article>/i);
  // Blok <dl lang="en"> adalah terjemahan poin yang sama (tampil saat
  // bahasa EN dipilih); notes diambil dari blok Indonesia saja agar
  // poin tidak dobel dalam dua bahasa.
  const articleHtml = (articleMatch ? articleMatch[1] : '')
    .replace(/<dl\b[^>]*\blang="en"[^>]*>[\s\S]*?<\/dl>/gi, '');
  const titleMatch = articleHtml.match(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/i);
  const notes = [];
  for (const rowMatch of articleHtml.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi)) {
    // Tombol "Lihat" di dalam <dt> bukan bagian judul rilis;
    // tanpa ini notes version.json berbunyi "... 5 menit Lihat:".
    const label = stripHtmlEntities(
      rowMatch[1].replace(/<button\b[\s\S]*?<\/button>/gi, ' '));
    const detail = stripHtmlEntities(rowMatch[2]).split(/(?<=[.!?])\s+/)[0] || '';
    const trimmed = detail.length > 140 ? `${detail.slice(0, 137).trimEnd()}...` : detail;
    if (label && trimmed) notes.push(`${label}: ${trimmed}`);
    else if (label || trimmed) notes.push(label || trimmed);
    if (notes.length >= 4) break;
  }
  return {
    releaseId: releaseMatch ? releaseMatch[1] : '',
    releaseTitle: titleMatch ? stripHtmlEntities(titleMatch[1]) : '',
    notes
  };
}

function buildVersionManifest(pkg, updatesHtml) {
  const appUpdate = (pkg && pkg.appUpdate) || {};
  const meta = extractLatestReleaseMeta(updatesHtml);
  const version = String((pkg && pkg.version) || '1.0.0').trim();
  const minSupportedVersion = String(appUpdate.minSupportedVersion || version).trim();
  return {
    version,
    versionCode: parseVersionCode(version),
    minSupportedVersion,
    releaseId: meta.releaseId,
    releaseTitle: meta.releaseTitle || `MyKeuGuech v${version}`,
    notes: meta.notes,
    androidUrl: String(appUpdate.androidUrl || 'https://github.com/LiandiMiko/mykeuangan/releases/latest').trim(),
    webUrl: String(appUpdate.webUrl || 'https://liandimiko.github.io/mykeuangan/').trim(),
    builtAt: buildTimestamp()
  };
}

// Gelombang 8: CSP connect-src memakai host persis proyek Supabase dari
// web/config.js, bukan *.supabase.co (wildcard mengizinkan exfiltrasi ke
// proyek Supabase mana pun milik penyerang). Bukan https atau tidak
// terbaca = build gagal, supaya CSP tidak pernah dilonggarkan diam-diam.
function supabaseHostFromConfig(cfgSource) {
  const m = cfgSource.match(/["']?SUPABASE_URL["']?\s*:\s*["']([^"']+)["']/);
  if (!m) throw new Error('web/config.js: SUPABASE_URL tidak ditemukan untuk CSP connect-src.');
  let url;
  try {
    url = new URL(m[1]);
  } catch {
    throw new Error('web/config.js: SUPABASE_URL bukan URL valid untuk CSP connect-src.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || !/^[a-z0-9.-]+$/i.test(url.hostname)) {
    throw new Error('web/config.js: SUPABASE_URL wajib https://<host> untuk CSP connect-src.');
  }
  return url.host;
}

function pinSupabaseConnectSrc(html, host, label) {
  const wildcard = 'https://*.supabase.co wss://*.supabase.co';
  const parts = html.split(wildcard);
  if (parts.length !== 2) {
    throw new Error(`${label}: CSP connect-src harus memuat "${wildcard}" tepat sekali (ketemu ${parts.length - 1}).`);
  }
  return parts.join(`https://${host} wss://${host}`);
}

function buildHtmlBundle(config, appVersion) {
  let html = read('Index');
  if (appVersion) {
    html = html.replace(/(<meta\s+name="app-version"\s+content=")[^"]*(")/i, `$1${appVersion}$2`);
  }
  html = html.replace(/<\?!=\s*include\('([^']+)'\);?\s*\?>/g, (_, name) => {
    if (name === 'i18n') {
      return emitI18nDict();
    }
    if (name === 'updates') return updatesPlaceholder(read('updates'));
    if (name === 'scripts') {
      emitLazyAppScripts(LAZY_MODULES);
      return `${resolveSupabaseTag()}\n${emitAppScripts(WEB_MODULES)}\n${emitAppScripts(UI_CORE_MODULES)}\n` +
        `${emitAppScript('config.js', config)}\n${emitAppScripts(SUPABASE_MODULES)}`;
    }
    if (name === 'features-v21') return emitAppScripts(UI_FEATURES_MODULES);
    if (name === 'features-v35') return emitAppScripts(UI_PRO_MODULES);
    if (name === 'sw-register') return emitAppScripts(APP_TAIL_MODULES);
    return read(name);
  });

  // Wave 3.4 / S24 + Gelombang 7b / T12: tailwind.min.css WAJIB ada.
  // Dulu, kalau file ini hilang, Play CDN tetap dipakai diam-diam.
  // Sekarang build gagal. Blok Play CDN (tag script + blok inline
  // `tailwind.config = {...}`) diganti <link> ke CSS statis yang sudah
  // dikompilasi — TIDAK lagi <style> inline berisi seluruh Tailwind,
  // dan blok config inline-nya ikut hilang (konfig sudah dibekukan
  // di tailwind.min.css saat `npm run build:css`).
  const tailwindVendorPath = path.join(VENDOR_ROOT, 'tailwind.min.css');
  if (!fs.existsSync(tailwindVendorPath) || fs.statSync(tailwindVendorPath).size === 0) {
    throw new Error('Vendor tidak ada/kosong: web/vendor/tailwind.min.css — jalankan npm run build:css.');
  }
  const playCdnRegex = /<script[^>]*src="https:\/\/cdn\.tailwindcss\.com"[^>]*><\/script>\s*<script>\s*tailwind\.config\s*=\s*[\s\S]*?<\/script>/i;
  if (!playCdnRegex.test(html)) {
    throw new Error('Play CDN Tailwind block tidak ditemukan di src/styles.html untuk diganti CSS statis.');
  }
  html = html.replace(playCdnRegex, '<link rel="stylesheet" href="./vendor/tailwind.min.css">');
  html = rewriteLocalVendorTags(html);
  if (/<\?/.test(html)) throw new Error('Masih ada scriptlet Apps Script (<? ... ?>) yang belum diganti.');
  html = pinSupabaseConnectSrc(html, supabaseHostFromConfig(config), 'src/Index.html');
  return html;
}

const cfgFile = path.join(WEB, 'config.js');
if (!fs.existsSync(cfgFile)) {
  throw new Error('web/config.js tidak ada. Salin web/config.example.js menjadi web/config.js lalu isi URL dan anon key Supabase.');
}
const config = fs.readFileSync(cfgFile, 'utf8');
if (/GANTI-/.test(config)) throw new Error('web/config.js masih berisi placeholder GANTI-… — isi URL dan anon key Supabase dulu.');
// Pagar salah tempel kunci master ke config klien (tambal
// penantang S-4): config ini ter-bundle ke SEMUA pengunjung
// web/APK. sb_secret_... atau JWT service_role di sini =
// kunci master publik. Build GAGAL, bukan peringatan. Tiga
// fragmen base64 = tiga alignment "role":"service_role"
// (sama dengan aturan .gitleaks.toml). Nilai kunci tidak
// pernah dicetak ke pesan error.
if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(config) ||
    /SUPABASE_SERVICE_ROLE/.test(config) ||
    /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*(?:cm9sZSI6InNlcnZpY2Vfcm9sZSI|InJvbGUiOiJzZXJ2aWNlX3JvbGUi|CJyb2xlIjoic2VydmljZV9yb2xlI)/.test(config)) {
  throw new Error('web/config.js memuat kunci RAHASIA (sb_secret_/service_role) — config klien hanya boleh publishable/anon key. Periksa salah tempel, dan anggap kunci itu bocor bila pernah ter-deploy.');
}

const supabaseHost = supabaseHostFromConfig(config);

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const updatesHtml = read('updates');
const versionManifest = buildVersionManifest(pkg, updatesHtml);

// Wave 3.4 / S25: gerbang vendor — SEBELUM dist/ ditulis. Build gagal
// di sini kalau ada vendor hilang/kosong/hash tidak cocok.
verifyRequiredVendorFiles();

// K4: komentar HTML/CSS dibuang SEBELUM html ditulis dan di-hash (buildId).
// CSP tidak memakai hash inline (script-src 'self'), jadi tidak ada
// hash yang perlu dihitung ulang.
const html = stripHtmlComments(buildHtmlBundle(config, pkg.version));

// Gelombang 5.2 / Q13 — dist/ dibersihkan PENUH sebelum ditulis. Dulu
// hanya dist/vendor yang dihapus, jadi file basi (mis. halaman yang
// sudah tidak dihasilkan lagi) bisa tertinggal di dist/ dan ikut
// ter-deploy. Pembersihan dilakukan DI SINI — setelah gerbang vendor dan
// build HTML berhasil — supaya build yang gagal tidak menghapus dist
// hasil build sebelumnya yang masih baik.
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), html);
fs.writeFileSync(path.join(OUT, 'version.json'), `${JSON.stringify(versionManifest, null, 2)}\n`);


// Gelombang 7b / T12: tulis modul app yang dikumpulkan buildHtmlBundle
// ke dist/app/*.js (config.js verbatim, sisanya hasil minifikasi).
const appDir = path.join(OUT, 'app');
fs.mkdirSync(appDir, { recursive: true });
for (const [rel, code] of appFiles) {
  fs.writeFileSync(path.join(OUT, rel), code);
}
const appAssets = [...appFiles.keys()].map((rel) => `./${rel}`);
// Gelombang 1: isi penuh halaman Updates sebagai file terpisah,
// ter-precache SW (offline tetap bisa dibuka), di-fetch saat view
// Pembaruan pertama dibuka — bukan bagian index.html lagi.
fs.writeFileSync(path.join(OUT, 'updates.html'), updatesHtml);
appAssets.push('./updates.html');
// Anti-clickjacking (Gelombang 8): skrip sinkron kecil di <head> aplikasi
// dan halaman hapus akun. Di root dist, bukan app/, karena tag app wajib
// defer; ikut precache supaya load offline tidak gagal memuatnya.
fs.writeFileSync(path.join(OUT, 'anti-frame.js'), fs.readFileSync(path.join(WEB, 'anti-frame.js')));
appAssets.push('./anti-frame.js');

const vendorAssets = copyVendorDir(VENDOR_ROOT, path.join(OUT, 'vendor'), './vendor');

// Gelombang 7d (P5/P6): subset Phosphor (web/phosphor-subset/) disalin
// ke dist/vendor/phosphor-subset/ dan ikut ter-precache SW — file
// lengkap web/vendor/phosphor/ TIDAK disalin (lihat copyVendorDir).
const subsetRoot = path.join('web', 'phosphor-subset');
if (fs.existsSync(subsetRoot)) {
  vendorAssets.push(...copyVendorDir(subsetRoot, path.join(OUT, 'vendor', 'phosphor-subset'), './vendor/phosphor-subset'));
}

// Tema Pixel: font Press Start 2P (web/pixel/, ter-commit mengikuti pola
// subset Phosphor) disalin ke dist/vendor/pixel/ dan ikut ter-precache
// SW — termasuk OFL.txt (lisensi ikut terkirim bersama font). woff2
// hanya diunduh browser saat tema Pixel aktif (@font-face lazy) —
// tidak ada preload untuk font ini.
const pixelRoot = path.join('web', 'pixel');
if (fs.existsSync(pixelRoot)) {
  vendorAssets.push(...copyVendorDir(pixelRoot, path.join(OUT, 'vendor', 'pixel'), './vendor/pixel'));
}

// Sprint 1 UX (v3.20.34) — Plus Jakarta Sans (web/plus-jakarta/,
// ter-commit mengikuti pola web/mission/) disalin ke
// dist/vendor/plus-jakarta/ dan ikut ter-precache SW — termasuk OFL.txt
// (lisensi ikut terkirim bersama font). woff2 hanya diunduh browser
// saat ada elemen yang memakai font ini (@font-face lazy) — tidak ada
// preload untuk font ini.
const plusJakartaRoot = path.join('web', 'plus-jakarta');
if (fs.existsSync(plusJakartaRoot)) {
  vendorAssets.push(...copyVendorDir(plusJakartaRoot, path.join(OUT, 'vendor', 'plus-jakarta'), './vendor/plus-jakarta'));
}

if (fs.existsSync(path.join(WEB, 'manifest.webmanifest'))) {
  fs.copyFileSync(path.join(WEB, 'manifest.webmanifest'), path.join(OUT, 'manifest.webmanifest'));
}
// Hash the actual executable modules and vendor bytes, not just HTML.
const buildHash = crypto.createHash('sha256').update(html);
for (const rel of [...appAssets, ...vendorAssets].sort()) {
  buildHash.update(rel).update('\0').update(fs.readFileSync(path.join(OUT, rel))).update('\0');
}
// Langkah 7 gelombang Catat Cepat (F6): aset publik landing/SEO ikut
// di-hash supaya perubahan landing/OG/manifest mengganti cache SW
// (landing sendiri network-first, tidak di-precache — pola privacy.html).
for (const name of ['sw.js', 'manifest.webmanifest', 'landing.html', 'robots.txt', 'sitemap.xml', 'og-image.png', 'landing-demo.jpg', 'privacy.html', 'terms.html']) {
  const file = path.join(WEB,name);
  if (fs.existsSync(file)) buildHash.update(name).update(fs.readFileSync(file));
}
const buildId = buildHash.digest('hex').slice(0, 12);
fs.writeFileSync(path.join(OUT,'version.json'), JSON.stringify({ ...versionManifest, buildId },null,2)+'\n');
if (fs.existsSync(path.join(WEB, 'sw.js'))) {
  const vendorReplacement = vendorAssets.length ? ',\n  ' + vendorAssets.map((p) => JSON.stringify(p)).join(',\n  ') : '';
  const appReplacement = appAssets.length ? ',\n  ' + appAssets.map((p) => JSON.stringify(p)).join(',\n  ') : '';
  const swSource = fs.readFileSync(path.join(WEB, 'sw.js'), 'utf8')
    .replaceAll('__BUILD_ID__', buildId)
    .replace('/* __VENDOR_ASSETS__ */', vendorReplacement)
    .replace('/* __APP_ASSETS__ */', appReplacement);
  fs.writeFileSync(path.join(OUT, 'sw.js'), swSource);
  process.stdout.write(`✅ ${OUT}/sw.js (cache: mykeuangan-${buildId}, ${vendorAssets.length} vendor assets, ${appAssets.length} app assets)\n`);
}
const iconsSrc = path.join(WEB, 'icons');
const iconsDst = path.join(OUT, 'icons');
if (fs.existsSync(iconsSrc)) {
  fs.mkdirSync(iconsDst, { recursive: true });
  for (const f of fs.readdirSync(iconsSrc)) {
    fs.copyFileSync(path.join(iconsSrc, f), path.join(iconsDst, f));
  }
}

// Landing publik + SEO (langkah 7 F6): root dist/index.html TETAP
// aplikasi; landing adalah halaman statis terpisah tanpa JS/tracking.
for (const staticPage of ['privacy.html', 'terms.html', 'landing.html', 'robots.txt', 'sitemap.xml', 'og-image.png', 'landing-demo.jpg']) {
  const srcPage = path.join(WEB, staticPage);
  if (fs.existsSync(srcPage)) fs.copyFileSync(srcPage, path.join(OUT, staticPage));
}
// Gelombang 8: halaman hapus akun tanpa skrip inline — config dari
// ./app/config.js (berkas yang sama dengan aplikasi), logika halaman dari
// ./delete-account.js, CSP connect-src dipin ke host proyek.
const deletePageSrc = path.join(WEB, 'delete-account.html');
if (fs.existsSync(deletePageSrc)) {
  const deleteHtml = pinSupabaseConnectSrc(fs.readFileSync(deletePageSrc, 'utf8'), supabaseHost, 'web/delete-account.html')
    .replace('<!-- __SUPABASE_SCRIPT__ -->', resolveSupabaseTag())
    .replace('<!-- __MYKEU_CONFIG__ -->', '<script src="./app/config.js"></script>');
  fs.writeFileSync(path.join(OUT, 'delete-account.html'), deleteHtml);
  fs.copyFileSync(path.join(WEB, 'delete-account.js'), path.join(OUT, 'delete-account.js'));
}

process.stdout.write(`✅ ${OUT}/index.html (${Math.round(html.length / 1024)} KB) + ${appFiles.size} file di ${OUT}/app/\n`);
process.stdout.write(`✅ ${OUT}/version.json (v${versionManifest.version}, min v${versionManifest.minSupportedVersion})\n`);
process.stdout.write(`✅ PWA assets synced to ${OUT}/\n`);
