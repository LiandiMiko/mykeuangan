-- One recurring occurrence per rule and calendar month.
-- Keep transaction date separate from the scheduled occurrence.
-- Legacy last_run remains respected. No historical data is rewritten.
begin;
set local lock_timeout = '5s';

create or replace function public.post_recurring_occurrence(
  p_rule_id uuid, p_occurrence_date date, p_post_date date, p_wallet_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_rule public.recurring%rowtype;
  v_tx public.transactions%rowtype;
  v_month date;
  v_due date;
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_key text;
  v_wallet uuid;
  v_service boolean := current_user = 'service_role';
begin
  if not v_service and (auth.uid() is null or not public.is_active_user()) then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
  end if;
  if p_occurrence_date is null or p_post_date is null then
    raise exception 'Tanggal rutin tidak valid.' using errcode = '22023';
  end if;
  v_month := date_trunc('month', p_occurrence_date)::date;
  if v_month > date_trunc('month', p_post_date)::date then
    raise exception 'Periode rutin tidak valid.' using errcode = '22023';
  end if;

  select * into v_rule from public.recurring r
  where r.id = p_rule_id and (v_service or r.user_id = auth.uid())
  for update;
  if not found then
    raise exception 'Jadwal rutin tidak ditemukan.' using errcode = '42501';
  end if;
  if v_service and not exists (select 1 from public.profiles p where p.id = v_rule.user_id and p.status = 'active') then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
  end if;
  v_due := least(v_month + (v_rule.day_of_month - 1), (v_month + interval '1 month - 1 day')::date);
  if v_service and (p_post_date <> v_today or p_occurrence_date <> v_due or v_due > v_today) then
    raise exception 'Jadwal rutin belum jatuh tempo.' using errcode = '22023';
  end if;
  v_key := 'recurring:' || v_rule.id::text || ':' || to_char(v_month, 'YYYY-MM');
  select * into v_tx from public.transactions t
  where t.user_id = v_rule.user_id and t.idempotency_key = v_key;
  if found then
    if v_tx.source <> 'recurring' then
      raise exception 'Kunci transaksi rutin konflik.' using errcode = '23505';
    end if;
    return jsonb_build_object('created',false,'transaction',to_jsonb(v_tx));
  end if;
  if not v_rule.active or v_rule.last_run >= v_month then
    return jsonb_build_object('created',false,'transaction',null);
  end if;
  if v_rule.nominal <= 0 or v_rule.nominal > 999999999999.99 then
    raise exception 'Nominal rutin tidak valid.' using errcode = '23514';
  end if;

  v_wallet := p_wallet_id;
  if v_wallet is null then
    select w.id into v_wallet from public.wallets w
    where w.user_id = v_rule.user_id order by w.sort,w.name limit 1;
  elsif not exists (select 1 from public.wallets w where w.id=v_wallet and w.user_id=v_rule.user_id) then
    raise exception 'Dompet tidak ditemukan atau bukan milik Anda.' using errcode = '23503';
  end if;
  insert into public.transactions(user_id,tanggal,tipe,kategori,nominal,keterangan,source,wallet_id,idempotency_key)
  values(v_rule.user_id,p_post_date,v_rule.tipe,v_rule.kategori,v_rule.nominal,
    case when btrim(v_rule.keterangan) = '' then '(rutin)' else btrim(v_rule.keterangan) || ' (rutin)' end,
    'recurring',v_wallet,v_key)
  returning * into v_tx;
  -- Record the occurrence month, including late posting across month boundaries.
  update public.recurring set last_run=least(p_post_date,v_due) where id=v_rule.id and user_id=v_rule.user_id;
  return jsonb_build_object('created',true,'transaction',to_jsonb(v_tx));
end;
$$;
revoke all on function public.post_recurring_occurrence(uuid,date,date,uuid) from public,anon;
grant execute on function public.post_recurring_occurrence(uuid,date,date,uuid) to authenticated,service_role;
commit;
