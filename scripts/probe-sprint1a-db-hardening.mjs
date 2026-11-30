// Probe demo Sprint 1 Tim A (DB hardening, item 3/4/5/7/8).
// Migrasi: supabase/migrations/20261130120000_sprint1_db_hardening.sql
//
// SATU akun demo sekali-pakai (jalur signup aplikasi + konfirmasi
// email, seperti probe Tim C) — TIDAK PERNAH sesi pengguna nyata.
// Yang dibuktikan, sebagai demo non-admin:
//   1. handle_new_user: profil terbuat dengan role 'user' meski
//      grant PUBLIC handle_new_user() sudah dicabut (trigger tetap jalan).
//   2. Item 4: keempat RPC penulis history TETAP JALAN sebagai
//      SECURITY DEFINER (beli, top-up, alokasi goal, cair) dan
//      masing-masing menulis 1 baris history.
//   3. Item 4: INSERT LANGSUNG via PostgREST ke asset_value_history /
//      financial_goal_history DITOLAK (403) — lubang tertutup.
//   4. SELECT history sendiri tetap bisa (policy SELECT dipertahankan).
//   5. Akun demo dihapus lewat edge function delete-account (jalur
//      aplikasi); tidak ada baris demo tersisa.
// Item 7 (serialisasi) + item 8/5 (validasi actor) dibuktikan terpisah
// via SQL (skrip /tmp/sprint1a-conc-*.sql + /tmp/sprint1a-actor-checks.sql)
// karena keduanya butuh klaim service_role — tidak bisa dari JWT demo.
//
// Jalan:
//   SUPABASE_ANON_KEY=<anon key> node scripts/probe-sprint1a-db-hardening.mjs
//   (anon key dari web/config.js — kunci publik klien, sama seperti di app)
//   PROBE_SPRINT1A_EMAIL / PROBE_SPRINT1A_PASSWORD: pakai ulang akun
//   demo yang sudah terkonfirmasi (tanpa email baru — hemat kuota
//   rate_limit_email_sent 2/jam).
// Keluar 0 bila semua cek LULUS, 1 bila ada yang GAGAL. Akun demo
// selalu dihapus di akhir (best-effort), walau ada cek yang gagal.
//
// Pola mailbox + signup disalin dari Tim C
// (scripts/probe-sprint1-isolasi-dua-akun.mjs): mail.tm dulu,
// fallback Guerrilla Mail bila mail.tm menolak (HTTP 403 dari IP VM).

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://usauytablxbiktnepwsi.supabase.co';
// Anon key adalah kunci PUBLIK klien (sama seperti yang dikirim di
// web/config.js ke semua pengunjung aplikasi) — dibaca dari file
// itu bila tidak diisi lewat env, supaya tidak perlu ditempel di
// mana pun.
function readAnonKeyFromConfig() {
  try {
    const cfg = fs.readFileSync(new URL('../web/config.js', import.meta.url), 'utf8');
    const m = cfg.match(/SUPABASE_ANON_KEY:\s*'([^']+)'/);
    return m ? m[1] : '';
  } catch { return ''; }
}
const ANON_KEY = process.env.SUPABASE_ANON_KEY || readAnonKeyFromConfig();
const TAG = `sprint1a-${Date.now().toString(36)}`;
const TODAY = new Date().toISOString().slice(0, 10);

if (!ANON_KEY) {
  console.error('PROBE SPRINT1A: FAIL — SUPABASE_ANON_KEY belum diisi (env). Ambil dari web/config.js.');
  process.exit(1);
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`  [${ok ? 'LULUS' : 'GAGAL'}] ${name}${detail ? ` — ${detail}` : ''}`);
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
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* bukan JSON */ }
  return { status: res.status, json, text };
}

// ---- Mailbox sekali-pakai (mail.tm -> Guerrilla Mail) ----
const MAILTM = 'https://api.mail.tm';
const GUER = 'https://api.guerrillamail.com/ajax.php';
async function mailReq(path, { method = 'GET', token = null, body = null } = {}) {
  const res = await fetch(`${MAILTM}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* abaikan */ }
  return { status: res.status, json, text };
}
async function guerReq(params) {
  const res = await fetch(`${GUER}?${new URLSearchParams(params)}`);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* abaikan */ }
  return { status: res.status, json, text };
}
async function makeMailbox(label, password) {
  const local = `${label}-${randomBytes(4).toString('hex')}`;
  const m = await mailReq('/accounts', { method: 'POST', body: { address: `${local}@mail.tm`, password } });
  if (m.status === 201) {
    const t = await mailReq('/token', { method: 'POST', body: { address: `${local}@mail.tm`, password } });
    if (t.status === 200 && t.json?.token) {
      console.log(`  mailbox ${label}: mail.tm (${local}@mail.tm)`);
      return { provider: 'mailtm', email: `${local}@mail.tm`, mailToken: t.json.token };
    }
  }
  console.log(`  mailbox ${label}: mail.tm menolak (HTTP ${m.status}) — fallback ke Guerrilla Mail`);
  const g = await guerReq({ f: 'get_email_address' });
  if (g.status !== 200 || !g.json?.email_addr) throw new Error(`mail.tm + Guerrilla Mail gagal: HTTP ${g.status}`);
  console.log(`  mailbox ${label}: Guerrilla Mail (${g.json.email_addr})`);
  return { provider: 'guerrilla', email: g.json.email_addr, sidToken: g.json.sid_token };
}
async function listInbox(box) {
  if (box.provider === 'guerrilla') {
    const r = await guerReq({ f: 'check_email', sid_token: box.sidToken, seq: 0 });
    return (r.json?.list || []).map((x) => ({ id: x.mail_id, subject: x.mail_subject, from: x.mail_from }));
  }
  const r = await mailReq('/messages', { token: box.mailToken });
  return (r.json?.['hydra:member'] || []).map((x) => ({ id: x.id, subject: x.subject, from: x.from?.address || '' }));
}
async function fetchInboxMsg(box, id) {
  if (box.provider === 'guerrilla') {
    const r = await guerReq({ f: 'fetch_email', sid_token: box.sidToken, email_id: id });
    return { text: r.json?.mail_body || '', html: r.json?.mail_body || '' };
  }
  const r = await mailReq(`/messages/${id}`, { token: box.mailToken });
  return { text: r.json?.text || '', html: r.json?.html?.join('\n') || '' };
}

// ---- Akun demo ----
async function signInExisting(email, password) {
  const si = await req('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  if (si.status !== 200 || !si.json?.access_token) throw new Error(`sign-in reuse gagal: HTTP ${si.status}`);
  return { email, password, userId: si.json.user.id, token: si.json.access_token };
}
async function makeDemoAccount() {
  const reuseEmail = process.env.PROBE_SPRINT1A_EMAIL || '';
  const reusePass = process.env.PROBE_SPRINT1A_PASSWORD || '';
  if (reuseEmail && reusePass) {
    const a = await signInExisting(reuseEmail, reusePass);
    console.log(`  akun demo dipakai ulang (sign-in): ${reuseEmail}`);
    return a;
  }
  const password = randPass();
  // PELAJARAN 30 Nov 19:50 WIB: limiter Supabase `over_email_send_rate_limit`
  // bersifat PER-ALAMAT — retry signup dengan alamat yang sama TIDAK PERNAH
  // lolos (16/16 percobaan 429 pada satu alamat), sementara alamat segar
  // langsung lolos (HTTP 200) di menit yang sama. Jadi setiap percobaan
  // memakai mailbox/alamat BARU; jeda 5 menit antar percobaan menunggu
  // jendela global (2 email/jam per proyek) bila itu yang menahan.
  let box = null;
  let email = '';
  let su = null;
  for (let attempt = 1; attempt <= 16; attempt++) {
    box = await makeMailbox('sprint1a', password);
    email = box.email;
    su = await req('/auth/v1/signup', { method: 'POST', body: { email, password } });
    if (su.status === 429) {
      console.log(`  signup: kena rate-limit email (429) — alamat ${email} kena limiter, coba alamat baru 5 menit lagi, coba ${attempt}/16`);
      await sleep(300000);
      continue;
    }
    break;
  }
  const suUser = su.json?.user || su.json;
  if (su.status !== 200 || !suUser?.id) throw new Error(`signup gagal ${email}: HTTP ${su.status} ${su.text.slice(0, 300)}`);
  const userId = suUser.id;
  const directSession = su.json?.access_token || su.json?.session?.access_token || null;
  if (directSession) {
    console.log(`  akun demo (${email}): signup langsung memberi sesi (uid ${userId})`);
    return { email, password, userId, token: directSession };
  }
  let tokenHash = null;
  for (let i = 0; i < 36; i++) {
    await sleep(5000);
    const msgs = await listInbox(box);
    for (const msg of msgs) {
      if (!/supabase|confirm/i.test(`${msg.subject || ''} ${msg.from || ''}`)) continue;
      const full = await fetchInboxMsg(box, msg.id);
      const m2 = `${full.text || ''}\n${full.html || ''}`.match(/\/auth\/v1\/verify\?token=([^&\s"'<>]+)/);
      if (m2) { tokenHash = decodeURIComponent(m2[1]); break; }
    }
    if (tokenHash) break;
  }
  if (!tokenHash) throw new Error(`email konfirmasi tidak tiba untuk ${email} (uid ${userId}) — hapus manual: delete from auth.users where id = '${userId}';`);
  const ver = await req('/auth/v1/verify', { method: 'POST', body: { token_hash: tokenHash, type: 'signup' } });
  if (ver.status !== 200 || !ver.json?.access_token) throw new Error(`verify gagal: HTTP ${ver.status} ${ver.text.slice(0, 300)}`);
  console.log(`  akun demo (${email}): signup + konfirmasi OK (uid ${userId})`);
  return { email, password, userId, token: ver.json.access_token };
}
async function deleteDemoAccount(acct) {
  const r = await req('/functions/v1/delete-account', {
    method: 'POST', token: acct.token, body: { confirmation: 'HAPUS', password: acct.password },
  });
  console.log(`  hapus akun demo (${acct.email}): HTTP ${r.status} ${r.text.slice(0, 160)}`);
  return r.status === 200;
}

async function main() {
  console.log('== PROBE SPRINT1A — DB hardening (item 3/4/5) ==');
  let acct = null;
  try {
    acct = await makeDemoAccount();

    // 1. Profil demo terbuat dengan role 'user' (trigger handle_new_user
    //    jalan meski grant PUBLIC dicabut).
    const prof = await req(`/rest/v1/profiles?select=id,role,status&id=eq.${acct.userId}`, { token: acct.token });
    const role = prof.json?.[0]?.role;
    check('1. profil demo role=user (trigger handle_new_user jalan)', prof.status === 200 && role === 'user', `role=${role}`);

    // Dompet + dana untuk RPC aset/goal.
    const wallets = await req('/rest/v1/wallets?select=id,name&order=sort', { token: acct.token });
    const walletBca = wallets.json?.find((x) => /BCA/.test(x.name))?.id;
    if (!walletBca) throw new Error(`dompet bawaan tidak ditemukan (HTTP ${wallets.status})`);
    const fund = await req('/rest/v1/transactions', {
      method: 'POST', token: acct.token,
      body: { tanggal: TODAY, tipe: 'Pemasukan', kategori: 'Gaji', nominal: 500000, keterangan: `${TAG}-dana`, wallet_id: walletBca },
    });
    check('seed: dana Rp500.000 ke dompet BCA', fund.status === 201, `HTTP ${fund.status}`);

    // 2a. Beli aset (Other, Rp100.000) -> RPC jalan + history 'purchase'.
    const buy = await req('/rest/v1/rpc/create_asset_with_expense', {
      method: 'POST', token: acct.token,
      body: { p_name: `${TAG}-Aset`, p_type: 'Other', p_symbol: '', p_quantity: 0, p_buy_price: 0, p_amount: 100000, p_wallet_id: walletBca, p_date: TODAY },
    });
    check('2a. create_asset_with_expense jalan (SECURITY DEFINER)', buy.status === 200, `HTTP ${buy.status} ${buy.text.slice(0, 120)}`);
    const assetQ = await req(`/rest/v1/assets?select=id&name=eq.${encodeURIComponent(`${TAG}-Aset`)}&limit=1`, { token: acct.token });
    const assetId = assetQ.json?.[0]?.id;
    const histBuy = await req(`/rest/v1/asset_value_history?select=id,source&asset_id=eq.${assetId}&source=eq.purchase`, { token: acct.token });
    check('2a. history purchase tercatat', Array.isArray(histBuy.json) && histBuy.json.length === 1, `baris=${histBuy.json?.length}`);

    // 2b. Top-up Rp50.000 -> RPC jalan + history 'top_up'.
    // top_up_asset RETURNS VOID (migrasi Tim B) sehingga PostgREST menjawab
    // 204, bukan 200 — 204 di sini SUKSES, bukan gagal (dibuktikan cek
    // history di bawah: baris top_up tercatat).
    const topup = await req('/rest/v1/rpc/top_up_asset', {
      method: 'POST', token: acct.token,
      body: { p_asset_id: assetId, p_amount: 50000, p_price: null, p_quantity: null, p_wallet_id: walletBca, p_date: TODAY },
    });
    check('2b. top_up_asset jalan', topup.status === 200 || topup.status === 204, `HTTP ${topup.status} ${topup.text.slice(0, 120)}`);
    const histTop = await req(`/rest/v1/asset_value_history?select=id,source&asset_id=eq.${assetId}&source=eq.top_up`, { token: acct.token });
    check('2b. history top_up tercatat', Array.isArray(histTop.json) && histTop.json.length === 1, `baris=${histTop.json?.length}`);

    // 2c. Goal + alokasi Rp25.000 -> RPC jalan + history 'goal'.
    const goal = await req('/rest/v1/financial_goals', {
      method: 'POST', token: acct.token, body: { name: `${TAG}-Goal`, target_amount: 1000000, current_amount: 0 },
    });
    const goalId = goal.json?.[0]?.id;
    check('seed: goal dibuat', goal.status === 201 && !!goalId, `HTTP ${goal.status}`);
    const contrib = await req('/rest/v1/rpc/contribute_to_goal', {
      method: 'POST', token: acct.token,
      body: { p_goal_id: goalId, p_amount: 25000, p_wallet_id: walletBca, p_date: TODAY },
    });
    check('2c. contribute_to_goal jalan', contrib.status === 200, `HTTP ${contrib.status} ${contrib.text.slice(0, 120)}`);
    const histGoal = await req(`/rest/v1/financial_goal_history?select=id,source&goal_id=eq.${goalId}&source=eq.goal`, { token: acct.token });
    check('2c. history goal tercatat', Array.isArray(histGoal.json) && histGoal.json.length === 1, `baris=${histGoal.json?.length}`);

    // 2d. Cairkan Rp30.000 -> RPC jalan + history 'liquidate'.
    const liq = await req('/rest/v1/rpc/liquidate_asset', {
      method: 'POST', token: acct.token,
      body: { p_asset_id: assetId, p_amount: 30000, p_quantity: null, p_wallet_id: walletBca, p_date: TODAY },
    });
    check('2d. liquidate_asset jalan', liq.status === 200, `HTTP ${liq.status} ${liq.text.slice(0, 120)}`);
    const histLiq = await req(`/rest/v1/asset_value_history?select=id,source&asset_id=eq.${assetId}&source=eq.liquidate`, { token: acct.token });
    check('2d. history liquidate tercatat', Array.isArray(histLiq.json) && histLiq.json.length === 1, `baris=${histLiq.json?.length}`);

    // 3. INSERT LANGSUNG via PostgREST harus DITOLAK (403).
    const directAsset = await req('/rest/v1/asset_value_history', {
      method: 'POST', token: acct.token,
      body: { user_id: acct.userId, asset_id: assetId, asset_name: `${TAG}-PALSU`, source: 'purchase', new_quantity: 999, new_value: 999999999 },
    });
    check('3a. INSERT langsung asset_value_history DITOLAK', directAsset.status === 403, `HTTP ${directAsset.status}`);
    const directGoal = await req('/rest/v1/financial_goal_history', {
      method: 'POST', token: acct.token,
      body: { user_id: acct.userId, goal_id: goalId, goal_name: `${TAG}-PALSU`, source: 'goal', new_current_amount: 999999999 },
    });
    check('3b. INSERT langsung financial_goal_history DITOLAK', directGoal.status === 403, `HTTP ${directGoal.status}`);

    // 4. SELECT history sendiri tetap bisa.
    const readHist = await req(`/rest/v1/asset_value_history?select=id&asset_id=eq.${assetId}`, { token: acct.token });
    check('4. SELECT history sendiri tetap bisa', readHist.status === 200 && readHist.json?.length === 3, `baris=${readHist.json?.length} (purchase+top_up+liquidate)`);

    // 5. Hapus akun demo lewat jalur aplikasi.
    const deleted = await deleteDemoAccount(acct);
    check('5. akun demo terhapus via delete-account', deleted);
    acct = null; // sudah terhapus
  } catch (e) {
    console.error(`PROBE SPRINT1A: ERROR — ${e.message}`);
    checks.push({ name: 'probe-selesai-tanpa-error', ok: false, detail: e.message });
  } finally {
    if (acct) {
      try { await deleteDemoAccount(acct); } catch { /* best-effort */ }
    }
  }
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n== RINGKASAN: ${checks.length - failed.length}/${checks.length} LULUS ==`);
  if (failed.length) {
    console.log('YANG GAGAL:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
  process.exit(0);
}

main();
