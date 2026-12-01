\set ON_ERROR_STOP on
-- Disposable fixture: remove rows from earlier concurrency cases.
delete from public.transactions;
delete from public.transfers;
alter table public.transfers alter column id drop identity;
alter table public.transfers alter column id type uuid using gen_random_uuid(),alter column id set default gen_random_uuid();
alter table public.assets alter column quantity type numeric(30,12),alter column buy_price type numeric(20,4),alter column value type numeric(20,2);
alter table public.transactions alter column nominal type numeric(20,2);
alter table public.transfers alter column nominal type numeric(20,2);
insert into public.assets(id,user_id,name,type,symbol,quantity,buy_price,value) values
('20000000-0000-0000-0000-000000000010','a0000000-0000-0000-0000-000000000001','Precision','Crypto','BTC',0.000000010001,100,100);
