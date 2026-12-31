\set ON_ERROR_STOP on
-- Gelombang 8 paket B: email tersamar + hash di log admin baru, hash
-- chain tetap utuh, baris lama tidak berubah. Disposable full-chain
-- fixture; semua baris di-rollback.
begin;

create temp table g8_old_audit on commit drop as
  select id, actor_email, target_email, entry_hash from public.admin_audit_logs;

insert into public.admin_audit_logs(actor_email, action, target_user_id, target_email, details)
values ('system:account-cleanup', 'account_suspended_auto',
        '89000000-0000-0000-0000-000000000001', '  Budi.Santoso@Contoh.ID ', '{"day": 20}'::jsonb),
       ('Admin.Satu@contoh.id', 'synthetic_g8_mask', null, '', '{}'::jsonb);

insert into public.admin_notifications(type, target_user_id, target_email, title, body)
values ('deletion_done', '89000000-0000-0000-0000-000000000001', 'budi.santoso@contoh.id',
        'Akun budi.santoso@contoh.id sudah dihapus',
        'Akun budi.santoso@contoh.id dihapus. Kontak lain: x_y+z@sub.contoh.co.id.');

do $$
declare
  r record;
  n record;
  v_hash text := encode(extensions.digest('budi.santoso@contoh.id', 'sha256'), 'hex');
begin
  select * into r from public.admin_audit_logs where action = 'account_suspended_auto'
    and target_user_id = '89000000-0000-0000-0000-000000000001';
  if r.target_email <> 'B***@Contoh.ID' then
    raise exception 'target_email tidak tersamar: %', r.target_email;
  end if;
  if r.target_email_sha256 is distinct from v_hash then
    raise exception 'hash target bukan sha256(lower(trim(email)))';
  end if;
  if r.actor_email <> 'system:account-cleanup' or r.actor_email_sha256 is not null then
    raise exception 'actor sistem tanpa @ harus tetap apa adanya tanpa hash';
  end if;

  select * into r from public.admin_audit_logs where action = 'synthetic_g8_mask';
  if r.actor_email <> 'A***@contoh.id'
     or r.actor_email_sha256 is distinct from encode(extensions.digest('admin.satu@contoh.id', 'sha256'), 'hex') then
    raise exception 'actor admin tidak tersamar/ter-hash: % %', r.actor_email, r.actor_email_sha256;
  end if;
  if r.target_email <> '' or r.target_email_sha256 is not null then
    raise exception 'target kosong harus tetap kosong tanpa hash';
  end if;

  if exists (select 1 from public.admin_audit_logs
             where seq > (select coalesce(max(a.seq), 0) from public.admin_audit_logs a
                          where a.id in (select id from g8_old_audit))
               and (actor_email ~* 'santoso|satu@' or target_email ~* 'santoso|satu@')) then
    raise exception 'email utuh masih tersimpan di baris baru';
  end if;

  select * into n from public.admin_notifications
   where target_user_id = '89000000-0000-0000-0000-000000000001' and type = 'deletion_done';
  if n.target_email <> 'b***@contoh.id' or n.target_email_sha256 is distinct from v_hash then
    raise exception 'notifikasi admin tidak tersamar: % %', n.target_email, n.target_email_sha256;
  end if;
  if n.title <> 'Akun b***@contoh.id sudah dihapus' then
    raise exception 'judul notifikasi masih memuat email: %', n.title;
  end if;
  if n.body <> 'Akun b***@contoh.id dihapus. Kontak lain: x***@sub.contoh.co.id.' then
    raise exception 'isi notifikasi masih memuat email: %', n.body;
  end if;

  -- Penyamaran idempoten dan tidak menghitung hash dari nilai tersamar.
  if public.mask_email('b***@contoh.id') <> 'b***@contoh.id'
     or public.email_sha256('b***@contoh.id') is not null
     or public.mask_emails_in_text('b***@contoh.id') <> 'b***@contoh.id' then
    raise exception 'penyamaran tidak idempoten';
  end if;

  -- Baris lama tidak berubah sedikit pun.
  if exists (select 1 from g8_old_audit o join public.admin_audit_logs a using (id)
             where a.actor_email is distinct from o.actor_email
                or a.target_email is distinct from o.target_email
                or a.entry_hash is distinct from o.entry_hash) then
    raise exception 'baris audit lama berubah';
  end if;
  if exists (select 1 from public.admin_audit_logs a join g8_old_audit o using (id)
             where a.target_email_sha256 is not null or a.actor_email_sha256 is not null) then
    raise exception 'baris audit lama ikut diberi hash';
  end if;

  -- Trigger penyamaran wajib jalan sebelum trigger hash chain.
  if not ('trg_admin_audit_logs_0_mask_email' < 'trg_admin_audit_logs_hash_chain') then
    raise exception 'urutan trigger salah';
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.admin_audit_logs'::regclass
        and tgname in ('trg_admin_audit_logs_0_mask_email', 'trg_admin_audit_logs_hash_chain')
        and not tgisinternal) <> 2 then
    raise exception 'trigger audit tidak lengkap';
  end if;
  if has_function_privilege('anon', 'public.email_sha256(text)', 'execute')
     or has_function_privilege('authenticated', 'public.email_sha256(text)', 'execute') then
    raise exception 'email_sha256 tidak perlu terbuka untuk klien';
  end if;
end $$;

-- Rantai hash tetap terverifikasi (rumus sama, dihitung dari nilai tersamar).
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
do $$
declare
  v_broken uuid := public.verify_admin_audit_log_chain();
begin
  if v_broken is not null then
    raise exception 'hash chain rusak di baris %', v_broken;
  end if;
end $$;
reset role;

-- Append-only tetap berlaku untuk baris baru.
do $$
begin
  begin
    update public.admin_audit_logs set target_email = 'x@y.z' where action = 'synthetic_g8_mask';
    raise exception 'audit log bisa diubah';
  exception when raise_exception then
    if sqlerrm not like 'admin_audit_logs bersifat append-only%' then raise; end if;
  end;
end $$;

rollback;
