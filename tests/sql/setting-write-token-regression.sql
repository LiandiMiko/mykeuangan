begin;
do $$
declare
 u uuid;
 v uuid;
begin
 u := '83000000-0000-0000-0000-000000000002';
 insert into auth.users(id,email) values(u,'cas@example.test');
 insert into public.settings(user_id,key,value) values(u,'arisanGroups','{}')
 on conflict(user_id,key) do update set value = excluded.value returning write_token into v;
 if v is null then raise exception 'token kosong'; end if;
 update public.settings set value='{}' where user_id=u and key='arisanGroups' and write_token=v;
 if not found then raise exception 'versi benar ditolak'; end if;
 update public.settings set value='{}' where user_id=u and key='arisanGroups' and write_token=v;
 if found then raise exception 'versi lama diterima'; end if;
end;
$$;
rollback;
