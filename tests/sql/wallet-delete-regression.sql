begin;
alter table public.wallets add constraint wallets_opening_balance_nonnegative check (opening_balance >= 0);
alter table public.transactions add constraint transactions_nominal_capped check (nominal > 0 and nominal <= 999999999999.99);
insert into public.profiles (id, status) values
  ('b0700000-0000-0000-0000-000000000001', 'active'),
  ('b0700000-0000-0000-0000-000000000002', 'active'),
  ('b0700000-0000-0000-0000-000000000003', 'active');
set local role authenticated;
select set_config('test.uid', 'b0700000-0000-0000-0000-000000000001', true);
do $$
declare
  v_uid uuid := auth.uid();
  v_removed uuid := gen_random_uuid();
  v_replacement uuid := gen_random_uuid();
  v_external uuid := gen_random_uuid();
  v_fee_transfer uuid := gen_random_uuid();
  v_backup jsonb;
  v_combined_before numeric;
  v_external_before numeric;
  v_restore_client_wallet uuid;
  v_restore_external_wallet uuid;
begin
  insert into public.wallets (id, user_id, name, sort, opening_balance) values
    (v_removed, v_uid, 'Removed bank', 1, 0),
    (v_replacement, v_uid, 'Replacement bank', 0, 0),
    (v_external, v_uid, 'External bank', 2, 100);
  insert into public.transactions (user_id, wallet_id, tanggal, tipe, kategori, nominal, keterangan)
    values (v_uid, v_removed, '2026-11-03', 'Pemasukan', 'Gaji', 100, 'Original income');
  insert into public.transfers (id, user_id, from_wallet, to_wallet, tanggal, kind, nominal, fee, keterangan)
    values
      (v_fee_transfer, v_uid, v_removed, v_replacement, '2026-11-10', 'transfer', 30, 7.50, 'Original note'),
      (gen_random_uuid(), v_uid, v_replacement, v_removed, '2026-11-11', 'transfer', 8, 2.50, 'Return'),
      (gen_random_uuid(), v_uid, v_removed, v_replacement, '2026-11-12', 'transfer', 1, 0, ''),
      (gen_random_uuid(), v_uid, v_removed, v_external, '2026-11-13', 'transfer', 20, 1.50, 'External');
  v_combined_before := public.wallet_balance_amount(v_uid, v_removed) + public.wallet_balance_amount(v_uid, v_replacement);
  v_external_before := public.wallet_balance_amount(v_uid, v_external);

  perform set_config('test.uid', 'b0700000-0000-0000-0000-000000000002', true);
  begin
    perform public.delete_wallet(v_removed);
    raise exception 'Another account deleted the wallet';
  exception when raise_exception then
    if sqlerrm <> 'Dompet tidak ditemukan.' then raise; end if;
  end;
  perform set_config('test.uid', v_uid::text, true);

  perform public.delete_wallet(v_removed);
  if exists (select 1 from public.wallets where id = v_removed)
     or (select opening_balance from public.wallets where id = v_replacement) is distinct from 0::numeric then
    raise exception 'Wallet deletion or opening balance mismatch';
  end if;
  if public.wallet_balance_amount(v_uid, v_replacement) is distinct from v_combined_before
     or public.wallet_balance_amount(v_uid, v_external) is distinct from v_external_before then
    raise exception 'Cash balance changed after wallet merge';
  end if;
  if (select count(*) from public.transfers where user_id = v_uid) <> 1
     or not exists (select 1 from public.transfers
                    where user_id = v_uid and from_wallet = v_replacement and to_wallet = v_external and fee = 1.50)
     or (select count(*) from public.transactions where user_id = v_uid and kategori = 'Biaya Transfer') <> 2
     or not exists (select 1 from public.transactions
                    where user_id = v_uid and wallet_id = v_replacement and tipe = 'Pengeluaran'
                      and tanggal = '2026-11-10' and nominal = 7.50 and keterangan like '%Original note'
                      and legacy_id = 'wallet-merge-fee:' || v_fee_transfer::text)
     or not exists (select 1 from public.transactions
                    where user_id = v_uid and wallet_id = v_replacement and tipe = 'Pengeluaran'
                      and tanggal = '2026-11-11' and nominal = 2.50) then
    raise exception 'Transfer fee or original history missing';
  end if;

  select jsonb_build_object(
    'wallets', (select jsonb_agg(jsonb_build_object('name',name,'kind',kind,'openingBalance',opening_balance) order by sort)
                from public.wallets where user_id = v_uid),
    'transactions', (select jsonb_agg(jsonb_build_object('legacyId',coalesce(t.legacy_id,t.id::text),
                     'tanggal',t.tanggal,'tipe',t.tipe,'kategori',t.kategori,'nominal',t.nominal,
                     'keterangan',t.keterangan,'walletName',w.name))
                     from public.transactions t join public.wallets w on w.id=t.wallet_id where t.user_id=v_uid),
    'transfers', (select jsonb_agg(jsonb_build_object('legacyId',x.id,'tanggal',x.tanggal,'kind',x.kind,
                  'nominal',x.nominal,'fee',x.fee,'keterangan',x.keterangan,'fromWalletName',f.name,'toWalletName',t.name))
                  from public.transfers x join public.wallets f on f.id=x.from_wallet
                  join public.wallets t on t.id=x.to_wallet where x.user_id=v_uid)
  ) into v_backup;

  perform set_config('test.uid', 'b0700000-0000-0000-0000-000000000003', true);
  perform public.restore_backup(v_backup);
  select id into v_restore_client_wallet from public.wallets where name = 'Replacement bank';
  select id into v_restore_external_wallet from public.wallets where name = 'External bank';
  if public.wallet_balance_amount(auth.uid(), v_restore_client_wallet) is distinct from v_combined_before
     or public.wallet_balance_amount(auth.uid(), v_restore_external_wallet) is distinct from v_external_before then
    raise exception 'Restored ledger differs from source';
  end if;
  if exists (select 1 from jsonb_each_text(public.restore_backup(v_backup)->'inserted') where value::int<>0) then
    raise exception 'Replaying post-delete backup duplicated data';
  end if;
end
$$;
rollback;
select 'PASS: wallet deletion with fees above opening balance, cross-account rejection, and backup restore' as result;
