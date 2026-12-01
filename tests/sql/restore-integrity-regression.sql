\set ON_ERROR_STOP on
begin;
set local role authenticated;
select set_config('test.uid','a0000000-0000-0000-0000-000000000001',true);
do $$
declare
 p jsonb := '{
 "wallets":[{"name":"Restore source","kind":"bank","openingBalance":100},{"name":"Restore cash","kind":"cash","openingBalance":0}],
 "categories":[{"tipe":"pengeluaran","name":"Restore"}],
 "entities":[{"grp":"UtangPerson","name":"Fixture"}],
 "transactions":[{"legacyId":"same-1","tanggal":"2026-12-01","tipe":"Pengeluaran","kategori":"Restore","nominal":0.25,"walletName":"Restore source"},{"legacyId":"same-2","tanggal":"2026-12-01","tipe":"Pengeluaran","kategori":"Restore","nominal":0.25,"walletName":"Restore source"}],
 "transfers":[{"legacyId":"transfer-1","tanggal":"2026-12-01","kind":"transfer","nominal":49.75,"fromWalletName":"Restore source","toWalletName":"Restore cash"},{"legacyId":"transfer-2","tanggal":"2026-12-01","kind":"transfer","nominal":49.75,"fromWalletName":"Restore source","toWalletName":"Restore cash"}],
 "budgets":[{"bulan":"2026-12","kategori":"Restore","jumlah":10}],
 "goals":[{"name":"Restore goal","targetAmount":100,"currentAmount":20}],
 "recurring":[{"tipe":"Pengeluaran","kategori":"Restore schedule","nominal":1.25,"dayOfMonth":1,"lastRun":"2026-12-01","active":true}],
 "assets":[{"name":"Restore asset","type":"Crypto","symbol":"BTC","quantity":0.000000010001,"buyPrice":100.1234,"value":15.25}],
 "debtDueDates":{"UtangPerson::Fixture":"2026-12-31"}}';
 a jsonb;
 b jsonb;
 w uuid;
 c uuid;
 original_id text;
begin
 a:=public.restore_backup(p);
 if (a->'inserted'->>'transactions')::int<>2 or (a->'inserted'->>'transfers')::int<>2 then raise exception 'Stable distinct IDs lost'; end if;
 b:=public.restore_backup(p);
 if exists(select 1 from jsonb_each_text(b->'inserted') where value::int<>0) then raise exception 'Replay inserted duplicate rows'; end if;
 select id into w from public.wallets where name='Restore source';
 select id into c from public.wallets where name='Restore cash';
 if public.wallet_balance_locked(w)<>0 or public.wallet_balance_locked(c)<>99.50 then raise exception 'Restore balances mismatch'; end if;
 select id::text into original_id from public.transactions where legacy_id='same-1';
 b:=public.restore_backup(jsonb_build_object('transactions',jsonb_build_array((p->'transactions'->0)||jsonb_build_object('legacyId',original_id))));
 if (b->'inserted'->>'transactions')::int<>0 then raise exception 'Current row id replay duplicated'; end if;
 if not exists(select 1 from public.recurring where kategori='Restore schedule' and last_run='2026-12-01') then raise exception 'Recurring marker lost'; end if;
 if (select value::jsonb->>'UtangPerson::Fixture' from public.settings where key='debtDueDates') is distinct from '2026-12-31' then raise exception 'Debt due date lost'; end if;
 if not exists(select 1 from public.assets where name='Restore asset' and quantity=0.000000010001 and value=15.25) then raise exception 'Asset precision lost'; end if;
 begin
 perform public.restore_backup('{"wallets":[{"name":"Rollback wallet","openingBalance":100}],"transactions":[{"tanggal":"2026-12-01","tipe":"Pengeluaran","kategori":"X","nominal":1,"walletName":"Rollback wallet"}],"transfers":[{"tanggal":"2026-12-01","kind":"transfer","nominal":200,"fromWalletName":"Rollback wallet","toWalletName":"Restore cash"}]}');
 raise exception 'Overspend accepted';
 exception when others then if sqlerrm='Overspend accepted' then raise; end if; end;
 if exists(select 1 from public.wallets where name='Rollback wallet') or exists(select 1 from public.transactions where kategori='X') then raise exception 'Partial restore committed'; end if;
end
$$;
select set_config('test.uid','a0000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin
 perform public.restore_backup('{}');
 raise exception 'Suspended restore accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
select 'PASS: restore all collections, stable IDs, zero-balance replay, recurring marker, precision and atomic rollback' as result;
