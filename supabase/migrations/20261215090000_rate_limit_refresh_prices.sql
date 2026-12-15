-- S1 (audit 15 Des 2026): rate limit refresh_prices per pengguna.
--
-- Sebelumnya pengguna aktif bisa memanggil job refresh_prices
-- (telegram-bot/jobs.ts handleJob) tanpa batas: tiap panggilan
-- memicu fetch CoinGecko/currency-api/Binance dari server dan
-- update massal baris assets miliknya. Satu akun nakal bisa
-- membakar kuota API harga bersama untuk semua pengguna.
--
-- Desain: satu baris per pengguna berisi klaim terakhir. RPC
-- claim_refresh_prices_slot() mengklaim slot secara ATOMIK
-- (insert ... on conflict do update ... where klaim lama sudah
-- >= 5 menit): dua panggilan bersamaan hanya satu yang menang,
-- yang lain menerima allowed=false + sisa detik tunggu. Jam
-- ditentukan server (now()), bukan klien.
--
-- Hanya service_role (Edge Function) yang boleh memanggil RPC:
-- pengguna tidak bisa mengklaim/mengintip slot orang lain, dan
-- user_id datang dari JWT yang sudah diverifikasi handler.
-- Jalur cron (x-cron-secret) TIDAK melewati RPC ini — refresh
-- terjadwal untuk semua pengguna tetap jalan seperti biasa.
--
-- Idempotent (IF NOT EXISTS / CREATE OR REPLACE), aman
-- dijalankan ulang. JANGAN diterapkan ke produksi tanpa
-- persetujuan Liandi (branch+PR; lihat docs/ROTASI-KUNCI.md).
begin;

create table if not exists public.refresh_prices_rate_limits (
  user_id         uuid primary key
                    references auth.users(id) on delete cascade,
  last_claimed_at timestamptz not null default now()
);

alter table public.refresh_prices_rate_limits enable row level security;

-- Klien tidak membaca/menulis tabel langsung sama sekali.
revoke all on table public.refresh_prices_rate_limits
  from public, anon, authenticated;
grant select on table public.refresh_prices_rate_limits to service_role;

-- Klaim atomik 1x per 5 menit per pengguna.
-- CATATAN PL/pgSQL: RETURNS TABLE membuat allowed/
-- retry_after_seconds menjadi variabel OUT — semua rujukan
-- kolom di bawah WAJIB berkualifikasi alias (r.), kalau tidak
-- Postgres melempar 42702 ambiguous (pelajaran hotfix P0).
create or replace function public.claim_refresh_prices_slot(p_user_id uuid)
returns table (
  allowed             boolean,
  retry_after_seconds int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claimed_at timestamptz;
  v_last_at    timestamptz;
begin
  if p_user_id is null then
    raise exception 'p_user_id wajib diisi';
  end if;

  insert into public.refresh_prices_rate_limits as r (user_id, last_claimed_at)
  values (p_user_id, now())
  on conflict (user_id) do update
    set last_claimed_at = now()
    where r.last_claimed_at <= now() - interval '5 minutes'
  returning r.last_claimed_at into v_claimed_at;

  if v_claimed_at is not null then
    return query select true, 0;
    return;
  end if;

  -- Klaim ditolak: baris pasti ada (konflik yang tidak ter-update).
  select r.last_claimed_at into v_last_at
    from public.refresh_prices_rate_limits r
   where r.user_id = p_user_id;

  return query select
    false,
    least(300, greatest(1,
      ceil(extract(epoch from
        (v_last_at + interval '5 minutes' - now())))::int));
end;
$$;

revoke all on function public.claim_refresh_prices_slot(uuid)
  from public, anon, authenticated;
grant execute on function public.claim_refresh_prices_slot(uuid)
  to service_role;

commit;
