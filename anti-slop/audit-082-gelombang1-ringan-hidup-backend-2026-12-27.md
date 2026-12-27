# Audit 082 — Gelombang 1 roadmap audit: ringan & hidup + backend cepat (v3.27.0)

Baseline: `a6ce560` (main, v3.26.1). Sumber: audit/brainstorm Konoha 27 Des 2026 (@jonin frontend, @anbu backend), rencana 5 gelombang disetujui pemilik (Gate 1). Gelombang ini dikerjakan @jonin dan @anbu di worktree terpisah, keamanan diperiksa @akatsuki, diintegrasikan parent.

## Implementasi

| ID | Perubahan |
|---|---|
| BLUR-HP | Latar dialog Swal, bilah Simpan form, tombol hero tanpa `backdrop-filter` di <1024 px dan `.mk-native-app` (scrim lebih pekat); gumpalan hero `blur-2xl` diganti gradien radial. Desktop tetap blur. |
| GESTUR | Lembar Swal bisa diseret turun (pointer events + transform, ambang 30%/140 px atau kibasan >0,5 px/ms, pantul balik; dialog `allowOutsideClick:false` tetap tidak tertutup). Tarik-refresh elastis (`dy*0.5`, ikon berputar, putaran min 600 ms); bug pengecek sidebar yang membuatnya tidak pernah aktif di HP diperbaiki. |
| KATEGORI | Helper `txCategoryVisual` (18 grup, kata kunci aturan otomatis, cocok per kata utuh, cache per kategori); ikon hanya dari subset Phosphor + `DYNAMIC_ICONS`. Builder baris Dashboard/Histori disatukan (`root.buildTxRowHtml`). |
| VT | View Transitions dievaluasi dan TIDAK dipakai: callback async melanggar kontrak `switchView` sinkron, dan eksperimen memperburuk frame terburuk (349-881 ms). Masuk view tetap satu lapisan CSS. |
| HAPUS-FLIP | `exitItem`: transform/opacity lalu celah ditutup FLIP `translateY` maks 8 baris; `done()` tetap tepat sekali. |
| CHART | Animasi Chart.js maks 400 ms, mati di APK dan reduced-motion. |
| RLS | 19 policy memakai `(select public.is_active_user())` (initplan), semantik identik (migrasi `20261227090000`). |
| DEL-LOCK | `delete-account`: 5 kegagalan password / 15 menit per pengguna, dicatat sebelum `signInWithPassword` di bawah advisory lock, fail-closed (migrasi `20261227090100`); pesan error GoTrue mentah diganti generik + `code: 'user_delete_failed'` (catatan review akatsuki). |
| RPC-V2 | `add_transaction_v2` / `update_transaction_v2` / `sync_current_period_for_date` (SECURITY INVOKER, kunci baris + cek versi, periode dihitung server). Klien memakai RPC, kembali ke jalur lama hanya bila fungsi belum ada (migrasi `20261227090200`). |
| REPO-CI | `.gitattributes` (`* text=auto eol=lf` + biner); GitHub Actions ke major node24 (checkout v5, setup-node v5, setup-java v5, cache v5, gradle v5, upload v6, download v7, pages v6/v5/v5), tetap pin SHA, `cache: npm` di deploy. |

## Status verifikasi

| Pemeriksaan | Status |
|---|---|
| Review keamanan @akatsuki atas lockout, RLS, RPC v2 | PASS (tidak ada critical/high/medium) |
| Regresi SQL di Postgres 17 lokal (fresh-feature + upgrade-v32052), migrasi dijalankan dua kali | PASS |
| Suite Node penuh checkout LF, UTC + WIB | PASS (1582/1582) |
| Produksi: 3 migrasi terpasang (buku besar `20261227115219`, `20261227115755`, `20261227115955`), `delete-account` v17 `verify_jwt` aktif | PASS |
| Produksi: 19 policy terbungkus initplan, 0 tersisa; tabel percobaan RLS aktif; RPC lockout hanya service_role; RPC v2 authenticated, bukan anon | PASS |
| Cek fungsional Chrome 390x844 touch: scrim tanpa blur, seret tutup/pantul, tarik-refresh, hapus baris FLIP, Chart 400 ms | PASS |
| perf-ab CPU 6x: blocking tidak regresi (1354 vs 1357 ms median di mesin sibuk) | PASS |
| `perf-gate` ganti tema lokal | FAIL lokal (juga pada baseline di mesin yang sama); lulus di CI |

## Belum diverifikasi

- Seret lembar dan tarik-refresh di WebView Android fisik.
- Penghematan latensi RPC v2 di jaringan nyata Indonesia → Sydney.
- Catatan low review: tebak password langsung ke endpoint GoTrue tetap hanya dibatasi rate limit per IP Supabase Auth (bawaan, di luar aplikasi).
