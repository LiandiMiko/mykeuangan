// Langkah 7 gelombang "Catat Cepat + Dipercaya" (10 Des 2026):
// landing/SEO/OG + privasi lengkap (F6). Mengunci: root aplikasi
// TIDAK berubah jadi landing (PWA/APK/pengguna terdaftar tidak
// terlempar), landing statis tanpa JS/tracking dengan klaim yang
// terbukti saja, meta/OG/Twitter/canonical/JSON-LD di root +
// landing, robots/sitemap, manifest lang/categories/screenshots,
// privasi ID+EN lengkap (foto struk Storage/RLS, subprosesor,
// lokasi server, retensi + auto-delete 7 hari, kontak jujur,
// instrumentasi langkah 8 berpenanda cabut) tanpa regresi copy
// jujur v3.21.4, dan build menyalin semua aset publik ke dist/.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const landing = fs.readFileSync('web/landing.html', 'utf8');
const index = fs.readFileSync('src/Index.html', 'utf8');
const privacy = fs.readFileSync('web/privacy.html', 'utf8');
const terms = fs.readFileSync('web/terms.html', 'utf8');
const robots = fs.readFileSync('web/robots.txt', 'utf8');
const sitemap = fs.readFileSync('web/sitemap.xml', 'utf8');
const manifest = JSON.parse(fs.readFileSync('web/manifest.webmanifest', 'utf8'));
const build = fs.readFileSync('build.mjs', 'utf8');
const sw = fs.readFileSync('web/sw.js', 'utf8');
const authUi = fs.readFileSync('web/supabase-auth-ui.js', 'utf8');

const BASE = 'https://liandimiko.github.io/mykeuangan/';

function jsonLd(html) {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(m, 'JSON-LD harus ada');
  return JSON.parse(m[1]);
}

test('root tetap aplikasi: tidak ada redirect/landing gate di index', () => {
  assert.doesNotMatch(index, /location\.(href|replace|assign)[^\n]*landing/);
  assert.doesNotMatch(index, /http-equiv="refresh"/i);
  assert.match(index, /id="appLoader"/, 'shell aplikasi tetap di root');
  assert.equal(manifest.start_url, './index.html', 'start_url PWA tidak berubah');
  assert.equal(manifest.id, './index.html', 'id PWA tidak berubah');
  assert.match(sw, /'\.\/index\.html'/, 'precache SW tetap memuat aplikasi');
  assert.match(sw, /'\.\/manifest\.webmanifest'/);
  assert.doesNotMatch(sw, /landing\.html/, 'landing tidak masuk precache (network-first seperti privacy)');
});

test('landing: CTA demo/masuk/APK jelas dan rute aplikasi benar', () => {
  assert.match(landing, /Coba Demo Langsung/);
  assert.match(landing, /Masuk \/ Daftar/);
  assert.ok((landing.match(/href="\.\/index\.html"/g) || []).length >= 4, 'CTA menuju aplikasi');
  assert.match(landing, /https:\/\/github\.com\/LiandiMiko\/mykeuangan\/releases\/latest/, 'APK GitHub Releases');
  assert.match(landing, /Tombol demo ada di layar masuk, tanpa perlu daftar/);
  assert.match(landing, /Data demo bersifat sementara dan tidak tersimpan ke server/);
  assert.match(landing, /href="\.\/privacy\.html"/);
  assert.match(landing, /href="\.\/terms\.html"/);
  assert.match(landing, /href="\.\/delete-account\.html"/);
  assert.match(authUi, /href="landing\.html"/, 'layar masuk menautkan halaman Tentang/landing');
});

test('landing: janji terbukti langkah 1-6 + fitur lama, tanpa karangan', () => {
  for (const phrase of [
    'Budget per siklus, bukan per bulan kalender',
    'Template transaksi 1-ketuk',
    'tombol Urungkan',
    'Talangan kantor masuk Piutang',
    'tanda bila harganya naik',
    'Zakat penghasilan &amp; maal, rumus terbuka',
    'bukan fatwa',
    'Bot Telegram milikmu sendiri',
    'opt-in per jenis',
    'Ekspor bebas',
    'Hapus akun mandiri',
    'Tanpa tracking pihak ketiga',
    'API key Gemini milikmu (BYOK)',
    'Bukan enkripsi end-to-end',
    '30 hari kalender',
    'hari ke-29',
    'Forest', 'Pink', 'Blue', 'Pixel', 'Ramp',
    'In English, briefly',
    'not end-to-end encryption',
    '30 calendar days'
  ]) {
    assert.ok(landing.includes(phrase), `landing harus memuat: ${phrase}`);
  }
  assert.match(landing, /landing-demo\.jpg/, 'tangkapan layar demo asli dipakai');
  assert.match(landing, /data contoh &mdash; bukan data pengguna asli/, 'screenshot dilabeli data contoh');
});

test('landing + root: klaim terlarang tidak muncul', () => {
  const forbidden = [
    /100%\s*(aman|selamat|terjamin)/i,
    /enkripsi end-to-end(?!.*bukan)/i,
    /dijamin (untung|kaya|hemat|bebas utang)/i,
    /pasti (untung|hemat|kaya)/i,
    /\d+(\.\d+)?\s*(ribu|juta)?\s*pengguna (aktif|terdaftar|puas)/i,
    /testimoni/i,
    /rating [45][.,]\d/i,
    /terbaik (di|se-)?indonesia/i,
    /nomor (satu|1) di indonesia/i
  ];
  for (const [name, html] of [['landing', landing], ['index', index]]) {
    for (const re of forbidden) {
      // "Bukan enkripsi end-to-end" adalah pengungkapan jujur, bukan klaim.
      const cleaned = html.replace(/bukan enkripsi end-to-end/gi, '').replace(/not end-to-end encryption/gi, '');
      assert.doesNotMatch(cleaned, re, `${name} tidak boleh memuat klaim ${re}`);
    }
  }
});

test('landing: tanpa JS eksekusi dan tanpa tracking pihak ketiga', () => {
  const scripts = landing.match(/<script\b[^>]*>/g) || [];
  assert.deepEqual(scripts, ['<script type="application/ld+json">'], 'satu-satunya script adalah JSON-LD data');
  assert.doesNotMatch(landing, /gtag|google-analytics|googletagmanager|plausible|mixpanel|hotjar|facebook\.net|connect\.facebook/i);
  assert.doesNotMatch(landing, /<link[^>]+href="https?:\/\/(?!liandimiko\.github\.io)/, 'tidak ada aset eksternal');
  assert.doesNotMatch(landing, /<img[^>]+src="https?:\/\//, 'gambar lokal semua');
});

test('SEO/OG root + landing: meta lengkap dan konsisten', () => {
  for (const [name, html, canonical] of [
    ['index', index, BASE],
    ['landing', landing, `${BASE}landing.html`]
  ]) {
    assert.match(html, /<meta name="description" content="[^"]{80,}"/, `${name} meta description`);
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`), `${name} canonical`);
    assert.match(html, /property="og:title"/, `${name} og:title`);
    assert.match(html, /property="og:description"/, `${name} og:description`);
    assert.ok(html.includes(`property="og:image" content="${BASE}og-image.png"`), `${name} og:image absolut`);
    assert.match(html, /property="og:image:width" content="1200"/);
    assert.match(html, /property="og:image:height" content="630"/);
    assert.match(html, /property="og:locale" content="id_ID"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.match(html, /name="twitter:image"/);
    assert.match(html, /<title>MyKeuGuech — Catat Keuangan Ikut Siklus Gajian<\/title>/, `${name} title`);
    const ld = jsonLd(html);
    assert.equal(ld['@type'], 'SoftwareApplication');
    assert.equal(ld.applicationCategory, 'FinanceApplication');
    assert.equal(ld.isAccessibleForFree, true);
    assert.equal(ld.offers.price, '0');
    assert.equal(ld.aggregateRating, undefined, 'tanpa rating karangan');
    assert.equal(ld.review, undefined, 'tanpa ulasan karangan');
  }
  assert.ok(fs.existsSync('web/og-image.png'), 'gambar OG ada');
  assert.ok(fs.statSync('web/og-image.png').size > 10000, 'gambar OG bukan berkas kosong');
  const og = fs.readFileSync('web/og-image.png');
  assert.equal(og.readUInt32BE(16), 1200, 'lebar OG 1200');
  assert.equal(og.readUInt32BE(20), 630, 'tinggi OG 630');
  assert.ok(fs.existsSync('web/landing-demo.jpg'), 'screenshot demo ada');
});

test('robots.txt + sitemap.xml menunjuk halaman publik yang benar', () => {
  assert.match(robots, /User-agent: \*/);
  assert.match(robots, /Allow: \//);
  assert.ok(robots.includes(`Sitemap: ${BASE}sitemap.xml`));
  for (const loc of ['landing.html', '', 'privacy.html', 'terms.html']) {
    assert.ok(sitemap.includes(`<loc>${BASE}${loc}</loc>`), `sitemap memuat ${loc || 'root'}`);
  }
  assert.match(sitemap, /<lastmod>2026-12-10<\/lastmod>/);
  assert.doesNotMatch(sitemap, /delete-account/, 'halaman hapus akun tidak diiklankan ke perayap');
});

test('manifest PWA dilengkapi tanpa mengubah identitas aplikasi', () => {
  assert.equal(manifest.lang, 'id');
  assert.deepEqual(manifest.categories, ['finance', 'productivity']);
  assert.equal(manifest.screenshots.length, 1);
  assert.equal(manifest.screenshots[0].src, 'landing-demo.jpg');
  assert.equal(manifest.screenshots[0].sizes, '780x1688');
  assert.equal(manifest.screenshots[0].form_factor, 'narrow');
  assert.match(manifest.screenshots[0].label, /Mode Demo/);
  assert.equal(manifest.short_name, 'MyKeuGuech');
  assert.ok(manifest.shortcuts.length >= 4, 'shortcut lama tetap');
});

test('build menyalin aset publik landing/SEO ke dist dan ikut hash cache', () => {
  for (const name of ['landing.html', 'robots.txt', 'sitemap.xml', 'og-image.png', 'landing-demo.jpg', 'privacy.html', 'terms.html']) {
    assert.ok(build.includes(`'${name}'`), `build.mjs menyebut ${name}`);
  }
});

test('privasi ID: foto struk, subprosesor, lokasi, retensi, kontak lengkap', () => {
  for (const phrase of [
    'Foto Struk di Supabase Storage',
    'receipt-attachments',
    '1,5 MB per berkas, maksimal 3 foto per transaksi',
    'EXIF/GPS tidak ikut terunggah',
    'bucket bersifat privat',
    'signed URL',
    'kedaluwarsa dalam 10 menit',
    'Saat akun dihapus, server mencoba menghapus semua foto di folder akun',
    'foto bisa tetap tersimpan meski akun sudah dihapus',
    'Pemrosesan otomatis antrean saat ini dijeda',
    'Subprosesor &amp; Lokasi Server',
    'ap-southeast-2',
    'Sydney',
    'GitHub Pages',
    'CoinGecko',
    'bukan saldo atau catatan transaksi Anda',
    'currency-api',
    'Retensi',
    'belum memiliki alamat email khusus privasi',
    'github.com/LiandiMiko/mykeuangan',
    'jangan menuliskan data keuangan',
    'Diperbarui: 1 Januari 2027'
  ]) {
    assert.ok(privacy.includes(phrase), `privasi ID harus memuat: ${phrase}`);
  }
});

test('privasi: tidak regresi copy jujur v3.21.4 + pengingat langkah 6', () => {
  for (const phrase of [
    'bukan enkripsi end-to-end',
    'Row Level Security (RLS)',
    '30 hari kalender',
    'hari ke-29 tidak aktif, kami mengirim peringatan',
    'penghapusan hanya terjadi sesudah peringatan itu dibuat',
    'Pengingat opt-in bot Telegram',
    'bawaan mati semua',
    '/pengingat',
    'store: false',
    'Workspace bersama',
    'Hapus Akun Permanen'
  ]) {
    assert.ok(privacy.includes(phrase), `privasi tidak boleh kehilangan: ${phrase}`);
  }
});

test('privasi EN: ringkasan mencakup poin wajib yang sama', () => {
  const en = privacy.slice(privacy.indexOf('Summary in English'));
  for (const phrase of [
    'not end-to-end encryption',
    'Receipt photos',
    'Automatic queue processing is currently paused',
    'photos may remain after account deletion',
    'private Supabase Storage bucket',
    'EXIF/GPS',
    'signed URLs that expire in 10 minutes',
    'ap-southeast-2',
    'Sydney',
    'GitHub Pages',
    'CoinGecko',
    'your own API key',
    'your own bot',
    'Retention and your rights',
    '30 calendar days',
    'day 29 of inactivity',
    'no dedicated privacy email',
    'never post financial data'
  ]) {
    assert.ok(en.includes(phrase), `privasi EN harus memuat: ${phrase}`);
  }
});

test('instrumentasi langkah 8: agregat anonim opt-out (sudah dibangun langkah 8)', () => {
  assert.match(privacy, /LANGKAH8-INSTRUMENTASI-MULAI/);
  assert.match(privacy, /LANGKAH8-INSTRUMENTASI-SELESAI/);
  assert.match(privacy, /hitungan agregat anonim/);
  // Langkah 8 memperbarui redaksi persis bentuk akhir (8 langkah,
  // hanya nama langkah terkirim, bawaan nyala, opt-out Pengaturan).
  assert.match(privacy, /hanya nama langkahnya/);
  assert.match(privacy, /tanpa nama, alamat email, identitas akun\/perangkat, alamat IP, isi keuangan, nominal, kategori, atau keterangan transaksi/);
  assert.match(privacy, /mematikannya kapan saja \(opt-out\) di <strong>Pengaturan/);
  assert.match(privacy, /Anonymous aggregate counts/);
  assert.match(terms, /LANGKAH8-INSTRUMENTASI-MULAI/);
  assert.match(terms, /Hitungan Agregat Anonim/);
});

test('syarat selaras: BYOK, zakat bukan fatwa, foto struk, auto-delete', () => {
  for (const phrase of [
    'bukan',
    'API key Gemini milik Anda sendiri (BYOK)',
    'bot milik Anda sendiri',
    'bukan fatwa',
    'Foto struk yang Anda lampirkan adalah tanggung jawab Anda',
    'CoinGecko',
    '30 hari kalender',
    'hari ke-29',
    'not a fatwa',
    'Penghapusan otomatis karena tidak aktif saat ini dinonaktifkan',
    'deletion for inactivity is currently disabled',
    'Diperbarui: 1 Januari 2027'
  ]) {
    assert.ok(terms.includes(phrase), `syarat harus memuat: ${phrase}`);
  }
  assert.match(terms, /rel="canonical" href="https:\/\/liandimiko\.github\.io\/mykeuangan\/terms\.html"/);
  assert.match(privacy, /rel="canonical" href="https:\/\/liandimiko\.github\.io\/mykeuangan\/privacy\.html"/);
});
