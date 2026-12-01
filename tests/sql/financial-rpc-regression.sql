\set ON_ERROR_STOP on
begin;
do $$
declare n text; r text;
begin
 foreach n in array array['chain_admin_audit_log_entry','prevent_admin_audit_logs_mutation','prevent_admin_lockout','record_asset_value_change','record_financial_goal_change','bump_version','set_default_wallet'] loop
 foreach r in array array['anon','authenticated'] loop
 if has_function_privilege(r,'public.'||n||'()','execute') then raise exception 'Unexpected trigger execute: % %',r,n; end if;
 end loop;
 end loop;
end
$$;
set local role authenticated;
select set_config('test.uid','a0000000-0000-0000-0000-000000000002',true);
do $$
declare stmt text;
begin
 foreach stmt in array array[
 'select * from public.create_asset_with_expense(''B'',''Other'','''',0,0,10,''10000000-0000-0000-0000-000000000002'',null)',
 'select public.top_up_asset(''20000000-0000-0000-0000-000000000002'',10,null,null,null,null)',
 'select * from public.liquidate_asset(''20000000-0000-0000-0000-000000000002'',10,null,null,null)',
 'select public.contribute_to_goal(''30000000-0000-0000-0000-000000000002'',10,null,null)'
 ] loop
 begin
 execute stmt;
 raise exception 'Suspended call unexpectedly succeeded';
 exception when insufficient_privilege then
 if sqlerrm <> 'Akun tidak aktif.' then raise; end if;
 end;
 end loop;
end
$$;
select set_config('test.uid','a0000000-0000-0000-0000-000000000001',true);
select public.top_up_asset('20000000-0000-0000-0000-000000000001',10,null,null,null,null);
select * from public.liquidate_asset('20000000-0000-0000-0000-000000000001',5,null,null,null);
select public.contribute_to_goal('30000000-0000-0000-0000-000000000001',10,null,null);
select * from public.create_asset_with_expense('New','Other','',0,0,10,'10000000-0000-0000-0000-000000000001',null);
reset role;
do $$
begin
 if (select value from public.assets where id='20000000-0000-0000-0000-000000000001') <> 105 then raise exception 'Active asset operation failed'; end if;
 if (select current_amount from public.financial_goals where id='30000000-0000-0000-0000-000000000001') <> 10 then raise exception 'Active goal failed'; end if;
 if (select value from public.assets where id='20000000-0000-0000-0000-000000000002') <> 100 then raise exception 'Suspended asset changed'; end if;
 if (select current_amount from public.financial_goals where id='30000000-0000-0000-0000-000000000002') <> 0 then raise exception 'Suspended goal changed'; end if;
end
$$;
rollback;
select 'PASS: suspended RPC blocked, active RPC allowed, trigger ACL restricted' as result;
