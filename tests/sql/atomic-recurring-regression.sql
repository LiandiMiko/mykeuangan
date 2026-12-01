\set ON_ERROR_STOP on
begin;
do $$
begin
 if has_function_privilege('anon','public.post_recurring_occurrence(uuid,date,date,uuid)','execute') then raise exception 'Anon execute granted'; end if;
end
$$;
set local role authenticated;
select set_config('test.uid','a0000000-0000-0000-0000-000000000001',true);
do $$
declare a jsonb; b jsonb;
begin
 a:=public.post_recurring_occurrence('40000000-0000-0000-0000-000000000001','2026-11-30','2026-12-01',null);
 b:=public.post_recurring_occurrence('40000000-0000-0000-0000-000000000001','2026-11-30','2026-12-02',null);
 if not (a->>'created')::boolean or (b->>'created')::boolean or a->'transaction'->>'id' is distinct from b->'transaction'->>'id' then raise exception 'Replay did not return same transaction'; end if;
 if (a->'transaction'->>'nominal')::numeric<>12.34 then raise exception 'Amount precision lost'; end if;
 if (select last_run from public.recurring where id='40000000-0000-0000-0000-000000000001')<>'2026-11-30' then raise exception 'Occurrence month lost'; end if;
 if not (public.post_recurring_occurrence('40000000-0000-0000-0000-000000000001','2026-12-31','2026-12-31',null)->>'created')::boolean then raise exception 'Next month incorrectly skipped'; end if;
 if (public.post_recurring_occurrence('40000000-0000-0000-0000-000000000003','2026-11-01','2026-11-02',null)->>'created')::boolean then raise exception 'Legacy occurrence repeated'; end if;
 begin
 perform public.post_recurring_occurrence('40000000-0000-0000-0000-000000000002','2026-11-01','2026-11-01',null);
 raise exception 'Foreign rule accepted';
 exception when insufficient_privilege then null; end;
 begin
 perform public.post_recurring_occurrence('40000000-0000-0000-0000-000000000004','2026-11-01','2026-11-01',null);
 raise exception 'Invalid amount accepted';
 exception when check_violation then null; end;
 if (select last_run from public.recurring where id='40000000-0000-0000-0000-000000000004') is not null then raise exception 'Failed validation consumed rule'; end if;
 begin
 perform public.post_recurring_occurrence('40000000-0000-0000-0000-000000000007','2026-11-01','2026-11-01',null);
 raise exception 'Forced insert failure was ignored';
 exception when check_violation then null; end;
 if (select last_run from public.recurring where id='40000000-0000-0000-0000-000000000007') is not null then raise exception 'Failed insert consumed rule'; end if;
 begin
 perform public.post_recurring_occurrence('40000000-0000-0000-0000-000000000005','2026-11-01','2026-11-01','10000000-0000-0000-0000-000000000002');
 raise exception 'Foreign wallet accepted';
 exception when foreign_key_violation then null; end;
end
$$;
select set_config('test.uid','a0000000-0000-0000-0000-000000000002',true);
do $$
begin
 begin
 perform public.post_recurring_occurrence('40000000-0000-0000-0000-000000000002','2026-11-01','2026-11-01',null);
 raise exception 'Suspended user accepted';
 exception when insufficient_privilege then null; end;
end
$$;
reset role;
set local role service_role;
select set_config('test.uid','',true);
do $$
declare d date := (now() at time zone 'Asia/Jakarta')::date; m date := date_trunc('month',d)::date;
begin
 if not (public.post_recurring_occurrence('40000000-0000-0000-0000-000000000006',m,d,null)->>'created')::boolean then raise exception 'Cron failed'; end if;
 if (public.post_recurring_occurrence('40000000-0000-0000-0000-000000000006',m,d,null)->>'created')::boolean then raise exception 'Cron retry duplicated'; end if;
 begin
 perform public.post_recurring_occurrence('40000000-0000-0000-0000-000000000002',m,d,null);
 raise exception 'Cron posted suspended rule';
 exception when insufficient_privilege then null; end;
end
$$;
reset role;
rollback;
select 'PASS: monthly replay, late posting, legacy marker, authorization, service role and rollback' as result;
