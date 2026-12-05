const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const androidYml = fs.readFileSync('.github/workflows/android-build.yml', 'utf8');
const deployYml = fs.readFileSync('.github/workflows/deploy.yml', 'utf8');
const widgetPluginJava = fs.readFileSync('scripts/android-widget/java/WidgetSnapshotPlugin.java', 'utf8');
const updatesJs = fs.readFileSync('web/ui-feat-updates.js', 'utf8');
const dashboardJs = fs.readFileSync('web/ui-dashboard.js', 'utf8');
const stateJs = fs.readFileSync('web/ui-state.js', 'utf8');

function extractRunBlocks(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!m) continue;
    const baseIndent = m[1].length + (lines[i].includes('- run:') ? 2 : 0);
    const tail = m[2].trim();
    if (tail && !['|', '|-', '|+', '>', '>-', '>+'].includes(tail)) {
      blocks.push({ line: i + 1, content: tail });
      continue;
    }
    const body = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j];
      if (!next.trim()) {
        body.push('');
        continue;
      }
      const indent = next.match(/^(\s*)/)[1].length;
      if (indent <= baseIndent) break;
      body.push(next);
      i = j;
    }
    blocks.push({ line: m.index || i + 1, content: body.join('\n') });
  }
  return blocks;
}

test('Konoha Wave 3 CI: android-build.yml hardened permissions, concurrency, npm ci, gradlew flags & env vars', () => {
  const topSection = androidYml.split(/\r?\njobs:/)[0];
  assert.match(topSection, /^permissions:\r?\n\s+contents:\s*read\b/m, 'permission top-level harus contents: read');
  assert.doesNotMatch(topSection, /contents:\s*write/, 'permission top-level tidak boleh contents: write');

  const [buildAndroidSection, publishAndroidSection] = (androidYml.split(/\r?\n  build-android:/)[1] || '').split(/\r?\n  publish-android:/);
  assert.doesNotMatch(buildAndroidSection, /contents:\s*write\b/, 'build input tidak boleh punya izin publikasi');
  assert.match(publishAndroidSection, /permissions:\r?\n\s+contents:\s*write\b/, 'izin write hanya untuk job publikasi Android');
  assert.match(
    androidYml,
    /cancel-in-progress:\s*\$\{\{\s*github\.ref\s*!=\s*'refs\/heads\/main'\s*&&\s*!startsWith\(github\.ref,\s*'refs\/tags\/'\)\s*\}\}/,
    'concurrency tidak boleh membatalkan run main atau tag rilis'
  );
  assert.match(androidYml, /run:\s*npm ci --no-audit --no-fund/);
  assert.doesNotMatch(androidYml, /run:\s*npm install --no-audit --no-fund/);
  assert.match(androidYml, /\.\/gradlew assembleDebug --stacktrace --no-daemon/);
  assert.match(androidYml, /\.\/gradlew assembleRelease --stacktrace --no-daemon/);
  assert.match(androidYml, /\.\/gradlew bundleRelease --stacktrace --no-daemon/);

  for (const block of extractRunBlocks(androidYml)) {
    assert.equal(
      block.content.includes('${{'),
      false,
      `blok run sekitar baris ${block.line} tidak boleh menginterpolasi \${{ ... }} langsung`
    );
  }
});

test('Konoha Wave 3 CI: deploy.yml membatasi top-level permissions dan menghindari interpolasi di run', () => {
  const topSection = deployYml.split(/\r?\njobs:/)[0];
  assert.match(topSection, /^permissions:\r?\n\s+contents:\s*read\b/m);
  assert.doesNotMatch(topSection, /pages:\s*write/);
  assert.doesNotMatch(topSection, /id-token:\s*write/);

  const deployJobSection = deployYml.split(/\r?\n  deploy:/)[1] || '';
  assert.match(deployJobSection, /pages:\s*write/);
  assert.match(deployJobSection, /id-token:\s*write/);
  assert.match(deployYml, /RUN_ATTEMPT:\s*\$\{\{\s*github\.run_attempt\s*\}\}/);

  for (const block of extractRunBlocks(deployYml)) {
    assert.equal(
      block.content.includes('${{'),
      false,
      `blok run deploy.yml sekitar baris ${block.line} tidak boleh menginterpolasi \${{ ... }} langsung`
    );
  }
});

test('Konoha Wave 3 Android: WidgetSnapshotPlugin.pendingAction bertipe volatile', () => {
  assert.match(widgetPluginJava, /private volatile String pendingAction = null;/);
});

test('Konoha Wave 3 P2: applyUpdateAction menunggu controllerchange (dan fallback timeout 1500ms) sebelum reload', async () => {
  const makeSandbox = () => {
    const swListeners = {};
    const posted = [];
    const reloads = [];
    const scheduled = [];
    let cleared = [];
    let nextTimer = 1;

    const sandbox = {
      console,
      escapeHtml: (s) => String(s),
      localStorage: { getItem: () => null, setItem: () => {} },
      setTimeout: (fn, ms) => {
        const id = nextTimer++;
        scheduled.push({ id, fn, ms });
        return id;
      },
      clearTimeout: (id) => { cleared.push(id); },
      Swal: { fire: async () => ({ isConfirmed: true }) },
      getSwalClass: () => '',
      isNativeApp: () => false,
      navigator: {
        serviceWorker: {
          addEventListener: (ev, fn) => { (swListeners[ev] = swListeners[ev] || []).push(fn); },
          removeEventListener: (ev, fn) => {
            if (swListeners[ev]) swListeners[ev] = swListeners[ev].filter((f) => f !== fn);
          },
          getRegistration: async () => ({
            waiting: { postMessage: (msg) => posted.push(msg) }
          })
        }
      },
      location: { reload: () => { reloads.push(true); } }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(updatesJs, sandbox);
    return {
      sandbox,
      posted,
      reloads,
      scheduled,
      getCleared: () => cleared,
      triggerControllerChange: () => {
        const list = (swListeners.controllerchange || []).slice();
        list.forEach((fn) => fn());
      },
      swListeners
    };
  };

  // Kasus 1: controllerchange datang sebelum timeout 1500ms
  {
    const env = makeSandbox();
    const status = {
      hasUpdate: true,
      latestVersion: '3.20.47',
      currentVersion: '3.20.46',
      forceUpdate: false,
      notes: [],
      androidUrl: 'https://example.com'
    };
    const p = env.sandbox.showAppUpdatePopup(status);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(env.posted.map((m) => m.type), ['SKIP_WAITING']);
    assert.equal(env.reloads.length, 0, 'reload() belum boleh dipanggil sebelum controllerchange');
    assert.equal(env.scheduled.some((t) => t.ms === 1500), true, 'harus memasang timeout fallback 1500ms');

    env.triggerControllerChange();
    await p;
    assert.equal(env.reloads.length, 1, 'reload() harus dipanggil sekali setelah controllerchange');
    assert.equal(env.getCleared().length >= 1, true, 'timer timeout harus dibersihkan');
  }

  // Kasus 2: controllerchange tidak pernah datang -> fallback timeout tetap memicu reload sekali
  {
    const env = makeSandbox();
    const status = {
      hasUpdate: true,
      latestVersion: '3.20.47',
      currentVersion: '3.20.46',
      forceUpdate: false,
      notes: [],
      androidUrl: 'https://example.com'
    };
    const p = env.sandbox.showAppUpdatePopup(status);
    await new Promise((r) => setImmediate(r));
    assert.equal(env.reloads.length, 0);
    const timer = env.scheduled.find((t) => t.ms === 1500);
    assert.ok(timer, 'timeout 1500ms harus terdaftar');
    timer.fn();
    await p;
    assert.equal(env.reloads.length, 1, 'reload() harus tetap berjalan saat timeout fallback');
    assert.equal((env.swListeners.controllerchange || []).length, 0, 'listener controllerchange harus dibersihkan');
  }
});

test('Konoha Wave 3 P2: dismissInsight mempertahankan insight tersisa dengan argumen renderMoneyInsights terakhir', () => {
  const store = new Map();
  const box = {
    innerHTML: '',
    textContent: '',
    _cls: new Set(['hide']),
    classList: {
      add: (c) => box._cls.add(c),
      remove: (c) => box._cls.delete(c),
      contains: (c) => box._cls.has(c)
    }
  };
  const sandbox = {
    console,
    DB: { currentPeriod: '2026-12', payrollDay: 1, transactions: [], assets: [], budgets: [], wallets: [], transfers: [], goals: [], recurring: [] },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    document: { getElementById: (id) => (id === 'moneyInsights' ? box : null) },
    t: (k) => k,
    escapeHtmlJS: (s) => String(s),
    renderHtml: (el, html) => { el.innerHTML = html; },
    mkActionAttrs: (action, args) => `data-action="${action}" data-args='${JSON.stringify(args)}'`,
    getPeriodRange: () => ({ start: '2026-12-01', end: '2026-12-31' }),
    localToday: () => '2026-12-10'
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(dashboardJs, sandbox);

  sandbox.renderMoneyInsights(1000, 1200, 1000, 1000, { saldoKas: 500 });
  assert.equal(box.classList.contains('hide'), false);
  assert.match(box.innerHTML, /insight\.spending_up/);
  assert.match(box.innerHTML, /insight\.runway_low/);

  sandbox.dismissInsight('spending-delta');
  assert.equal(box.classList.contains('hide'), false, 'container tidak boleh tersembunyi bila masih ada insight lain');
  assert.doesNotMatch(box.innerHTML, /insight\.spending_up/);
  assert.match(box.innerHTML, /insight\.runway_low/, 'insight runway-low harus tetap ter-render setelah dismiss insight pertama');
  assert.deepEqual(JSON.parse(store.get('mk_insights_dismissed_v1')).ids, ['spending-delta']);
});

test('Konoha Wave 3 P2: saveCurrentPeriod menolak rollback basi bila ada permintaan periode lebih baru', async () => {
  const errors = [];
  const fpDates = [];
  const pendingCalls = [];
  const sandbox = {
    console,
    localStorage: { getItem: () => null, setItem: () => {} },
    FinanceAnalysis: {
      getPeriodRange: () => ({ start: '2026-12-01', end: '2026-12-31' }),
      isInPeriod: () => true,
      shiftPeriod: (p) => p
    },
    renderAll: () => {},
    updateDashboardTitle: () => {},
    getMonthShort: (m) => String(m),
    t: (k) => k,
    document: { documentElement: { classList: { contains: () => false } } },
    Swal: { fire: async (opts) => errors.push(opts) }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(stateJs, sandbox);

  sandbox.fpMonth = { setDate: (v, trigger) => fpDates.push({ v, trigger }) };
  sandbox.DB.currentPeriod = '2026-10';
  sandbox.callServer = (op, period) => new Promise((resolve, reject) => {
    pendingCalls.push({ op, period, resolve, reject });
  });

  const p1 = sandbox.saveCurrentPeriod('2026-11');
  const p2 = sandbox.saveCurrentPeriod('2026-12');
  assert.equal(sandbox.DB.currentPeriod, '2026-12');

  // Permintaan kedua sukses duluan, permintaan pertama lalu gagal out-of-order.
  pendingCalls[1].resolve({ ok: true });
  await p2;
  pendingCalls[0].reject(new Error('late timeout'));
  await p1;

  assert.equal(sandbox.DB.currentPeriod, '2026-12', 'kegagalan request lama tidak boleh rollback periode terbaru');
  assert.equal(fpDates.length, 0);
  assert.equal(errors.length, 0);

  // Permintaan terbaru gagal -> tetap rollback normal dan tampilkan error.
  const p3 = sandbox.saveCurrentPeriod('2027-01');
  assert.equal(sandbox.DB.currentPeriod, '2027-01');
  pendingCalls[2].reject(new Error('save failed'));
  await p3;
  assert.equal(sandbox.DB.currentPeriod, '2026-12');
  assert.equal(fpDates.length, 1);
  assert.equal(fpDates[0].v, '2026-12');
  assert.equal(errors.length, 1);
});
