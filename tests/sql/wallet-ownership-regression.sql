-- Synthetic fixture only; no real Supabase users or credentials.
\set ON_ERROR_STOP on
begin;
do $$
declare t text; r text; p text;
begin
  if not exists (select 1 from pg_proc where oid = 'public.set_default_wallet()'::regprocedure and proconfig = array['search_path=""']) then
    raise exception 'Default wallet search path not pinned';
  end if;
  foreach t in array array['wallets','transactions','transfers','asset_value_history'] loop
    foreach r in array array['anon','authenticated'] loop
      foreach p in array array['TRUNCATE','TRIGGER','REFERENCES'] loop
        if has_table_privilege(r,'public.'||t,p) then raise exception 'Unexpected privilege % % %',r,t,p; end if;
      end loop;
      if not has_table_privilege(r,'public.'||t,'SELECT') then raise exception 'SELECT grant lost'; end if;
    end loop;
  end loop;
  if (select count(*) from pg_constraint where confrelid='public.wallets'::regclass and contype='f' and convalidated and cardinality(conkey)=2) <> 4 then
    raise exception 'Expected four validated composite wallet foreign keys';
  end if;
end
$$;
set local role authenticated;
select set_config('test.uid','a0000000-0000-0000-0000-000000000001',true);
do $$
declare a uuid := 'a0000000-0000-0000-0000-000000000001';
        wa uuid := '10000000-0000-0000-0000-000000000001';
        wb uuid := '10000000-0000-0000-0000-000000000002';
begin
  if (select count(*) from public.wallets) <> 1 then raise exception 'RLS read isolation failed'; end if;
  insert into public.transactions values (1,a,null);
  if (select wallet_id from public.transactions where id=1) is distinct from wa then raise exception 'default wallet changed'; end if;
  insert into public.transfers values (1,a,wa,null);
  insert into public.asset_value_history values (1,a,wa);
  begin
    insert into public.transactions values (2,a,wb);
    raise exception 'invalid transaction reference accepted';
  exception when foreign_key_violation then null; end;
  begin
    update public.transactions set wallet_id=wb where id=1;
    raise exception 'invalid transaction update accepted';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.transfers values (2,a,wb,null);
    raise exception 'invalid source reference accepted';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.transfers values (3,a,wa,wb);
    raise exception 'invalid destination reference accepted';
  exception when foreign_key_violation then null; end;
  begin
    update public.transfers set to_wallet=wb where id=1;
    raise exception 'invalid transfer update accepted';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.asset_value_history values (2,a,wb);
    raise exception 'invalid history reference accepted';
  exception when foreign_key_violation then null; end;
  delete from public.wallets where id=wa;
  if not exists (select 1 from public.transactions where id=1 and user_id=a and wallet_id is null)
     or not exists (select 1 from public.transfers where id=1 and user_id=a and from_wallet is null and to_wallet is null)
     or not exists (select 1 from public.asset_value_history where id=1 and user_id=a and wallet_id is null) then
    raise exception 'wallet deletion did not preserve history and user ownership';
  end if;
end
$$;
reset role;
rollback;
select 'PASS: wallet ownership, default wallet, nullable references, RLS and privileges' as result;
