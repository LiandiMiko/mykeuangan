\set ON_ERROR_STOP on
-- Gelombang 8: penanda balasan chat belum terpasang (kind 'unpaired').
-- Disposable full-chain fixture; semua baris di-rollback.
begin;
do $test$
begin
  insert into public.telegram_pending values (-880001, 'unpaired', '{}', now() + interval '1 hour');
  begin
    insert into public.telegram_pending values (-880001, 'unpaired', '{}', now() + interval '1 hour');
    raise exception 'penanda unpaired kedua dalam satu jam diterima';
  exception when unique_violation then null;
  end;
  -- Kind lama tetap diterima, kind asing tetap ditolak.
  insert into public.telegram_pending values (-880001, 'wizard', '{}', now() + interval '5 minutes');
  begin
    insert into public.telegram_pending values (-880001, 'spam', '{}', now());
    raise exception 'kind asing diterima';
  exception when check_violation then null;
  end;
  if not (select relrowsecurity from pg_class where oid = 'public.telegram_pending'::regclass) then
    raise exception 'RLS telegram_pending mati';
  end if;
end
$test$;
rollback;
