-- Disposable CI fixture. Uses the profiles and auth.uid() from financial-rpc-fixture.sql.
alter table public.profiles add column role text not null default 'user';
update public.profiles set role = 'admin' where id = 'a0000000-0000-0000-0000-000000000001';
insert into public.profiles (id, status, role) values
  ('a0000000-0000-0000-0000-000000000003', 'active', 'user'),
  ('a0000000-0000-0000-0000-000000000004', 'suspended', 'admin');
create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active');
$$;
