/* global DB, escapeHtmlJS */
/* ============================================================
   SPRINT 1 UX (v3.20.34) FASE 2 — VIEW PENGATURAN
   ============================================================ */
(function (root) {
  'use strict';

  // Menampilkan nama dompet utama saat ini di baris "Dompet Utama"
  // view Pengaturan ("— nama" bila sudah diatur). Dipanggil dari
  // renderAll (web/ui-shell.js) dan dari openPrimaryWalletPicker
  // sesudah pilihan disimpan.
  function renderSettingsPrimaryWallet() {
    const el = document.getElementById('settingsPrimaryWalletName');
    if (!el) return;
    const id = (DB && DB.primaryBankWalletId) || '';
    const w = id && (DB.wallets || []).find((x) => x.id === id);
    el.textContent = w ? ' — ' + w.name : '';
  }

  Object.assign(root, { renderSettingsPrimaryWallet });
})(typeof window !== 'undefined' ? window : globalThis);
