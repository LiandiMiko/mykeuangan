-- Telegram sessions only. Keep the existing key, grants, RLS and payloads.
do $migration$
begin
  perform set_config('lock_timeout', '2s', true);
  alter table public.telegram_pending drop constraint telegram_pending_kind_check;
  alter table public.telegram_pending add constraint telegram_pending_kind_check
    check (kind in ('pending','undo','lock','batch','confirm','wizard'));
end
$migration$;
