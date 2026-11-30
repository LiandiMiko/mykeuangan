-- ============================================================
-- Sprint 1 Security Lockdown — Tim A (DB hardening, item 3/4/5/7/8)
-- Migrasi: supabase/migrations/20261130120000_sprint1_db_hardening.sql
--
-- Dasar: ~/workspace/sprint1-verify/VERIFIKASI-SPRINT1.md (baca-saja,
-- 30 Nov 2026). Semua definisi live produksi sudah dicocokkan dengan
-- repo SEBELUM migrasi ini ditulis (pg_get_functiondef):
--   * 4 RPC penulis history masih SECURITY INVOKER di produksi
--     (create_asset_with_expense, top_up_asset, liquidate_asset,
--     contribute_to_goal) — badan live-nya sama dengan repo
--     (termasuk hotfix 20261128140000 + 20261129020000).
--   * admin_log_action / chain_admin_audit_log_entry /
--     verify_admin_audit_log_chain live sama dengan Wave 3
--     (20261128040000).
--   * Policy INSERT history + grant INSERT authenticated masih ada.
--   * Rantai audit utuh (verify = NULL, 2 baris).
--
-- Isi:
--   §1  Item 4 — SECURITY DEFINER-kan 4 RPC penulis history
--       (ALTER FUNCTION, TANPA menyalin badan: badan live hasil
--       hotfix tidak boleh diregresi oleh salinan dari Wave 3).
--   §2  Item 4 — Cabut INSERT langsung ke asset_value_history /
--       financial_goal_history (policy INSERT + REVOKE INSERT).
--       URUTAN WAJIB: §1 dulu, baru §2 — RPC invoker akan gagal
--       menulis history bila policy dicabut sebelum di-definer-kan.
--   §3  Item 7 — Serialisasi hash-chain: advisory lock +
--       kolom seq monotonik (pengganti ORDER BY created_at, id
--       yang tidak deterministik bila created_at seri).
--   §4  Item 8 — Validasi actor di admin_log_action() cabang
--       service_role (profil harus admin AKTIF; email dari profiles).
--   §5  Item 5 — admin_revoke_user_sessions(): tambah parameter
--       actor + validasi admin aktif di badan (pemanggil resmi:
--       admin-password, diperbarui di commit yang sama).
--   §6  Item 5 — Persempit grant PUBLIC: handle_new_user()
--       (trigger tetap jalan tanpa grant EXECUTE pemanggil) dan
--       admin_unlink_user_telegram() (ke authenticated saja).
--   §7  Item 2 — Policy deny-all eksplisit untuk 7 tabel tanpa
--       policy (niat tercatat di katalog, bukan implisit).
--   §8  Penjaga (guard): gagal keras bila salah satu perbaikan
--       tidak terpasang — migrasi rollback utuh.
--
-- TIDAK diubah di sini: version.json / package.json (bump v3.20.35
-- di integrasi akhir Sprint 1), item 6 / cek saldo (Tim B,
-- branch feat/sprint1-saldo-cek), probe isolasi 2 akun (Tim C,
-- PR #35). TIDAK ada perubahan perilaku bisnis selain penutupan
-- lubang di atas. Satu transaksi (begin/commit).
--
-- PASCA-DEPLOY (checklist owner, SQL Editor / sb_mgmt.py):
--   1. SELECT public.verify_admin_audit_log_chain();  -- harus NULL
--   2. Demo probe (scripts/probe-sprint1a-db-hardening.mjs):
--      beli/top-up/cair/alokasi sebagai demo tetap jalan +
--      INSERT langsung ke history sebagai demo DITOLAK.
--   3. Signup demo baru tetap membuat profiles role='user'
--      (trigger handle_new_user jalan meski grant PUBLIC dicabut).
--   4. Deploy ulang edge function admin-password (param actor
--      baru) + admin-user-ops (audit gagal = 500).
-- ============================================================

begin;

-- ============================================================
-- §1 Item 4 — 4 RPC penulis history jadi SECURITY DEFINER.
-- ALTER FUNCTION tidak menyentuh badan (badan live = hasil
-- hotfix; menyalin badan dari Wave 3 akan meregresi hotfix
-- ambiguous-id + asset-on-conflict). search_path sudah 'public'
-- di keempatnya (dijaga §8). auth.uid() tetap milik pemanggil
-- (JWT), jadi semua cek kepemilikan di badan tetap berlaku.
-- ============================================================
alter function public.create_asset_with_expense(text, text, text, numeric, numeric, numeric, uuid, date)
  security definer;
alter function public.top_up_asset(uuid, numeric, numeric, numeric, uuid, date)
  security definer;
alter function public.liquidate_asset(uuid, numeric, numeric, uuid, date)
  security definer;
alter function public.contribute_to_goal(uuid, numeric, uuid, date)
  security definer;

-- ============================================================
-- §2 Item 4 — Cabut INSERT langsung ke tabel history.
-- Setelah §1, satu-satunya penulis history adalah RPC definer
-- di atas + trigger definer record_*_change(). SELECT policy
-- dipertahankan: pengguna tetap bisa MEMBACA riwayat sendiri.
-- ============================================================
drop policy if exists "users_insert_own_asset_history" on public.asset_value_history;
drop policy if exists "users_insert_own_goal_history" on public.financial_goal_history;
revoke insert on public.asset_value_history from authenticated;
revoke insert on public.financial_goal_history from authenticated;

-- ============================================================
-- §3 Item 7 — Serialisasi hash-chain audit log.
-- (a) Kolom seq monotonik: urutan rantai tidak lagi bergantung
--     pada created_at (resolusi mikrodetik, bisa seri) + id UUID
--     acak. Backfill mengikuti urutan rantai yang berlaku hari
--     ini (created_at, id) — untuk 2 baris yang ada, urutannya
--     tidak ambigu (created_at berbeda).
-- (b) Advisory lock transaksi di awal trigger: dua INSERT audit
--     bersamaan antre; yang kedua baru membaca "entri terakhir"
--     setelah yang pertama commit. Kunci (20261128, 7) berbeda
--     dari prevent_admin_lockout (20261118, 1).
-- (c) verify_admin_audit_log_chain() ikut memakai seq.
-- ============================================================
alter table public.admin_audit_logs add column if not exists seq bigint;

-- Backfill seq butuh UPDATE atas admin_audit_logs — yang ditolak
-- trigger append-only trg_admin_audit_logs_append_only. Karena itu
-- trigger itu DINONAKTIFKAN SEMENTARA di dalam transaksi ini saja
-- (DISABLE TRIGGER bersifat transaksional: sesi lain tetap melihat
-- trigger AKTIF sampai transaksi ini commit; tidak ada jendela di
-- mana siapa pun bisa mengubah baris audit). Setelah backfill,
-- trigger langsung diaktifkan lagi — sebelum statement lain apa pun.
alter table public.admin_audit_logs disable trigger trg_admin_audit_logs_append_only;

with ordered as (
  select id, row_number() over (order by created_at asc, id asc) as rn
    from public.admin_audit_logs
)
update public.admin_audit_logs a set seq = o.rn from ordered o where a.id = o.id;

alter table public.admin_audit_logs enable trigger trg_admin_audit_logs_append_only;

alter table public.admin_audit_logs alter column seq set not null;

do $$
begin
  if not exists (
    select 1 from pg_attribute
     where attrelid = 'public.admin_audit_logs'::regclass
       and attname = 'seq'
       and attidentity <> ''
  ) then
    alter table public.admin_audit_logs
      alter column seq add generated always as identity;
  end if;
end $$;

select setval(
  pg_get_serial_sequence('public.admin_audit_logs', 'seq'),
  (select coalesce(max(seq), 0) from public.admin_audit_logs)
);

create or replace function public.chain_admin_audit_log_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text;
begin
  -- Sprint 1 item 7: serialisasi insert audit. Tanpa lock, dua
  -- INSERT bersamaan membaca prev_hash yang sama -> rantai bercabang.
  perform pg_advisory_xact_lock(20261128, 7);
  select entry_hash into v_prev
    from public.admin_audit_logs
   where entry_hash is not null
   order by seq desc
   limit 1;
  new.prev_hash := v_prev;
  -- created_at dipaksa ke UTC agar hash deterministik apa pun TimeZone sesi.
  new.entry_hash := encode(
    extensions.digest(
      coalesce(v_prev, '') || '|' ||
      coalesce(new.actor_user_id::text, '') || '|' ||
      coalesce(new.actor_email, '') || '|' ||
      coalesce(new.action, '') || '|' ||
      coalesce(new.target_user_id::text, '') || '|' ||
      coalesce(new.target_email, '') || '|' ||
      coalesce(new.details::text, '') || '|' ||
      to_char(new.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
      'sha256'),
    'hex');
  return new;
end;
$$;

drop trigger if exists trg_admin_audit_logs_hash_chain on public.admin_audit_logs;
create trigger trg_admin_audit_logs_hash_chain
  before insert on public.admin_audit_logs
  for each row execute function public.chain_admin_audit_log_entry();

revoke all on function public.chain_admin_audit_log_entry() from public, anon;
grant execute on function public.chain_admin_audit_log_entry() to authenticated, service_role;

create or replace function public.verify_admin_audit_log_chain()
returns uuid
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  r record;
  v_expected_prev text := null;
  v_expected_hash text;
begin
  if auth.role() <> 'service_role' and not public.is_admin() then
    raise exception 'Hanya admin aktif yang dapat memverifikasi rantai audit log.';
  end if;
  -- Sprint 1 item 7: urutan rantai memakai seq monotonik (bukan
  -- created_at + id UUID acak).
  for r in select * from public.admin_audit_logs order by seq asc loop
    if r.entry_hash is null then
      -- Baris legacy (sebelum hash-chain): lewati; rantai dimulai dari
      -- baris ber-hash pertama.
      continue;
    end if;
    if r.prev_hash is distinct from v_expected_prev then
      return r.id;
    end if;
    v_expected_hash := encode(
      extensions.digest(
        coalesce(v_expected_prev, '') || '|' ||
        coalesce(r.actor_user_id::text, '') || '|' ||
        coalesce(r.actor_email, '') || '|' ||
        coalesce(r.action, '') || '|' ||
        coalesce(r.target_user_id::text, '') || '|' ||
        coalesce(r.target_email, '') || '|' ||
        coalesce(r.details::text, '') || '|' ||
        to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
        'sha256'),
      'hex');
    if r.entry_hash <> v_expected_hash then
      return r.id;
    end if;
    v_expected_prev := r.entry_hash;
  end loop;
  return null;
end;
$$;

revoke all on function public.verify_admin_audit_log_chain() from public, anon;
grant execute on function public.verify_admin_audit_log_chain() to authenticated, service_role;

-- ============================================================
-- §4 Item 8 — admin_log_action(): validasi actor di cabang
-- service_role. Sebelumnya p_actor_user_id/p_actor_email diterima
-- mentah — siapa pun bermodal service_role key bisa mencatat audit
-- atas nama pengguna mana pun (termasuk non-admin / tak ada).
-- Kini: actor harus ada di profiles dengan role='admin' AND
-- status='active'; email diambil dari profiles (parameter email
-- diabaikan — sama seperti cabang authenticated). Kedua pemanggil
-- service_role yang ada (admin-user-ops, admin-password) sudah
-- meneruskan actor admin aktif yang asli, jadi tidak ada perubahan
-- perilaku bagi mereka.
-- ============================================================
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
  if v_action !~ '^(role_(user|admin)|status_(active|suspended)|unlink_telegram|delete_user|reset_password)$' then
    raise exception 'Aksi audit tidak dikenal: %', left(v_action, 60);
  end if;

  if auth.role() = 'service_role' then
    -- Panggilan server-side (edge function): actor wajib diteruskan
    -- eksplisit, karena JWT service_role tidak membawa auth.uid().
    if p_actor_user_id is null then
      raise exception 'admin_log_action via service_role wajib menyertakan p_actor_user_id.';
    end if;
    -- Sprint 1 item 8: actor HARUS admin aktif — jangan percaya
    -- parameter mentah. Email diambil dari profiles.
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

revoke all on function public.admin_log_action(text, uuid, text, jsonb, uuid, text) from public, anon;
grant execute on function public.admin_log_action(text, uuid, text, jsonb, uuid, text) to authenticated, service_role;

-- ============================================================
-- §5 Item 5 — admin_revoke_user_sessions(): validasi actor.
-- Sebelumnya fungsi ini tanpa cek auth apa pun — hanya grant
-- service_role yang menahan. Itu rapuh: SEMUA edge function /
-- cron / SQL Editor memegang service_role. Kini cabang
-- service_role wajib menyertakan p_actor_user_id dan actor itu
-- harus admin aktif (cek profiles). Pemanggil resmi: edge
-- function admin-password (diperbarui di commit yang sama untuk
-- meneruskan actor). Tanda tangan berubah (1 -> 2 argumen),
-- jadi overload lama di-DROP dulu (pola Wave 3 untuk
-- admin_log_action) — kalau tidak, overload lama tanpa validasi
-- tetap bisa dipanggil.
-- Cabang lain: 'authenticated' wajib is_admin() (tak terjangkau
-- hari ini karena grant service_role-only — defense in depth
-- bila grant kelak melebar); pemilik DB (current_user postgres,
-- SQL Editor) diizinkan tanpa actor karena pemilik memang bisa
-- DELETE auth.sessions langsung.
-- ============================================================
drop function if exists public.admin_revoke_user_sessions(uuid);

create or replace function public.admin_revoke_user_sessions(
  p_target_user_id uuid,
  p_actor_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer := 0;
  v_actor_email text;
begin
  if p_target_user_id is null then
    raise exception 'admin_revoke_user_sessions: p_target_user_id wajib diisi.';
  end if;

  if auth.role() = 'service_role' then
    if p_actor_user_id is null then
      raise exception 'admin_revoke_user_sessions via service_role wajib menyertakan p_actor_user_id.';
    end if;
    select email into v_actor_email
      from public.profiles
     where id = p_actor_user_id
       and role = 'admin'
       and status = 'active';
    if not found then
      raise exception 'admin_revoke_user_sessions: actor bukan admin aktif.';
    end if;
  elsif auth.role() = 'authenticated' then
    if not public.is_admin() then
      raise exception 'Hanya admin aktif yang dapat mencabut sesi pengguna.';
    end if;
  elsif current_user <> 'postgres' then
    raise exception 'admin_revoke_user_sessions: pemanggil tidak dikenal.';
  end if;

  -- Hanya auth.sessions yang disentuh: inilah tabel yang
  -- dihapus GoTrue sendiri saat /logout (refresh token ikut
  -- tercabut). JANGAN tambah DELETE ke auth.users /
  -- auth.identities di sini — penghapusan akun punya jalurnya
  -- sendiri (auth.admin.deleteUser, cascade).
  delete from auth.sessions where user_id = p_target_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Hanya service_role (edge function). REVOKE dari public saja
-- TIDAK cukup — grant eksplisit ke anon harus dicabut juga
-- (pelajaran Wave 4: revoke dari public, anon).
revoke all on function public.admin_revoke_user_sessions(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_user_sessions(uuid, uuid) to service_role;

-- Penjaga tanda tangan (to_regprocedure, bukan to_regproc — lihat
-- pelajaran Wave 4 / PR #7: to_regproc dengan daftar argumen
-- selalu NULL).
do $$
begin
  if to_regprocedure('public.admin_revoke_user_sessions(uuid, uuid)') is null then
    raise exception 'admin_revoke_user_sessions(uuid, uuid) tidak terpasang setelah migrasi.';
  end if;
  if to_regprocedure('public.admin_revoke_user_sessions(uuid)') is not null then
    raise exception 'Overload lama admin_revoke_user_sessions(uuid) tanpa validasi actor masih ada.';
  end if;
  raise notice 'admin_revoke_user_sessions(uuid, uuid) terpasang; EXECUTE hanya service_role; actor wajib admin aktif.';
end $$;

-- ============================================================
-- §6 Item 5 — Persempit grant PUBLIC pada fungsi SECURITY DEFINER.
-- handle_new_user(): trigger on_auth_user_created tetap jalan
-- tanpa grant EXECUTE pemanggil (Postgres tidak memeriksa hak
-- EXECUTE saat fungsi dipanggil lewat trigger) — dibuktikan
-- probe signup demo pasca-deploy. Yang dicabut hanya pemanggilan
-- RPC langsung oleh anon/authenticated.
-- admin_unlink_user_telegram(): badan sudah cek is_admin(),
-- tapi anon tetap tidak boleh memanggilnya — persempit ke
-- authenticated (+ service_role yang sudah ada).
-- ============================================================
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.admin_unlink_user_telegram(uuid) from public, anon;
grant execute on function public.admin_unlink_user_telegram(uuid) to authenticated, service_role;

-- ============================================================
-- §7 Item 2 — Policy deny-all eksplisit untuk 7 tabel tanpa
-- policy. Hari ini ketujuh tabel ini deny-all secara IMPLISIT
-- (tanpa policy = tidak ada akses klien); policy eksplisit
-- USING (false) mendokumentasikan niat itu di katalog, supaya
-- penambahan policy longgar di masa depan harus sengaja
-- menghapus/mengubah policy ini dulu. service_role dan fungsi
-- SECURITY DEFINER bypass RLS, jadi tidak ada perubahan
-- perilaku: hanya service_role / definer yang bisa menyentuh
-- tabel-tabel ini, seperti sebelumnya. web/ tidak pernah
-- membaca tabel-tabel ini lewat PostgREST (dicek 30 Nov 2026).
-- ============================================================
create policy "deny_all_cron_job_runs" on public.cron_job_runs
  for all to public using (false) with check (false);
create policy "deny_all_telegram_bots" on public.telegram_bots
  for all to public using (false) with check (false);
create policy "deny_all_telegram_otp_creation_attempts" on public.telegram_otp_creation_attempts
  for all to public using (false) with check (false);
create policy "deny_all_telegram_pairing_attempts" on public.telegram_pairing_attempts
  for all to public using (false) with check (false);
create policy "deny_all_telegram_pairings" on public.telegram_pairings
  for all to public using (false) with check (false);
create policy "deny_all_telegram_pending" on public.telegram_pending
  for all to public using (false) with check (false);
create policy "deny_all_telegram_updates" on public.telegram_updates
  for all to public using (false) with check (false);

-- ============================================================
-- §8 Penjaga — gagal keras bila salah satu perbaikan tidak
-- terpasang (migrasi rollback utuh, bukan setengah jalan).
-- ============================================================
do $$
declare
  v_bad_definer integer;
  v_bad_searchpath integer;
  v_insert_policies integer;
  v_wide_exec integer;
  v_broken uuid;
begin
  -- §1: keempat RPC penulis history harus SECURITY DEFINER ...
  select count(*) into v_bad_definer
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('create_asset_with_expense', 'top_up_asset',
                       'liquidate_asset', 'contribute_to_goal')
     and not p.prosecdef;
  if v_bad_definer > 0 then
    raise exception 'Sprint 1 §1 gagal: % RPC penulis history masih SECURITY INVOKER.', v_bad_definer;
  end if;
  -- ... dan search_path tetap ter-pin 'public'.
  select count(*) into v_bad_searchpath
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('create_asset_with_expense', 'top_up_asset',
                       'liquidate_asset', 'contribute_to_goal')
     and not ('search_path=public' = any (p.proconfig));
  if v_bad_searchpath > 0 then
    raise exception 'Sprint 1 §1 gagal: % RPC penulis history search_path bukan public.', v_bad_searchpath;
  end if;

  -- §2: policy INSERT history harus hilang.
  select count(*) into v_insert_policies
    from pg_policies
   where schemaname = 'public'
     and tablename in ('asset_value_history', 'financial_goal_history')
     and cmd = 'INSERT';
  if v_insert_policies > 0 then
    raise exception 'Sprint 1 §2 gagal: % policy INSERT history masih ada.', v_insert_policies;
  end if;

  -- §5/§6 + pepper: fungsi sensitif tidak boleh bisa dieksekusi
  -- anon / authenticated / PUBLIC.
  select count(*) into v_wide_exec
    from information_schema.routine_privileges
   where routine_schema = 'public'
     and routine_name in (
       'telegram_otp_pepper', 'telegram_otp_hash',
       'admin_revoke_user_sessions', 'handle_new_user',
       'purge_expired_telegram_pairings',
       'purge_expired_webauthn_challenges',
       'run_webauthn_purge_logged',
       'consume_telegram_pairing_attempt'
     )
     and privilege_type = 'EXECUTE'
     and grantee in ('anon', 'authenticated', 'PUBLIC');
  if v_wide_exec > 0 then
    raise exception 'Sprint 1 §5/§6 gagal: % grant EXECUTE lebar pada fungsi sensitif.', v_wide_exec;
  end if;

  -- §3: rantai audit harus tetap utuh setelah penambahan seq +
  -- penulisan ulang chain/verify. Verifikasi memakai klaim
  -- service_role simulasi (set_config transaction-local) karena
  -- migrasi jalan sebagai postgres tanpa JWT.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  v_broken := public.verify_admin_audit_log_chain();
  if v_broken is not null then
    raise exception 'Sprint 1 §3 gagal: rantai audit rusak di baris %.', v_broken;
  end if;

  raise notice 'Sprint 1 DB hardening terpasang: 4 RPC definer, INSERT history dicabut, hash-chain ter-serialisasi (seq), actor audit tervalidasi, grant dipersempit, 7 deny-all.';
end $$;

commit;
