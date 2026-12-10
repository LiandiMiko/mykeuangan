-- ============================================================
-- Langkah 6 gelombang "Catat Cepat + Dipercaya" (F2):
-- penanda anti-dobel pengingat opt-in bot Telegram.
--
-- Masalah: job pengingat berjalan tiap jam (pg_cron ->
-- telegram-bot job 'reminders') dan job lama 'daily'/'weekly'
-- bisa tumpang tindih dengannya selama jadwal lama belum
-- diganti. Tanpa penanda atomik, satu pengingat bisa terkirim
-- dua kali — spam, persis yang dilarang pagar F2.
--
-- Bentuk: satu baris per (user_id, kind, period_key). Edge
-- function MENGKLAIM baris ini (INSERT) sebelum mengirim;
-- yang kalah primary key tidak mengirim. period_key dibuat
-- logika murni reminders.ts, mis. 'weekly:2026-W50',
-- 'nudge:2026-W50' (maks 1x/minggu), 'bill:2026-12-13:...',
-- 'haul:2027-01-01:h7', 'test:2026-12-10:3' (uji kirim).
-- Bila tabel ini belum terpasang, edge function fail-closed:
-- pengingat tidak dikirim sama sekali.
--
-- Akses: HANYA service_role (edge function). RLS aktif tanpa
-- policy anon/authenticated + REVOKE eksplisit (pola
-- cron_job_runs 20261128010000), jadi klien tidak bisa membaca
-- atau memalsukan penanda untuk memicu/memblokir pengingat.
-- Baris >180 hari dibersihkan best-effort oleh job itu sendiri.
--
-- Pengaturan opt-in-nya sendiri TIDAK butuh migrasi: hidup di
-- settings per pengguna (key 'reminderSettings', RLS own-rows,
-- pola langkah 2-5). Migrasi ini hanya penanda terkirim.
--
-- Idempotent (IF NOT EXISTS / DO block), aman dijalankan ulang.
-- ============================================================
begin;

create table if not exists public.reminder_deliveries (
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null,
  period_key text not null,
  chat_id    bigint,
  sent_at    timestamptz not null default now(),
  primary key (user_id, kind, period_key)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'reminder_deliveries_kind_check'
      and conrelid = 'public.reminder_deliveries'::regclass
  ) then
    alter table public.reminder_deliveries
      add constraint reminder_deliveries_kind_check
      check (kind in ('weekly', 'bill', 'nudge', 'haul', 'test'));
  end if;
end $$;

create index if not exists reminder_deliveries_sent_at_idx
  on public.reminder_deliveries (sent_at);

alter table public.reminder_deliveries enable row level security;

revoke all on table public.reminder_deliveries from public, anon, authenticated;
grant select, insert, delete on table public.reminder_deliveries to service_role;

-- Panel kesehatan cron admin: job daily/weekly lama diganti
-- reminders (tiap jam, opt-in) — daftar pantau diperbarui supaya
-- panel tidak selamanya menampilkan daily/weekly basi dan
-- reminders yang sehat tidak terlihat. Badan fungsi sama persis
-- dengan migrasi 20261130010000 kecuali daftar job-nya.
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
        (4, 'reminders', 'Tiap jam (opt-in)'),
        (5, 'snapshot', 'Setiap hari 23.00')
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

revoke all on function public.get_cron_job_health()
  from public, anon;
grant execute on function public.get_cron_job_health()
  to authenticated;

commit;
