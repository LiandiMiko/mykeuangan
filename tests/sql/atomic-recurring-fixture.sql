\set ON_ERROR_STOP on
-- Disposable PostgreSQL fixture; never run on production.
create role service_role nologin bypassrls;
grant usage on schema public,auth to service_role;
grant select,insert,update,delete on all tables in schema public to service_role;
alter table public.transactions add column idempotency_key text,add constraint fixture_tx_key unique(user_id,idempotency_key),add constraint fixture_tx_positive check(nominal>0),add constraint fixture_forced_insert_failure check(kategori <> 'FailInsert');
create table public.recurring(id uuid primary key,user_id uuid not null,tipe text not null,kategori text not null,nominal numeric not null,keterangan text not null default '',day_of_month integer not null,last_run date,active boolean not null default true);
alter table public.recurring enable row level security;
create policy own_rows on public.recurring to authenticated using(user_id=auth.uid() and public.is_active_user()) with check(user_id=auth.uid() and public.is_active_user());
grant select,insert,update,delete on public.recurring to authenticated,service_role;
grant select on public.profiles to service_role;
insert into public.recurring(id,user_id,tipe,kategori,nominal,day_of_month,last_run) values
('40000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Pengeluaran','Monthly',12.34,31,null),
('40000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000002','Pengeluaran','Suspended',10,1,null),
('40000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Pengeluaran','Legacy',10,1,'2026-11-01'),
('40000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','Pengeluaran','Invalid',0,1,null),
('40000000-0000-0000-0000-000000000005','a0000000-0000-0000-0000-000000000001','Pengeluaran','Race',10,1,null),
('40000000-0000-0000-0000-000000000006','a0000000-0000-0000-0000-000000000001','Pengeluaran','Cron',10,1,null),
('40000000-0000-0000-0000-000000000007','a0000000-0000-0000-0000-000000000001','Pengeluaran','FailInsert',10,1,null);
