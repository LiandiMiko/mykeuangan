-- ============================================================
-- Langkah 8 gelombang "Catat Cepat + Dipercaya" (F7):
-- instrumentasi aktivasi ANONIM milik sendiri.
--
-- Desain anonim (pagar privasi langkah 7, Privasi §7):
-- * Satu baris = (hari WIB, nama langkah funnel, hitungan).
--   TIDAK ADA user_id/email/IP/device id/fingerprint, TIDAK ADA
--   isi keuangan/kategori/nominal di tabel ini.
-- * Klien mengirim HANYA nama langkah, memakai anon key publik
--   (bukan sesi/JWT akun), jadi permintaan tidak membawa
--   identitas akun. Yang tersimpan hanya hitungan bertambah 1.
-- * Klien tidak bisa membaca baris mentah: RLS aktif tanpa
--   policy + REVOKE eksplisit. Satu-satunya jalan masuk adalah
--   RPC count_activation_step (allowlist langkah, security
--   definer); satu-satunya jalan baca adalah RPC
--   get_activation_funnel yang memeriksa is_admin().
-- * Batas jujur anti-inflasi: tanpa identitas, rate-limit per
--   orang tidak mungkin tanpa menyimpan penanda (yang justru
--   dilarang pagar anonim). Mitigasi yang ada: allowlist ketat
--   + plafon hitungan per langkah per hari (di atas plafon,
--   increment ditolak diam-diam). Angka ini penunjuk ARAH
--   funnel, bukan kebenaran mutlak — skrip jahat bisa
--   menggelembungkannya sampai plafon.
-- * Retensi: baris >400 hari dibersihkan best-effort oleh RPC
--   increment itu sendiri (agregat harian tidak perlu abadi).
--
-- Idempotent (IF NOT EXISTS / CREATE OR REPLACE), aman
-- dijalankan ulang. JANGAN diterapkan ke produksi tanpa
-- merge + persetujuan Liandi (branch+PR seperti biasa).
-- ============================================================
begin;

create table if not exists public.activation_counts (
  day   date   not null,
  step  text   not null,
  count bigint not null default 0 check (count >= 0),
  primary key (day, step)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'activation_counts_step_check'
      and conrelid = 'public.activation_counts'::regclass
  ) then
    alter table public.activation_counts
      add constraint activation_counts_step_check
      check (step in (
        'app_open', 'demo_start', 'signup_done', 'first_wallet',
        'first_transaction', 'activated', 'first_template_use',
        'telegram_connected'
      ));
  end if;
end $$;

alter table public.activation_counts enable row level security;

-- Klien tidak membaca/menulis tabel langsung sama sekali.
revoke all on table public.activation_counts from public, anon, authenticated;
grant select on table public.activation_counts to service_role;

-- Increment anonim: hanya nama langkah dari allowlist yang
-- diterima; hari ditentukan SERVER (WIB) supaya klien tidak
-- bisa menulis ke hari lain. Plafon 10000/langkah/hari adalah
-- rem anti-inflasi kasar (jauh di atas skala pengguna nyata
-- saat ini), bukan rate-limit per orang.
create or replace function public.count_activation_step(p_step text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if p_step is null or p_step not in (
    'app_open', 'demo_start', 'signup_done', 'first_wallet',
    'first_transaction', 'activated', 'first_template_use',
    'telegram_connected'
  ) then
    raise exception 'Unknown activation step';
  end if;

  insert into public.activation_counts as ac (day, step, count)
  values (v_day, p_step, 1)
  on conflict (day, step) do update
    set count = ac.count + 1
    where ac.count < 10000;

  -- Retensi agregat maks ~400 hari (best-effort, murah: PK
  -- diawali day).
  delete from public.activation_counts
  where day < v_day - 400;
end;
$$;

-- Hanya anon (klien memang mengirim dengan anon key publik,
-- bukan sesi akun). Authenticated sengaja TIDAK diberi: jalur
-- resmi tidak pernah memakai JWT pengguna.
revoke all on function public.count_activation_step(text)
  from public, authenticated;
grant execute on function public.count_activation_step(text)
  to anon;

-- Baca agregat: admin saja (pola get_cron_job_health).
-- Mengembalikan total per langkah untuk N hari terakhir
-- (dibatasi 1..400) + rincian harian 30 hari terakhir tidak
-- diperlukan panel; total per langkah cukup untuk funnel.
create or replace function public.get_activation_funnel(p_days int default 30)
returns table (
  step  text,
  total bigint
)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_days int := least(greatest(coalesce(p_days, 30), 1), 400);
  v_from date := (now() at time zone 'Asia/Jakarta')::date - (v_days - 1);
begin
  if not public.is_admin() then
    raise exception 'Forbidden';
  end if;

  return query
    with steps (step, seq) as (
      values
        ('app_open', 1), ('demo_start', 2), ('signup_done', 3),
        ('first_wallet', 4), ('first_transaction', 5),
        ('activated', 6), ('first_template_use', 7),
        ('telegram_connected', 8)
    )
    select s.step, coalesce(sum(ac.count), 0)::bigint as total
    from steps s
    left join public.activation_counts ac
      on ac.step = s.step and ac.day >= v_from
    group by s.step, s.seq
    order by s.seq;
end;
$$;

revoke all on function public.get_activation_funnel(int)
  from public, anon;
grant execute on function public.get_activation_funnel(int)
  to authenticated;

commit;
