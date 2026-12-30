// v3.40 — pelacak arisan di halaman Utang. Mengunci:
//  1. setting arisanGroups: validasi ketat (nama <= 60, iuran > 0,
//     2–50 anggota, jadwal bulanan/tanggal, putaran, <= 20 grup,
//     <= 32 KB), baca longgar, patch per grup;
//  2. API server baca-terkini-patch-tulis + demo;
//  3. helper murni: tanggal putaran (clamp akhir bulan), penerima
//     (giliran / kocok), putaran berjalan, ringkasan, id anggota stabil
//     saat daftar nama diubah;
//  4. tidak ada transaksi otomatis: render tidak menulis, transaksi
//     hanya lewat konfirmasi dengan pilihan dompet;
//  5. render aman (escape), modul lazy + proxy, i18n.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FP = require('../web/finance-pro.js');
const A = require('../web/ui-arisan.js');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

const MEMBERS = [{ id: 'm1', name: 'Budi' }, { id: 'm2', name: 'Siti' }, { id: 'm3', name: 'Saya' }, { id: 'm4', name: 'Rina' }];
const monthly = (extra) => Object.assign({
  name: 'Arisan RT 05', contribution: 200000, schedule: 'monthly', dayOfMonth: 31, startMonth: '2027-01', members: MEMBERS.slice()
}, extra || {});

test('v3.40 arisan: validasi ketat grup bulanan & per tanggal, putaran dinormalkan', () => {
  const ok = FP.normalizeArisanGroups({
    'ag-1': monthly({ meId: 'm3', rounds: { 2: { paidIds: ['m3', 'm1'] }, 1: { recipientId: 'm4', paidIds: [] } } })
  }, { strict: true });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(plain(ok.map['ag-1']), {
    name: 'Arisan RT 05', contribution: 200000, schedule: 'monthly', members: MEMBERS,
    dayOfMonth: 31, startMonth: '2027-01', meId: 'm3',
    rounds: { 1: { recipientId: 'm4' }, 2: { paidIds: ['m1', 'm3'] } }
  }, 'paidIds diurutkan ikut giliran, round kosong dibuang, kunci urut angka');
  const dates = FP.normalizeArisanGroups({
    g2: { name: '  Arisan   Kantor ', contribution: 100000, schedule: 'dates', dates: ['2027-01-05', '2027-02-09'], members: MEMBERS.slice(0, 2), meId: '' }
  }, { strict: true });
  assert.deepEqual(dates.errors, []);
  assert.equal(dates.map.g2.name, 'Arisan Kantor', 'spasi dirapikan');
  assert.equal(dates.map.g2.meId, undefined);
  assert.deepEqual(plain(dates.map.g2.dates), ['2027-01-05', '2027-02-09']);
});

test('v3.40 arisan: entri rusak DITOLAK dengan alasan (strict), dibuang saat baca longgar', () => {
  const cases = [
    [monthly({ name: '' }), /Nama grup/],
    [monthly({ name: 'x'.repeat(61) }), /Nama grup/],
    [monthly({ name: 'a\u0007b' }), /Nama grup/],
    [monthly({ contribution: 0 }), /Iuran/],
    [monthly({ contribution: '200000' }), /Iuran/],
    [monthly({ contribution: 10000000001 }), /Iuran/],
    [monthly({ members: MEMBERS.slice(0, 1) }), /2–50/],
    [monthly({ members: Array.from({ length: 51 }, (_, i) => ({ id: 'm' + i, name: 'A' + i })) }), /2–50/],
    [monthly({ members: [{ id: 'm1', name: 'A' }, { id: 'm1', name: 'B' }] }), /ganda/],
    [monthly({ members: [{ id: 'm 1', name: 'A' }, { id: 'm2', name: 'B' }] }), /ID anggota/],
    [monthly({ members: [{ id: 'm1', name: 'x'.repeat(61) }, { id: 'm2', name: 'B' }] }), /Nama anggota/],
    [monthly({ members: [{ id: 'm1', name: 'A', hp: '08' }, { id: 'm2', name: 'B' }] }), /anggota arisan tidak valid/],
    [monthly({ warna: 'merah' }), /tidak dikenal/],
    [monthly({ schedule: 'mingguan' }), /Jadwal/],
    [monthly({ dayOfMonth: 0 }), /Tanggal arisan bulanan/],
    [monthly({ dayOfMonth: 32 }), /Tanggal arisan bulanan/],
    [monthly({ dayOfMonth: '10' }), /Tanggal arisan bulanan/],
    [monthly({ startMonth: '2027-13' }), /Bulan mulai/],
    [{ name: 'A', contribution: 1, schedule: 'dates', dates: ['2027-01-01'], members: MEMBERS.slice(0, 2) }, /sama dengan jumlah anggota/],
    [{ name: 'A', contribution: 1, schedule: 'dates', dates: ['2027-02-01', '2027-01-01'], members: MEMBERS.slice(0, 2) }, /berurutan/],
    [{ name: 'A', contribution: 1, schedule: 'dates', dates: ['2027-02-30', '2027-03-01'], members: MEMBERS.slice(0, 2) }, /tidak valid/],
    [monthly({ meId: 'm9' }), /saya/],
    [monthly({ rounds: { 0: { paidIds: ['m1'] } } }), /Nomor putaran/],
    [monthly({ rounds: { 5: { paidIds: ['m1'] } } }), /Nomor putaran/],
    [monthly({ rounds: { 1: { recipientId: 'm9' } } }), /Penerima/],
    [monthly({ rounds: { 1: { paidIds: ['m1', 'm1'] } } }), /tanpa ganda/],
    [monthly({ rounds: { 1: { paidIds: ['m9'] } } }), /tanpa ganda/],
    [monthly({ rounds: { 1: { lunas: true } } }), /putaran arisan tidak valid/],
    [monthly({ rounds: [] }), /putaran arisan tidak valid/]
  ];
  for (const [group, re] of cases) {
    const res = FP.normalizeArisanGroups({ g: group }, { strict: true });
    assert.match(res.errors.join(' '), re, JSON.stringify(group).slice(0, 90));
    assert.equal(res.map.g, undefined);
  }
  assert.match(FP.normalizeArisanGroups({ 'bad id': monthly() }, { strict: true }).errors.join(' '), /ID grup/);
  const many = {};
  for (let i = 0; i < 21; i += 1) many['g' + i] = monthly();
  assert.match(FP.normalizeArisanGroups(many, { strict: true }).errors.join(' '), /maks 20/);
  const big = {};
  const longMembers = Array.from({ length: 50 }, (_, i) => ({ id: 'm' + i, name: ('Anggota ' + i + ' ').padEnd(60, 'x') }));
  for (let i = 0; i < 12; i += 1) big['g' + i] = monthly({ members: longMembers });
  assert.match(FP.normalizeArisanGroups(big, { strict: true }).errors.join(' '), /32 KB/);
  assert.equal(FP.ARISAN_MAX_BYTES, 32768);
  assert.equal(FP.ARISAN_MAX_NAME, 60);

  const lenient = FP.normalizeArisanGroups({ ok: monthly(), rusak: monthly({ contribution: -1 }), aneh: 'x' });
  assert.deepEqual(Object.keys(lenient.map), ['ok']);
  assert.deepEqual(lenient.errors, []);
  assert.deepEqual(plain(FP.normalizeArisanGroups(null).map), {});
  assert.deepEqual(plain(FP.normalizeArisanGroups([]).map), {});
});

test('v3.40 arisan: patch per grup (tambah/ganti/hapus/gabung) dan bentuk tidak valid', () => {
  const base = { a: FP.normalizeArisanGroups({ a: monthly() }).map.a };
  const add = FP.normalizeArisanPatch({ groupId: 'b', group: monthly({ name: 'Kantor' }) });
  assert.deepEqual(add.errors, []);
  const next = FP.applyArisanPatches(base, add.patches);
  assert.deepEqual(Object.keys(next).sort(), ['a', 'b']);
  assert.equal(next.b.name, 'Kantor');
  // Hapus/ganti grup yang sudah ada wajib membawa baseHash grup itu (F4).
  const hashA = FP.arisanGroupHash(next.a);
  assert.deepEqual(Object.keys(FP.applyArisanPatches(next, FP.normalizeArisanPatch({ groupId: 'a', group: null, baseHash: hashA }).patches)), ['b']);
  const batch = FP.normalizeArisanPatch({ patches: [{ groupId: 'a', group: null, baseHash: hashA }, { groupId: 'c', group: monthly() }] });
  assert.deepEqual(Object.keys(FP.applyArisanPatches(next, batch.patches)).sort(), ['b', 'c']);
  for (const bad of [null, [], { groupId: 'a' }, { group: null }, { groupId: 'a b', group: null },
    { groupId: 'a', group: monthly({ contribution: 0 }) }, { groupId: 'a', group: null, x: 1 }, { patches: [] },
    { groupId: 'a', group: null, baseHash: 'BUKAN hash' }, { groupId: 'a', group: null, round: { index: 1, addPaid: ['m1'] } },
    { groupId: 'a', round: { index: 1, addPaid: ['m1'] }, baseHash: 'abc' }, { groupId: 'a', round: { index: 0, addPaid: ['m1'] } },
    { groupId: 'a', round: { index: 1 } }, { groupId: 'a', round: { index: 1, addPaid: ['m1'], removePaid: ['m1'] } },
    { groupId: 'a', round: { index: 1, addPaid: ['m 1'] } }, { groupId: 'a', round: { index: 1, lunas: true } },
    { patches: new Array(71).fill({ groupId: 'a', group: null }) }]) {
    const res = FP.normalizeArisanPatch(bad);
    assert.ok(res.errors.length > 0, JSON.stringify(bad).slice(0, 60));
    assert.deepEqual(res.patches, []);
  }
});

function loadAdmin(server) {
  const writes = [];
  const values = server;
  const tokens = {};
  const fakeSb = {
    from(table) {

      assert.equal(table, 'settings');
      const filters = {};
      let write;
      const q = {
        select() { return q; },
        eq(k,v) { filters[k]=v; return q; },
        is(k,v) { return q.eq(k,v); },
        insert(row) { Object.assign(filters,row); write=row; return q; },
        update(row) { write=row; return q; },
        async maybeSingle() {
          assert.equal(filters.user_id,'owner');
          const key=filters.key;
          const token=tokens[key] || null;
          if (!write) return { data: values[key] === undefined ? null : {value:values[key],write_token:token} };
          if (write.key ? values[key] !== undefined : filters.write_token !== token) return { data:null };
          writes.push([key,write.value]);
          values[key]=write.value;
          tokens[key]='token-'+writes.length;
          return {data:{key}};
        }
      };
      return q;
    }
  };
  const sandbox = {
    __mkAuthUserId: "owner",
    console, FinancePro: FP,
    __mkSb: {
      sb: fakeSb, handlers: {}, fail: (e) => { if (e) throw e; }, fetchAll: async () => [],
      setSetting: async (key, value) => { writes.push([key, value]); server[key] = value; }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/supabase-admin.js'), sandbox);
  return { handlers: sandbox.__mkSb.handlers, writes, sandbox };
}

test('v3.40 arisan: api_saveArisanGroups membaca peta terkini lalu menulis patch satu grup', async () => {
  const server = { arisanGroups: JSON.stringify({ lama: monthly({ name: 'Lama' }) }) };
  const { handlers, writes } = loadAdmin(server);
  const res = await handlers.api_saveArisanGroups({ groupId: 'baru', group: monthly({ name: 'Baru', meId: 'm2' }) });
  assert.deepEqual(Object.keys(res.arisanGroups).sort(), ['baru', 'lama'], 'grup lain dari server tetap');
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], 'arisanGroups');
  await assert.rejects(handlers.api_saveArisanGroups({ groupId: 'x', group: monthly({ members: [] }) }), /2–50/);
  await assert.rejects(handlers.api_saveArisanGroups({ lama: monthly() }), /tidak valid/, 'peta utuh ditolak');
  assert.equal(writes.length, 1, 'patch tidak valid tidak menulis');
  const del = await handlers.api_saveArisanGroups({ groupId: 'lama', group: null, baseHash: FP.arisanGroupHash(res.arisanGroups.lama) });
  assert.deepEqual(Object.keys(del.arisanGroups), ['baru']);
  server.arisanGroups = '{rusak';
  const fresh = await handlers.api_saveArisanGroups({ groupId: 'z', group: monthly() });
  assert.deepEqual(Object.keys(fresh.arisanGroups), ['z'], 'JSON rusak = pemulihan (tidak bisa dari versi lebih baru)');

  const api = read('web/supabase-api.js');
  assert.match(api, /api_saveArisanGroups: \(patch\) => \{[\s\S]*?normalizeArisanPatch\(patch\)[\s\S]*?readSettingMapForWrite\(JSON\.stringify\(s\.arisanGroups \|\| \{\}\), fp\.normalizeArisanGroups\)[\s\S]*?applyArisanPatches\(current, patches\)[\s\S]*?s\.arisanGroups = clean;/);
  assert.match(api, /arisanGroups: s\.arisanGroups \|\| \{\},/);
  const coreSrc = read('web/supabase-core.js');
  assert.match(coreSrc, /arisanGroups: parseArisanGroupsSetting\(settings\.arisanGroups\),/);
  assert.match(read('web/ui-state.js'), /if \(has\('arisanGroups'\)\) root\.DB\.arisanGroups =/);
  assert.match(read('web/ui-shell.js'), /DB\.arisanGroups = data\.arisanGroups && typeof data\.arisanGroups === 'object'/);
});

test('v3.40 arisan: tanggal putaran, penerima, putaran berjalan, ringkasan', () => {
  const g = FP.normalizeArisanGroups({ g: monthly({ meId: 'm3' }) }).map.g;
  assert.equal(A.roundCount(g), 4);
  assert.deepEqual([1, 2, 3, 4].map((i) => A.roundDate(g, i)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'],
    'tanggal 31 di-clamp ke akhir bulan, kembali ke 31 bila ada');
  assert.equal(A.roundDate(g, 0), '');
  assert.equal(A.roundDate(g, 5), '');
  assert.equal(A.roundRecipient(g, 2).name, 'Siti', 'giliran = urutan anggota');
  const kocok = Object.assign({}, g, { rounds: { 2: { recipientId: 'm4' } } });
  assert.equal(A.roundRecipient(kocok, 2).name, 'Rina', 'penerima diganti (kocok)');
  assert.equal(A.currentRound(g), 1);
  const paidAll1 = A.withPaid(A.withPaid(A.withPaid(A.withPaid(g, 1, 'm1', true), 1, 'm2', true), 1, 'm3', true), 1, 'm4', true);
  assert.equal(A.currentRound(paidAll1), 2, 'putaran lunas dilewati');
  assert.equal(g.rounds, undefined, 'withPaid tidak mengubah grup asli');
  const s = A.groupSummary(A.withPaid(paidAll1, 2, 'm3', true), '2027-03-05');
  assert.equal(s.index, 2);
  assert.equal(s.date, '2027-02-28');
  assert.equal(s.late, true);
  assert.equal(s.paidCount, 1);
  assert.equal(s.mePaid, true);
  assert.equal(s.meIsRecipient, false);
  assert.equal(s.pot, 800000);
  const meTurn = A.groupSummary(Object.assign({}, paidAll1, { rounds: Object.assign({}, paidAll1.rounds, { 2: { recipientId: 'm3' } }) }), '2027-01-01');
  assert.equal(meTurn.meIsRecipient, true);
  let done = g;
  for (let i = 1; i <= 4; i += 1) MEMBERS.forEach((m) => { done = A.withPaid(done, i, m.id, true); });
  assert.equal(A.groupSummary(done, '2027-06-01').done, true);
  const unpaid = A.withPaid(A.withPaid(g, 1, 'm1', true), 1, 'm1', false);
  assert.equal(unpaid.rounds, undefined, 'batal centang mengosongkan putaran');
  const dated = FP.normalizeArisanGroups({ d: { name: 'D', contribution: 5, schedule: 'dates', dates: ['2027-01-05', '2027-03-09'], members: MEMBERS.slice(0, 2) } }).map.d;
  assert.equal(A.roundDate(dated, 2), '2027-03-09');
});

test('v3.40 arisan: form -> grup, id anggota stabil, putaran dipangkas saat anggota keluar', () => {
  const prev = FP.normalizeArisanGroups({ g: monthly({ meId: 'm3', rounds: { 1: { paidIds: ['m1', 'm2'] }, 4: { paidIds: ['m4'] } } }) }).map.g;
  const next = A.buildGroupFromForm({
    name: 'Arisan RT 05', contribution: 250000, schedule: 'monthly', dayOfMonth: '15', startMonth: '2027-01',
    membersText: 'Siti\nbudi\n\nSaya\nJoko', meName: 'saya'
  }, prev);
  assert.deepEqual(plain(next.members), [{ id: 'm2', name: 'Siti' }, { id: 'm1', name: 'budi' }, { id: 'm3', name: 'Saya' }, { id: 'm5', name: 'Joko' }],
    'nama lama memakai id lama (status bayar ikut), nama baru dapat id baru');
  assert.equal(next.meId, 'm3');
  assert.deepEqual(plain(next.rounds), { 1: { paidIds: ['m1', 'm2'] } }, 'Rina keluar: centangnya hilang');
  assert.deepEqual(FP.normalizeArisanPatch({ groupId: 'g', group: next }).errors, []);
  const dates = A.buildGroupFromForm({ name: 'X', contribution: 1, schedule: 'dates', datesText: '2027-01-01\n2027-02-01, 2027-03-01', membersText: 'A\nB\nC' }, null);
  assert.deepEqual(plain(dates.dates), ['2027-01-01', '2027-02-01', '2027-03-01']);
  assert.equal(dates.dayOfMonth, undefined);
  assert.match(A.newGroupId(1767225600000, 0.5), /^ag-[a-z0-9]+$/);
  assert.ok(A.newGroupId(1767225600000, 0.5).length <= 64);
});

test('v3.40 arisan: TIDAK ada transaksi otomatis — hanya lewat konfirmasi dengan pilihan dompet', () => {
  const src = read('web/ui-arisan.js');
  const addTx = [...src.matchAll(/api_addTransaction/g)];
  assert.equal(addTx.length, 1, 'satu-satunya jalur tulis transaksi');
  const record = src.match(/async function recordArisanTx\(groupId, kind\) \{[\s\S]*?\n  \}\n/)[0];
  assert.ok(record.indexOf("if (!res.isConfirmed || !res.value) return;") < record.indexOf('api_addTransaction'), 'kirim hanya sesudah dikonfirmasi');
  assert.match(record, /id="ar-tx-wallet"/, 'pilihan dompet wajib ada');
  assert.match(record, /if \(!walletId\) \{ Swal\.showValidationMessage/);
  const render = src.match(/function renderArisanPanel\(\) \{[\s\S]*?\n  \}\n/)[0];
  assert.doesNotMatch(render, /callServer/, 'render tidak pernah menulis');
  const g = { name: 'A', contribution: 100000 };
  assert.deepEqual(plain(A.contributionTransaction(g, 2, 'w-bca', '2027-02-10', 100000)), {
    tanggal: '2027-02-10', tipe: 'Pengeluaran', kategori: 'Arisan', nominal: 100000, keterangan: 'Iuran arisan A putaran 2', walletId: 'w-bca'
  });
  assert.equal(A.payoutTransaction(g, 3, 'w-bca', '2027-03-10', 400000).tipe, 'Pemasukan');
});

test('v3.40 arisan: kartu dirender aman (escape), tombol catat hanya bila "saya" ditandai', () => {
  const nodes = {};
  const el = (id) => (nodes[id] = nodes[id] || { id, html: '', textContent: '', classList: { hidden: false, add() { this.hidden = true; }, remove() { this.hidden = false; } } });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const evil = monthly({ name: '<img src=x onerror=alert(1)>', meId: 'm3', members: [{ id: 'm1', name: '"><b>Budi' }, { id: 'm3', name: 'Saya' }] });
  const plainGroup = monthly({ name: 'Tanpa saya' });
  const sandbox = {
    console,
    DB: { arisanGroups: FP.normalizeArisanGroups({ e: evil, p: plainGroup }).map },
    escapeHtmlJS: esc,
    renderHtml: (target, html) => { target.html = html; },
    mkActionAttrs: (a, args) => 'data-action="' + esc(a) + '" data-args="' + esc(JSON.stringify(args)) + '"',
    formatRupiah: (n) => 'Rp ' + n,
    localToday: () => '2027-01-10',
    t: (k) => k,
    localStorage: { getItem: () => 'id' },
    document: { getElementById: (id) => el(id) }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-arisan.js'), sandbox);
  sandbox.renderArisanPanel();
  const html = nodes.arisanList.html;
  assert.equal(nodes.arisanEmpty.classList.hidden, true);
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /"><b>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  const cards = html.split('<article').slice(1);
  assert.equal(cards.length, 2);
  assert.match(cards[0], /data-action="arisanRecordContribution"/);
  assert.doesNotMatch(cards[1], /arisanRecordContribution/, 'tanpa penanda saya: tidak ada tombol catat');
  assert.match(cards[1], /arisan\.me_hint/);
  for (const a of ['openArisanRound', 'openArisanEditor', 'deleteArisanGroup']) assert.match(cards[0], new RegExp('data-action="' + a + '"'));

  sandbox.DB.arisanGroups = {};
  sandbox.renderArisanPanel();
  assert.equal(nodes.arisanEmpty.classList.hidden, false, 'tanpa grup: keadaan kosong');
  assert.equal(nodes.arisanList.textContent, '');
});

test('v3.40 arisan: wiring halaman Utang, modul lazy, i18n ID/EN', () => {
  const utang = read('src/utang.html');
  assert.match(utang, /<section id="arisanSection"[\s\S]*?data-action="openArisanEditor"[\s\S]*?id="arisanEmpty"[\s\S]*?id="arisanList"/);
  const lazy = read('web/lazy-modules.js');
  assert.match(lazy, /installLazyProxy\('renderArisanPanel', 'ui-arisan\.js', function \(\) \{\n    if \(arisanPanelMayShow\(\)\) return true;/);
  for (const a of ['openArisanEditor', 'openArisanRound', 'deleteArisanGroup']) {
    assert.match(lazy, new RegExp(a + ": 'ui-arisan\\.js'"));
  }
  const html = read('src/i18n.html');
  const dict = vm.runInNewContext(`${html.match(/<script>([\s\S]*?)<\/script>/)[1]}\n({ id: I18N.id, en: I18N.en });`, {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  });
  const used = new Set();
  for (const m of read('web/ui-arisan.js').matchAll(/'(arisan\.[a-z_]+)'/g)) used.add(m[1]);
  for (const m of utang.matchAll(/data-i18n[a-z-]*="(arisan\.[a-z_]+)"/g)) used.add(m[1]);
  assert.ok(used.size >= 30);
  for (const key of used) {
    assert.ok(dict.id[key], 'ID ' + key);
    assert.ok(dict.en[key], 'EN ' + key);
  }
});
