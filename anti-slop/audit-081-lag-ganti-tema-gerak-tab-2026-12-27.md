# Audit 081 — Lag menetap sesudah ganti tema dan gerak pindah tab (v3.26.1)

Baseline: `246ce60` (merge PR #97, v3.26.0 live di web). Laporan pemilik 27 Des 2026 sesudah memasang APK v3.26.0: "ketika ganti tema lag dulu, harus di-close lalu dibuka kembali baru normal lagi", dan "animasinya juga masih flat".

## Temuan dan implementasi

| ID | Temuan | Perubahan |
|---|---|---|
| AUDIO-CTX | Di web headless, ganti tema Pink → Pixel → Ramp → Forest tidak meninggalkan animasi tak berujung, loop `requestAnimationFrame`, timer, atau grafik yang menumpuk. Bedanya di perangkat: backsound Pixel membuat `AudioContext` yang tetap `running` selamanya sesudah musik atau efek klik berhenti. Di Android konteks itu menjalankan thread audio prioritas tinggi (memproses hening) sampai aplikasi ditutup. | `ui-pixel-bgm.js`: konteks di-`suspend` 250 ms sesudah musik berhenti (langsung, pudar, atau tanpa sumber) dan sesudah efek klik selesai; `startPlayback`/`playSfx` membatalkan jadwal itu lalu `resume`. |
| MOTION | Sesudah perbaikan lag pindah tab (v3.26.0), masuk tab hanya geser 16 px dari opacity 0,55: terasa datar. | Masuk tab: dari opacity 0,2, geser searah tab 24 px, skala 0,99, kurva `cubic-bezier(0.16, 1, 0.3, 1)` 300 ms (Pink/Biru/Pixel tetap punya profil sendiri). Judul halaman (anak pertama, elemen ringan) menyusul 70 ms kemudian lewat WAAPI. Kartu berat tidak dianimasikan per elemen. |

## Status verifikasi

| Pemeriksaan | Status |
|---|---|
| Chrome dengan interaksi nyata: di Pixel `running` + musik bunyi; pindah ke Forest dulu `running`, kini `suspended`; kembali ke Pixel `running` dan musik bunyi lagi | PASS |
| Pindah tab cepat (CPU 6x, seed 5.000) dengan gerak baru: frame macet 610-784 ms, frame terburuk 150-183 ms, setara perbaikan v3.26.0; lapisan judul tidak menambah biaya terukur (dengan 712-784 ms, tanpa 785-1.093 ms) | PASS |
| Suite Node penuh checkout LF, TZ=UTC dan TZ=Asia/Jakarta | PASS |
| E2E Playwright lokal (Chrome terpasang) 14/15 | PASS |
| `perf-gate` ganti tema lokal | FAIL lokal, juga gagal pada build `main` di mesin yang sama; lulus di CI |

## Belum diverifikasi

- Hilangnya lag sesudah ganti tema di HP fisik (APK). Reproduksi audio di atas memakai Chrome desktop.
- Rasa gerak masuk tab di HP fisik dan di tema Ramp.
