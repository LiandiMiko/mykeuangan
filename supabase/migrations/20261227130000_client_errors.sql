-- Gelombang 2 v3.28: pencatat error klien (observability).
--
-- Latar: error JavaScript di web/APK hanya terlihat bila pengguna
-- melapor. Tabel ini menampung ringkasan error dari
-- web/client-error-reporter.js supaya admin melihat regresi lebih dulu.
--
-- Batas privasi (tanpa PII, tanpa isi transaksi):
--   * pesan dipotong 300 karakter, stack 2.000, sumber 200;
--   * email, token mirip JWT, string acak panjang, dan deret angka
--     >= 4 digit (nominal, nomor telepon) di PESAN diganti penanda;
--   * query string dan fragmen URL (skema://...) dibuang dari pesan,
--     sumber, dan stack (callback OAuth membawa token di fragmen);
--   * stack hanya menyimpan baris frame ("    at ..." V8 atau
--     "fn@url:baris:kolom" Firefox/Safari); baris "Nama: pesan" di awal
--     stack V8 (salinan pesan mentah sebelum disaring) dibuang;
--   * tidak ada user agent, IP, atau payload transaksi.
--
-- Akses:
--   * INSERT hanya lewat RPC log_client_error (SECURITY DEFINER karena
--     klien tidak punya grant INSERT). EXECUTE hanya authenticated;
--     anon ditolak (klien diam saja).
--   * SELECT hanya admin aktif (policy is_admin) dan service_role.
--   * Batas laju per pengguna: 10 baris per menit, 200 per 24 jam.
--     pg_try_advisory_xact_lock per pengguna: request paralel yang kalah
--     lock langsung ditolak (false), tidak antre. Lock + batas laju
--     dicek SEBELUM regex penyaring dijalankan, jadi spam yang sudah
--     melewati batas tidak membakar CPU regex.
--   * Payload mentah > 16 KB ditolak utuh (return false).
--
-- Retensi 30 hari lewat public.purge_cron_logs (migrasi 20261227130200).
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS.
begin;

create table if not exists public.client_errors (
  id          bigint generated always as identity primary key,
  user_id     uuid references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  kind        text not null,
  message     text not null,
  stack       text,
  source      text,
  line        integer,
  col         integer,
  app_version text,
  platform    text,
  fingerprint text,
  constraint client_errors_kind_check
    check (kind in ('error', 'unhandledrejection')),
  constraint client_errors_size_check
    check (char_length(message) <= 300
       and char_length(coalesce(stack, '')) <= 2000
       and char_length(coalesce(source, '')) <= 200
       and char_length(coalesce(app_version, '')) <= 32
       and char_length(coalesce(fingerprint, '')) <= 64),
  constraint client_errors_platform_check
    check (platform is null or platform in ('web', 'android', 'ios'))
);

create index if not exists client_errors_user_time_idx
  on public.client_errors (user_id, created_at desc);
create index if not exists client_errors_created_at_idx
  on public.client_errors (created_at);

alter table public.client_errors enable row level security;

drop policy if exists client_errors_admin_select on public.client_errors;
create policy client_errors_admin_select
  on public.client_errors for select
  to authenticated
  using ((select public.is_admin()));

revoke all on table public.client_errors from public, anon, authenticated;
grant select on table public.client_errors to authenticated;
grant select, delete on table public.client_errors to service_role;

-- Penyaring teks bebas. p_digits=true juga mengganti deret angka
-- >= 4 digit (dipakai untuk pesan, bukan stack: nomor baris/kolom
-- stack tetap berguna untuk debug dan bukan data pengguna).
create or replace function public.client_error_scrub(p_text text, p_max integer, p_digits boolean)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := p_text;
begin
  if v is null then
    return null;
  end if;
  v := pg_catalog.left(v, 8000);
  v := pg_catalog.regexp_replace(
    v, '([a-z][a-z0-9+.-]*://[^[:space:]?#)''"]*)[?#][^[:space:])''"]*', '\1', 'gi');
  v := pg_catalog.regexp_replace(v, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g');
  v := pg_catalog.regexp_replace(v, 'eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+){1,2}', '[token]', 'g');
  v := pg_catalog.regexp_replace(v, '[A-Za-z0-9_-]{32,}', '[token]', 'g');
  if p_digits then
    v := pg_catalog.regexp_replace(v, '[0-9][0-9.,]{2,}[0-9]', '[n]', 'g');
  end if;
  v := pg_catalog.btrim(v);
  if v = '' then
    return null;
  end if;
  return pg_catalog.left(v, p_max);
end;
$$;

revoke all on function public.client_error_scrub(text, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.client_error_scrub(text, integer, boolean)
  to service_role;

-- Hanya baris frame stack: V8 "    at fn (url:1:2)" dan Firefox/Safari
-- "fn@url:1:2". Baris lain (pesan "TypeError: ...", teks bebas) dibuang
-- sebelum client_error_scrub. Sama dengan filter di
-- web/client-error-reporter.js (stackFrames).
create or replace function public.client_error_stack_frames(p_stack text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.string_agg(t.line, E'\n' order by t.n)
  from pg_catalog.regexp_split_to_table(
         pg_catalog.replace(pg_catalog.left(p_stack, 8000), E'\r', ''), E'\n')
       with ordinality as t(line, n)
  where t.line ~ '^[[:space:]]+at[[:space:]]'
     or t.line ~ '^[^[:space:]]*@[^[:space:]]*:[0-9]+:[0-9]+$';
$$;

revoke all on function public.client_error_stack_frames(text)
  from public, anon, authenticated;
grant execute on function public.client_error_stack_frames(text)
  to service_role;

create or replace function public.log_client_error(
  p_kind        text,
  p_message     text,
  p_stack       text default null,
  p_source      text default null,
  p_line        integer default null,
  p_col         integer default null,
  p_app_version text default null,
  p_platform    text default null,
  p_fingerprint text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_per_min   constant integer := 10;
  v_per_day   constant integer := 200;
  v_max_bytes constant integer := 16384;
  v_message   text;
  v_version   text;
  v_platform  text;
  v_finger    text;
begin
  if v_uid is null or not public.is_active_user() then
    return false;
  end if;
  if p_kind is null or p_kind not in ('error', 'unhandledrejection') then
    return false;
  end if;
  if coalesce(pg_catalog.octet_length(p_message), 0)
     + coalesce(pg_catalog.octet_length(p_stack), 0)
     + coalesce(pg_catalog.octet_length(p_source), 0)
     + coalesce(pg_catalog.octet_length(p_app_version), 0)
     + coalesce(pg_catalog.octet_length(p_platform), 0)
     + coalesce(pg_catalog.octet_length(p_fingerprint), 0) > v_max_bytes then
    return false;
  end if;

  if not pg_catalog.pg_try_advisory_xact_lock(
       pg_catalog.hashtextextended('client_errors:' || v_uid::text, 0)) then
    return false;
  end if;

  if (select count(*) from public.client_errors e
       where e.user_id = v_uid
         and e.created_at > pg_catalog.now() - interval '1 minute') >= v_per_min then
    return false;
  end if;
  if (select count(*) from public.client_errors e
       where e.user_id = v_uid
         and e.created_at > pg_catalog.now() - interval '24 hours') >= v_per_day then
    return false;
  end if;

  v_message := public.client_error_scrub(p_message, 300, true);
  if v_message is null then
    return false;
  end if;

  v_version := case when p_app_version ~ '^[0-9A-Za-z.+-]{1,32}$' then p_app_version end;
  v_platform := case when p_platform in ('web', 'android', 'ios') then p_platform end;
  v_finger := case when p_fingerprint ~ '^[a-z0-9]{1,64}$' then p_fingerprint end;

  insert into public.client_errors
    (user_id, kind, message, stack, source, line, col, app_version, platform, fingerprint)
  values (
    v_uid,
    p_kind,
    v_message,
    public.client_error_scrub(public.client_error_stack_frames(p_stack), 2000, false),
    public.client_error_scrub(p_source, 200, false),
    case when p_line between 0 and 10000000 then p_line end,
    case when p_col between 0 and 10000000 then p_col end,
    v_version,
    v_platform,
    v_finger
  );
  return true;
end;
$$;

revoke all on function public.log_client_error(text, text, text, text, integer, integer, text, text, text)
  from public, anon;
grant execute on function public.log_client_error(text, text, text, text, integer, integer, text, text, text)
  to authenticated;

commit;
