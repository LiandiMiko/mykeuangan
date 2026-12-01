-- Disposable database only.
\set ON_ERROR_STOP on
alter table public.wallets add column opening_balance numeric(20,2) not null default 100;
alter table public.transfers add column fee numeric(20,2) not null default 0, add column idempotency_key text, add constraint fixture_transfer_key unique(user_id,idempotency_key);
insert into public.wallets(id,user_id,name,sort) values ('10000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Destination',1);
-- RLS matches live active-user policy in the tables under test.
do $$
declare t text;
begin
 foreach t in array array['transactions','transfers','wallets'] loop
 execute format('alter policy own_rows on public.%I using (user_id=auth.uid() and public.is_active_user()) with check (user_id=auth.uid() and public.is_active_user())',t);
 end loop;
end
$$;
