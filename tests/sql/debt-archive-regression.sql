begin;
insert into auth.users(id, email) values
  ('83000000-0000-0000-0000-000000000001', 'tx-v2-a@example.test'),
  ('83000000-0000-0000-0000-000000000002', 'tx-v2-b@example.test');
insert into public.profiles(id, email, status) values
  ('83000000-0000-0000-0000-000000000001', 'tx-v2-a@example.test', 'active'),
  ('83000000-0000-0000-0000-000000000002', 'tx-v2-b@example.test', 'active')
on conflict (id) do update set status = 'active';
insert into public.wallets(id, user_id, name, sort, opening_balance) values
  ('83000000-0000-0000-0000-0000000000a1', '83000000-0000-0000-0000-000000000001', 'Uji RPC v2', 0, 1000000),
  ('83000000-0000-0000-0000-0000000000b1', '83000000-0000-0000-0000-000000000002', 'Uji RPC v2', 0, 1000000);
insert into public.transactions(user_id,tanggal,tipe,kategori,nominal,wallet_id)
select user_id,current_date,'Pemasukan','UtangApp - Tes',12000,id from public.wallets where id in
('83000000-0000-0000-0000-0000000000a1','83000000-0000-0000-0000-0000000000b1');
set local role authenticated;
select set_config('request.jwt.claim.sub','83000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare
 u uuid := auth.uid();
 snap jsonb;
 result jsonb;
 original jsonb := public.get_financial_aggregates();
begin
 if has_function_privilege('anon','public.archive_debt_v1(uuid,text,text,boolean,jsonb)','execute') then raise exception 'anon'; end if;
 select jsonb_object_agg(id::text,version) into snap from public.transactions where user_id=u and kategori='UtangApp - Tes';
 result := public.archive_debt_v1(u,'UtangApp','Tes',false,snap);
 if jsonb_array_length(result)<>1 or result->0->>'kategori'<>'Utang#A: Tes' or (result->0->>'nominal')::numeric<>12000 then raise exception 'archive'; end if;
 if public.get_financial_aggregates()->'wallets_total' is distinct from original->'wallets_total' or (public.get_financial_aggregates()->>'utang_total')::numeric<>0 then raise exception 'wrong totals'; end if;
 begin
  perform public.archive_debt_v1(u,'UtangApp','Tes',true,snap);
  raise exception 'stale accepted';
 exception when others then if sqlerrm <> 'Stale debt history' then raise; end if; end;
 select jsonb_object_agg(id::text,version) into snap from public.transactions where user_id=u and kategori='Utang#A: Tes';
 begin
  perform public.archive_debt_v1('83000000-0000-0000-0000-000000000002','UtangApp','Tes',true,snap);
  raise exception 'owner';
 exception when others then if sqlerrm <> 'Invalid debt request' then raise; end if; end;
 perform public.archive_debt_v1(u,'UtangApp','Tes',true,snap);
 if not exists(select from public.entities where user_id=u and grp='UtangApp' and name='Tes') then raise exception 'restore'; end if;
 select jsonb_object_agg(id::text,version) into snap from public.transactions where user_id=u and kategori='UtangApp - Tes';
 perform public.archive_debt_v1(u,'UtangApp','Tes',false,snap);
 if exists(select from public.entities where user_id=u and grp='UtangApp' and name='Tes') then raise exception 'entity'; end if;
end $$;
reset role;
do $$ begin
 if not exists(select from public.transactions where user_id='83000000-0000-0000-0000-000000000002' and kategori='UtangApp - Tes') then raise exception 'other account'; end if;
end $$;
rollback;
