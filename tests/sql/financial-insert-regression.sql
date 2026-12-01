\set ON_ERROR_STOP on
begin;
set local role authenticated;
select set_config('test.uid','a0000000-0000-0000-0000-000000000001',true);
do $$
declare a uuid := 'a0000000-0000-0000-0000-000000000001';
        wa uuid := '10000000-0000-0000-0000-000000000001';
        wb uuid := '10000000-0000-0000-0000-000000000002';
        wc uuid := '10000000-0000-0000-0000-000000000003';
begin
 insert into public.transactions(user_id,tipe,kategori,nominal) values(a,'Pengeluaran','Test',20);
 if not exists(select 1 from public.transactions where wallet_id=wa and nominal=20) then raise exception 'Default wallet changed'; end if;
 insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal,fee,idempotency_key) values(101,a,'transfer',wa,wc,70,5,'once');
 -- Idempotent retry must not charge again or fail balance check.
 insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal,fee,idempotency_key) values(102,a,'transfer',wa,wc,70,5,'once') on conflict(user_id,idempotency_key) do nothing;
 if (select count(*) from public.transfers where idempotency_key='once')<>1 then raise exception 'Duplicate retry'; end if;
 begin
 insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal,fee) values(103,a,'transfer',wa,wc,5,1);
 raise exception 'Insufficient balance accepted';
 exception when check_violation then if sqlerrm not like 'Saldo dompet asal%' then raise; end if; end;
 begin
 insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal) values(104,a,'transfer',wa,wa,1);
 raise exception 'Self transfer accepted';
 exception when check_violation then null; end;
 begin
 insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal) values(105,a,'transfer',null,wc,1);
 raise exception 'Missing source accepted';
 exception when check_violation then null; end;
 begin
 insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal) values(106,a,'transfer',wa,wb,1);
 raise exception 'Foreign destination accepted';
 exception when foreign_key_violation then null; end;
 insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal) values(107,a,'investasi',wa,null,5);
 if (select count(*) from public.transfers)<>2 then raise exception 'Unexpected transfer count'; end if;
 -- Historical record is allowed even after available balance reaches zero.
 insert into public.transactions(user_id,tipe,kategori,nominal,wallet_id) values(a,'Pengeluaran','Historical',10,wa);
end
$$;
reset role;
rollback;
select 'PASS: direct transfer validation, fee, idempotent retry, historical expense, ownership' as result;
