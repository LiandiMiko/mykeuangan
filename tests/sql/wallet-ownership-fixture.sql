-- Synthetic PostgreSQL 17 fixture. NEVER run against a real database.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create table public.wallets (id uuid primary key, user_id uuid not null, sort int default 0, name text default '');
create table public.transactions (id int primary key, user_id uuid not null, wallet_id uuid constraint transactions_wallet_id_fkey references public.wallets(id) on delete set null);
create table public.transfers (id int primary key, user_id uuid not null, from_wallet uuid constraint transfers_from_wallet_fkey references public.wallets(id) on delete set null, to_wallet uuid constraint transfers_to_wallet_fkey references public.wallets(id) on delete set null);
create table public.asset_value_history (id int primary key, user_id uuid not null, wallet_id uuid constraint asset_value_history_wallet_id_fkey references public.wallets(id) on delete set null);
create function public.set_default_wallet() returns trigger language plpgsql as $$
begin
  if new.wallet_id is null then
    select w.id into new.wallet_id from public.wallets w
     where w.user_id = new.user_id order by w.sort,w.name limit 1;
  end if;
  return new;
end
$$;
create trigger transactions_default_wallet before insert on public.transactions for each row execute function public.set_default_wallet();
grant all on all tables in schema public to anon, authenticated;
alter table public.wallets enable row level security;
alter table public.transactions enable row level security;
alter table public.transfers enable row level security;
alter table public.asset_value_history enable row level security;
do $$
declare t text;
begin
  foreach t in array array['wallets','transactions','transfers','asset_value_history'] loop
    execute format('create policy own_rows on public.%I to authenticated using (user_id = current_setting(''test.uid'', true)::uuid) with check (user_id = current_setting(''test.uid'', true)::uuid)',t);
  end loop;
end
$$;
insert into public.wallets(id,user_id,name) values
 ('10000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','A'),
 ('10000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000002','B');
