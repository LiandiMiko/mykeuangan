// Probe live Bug #2 — dijalankan TERPUSAT sesudah migrasi
// 20261129020000_hotfix_asset_on_conflict.sql diterapkan ke produksi.
//
// APA YANG DIBUKTIKAN (yang tidak bisa dibuktikan tes node:test):
//   1. create_asset_with_expense DENGAN dompet berhasil (bukan 400 42702).
//   2. liquidate_asset DENGAN dompet berhasil (temuan sweep, sama parahnya).
//   3. Kategori 'Investasi' tetap terbentuk (ON CONFLICT ON CONSTRAINT
//      benar-benar mengenai constraint yang dipin §0).
//
// CARA PAKAI (dari root repo, JANGAN commit kredensial apa pun):
//   SUPABASE_ANON_KEY=<anon key> \
//   PROBE_EMAIL=<email akun probe> PROBE_PASSWORD=<password akun probe> \
//   node scripts/probe-bug2-asset-rpc.mjs
//   SUPABASE_URL default: https://usauytablxbiktnepwsi.supabase.co
//   (override bila perlu: SUPABASE_URL=https://<ref>.supabase.co)
//
// AKUN: pakai AKUN PROBE khusus (bukan akun Liandi, bukan akun user
// nyata). Skrip ini TIDAK membuat akun — akun probe dibuat terpusat
// sebelum probe (koordinator). Bila akun probe tidak ada, skrip gagal
// di sign-in dan berhenti (exit 2) tanpa menyentuh data apa pun.
//
// DATA YANG DIBUAT (lalu dibersihkan best-effort di akhir):
//   * 1 aset bernama PROBE-BUG2-<timestamp> (tipe Other, nilai Rp1.000)
//   * 1 transaksi 'Pembelian aset: PROBE-BUG2-...' (Pengeluaran/Investasi)
//   * 1 transaksi 'Pencairan aset: PROBE-BUG2-...' (Pemasukan/Investasi)
//   * baris asset_value_history 'purchase' + 'liquidate'
//   Pembersihan: hapus transaksi probe -> hapus history probe -> hapus
//   aset probe. Bila pembersihan gagal, skrip mencetak nama probe +
//   id-nya supaya koordinator bisa menghapus manual — JANGAN biarkan
//   data probe tertinggal tanpa dicatat.
//
// HASIL YANG DIHARAPKAN (pasca-perbaikan):
//   * Kedua RPC HTTP 200 + mengembalikan tepat 1 baris transaksi.
//   * Baris beli: tipe 'Pengeluaran', kategori 'Investasi', nominal 1000.
//   * Baris cair: tipe 'Pemasukan', kategori 'Investasi', nominal 1000.
//   * Exit 0 + "PROBE BUG2: PASS".
// HASIL SEBELUM PERBAIKAN (kontrol negatif):
//   * RPC pertama HTTP 400, body memuat:
//       column reference "tipe" is ambiguous  (Postgres 42702)
//   * Exit 1 + "PROBE BUG2: FAIL (bug masih ada)".
//
// KEAMANAN: kredensial hanya dibaca dari environment, tidak pernah
// ditulis ke file/log. Token akses hanya dipakai di memori proses ini.

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://usauytablxbiktnepwsi.supabase.co';
const ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const EMAIL = process.env.PROBE_EMAIL || '';
const PASSWORD = process.env.PROBE_PASSWORD || '';

const NAME = `PROBE-BUG2-${Date.now()}`;
const AMOUNT = 1000;

function fail(msg) {
  console.error(`PROBE BUG2: FAIL — ${msg}`);
  process.exit(1);
}

async function req(path, { method = 'GET', token = null, body = null } = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${token || ANON_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    body: body ? JSON.stringify(body) : null
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* biarkan null */ }
  return { status: res.status, json, text };
}

async function main() {
  if (!ANON_KEY) fail('SUPABASE_ANON_KEY belum diisi (env).');
  if (!EMAIL || !PASSWORD) fail('PROBE_EMAIL / PROBE_PASSWORD belum diisi (env). Akun probe TIDAK dibuat skrip ini.');
  console.log(`PROBE BUG2: ${SUPABASE_URL} — akun ${EMAIL} — aset ${NAME}`);

  // 1. Sign-in akun probe.
  const signIn = await req('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email: EMAIL, password: PASSWORD }
  });
  if (signIn.status !== 200 || !signIn.json || !signIn.json.access_token) {
    console.error('  sign-in:', signIn.status, signIn.text.slice(0, 300));
    console.error('PROBE BUG2: TIDAK DAPAT SIGN-IN (exit 2) — periksa akun probe, migrasi belum tentu bersalah.');
    process.exit(2);
  }
  const token = signIn.json.access_token;
  const uid = signIn.json.user && signIn.json.user.id;
  console.log(`  sign-in OK (uid ${uid || '?'})`);

  // 2. Ambil satu dompet milik akun probe.
  const walletId = process.env.PROBE_WALLET_ID || null;
  let wid = walletId;
  if (!wid) {
    const w = await req('/rest/v1/wallets?select=id,name&limit=1', { token });
    if (w.status !== 200 || !Array.isArray(w.json) || w.json.length === 0) {
      fail(`tidak ada dompet di akun probe (status ${w.status}). Buat satu dompet dulu, lalu probe ulang.`);
    }
    wid = w.json[0].id;
    console.log(`  dompet probe: ${w.json[0].name} (${wid})`);
  }

  const today = new Date().toISOString().slice(0, 10);
  let assetId = null;

  try {
    // 3. BUG #2 — beli aset DENGAN dompet via RPC.
    const buy = await req('/rest/v1/rpc/create_asset_with_expense', {
      method: 'POST',
      token,
      body: {
        p_name: NAME, p_type: 'Other', p_symbol: '', p_quantity: 0,
        p_buy_price: 0, p_amount: AMOUNT, p_wallet_id: wid, p_date: today
      }
    });
    console.log(`  create_asset_with_expense: HTTP ${buy.status}`);
    if (buy.status !== 200) {
      console.error('  body:', buy.text.slice(0, 500));
      if (/column reference "tipe" is ambiguous/.test(buy.text)) {
        fail('bug MASIH ADA — RPC beli aset gagal 42702 "tipe" is ambiguous (migrasi belum diterapkan / belum efektif).');
      }
      fail(`RPC beli aset gagal HTTP ${buy.status} (bukan 42702 — lihat body di atas).`);
    }
    const buyRow = Array.isArray(buy.json) ? buy.json[0] : null;
    if (!buyRow || buyRow.tipe !== 'Pengeluaran' || buyRow.kategori !== 'Investasi' || Number(buyRow.nominal) !== AMOUNT) {
      console.error('  body:', buy.text.slice(0, 500));
      fail('RPC beli aset 200 tapi baris transaksi tidak sesuai harapan (tipe/kategori/nominal).');
    }
    console.log(`  beli OK: tx ${buyRow.id} Pengeluaran/Investasi Rp${buyRow.nominal}`);

    // 4. Cari id aset yang baru dibuat (RPC hanya mengembalikan transaksi).
    const asset = await req(`/rest/v1/assets?select=id&name=eq.${encodeURIComponent(NAME)}&limit=1`, { token });
    if (asset.status !== 200 || !Array.isArray(asset.json) || asset.json.length === 0) {
      fail('aset probe tidak ditemukan setelah beli berhasil — periksa manual.');
    }
    assetId = asset.json[0].id;

    // 5. TEMUAN SWEEP — cairkan aset DENGAN dompet via RPC.
    const sell = await req('/rest/v1/rpc/liquidate_asset', {
      method: 'POST',
      token,
      body: { p_asset_id: assetId, p_amount: AMOUNT, p_quantity: null, p_wallet_id: wid, p_date: today }
    });
    console.log(`  liquidate_asset: HTTP ${sell.status}`);
    if (sell.status !== 200) {
      console.error('  body:', sell.text.slice(0, 500));
      if (/column reference "tipe" is ambiguous/.test(sell.text)) {
        fail('bug SWEEP masih ada — RPC cair aset gagal 42702 "tipe" is ambiguous.');
      }
      fail(`RPC cair aset gagal HTTP ${sell.status} (bukan 42702 — lihat body di atas).`);
    }
    const sellRow = Array.isArray(sell.json) ? sell.json[0] : null;
    if (!sellRow || sellRow.tipe !== 'Pemasukan' || sellRow.kategori !== 'Investasi' || Number(sellRow.nominal) !== AMOUNT) {
      console.error('  body:', sell.text.slice(0, 500));
      fail('RPC cair aset 200 tapi baris transaksi tidak sesuai harapan (tipe/kategori/nominal).');
    }
    console.log(`  cair OK: tx ${sellRow.id} Pemasukan/Investasi Rp${sellRow.nominal}`);

    // 6. Kategori 'Investasi' ada (bukti ON CONFLICT ON CONSTRAINT bekerja).
    const cat = await req(`/rest/v1/categories?select=id&name=eq.Investasi&tipe=eq.pengeluaran&limit=1`, { token });
    if (cat.status === 200 && Array.isArray(cat.json) && cat.json.length === 1) {
      console.log('  kategori pengeluaran/Investasi: ada');
    } else {
      console.log(`  kategori pengeluaran/Investasi: TIDAK terkonfirmasi (status ${cat.status}) — cek manual`);
    }
  } finally {
    // 7. Bersihkan data probe (best-effort; kegagalan dilaporkan, bukan disembunyikan).
    const cleanup = [];
    const delTx = await req(
      `/rest/v1/transactions?keterangan=like.${encodeURIComponent('Pembelian aset: ' + NAME)}`,
      { method: 'DELETE', token }
    );
    cleanup.push(`transaksi beli: HTTP ${delTx.status}`);
    const delTx2 = await req(
      `/rest/v1/transactions?keterangan=like.${encodeURIComponent('Pencairan aset: ' + NAME)}`,
      { method: 'DELETE', token }
    );
    cleanup.push(`transaksi cair: HTTP ${delTx2.status}`);
    if (assetId) {
      const delHist = await req(`/rest/v1/asset_value_history?asset_id=eq.${assetId}`, { method: 'DELETE', token });
      cleanup.push(`asset_value_history: HTTP ${delHist.status}`);
      const delAsset = await req(`/rest/v1/assets?id=eq.${assetId}`, { method: 'DELETE', token });
      cleanup.push(`aset: HTTP ${delAsset.status}`);
    }
    console.log(`  cleanup: ${cleanup.join(' | ')}`);
    const bad = cleanup.filter((c) => !/HTTP 2\d\d/.test(c));
    if (bad.length > 0) {
      console.warn(`  PERINGATAN: data probe mungkin tertinggal (${NAME}, asset ${assetId || '?'}). Hapus manual bila perlu.`);
    }
  }

  console.log('PROBE BUG2: PASS — beli + cair aset dengan dompet berhasil.');
  process.exit(0);
}

main().catch((e) => fail(`error tak terduga: ${e && e.message ? e.message : e}`));
