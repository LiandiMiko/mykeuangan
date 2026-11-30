-- ============================================================
-- Cron-health admin (v3.20.31, Jalur 3 Paket Fondasi)
--
-- Masalah (audit v3.20.29 C6 / gap lama No. 3): tabel
-- cron_job_runs hanya LOGGING — tidak ada yang membaca/memonitor.
-- Admin tidak bisa melihat status cron di aplikasi, dan job
-- mk-webauthn-purge (schedule.sql, 03:00 WIB) memanggil SQL
-- langsung tanpa pernah menulis log — gagalnya tidak meninggalkan
-- jejak. Probe produksi 30 Nov 2026 membuktikan: 10 run terakhir
-- semua ok, 0 error, tapi webauthn-purge 0 baris log.
--
--   §1  Wrapper run_webauthn_purge_logged() — purge yang sama,
--       dibungkus pencatatan ke cron_job_runs (running/ok/error).
--       Best-effort: bila pencatatan gagal, purge TETAP jalan.
--   §2  RPC get_cron_job_health() — satu baris per 6 job terjadwal
--       (daftar tetap di server) + run terbaru per job via
--       LEFT JOIN LATERAL, jadi job yang belum pernah jalan tetap
--       muncul dengan NULL ("Belum pernah jalan"). Gate admin
--       server-side (public.is_admin()), pola yang sama dengan
--       get_admin_user_activity (migrasi 20261128100000).
--
-- TIDAK menyentuh: jadwal/nama job cron mana pun, logika
-- account-cleanup (fail-closed), Edge Functions, atau tabel lain.
-- Perubahan schedule.sql (badan job purge memanggil wrapper)
-- diterapkan manual via SQL Editor — lihat supabase/README.md
-- bagian "Penerapan schedule webauthn-purge (v3.20.31)".
--
-- Idempotent: CREATE OR REPLACE FUNCTION, REVOKE/GRANT aman
-- diulang. Satu transaksi (begin/commit). Tanpa to_regproc
-- ber-argumen, tanpa hmac/digest (pgcrypto ada di schema
-- extensions, bukan public).
-- ============================================================
begin;

-- §1 — Wrapper purge ber-log.
create or replace function public.run_webauthn_purge_logged()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run_id uuid;
  v_deleted integer := 0;
begin
  -- Catat run mulai (best-effort): bila INSERT log gagal, purge
  -- tetap jalan; kegagalan log hanya peringatan.
  begin
    insert into public.cron_job_runs (job, invoked_by, status)
    values ('webauthn-purge', 'cron', 'running')
    returning id into v_run_id;
  exception when others then
    raise warning 'cron_job_runs insert gagal (webauthn-purge): %', sqlerrm;
    v_run_id := null;
  end;

  begin
    v_deleted := public.purge_expired_webauthn_challenges();
  exception when others then
    -- Purge gagal: catat error (best-effort), lalu RAISE ulang
    -- supaya pg_cron ikut menandai job gagal (cron.job_run_details).
    begin
      update public.cron_job_runs
      set finished_at = now(), status = 'error', error = sqlerrm
      where id = v_run_id;
    exception when others then
      raise warning 'cron_job_runs update error gagal (webauthn-purge): %', sqlerrm;
    end;
    raise;
  end;

  begin
    update public.cron_job_runs
    set finished_at = now(), status = 'ok'
    where id = v_run_id;
  exception when others then
    raise warning 'cron_job_runs update ok gagal (webauthn-purge): %', sqlerrm;
  end;

  return v_deleted;
end;
$$;

-- Wrapper hanya dipanggil pg_cron (role postgres, pemilik job) —
-- cabut dari semua peran klien seperti purge_expired_webauthn_challenges().
-- Pelajaran Wave 4: revoke dari PUBLIC saja TIDAK mencabut grant
-- eksplisit anon, jadi revoke dari public, anon, authenticated.
revoke execute on function public.run_webauthn_purge_logged()
  from public, anon, authenticated;
grant execute on function public.run_webauthn_purge_logged()
  to service_role;

-- §2 — RPC status kesehatan cron untuk panel admin.
-- Kontrak kolom PERSIS dengan worker UI (web/ui-admin.js) —
-- jangan ubah nama kolom. Kolom `job` memakai nilai
-- cron_job_runs.job — perhatikan ejaannya (jebakan 42703 dari
-- probe: nama kolom lain dengan akhiran serupa gagal).
create or replace function public.get_cron_job_health()
returns table (
  seq              int,
  job              text,
  schedule_wib     text,
  last_started_at  timestamptz,
  last_finished_at timestamptz,
  last_status      text,
  last_error       text
)
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Forbidden';
  end if;

  return query
    with jobs (seq, job, schedule_wib) as (
      values
        (1, 'recurring', 'Setiap hari 01.00'),
        (2, 'account-cleanup', 'Setiap hari 02.00'),
        (3, 'webauthn-purge', 'Setiap hari 03.00'),
        (4, 'daily', 'Setiap hari 21.00'),
        (5, 'snapshot', 'Setiap hari 23.00'),
        (6, 'weekly', 'Minggu 20.00')
    )
    select j.seq, j.job, j.schedule_wib,
           r.started_at, r.finished_at, r.status, r.error
    from jobs j
    left join lateral (
      select c.started_at, c.finished_at, c.status, c.error
      from public.cron_job_runs c
      where c.job = j.job
      order by c.started_at desc
      limit 1
    ) r on true
    order by j.seq;
end;
$$;

-- Gate sesungguhnya di is_admin() di atas; REVOKE/GRANT ini hanya
-- menutup jalur eksekusi langsung oleh peran klien non-admin.
revoke all on function public.get_cron_job_health()
  from public, anon;
grant execute on function public.get_cron_job_health()
  to authenticated;

commit;
