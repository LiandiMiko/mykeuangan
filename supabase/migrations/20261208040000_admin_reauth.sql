-- ============================================================
-- Gelombang 6 update besar — re-auth segar operasi admin destruktif.
--
-- Operasi admin berbahaya (delete_user, set_user_role,
-- set_user_status, unlink_telegram, reset_password) tidak lagi
-- cukup bermodal sesi login lama: wajib BUKTI SEGAR sekali pakai
-- yang diterbitkan server setelah admin membuktikan ulang
-- identitasnya (password sendiri / assertion WebAuthn / token
-- OAuth segar akun Google-only, ≤10 menit), terikat pada
-- actor + aksi + target + detail (nilai role/status baru, atau
-- hash SHA-256 password baru untuk reset_password), kedaluwarsa
-- 5 menit, dan dikonsumsi atomik (used_at) oleh Edge Function
-- admin-user-ops / admin-password SEBELUM mutasi apa pun.
--
-- Tabel baru:
--   * admin_reauth_proofs  — bukti; hanya HASH token yang disimpan
--     (token mentah 32 byte acak hanya hidup di respons penerbitan
--     dan satu request pemakaian; bocornya tabel tidak memberi
--     token yang bisa dipakai).
--   * admin_reauth_attempts — jejak percobaan sukses/gagal untuk
--     rate-limit/lockout (≥5 gagal/15 menit → re-auth dikunci
--     sampai jendela lewat; tidak pernah permanen) + forensik.
-- Keduanya deny-all untuk klien (RLS policy false + revoke dari
-- public, anon, authenticated — pelajaran Wave 4: revoke PUBLIC
-- saja tidak mencabut grant eksplisit anon). Hanya service_role
-- (Edge Function) yang menyentuhnya.
--
-- webauthn_challenges diperluas: purpose 'admin_reauth' membawa
-- admin_action + target_user_id + detail, sehingga assertion yang
-- diverifikasi fungsi webauthn menerbitkan bukti yang terikat
-- persis pada operasi yang diminta saat challenge diterbitkan —
-- klien tidak bisa menukar aksi/target setelah tanda tangan.
--
-- admin_log_action: allowlist ditambah reauth_failed /
-- reauth_lockout supaya kegagalan verifikasi ulang tercatat di
-- audit admin yang sama (badan fungsi identik Sprint 1
-- 20261130120000 selain regex allowlist).
--
-- Bypass ditutup: admin_unlink_user_telegram() sebelumnya bisa
-- dipanggil langsung authenticated (admin) tanpa Edge Function —
-- jalur itu melewati re-auth. EXECUTE dicabut dari authenticated;
-- unlink resmi hanya lewat admin-user-ops (service_role) yang
-- mewajibkan bukti segar. Fungsi tidak di-drop supaya riwayat/
-- pemanggil service_role lama tidak patah diam-diam.
-- ============================================================

begin;

-- ---------- 1. Bukti re-auth sekali pakai ----------
create table if not exists public.admin_reauth_proofs (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  actor_user_id uuid not null references auth.users (id) on delete cascade,
  action text not null check (action in (
    'delete_user', 'set_user_role', 'set_user_status',
    'unlink_telegram', 'reset_password'
  )),
  -- Tanpa FK ke auth.users: target delete_user memang akan hilang;
  -- bukti tidak boleh ikut ter-cascade sebelum sempat dikonsumsi,
  -- dan penghapusan target tidak boleh terhalang baris bukti.
  target_user_id uuid not null,
  detail text not null default '',
  method text not null check (method in ('password', 'webauthn', 'oauth')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists admin_reauth_proofs_actor_idx
  on public.admin_reauth_proofs (actor_user_id, created_at desc);
create index if not exists admin_reauth_proofs_expires_idx
  on public.admin_reauth_proofs (expires_at);

-- ---------- 2. Jejak percobaan (rate-limit + forensik) ----------
create table if not exists public.admin_reauth_attempts (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null references auth.users (id) on delete cascade,
  method text not null check (method in ('password', 'webauthn', 'oauth')),
  success boolean not null,
  action text not null default '',
  target_user_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists admin_reauth_attempts_actor_time_idx
  on public.admin_reauth_attempts (actor_user_id, created_at desc);

-- ---------- 3. RLS deny-all + grant service_role saja ----------
alter table public.admin_reauth_proofs enable row level security;
alter table public.admin_reauth_attempts enable row level security;

drop policy if exists admin_reauth_proofs_none on public.admin_reauth_proofs;
create policy admin_reauth_proofs_none
  on public.admin_reauth_proofs for all
  using (false) with check (false);

drop policy if exists admin_reauth_attempts_none on public.admin_reauth_attempts;
create policy admin_reauth_attempts_none
  on public.admin_reauth_attempts for all
  using (false) with check (false);

revoke all on table public.admin_reauth_proofs from public, anon, authenticated;
revoke all on table public.admin_reauth_attempts from public, anon, authenticated;
grant all on table public.admin_reauth_proofs to service_role;
grant all on table public.admin_reauth_attempts to service_role;

-- ---------- 4. Challenge WebAuthn terikat aksi admin ----------
alter table public.webauthn_challenges
  add column if not exists admin_action text,
  add column if not exists target_user_id uuid,
  add column if not exists detail text not null default '';

alter table public.webauthn_challenges
  drop constraint if exists webauthn_challenges_purpose_check;
alter table public.webauthn_challenges
  add constraint webauthn_challenges_purpose_check
  check (purpose in ('enrollment', 'assertion', 'admin_reauth'));

-- Challenge admin_reauth wajib membawa ikatan lengkap; purpose lain
-- tidak boleh menyelundupkan ikatan (defense in depth — penerbitan
-- di Edge Function juga memvalidasi).
alter table public.webauthn_challenges
  drop constraint if exists webauthn_challenges_admin_binding_check;
alter table public.webauthn_challenges
  add constraint webauthn_challenges_admin_binding_check
  check (
    (purpose = 'admin_reauth'
      and admin_action in (
        'delete_user', 'set_user_role', 'set_user_status',
        'unlink_telegram', 'reset_password')
      and target_user_id is not null)
    or (purpose <> 'admin_reauth' and admin_action is null)
  );

-- ---------- 5. Audit: kegagalan re-auth ikut tercatat ----------
create or replace function public.admin_log_action(
  p_action text,
  p_target_user_id uuid default null,
  p_target_email text default '',
  p_details jsonb default '{}'::jsonb,
  p_actor_user_id uuid default null,
  p_actor_email text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid;
  v_actor_email text := '';
  v_action text := btrim(coalesce(p_action, ''));
begin
  if v_action !~ '^(role_(user|admin)|status_(active|suspended)|unlink_telegram|delete_user|reset_password|reauth_failed|reauth_lockout)$' then
    raise exception 'Aksi audit tidak dikenal: %', left(v_action, 60);
  end if;

  if auth.role() = 'service_role' then
    if p_actor_user_id is null then
      raise exception 'admin_log_action via service_role wajib menyertakan p_actor_user_id.';
    end if;
    select email into v_actor_email
      from public.profiles
     where id = p_actor_user_id
       and role = 'admin'
       and status = 'active';
    if not found then
      raise exception 'admin_log_action via service_role: actor bukan admin aktif.';
    end if;
    v_actor_id := p_actor_user_id;
  else
    if not public.is_admin() then
      raise exception 'Hanya admin aktif yang dapat mencatat audit log.';
    end if;
    v_actor_id := auth.uid();
    select coalesce(email, '') into v_actor_email from public.profiles where id = v_actor_id;
  end if;

  insert into public.admin_audit_logs (
    actor_user_id, actor_email, action, target_user_id, target_email, details
  ) values (
    v_actor_id, coalesce(v_actor_email, ''), v_action,
    p_target_user_id, left(coalesce(p_target_email, ''), 160), coalesce(p_details, '{}'::jsonb)
  );
end;
$$;

-- Gelombang 6: authenticated TIDAK lagi diberi EXECUTE — klien
-- tidak mencatat audit sendiri; hanya Edge Function
-- (service_role) yang boleh, supaya sesi admin yang dicuri tidak
-- bisa menyisipkan baris audit palsu.
revoke all on function public.admin_log_action(text, uuid, text, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_log_action(text, uuid, text, jsonb, uuid, text) to service_role;

-- ---------- 6. Tutup bypass RPC unlink langsung ----------
revoke all on function public.admin_unlink_user_telegram(uuid) from public, anon, authenticated;
grant execute on function public.admin_unlink_user_telegram(uuid) to service_role;

commit;
