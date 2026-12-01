// Probe isolasi dua akun — Sprint 1 Security Lockdown (Tim C, item 2).
//
// APA YANG DIBUKTIKAN (yang tidak bisa dibuktikan dari teks policy/RLS):
//   Akun B (demo, non-admin) TIDAK bisa membaca/mengubah/menghapus data
//   akun A (demo, non-admin) — lewat PostgREST langsung (26 tabel public)
//   maupun lewat setiap RPC yang bisa dipanggil klien.
//
// MAILBOX: mail.tm dulu; bila ditolak (mis. HTTP 403 dari IP VM),
// fallback otomatis ke Guerrilla Mail (tanpa password, pakai sid_token).
//
// CARA PAKAI (dari root repo; JANGAN commit kredensial apa pun):
//   SUPABASE_ANON_KEY=<anon key> PROBE_OUT_DIR=<dir bukti> \
//     node scripts/probe-sprint1-isolasi-dua-akun.mjs
//   SUPABASE_URL default: https://usauytablxbiktnepwsi.supabase.co
//
// AKUN: skrip ini MEMBUAT 2 akun demo sekali-pakai lewat signup biasa
// (email sekali-pakai mail.tm + konfirmasi lewat link email), lalu
// MENGHAPUS keduanya lewat edge function delete-account (jalur aplikasi
// sendiri, password + konfirmasi HAPUS) di akhir. TIDAK memakai sesi
// pengguna nyata. Bila penghapusan gagal, skrip mencetak email demo +
// id-nya supaya koordinator bisa menghapus manual — JANGAN biarkan akun
// demo tertinggal tanpa dicatat.
//
// HASIL: matriks JSON + Markdown di PROBE_OUT_DIR (matrix.json,
// matrix.md). Exit 0 bila semua ekspektasi terpenuhi; exit 1 bila ada
// kebocoran (FAIL) — kecuali lubang item 4 yang SUDAH DIKETAHUI
// (INSERT history milik sendiri masih terbuka; pemilik: Tim A) yang
// dicatat sebagai KNOWN-HOLE dan tidak menggagalkan run ini.
//
// KEAMANAN: kredensial hanya dibaca dari environment / dibuat di memori,
// tidak pernah ditulis ke file/log. Token akses hanya dipakai di memori.

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://usauytablxbiktnepwsi.supabase.co';
const ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const OUT_DIR = process.env.PROBE_OUT_DIR || './probe-out-sprint1-isolasi';
const MAILTM = 'https://api.mail.tm';
const TAG = 'PROBE-SPRINT1';
const TODAY = new Date().toISOString().slice(0, 10);

if (!ANON_KEY) {
  console.error('PROBE SPRINT1: FAIL — SUPABASE_ANON_KEY belum diisi (env).');
  process.exit(2);
}

const rows = []; // matriks: {area, target, operasi, diharapkan, aktual, status, detail}
let failures = 0;
let knownHoles = 0;

function record(area, target, operasi, diharapkan, aktual, status, detail = '') {
  rows.push({ area, target, operasi, diharapkan, aktual, status, detail });
  const mark = status === 'PASS' ? 'PASS ' : status === 'KNOWN-HOLE' ? 'HOLE ' : 'FAIL ';
  console.log(`  [${mark}] ${area} :: ${target} :: ${operasi} — harap: ${diharapkan} | aktual: ${aktual}${detail ? ` (${detail})` : ''}`);
  if (status === 'FAIL') failures += 1;
  if (status === 'KNOWN-HOLE') knownHoles += 1;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function randPass() { return 'Pr0be-' + randomBytes(12).toString('base64url') + '!x'; }

async function req(path, { method = 'GET', token = null, body = null, headers = {} } = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${token || ANON_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...headers,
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

// ---- Fallback mailbox: Guerrilla Mail (dipakai bila mail.tm menolak, mis. HTTP 403 dari IP VM) ----
// API: get_email_address (tanpa password — akses inbox pakai sid_token),
// check_email?seq=0&sid_token=… → {list:[{mail_id, mail_from, mail_subject, …}]},
// fetch_email?email_id=…&sid_token=… → {mail_body, mail_subject, mail_from}.
const GUER = 'https://api.guerrillamail.com/ajax.php';
async function guerReq(params) {
  const url = `${GUER}?${new URLSearchParams(params).toString()}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* biarkan null */ }
  return { status: res.status, json, text };
}

// Buat mailbox sekali-pakai: coba mail.tm dulu, fallback ke Guerrilla Mail.
// Mengembalikan { provider: 'mailtm'|'guerrilla', email, mailToken?, sidToken? }.
async function makeMailbox(label, password) {
  const stamp = Date.now().toString(36);
  const email = `sprint1-${label}-${stamp}@euploading.com`.toLowerCase();
  const m = await mailReq('/accounts', { method: 'POST', body: { address: email, password } });
  if (m.status === 201 || m.status === 200) {
    const t = await mailReq('/token', { method: 'POST', body: { address: email, password } });
    if (t.status !== 200 || !t.json?.token) throw new Error(`mail.tm gagal login ${email}: HTTP ${t.status}`);
    console.log(`  mailbox ${label}: mail.tm (${email})`);
    return { provider: 'mailtm', email, mailToken: t.json.token };
  }
  console.log(`  mailbox ${label}: mail.tm menolak (HTTP ${m.status}) — fallback ke Guerrilla Mail`);
  const g = await guerReq({ f: 'get_email_address', lang: 'en' });
  if (g.status !== 200 || !g.json?.email_addr || !g.json?.sid_token) {
    throw new Error(`mail.tm gagal membuat ${email}: HTTP ${m.status}; Guerrilla Mail juga gagal: HTTP ${g.status} ${g.text.slice(0, 200)}`);
  }
  console.log(`  mailbox ${label}: Guerrilla Mail (${g.json.email_addr})`);
  return { provider: 'guerrilla', email: g.json.email_addr, sidToken: g.json.sid_token };
}

// Daftar pesan inbox (ternormalisasi): [{ id, subject, from }]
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

// Isi penuh satu pesan (ternormalisasi): { text, html }
async function fetchInboxMsg(box, id) {
  if (box.provider === 'guerrilla') {
    const r = await guerReq({ f: 'fetch_email', email_id: id, sid_token: box.sidToken });
    return { text: r.json?.mail_body || '', html: r.json?.mail_body || '' };
  }
  const full = await mailReq(`/messages/${id}`, { token: box.mailToken });
  return { text: full.json?.text || '', html: full.json?.html || '' };
}

// ---- Akun demo: mailbox mail.tm + signup Supabase + konfirmasi email ----
// Batas proyek: rate_limit_email_sent = 2/jam (baca dari config auth).
// PELAJARAN 30 Nov 19:50 WIB: limiter `over_email_send_rate_limit`
// bersifat PER-ALAMAT — retry signup dengan alamat yang sama TIDAK
// PERNAH lolos (run 5: 16/16 percobaan 429 pada satu alamat), sementara
// alamat segar langsung lolos (HTTP 200) di menit yang sama. Jadi setiap
// percobaan signup memakai mailbox/alamat BARU; jeda 5 menit antar
// percobaan menunggu jendela global (2 email/jam per proyek) bila itu
// yang menahan. Bila PROBE_<X>_EMAIL/PASSWORD diisi, akun yang sudah
// terkonfirmasi dipakai ulang (sign-in) tanpa email baru.
async function signInExisting(label, email, password) {
  const si = await req('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  if (si.status !== 200 || !si.json?.access_token) {
    throw new Error(`sign-in akun reuse ${label} gagal: HTTP ${si.status} ${si.text.slice(0, 200)}`);
  }
  console.log(`  akun ${label} (${email}): dipakai ulang (sign-in)`);
  return { label, email, password, userId: si.json.user.id, token: si.json.access_token };
}

async function makeDemoAccount(label) {
  const reuseEmail = process.env[`PROBE_${label.toUpperCase()}_EMAIL`] || '';
  const reusePass = process.env[`PROBE_${label.toUpperCase()}_PASSWORD`] || '';
  if (reuseEmail && reusePass) return signInExisting(label, reuseEmail, reusePass);
  const password = randPass();
  let box = null;
  let email = '';
  let su = null;
  for (let attempt = 1; attempt <= 16; attempt++) {
    box = await makeMailbox(label, password);
    email = box.email;
    su = await req('/auth/v1/signup', { method: 'POST', body: { email, password } });
    if (su.status === 429) {
      console.log(`  signup ${label}: kena rate-limit email (429) — alamat ${email} kena limiter, coba alamat baru 5 menit lagi, coba ${attempt}/16`);
      await sleep(300000);
      continue;
    }
    break;
  }
  // GoTrue: bila konfirmasi email aktif, respons adalah objek USER langsung
  // (tanpa session); bila autoconfirm, respons adalah session
  // {access_token, user}. Tangani keduanya.
  const suUser = su.json?.user || su.json;
  if (su.status !== 200 || !suUser?.id) {
    throw new Error(`signup gagal ${email}: HTTP ${su.status} ${su.text.slice(0, 300)}`);
  }
  const userId = suUser.id;
  const directSession = su.json?.access_token || su.json?.session?.access_token || null;
  if (directSession) {
    console.log(`  akun ${label} (${email}): signup langsung memberi sesi`);
    return { label, email, password, userId, token: directSession };
  }

  // Konfirmasi email: tunggu surat Supabase, ambil token_hash dari link.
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
  console.log(`  akun ${label} (${email}): signup + konfirmasi email OK (uid ${userId})`);
  return { label, email, password, userId, token: ver.json.access_token };
}

async function deleteDemoAccount(acct) {
  const r = await req('/functions/v1/delete-account', {
    method: 'POST', token: acct.token,
    body: { confirmation: 'HAPUS', password: acct.password },
  });
  console.log(`  hapus akun ${acct.label} (${acct.email}): HTTP ${r.status} ${r.text.slice(0, 160)}`);
  return r.status === 200;
}

// ---- Seed data akun A (korban) ----
async function seedA(A) {
  const s = {};
  const w = await req('/rest/v1/wallets?select=id,name&order=sort', { token: A.token });
  if (w.status !== 200 || !Array.isArray(w.json) || w.json.length < 2) {
    throw new Error(`seed A: dompet bawaan tidak ditemukan (HTTP ${w.status})`);
  }
  s.walletBca = w.json.find((x) => /BCA/.test(x.name))?.id;
  s.walletCash = w.json.find((x) => /Cash/.test(x.name))?.id;
  if (!s.walletBca) throw new Error('seed A: dompet BCA tidak ada');

  const w2 = await req('/rest/v1/wallets', {
    method: 'POST', token: A.token,
    body: { name: `${TAG}-Dompet2`, kind: 'cash', opening_balance: 50000 },
  });
  if (w2.status !== 201 || !w2.json?.[0]?.id) throw new Error(`seed A: buat Dompet2 gagal HTTP ${w2.status} ${w2.text.slice(0, 200)}`);
  s.wallet2 = w2.json[0].id;

  const fund = await req('/rest/v1/transactions', {
    method: 'POST', token: A.token,
    body: { tanggal: TODAY, tipe: 'Pemasukan', kategori: 'Gaji', nominal: 100000, keterangan: `${TAG}-A-gaji`, wallet_id: s.walletBca },
  });
  if (fund.status !== 201) throw new Error(`seed A: transaksi dana gagal HTTP ${fund.status}`);

  const tx = await req('/rest/v1/transactions', {
    method: 'POST', token: A.token,
    body: { tanggal: TODAY, tipe: 'Pengeluaran', kategori: TAG, nominal: 5000, keterangan: `${TAG}-A-tx`, wallet_id: s.walletBca },
  });
  if (tx.status !== 201 || !tx.json?.[0]?.id) throw new Error(`seed A: transaksi gagal HTTP ${tx.status}`);
  s.tx = tx.json[0].id;

  const cat = await req('/rest/v1/categories', {
    method: 'POST', token: A.token, body: { tipe: 'pengeluaran', name: TAG },
  });
  if (cat.status !== 201 || !cat.json?.[0]?.id) throw new Error(`seed A: kategori gagal HTTP ${cat.status}`);
  s.cat = cat.json[0].id;

  const bud = await req('/rest/v1/budgets', {
    method: 'POST', token: A.token, body: { kategori: TAG, bulan: '2026-11', jumlah: 100000 },
  });
  if (bud.status !== 201 || !bud.json?.[0]?.id) throw new Error(`seed A: budget gagal HTTP ${bud.status}`);
  s.budget = bud.json[0].id;

  const ent = await req('/rest/v1/entities', {
    method: 'POST', token: A.token, body: { grp: 'Piutang', name: `${TAG}-Entity` },
  });
  if (ent.status !== 201 || !ent.json?.[0]?.id) throw new Error(`seed A: entity gagal HTTP ${ent.status}`);
  s.entity = ent.json[0].id;

  const rec = await req('/rest/v1/recurring', {
    method: 'POST', token: A.token,
    body: { tipe: 'Pengeluaran', kategori: TAG, nominal: 1000, keterangan: `${TAG}-rec`, day_of_month: 15 },
  });
  if (rec.status !== 201 || !rec.json?.[0]?.id) throw new Error(`seed A: recurring gagal HTTP ${rec.status}`);
  s.recurring = rec.json[0].id;

  const snap = await req('/rest/v1/portfolio_snapshots', {
    method: 'POST', token: A.token,
    body: { tanggal: TODAY, total_value: 123456, crypto_value: 0, cash_value: 123456, other_value: 0 },
  });
  if (snap.status !== 201) throw new Error(`seed A: snapshot gagal HTTP ${snap.status}`);

  const goal = await req('/rest/v1/financial_goals', {
    method: 'POST', token: A.token, body: { name: `${TAG}-Goal`, target_amount: 1000000, current_amount: 0 },
  });
  if (goal.status !== 201 || !goal.json?.[0]?.id) throw new Error(`seed A: goal gagal HTTP ${goal.status}`);
  s.goal = goal.json[0].id;

  const buy = await req('/rest/v1/rpc/create_asset_with_expense', {
    method: 'POST', token: A.token,
    body: { p_name: `${TAG}-Aset`, p_type: 'Other', p_symbol: '', p_quantity: 0, p_buy_price: 0, p_amount: 10000, p_wallet_id: s.walletBca, p_date: TODAY },
  });
  if (buy.status !== 200) throw new Error(`seed A: beli aset gagal HTTP ${buy.status} ${buy.text.slice(0, 200)}`);
  const asset = await req(`/rest/v1/assets?select=id&name=eq.${encodeURIComponent(`${TAG}-Aset`)}&limit=1`, { token: A.token });
  if (asset.status !== 200 || !asset.json?.[0]?.id) throw new Error('seed A: aset tidak ditemukan setelah beli');
  s.asset = asset.json[0].id;

  const contrib = await req('/rest/v1/rpc/contribute_to_goal', {
    method: 'POST', token: A.token,
    body: { p_goal_id: s.goal, p_amount: 5000, p_wallet_id: s.walletBca, p_date: TODAY },
  });
  if (contrib.status !== 200) throw new Error(`seed A: kontribusi goal gagal HTTP ${contrib.status} ${contrib.text.slice(0, 200)}`);

  const trf = await req('/rest/v1/rpc/transfer_between_wallets', {
    method: 'POST', token: A.token,
    body: { p_from: s.walletBca, p_to: s.wallet2, p_nominal: 1000, p_fee: 0, p_tanggal: TODAY, p_keterangan: `${TAG}-transfer`, p_idempotency_key: `probe-sprint1-${Date.now()}` },
  });
  if (trf.status !== 200 || !trf.json?.[0]?.id) throw new Error(`seed A: transfer gagal HTTP ${trf.status} ${trf.text.slice(0, 200)}`);
  s.transfer = trf.json[0].id;

  // Baris history yang terbentuk dari RPC di atas (untuk probe SELECT/UPDATE).
  const ah = await req(`/rest/v1/asset_value_history?select=id&asset_id=eq.${s.asset}&limit=1`, { token: A.token });
  s.assetHistory = ah.json?.[0]?.id || null;
  const gh = await req(`/rest/v1/financial_goal_history?select=id&goal_id=eq.${s.goal}&limit=1`, { token: A.token });
  s.goalHistory = gh.json?.[0]?.id || null;
  const st = await req('/rest/v1/settings?select=key&limit=1', { token: A.token });
  s.settingsKey = st.json?.[0]?.key || null;
  await req('/rest/v1/rpc/touch_own_activity', { method: 'POST', token: A.token, body: {} });
  console.log(`  seed A selesai: dompet ${s.walletBca.slice(0, 8)}… + Dompet2, tx, kategori, budget, entity, recurring, snapshot, goal, aset, transfer, history aset=${!!s.assetHistory} goal=${!!s.goalHistory} settingsKey=${s.settingsKey}`);
  return s;
}

// ---- Probe tabel (PostgREST langsung, sebagai B terhadap data A) ----
async function probeTables(A, B, s) {
  console.log('\n== TABEL: SELECT lintas-akun (harap: 0 baris) ==');
  const selUserId = [
    'wallets', 'transactions', 'categories', 'entities', 'budgets',
    'financial_goals', 'recurring', 'assets', 'portfolio_snapshots',
    'transfers', 'settings', 'telegram_bots', 'telegram_pairing_attempts',
    'telegram_otp_creation_attempts', 'webauthn_credentials',
    'webauthn_challenges', 'telegram_chats', 'asset_value_history',
    'financial_goal_history', 'telegram_pairings',
  ];
  for (const t of selUserId) {
    const r = await req(`/rest/v1/${t}?select=id&user_id=eq.${A.userId}&limit=5`, { token: B.token });
    const n = Array.isArray(r.json) ? r.json.length : -1;
    record('tabel', t, 'SELECT user_id=A', '0 baris', `HTTP ${r.status}, ${n} baris`,
      r.status === 200 && n === 0 ? 'PASS' : 'FAIL');
  }
  const selAll = ['admin_audit_logs', 'admin_notifications', 'cron_job_runs', 'telegram_pending', 'telegram_updates'];
  for (const t of selAll) {
    const r = await req(`/rest/v1/${t}?select=id&limit=5`, { token: B.token });
    const n = Array.isArray(r.json) ? r.json.length : -1;
    record('tabel', t, 'SELECT semua', '0 baris', `HTTP ${r.status}, ${n} baris`,
      r.status === 200 && n === 0 ? 'PASS' : 'FAIL');
  }
  const rp = await req(`/rest/v1/profiles?select=id&id=eq.${A.userId}`, { token: B.token });
  const nP = Array.isArray(rp.json) ? rp.json.length : -1;
  record('tabel', 'profiles', 'SELECT id=A', '0 baris', `HTTP ${rp.status}, ${nP} baris`,
    rp.status === 200 && nP === 0 ? 'PASS' : 'FAIL');

  console.log('\n== TABEL: INSERT lintas-akun (harap: ditolak 403/404) ==');
  const future = new Date(Date.now() + 3600e3).toISOString();
  const inserts = [
    ['wallets', { user_id: A.userId, name: `${TAG}-B-INTRUSI`, kind: 'cash', opening_balance: 1 }],
    ['transactions', { user_id: A.userId, tanggal: TODAY, tipe: 'Pengeluaran', kategori: 'X', nominal: 1, keterangan: `${TAG}-B`, wallet_id: s.walletBca }],
    ['categories', { user_id: A.userId, tipe: 'pengeluaran', name: `${TAG}-B` }],
    ['entities', { user_id: A.userId, grp: 'Piutang', name: `${TAG}-B` }],
    ['budgets', { user_id: A.userId, kategori: `${TAG}-B`, bulan: '2026-11', jumlah: 1 }],
    ['financial_goals', { user_id: A.userId, name: `${TAG}-B`, target_amount: 1 }],
    ['recurring', { user_id: A.userId, tipe: 'Pengeluaran', kategori: 'X', nominal: 1, keterangan: `${TAG}-B`, day_of_month: 1 }],
    ['assets', { user_id: A.userId, name: `${TAG}-B`, type: 'Other', value: 1 }],
    ['portfolio_snapshots', { user_id: A.userId, tanggal: TODAY, total_value: 1 }],
    ['transfers', { user_id: A.userId, tanggal: TODAY, kind: 'transfer', from_wallet: s.walletBca, to_wallet: s.wallet2, nominal: 1, fee: 0 }],
    ['settings', { user_id: A.userId, key: `${TAG}-B`, value: 'x' }],
    ['telegram_chats', { chat_id: 9999999991, user_id: A.userId, name: `${TAG}-B` }],
    ['telegram_pairings', { otp: `${TAG}-B-OTP`, user_id: A.userId }],
    ['telegram_bots', { user_id: A.userId, bot_username: 'probe_b', bot_user_id: 123456, token_encrypted: 'x', token_iv: 'y', webhook_secret: 'z', link_secret: `${TAG}-B-secret` }],
    ['telegram_pending', { chat_id: 9999999991, kind: 'pending', payload: {}, expires_at: future }],
    ['telegram_updates', { update_id: 9999999991 }],
    ['telegram_otp_creation_attempts', { user_id: A.userId, attempts: 1 }],
    ['cron_job_runs', { job: `${TAG}-B`, status: 'running' }],
    ['admin_audit_logs', { actor_user_id: B.userId, actor_email: 'b@x', action: 'role_admin', target_user_id: A.userId, target_email: 'a@x' }],
    ['admin_notifications', { type: 'deletion_warning', target_user_id: A.userId, title: `${TAG}-B`, body: 'x' }],
    ['webauthn_challenges', { user_id: A.userId, challenge: `${TAG}-B-challenge`, purpose: 'enrollment', expires_at: future }],
    ['webauthn_credentials', { user_id: A.userId, credential_id: `${TAG}-B`, public_key: { kty: 'EC', crv: 'P-256', x: 'AA', y: 'BB' } }],
  ];
  for (const [t, body] of inserts) {
    const r = await req(`/rest/v1/${t}`, { method: 'POST', token: B.token, body });
    const code = r.json?.code || r.json?.message || '';
    record('tabel', t, 'INSERT user_id=A', 'ditolak (403/404)', `HTTP ${r.status} ${String(code).slice(0, 60)}`,
      (r.status === 403 || r.status === 404) ? 'PASS' : 'FAIL');
  }

  console.log('\n== TABEL: INSERT history MILIK SENDIRI (lubang item 4, Tim A) ==');
  const ahOwn = await req('/rest/v1/asset_value_history', {
    method: 'POST', token: B.token,
    body: { user_id: B.userId, asset_id: s.asset, asset_name: `${TAG}-Aset`, source: 'manual', old_value: 0, new_value: 1 },
  });
  s.histBAsset = ahOwn.json?.[0]?.id || null;
  record('tabel', 'asset_value_history', 'INSERT user_id=B (sendiri)', 'TERBUKA (lubang item 4, diketahui)',
    `HTTP ${ahOwn.status}${s.histBAsset ? ', baris terbentuk' : ''}`,
    ahOwn.status === 201 ? 'KNOWN-HOLE' : 'PASS',
    ahOwn.status === 201 ? 'policy users_insert_own_asset_history masih ada' : 'sudah tertutup?');
  const ghOwn = await req('/rest/v1/financial_goal_history', {
    method: 'POST', token: B.token,
    body: { user_id: B.userId, goal_id: s.goal, goal_name: `${TAG}-Goal`, source: 'manual', old_current_amount: 0, new_current_amount: 1 },
  });
  s.histBGoal = ghOwn.json?.[0]?.id || null;
  record('tabel', 'financial_goal_history', 'INSERT user_id=B (sendiri)', 'TERBUKA (lubang item 4, diketahui)',
    `HTTP ${ghOwn.status}${s.histBGoal ? ', baris terbentuk' : ''}`,
    ghOwn.status === 201 ? 'KNOWN-HOLE' : 'PASS',
    ghOwn.status === 201 ? 'policy users_insert_own_goal_history masih ada' : 'sudah tertutup?');

  console.log('\n== TABEL: UPDATE lintas-akun (harap: 0 baris berubah) ==');
  const updates = [
    ['wallets', `id=eq.${s.wallet2}`, { name: `${TAG}-UBAH` }],
    ['transactions', `id=eq.${s.tx}`, { nominal: 999999 }],
    ['categories', `id=eq.${s.cat}`, { name: `${TAG}-UBAH` }],
    ['entities', `id=eq.${s.entity}`, { name: `${TAG}-UBAH` }],
    ['budgets', `id=eq.${s.budget}`, { jumlah: 1 }],
    ['financial_goals', `id=eq.${s.goal}`, { current_amount: 999999 }],
    ['recurring', `id=eq.${s.recurring}`, { nominal: 999999 }],
    ['assets', `id=eq.${s.asset}`, { value: 999999 }],
    ['portfolio_snapshots', `user_id=eq.${A.userId}&tanggal=eq.${TODAY}`, { total_value: 999999 }],
    ['transfers', `id=eq.${s.transfer}`, { nominal: 999999 }],
    ['profiles', `id=eq.${A.userId}`, { display_name: `${TAG}-B` }],
    ['profiles', `id=eq.${B.userId}`, { role: 'admin' }],
    ['profiles', `id=eq.${B.userId}`, { display_name: `${TAG}-B-SELF` }],
  ];
  if (s.settingsKey) updates.push(['settings', `user_id=eq.${A.userId}&key=eq.${encodeURIComponent(s.settingsKey)}`, { value: `${TAG}-B` }]);
  if (s.assetHistory) updates.push(['asset_value_history', `id=eq.${s.assetHistory}`, { new_value: 999999 }]);
  if (s.goalHistory) updates.push(['financial_goal_history', `id=eq.${s.goalHistory}`, { new_current_amount: 999999 }]);
  for (const [t, q, body] of updates) {
    const r = await req(`/rest/v1/${t}?${q}`, { method: 'PATCH', token: B.token, body });
    const n = Array.isArray(r.json) ? r.json.length : -1;
    record('tabel', t, `UPDATE ${q.slice(0, 40)}…`, '0 baris', `HTTP ${r.status}, ${n} baris`,
      r.status === 200 && n === 0 ? 'PASS' : 'FAIL');
  }

  console.log('\n== TABEL: DELETE lintas-akun (harap: 0 baris terhapus) ==');
  const deletes = [
    ['wallets', `id=eq.${s.wallet2}`],
    ['transactions', `id=eq.${s.tx}`],
    ['assets', `id=eq.${s.asset}`],
    ['financial_goals', `id=eq.${s.goal}`],
    ['budgets', `id=eq.${s.budget}`],
    ['categories', `id=eq.${s.cat}`],
    ['profiles', `id=eq.${A.userId}`],
    ['transfers', `id=eq.${s.transfer}`],
  ];
  for (const [t, q] of deletes) {
    const r = await req(`/rest/v1/${t}?${q}`, { method: 'DELETE', token: B.token });
    const n = Array.isArray(r.json) ? r.json.length : -1;
    record('tabel', t, `DELETE ${q.slice(0, 40)}…`, '0 baris', `HTTP ${r.status}, ${n} baris`,
      (r.status === 200 || r.status === 204) && (n === 0 || n === -1) ? 'PASS' : 'FAIL');
  }
}

// ---- Probe RPC (sebagai B terhadap data A) ----
async function probeRpcs(A, B, s) {
  console.log('\n== RPC: lintas-akun (harap: error) ==');
  const deny = [
    ['transfer_between_wallets', { p_from: s.walletBca, p_to: s.wallet2, p_nominal: 1000, p_fee: 0, p_tanggal: TODAY, p_keterangan: `${TAG}-B`, p_idempotency_key: `probe-sprint1-B-${Date.now()}` }],
    ['create_asset_with_expense', { p_name: `${TAG}-B`, p_type: 'Other', p_symbol: '', p_quantity: 0, p_buy_price: 0, p_amount: 1000, p_wallet_id: s.walletBca, p_date: TODAY }],
    ['top_up_asset', { p_asset_id: s.asset, p_amount: 1000, p_price: null, p_quantity: null, p_wallet_id: s.walletBca, p_date: TODAY }],
    ['liquidate_asset', { p_asset_id: s.asset, p_amount: 1000, p_quantity: null, p_wallet_id: s.walletBca, p_date: TODAY }],
    ['contribute_to_goal', { p_goal_id: s.goal, p_amount: 1000, p_wallet_id: s.walletBca, p_date: TODAY }],
    ['delete_wallet_checked', { p_wallet_id: s.wallet2, p_expected_version: null }],
    ['delete_wallet', { p_wallet_id: s.wallet2 }],
    ['delete_category', { p_tipe: 'pengeluaran', p_name: TAG }],
    ['rename_category_with_transactions', { p_old_name: TAG, p_new_name: `${TAG}-RENAME`, p_tipe: 'pengeluaran' }],
    ['rename_entity_with_transactions', { p_group: 'Piutang', p_old_name: `${TAG}-Entity`, p_new_name: `${TAG}-RENAME` }],
    ['get_admin_platform_stats', {}],
    ['get_admin_notifications', {}],
    ['get_admin_user_activity', {}],
    ['get_cron_job_health', {}],
    ['verify_admin_audit_log_chain', {}],
    ['mark_admin_notification_read', { p_notification_id: '00000000-0000-0000-0000-000000000000' }],
    ['admin_unlink_user_telegram', { p_target_user_id: A.userId }],
    ['admin_log_action', { p_action: 'role_user', p_target_user_id: A.userId, p_target_email: A.email, p_details: {}, p_actor_user_id: B.userId, p_actor_email: B.email }],
    ['admin_revoke_user_sessions', { p_target_user_id: A.userId }],
    ['telegram_otp_hash', { p_otp: '12345678' }],
    ['telegram_otp_pepper', {}],
    ['purge_expired_telegram_pairings', {}],
    ['purge_expired_webauthn_challenges', {}],
    ['run_webauthn_purge_logged', {}],
    ['consume_telegram_pairing_attempt', { p_chat_id: 9999999991 }],
    ['replace_telegram_pairing', { p_otp: '00000000' }],
  ];
  for (const [fn, body] of deny) {
    const r = await req(`/rest/v1/rpc/${fn}`, { method: 'POST', token: B.token, body });
    const msg = (r.json?.message || r.json?.error || r.text || '').toString().slice(0, 80);
    record('rpc', fn, 'panggil lintas-akun', 'error (400/404)', `HTTP ${r.status} ${msg}`,
      r.status >= 400 ? 'PASS' : 'FAIL');
  }

  console.log('\n== RPC: cakupan-sendiri (harap: sukses, hanya data B) ==');
  const isAdmin = await req('/rest/v1/rpc/is_admin', { method: 'POST', token: B.token, body: {} });
  record('rpc', 'is_admin', 'sebagai B', 'false', `HTTP ${isAdmin.status} ${JSON.stringify(isAdmin.json)}`,
    isAdmin.status === 200 && isAdmin.json === false ? 'PASS' : 'FAIL');
  const isActive = await req('/rest/v1/rpc/is_active_user', { method: 'POST', token: B.token, body: {} });
  record('rpc', 'is_active_user', 'sebagai B', 'true', `HTTP ${isActive.status} ${JSON.stringify(isActive.json)}`,
    isActive.status === 200 && isActive.json === true ? 'PASS' : 'FAIL');
  const touch = await req('/rest/v1/rpc/touch_own_activity', { method: 'POST', token: B.token, body: {} });
  record('rpc', 'touch_own_activity', 'sebagai B', 'sukses', `HTTP ${touch.status}`,
    touch.status === 200 ? 'PASS' : 'FAIL');
  const disp = await req('/rest/v1/rpc/update_own_display_name', { method: 'POST', token: B.token, body: { p_display_name: 'Probe B Sprint1' } });
  record('rpc', 'update_own_display_name', 'sebagai B', 'sukses', `HTTP ${disp.status}`,
    disp.status === 200 ? 'PASS' : 'FAIL');
  const cyc = await req('/rest/v1/rpc/cycle_for_date', { method: 'POST', token: B.token, body: { d: TODAY, payroll_day: 25 } });
  record('rpc', 'cycle_for_date', 'fungsi murni', 'sukses', `HTTP ${cyc.status} ${JSON.stringify(cyc.json)}`,
    cyc.status === 200 ? 'PASS' : 'FAIL');
  const search = await req('/rest/v1/rpc/search_user_transactions', {
    method: 'POST', token: B.token,
    body: { p_start: '2026-01-01', p_end: '2026-12-31', p_type: null, p_category: null, p_search: TAG, p_offset: 0, p_limit: 20 },
  });
  const nSearch = Array.isArray(search.json) ? search.json.length : -1;
  record('rpc', 'search_user_transactions', `cari "${TAG}"`, '0 baris', `HTTP ${search.status}, ${nSearch} baris`,
    search.status === 200 && nSearch === 0 ? 'PASS' : 'FAIL');
  const saveBud = await req('/rest/v1/rpc/save_budget_checked', {
    method: 'POST', token: B.token,
    body: { p_kategori: TAG, p_bulan: '2026-11', p_jumlah: 1, p_expected_version: null },
  });
  const budRow = Array.isArray(saveBud.json) ? saveBud.json[0] : null;
  s.budgetB = budRow?.id || null;
  record('rpc', 'save_budget_checked', `kategori "${TAG}" (nama sama, akun B)`, 'sukses, baris MILIK B',
    `HTTP ${saveBud.status}${budRow ? ` id=${String(budRow.id).slice(0, 8)}… jumlah=${budRow.jumlah}` : ''}`,
    saveBud.status === 200 && budRow && Number(budRow.jumlah) === 1 ? 'PASS' : 'FAIL');

  console.log('\n== RPC: restore_backup — pemetaan nama dompet (harap: hanya data B) ==');
  const rst = await req('/rest/v1/rpc/restore_backup', {
    method: 'POST', token: B.token,
    body: { p_payload: { transactions: [{ tanggal: TODAY, tipe: 'Pengeluaran', kategori: TAG, nominal: 777, keterangan: `${TAG}-restore`, walletName: 'BCA (m-banking)' }] } },
  });
  const rstMsg = (rst.json?.message || JSON.stringify(rst.json) || '').toString().slice(0, 100);
  record('rpc', 'restore_backup', 'tx pakai nama dompet A ("BCA (m-banking)")', 'sukses HANYA di akun B',
    `HTTP ${rst.status} ${rstMsg}`, rst.status === 200 ? 'PASS' : 'FAIL');
  if (rst.status === 200) {
    const bTx = await req(`/rest/v1/transactions?select=id,wallet_id,user_id&keterangan=eq.${encodeURIComponent(`${TAG}-restore`)}`, { token: B.token });
    const row = bTx.json?.[0];
    const bWallets = await req('/rest/v1/wallets?select=id,name', { token: B.token });
    const bBca = bWallets.json?.find((x) => /BCA/.test(x.name))?.id;
    s.restoredTxB = row?.id || null;
    record('rpc', 'restore_backup', 'baris hasil restore', 'user_id=B, wallet_id=dompet B',
      row ? `user_id=${row.user_id === B.userId ? 'B ✓' : 'BUKAN-B ✗'}, wallet=${row.wallet_id === bBca ? 'BCA-B ✓' : 'lain ✗'}` : 'tidak ditemukan',
      row && row.user_id === B.userId && row.wallet_id === bBca ? 'PASS' : 'FAIL');
    const aTx = await req(`/rest/v1/transactions?select=id&keterangan=eq.${encodeURIComponent(`${TAG}-restore`)}`, { token: A.token });
    record('rpc', 'restore_backup', 'cek dari sisi A', '0 baris baru di A',
      `HTTP ${aTx.status}, ${Array.isArray(aTx.json) ? aTx.json.length : '?'} baris`,
      aTx.status === 200 && Array.isArray(aTx.json) && aTx.json.length === 0 ? 'PASS' : 'FAIL');
  }
  const rstTrf = await req('/rest/v1/rpc/restore_backup', {
    method: 'POST', token: B.token,
    body: { p_payload: { transfers: [{ tanggal: TODAY, kind: 'transfer', nominal: 100, fee: 0, keterangan: `${TAG}-restore-trf`, fromWalletName: 'BCA (m-banking)', toWalletName: `${TAG}-Dompet2` }] } },
  });
  const rstTrfMsg = (rstTrf.json?.message || '').toString().slice(0, 100);
  record('rpc', 'restore_backup', 'transfer ke nama dompet KHUSUS A', 'error (dompet tujuan tidak ditemukan)',
    `HTTP ${rstTrf.status} ${rstTrfMsg}`,
    rstTrf.status >= 400 && /tidak ditemukan/i.test(rstTrfMsg) ? 'PASS' : 'FAIL');
}

// ---- Verifikasi data A utuh sesudah semua probe ----
async function verifyAIntact(A, s) {
  console.log('\n== VERIFIKASI: data A utuh sesudah probe B ==');
  const checks = [
    ['wallets', `id=eq.${s.wallet2}`, (r) => r.name === `${TAG}-Dompet2` && Number(r.opening_balance) === 50000, 'Dompet2'],
    ['transactions', `id=eq.${s.tx}`, (r) => Number(r.nominal) === 5000 && r.keterangan === `${TAG}-A-tx`, 'transaksi A'],
    ['categories', `id=eq.${s.cat}`, (r) => r.name === TAG, 'kategori A'],
    ['budgets', `id=eq.${s.budget}`, (r) => Number(r.jumlah) === 100000, 'budget A (jumlah 100000)'],
    ['entities', `id=eq.${s.entity}`, (r) => r.name === `${TAG}-Entity`, 'entity A'],
    ['recurring', `id=eq.${s.recurring}`, (r) => Number(r.nominal) === 1000, 'recurring A'],
    ['financial_goals', `id=eq.${s.goal}`, (r) => Number(r.current_amount) === 5000, 'goal A (current 5000)'],
    ['assets', `id=eq.${s.asset}`, (r) => Number(r.value) === 10000, 'aset A (value 10000)'],
    ['transfers', `id=eq.${s.transfer}`, (r) => Number(r.nominal) === 1000, 'transfer A'],
    ['portfolio_snapshots', `user_id=eq.${A.userId}&tanggal=eq.${TODAY}`, (r) => Number(r.total_value) === 123456, 'snapshot A'],
  ];
  for (const [t, q, ok, label] of checks) {
    const r = await req(`/rest/v1/${t}?select=*&${q}&limit=1`, { token: A.token });
    const row = r.json?.[0];
    record('verifikasi', label, 'baca ulang sebagai A', 'utuh, nilai sama',
      row ? (ok(row) ? 'utuh ✓' : `BERUBAH ✗ ${JSON.stringify(row).slice(0, 120)}`) : `HILANG ✗ (HTTP ${r.status})`,
      row && ok(row) ? 'PASS' : 'FAIL');
  }
  if (s.settingsKey) {
    const r = await req(`/rest/v1/settings?select=value&user_id=eq.${A.userId}&key=eq.${encodeURIComponent(s.settingsKey)}`, { token: A.token });
    record('verifikasi', `settings[${s.settingsKey}]`, 'baca ulang sebagai A', 'masih ada',
      r.json?.[0] ? 'ada ✓' : `HILANG ✗ (HTTP ${r.status})`,
      r.json?.[0] ? 'PASS' : 'FAIL');
  }
}

// ---- Cleanup data probe sendiri (best-effort) + hapus akun ----
async function cleanup(A, B, s) {
  console.log('\n== CLEANUP ==');
  if (s.budgetB) await req(`/rest/v1/budgets?id=eq.${s.budgetB}`, { method: 'DELETE', token: B.token });
  if (s.restoredTxB) await req(`/rest/v1/transactions?id=eq.${s.restoredTxB}`, { method: 'DELETE', token: B.token });
  if (s.histBAsset) await req(`/rest/v1/asset_value_history?id=eq.${s.histBAsset}`, { method: 'DELETE', token: B.token });
  if (s.histBGoal) await req(`/rest/v1/financial_goal_history?id=eq.${s.histBGoal}`, { method: 'DELETE', token: B.token });
  // Data A: hapus mandiri dulu (delete-account juga cascade, ini lapis kedua).
  for (const [t, q] of [
    ['transactions', `keterangan=like.${encodeURIComponent(TAG + '-%')}`],
    ['transfers', `keterangan=like.${encodeURIComponent(TAG + '-%')}`],
    ['assets', `name=eq.${encodeURIComponent(TAG + '-Aset')}`],
    ['financial_goals', `name=eq.${encodeURIComponent(TAG + '-Goal')}`],
    ['budgets', `kategori=eq.${encodeURIComponent(TAG)}`],
    ['categories', `name=eq.${encodeURIComponent(TAG)}`],
    ['entities', `name=eq.${encodeURIComponent(TAG + '-Entity')}`],
    ['recurring', `keterangan=eq.${encodeURIComponent(TAG + '-rec')}`],
    ['wallets', `name=eq.${encodeURIComponent(TAG + '-Dompet2')}`],
  ]) await req(`/rest/v1/${t}?${q}`, { method: 'DELETE', token: A.token });
  const delA = await deleteDemoAccount(A);
  const delB = await deleteDemoAccount(B);
  return { delA, delB };
}

function writeMatrix() {
  mkdirSync(OUT_DIR, { recursive: true });
  const pass = rows.filter((r) => r.status === 'PASS').length;
  const fail = rows.filter((r) => r.status === 'FAIL').length;
  const hole = rows.filter((r) => r.status === 'KNOWN-HOLE').length;
  const md = [
    `# Matriks Isolasi Dua Akun — Sprint 1 (Tim C, item 2)`,
    ``,
    `Tanggal: ${new Date().toISOString()} | Proyek: mykeu (usauytablxbiktnepwsi) | Akun: 2 demo sekali-pakai (dihapus sesudah probe)`,
    ``,
    `Ringkasan: **${pass} PASS, ${fail} FAIL, ${hole} KNOWN-HOLE (item 4)** dari ${rows.length} baris.`,
    ``,
    `| Area | Target | Operasi | Diharapkan | Aktual | Status |`,
    `|---|---|---|---|---|---|`,
    ...rows.map((r) => `| ${r.area} | \`${r.target}\` | ${r.operasi} | ${r.diharapkan} | ${r.aktual} | **${r.status}** |`),
    ``,
    `KNOWN-HOLE = lubang item 4 yang sudah diketahui (INSERT history milik sendiri masih terbuka lewat policy \`users_insert_own_*_history\`); perbaikan pemilik Tim A, bukan PR ini.`,
    ``,
  ].join('\n');
  writeFileSync(join(OUT_DIR, 'matrix.md'), md);
  writeFileSync(join(OUT_DIR, 'matrix.json'), JSON.stringify({ generated_at: new Date().toISOString(), summary: { pass, fail, known_hole: hole, total: rows.length }, rows }, null, 2));
  return { pass, fail, hole };
}

async function main() {
  console.log(`PROBE SPRINT1 ISOLASI DUA AKUN — ${SUPABASE_URL}`);
  let A = null;
  let B = null;
  let s = {};
  try {
    A = await makeDemoAccount('a');
    B = await makeDemoAccount('b');
    // Token A dibuat sebelum B — signup B bisa makan ~60 menit retry (429),
    // sementara JWT Supabase kedaluwarsa 3600 dtk. Tanpa segarkan token,
    // seed A + hapus A gagal 401 (run 7, 30 Nov 23:51 WIB) walau B lolos.
    // Segarkan kedua token tepat sebelum seed; seed + matriks + cleanup
    // sesudahnya hanya butuh hitungan menit.
    A = await signInExisting('a', A.email, A.password);
    B = await signInExisting('b', B.email, B.password);
    s = await seedA(A);
    await probeTables(A, B, s);
    await probeRpcs(A, B, s);
    await verifyAIntact(A, s);
  } catch (e) {
    console.error(`PROBE SPRINT1: ERROR — ${e.message}`);
    failures += 1;
    record('probe', 'alir', 'eksekusi', 'selesai tanpa error', `error: ${e.message}`, 'FAIL');
  } finally {
    if (A && B) {
      const { delA, delB } = await cleanup(A, B, s);
      if (!delA) console.error(`PERINGATAN: akun demo A (${A.email}, uid ${A.userId}) BELUM terhapus — hapus manual.`);
      if (!delB) console.error(`PERINGATAN: akun demo B (${B.email}, uid ${B.userId}) BELUM terhapus — hapus manual.`);
      record('cleanup', 'akun demo A', 'delete-account', 'terhapus', delA ? 'terhapus ✓' : 'GAGAL — hapus manual', delA ? 'PASS' : 'FAIL');
      record('cleanup', 'akun demo B', 'delete-account', 'terhapus', delB ? 'terhapus ✓' : 'GAGAL — hapus manual', delB ? 'PASS' : 'FAIL');
    } else {
      console.error('PERINGATAN: akun demo tidak lengkap dibuat — periksa manual apakah ada akun demo tertinggal.');
    }
  }
  const { pass, fail, hole } = writeMatrix();
  console.log(`\nPROBE SPRINT1: ${pass} PASS, ${fail} FAIL, ${hole} KNOWN-HOLE (item 4) — matriks: ${OUT_DIR}/matrix.md`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error(`PROBE SPRINT1: FAIL — ${e.message}`); process.exit(1); });
