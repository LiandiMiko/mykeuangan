-- Pin the default-wallet trigger's function search path.
-- The existing function uses public.wallets explicitly; keep its body,
-- SECURITY INVOKER semantics, signature and grants unchanged.
-- No table or row changes. Safe to re-run after db/002_wallets.sql.
begin;
alter function public.set_default_wallet() set search_path = '';
commit;
