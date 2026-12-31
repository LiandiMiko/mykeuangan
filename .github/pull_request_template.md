## Ringkasan

<!-- Diff tree / call tree singkat: apa yang berubah dan di mana. -->

## Bukti

- **Sebelum:**
- **Sesudah:**
- Tes penuh: UTC `__/__`, Asia/Jakarta `__/__` (commit `_______`)
- Review keamanan independen: temuan → status (lihat catatan audit)

## Bahaya merge

**Door:** one-way / two-way
**Blast radius:**

## Daftar periksa (AGENTS.md)

- [ ] Branch dari `origin/main` terbaru; versi baru > versi `origin/main`
- [ ] Tidak ada transaksi yang tercatat otomatis
- [ ] Teks UI ID + EN di `src/i18n.html`; `data-action`; data pengguna di-escape
- [ ] Modul baru dimuat malas; precache dihitung ulang
- [ ] Kartu "Yang Baru" + tombol Lihat terdaftar; catatan `anti-slop/audit-NNN-*.md` lengkap (implementasi, review keamanan, verifikasi, pemulihan)
- [ ] Migrasi: stempel lebih baru dari yang terpasang, manifest + langkah di `docs/SETUP.md`; perubahan produksi hanya atas izin pemilik
- [ ] `docs/SERAH-TERIMA.md` diperbarui
