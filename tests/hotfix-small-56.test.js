const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { parseTransactionCsv } = require('../web/transaction-import.js');

const coreTs = fs.readFileSync('supabase/functions/telegram-bot/core.ts', 'utf8');
const jobsTs = fs.readFileSync('supabase/functions/telegram-bot/jobs.ts', 'utf8');
const botIndexTs = fs.readFileSync('supabase/functions/telegram-bot/index.ts', 'utf8');
const setupTs = fs.readFileSync('supabase/functions/telegram-setup/index.ts', 'utf8');
const adminOpsTs = fs.readFileSync('supabase/functions/admin-user-ops/index.ts', 'utf8');
const importJs = fs.readFileSync('web/transaction-import.js', 'utf8');

/* ============================================================
   Hotfix kecil 5 — kolom `deskripsi` sebagai alias keterangan
   ============================================================ */

const WALLETS = [{ id: 'w-cash', name: 'Cash' }];

test('hf56/5: CSV dengan kolom deskripsi saja -> keterangan terisi', () => {
  const csv = [
    'tanggal,tipe,kategori,nominal,deskripsi,dompet',
    '2026-11-20,Pengeluaran,Makan,25000,Makan siang warteg,Cash',
    '2026-11-21,Pemasukan,Gaji,5000000,Gaji November,Cash'
  ].join('\n');
  const res = parseTransactionCsv(csv, [], WALLETS);
  assert.equal(res.invalidCount, 0);
  assert.equal(res.valid.length, 2);
  assert.equal(res.valid[0].keterangan, 'Makan siang warteg');
  assert.equal(res.valid[1].keterangan, 'Gaji November');
});

test('hf56/5: keterangan menang bila kedua kolom ada; deskripsi tidak menimpa', () => {
  const csv = [
    'tanggal,tipe,kategori,nominal,keterangan,deskripsi,dompet',
    '2026-11-20,Pengeluaran,Makan,25000,Kopi susu,Deskripsi lain yang harus kalah,Cash'
  ].join('\n');
  const res = parseTransactionCsv(csv, [], WALLETS);
  assert.equal(res.valid.length, 1);
  assert.equal(res.valid[0].keterangan, 'Kopi susu');
});

test('hf56/5: tanpa keterangan dan tanpa deskripsi -> keterangan kosong, impor tetap valid', () => {
  const csv = [
    'tanggal,tipe,kategori,nominal,dompet',
    '2026-11-20,Pengeluaran,Makan,25000,Cash'
  ].join('\n');
  const res = parseTransactionCsv(csv, [], WALLETS);
  assert.equal(res.valid.length, 1);
  assert.equal(res.valid[0].keterangan, '');
});

test('hf56/5: header Deskripsi kapital + mutasi bank memakai deskripsi', () => {
  const csv = [
    'Tanggal,Deskripsi,Mutasi,DB/CR,Dompet',
    '17/11/2026,"QRIS WARUNG KOPI","25000.00",DB,Cash'
  ].join('\n');
  const res = parseTransactionCsv(csv, [], WALLETS);
  assert.equal(res.valid.length, 1);
  assert.equal(res.valid[0].keterangan, 'QRIS WARUNG KOPI');
  assert.equal(res.valid[0].tipe, 'Pengeluaran');
});

test('hf56/5: prioritas alias terkunci — deskripsi tepat sesudah keterangan', () => {
  assert.match(
    importJs,
    /descCol: pick\(\['keterangan', 'deskripsi', 'catatan', 'description', 'uraian', 'berita'\]\)/,
    'deskripsi harus jadi alias pertama sesudah keterangan (keterangan menang, deskripsi mengalahkan catatan/description)'
  );
});

/* ============================================================
   Hotfix kecil 6 — clearBotTokenCache dipanggil saat disconnect
   (dan saat token diganti), lewat job internal telegram-bot
   ============================================================ */

// Temuan arsitektur yang dikunci tes ini: tokenCache hidup di memori
// isolate telegram-bot (core.ts). telegram-setup / admin-user-ops adalah
// edge function TERPISAH (isolate berbeda, tanpa memori bersama) —
// keduanya TIDAK BISA memanggil clearBotTokenCache() secara langsung.
// Satu-satunya jalur yang benar: job internal 'clear_bot_token_cache'
// via HTTP ke telegram-bot, diautentikasi x-cron-secret (pola yang sama
// dengan job cron di schedule.sql). Tes-tes di bawah mengunci jalur itu
// ujung-ke-ujung di level sumber, karena fungsi Deno tidak bisa
// dijalankan oleh node --test (lihat batasan di akhir file).

test('hf56/6: cache token + clearBotTokenCache ada di core.ts (telegram-bot)', () => {
  assert.match(coreTs, /const TOKEN_CACHE_TTL_MS = 60_000;/);
  assert.match(coreTs, /const tokenCache = new Map<string, \{ token: string; exp: number \}>/);
  assert.match(coreTs, /export function clearBotTokenCache\(uid\?: string\)/);
  assert.match(coreTs, /tokenCache\.set\(uid, \{ token, exp: Date\.now\(\) \+ TOKEN_CACHE_TTL_MS \}\)/);
});

test('hf56/6: telegram-bot menerima job clear_bot_token_cache (cron-secret saja)', () => {
  assert.ok(jobsTs.includes("clearBotTokenCache"), 'jobs.ts harus mengimpor clearBotTokenCache dari core.ts');
  const branch = jobsTs.slice(jobsTs.indexOf("if (job === 'clear_bot_token_cache')"));
  assert.ok(branch.startsWith("if (job === 'clear_bot_token_cache')"), 'cabang job harus ada di handleJob');
  // Hanya pemanggil server-dengan-secret: tanpa x-cron-secret -> 403.
  // Cabang ini HARUS berdiri sebelum jalur fallback JWT pengguna.
  const branchHead = branch.slice(0, branch.indexOf("let uid: string | null = null;"));
  assert.ok(branchHead.includes("if (!cron) return json(req, { error: 'forbidden' }, 403);"),
    'job ini tidak boleh punya jalur JWT pengguna');
  assert.ok(branchHead.includes('clearBotTokenCache(targetUid);'),
    'job harus memanggil clearBotTokenCache dengan user_id dari body');
  assert.ok(branchHead.includes("if (!targetUid) return json(req, { error: 'user_id wajib diisi' }, 400);"),
    'user_id kosong harus ditolak 400, bukan membersihkan seluruh cache secara diam-diam');
  assert.ok(!branchHead.includes('logJobRun'), 'invalidasi bukan job cron: tidak boleh menulis log cron_job_runs');
});

test('hf56/6: webhook telegram-bot meneruskan body ke handleJob (user_id sampai)', () => {
  assert.ok(botIndexTs.includes('handleJob(req, update.job, update)'),
    'index.ts harus meneruskan body ter-parse supaya user_id sampai ke handleJob');
});

test('hf56/6: telegram-setup mengirim invalidasi ke telegram-bot (pola cron)', () => {
  assert.ok(setupTs.includes("async function invalidateBotTokenCache(uid: string)"),
    'helper invalidasi harus ada di telegram-setup');
  const helper = setupTs.slice(setupTs.indexOf('async function invalidateBotTokenCache'));
  assert.ok(helper.includes("job: 'clear_bot_token_cache'"), 'helper memanggil job clear_bot_token_cache');
  assert.ok(helper.includes("'x-cron-secret': cronSecret"), 'helper diautentikasi x-cron-secret (pola schedule.sql)');
  assert.ok(helper.includes('`${sbUrl}/functions/v1/telegram-bot`'), 'helper memanggil fungsi telegram-bot');
  assert.ok(helper.includes('AbortSignal.timeout(5000)'), 'panggilan internal harus bertimeout');
  assert.ok(helper.includes('if (!uid || !cronSecret) return;'),
    'tanpa CRON_SECRET panggilan dilewati diam-diam (best-effort, bukan gagal)');
});

test('hf56/6: disconnect_bot membersihkan cache SESUDAH baris bot dihapus', () => {
  const block = setupTs.slice(
    setupTs.indexOf("if (action === 'disconnect_bot')"),
    setupTs.indexOf("if (action === 'rotate_webhook')")
  );
  assert.ok(block.includes("await adminClient.from('telegram_bots').delete().eq('user_id', user.id);"),
    'disconnect harus menghapus baris bot');
  assert.ok(
    block.indexOf("await adminClient.from('telegram_bots').delete().eq('user_id', user.id);") <
    block.indexOf('await invalidateBotTokenCache(user.id);'),
    'invalidasi harus terjadi SESUDAH penghapusan baris bot (bukan sebelumnya)'
  );
});

test('hf56/6: connect_bot membersihkan cache (jalur rotasi token)', () => {
  // connect_bot = satu-satunya jalur token bot diganti (upsert). Token
  // lama yang masih ter-cache = bot yang salah sampai TTL 60 dtk habis.
  const block = setupTs.slice(
    setupTs.indexOf("if (action === 'connect_bot')"),
    setupTs.indexOf("if (action === 'disconnect_bot')")
  );
  assert.ok(block.includes('await invalidateBotTokenCache(user.id);'),
    'connect_bot sukses harus menginvalidasi cache (token lama tidak boleh dipakai lagi)');
  assert.ok(
    block.indexOf('setBotWebhook(token, linkSecret, webhookSecret)') <
    block.indexOf('await invalidateBotTokenCache(user.id);'),
    'invalidasi hanya sesudah webhook baru terpasang (bukan pada jalur rollback gagal)'
  );
});

test('hf56/6: rotate_webhook TIDAK menginvalidasi (token tidak berubah)', () => {
  const block = setupTs.slice(setupTs.indexOf("if (action === 'rotate_webhook')"));
  assert.ok(!block.includes('invalidateBotTokenCache'),
    'rotate_webhook hanya mengganti webhook_secret/link_secret — token sama, cache tetap valid');
});

test('hf56/6: admin unlink_telegram juga menginvalidasi (jalur pemutusan ketiga)', () => {
  const block = adminOpsTs.slice(adminOpsTs.indexOf("if (action === 'unlink_telegram')"));
  assert.ok(block.includes("await adminClient.from('telegram_bots').delete().eq('user_id', userId);"),
    'unlink harus menghapus baris bot');
  assert.ok(block.includes('await invalidateBotTokenCache(supabaseUrl, userId);'),
    'unlink harus menginvalidasi cache — pengguna masih bisa connect bot BARU dalam 60 dtk');
  assert.ok(adminOpsTs.includes("async function invalidateBotTokenCache(supabaseUrl: string, uid: string)"),
    'helper invalidasi harus ada di admin-user-ops');
  assert.ok(adminOpsTs.includes("job: 'clear_bot_token_cache'"), 'helper unlink memakai job internal yang sama');
});

// BATASAN JUJUR (bukan klaim): tes-tes di atas adalah guard test level
// sumber — mereka membuktikan kabelnya tersambung (job ada, auth benar,
// pemanggil memanggil di titik yang benar), tetapi TIDAK menjalankan
// edge function Deno yang sesungguhnya. Yang belum terverifikasi dan
// membutuhkan deploy + uji live:
//   1. disconnect sungguhan -> instance telegram-bot benar-benar
//      membuang token lama (uji: connect bot A, kirim pesan, disconnect,
//      connect bot B, kirim pesan dalam 60 dtk -> harus dari bot B).
//   2. CRON_SECRET tersedia sebagai env di telegram-setup dan
//      admin-user-ops (secret proyek yang sama dengan telegram-bot).
//   3. delete-account TIDAK menginvalidasi dengan sengaja: akun
//      terhapus tidak bisa connect lagi (user_id tidak dipakai ulang),
//      jadi entri cache-nya kedaluwarsa tanpa pernah dipakai.
