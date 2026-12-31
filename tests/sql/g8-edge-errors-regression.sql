\set ON_ERROR_STOP on
-- Gelombang 8 paket C: edge_errors (RLS tertutup, saringan, plafon per jam),
-- alarm per jam (klaim anti-dobel), dan retensi tabel percobaan lewat
-- purge_cron_logs. Disposable full-chain fixture; semua baris di-rollback.
begin;

do $$
begin
  assert not (has_table_privilege('anon', 'public.edge_errors', 'select') or has_table_privilege('authenticated', 'public.edge_errors', 'select') or has_table_privilege('authenticated', 'public.edge_errors', 'insert') or has_table_privilege('anon', 'public.edge_errors', 'insert')), 'edge_errors tidak boleh terjangkau klien';
  assert not (has_table_privilege('authenticated', 'public.edge_error_alerts', 'select') or has_table_privilege('anon', 'public.edge_error_alerts', 'select')), 'edge_error_alerts tidak boleh terjangkau klien';
  assert (select relrowsecurity from pg_class where oid = 'public.edge_errors'::regclass)
     and (select relrowsecurity from pg_class where oid = 'public.edge_error_alerts'::regclass), 'RLS edge_errors/edge_error_alerts mati';
  assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('edge_errors', 'edge_error_alerts')), 'edge_errors/edge_error_alerts tidak boleh punya policy';
  assert not (has_function_privilege('authenticated', 'public.edge_errors_claim_alerts(timestamptz, integer)', 'execute') or has_function_privilege('anon', 'public.edge_errors_claim_alerts(timestamptz, integer)', 'execute')), 'edge_errors_claim_alerts tidak boleh dipanggil klien';
  assert has_function_privilege('service_role', 'public.edge_errors_claim_alerts(timestamptz, integer)', 'execute'), 'service_role wajib bisa memanggil edge_errors_claim_alerts';
  assert not (has_function_privilege('authenticated', 'public.purge_cron_logs(integer)', 'execute') or has_function_privilege('anon', 'public.purge_cron_logs(integer)', 'execute')), 'purge_cron_logs tidak boleh dipanggil klien';
end $$;

-- Saringan di trigger dan batas kolom, sebagai service_role (peran Edge).
set local role service_role;

insert into public.edge_errors (fn, code, message) values
  ('telegram-bot', 'send_failed',
   'POST https://api.telegram.org/bot123456789:' || 'AAH-rahasia_pribadi_panjang_sekali/sendMessage?chat_id=987654321 '
   || 'user budi@example.com id 3f2b9c1e-1111-4222-8333-444455556666 Bearer abc.def.ghi '
   || 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl sb_secret_AbCdEf123 chat -1001234567890');

do $$
declare
  v text;
begin
  select message into v from public.edge_errors where fn = 'telegram-bot' and code = 'send_failed';
  assert v is not null, 'baris edge_errors tidak tersimpan';
  assert not (v ~ 'AAH-rahasia' or v ~ '123456789:' or v ~ 'budi@example\.com' or v ~ '3f2b9c1e-' or v ~ 'eyJhbGci' or v ~ 'sb_secret_' or v ~ 'abc\.def\.ghi' or v ~ '987654321' or v ~ '1001234567890'), format('pesan belum tersaring: %s', v);
  assert not (v !~ 'api\.telegram\.org/bot\[redacted\]' or v !~ '\[email\]' or v !~ '\[id\]' or v !~ '\[jwt\]'), format('penanda saringan hilang: %s', v);
  assert char_length(v) <= 300, 'pesan lebih dari 300 karakter';
end $$;

insert into public.edge_errors (fn, code, message)
values ('webauthn', 'long', repeat('x', 1000));

do $$
begin
  assert (select char_length(message) from public.edge_errors where fn = 'webauthn') = 300, 'pesan panjang wajib dipotong ke 300';
  begin
    insert into public.edge_errors (fn, code, message) values ('Bukan Fungsi!', 'x', 'y');
    raise exception 'nama fungsi tidak valid seharusnya ditolak';
  exception when check_violation then
    null;
  end;
  begin
    insert into public.edge_errors (fn, code, message) values ('webauthn', 'kode dengan spasi', 'y');
    raise exception 'kode tidak valid seharusnya ditolak';
  exception when check_violation then
    null;
  end;
end $$;

-- Plafon 500 baris per fungsi per jam: baris ke-501 dibuang diam-diam.
insert into public.edge_errors (fn, code, message)
select 'admin-reauth', 'flood', 'n' from generate_series(1, 520);

do $$
begin
  assert (select count(*) from public.edge_errors where fn = 'admin-reauth') = 500, format('plafon 500/jam tidak bekerja: %s', (select count(*) from public.edge_errors where fn = 'admin-reauth'));
end $$;

-- Alarm: admin-reauth (500) dan telegram-bot (1 + 30) melewati ambang 20;
-- webauthn (1) tidak.
insert into public.edge_errors (fn, code, message)
select 'telegram-bot', case when g <= 25 then 'timeout' else 'send_failed' end, 'm'
from generate_series(1, 30) g;

do $$
declare
  r record;
  v_fns text[] := '{}';
  n int;
begin
  for r in select * from public.edge_errors_claim_alerts(now(), 20) loop
    v_fns := v_fns || r.fn;
    assert not (r.fn = 'telegram-bot' and (r.error_count <> 31 or r.top_code <> 'timeout')), format('hitungan/top_code telegram-bot salah: %s %s', r.error_count, r.top_code);
    assert r.period_key ~ '^\d{4}-\d{2}-\d{2} \d{2}$', format('period_key bukan jam WIB: %s', r.period_key);
  end loop;
  assert v_fns = array['admin-reauth', 'telegram-bot'], format('klaim alarm salah: %s', v_fns);
  -- Run kedua di jam yang sama: tidak ada klaim baru (anti-spam).
  select count(*) into n from public.edge_errors_claim_alerts(now(), 20);
  assert n = 0, format('klaim kedua di jam yang sama harus kosong, dapat %s', n);
  -- Satu jam kemudian semua error sudah di luar jendela 60 menit.
  select count(*) into n from public.edge_errors_claim_alerts(now() + interval '61 minutes', 20);
  assert n = 0, format('error di luar jendela 60 menit tidak boleh memicu alarm, dapat %s', n);
  begin
    perform public.edge_errors_claim_alerts(now(), 0);
    raise exception 'ambang 0 seharusnya ditolak';
  exception when raise_exception then
    if sqlerrm !~ '1\.\.10000' then
      raise;
    end if;
  end;
end $$;

reset role;

-- Retensi: baris tua dihapus, baris baru dan notifikasi belum dibaca tetap.
insert into auth.users (id, email) values
  ('8a8a8a8a-0000-4000-8000-000000000001', 'g8-retensi@example.com')
on conflict do nothing;

insert into public.edge_errors (fn, code, message, created_at) values
  ('telegram-bot', 'old', 'tua', now() - interval '31 days');
insert into public.edge_error_alerts (fn, period_key, error_count, created_at) values
  ('telegram-bot', '2000-01-01 00', 21, now() - interval '31 days');
insert into public.admin_reauth_attempts (actor_user_id, method, success, created_at) values
  ('8a8a8a8a-0000-4000-8000-000000000001', 'password', false, now() - interval '91 days'),
  ('8a8a8a8a-0000-4000-8000-000000000001', 'password', false, now() - interval '1 day');
insert into public.telegram_pairing_attempts (chat_id, window_started_at, attempts) values
  (-900000000001, now() - interval '91 days', 3),
  (-900000000002, now() - interval '5 minutes', 2);
insert into public.telegram_otp_creation_attempts (user_id, window_started_at, attempts) values
  ('8a8a8a8a-0000-4000-8000-000000000001', now() - interval '91 days', 1);
insert into public.admin_notifications (type, title, body, created_at, read_at) values
  ('deletion_done', 'g8 dibaca lama', 'x', now() - interval '200 days', now() - interval '181 days'),
  ('deletion_done', 'g8 belum dibaca', 'x', now() - interval '400 days', null),
  ('deletion_done', 'g8 dibaca baru', 'x', now() - interval '200 days', now() - interval '10 days');

do $$
declare
  v jsonb;
begin
  v := public.purge_cron_logs(14);
  if (v->>'ok')::boolean is not true
     or (v->>'edge_errors')::int <> 1
     or (v->>'edge_error_alerts')::int <> 1
     or (v->>'admin_reauth_attempts')::int <> 1
     or (v->>'telegram_pairing_attempts')::int <> 1
     or (v->>'telegram_otp_creation_attempts')::int <> 1
     or (v->>'admin_notifications')::int <> 1 then
    raise exception 'hasil retensi G8 salah: %', v;
  end if;
  assert exists (select 1 from public.edge_errors where fn = 'telegram-bot' and code = 'send_failed'), 'edge_errors baru ikut terhapus';
  assert exists (select 1 from public.admin_reauth_attempts where created_at > now() - interval '2 days'), 'admin_reauth_attempts baru ikut terhapus';
  assert exists (select 1 from public.telegram_pairing_attempts where chat_id = -900000000002), 'telegram_pairing_attempts aktif ikut terhapus';
  assert exists (select 1 from public.admin_notifications where title = 'g8 belum dibaca')
     and exists (select 1 from public.admin_notifications where title = 'g8 dibaca baru'), 'admin_notifications belum dibaca/baru dibaca ikut terhapus';
  assert not exists (select 1 from public.admin_notifications where title = 'g8 dibaca lama'), 'admin_notifications dibaca > 180 hari tidak terhapus';
  assert exists (select 1 from public.cron_job_runs where job = 'cron-log-retention' and status = 'ok'
                   and started_at > now() - interval '1 minute'), 'run retensi tidak tercatat ok';
  v := public.purge_cron_logs(14);
  assert not ((v->>'edge_errors')::int <> 0 or (v->>'admin_notifications')::int <> 0 or (v->>'telegram_pairing_attempts')::int <> 0), format('run kedua seharusnya tidak menghapus apa pun: %s', v);
end $$;

rollback;
