do $$ begin
  if exists(select from public.transactions where btrim(kategori) ~ '^(Utang#[AU]|Piutang#P): .+$')
    or exists(select from public.categories where btrim(name) ~ '^(Utang#[AU]|Piutang#P): .+$')
    or exists(select from public.recurring where btrim(kategori) ~ '^(Utang#[AU]|Piutang#P): .+$')
  then raise exception 'Debt archive namespace already in use'; end if;
end $$;
-- Kandidat Gelombang 5. Uji pada database sintetis sebelum pemasangan.
create or replace function public.archive_debt_v1(
  p_owner uuid, p_group text, p_name text, p_restore boolean, p_expected jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  u uuid := auth.uid();
  active_cat text := p_group || ' - ' || p_name;
  archive_cat text := (case p_group when 'UtangApp' then 'Utang#A' when 'UtangPerson' then 'Utang#U' when 'Piutang' then 'Piutang#P' end) || ': ' || p_name;
  src text;
  dst text;
  snapshot jsonb;
  changed jsonb;
begin
  if u is null or u is distinct from p_owner or archive_cat is null or p_restore is null
    or btrim(p_name) = '' or char_length(archive_cat)>80 or char_length(active_cat)>80
    or jsonb_typeof(p_expected) is distinct from 'object' or p_expected='{}'::jsonb
  then raise exception 'Invalid debt request'; end if;
  src := case when p_restore then archive_cat else active_cat end;
  dst := case when p_restore then active_cat else archive_cat end;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text || active_cat, 0));
  perform 1 from public.entities where user_id=u and grp=p_group and name=p_name for update;
  if found and p_restore then raise exception 'Active name in use'; end if;
  perform 1 from public.transactions where user_id=u and kategori in (src,dst) order by id for update;
  if exists(select from public.transactions where user_id=u and kategori=dst)
    or exists(select from public.transactions where user_id=u and lower(kategori)=lower(active_cat) and kategori<>active_cat)
    or exists(select from public.transactions t left join public.wallets w on w.id=t.wallet_id and w.user_id=u
              where t.user_id=u and t.kategori=src and (coalesce(t.currency,w.currency,'IDR') <> 'IDR' or t.split_group_id is not null))
  then raise exception 'Category conflict'; end if;
  select jsonb_object_agg(id::text,version) into snapshot from public.transactions where user_id=u and kategori=src;
  if snapshot is distinct from p_expected then raise exception 'Stale debt history'; end if;
  with moved as (
    update public.transactions set kategori=dst
    where user_id=u and kategori=src and p_expected->id::text=to_jsonb(version)
    returning *
  ) select jsonb_agg(to_jsonb(moved)) into changed from moved;
  if jsonb_array_length(changed) is distinct from (select count(*) from jsonb_object_keys(snapshot))
  then raise exception 'Incomplete move'; end if;
  if p_restore then
    insert into public.entities(user_id,grp,name) values(u,p_group,p_name);
  else
    delete from public.entities where user_id=u and grp=p_group and name=p_name;
  end if;
  return changed;
end $$;
revoke all on function public.archive_debt_v1(uuid,text,text,boolean,jsonb) from public, anon;
grant execute on function public.archive_debt_v1(uuid,text,text,boolean,jsonb) to authenticated;

-- Pertahankan perhitungan kas v3.20, keluarkan arsip dari tiga agregat utang.
create or replace function public.get_financial_aggregates()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select jsonb_build_object(
    'wallet_balances', coalesce((
      select jsonb_object_agg(w.id::text, public.wallet_balance_amount(v_uid, w.id))
      from public.wallets w
      where w.user_id = v_uid
    ), '{}'::jsonb),
    'wallet_currencies', coalesce((
      select jsonb_object_agg(w.id::text, w.currency)
      from public.wallets w
      where w.user_id = v_uid
    ), '{}'::jsonb),
    'wallet_totals_by_currency', coalesce((
      select jsonb_object_agg(currency, total)
      from (
        select w.currency as currency,
               sum(public.wallet_balance_amount(v_uid, w.id)) as total
        from public.wallets w
        where w.user_id = v_uid
        group by w.currency
      ) per_currency
    ), '{}'::jsonb),
    'wallets_total', coalesce((
      select sum(public.wallet_balance_amount(v_uid, w.id))
      from public.wallets w
      where w.user_id = v_uid and w.currency = 'IDR'
    ), 0),
    'piutang_total', coalesce((
      select sum(case when t.tipe = 'Pengeluaran' then t.nominal else -t.nominal end)
      from public.transactions t
      where t.user_id = v_uid and t.currency = 'IDR' and t.kategori ilike 'piutang%'
        and t.kategori !~ '^(Utang#[AU]|Piutang#P): .+$'
    ), 0),
    'utang_total', coalesce((
      select sum(case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
      from public.transactions t
      where t.user_id = v_uid and t.currency = 'IDR'
        and t.kategori ilike 'utang%'
        and t.kategori !~ '^(Utang#[AU]|Piutang#P): .+$'
        and t.kategori not ilike 'piutang%'
    ), 0),
    'debt_by_currency', coalesce((
      select jsonb_object_agg(currency, jsonb_build_object('utang', utang, 'piutang', piutang))
      from (
        select t.currency as currency,
          coalesce(sum(case when t.kategori ilike 'utang%' and t.kategori not ilike 'piutang%'
            then (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end) else 0 end), 0) as utang,
          coalesce(sum(case when t.kategori ilike 'piutang%'
            then (case when t.tipe = 'Pengeluaran' then t.nominal else -t.nominal end) else 0 end), 0) as piutang
        from public.transactions t
        where t.user_id = v_uid
          and (t.kategori ilike 'utang%' or t.kategori ilike 'piutang%')
        and t.kategori !~ '^(Utang#[AU]|Piutang#P): .+$'
        group by t.currency
      ) per_currency
    ), '{}'::jsonb),
    'debt_balances', coalesce((
      select jsonb_object_agg(grp, names)
      from (
        select grp, jsonb_object_agg(name, total) as names
        from (
          select
            case
              when t.kategori ilike 'utangapp - %' then 'UtangApp'
              when t.kategori ilike 'utangperson - %' then 'UtangPerson'
              else 'Piutang'
            end as grp,
            substring(t.kategori from position(' - ' in t.kategori) + 3) as name,
            sum(case
              when t.kategori ilike 'piutang - %'
                then (case when t.tipe = 'Pengeluaran' then t.nominal else -t.nominal end)
              else (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
            end) as total
          from public.transactions t
          where t.user_id = v_uid and t.currency = 'IDR'
            and t.kategori ~* '^(UtangApp|UtangPerson|Piutang) - .+$'
          group by grp, name
        ) per_name
        group by grp
      ) per_group
    ), '{}'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;
revoke all on function public.get_financial_aggregates() from public, anon;
grant execute on function public.get_financial_aggregates() to authenticated;
