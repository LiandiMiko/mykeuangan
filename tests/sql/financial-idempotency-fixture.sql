\set ON_ERROR_STOP on
create table auth.users(id uuid primary key);
insert into auth.users select id from public.profiles;
-- Another active principal to test that request keys are user-scoped.
insert into auth.users values ('a0000000-0000-0000-0000-000000000003');
insert into public.profiles values ('a0000000-0000-0000-0000-000000000003','active');
insert into public.financial_goals values ('30000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000003','C',1000,0,null);
