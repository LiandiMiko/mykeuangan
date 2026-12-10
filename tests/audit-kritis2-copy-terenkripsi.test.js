const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

// Audit semua skill 10 Des 2026 — Kritis 2: klaim enkripsi jujur.
// Perlindungan data server = RLS per akun + HTTPS, BUKAN enkripsi
// end-to-end. Copy sambutan tidak boleh menjanjikan lebih dari itu;
// Privasi menyebut batasnya eksplisit (id+en). Klaim enkripsi lokal
// PIN / token bot / kunci Gemini adalah benar dan tetap boleh ada.

const authUi = fs.readFileSync('web/supabase-auth-ui.js', 'utf8');
const privacy = fs.readFileSync('web/privacy.html', 'utf8');

test('kritis2: copy sambutan tidak lagi mengklaim data terenkripsi', () => {
  assert.doesNotMatch(authUi, /data privat terenkripsi/);
  assert.doesNotMatch(authUi, /encrypted private/i);
  assert.match(authUi, /terisolasi per akun dan terkirim lewat koneksi aman \(HTTPS\)/);
  assert.match(authUi, /isolated per account and sent over a secure connection \(HTTPS\)/);
});

test('kritis2: Privasi menyebut bukan enkripsi end-to-end (id+en)', () => {
  assert.match(privacy, /bukan enkripsi end-to-end/);
  assert.match(privacy, /not end-to-end encryption/);
  assert.match(privacy, /Row Level Security \(RLS\)/);
  assert.match(privacy, /dienkripsi dengan PIN aplikasi bila Anda mengaktifkannya/);
});
