begin;
insert into public.profiles (id, status) values
  ('b0710000-0000-0000-0000-000000000001', 'active'),
  ('b0710000-0000-0000-0000-000000000002', 'active');
insert into public.wallets (id, user_id, name, sort, opening_balance) values
  ('b0710000-0000-0000-0000-000000000011', 'b0710000-0000-0000-0000-000000000001', 'Legacy default', 0, -40),
  ('b0710000-0000-0000-0000-000000000012', 'b0710000-0000-0000-0000-000000000001', 'First remaining', 1, 10),
  ('b0710000-0000-0000-0000-000000000013', 'b0710000-0000-0000-0000-000000000001', 'Eligible', 2, 50),
  ('b0710000-0000-0000-0000-000000000021', 'b0710000-0000-0000-0000-000000000002', 'Legacy without replacement', 0, -40),
  ('b0710000-0000-0000-0000-000000000022', 'b0710000-0000-0000-0000-000000000002', 'Insufficient replacement', 1, 10);
alter table public.wallets add constraint wallets_opening_balance_nonnegative check (opening_balance >= 0) not valid;
set local role authenticated;
select set_config('test.uid', 'b0710000-0000-0000-0000-000000000001', true);
insert into public.transactions (user_id, wallet_id, tanggal, tipe, kategori, nominal)
values (auth.uid(), 'b0710000-0000-0000-0000-000000000011', '2026-11-07', 'Pemasukan', 'Legacy unassigned income', 45);
-- Existing unassigned transaction. The current insert trigger assigns a wallet,
-- so clear the reference afterwards to reproduce historical data.
update public.transactions set wallet_id = null where user_id = auth.uid();
do $$
declare
  removed uuid := 'b0710000-0000-0000-0000-000000000011';
  first_remaining uuid := 'b0710000-0000-0000-0000-000000000012';
  eligible uuid := 'b0710000-0000-0000-0000-000000000013';
  combined_before numeric := public.wallet_balance_amount(auth.uid(), removed) + public.wallet_balance_amount(auth.uid(), eligible);
begin
  perform public.delete_wallet(removed);
  if exists (select 1 from public.wallets where id = removed)
     or public.wallet_balance_amount(auth.uid(), eligible) is distinct from combined_before
     or public.wallet_balance_amount(auth.uid(), first_remaining) is distinct from 10::numeric
     or not exists (select 1 from public.transactions where user_id = auth.uid() and wallet_id = eligible) then
    raise exception 'Legacy wallet merge lost cash or reassigned history to the wrong destination';
  end if;
end
$$;
select set_config('test.uid', 'b0710000-0000-0000-0000-000000000002', true);
do $$
declare
  removed uuid := 'b0710000-0000-0000-0000-000000000021';
  failed_constraint text;
begin
  begin
    perform public.delete_wallet(removed);
    raise exception 'Negative merge without a valid replacement was accepted';
  exception when check_violation then
    get stacked diagnostics failed_constraint = constraint_name;
    if failed_constraint is distinct from 'wallets_opening_balance_nonnegative' then raise; end if;
  end;
  if (select count(*) from public.wallets where user_id = auth.uid()) <> 2
     or (select opening_balance from public.wallets where id = removed) is distinct from -40::numeric then
    raise exception 'Rejected merge changed legacy wallet data';
  end if;
end
$$;
rollback;
select 'PASS: negative legacy opening chooses an eligible wallet, preserves unassigned history, and refuses invalid merges' as result;
