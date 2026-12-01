\set ON_ERROR_STOP on
-- Disposable CI only. Extend previous financial fixture to restore schema.
delete from public.transactions;
delete from public.transfers;
alter table public.wallets alter column id set default gen_random_uuid(),add column kind text default 'bank',add constraint fixture_wallet_name unique(user_id,name);
alter table public.transactions add column legacy_id text;
alter table public.transfers add column legacy_id text;
alter table public.recurring alter column id set default gen_random_uuid();
alter table public.financial_goals alter column id set default gen_random_uuid();
create table public.entities(user_id uuid,grp text,name text,unique(user_id,grp,name));
create table public.budgets(user_id uuid,kategori text,bulan text,jumlah numeric,unique(user_id,kategori,bulan));
create table public.settings(user_id uuid,key text,value text,unique(user_id,key));
do $$
declare t text;
begin
 foreach t in array array['categories','entities','budgets','settings','assets','financial_goals'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('create policy own_rows on public.%I to authenticated using(user_id=auth.uid() and public.is_active_user()) with check(user_id=auth.uid() and public.is_active_user())',t);
 execute format('grant select,insert,update,delete on public.%I to authenticated',t);
 end loop;
end
$$;
