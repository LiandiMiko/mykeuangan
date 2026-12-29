begin;
do $test$
declare k text;
begin
  foreach k in array array['pending','undo','lock','batch','confirm','wizard'] loop
    insert into public.telegram_pending values (-740001,k,'{}',now()+interval '5 minutes');
  end loop;
  begin
    insert into public.telegram_pending values (-740001,'unknown','{}',now());
    raise exception 'unknown kind accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.telegram_pending values (-740001,'wizard','{}',now());
    raise exception 'duplicate session accepted';
  exception when unique_violation then null;
  end;
  if not (select relrowsecurity from pg_class where oid='public.telegram_pending'::regclass) then
    raise exception 'RLS disabled';
  end if;
end
$test$;
rollback;
