begin;

create table public.theme_catalog (
  theme text primary key check (theme in ('theme-blue', 'theme-pixel')),
  enabled boolean not null default true
);

insert into public.theme_catalog (theme) values ('theme-blue'), ('theme-pixel');

alter table public.theme_catalog enable row level security;
revoke all on table public.theme_catalog from public, anon, authenticated;
grant select on table public.theme_catalog to authenticated;
grant update (enabled) on table public.theme_catalog to authenticated;

create policy "Authenticated can read themes" on public.theme_catalog
  for select to authenticated using (true);
create policy "Admins can manage available themes" on public.theme_catalog
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

commit;
