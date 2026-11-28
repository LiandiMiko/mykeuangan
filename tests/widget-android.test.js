const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

// FASE B (audit dashboard saran 10) — Widget Android layar utama.
// Meliputi: (1) fungsi murni web/widget-snapshot.js (format, validasi,
// fail-soft), (2) patch script + simulasi android/ segar (file
// widget ditulis, manifest + MainActivity di-patch, idempotent),
// (3) XML widget well-formed + atribut wajib, (4) ikon shortcut
// berbeda + manifest, (5) pagar privasi (tanpa token/rincian
// transaksi/jaringan di jalur widget).
//
// URUTAN JALAN: `node scripts/generate_icons.mjs` DULU (menghasilkan
// 4 ikon shortcut baru) — tes ikon gagal sebelum itu, sesuai desain.

function loadWidgetModule(stubs) {
  const src = fs.readFileSync('web/widget-snapshot.js', 'utf8');
  const sandbox = {
    console,
    setTimeout: (fn) => 0,
    document: {
      addEventListener: () => {},
      getElementById: () => null,
      visibilityState: 'visible'
    },
    ...stubs
  };
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);
  return sandbox;
}

// Pemeriksa XML well-formed minimal (tanpa dependensi): tumpukan
// tag, abaikan prolog/komentar/self-closing. Validasi AAPT penuh
// tetap dilakukan build APK di CI (lihat laporan Fase B).
function assertWellFormedXml(text, label) {
  const withoutProlog = text.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const tagRe = /<\/?([A-Za-z][\w:.-]*)(\s[^>]*?)?(\/?)>/g;
  const stack = [];
  let m;
  while ((m = tagRe.exec(withoutProlog)) !== null) {
    const [full, name, , selfClose] = m;
    if (full.startsWith('</')) {
      assert.equal(stack.pop(), name, `${label}: tag penutup </${name}> tidak cocok`);
    } else if (selfClose === '/' || full.endsWith('/>')) {
      // self-closing: tidak masuk tumpukan
    } else {
      stack.push(name);
    }
  }
  assert.equal(stack.length, 0, `${label}: tag tidak tertutup: ${stack.join(', ')}`);
}

test('widget snapshot: format ringkas, validasi skema, dan tolak snapshot kosong', () => {
  const sb = loadWidgetModule({});
  const ws = sb.__mkWidgetSnapshot;

  assert.equal(ws.formatWidgetAmount(0), 'Rp 0');
  assert.equal(ws.formatWidgetAmount(450), 'Rp 450');
  assert.equal(ws.formatWidgetAmount(320000), 'Rp 320 rb');
  assert.equal(ws.formatWidgetAmount(45200000), 'Rp 45,2 jt');
  assert.equal(ws.formatWidgetAmount(1200000000), 'Rp 1,2 M');
  assert.equal(ws.formatWidgetAmount(-12500), '-Rp 12,5 rb');
  assert.equal(ws.formatWidgetAmount(1000000), 'Rp 1 jt');
  assert.equal(ws.formatWidgetAmount(null), null);
  assert.equal(ws.formatWidgetAmount('bukan-angka'), null);

  assert.match(ws.formatWidgetTime(Date.now()), /^\d{2}\.\d{2}$/);

  assert.equal(ws.parseSaldoText('Rp 45.200.000'), 45200000);
  assert.equal(ws.parseSaldoText('Rp 0'), 0);
  assert.equal(ws.parseSaldoText('Rp 45,2 jt'), 45200000);
  assert.equal(ws.parseSaldoText('-Rp 1.234'), -1234);
  assert.equal(ws.parseSaldoText(''), null);
  assert.equal(ws.parseSaldoText('tidak ada angka'), null);

  const full = ws.buildWidgetSnapshot({
    saldo: 45200000,
    runway: { status: 'aman', safeDailyBudget: 320000, daysLeftInCycle: 9, referenceWalletName: 'BCA' },
    updatedAt: 1790000000000
  });
  assert.equal(full.v, 1);
  assert.equal(full.saldo, 45200000);
  assert.equal(full.runway.status, 'aman');
  assert.equal(full.runway.safeDaily, 320000);
  assert.equal(full.runway.daysLeft, 9);
  assert.equal(full.runway.wallet, 'BCA');
  assert.equal(full.updatedAt, 1790000000000);
  // Serialisasi snapshot TIDAK BOLEH memuat token/rincian transaksi.
  assert.doesNotMatch(JSON.stringify(full), /token|transact|password|secret/i);

  // Status runway tak dikenal → runway dibuang, saldo tetap ada.
  const unknownStatus = ws.buildWidgetSnapshot({
    saldo: 1000,
    runway: { status: 'aneh', safeDailyBudget: 1, daysLeftInCycle: 1 }
  });
  assert.equal(unknownStatus.runway, null);
  assert.equal(unknownStatus.saldo, 1000);

  // Saldo + runway dua-duanya kosong → null (jangan timpa snapshot
  // bagus di widget dengan snapshot kosong).
  assert.equal(ws.buildWidgetSnapshot({ saldo: null, runway: null }), null);
  assert.equal(ws.buildWidgetSnapshot({}), null);
});

test('widget snapshot: kumpulkan data dari walletBalances + computeCashflowRunway yang sama dengan strip', () => {
  const sb = loadWidgetModule({
    isDataReady: true,
    DB: { currentPeriod: '2026-11', payrollDay: 28 },
    walletBalances: () => ({ w1: 40000000, w2: 5200000 }),
    localToday: () => '2026-11-29',
    FinanceAnalysis: {
      computeCashflowRunway: (db, period, payrollDay, today) => {
        assert.equal(period, '2026-11');
        assert.equal(payrollDay, 28);
        assert.equal(today, '2026-11-29');
        return { status: 'caution', safeDailyBudget: 150000, daysLeftInCycle: 3, referenceWalletName: 'BCA' };
      }
    }
  });
  const data = sb.__mkWidgetSnapshot.collectWidgetSnapshotData();
  assert.equal(data.saldo, 45200000);
  assert.equal(data.runway.status, 'caution');
  assert.equal(data.runway.daysLeft, 3);

  // Belum siap (isDataReady false) → null, tidak throw.
  const sbNotReady = loadWidgetModule({ isDataReady: false, DB: {} });
  assert.equal(sbNotReady.__mkWidgetSnapshot.collectWidgetSnapshotData(), null);
});

test('widget snapshot: push fail-soft — tanpa plugin, plugin throw, dan plugin sukses', async () => {
  // 1) Bukan native (web/PWA): tidak push, tidak throw.
  const sbWeb = loadWidgetModule({ Capacitor: undefined });
  assert.equal(await sbWeb.pushWidgetSnapshot(), false);

  // 2) Native tapi plugin tidak ada: tidak push, tidak throw.
  const sbNoPlugin = loadWidgetModule({
    Capacitor: { isNativePlatform: () => true, Plugins: {} }
  });
  assert.equal(await sbNoPlugin.pushWidgetSnapshot(), false);

  // 3) Plugin throw: ditangkap, aplikasi tidak rusak.
  let threw = false;
  const sbThrow = loadWidgetModule({
    isDataReady: true,
    DB: { currentPeriod: '2026-11', payrollDay: 28 },
    walletBalances: () => ({ w1: 1000 }),
    localToday: () => '2026-11-29',
    FinanceAnalysis: { computeCashflowRunway: () => ({ status: 'aman', safeDailyBudget: 100, daysLeftInCycle: 1 }) },
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        WidgetSnapshot: {
          pushSnapshot: async () => { threw = true; throw new Error('native down'); }
        }
      }
    }
  });
  assert.equal(await sbThrow.pushWidgetSnapshot({ force: true }), false);
  assert.equal(threw, true);
  assert.equal(sbThrow.__mkWidgetSnapshot.getLastResult().ok, false);

  // 4) Plugin sukses: payload JSON v1 + updatedAt + tanpa token.
  let sent = null;
  const sbOk = loadWidgetModule({
    isDataReady: true,
    DB: { currentPeriod: '2026-11', payrollDay: 28 },
    walletBalances: () => ({ w1: 45200000 }),
    localToday: () => '2026-11-29',
    FinanceAnalysis: { computeCashflowRunway: () => ({ status: 'aman', safeDailyBudget: 320000, daysLeftInCycle: 9, referenceWalletName: 'BCA' }) },
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        WidgetSnapshot: {
          pushSnapshot: async (opts) => { sent = opts.snapshot; return { updated: true }; }
        }
      }
    }
  });
  assert.equal(await sbOk.pushWidgetSnapshot({ force: true }), true);
  const parsed = JSON.parse(sent);
  assert.equal(parsed.v, 1);
  assert.equal(parsed.saldo, 45200000);
  assert.equal(parsed.runway.safeDaily, 320000);
  assert.ok(Number(parsed.updatedAt) > 0);
  assert.doesNotMatch(sent, /token|transact|password|secret/i);

  // 5) Debounce: push kedua dalam 5 detik tanpa force → false.
  assert.equal(await sbOk.pushWidgetSnapshot(), false);
});

test('widget snapshot: dispatch aksi deep-link memakai peta yang sama dengan shortcut PWA', () => {
  const opened = [];
  const sb = loadWidgetModule({
    openForm: (tipe) => opened.push(['form', tipe]),
    switchView: (id) => opened.push(['view', id]),
    triggerReceiptOcr: () => opened.push(['ocr'])
  });
  const ws = sb.__mkWidgetSnapshot;
  assert.equal(ws.dispatchWidgetAction('pengeluaran'), true);
  assert.deepEqual(opened.pop(), ['form', 'Pengeluaran']);
  assert.equal(ws.dispatchWidgetAction('budgeting'), true);
  assert.deepEqual(opened.pop(), ['view', 'budgeting']);
  assert.equal(ws.dispatchWidgetAction('tidak-ada'), false);
});

test('widget terdaftar di build: modul dimuat setelah native-bridge, tanpa import/token/jaringan', () => {
  const buildMjs = fs.readFileSync('build.mjs', 'utf8');
  const nativeIdx = buildMjs.indexOf("'native-bridge.js'");
  const widgetIdx = buildMjs.indexOf("'widget-snapshot.js'");
  assert.ok(nativeIdx > 0 && widgetIdx > nativeIdx, 'widget-snapshot.js harus ada di WEB_MODULES setelah native-bridge.js');

  const src = fs.readFileSync('web/widget-snapshot.js', 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m, 'modul web klasik: tanpa import (repo tanpa bundler)');
  assert.doesNotMatch(src, /require\(/, 'modul web klasik: tanpa require()');
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|WebSocket/, 'snapshot-push: tanpa jaringan');
  assert.doesNotMatch(src, /access_token|refresh_token|supabase|Authorization/i, 'snapshot-push: tanpa token/sesi');
  assert.match(src, /WidgetSnapshot/);
  assert.match(src, /appStateChange/);
  assert.match(src, /PUSH_DEBOUNCE_MS/);
});

test('patch script: simulasi android/ segar — file widget ditulis, manifest + MainActivity di-patch, idempotent', async () => {
  const patch = await import('../scripts/patch-android-project.mjs');
  assert.equal(typeof patch.patchAndroidProject, 'function');
  assert.equal(typeof patch.writeWidgetFiles, 'function');
  assert.equal(typeof patch.patchAndroidManifestWidget, 'function');
  assert.equal(typeof patch.patchMainActivityWidget, 'function');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-widget-sim-'));
  try {
    const appDir = path.join(tmp, 'app', 'src', 'main');
    fs.mkdirSync(path.join(appDir, 'java', 'com', 'mykeuguech', 'app'), { recursive: true });
    fs.mkdirSync(path.join(appDir, 'res'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'variables.gradle'), 'minSdkVersion = 23\ncompileSdkVersion = 35\ntargetSdkVersion = 35\n');
    fs.writeFileSync(path.join(appDir, 'AndroidManifest.xml'), [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
      '    <application android:allowBackup="true">',
      '        <activity android:name=".MainActivity" android:exported="true">',
      '            <intent-filter>',
      '                <action android:name="android.intent.action.MAIN" />',
      '            </intent-filter>',
      '        </activity>',
      '    </application>',
      '</manifest>',
      ''
    ].join('\n'));
    fs.writeFileSync(path.join(tmp, 'app', 'build.gradle'), [
      'apply plugin: "com.android.application"',
      'android {',
      '    compileSdkVersion 35',
      '    defaultConfig {',
      '        applicationId "com.mykeuguech.app"',
      '        versionCode 1',
      '        versionName "1.0"',
      '    }',
      '    buildTypes {',
      '        release {',
      '        }',
      '    }',
      '}',
      'dependencies {',
      '}',
      ''
    ].join('\n'));
    fs.writeFileSync(path.join(appDir, 'java', 'com', 'mykeuguech', 'app', 'MainActivity.java'), [
      'package com.mykeuguech.app;',
      '',
      'import android.os.Bundle;',
      'import com.getcapacitor.BridgeActivity;',
      '',
      'public class MainActivity extends BridgeActivity {',
      '    @Override',
      '    public void onCreate(Bundle savedInstanceState) {',
      '        super.onCreate(savedInstanceState);',
      '    }',
      '}',
      ''
    ].join('\n'));

    const runOnce = () => patch.patchAndroidProject(tmp, '3.20.26');
    const versionInfo = runOnce();
    assert.equal(versionInfo.versionName, '3.20.26');

    const javaDir = path.join(appDir, 'java', 'com', 'mykeuguech', 'app');
    for (const name of ['WidgetSnapshotPlugin.java', 'MkWidgetProvider.java', 'MkWidgetProvider4x2.java', 'MkWidgetProvider2x2.java']) {
      assert.ok(fs.existsSync(path.join(javaDir, name)), `harus ada ${name}`);
    }
    for (const rel of [
      path.join('res', 'layout', 'mk_widget_4x2.xml'),
      path.join('res', 'layout', 'mk_widget_2x2.xml'),
      path.join('res', 'xml', 'mk_widget_info_4x2.xml'),
      path.join('res', 'xml', 'mk_widget_info_2x2.xml'),
      path.join('res', 'drawable', 'mk_widget_background.xml'),
      path.join('res', 'drawable', 'mk_widget_chip.xml')
    ]) {
      assert.ok(fs.existsSync(path.join(appDir, rel)), `harus ada ${rel}`);
    }

    const manifest = fs.readFileSync(path.join(appDir, 'AndroidManifest.xml'), 'utf8');
    assert.match(manifest, /android:name="\.MkWidgetProvider4x2"/);
    assert.match(manifest, /android:name="\.MkWidgetProvider2x2"/);
    assert.match(manifest, /android\.appwidget\.action\.APPWIDGET_UPDATE/);
    assert.match(manifest, /android:resource="@xml\/mk_widget_info_4x2"/);
    assert.match(manifest, /android:resource="@xml\/mk_widget_info_2x2"/);
    assert.match(manifest, /android:exported="true"/);

    const mainActivity = fs.readFileSync(path.join(javaDir, 'MainActivity.java'), 'utf8');
    assert.match(mainActivity, /registerPlugin\(WidgetSnapshotPlugin\.class\)/);

    const pluginJava = fs.readFileSync(path.join(javaDir, 'WidgetSnapshotPlugin.java'), 'utf8');
    assert.match(pluginJava, /mykeuguech_widget/);
    assert.match(pluginJava, /MODE_PRIVATE/);
    assert.doesNotMatch(pluginJava, /supabase|http|token/i, 'kode native widget: tanpa jaringan/token');

    const providerJava = fs.readFileSync(path.join(javaDir, 'MkWidgetProvider.java'), 'utf8');
    assert.match(providerJava, /FLAG_IMMUTABLE/);
    assert.match(providerJava, /refreshAllWidgets/);

    // Idempotent: jalankan patch kedua kali — tidak ada duplikasi.
    runOnce();
    const manifest2 = fs.readFileSync(path.join(appDir, 'AndroidManifest.xml'), 'utf8');
    assert.equal((manifest2.match(/MkWidgetProvider4x2/g) || []).length, 1);
    assert.equal((manifest2.match(/MkWidgetProvider2x2/g) || []).length, 1);
    const mainActivity2 = fs.readFileSync(path.join(javaDir, 'MainActivity.java'), 'utf8');
    assert.equal((mainActivity2.match(/registerPlugin\(WidgetSnapshotPlugin\.class\)/g) || []).length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('widget XML: well-formed, ukuran 4x2/2x2, update berkala 30 menit, stempel waktu selalu ada', () => {
  const layout42 = fs.readFileSync('scripts/android-widget/res-layout/mk_widget_4x2.xml', 'utf8');
  const layout22 = fs.readFileSync('scripts/android-widget/res-layout/mk_widget_2x2.xml', 'utf8');
  const info42 = fs.readFileSync('scripts/android-widget/res-xml/mk_widget_info_4x2.xml', 'utf8');
  const info22 = fs.readFileSync('scripts/android-widget/res-xml/mk_widget_info_2x2.xml', 'utf8');
  for (const [label, text] of [['4x2', layout42], ['2x2', layout22], ['info-4x2', info42], ['info-2x2', info22]]) {
    assertWellFormedXml(text, label);
  }
  for (const layout of [layout42, layout22]) {
    assert.match(layout, /android:id="@\+id\/mk_widget_saldo"/);
    assert.match(layout, /android:id="@\+id\/mk_widget_runway"/);
    assert.match(layout, /android:id="@\+id\/mk_widget_updated"/);
  }
  assert.match(layout42, /android:id="@\+id\/mk_widget_record"/);
  assert.match(layout42, /Catat/);
  assert.doesNotMatch(layout22, /mk_widget_record/, 'ukuran 2x2: saldo + runway saja');
  assert.match(info42, /android:minWidth="250dp"/);
  assert.match(info42, /android:minHeight="110dp"/);
  assert.match(info42, /android:targetCellWidth="4"/);
  assert.match(info42, /android:targetCellHeight="2"/);
  assert.match(info42, /android:updatePeriodMillis="1800000"/);
  assert.match(info42, /android:initialLayout="@layout\/mk_widget_4x2"/);
  assert.match(info22, /android:minWidth="110dp"/);
  assert.match(info22, /android:minHeight="110dp"/);
  assert.match(info22, /android:targetCellWidth="2"/);
  assert.match(info22, /android:targetCellHeight="2"/);
  assert.match(info22, /android:updatePeriodMillis="1800000"/);
  assert.match(info22, /android:initialLayout="@layout\/mk_widget_2x2"/);
});

test('ikon shortcut PWA: empat shortcut, empat ikon berbeda, berkas ada', () => {
  const manifest = JSON.parse(fs.readFileSync('web/manifest.webmanifest', 'utf8'));
  assert.equal(manifest.shortcuts.length, 4);
  const iconSrcs = manifest.shortcuts.map((s) => s.icons && s.icons[0] && s.icons[0].src);
  assert.equal(new Set(iconSrcs).size, 4, 'tiap shortcut harus berikon berbeda');
  for (const src of iconSrcs) {
    assert.match(src, /^icons\/shortcut-[a-z]+\.png$/);
    const full = path.join('web', src);
    assert.ok(fs.existsSync(full), `ikon shortcut harus ada: ${full}`);
    assert.ok(fs.statSync(full).size > 0, `ikon shortcut tidak boleh kosong: ${full}`);
    // PNG valid: signature 8 byte.
    const head = fs.readFileSync(full).subarray(0, 8);
    assert.deepEqual(Array.from(head), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  }
  // Ikon utama tidak berubah maknanya: shortcut tidak lagi memakai icon-192.
  assert.doesNotMatch(JSON.stringify(manifest.shortcuts), /icon-192\.png/);
});
