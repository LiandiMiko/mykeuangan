\set ON_ERROR_STOP on
begin;
set local role authenticated;
select set_config('test.uid','a0000000-0000-0000-0000-000000000001',true);
do $$
declare
 a uuid := 'a0000000-0000-0000-0000-000000000001';
 b uuid := 'a0000000-0000-0000-0000-000000000002';
 wa uuid := '10000000-0000-0000-0000-000000000001';
 wb uuid := '10000000-0000-0000-0000-000000000002';
 wc uuid := '10000000-0000-0000-0000-000000000003';
 asset uuid := '20000000-0000-0000-0000-000000000001';
 unit_asset uuid := '20000000-0000-0000-0000-000000000010';
begin
 if public.wallet_balance_amount(b,wb) is not null then raise exception 'Foreign balance exposed'; end if;
 insert into public.transactions(user_id,tipe,kategori,nominal,wallet_id) values
 (a,'Pemasukan','Salary',20.15,wa),(a,'Pemasukan','uTaNg - test',50,wa),
 (a,'Pengeluaran','UTANG - test',5.25,wa),(a,'Pengeluaran','PIUTANG - test',10.10,wa),
 (a,'Pemasukan','piutang - test',3.05,wa),(a,'Pengeluaran','Food',2.35,wa);
 if public.wallet_balance_amount(a,wa)<>105.50 or public.wallet_balance_locked(wa)<>105.50 then raise exception 'Balance formula differs'; end if;
 perform public.transfer_between_wallets(wa,wc,10.25,0.15,'2026-12-01','fixture',null);
 if public.wallet_balance_amount(a,wa)<>95.10 or public.wallet_balance_amount(a,wc)<>110.25 then raise exception 'Transfer fee accounting mismatch'; end if;
 perform public.top_up_asset(asset,1.234,null,null,wa,null);
 if public.wallet_balance_locked(wa)<>93.87 then raise exception 'Fractional top-up cash mismatch'; end if;
 perform public.top_up_asset(unit_asset,0.13,100,0.000000000001,null,null);
 begin
 perform public.top_up_asset(unit_asset,0.001,100,null,null,null);
 raise exception 'Rounded zero top-up accepted';
 exception when others then if sqlerrm='Rounded zero top-up accepted' then raise; end if; end;
 begin
 perform public.liquidate_asset(unit_asset,10,0.000000020000,null,null);
 raise exception 'Excess quantity accepted';
 exception when others then if sqlerrm='Excess quantity accepted' then raise; end if; end;
 begin
 perform public.liquidate_asset(unit_asset,10,0.000000010002,null,null);
 raise exception 'Residual value silently removed';
 exception when others then if sqlerrm='Residual value silently removed' then raise; end if; end;
 begin
 perform public.liquidate_asset(unit_asset,100.14,null,null,null);
 raise exception 'Excess sale amount accepted';
 exception when others then if sqlerrm='Excess sale amount accepted' then raise; end if; end;
 begin
 perform public.liquidate_asset(unit_asset,100.13,0.000000000001,null,null);
 raise exception 'Residual quantity silently removed';
 exception when others then if sqlerrm='Residual quantity silently removed' then raise; end if; end;
 perform public.liquidate_asset(unit_asset,0.13,0.000000000001,wa,null);
 if public.wallet_balance_locked(wa)<>94.00 then raise exception 'Fractional liquidation cash mismatch'; end if;
end
$$;
reset role;
do $$
begin
 if (select value from public.assets where id='20000000-0000-0000-0000-000000000001')<>101.23 then raise exception 'Top-up precision lost'; end if;
 if (select quantity from public.assets where id='20000000-0000-0000-0000-000000000010')<>0.000000010001 then raise exception 'Quantity precision lost'; end if;
 if (select value from public.assets where id='20000000-0000-0000-0000-000000000010')<>100 then raise exception 'Invalid liquidation altered asset'; end if;
 if (select count(*) from public.asset_value_history where asset_id='20000000-0000-0000-0000-000000000010')<>2 then raise exception 'History count mismatch'; end if;
end
$$;
set local role authenticated;
select set_config('test.uid','a0000000-0000-0000-0000-000000000001',true);
select * from public.liquidate_asset('20000000-0000-0000-0000-000000000010',100,0.000000010001,null,null);
reset role;
do $$ begin
 if exists(select 1 from public.assets where id='20000000-0000-0000-0000-000000000010') then raise exception 'Full sale did not close asset'; end if;
end $$;
rollback;
select 'PASS: shared SQL balances, debt categories, fractional fees/top-up, 12-place quantity, invalid and full liquidation' as result;
