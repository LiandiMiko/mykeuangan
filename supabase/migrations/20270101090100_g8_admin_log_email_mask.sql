-- Kandidat untuk regresi sintetis sebelum izin migrasi. Tidak diterapkan oleh deploy.
-- Sesudah dipasang lewat apply_migration (nama g8_admin_log_email_mask),
-- berkas ini pindah ke
-- supabase/migrations/20270101090100_g8_admin_log_email_mask.sql tanpa
-- perubahan isi, dengan ledger di manifest.
--
-- Gelombang 8 paket B: email di log admin (UU PDP, minimisasi data).
--
-- admin_audit_logs dan admin_notifications menyimpan email utuh pelaku
-- dan target, dan tidak pernah dihapus. Baris BARU sekarang menyimpan:
-- - email tersamar `a***@domain` di kolom lama (actor_email,
--   target_email), dan email di title/body notifikasi ikut tersamar;
-- - SHA-256 heksadesimal dari lower(trim(email)) di kolom *_email_sha256,
--   supaya admin masih bisa mencocokkan "apakah email X pernah muncul di
--   log" tanpa menyimpan alamatnya.
-- Hash sengaja tanpa pepper: pepper butuh rahasia di Vault yang belum ada
-- dan tidak boleh ditaruh di repo. Akibatnya hash ini pseudonim, bukan
-- anonim: siapa pun yang membaca tabel dan sudah tahu sebuah alamat bisa
-- mencocokkannya. Ini sama dengan kemampuan admin hari ini (mencari
-- pengguna aktif lewat profiles), jadi tidak menambah akses.
--
-- Satu sumber untuk semua penulis: penyamaran dilakukan trigger BEFORE
-- INSERT, jadi admin_log_action(), advance_dormancy() dan Edge Function
-- tidak perlu diubah. Trigger penyamaran dinamai
-- trg_admin_audit_logs_0_mask_email supaya jalan SEBELUM
-- trg_admin_audit_logs_hash_chain (Postgres menjalankan trigger BEFORE
-- dengan urutan nama). Hash chain dihitung dari nilai yang sudah
-- tersamar, rumusnya tidak berubah, dan verify_admin_audit_log_chain()
-- tetap cocok untuk baris lama maupun baru. Baris lama tidak diubah
-- (append-only tetap utuh); kolom hash baris lama NULL.
-- Panel admin tetap mencari pengguna aktif lewat profiles.
begin;
set local lock_timeout = '5s';

create or replace function public.mask_email(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_email is null then null
    when btrim(p_email) ~ '^[^@[:space:]]+@[^@[:space:]]+$'
      then substr(btrim(p_email), 1, 1) || '***@' || split_part(btrim(p_email), '@', 2)
    else p_email
  end
$$;

create or replace function public.email_sha256(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_email is not null and btrim(p_email) ~ '^[^@[:space:]]+@[^@[:space:]]+$'
         and btrim(p_email) !~ '^[^@]\*\*\*@'
      then encode(extensions.digest(lower(btrim(p_email)), 'sha256'), 'hex')
    else null
  end
$$;

create or replace function public.mask_emails_in_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.regexp_replace(
    p_text,
    '([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+)',
    '\1***@\2', 'g')
$$;

revoke all on function public.mask_email(text) from public, anon;
revoke all on function public.email_sha256(text) from public, anon;
revoke all on function public.mask_emails_in_text(text) from public, anon;
grant execute on function public.mask_email(text) to authenticated, service_role;
grant execute on function public.email_sha256(text) to service_role;
grant execute on function public.mask_emails_in_text(text) to service_role;

alter table public.admin_audit_logs add column if not exists actor_email_sha256 text;
alter table public.admin_audit_logs add column if not exists target_email_sha256 text;
alter table public.admin_notifications add column if not exists target_email_sha256 text;

create or replace function public.mask_admin_audit_log_emails()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.actor_email_sha256 := public.email_sha256(new.actor_email);
  new.target_email_sha256 := public.email_sha256(new.target_email);
  new.actor_email := public.mask_email(new.actor_email);
  new.target_email := public.mask_email(new.target_email);
  return new;
end;
$$;
revoke all on function public.mask_admin_audit_log_emails() from public, anon, authenticated;

drop trigger if exists trg_admin_audit_logs_0_mask_email on public.admin_audit_logs;
create trigger trg_admin_audit_logs_0_mask_email
  before insert on public.admin_audit_logs
  for each row execute function public.mask_admin_audit_log_emails();

create or replace function public.mask_admin_notification_emails()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.target_email_sha256 := public.email_sha256(new.target_email);
  new.target_email := public.mask_email(new.target_email);
  new.title := public.mask_emails_in_text(new.title);
  new.body := public.mask_emails_in_text(new.body);
  return new;
end;
$$;
revoke all on function public.mask_admin_notification_emails() from public, anon, authenticated;

drop trigger if exists trg_admin_notifications_0_mask_email on public.admin_notifications;
create trigger trg_admin_notifications_0_mask_email
  before insert on public.admin_notifications
  for each row execute function public.mask_admin_notification_emails();

comment on column public.admin_audit_logs.actor_email is
  'Sejak Gelombang 8: email tersamar (a***@domain) untuk baris baru; baris lama tidak diubah (append-only).';
comment on column public.admin_audit_logs.target_email is
  'Sejak Gelombang 8: email tersamar (a***@domain) untuk baris baru; baris lama tidak diubah (append-only).';
comment on column public.admin_audit_logs.target_email_sha256 is
  'SHA-256 hex lower(trim(email)) tanpa pepper; pseudonim untuk pencocokan, bukan anonim.';
comment on column public.admin_notifications.target_email_sha256 is
  'SHA-256 hex lower(trim(email)) tanpa pepper; pseudonim untuk pencocokan, bukan anonim.';

commit;
