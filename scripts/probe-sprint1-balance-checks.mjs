// Probe live Sprint 1 item 6 — dijalankan sesudah migrasi
// 20261130180000_sprint1_wallet_balance_checks.sql diterapkan ke produksi.
//
// APA YANG DIBUKTIKAN (yang tidak bisa dibuktikan tes node:test):
//   1. Dua pembelian aset paralel yang masing-masing lolos bila sendiri
//      tapi bersama-sama melebihi saldo -> HANYA SATU yang berhasil,
//      yang kalah ditolak 'Saldo dompet tidak mencukupi', saldo akhir
//      tidak pernah negatif. (R1)
//   2. Hal yang sama untuk top-up aset (R2) dan alokasi goal (R3).
//   3. Balapan silang pembelian vs transfer (R4) -> tepat satu lolos.
//   4. Pembelian tunggal melebihi saldo ditolak, saldo tidak berubah (S1).
//   5. Pencairan (uang masuk) tetap jalan (S2); top-up / alokasi TANPA
//      dompet tetap jalan (S3, S4).
//   6. restore_backup dengan transfer melebihi saldo ditolak + atomik
//      (tidak ada baris yang masuk) (S5); restore kecil yang valid
//      tetap jalan (S6).
//   7. Saldo turunan akhir >= 0 dan sama dengan hitungan ekspektasi.
//
// CARA PAKAI (dari root repo, JANGAN commit kredensial apa pun):
//   SUPABASE_ANON_KEY=<anon key> node scripts/probe-sprint1-balance-checks.mjs
//   SUPABASE_URL default: https://usauytablxbiktnepwsi.supabase.co
//   Akun demo dibuat skrip ini (mail.tm + konfirmasi email, pola yang
//   sama dengan scripts/probe-sprint1-isolasi-dua-akun.mjs, termasuk
//   fallback Guerrilla Mail bila mail.tm menolak — HTTP 403 dari IP VM
//   sejak 30 Nov sore) lalu dihapus lewat edge function delete-account.
//   Bila PROBE_BAL_EMAIL/PASSWORD diisi, akun itu dipakai ulang (tanpa
//   signup baru) — berguna bila run pertama mati di tengah dan akunnya
//   masih ada.
//   Batas proyek: rate_limit_email_sent = 2/jam — signup yang kena 429
//   diulang tiap 5 menit (maks 16x ~ 80 menit).
//
// KEAMANAN: kredensial hanya dibaca dari environment, tidak pernah
// ditulis ke file/log. Token akses hanya dipakai di memori proses ini.

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://usauytablxbiktnepwsi.supabase.co';
const ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const MAILTM = 'https://api.mail.tm';
const GUER = 'https://api.guerrillamail.com/ajax.php';
const TAG = `PROBE-BAL-${Date.now().toString(36).toUpperCase()}`;
const TODAY = new Date().toISOString().slice(0, 10);

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}
function fail(msg) {
  console.error(`PROBE BALANCE: FAIL — ${msg}`);
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randPass = () => `Pb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}!`;

async function req(path, { method = 'GET', token = null, body = null } = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${token || ANON_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body ? JSON.stringify(body) : null,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* biarkan null */ }
  return { status: res.status, json, text };
}

async function mailReq(path, { method = 'GET', token = null, body = null } = {}) {
  const res = await fetch(`${MAILTM}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : null,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* biarkan null */ }
  return { status: res.status, json, text };
}

async function signInExisting(email, password) {
  const si = await req('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  if (si.status !== 200 || !si.json?.access_token) {
    throw new Error(`sign-in akun reuse gagal: HTTP ${si.status} ${si.text.slice(0, 200)}`);
  }
  console.log(`  akun (${email}): dipakai ulang (sign-in)`);
  return { email, password, userId: si.json.user.id, token: si.json.access_token };
}

// ---- Mailbox sekali-pakai: mail.tm dulu, fallback Guerrilla Mail ----
// Pola yang sama dengan scripts/probe-sprint1-isolasi-dua-akun.mjs
// (Tim C, PR #35): mail.tm menolak dari IP VM (HTTP 403) sejak
// 30 Nov sore — Guerrilla Mail (tanpa password, pakai sid_token)
// adalah fallback-nya. Guerrilla: get_email_address,
// check_email?seq=0&sid_token=… -> {list:[...]},
// fetch_email?email_id=…&sid_token=… -> {mail_body}.
async function guerReq(params) {
  const url = `${GUER}?${new URLSearchParams(params).toString()}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* biarkan null */ }
  return { status: res.status, json, text };
}

async function makeMailbox(password) {
  const stamp = Date.now().toString(36);
  const email = `sprint1-bal-${stamp}@euploading.com`.toLowerCase();
  const m = await mailReq('/accounts', { method: 'POST', body: { address: email, password } });
  if (m.status === 201 || m.status === 200) {
    const t = await mailReq('/token', { method: 'POST', body: { address: email, password } });
    if (t.status !== 200 || !t.json?.token) throw new Error(`mail.tm gagal login ${email}: HTTP ${t.status}`);
    console.log(`  mailbox: mail.tm (${email})`);
    return { provider: 'mailtm', email, mailToken: t.json.token };
  }
  console.log(`  mailbox: mail.tm menolak (HTTP ${m.status}) — fallback ke Guerrilla Mail`);
  const g = await guerReq({ f: 'get_email_address', lang: 'en' });
  if (g.status !== 200 || !g.json?.email_addr || !g.json?.sid_token) {
    throw new Error(`mail.tm gagal membuat ${email}: HTTP ${m.status}; Guerrilla Mail juga gagal: HTTP ${g.status} ${g.text.slice(0, 200)}`);
  }
  console.log(`  mailbox: Guerrilla Mail (${g.json.email_addr})`);
  return { provider: 'guerrilla', email: g.json.email_addr, sidToken: g.json.sid_token };
}

async function listInbox(box) {
  if (box.provider === 'guerrilla') {
    const r = await guerReq({ f: 'check_email', seq: 0, sid_token: box.sidToken });
    const list = Array.isArray(r.json?.list) ? r.json.list : [];
    return list.map((x) => ({ id: x.mail_id, subject: x.mail_subject || '', from: x.mail_from || '' }));
  }
  const list = await mailReq('/messages?limit=5', { token: box.mailToken });
  const msgs = Array.isArray(list.json?.['hydra:member']) ? list.json['hydra:member'] : [];
  return msgs.map((x) => ({ id: x.id, subject: x.subject || '', from: x.from?.address || '' }));
}

async function fetchInboxMsg(box, id) {
  if (box.provider === 'guerrilla') {
    const r = await guerReq({ f: 'fetch_email', email_id: id, sid_token: box.sidToken });
    return { text: r.json?.mail_body || '', html: r.json?.mail_body || '' };
  }
  const full = await mailReq(`/messages/${id}`, { token: box.mailToken });
  return { text: full.json?.text || '', html: full.json?.html || '' };
}

async function makeDemoAccount() {
  const reuseEmail = process.env.PROBE_BAL_EMAIL || '';
  const reusePass = process.env.PROBE_BAL_PASSWORD || '';
  if (reuseEmail && reusePass) return signInExisting(reuseEmail, reusePass);
  const password = randPass();
  const box = await makeMailbox(password);
  const email = box.email;

  let su = null;
  for (let attempt = 1; attempt <= 16; attempt++) {
    su = await req('/auth/v1/signup', { method: 'POST', body: { email, password } });
    if (su.status === 429) {
      console.log(`  signup: kena rate-limit email (429) — tunggu 5 menit, coba ${attempt}/16`);
      await sleep(300000);
      continue;
    }
    break;
  }
  const suUser = su.json?.user || su.json;
  if (su.status !== 200 || !suUser?.id) {
    throw new Error(`signup gagal ${email}: HTTP ${su.status} ${su.text.slice(0, 300)}`);
  }
  const userId = suUser.id;
  const directSession = su.json?.access_token || su.json?.session?.access_token || null;
  if (directSession) {
    console.log(`  akun (${email}): signup langsung memberi sesi`);
    return { email, password, userId, token: directSession };
  }
  let tokenHash = null;
  for (let i = 0; i < 36; i++) {
    await sleep(5000);
    const msgs = await listInbox(box);
    for (const msg of msgs) {
      if (!/supabase|confirm/i.test(`${msg.subject || ''} ${msg.from || ''}`)) continue;
      const full = await fetchInboxMsg(box, msg.id);
      const blob = `${full.text || ''}\n${full.html || ''}`;
      const m2 = blob.match(/\/auth\/v1\/verify\?token=([^&\s"'<>]+)/);
      if (m2) { tokenHash = decodeURIComponent(m2[1]); break; }
    }
    if (tokenHash) break;
  }
  if (!tokenHash) throw new Error(`email konfirmasi tidak tiba untuk ${email} (uid ${userId}, 180 dtk) — akun demo yatim: hapus manual via SQL: delete from auth.users where id = '${userId}';`);
  const ver = await req('/auth/v1/verify', { method: 'POST', body: { token_hash: tokenHash, type: 'signup' } });
  if (ver.status !== 200 || !ver.json?.access_token) {
    throw new Error(`verify gagal ${email}: HTTP ${ver.status} ${ver.text.slice(0, 300)}`);
  }
  console.log(`  akun (${email}): signup + konfirmasi email OK (uid ${userId})`);
  return { email, password, userId, token: ver.json.access_token };
}

async function deleteDemoAccount(acct) {
  const r = await req('/functions/v1/delete-account', {
    method: 'POST', token: acct.token,
    body: { confirmation: 'HAPUS', password: acct.password },
  });
  console.log(`  hapus akun (${acct.email}): HTTP ${r.status} ${r.text.slice(0, 160)}`);
  return r.status === 200;
}

// Saldo turunan dompet dari REST (rumus yang sama dengan transfer/RPC).
async function derivedBalance(token, walletId) {
  const w = await req(`/rest/v1/wallets?id=eq.${walletId}&select=opening_balance`, { token });
  if (w.status !== 200 || !w.json?.[0]) throw new Error(`baca dompet gagal HTTP ${w.status}`);
  const opening = Number(w.json[0].opening_balance || 0);
  const dw = await req(`/rest/v1/wallets?select=id&order=sort,name&limit=1`, { token });
  const defaultId = dw.json?.[0]?.id || walletId;
  const tx = await req(`/rest/v1/transactions?select=tipe,kategori,nominal,wallet_id&limit=1000`, { token });
  const tf = await req(`/rest/v1/transfers?select=from_wallet,to_wallet,nominal,fee&limit=1000`, { token });
  let bal = opening;
  for (const t of tx.json || []) {
    if ((t.wallet_id || defaultId) !== walletId) continue;
    const n = Number(t.nominal);
    if (/^piutang/i.test(t.kategori || '')) bal += t.tipe === 'Pemasukan' ? n : -n;
    else if (/^utang/i.test(t.kategori || '')) bal += t.tipe === 'Pemasukan' ? 0 : -n;
    else bal += t.tipe === 'Pemasukan' ? n : -n;
  }
  for (const x of tf.json || []) {
    if (x.to_wallet === walletId) bal += Number(x.nominal);
    if (x.from_wallet === walletId) bal -= Number(x.nominal) + Number(x.fee || 0);
  }
  return Math.round(bal * 100) / 100;
}

function rpc(path, token, body) {
  return req(`/rest/v1/rpc/${path}`, { method: 'POST', token, body });
}

function isBalanceError(r) {
  const msg = `${r.json?.message || ''} ${r.text || ''}`;
  // Pesan RPC: 'Saldo dompet tidak mencukupi ...' (aset/goal);
  // transfer memakai 'Saldo dompet ASAL tidak mencukupi ...'.
  return /Saldo dompet (asal )?tidak mencukupi/.test(msg);
}
function isSuccess(r) {
  return r.status === 200 || r.status === 201 || r.status === 204;
}

// Satu balapan: dua pemanggilan paralel, HARUS tepat satu sukses dan
// satu gagal karena saldo. Kembalikan saldo sesudah balapan.
async function race(name, token, walletId, callA, callB, expectedAfter) {
  console.log(`\n== ${name} ==`);
  const [a, b] = await Promise.allSettled([callA(), callB()]);
  const ra = a.status === 'fulfilled' ? a.value : { status: 0, text: String(a.reason) };
  const rb = b.status === 'fulfilled' ? b.value : { status: 0, text: String(b.reason) };
  const okA = isSuccess(ra);
  const okB = isSuccess(rb);
  console.log(`  A: HTTP ${ra.status} ${isBalanceError(ra) ? '(saldo tidak mencukupi)' : (ra.text || '').slice(0, 120)}`);
  console.log(`  B: HTTP ${rb.status} ${isBalanceError(rb) ? '(saldo tidak mencukupi)' : (rb.text || '').slice(0, 120)}`);
  check(`${name}: tepat satu berhasil`, (okA && !okB) || (!okA && okB));
  const loser = okA ? rb : ra;
  check(`${name}: yang kalah ditolak karena saldo`, !okA || !okB ? isBalanceError(loser) : false);
  const bal = await derivedBalance(token, walletId);
  check(`${name}: saldo akhir ${bal} (harap ${expectedAfter}), tidak negatif`, bal === expectedAfter && bal >= 0, `saldo=${bal}`);
  return bal;
}

async function main() {
  if (!ANON_KEY) fail('SUPABASE_ANON_KEY belum diisi (env).');
  console.log(`PROBE BALANCE: ${SUPABASE_URL} — tag ${TAG}`);

  const acct = await makeDemoAccount();
  const token = acct.token;
  let walletId, walletBId, assetId, goalId;
  let balance = 0;

  try {
    // ---- Seed: dompet 100.000, dompet B 0, aset 10.000, goal ----
    const w = await req('/rest/v1/wallets', {
      method: 'POST', token,
      body: { name: `${TAG}-Dompet`, kind: 'cash', opening_balance: 100000 },
    });
    if (w.status !== 201 || !w.json?.[0]?.id) fail(`buat dompet gagal HTTP ${w.status} ${w.text.slice(0, 200)}`);
    walletId = w.json[0].id;
    const wB = await req('/rest/v1/wallets', {
      method: 'POST', token,
      body: { name: `${TAG}-DompetB`, kind: 'cash', opening_balance: 0 },
    });
    if (wB.status !== 201 || !wB.json?.[0]?.id) fail(`buat dompet B gagal HTTP ${wB.status}`);
    walletBId = wB.json[0].id;

    const buy0 = await rpc('create_asset_with_expense', token, {
      p_name: `${TAG}-Aset`, p_type: 'Other', p_symbol: '', p_quantity: null,
      p_buy_price: null, p_amount: 10000, p_wallet_id: walletId, p_date: TODAY,
    });
    if (!isSuccess(buy0)) fail(`beli aset seed gagal HTTP ${buy0.status} ${buy0.text.slice(0, 300)}`);
    const a = await req(`/rest/v1/assets?select=id&name=eq.${TAG}-Aset`, { token });
    if (a.status !== 200 || !a.json?.[0]?.id) fail('aset seed tidak ditemukan sesudah beli');
    assetId = a.json[0].id;

    const g = await req('/rest/v1/financial_goals', {
      method: 'POST', token,
      body: { name: `${TAG}-Goal`, target_amount: 1000000, current_amount: 0, target_date: '2027-12-31' },
    });
    if (g.status !== 201 || !g.json?.[0]?.id) fail(`buat goal gagal HTTP ${g.status} ${g.text.slice(0, 200)}`);
    goalId = g.json[0].id;

    balance = await derivedBalance(token, walletId);
    check('seed: saldo awal 90000 (100000 - aset 10000)', balance === 90000, `saldo=${balance}`);
    if (balance !== 90000) fail('saldo seed salah — hentikan probe sebelum balapan');

    // ---- R1: dua pembelian 60000 dari saldo 90000 -> satu lolos, saldo 30000 ----
    balance = await race('R1 beli aset paralel 60000+60000 (saldo 90000)', token, walletId,
      () => rpc('create_asset_with_expense', token, { p_name: `${TAG}-R1a`, p_type: 'Other', p_symbol: '', p_quantity: null, p_buy_price: null, p_amount: 60000, p_wallet_id: walletId, p_date: TODAY }),
      () => rpc('create_asset_with_expense', token, { p_name: `${TAG}-R1b`, p_type: 'Other', p_symbol: '', p_quantity: null, p_buy_price: null, p_amount: 60000, p_wallet_id: walletId, p_date: TODAY }),
      30000);

    // ---- R2: dua top-up 20000 dari saldo 30000 -> satu lolos, saldo 10000 ----
    balance = await race('R2 top-up paralel 20000+20000 (saldo 30000)', token, walletId,
      () => rpc('top_up_asset', token, { p_asset_id: assetId, p_amount: 20000, p_price: null, p_quantity: null, p_wallet_id: walletId, p_date: TODAY }),
      () => rpc('top_up_asset', token, { p_asset_id: assetId, p_amount: 20000, p_price: null, p_quantity: null, p_wallet_id: walletId, p_date: TODAY }),
      10000);

    // ---- R3: dua alokasi goal 8000 dari saldo 10000 -> satu lolos, saldo 2000 ----
    balance = await race('R3 alokasi goal paralel 8000+8000 (saldo 10000)', token, walletId,
      () => rpc('contribute_to_goal', token, { p_goal_id: goalId, p_amount: 8000, p_wallet_id: walletId, p_date: TODAY }),
      () => rpc('contribute_to_goal', token, { p_goal_id: goalId, p_amount: 8000, p_wallet_id: walletId, p_date: TODAY }),
      2000);

    // ---- R4: balapan silang beli 1500 vs transfer 1500 dari saldo 2000 ----
    balance = await race('R4 beli 1500 vs transfer 1500 (saldo 2000)', token, walletId,
      () => rpc('create_asset_with_expense', token, { p_name: `${TAG}-R4`, p_type: 'Other', p_symbol: '', p_quantity: null, p_buy_price: null, p_amount: 1500, p_wallet_id: walletId, p_date: TODAY }),
      () => rpc('transfer_between_wallets', token, { p_from: walletId, p_to: walletBId, p_nominal: 1500, p_fee: 0, p_tanggal: TODAY, p_keterangan: `${TAG}-R4`, p_idempotency_key: `${TAG}-R4` }),
      500);

    // ---- S1: pembelian tunggal melebihi saldo ditolak, saldo tetap ----
    console.log('\n== S1 pembelian tunggal 999999 (saldo 500) ==');
    const s1 = await rpc('create_asset_with_expense', token, { p_name: `${TAG}-S1`, p_type: 'Other', p_symbol: '', p_quantity: null, p_buy_price: null, p_amount: 999999, p_wallet_id: walletId, p_date: TODAY });
    check('S1: pembelian 999999 ditolak karena saldo', !isSuccess(s1) && isBalanceError(s1), `HTTP ${s1.status}`);
    balance = await derivedBalance(token, walletId);
    check('S1: saldo tetap 500', balance === 500, `saldo=${balance}`);

    // ---- S2: pencairan (uang masuk) tetap jalan ----
    console.log('\n== S2 pencairan 5000 (uang masuk) ==');
    const s2 = await rpc('liquidate_asset', token, { p_asset_id: assetId, p_amount: 5000, p_quantity: null, p_wallet_id: walletId, p_date: TODAY });
    check('S2: pencairan 5000 berhasil', isSuccess(s2), `HTTP ${s2.status} ${(s2.text || '').slice(0, 120)}`);
    balance = await derivedBalance(token, walletId);
    check('S2: saldo 5500 sesudah pencairan', balance === 5500, `saldo=${balance}`);

    // ---- S3/S4: top-up + alokasi TANPA dompet tetap jalan ----
    console.log('\n== S3/S4 tanpa dompet ==');
    const s3 = await rpc('top_up_asset', token, { p_asset_id: assetId, p_amount: 1000, p_price: null, p_quantity: null, p_wallet_id: null, p_date: TODAY });
    check('S3: top-up tanpa dompet berhasil', isSuccess(s3), `HTTP ${s3.status}`);
    const s4 = await rpc('contribute_to_goal', token, { p_goal_id: goalId, p_amount: 1000, p_wallet_id: null, p_date: TODAY });
    check('S4: alokasi tanpa dompet berhasil', isSuccess(s4), `HTTP ${s4.status}`);
    balance = await derivedBalance(token, walletId);
    check('S3/S4: saldo tetap 5500 (tanpa dompet = tanpa cek, tanpa gerak saldo)', balance === 5500, `saldo=${balance}`);

    // ---- S5: restore dengan transfer melebihi saldo -> ditolak + atomik ----
    console.log('\n== S5 restore transfer 999999 (saldo 5500) ==');
    const s5 = await rpc('restore_backup', token, {
      p_payload: {
        wallets: [{ name: `${TAG}-Dompet`, kind: 'cash', openingBalance: 5500 }],
        categories: [], entities: [],
        transactions: [],
        transfers: [{ tanggal: TODAY, kind: 'transfer', fromWalletName: `${TAG}-Dompet`, toWalletName: `${TAG}-DompetB`, nominal: 999999, fee: 0, keterangan: `${TAG}-S5`, legacyId: `${TAG}-S5` }],
        budgets: [], goals: [], recurring: [], assets: [], debtDueDates: {},
      },
    });
    check('S5: restore transfer 999999 ditolak karena saldo', !isSuccess(s5) && /Saldo dompet asal tidak mencukupi/.test(`${s5.json?.message || ''} ${s5.text || ''}`), `HTTP ${s5.status} ${(s5.text || '').slice(0, 160)}`);
    const s5check = await req(`/rest/v1/transfers?select=id&legacy_id=eq.${TAG}-S5`, { token });
    check('S5: tidak ada baris transfer yang masuk (atomik)', s5check.status === 200 && Array.isArray(s5check.json) && s5check.json.length === 0, `ditemukan ${s5check.json?.length} baris`);
    balance = await derivedBalance(token, walletId);
    check('S5: saldo tetap 5500', balance === 5500, `saldo=${balance}`);

    // ---- S6: restore kecil yang valid tetap jalan ----
    console.log('\n== S6 restore valid (pemasukan 1000 + transfer 500) ==');
    const s6 = await rpc('restore_backup', token, {
      p_payload: {
        wallets: [{ name: `${TAG}-Dompet`, kind: 'cash', openingBalance: 5500 }],
        categories: [{ tipe: 'Pemasukan', name: 'Gaji' }],
        entities: [],
        transactions: [{ tanggal: TODAY, tipe: 'Pemasukan', kategori: 'Gaji', nominal: 1000, keterangan: `${TAG}-S6`, walletName: `${TAG}-Dompet`, legacyId: `${TAG}-S6-tx` }],
        transfers: [{ tanggal: TODAY, kind: 'transfer', fromWalletName: `${TAG}-Dompet`, toWalletName: `${TAG}-DompetB`, nominal: 500, fee: 0, keterangan: `${TAG}-S6`, legacyId: `${TAG}-S6-tf` }],
        budgets: [], goals: [], recurring: [], assets: [], debtDueDates: {},
      },
    });
    check('S6: restore valid berhasil', isSuccess(s6), `HTTP ${s6.status} ${(s6.text || '').slice(0, 200)}`);
    if (isSuccess(s6)) {
      check('S6: 1 transaksi + 1 transfer masuk', s6.json?.inserted?.transactions === 1 && s6.json?.inserted?.transfers === 1, JSON.stringify(s6.json?.inserted));
    }
    balance = await derivedBalance(token, walletId);
    check('S6: saldo akhir 6000 (5500+1000-500), tidak negatif', balance === 6000 && balance >= 0, `saldo=${balance}`);

    console.log(`\nPROBE BALANCE: saldo akhir dompet ${balance} (ekspektasi 6000)`);
  } finally {
    // ---- Cleanup: hapus akun demo lewat jalur aplikasi ----
    console.log('\n== Cleanup ==');
    const ok = await deleteDemoAccount(acct).catch((e) => { console.log(`  hapus akun gagal: ${e.message}`); return false; });
    check('cleanup: akun demo terhapus via delete-account', ok);
    if (ok) {
      const si = await req('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: acct.email, password: acct.password } });
      check('cleanup: sign-in sesudah hapus ditolak', si.status !== 200, `HTTP ${si.status}`);
    } else {
      console.log(`  AKUN YATIM — hapus manual: email ${acct.email} uid ${acct.userId}`);
    }
  }

  if (failures > 0) {
    console.log(`\nPROBE BALANCE: FAIL (${failures} cek gagal)`);
    process.exit(1);
  }
  console.log('\nPROBE BALANCE: PASS');
}

main().catch((e) => { console.error(`PROBE BALANCE: ERROR — ${e.message}`); process.exit(2); });
