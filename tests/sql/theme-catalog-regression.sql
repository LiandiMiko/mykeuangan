set ON_ERROR_STOP on
begin;
set local role authenticated;
select set_config('test.uid', 'b0690000-0000-0000-0000-000000000003', true);
do $$
begin
  if (select count(*) from public.theme_catalog) <> 2 then
    raise exception 'failed to read theme catalog as user';
  end if;
  update public.theme_catalog set enabled = false where theme = 'theme-pixel';
  if found then raise exception 'ordinary user can modify catalog'; end if;
end
$$;
select set_config('test.uid', 'b0690000-0000-0000-0000-000000000004', true);
do $$
begin
  update public.theme_catalog set enabled = false where theme = 'theme-pixel';
  if found then raise exception 'suspended admin can modify catalog'; end if;
end
$$;
select set_config('test.uid', 'b0690000-0000-0000-0000-000000000001', true);
do $$
begin
  update public.theme_catalog set enabled = false where theme = 'theme-pixel';
  if not found then raise exception 'active admin cannot modify catalog'; end if;
  if (select enabled from public.theme_catalog where theme = 'theme-pixel') then
    raise exception 'admin change not visible';
  end if;
  if has_table_privilege('anon','public.theme_catalog','select') or
     has_table_privilege('authenticated','public.theme_catalog','delete') or
     has_column_privilege('authenticated','public.theme_catalog','theme','update') then
    raise exception 'unexpected catalog privileges';
  end if;
end
$$;
rollback;
