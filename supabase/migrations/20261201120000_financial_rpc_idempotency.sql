-- Additive idempotent gateway. Legacy RPC signatures remain available.
begin;
set local lock_timeout = '5s';
create schema if not exists finance_private;
revoke all on schema finance_private from public, anon, authenticated;
create table finance_private.rpc_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  operation text not null,
  payload jsonb not null,
  result jsonb,
  created_at timestamptz not null default now(),
  primary key(user_id,request_id)
);
alter table finance_private.rpc_requests enable row level security;
revoke all on finance_private.rpc_requests from public, anon, authenticated;

create or replace function public.execute_financial_request(
  p_request_id uuid, p_operation text, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_request finance_private.rpc_requests%rowtype;
  v_result jsonb;
begin
  if v_user is null or not public.is_active_user() then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
  end if;
  if p_request_id is null or p_operation is null or
    p_operation not in ('create_asset_with_expense','top_up_asset','liquidate_asset','contribute_to_goal')
    or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>8192 then
    raise exception 'Request finansial tidak valid.' using errcode='22023';
  end if;
  -- Unique key waits for a concurrent request to commit/rollback.
  insert into finance_private.rpc_requests(user_id,request_id,operation,payload)
  values(v_user,p_request_id,p_operation,p_payload)
  on conflict(user_id,request_id) do nothing;
  select * into strict v_request from finance_private.rpc_requests r
    where r.user_id=v_user and r.request_id=p_request_id for update;
  if v_request.operation is distinct from p_operation or v_request.payload is distinct from p_payload then
    raise exception 'Kunci request telah digunakan untuk data berbeda.' using errcode='22023';
  end if;
  if v_request.result is not null then return v_request.result; end if;

  -- No dynamic SQL; delegate all validation and calculations to the existing RPCs.
  case p_operation
  when 'create_asset_with_expense' then
    select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) into v_result
    from public.create_asset_with_expense(p_payload->>'p_name',p_payload->>'p_type',p_payload->>'p_symbol',
      (p_payload->>'p_quantity')::numeric,(p_payload->>'p_buy_price')::numeric,(p_payload->>'p_amount')::numeric,
      (p_payload->>'p_wallet_id')::uuid,(p_payload->>'p_date')::date) t;
  when 'top_up_asset' then
    perform public.top_up_asset((p_payload->>'p_asset_id')::uuid,(p_payload->>'p_amount')::numeric,
      (p_payload->>'p_price')::numeric,(p_payload->>'p_quantity')::numeric,(p_payload->>'p_wallet_id')::uuid,(p_payload->>'p_date')::date);
    v_result := 'null'::jsonb;
  when 'liquidate_asset' then
    select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) into v_result
    from public.liquidate_asset((p_payload->>'p_asset_id')::uuid,(p_payload->>'p_amount')::numeric,
      (p_payload->>'p_quantity')::numeric,(p_payload->>'p_wallet_id')::uuid,(p_payload->>'p_date')::date) t;
  when 'contribute_to_goal' then
    v_result := public.contribute_to_goal((p_payload->>'p_goal_id')::uuid,(p_payload->>'p_amount')::numeric,
      (p_payload->>'p_wallet_id')::uuid,(p_payload->>'p_date')::date);
  end case;
  v_result := coalesce(v_result,'null'::jsonb);
  update finance_private.rpc_requests set result=v_result where user_id=v_user and request_id=p_request_id;
  return v_result;
end;
$$;
revoke all on function public.execute_financial_request(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.execute_financial_request(uuid,text,jsonb) to authenticated;
commit;
