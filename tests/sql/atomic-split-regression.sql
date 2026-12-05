\set ON_ERROR_STOP on
-- Synthetic regression, run only against the fully migrated disposable database.
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('70000000-0000-4000-8000-000000000001','split-test@example.invalid','{}');
-- Emulate a write constraint that rejects the second posted row.
alter table public.transactions add constraint fixture_split_second_row_check
  check (kategori <> 'Synthetic fail second insert');
set local role authenticated;
select set_config('request.jwt.claim.sub','70000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role','authenticated', true);

do $$
declare
  v_id constant uuid := '70000000-0000-4000-8000-000000000101';
  v_bad_id constant uuid := '70000000-0000-4000-8000-000000000102';
  v_rows constant jsonb := '[{"kategori":"Makanan","nominal":"0.10","keterangan":""},{"kategori":"Transport","nominal":"0.20","keterangan":""}]';
  v_bad_rows constant jsonb := '[{"kategori":"Makanan","nominal":"0.10","keterangan":""},{"kategori":"Synthetic fail second insert","nominal":"0.20","keterangan":""}]';
  v_first jsonb;
  v_retry jsonb;
  v_wallet uuid;
begin
  select id into strict v_wallet from public.wallets where user_id=auth.uid() order by sort,name,id limit 1;
  begin
    perform public.add_split_transaction(v_bad_id, '2026-12-05', 'Pengeluaran', v_wallet, 0.30, v_bad_rows);
    raise exception 'Expected test second row to fail';
  exception when check_violation then null;
  end;
  if exists(select 1 from public.transactions where split_group_id = v_bad_id) then
    raise exception 'A failed split inserted partial rows';
  end if;
  -- A failed mutation must not poison its retry identity.
  perform public.add_split_transaction(v_bad_id, '2026-12-05', 'Pengeluaran', v_wallet, 0.30, v_rows);

  begin
    perform public.add_split_transaction(v_id, '2026-12-05', 'Pengeluaran', v_wallet, 0.31, v_rows);
    raise exception 'Expected a fixed-point mismatch to be rejected';
  exception when invalid_parameter_value then null;
  end;
  v_first := public.add_split_transaction(v_id, '2026-12-05', 'Pengeluaran', v_wallet, 0.30, v_rows);
  v_retry := public.add_split_transaction(v_id, '2026-12-05', 'Pengeluaran', v_wallet, 0.30, v_rows);
  if (v_retry ->> 'replayed')::boolean is distinct from true
     or v_first -> 'transactions' is distinct from v_retry -> 'transactions'
     or jsonb_array_length(v_first -> 'transactions') <> 2
     or (select sum(nominal) from public.transactions where split_group_id = v_id) is distinct from 0.30 then
    raise exception 'Replay duplicated or changed a committed split';
  end if;

  begin
    perform public.add_split_transaction(v_id, '2026-12-06', 'Pengeluaran', v_wallet, 0.30, v_rows);
    raise exception 'Expected conflicting replay payload to fail';
  exception when unique_violation then null;
  end;

  delete from public.transactions where id = (v_first -> 'transactions' -> 0 ->> 'id')::uuid;
  v_retry := public.add_split_transaction(v_id, '2026-12-05', 'Pengeluaran', v_wallet, 0.30, v_rows);
  if jsonb_array_length(v_retry -> 'transactions') <> 1 then raise exception 'Replay resurrected a deleted row'; end if;
end;
$$;
rollback;
