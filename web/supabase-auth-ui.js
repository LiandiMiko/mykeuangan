// @depends-on: error-messages.js, ui-state.js, password-policy.js
/* supabase-auth-ui.js — auth theme, Google OAuth UI, password recovery modal & legal links */
(function () {
  'use strict';

  const GOOGLE_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"/></svg>';

  function safeReplaceHtml(targetEl, htmlStr) {
    const doc = new DOMParser().parseFromString(htmlStr, 'text/html');
    doc.querySelectorAll('script').forEach((node) => node.remove());
    targetEl.replaceChildren(...Array.from(doc.body.childNodes));
  }

  // Gelombang 5.3 (Q10): delegasi ke escapeHtmlJS (ui-state.js) —
  // yang sendiri mendelegasikan ke escapeHtml() kanonis
  // (error-messages.js, dimuat pertama). Rantai replace lama
  // dihapus; jangan salin lagi ke sini. Kedua global dijamin ada
  // oleh urutan modul di build.mjs (lihat tests/wave5-module-order).
  function escapeAuthAttr(val) {
    if (typeof window.escapeHtmlJS === 'function') return window.escapeHtmlJS(val);
    return window.escapeHtml(val);
  }

  function createAuthTheme() {
    const isDark = localStorage.getItem('mode') === 'dark' || document.documentElement.classList.contains('dark');
    const saved = localStorage.getItem('theme');
    const savedTheme = ['theme-pink', 'theme-blue', 'theme-pixel'].includes(saved) ? saved : '';
    const cardBg = 'var(--mk-surface-card, #ffffff)';
    const textMain = 'var(--mk-text, #0f172a)';
    const textMuted = 'var(--mk-text-muted, #64748b)';
    const inputBg = 'var(--mk-surface-elevated, #f8fafc)';
    const inputBorder = 'var(--mk-border, #e2e8f0)';
    const controlBorder = 'var(--color-brand-ink, var(--mk-border, #e2e8f0))';
    const field = `width:100%;box-sizing:border-box;min-height:48px;padding:12px 14px;border:1px solid ${controlBorder};border-radius:14px;font-size:16px;background:${inputBg};color:${textMain}`;
    const passField = `width:100%;box-sizing:border-box;min-height:48px;padding:12px 44px 12px 14px;border:1px solid ${controlBorder};border-radius:14px;font-size:16px;background:${inputBg};color:${textMain}`;
    const fieldLabel = 'display:block;font-size:11.5px;font-weight:700;color:var(--mk-text-secondary, #334155);margin-top:2px';
    const toggleBtnStyle = `position:absolute;right:4px;top:50%;transform:translateY(-50%);width:var(--mk-touch,44px);height:var(--mk-touch,44px);border:0;border-radius:12px;background:transparent;color:${textMuted};display:inline-flex;align-items:center;justify-content:center;cursor:pointer`;
    const primaryBtn = 'width:100%;min-height:48px;padding:12px 16px;border:0;border-radius:16px;background:linear-gradient(135deg,var(--color-brand,#4f46e5) 0%,var(--color-brand-hover,#4338ca) 100%);color:#fff;font-weight:700;font-size:14.5px;cursor:pointer;margin-top:6px;box-shadow:0 12px 28px -12px rgb(var(--color-brand-rgb,79 70 229)/0.55)';
    const googleBtn = `width:100%;min-height:48px;padding:11px 14px;border:1px solid ${controlBorder};border-radius:16px;background:${inputBg};color:${textMain};font-weight:700;font-size:14px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:10px`;
    const linkStyle = 'color:var(--color-brand-ink,#4f46e5);text-decoration:none';
    const passInputGroup = (id, placeholder, autocomplete, minLen, enterHint) => `
      <div style="position:relative">
        <input id="${id}" type="password" placeholder="${placeholder}" ${minLen ? `minlength="${minLen}"` : ''} required autocomplete="${autocomplete}" enterkeyhint="${enterHint || 'done'}" aria-describedby="mkErr" style="${passField}">
        <button type="button" data-toggle-pass="${id}" aria-pressed="false" aria-label="Tampilkan atau sembunyikan kata sandi" style="${toggleBtnStyle}">
          <i class="ph ph-eye" aria-hidden="true" style="font-size:17px"></i>
        </button>
      </div>`;
    return { isDark, savedTheme, cardBg, textMain, textMuted, inputBorder, field, fieldLabel, passInputGroup, primaryBtn, googleBtn, linkStyle };
  }

  const AUTH_TOUR = [
    {
      icon: 'wallet',
      title: ['Atur dompet tanpa campur aduk', 'Keep every wallet separated'],
      description: [
        'Pantau bank, e-wallet, dan uang tunai dalam satu layar. Ketuk kartu di bawah untuk coba pratinjau.',
        'Track bank accounts, e-wallets, and cash in one place. Tap a card below to preview.'
      ]
    },
    {
      icon: 'receipt',
      title: ['Catat transaksi secepat ketik pesan', 'Log expenses in one tap'],
      description: [
        'Pilih cepat dari Catat Kilat atau Split Kategori. Coba ketuk chip di bawah untuk melihat saldo bergerak.',
        'Use Quick Add or Split Category. Tap any sample chip below to watch the live balance update.'
      ]
    },
    {
      icon: 'chart-pie-slice',
      title: ['Kontrol budget sebelum jebol', 'Control budgets before overspending'],
      description: [
        'Bandingkan anggaran vs pengeluaran nyata dengan rollover bulanan. Uji simulasi kategori di bawah.',
        'Compare planned budgets vs real spend with monthly rollover. Test the live simulation below.'
      ]
    },
    {
      icon: 'sparkle',
      title: ['Siap coba atau buat akun?', 'Ready to explore or sign up?'],
      description: [
        'Coba Mode Demo fitur inti sekarang tanpa daftar, atau buat akun gratis — datamu terisolasi per akun dan terkirim lewat koneksi aman (HTTPS).',
        'Try the core-features Demo Mode right away, or create a free account — your data is isolated per account and sent over a secure connection (HTTPS).'
      ]
    }
  ];

  function buildTourPreviewHtml(step, en) {
    if (step === 0) {
      const wallets = [
        { key: 'bca', label: 'BCA', sub: 'Bank', amt: 'Rp 4.250.000', icon: 'bank', active: true },
        { key: 'gopay', label: 'GoPay', sub: 'E-Wallet', amt: 'Rp 680.000', icon: 'device-mobile', active: false },
        { key: 'cash', label: en ? 'Cash' : 'Tunai', sub: en ? 'Wallet' : 'Fisik', amt: 'Rp 320.000', icon: 'money', active: false }
      ];
      return `
        <div class="mk-tour-stage" data-tour-widget="wallets">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <span style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;color:var(--mk-text-muted)">${en ? 'Interactive Wallets · Rp 5.250.000' : 'Dompet Interaktif · Rp 5.250.000'}</span>
            <button type="button" data-tour-mask="false" class="mk-tour-chip" style="min-height:30px;padding:4px 9px;font-size:11px;display:inline-flex;align-items:center;gap:4px">
              <i class="ph ph-eye" aria-hidden="true"></i><span>${en ? 'Hide' : 'Sembunyi'}</span>
            </button>
          </div>
          <div class="mk-tour-wallet-grid">
            ${wallets.map((w) => `
              <button type="button" class="mk-tour-wallet-tile" data-tour-wallet="${w.key}" data-amt="${w.amt}" aria-pressed="${w.active}">
                <div style="display:flex;align-items:center;gap:5px;font-size:11px;font-weight:700;color:var(--color-brand-ink)">
                  <i class="ph ph-${w.icon}" aria-hidden="true"></i><span>${w.label}</span>
                </div>
                <div class="mk-tour-w-amt" style="margin-top:4px;font-size:clamp(10px,2.8vw,12px);font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap">${w.amt}</div>
                <div style="font-size:10px;color:var(--mk-text-muted)">${w.sub}</div>
              </button>`).join('')}
          </div>
        </div>`;
    }
    if (step === 1) {
      return `
        <div class="mk-tour-stage" data-tour-widget="quick">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <span style="font-size:11px;font-weight:800;color:var(--mk-text-muted);text-transform:uppercase">${en ? 'Simulated Balance' : 'Saldo Simulasi'}</span>
            <strong id="mkTourQuickBal" style="font-size:14px;font-weight:900;font-variant-numeric:tabular-nums;color:var(--color-brand-ink)">Rp 2.450.000</strong>
          </div>
          <div class="mk-tour-chips-row">
            <button type="button" class="mk-tour-chip" data-tour-delta="-25000" data-label="${en ? 'Coffee · -Rp25k' : 'Kopi · -Rp25rb'}">${en ? 'Coffee -25k' : 'Kopi -25rb'}</button>
            <button type="button" class="mk-tour-chip" data-tour-delta="-45000" data-label="${en ? 'Lunch · -Rp45k' : 'Makan · -Rp45rb'}">${en ? 'Lunch -45k' : 'Makan -45rb'}</button>
            <button type="button" class="mk-tour-chip" data-tour-delta="500000" data-label="${en ? 'Bonus · +Rp500k' : 'Bonus · +Rp500rb'}">+Bonus 500rb</button>
          </div>
          <p id="mkTourQuickLog" style="margin:0;font-size:12px;color:var(--mk-text-muted)">${en ? 'Tap any chip above to test Quick Add.' : 'Ketuk chip di atas untuk coba Catat Kilat.'}</p>
        </div>`;
    }
    if (step === 2) {
      return `
        <div class="mk-tour-stage" data-tour-widget="budget">
          <div class="mk-tour-chips-row" style="justify-content:space-between;align-items:center">
            <div style="display:flex;gap:5px;flex-wrap:wrap">
              <button type="button" class="mk-tour-chip" data-tour-bcat="makan" data-plan="1000000" data-spent="450000" aria-pressed="true">${en ? 'Food' : 'Makanan'}</button>
              <button type="button" class="mk-tour-chip" data-tour-bcat="transport" data-plan="600000" data-spent="480000" aria-pressed="false">Transport</button>
            </div>
            <button type="button" id="mkTourBudgetAdd" class="mk-tour-chip" style="font-weight:800">+Rp150rb</button>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;font-size:12px;font-variant-numeric:tabular-nums">
            <span id="mkTourBudgetLabel" style="font-weight:700">${en ? 'Food · Rp 450rb / 1jt' : 'Makanan · Rp 450rb / 1jt'}</span>
            <strong id="mkTourBudgetPct" style="color:#059669">45% · ${en ? 'Safe' : 'Aman'}</strong>
          </div>
          <div class="mk-tour-bar-track"><div id="mkTourBudgetFill" class="mk-tour-bar-fill" style="--mk-tour-fill:0.45"></div></div>
        </div>`;
    }
    return `
      <div class="mk-tour-stage">
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;text-align:center;font-size:11px;font-weight:700">
          <div style="padding:8px 4px;border-radius:12px;background:var(--mk-surface-card);border:1px solid var(--mk-outline-subtle)">
            <i class="ph ph-shield-check" aria-hidden="true" style="font-size:18px;color:var(--color-brand-ink);display:block;margin-bottom:4px"></i>
            <span>${en ? 'Private RLS' : 'Data Privat'}</span>
          </div>
          <div style="padding:8px 4px;border-radius:12px;background:var(--mk-surface-card);border:1px solid var(--mk-outline-subtle)">
            <i class="ph ph-arrows-clockwise" aria-hidden="true" style="font-size:18px;color:var(--color-brand-ink);display:block;margin-bottom:4px"></i>
            <span>Offline Sync</span>
          </div>
          <div style="padding:8px 4px;border-radius:12px;background:var(--mk-surface-card);border:1px solid var(--mk-outline-subtle)">
            <i class="ph ph-play" aria-hidden="true" style="font-size:18px;color:var(--color-brand-ink);display:block;margin-bottom:4px"></i>
            <span>${en ? 'Core Demo' : 'Demo Cepat'}</span>
          </div>
        </div>
      </div>`;
  }

  function formatIdrShort(n) {
    const abs = Math.abs(Math.round(n || 0));
    if (abs >= 1000000) return 'Rp ' + (abs / 1000000).toFixed(abs % 1000000 === 0 ? 0 : 1).replace('.', ',') + 'jt';
    if (abs >= 1000) return 'Rp ' + Math.round(abs / 1000) + 'rb';
    return 'Rp ' + abs;
  }

  function formatIdrDots(n) {
    const sign = n < 0 ? '-' : '';
    return sign + 'Rp ' + Math.abs(Math.round(n || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function bindTourInteractiveDemos(el, step, en) {
    if (!el || typeof el.querySelector !== 'function') return;
    if (step === 0) {
      let masked = false;
      const maskBtn = el.querySelector('[data-tour-mask]');
      const tiles = Array.from(el.querySelectorAll('[data-tour-wallet]'));
      tiles.forEach((btn) => {
        btn.onclick = () => {
          tiles.forEach((t) => t.setAttribute('aria-pressed', String(t === btn)));
        };
      });
      if (maskBtn) {
        maskBtn.onclick = () => {
          masked = !masked;
          maskBtn.setAttribute('data-tour-mask', String(masked));
          tiles.forEach((t) => {
            const amtEl = t.querySelector('.mk-tour-w-amt');
            if (amtEl) amtEl.textContent = masked ? 'Rp ••••' : (t.dataset.amt || '');
          });
          const icon = maskBtn.querySelector('i');
          const lbl = maskBtn.querySelector('span');
          if (icon) icon.className = `ph ph-${masked ? 'eye-slash' : 'eye'}`;
          if (lbl) lbl.textContent = masked ? (en ? 'Show' : 'Tampil') : (en ? 'Hide' : 'Sembunyi');
        };
      }
    } else if (step === 1) {
      let bal = 2450000;
      const balEl = el.querySelector('#mkTourQuickBal');
      const logEl = el.querySelector('#mkTourQuickLog');
      el.querySelectorAll('[data-tour-delta]').forEach((btn) => {
        btn.onclick = () => {
          const delta = Number(btn.dataset.tourDelta) || 0;
          bal += delta;
          if (balEl) balEl.textContent = formatIdrDots(bal);
          if (logEl) logEl.textContent = (en ? 'Recorded: ' : 'Tercatat: ') + (btn.dataset.label || '');
        };
      });
    } else if (step === 2) {
      const state = { name: en ? 'Food' : 'Makanan', plan: 1000000, spent: 450000 };
      const labelEl = el.querySelector('#mkTourBudgetLabel');
      const pctEl = el.querySelector('#mkTourBudgetPct');
      const fillEl = el.querySelector('#mkTourBudgetFill');
      const updateBar = () => {
        const pct = state.plan > 0 ? Math.round((state.spent / state.plan) * 100) : 0;
        const status = pct > 100 ? (en ? 'Over' : 'Over') : pct >= 80 ? (en ? 'Near limit' : 'Mendekati') : (en ? 'Safe' : 'Aman');
        const color = pct > 100 ? '#e11d48' : pct >= 80 ? '#d97706' : '#059669';
        if (labelEl) labelEl.textContent = `${state.name} · ${formatIdrShort(state.spent)} / ${formatIdrShort(state.plan).replace('Rp ', '')}`;
        if (pctEl) { pctEl.textContent = `${pct}% · ${status}`; pctEl.style.color = color; }
        if (fillEl) { fillEl.style.setProperty('--mk-tour-fill', String(Math.min(100, Math.max(0, pct)) / 100)); fillEl.style.background = color; }
      };
      const catBtns = Array.from(el.querySelectorAll('[data-tour-bcat]'));
      catBtns.forEach((btn) => {
        btn.onclick = () => {
          catBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
          state.name = btn.textContent.trim();
          state.plan = Number(btn.dataset.plan) || 1000000;
          state.spent = Number(btn.dataset.spent) || 0;
          updateBar();
        };
      });
      const addBtn = el.querySelector('#mkTourBudgetAdd');
      if (addBtn) {
        addBtn.onclick = () => {
          state.spent += 150000;
          updateBar();
        };
      }
    }
  }

  function buildAuthTour(step, theme, en) {
    const safeTheme = theme || {};
    const { icon, title, description } = AUTH_TOUR[step];
    const last = step === AUTH_TOUR.length - 1;
    const lang = en ? 1 : 0;
    const pills = AUTH_TOUR.map((_, idx) => `
      <button type="button" class="mk-tour-step-pill" data-tour-step="${idx}" data-tour-active="${idx <= step}" ${idx === step ? 'aria-current="step"' : ''} aria-label="${en ? 'Step' : 'Langkah'} ${idx + 1}"></button>`).join('');
    return `
      <div class="mk-auth-tour-content">
        <div class="mk-tour-steps" role="tablist" aria-label="${en ? 'Welcome steps' : 'Langkah panduan'}">${pills}</div>
        <div class="mk-auth-tour-head">
          <div class="mk-auth-tour-icon"><i class="ph ph-${icon}" aria-hidden="true"></i></div>
          <div>
            <p class="mk-auth-tour-progress">${en ? 'Quick guide' : 'Panduan interaktif'} · ${step + 1}/${AUTH_TOUR.length}</p>
            <h2 id="mkTourTitle" tabindex="-1">${title[lang]}</h2>
          </div>
        </div>
        <p class="mk-auth-tour-description">${description[lang]}</p>
        ${buildTourPreviewHtml(step, en)}
      </div>
      <div class="mk-auth-tour-actions">
        ${last ? `${buildGoogleButton(safeTheme, en ? 'Sign up with Google' : 'Daftar dengan Google')}
          <button type="button" id="mkTourEmail" style="${safeTheme.primaryBtn || ''}">${en ? 'Sign up with email' : 'Daftar dengan email'}</button>
          <button type="button" id="mkDemoBtn" class="mk-demo-cta"><i class="ph ph-play" aria-hidden="true"></i><span>${en ? 'Try Interactive Demo (Core Features)' : 'Coba Demo Langsung (Fitur Inti)'}</span></button>`
          : `<button type="button" id="mkTourNext" style="${safeTheme.primaryBtn || ''}">${en ? 'Next' : 'Lanjut'}</button>`}
        <div class="mk-auth-tour-links">
          ${step > 0 ? `<button type="button" id="mkTourBack">${en ? 'Back' : 'Kembali'}</button>` : ''}
          ${!last ? `<button type="button" id="mkDemoBtn">${en ? 'Try Demo' : 'Coba Demo'}</button>` : ''}
          <button type="button" id="mkLoginLink">${en ? 'Already have an account? Sign in' : 'Sudah punya akun? Masuk'}</button>
        </div>
      </div>
      ${last ? buildLegalFooter(safeTheme, en) : ''}`;
  }

  function buildGoogleButton(theme, label) {
    return `<button type="button" id="mkGoogleBtn" style="${theme.googleBtn}">
      ${GOOGLE_SVG}
      <span>${label}</span>
    </button>`;
  }

  function buildGoogleBlock(theme, en) {
    return `
      <div style="display:flex;align-items:center;gap:10px;margin:6px 0 2px">
        <span style="flex:1;height:1px;background:${theme.inputBorder}"></span>
        <span style="font-size:11px;font-weight:600;color:${theme.textMuted};text-transform:uppercase">${en ? 'or' : 'atau'}</span>
        <span style="flex:1;height:1px;background:${theme.inputBorder}"></span>
      </div>
      ${buildGoogleButton(theme, en ? 'Continue with Google' : 'Lanjutkan dengan Google')}`;
  }

  function buildLegalFooter(theme, en) {
    return `
      <p style="margin:6px 0 0;font-size:11px;color:${theme.textMuted};text-align:center;line-height:1.5">
        <a href="privacy.html" target="_blank" rel="noopener noreferrer" style="${theme.linkStyle}">${en ? 'Privacy Policy' : 'Kebijakan Privasi'}</a>
        ·
        <a href="terms.html" target="_blank" rel="noopener noreferrer" style="${theme.linkStyle}">${en ? 'Terms' : 'Syarat & Ketentuan'}</a>
        ·
        <a href="landing.html" target="_blank" rel="noopener noreferrer" style="${theme.linkStyle}">${en ? 'About' : 'Tentang'}</a>
      </p>`;
  }

  function buildAuthModeFields(mode, theme, savedEmail, en) {
    const tAuth = (idStr, enStr) => (en ? enStr : idStr);
    const { textMain, textMuted, field, fieldLabel, passInputGroup, primaryBtn, linkStyle } = theme;
    const emailAttr = escapeAuthAttr(savedEmail || '');
    const emailLabel = tAuth('Alamat Email', 'Email Address');
    const emailPh = tAuth('nama@email.com', 'name@email.com');
    const legalFooter = buildLegalFooter(theme, en);

    if (mode === 'login') {
      return `
        <h2 style="margin:0 0 2px;font-size:20px;color:${textMain};font-weight:800;letter-spacing:-0.02em">${tAuth('Masuk ke Akun', 'Sign In')}</h2>
        <p style="margin:0 0 10px;font-size:12.5px;color:${textMuted}">${tAuth('Kelola arus kas, dompet, dan portofolio Anda', 'Track your cashflow, wallets, and portfolio')}</p>
        <label for="mkEmail" style="${fieldLabel}">${emailLabel}</label>
        <input id="mkEmail" type="email" value="${emailAttr}" placeholder="${emailPh}" required autocomplete="username" autocapitalize="off" autocorrect="off" enterkeyhint="next" aria-describedby="mkErr" style="${field}">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <label for="mkPass" style="${fieldLabel}">${tAuth('Kata Sandi', 'Password')}</label>
          <a href="#" id="mkForgotLink" style="${linkStyle};font-size:11.5px;font-weight:600">${tAuth('Lupa kata sandi?', 'Forgot password?')}</a>
        </div>
        ${passInputGroup('mkPass', tAuth('Masukkan kata sandi', 'Enter password'), 'current-password', 0)}
        <button type="submit" id="mkSubmitBtn" style="${primaryBtn}">${tAuth('Masuk Sekarang', 'Sign In')}</button>
        ${buildGoogleBlock(theme, en)}
        <p style="margin:8px 0 0;font-size:12.5px;color:${textMuted};text-align:center">
          ${tAuth('Belum punya akun?', "Don't have an account?")} <a href="#" id="mkRegisterLink" style="${linkStyle};font-weight:700">${tAuth('Daftar gratis', 'Sign up free')}</a>
          · <a href="#" id="mkDemoBtn" style="${linkStyle};font-weight:700">${tAuth('Coba Demo', 'Try Demo')}</a>
        </p>${legalFooter}`;
    }
    if (mode === 'register') {
      return `
        <h2 style="margin:0 0 2px;font-size:20px;color:${textMain};font-weight:800;letter-spacing:-0.02em">${tAuth('Daftar Akun Baru', 'Create Account')}</h2>
        <p style="margin:0 0 10px;font-size:12.5px;color:${textMuted}">${tAuth('Gratis & privat dengan proteksi isolasi data per pengguna', 'Free & private with per-user row-level security')}</p>
        <label for="mkEmail" style="${fieldLabel}">${emailLabel}</label>
        <input id="mkEmail" type="email" value="${emailAttr}" placeholder="${emailPh}" required autocomplete="username" autocapitalize="off" autocorrect="off" enterkeyhint="next" aria-describedby="mkErr" style="${field}">
        <label for="mkPass" style="${fieldLabel}">${tAuth('Kata Sandi (min. 8 karakter)', 'Password (min. 8 chars)')}</label>
        ${passInputGroup('mkPass', tAuth('Minimal 8 karakter', 'At least 8 characters'), 'new-password', 8, 'next')}
        <p id="mkPassStrength" style="margin:-2px 0 2px;font-size:11px;min-height:14px;font-weight:700"></p>
        <label for="mkPassConfirm" style="${fieldLabel}">${tAuth('Ulangi Kata Sandi', 'Confirm Password')}</label>
        ${passInputGroup('mkPassConfirm', tAuth('Ulangi kata sandi', 'Repeat password'), 'new-password', 8, 'done')}
        <button type="submit" id="mkSubmitBtn" style="${primaryBtn}">${tAuth('Daftar Akun', 'Create Account')}</button>
        <button type="button" id="mkTourOptions" class="mk-auth-tour-text-button">${tAuth('Kembali ke pilihan daftar', 'Back to sign-up options')}</button>
        <p style="margin:8px 0 0;font-size:12.5px;color:${textMuted};text-align:center">
          ${tAuth('Sudah punya akun?', 'Already have an account?')} <a href="#" id="mkLoginLink" style="${linkStyle};font-weight:700">${tAuth('Masuk di sini', 'Sign in')}</a>
        </p>${legalFooter}`;
    }
    return `
      <h2 style="margin:0 0 2px;font-size:20px;color:${textMain};font-weight:800;letter-spacing:-0.02em">${tAuth('Reset Kata Sandi', 'Reset Password')}</h2>
      <p style="margin:0 0 10px;font-size:12.5px;color:${textMuted}">${tAuth('Masukkan email terdaftar untuk menerima tautan reset', 'Enter your registered email to receive a reset link')}</p>
      <label for="mkEmail" style="${fieldLabel}">${emailLabel}</label>
      <input id="mkEmail" type="email" value="${emailAttr}" placeholder="${emailPh}" required autocomplete="username" autocapitalize="off" autocorrect="off" enterkeyhint="send" aria-describedby="mkErr" style="${field}">
      <button type="submit" id="mkSubmitBtn" style="${primaryBtn}">${tAuth('Kirim Link Reset', 'Send Reset Link')}</button>
      <p style="margin:10px 0 0;font-size:12.5px;color:${textMuted};text-align:center">
        ${tAuth('Kembali ke', 'Back to')} <a href="#" id="mkLoginLink" style="${linkStyle};font-weight:700">${tAuth('Halaman Masuk', 'Sign In')}</a>
      </p>${legalFooter}`;
  }

  function focusAuthErrorField(el, fieldId, selectValue) {
    const target = el && el.querySelector('#' + fieldId);
    if (!target) return;
    target.setAttribute('aria-invalid', 'true');
    if (typeof target.focus === 'function') target.focus();
    if (selectValue && typeof target.select === 'function') target.select();
  }

  function bindPassControls(el, isAuthEn, passInputId) {
    const inputSel = '#' + (passInputId || 'mkPass');
    el.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', () => inp.removeAttribute('aria-invalid'));
    });
    el.querySelectorAll('[data-toggle-pass]').forEach((btn) => {
      btn.onclick = () => {
        const input = el.querySelector('#' + btn.dataset.togglePass);
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.setAttribute('aria-pressed', String(!showing));
        const icon = document.createElement('i');
        icon.className = `ph ph-${showing ? 'eye' : 'eye-slash'}`;
        icon.setAttribute('aria-hidden', 'true');
        icon.style.fontSize = '17px';
        btn.replaceChildren(icon);
      };
    });
    const passInput = el.querySelector(inputSel);
    const strengthEl = el.querySelector('#mkPassStrength');
    if (!passInput || !strengthEl) return;
    passInput.oninput = () => {
      const v = passInput.value;
      const en = isAuthEn();
      if (!v) { strengthEl.textContent = ''; return; }
      const strong = v.length >= 10 && /[A-Z]/.test(v) && /\d/.test(v) && /[^A-Za-z0-9]/.test(v);
      const fair = v.length >= 8 && /[A-Za-z]/.test(v) && (/\d/.test(v) || /[^A-Za-z0-9]/.test(v));
      strengthEl.style.color = v.length < 8 ? '#e11d48' : strong ? '#059669' : fair ? '#d97706' : '#0284c7';
      strengthEl.textContent = v.length < 8
        ? (en ? 'Too short (min. 8 chars)' : 'Terlalu pendek (min. 8 karakter)')
        : strong ? (en ? 'Strength: Strong' : 'Kekuatan: Kuat')
          : fair ? (en ? 'Strength: Fair' : 'Kekuatan: Cukup') : (en ? 'Strength: Weak' : 'Kekuatan: Lemah');
    };
  }

  // Wave 3.1 / S5 — shared password policy; length-only fallback when
  // web/password-policy.js has not been loaded (yet).
  function checkPasswordPolicy(pass, email, en) {
    const pol = (window.__mkFeat && window.__mkFeat.passwordPolicy) || window.__mkPasswordPolicy;
    if (pol && typeof pol.validatePassword === 'function') {
      const res = pol.validatePassword(pass, { email, lang: en ? 'en' : 'id' });
      return res.ok ? '' : (res.errors[0] && res.errors[0].message) || '';
    }
    if (typeof pass !== 'string' || pass.length < 8 || pass.length > 128) {
      return en ? 'Password must be 8 to 128 characters.' : 'Kata sandi harus terdiri dari 8 sampai 128 karakter.';
    }
    return '';
  }

  // Gelombang 4: menutup modal recovery harus mengakhiri sesi recovery —
  // sebelumnya tombol "Nanti Saja" hanya menghapus modal dan pengguna
  // diam-diam tetap login di bawah sesi recovery (token sementara yang
  // masih bisa dipakai updateUser). Best-effort: signOut boleh gagal
  // (mis. offline); modal tetap ditutup dan pengguna diberi tahu untuk
  // meminta tautan baru bila masih ingin mengganti kata sandi.
  async function endRecoverySession(sb, wrap, showAuthNotice, en) {
    try {
      if (sb && sb.auth && typeof sb.auth.signOut === 'function') await sb.auth.signOut();
    } catch (_) { /* abaikan: sesi tetap diakhiri di sisi klien */ }
    if (wrap && typeof wrap.remove === 'function') wrap.remove();
    if (typeof showAuthNotice === 'function') {
      await showAuthNotice(
        en ? 'Recovery Session Ended' : 'Sesi Pemulihan Diakhiri',
        en ? 'The recovery session has been ended. Request a new reset link if you still want to change your password.' : 'Sesi pemulihan telah diakhiri. Minta tautan reset baru jika Anda masih ingin mengganti kata sandi.'
      );
    }
  }

  function showPasswordRecoveryModal(sb, isAuthEn, showAuthNotice) {
    if (document.getElementById('mkRecoveryOverlay')) return;
    const en = isAuthEn();
    const theme = createAuthTheme();
    const wrap = document.createElement('div');
    wrap.id = 'mkRecoveryOverlay';
    if (theme.savedTheme) wrap.className = theme.savedTheme;
    wrap.style.cssText = 'position:fixed;inset:0;z-index:1100;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,0.72);backdrop-filter:blur(4px);font-family:Inter,system-ui,sans-serif;';
    safeReplaceHtml(wrap, `
      <div style="background:${theme.cardBg};padding:26px 22px;border-radius:24px;width:min(92vw,390px);border:1px solid ${theme.inputBorder};box-shadow:0 24px 60px -12px rgba(15,23,42,0.45)">
        <h2 style="margin:0 0 4px;font-size:19px;font-weight:800;color:${theme.textMain}">${en ? 'Set New Password' : 'Buat Kata Sandi Baru'}</h2>
        <p style="margin:0 0 12px;font-size:12.5px;color:${theme.textMuted}">${en ? 'Enter a new password for your account (min. 8 chars).' : 'Masukkan kata sandi baru untuk akun Anda (min. 8 karakter).'}</p>
        <form id="mkRecForm" style="display:grid;gap:9px">
          <label for="mkRecPass" style="${theme.fieldLabel}">${en ? 'New Password' : 'Kata Sandi Baru'}</label>
          ${theme.passInputGroup('mkRecPass', en ? 'At least 8 characters' : 'Minimal 8 karakter', 'new-password', 8, 'next')}
          <p id="mkPassStrength" style="margin:-2px 0 2px;font-size:11px;min-height:14px;font-weight:700"></p>
          <label for="mkRecPassConfirm" style="${theme.fieldLabel}">${en ? 'Confirm New Password' : 'Ulangi Kata Sandi Baru'}</label>
          ${theme.passInputGroup('mkRecPassConfirm', en ? 'Repeat new password' : 'Ulangi kata sandi baru', 'new-password', 8, 'done')}
          <button type="submit" id="mkRecSubmitBtn" style="${theme.primaryBtn}">${en ? 'Save New Password' : 'Simpan Kata Sandi Baru'}</button>
          <button type="button" id="mkRecCancelBtn" style="border:0;background:transparent;color:${theme.textMuted};font-size:12px;font-weight:600;padding:8px;cursor:pointer">${en ? 'End Session & Close' : 'Akhiri Sesi & Tutup'}</button>
          <p id="mkErr" role="status" aria-live="polite" style="margin:0;color:#ef4444;font-size:12px;min-height:1em;text-align:center"></p>
        </form>
      </div>`);
    document.body.appendChild(wrap);
    bindPassControls(wrap, isAuthEn, 'mkRecPass');
    wrap.querySelector('#mkRecCancelBtn').onclick = () => endRecoverySession(sb, wrap, showAuthNotice, en);
    wrap.querySelector('#mkRecForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const errEl = wrap.querySelector('#mkErr');
      const btn = wrap.querySelector('#mkRecSubmitBtn');
      const pass = wrap.querySelector('#mkRecPass').value;
      const confirmPass = wrap.querySelector('#mkRecPassConfirm').value;
      // Email is needed for the "password contains email" rule; best
      // effort only — the check still runs without it.
      let recoveryEmail = null;
      try {
        const { data } = await sb.auth.getUser();
        recoveryEmail = (data && data.user && data.user.email) || null;
      } catch (_) { /* ignore: policy still applies without the email rule */ }
      const policyError = checkPasswordPolicy(pass, recoveryEmail, en);
      if (policyError) {
        errEl.textContent = policyError;
        focusAuthErrorField(wrap, 'mkRecPass', false);
        return;
      }
      if (pass !== confirmPass) {
        errEl.textContent = en ? 'Password confirmation does not match.' : 'Konfirmasi kata sandi tidak cocok.';
        focusAuthErrorField(wrap, 'mkRecPassConfirm', true);
        return;
      }
      btn.disabled = true;
      btn.textContent = en ? 'Saving...' : 'Menyimpan...';
      const { error } = await sb.auth.updateUser({ password: pass });
      if (error) {
        btn.disabled = false;
        btn.textContent = en ? 'Save New Password' : 'Simpan Kata Sandi Baru';
        errEl.textContent = toUserErrorMessage(error, en ? 'en' : 'id');
        return;
      }
      // Audit 23 Des 2026: lewat recovery link password lama tidak
      // diketahui, jadi wrap password kunci aplikasi dibuang (wrap
      // biometrik tetap); password lama tidak lagi membuka perangkat ini.
      try {
        const bio = window.__mkFeat && window.__mkFeat.biolock;
        if (bio && typeof bio.rotateBiolockPasswordWrap === 'function') {
          await bio.rotateBiolockPasswordWrap(null, pass);
        }
      } catch (_) { /* best-effort */ }
      wrap.remove();
      await showAuthNotice(
        en ? 'Password Updated' : 'Kata Sandi Diperbarui',
        en ? 'Your account password has been updated successfully.' : 'Kata sandi baru berhasil disimpan.'
      );
    };
  }

  window.__mkAuthUi = {
    safeReplaceHtml,
    createAuthTheme,
    buildAuthModeFields,
    buildAuthTour,
    bindTourInteractiveDemos,
    authTourLength: AUTH_TOUR.length,
    bindPassControls,
    focusAuthErrorField,
    showPasswordRecoveryModal,
    endRecoverySession
  };
})();
