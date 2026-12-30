-- Penanda acak untuk perubahan pengaturan kredit dan arisan antargawai.
alter table public.settings add column if not exists write_token uuid;
create or replace function public.mark_setting_write() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.write_token := pg_catalog.gen_random_uuid();
  return new;
end;
$$;
revoke all on function public.mark_setting_write() from public, anon, authenticated;
create or replace trigger mark_setting_write before insert or update on public.settings
for each row when (new.key in ('creditWalletMeta','arisanGroups'))
execute function public.mark_setting_write();
