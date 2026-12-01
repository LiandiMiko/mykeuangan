\set ON_ERROR_STOP on
begin;
do $$
begin
 if has_function_privilege('anon','public.execute_financial_request(uuid,text,jsonb)','execute') or has_schema_privilege('authenticated','finance_private','usage') or has_table_privilege('authenticated','finance_private.rpc_requests','select') then raise exception 'Registry privilege leak'; end if;
end
$$;
set local role authenticated;
select set_config('test.uid','a0000000-0000-0000-0000-000000000001',true);
do $$
declare
 k uuid;
 p jsonb;
 x jsonb;
 y jsonb;
 op text;
begin
 for op,p in select * from (values
 ('create_asset_with_expense',jsonb_build_object('p_name','Keyed','p_type','Other','p_symbol','','p_quantity',0,'p_buy_price',0,'p_amount',10,'p_wallet_id','10000000-0000-0000-0000-000000000001','p_date','2026-12-01')),
 ('top_up_asset',jsonb_build_object('p_asset_id','20000000-0000-0000-0000-000000000001','p_amount',10)),
 ('liquidate_asset',jsonb_build_object('p_asset_id','20000000-0000-0000-0000-000000000001','p_amount',5)),
 ('contribute_to_goal',jsonb_build_object('p_goal_id','30000000-0000-0000-0000-000000000001','p_amount',10))
 ) as v(op,p) loop
   k := gen_random_uuid();
   x := public.execute_financial_request(k,op,p);
   y := public.execute_financial_request(k,op,p);
   if x is distinct from y then raise exception 'Replay changed result: %',op; end if;
   begin
     perform public.execute_financial_request(k,op,p||'{"p_amount":999}'::jsonb);
     raise exception 'Changed payload accepted';
   exception when invalid_parameter_value then null; end;
 end loop;
 begin
   perform public.execute_financial_request('50000000-0000-0000-0000-000000000001','contribute_to_goal','{"p_goal_id":"30000000-0000-0000-0000-000000000001","p_amount":-1}');
   raise exception 'Invalid contribution succeeded';
 exception when others then
   if sqlerrm='Invalid contribution succeeded' then raise; end if;
 end;
 perform public.execute_financial_request('50000000-0000-0000-0000-000000000001','contribute_to_goal','{"p_goal_id":"30000000-0000-0000-0000-000000000001","p_amount":1}');
 perform public.execute_financial_request('50000000-0000-0000-0000-000000000002','contribute_to_goal','{"p_goal_id":"30000000-0000-0000-0000-000000000001","p_amount":2}');
end
$$;
select set_config('test.uid','a0000000-0000-0000-0000-000000000003',true);
select public.execute_financial_request('50000000-0000-0000-0000-000000000002','contribute_to_goal','{"p_goal_id":"30000000-0000-0000-0000-000000000003","p_amount":3}');
select set_config('test.uid','a0000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin
 perform public.execute_financial_request(gen_random_uuid(),'contribute_to_goal','{"p_goal_id":"30000000-0000-0000-0000-000000000002","p_amount":1}');
 raise exception 'Suspended request accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
begin
 if (select count(*) from public.assets where name='Keyed')<>1 then raise exception 'Duplicate purchase'; end if;
 if (select value from public.assets where id='20000000-0000-0000-0000-000000000001')<>105 then raise exception 'Duplicate asset delta'; end if;
 if (select current_amount from public.financial_goals where id='30000000-0000-0000-0000-000000000001')<>13 then raise exception 'Duplicate contribution'; end if;
 if (select current_amount from public.financial_goals where id='30000000-0000-0000-0000-000000000003')<>3 then raise exception 'Cross-user key collision'; end if;
 if (select count(*) from finance_private.rpc_requests)<>7 then raise exception 'Unexpected registry count'; end if;
end
$$;
rollback;
select 'PASS: four financial RPC replay, mismatch, rollback, privileges, user scoping' as result;
