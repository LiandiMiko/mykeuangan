\set ON_ERROR_STOP on
-- Disposable full-chain fixture. Every row is rolled back.
begin;
insert into auth.users(id,email) values ('60000000-0000-0000-0000-000000000001','recurring-fixture@example.test');
insert into public.recurring(id,user_id,tipe,kategori,nominal,day_of_month,frequency,anchor_date,posting_starts_on)
select id,'60000000-0000-0000-0000-000000000001','Pemasukan','Gaji',10.25,5,freq,
       (now() at time zone 'Asia/Jakarta')::date - anchor_delta,(now() at time zone 'Asia/Jakarta')::date - cutoff_delta
from (values
  ('60000000-0000-0000-0000-000000000011'::uuid,'weekly',14,14),
  ('60000000-0000-0000-0000-000000000012'::uuid,'biweekly',14,14),
  ('60000000-0000-0000-0000-000000000013'::uuid,'weekly',14,0),
  ('60000000-0000-0000-0000-000000000014'::uuid,'weekly',null,14),
  ('60000000-0000-0000-0000-000000000015'::uuid,'yearly',365,14),
  ('60000000-0000-0000-0000-000000000016'::uuid,'weekly',7,7),
  ('60000000-0000-0000-0000-000000000017'::uuid,'monthly',null,7)
) v(id,freq,anchor_delta,cutoff_delta);

-- Previous release wrote weekly postings from the browser and monthly
-- postings from the RPC using these two pre-existing identities.
insert into public.transactions(user_id,tanggal,tipe,kategori,nominal,keterangan,source,wallet_id,idempotency_key)
select '60000000-0000-0000-0000-000000000001',d,'Pemasukan','Gaji',10.25,'Fixture legacy',src,
  (select id from public.wallets where user_id='60000000-0000-0000-0000-000000000001' order by sort limit 1),k
from (select (now() at time zone 'Asia/Jakarta')::date d) day
cross join lateral (values
  ('web','rec:60000000-0000-0000-0000-000000000016:' || to_char(d-7,'YYYY-MM-DD')),
  ('recurring','recurring:60000000-0000-0000-0000-000000000017:' || to_char(d - 5,'YYYY-MM'))
) old(src,k);

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare
  d date := (now() at time zone 'Asia/Jakarta')::date;
  weekly uuid := '60000000-0000-0000-0000-000000000011';
  biweekly uuid := '60000000-0000-0000-0000-000000000012';
  cutover uuid := '60000000-0000-0000-0000-000000000013';
  result jsonb;
begin
  if public.next_recurring_occurrence_date('monthly',null,31,'2027-02-01') is distinct from '2027-02-28'::date then
    raise exception 'Monthly day 31 did not clip to end of month';
  end if;
  if public.next_recurring_occurrence_date('yearly','2024-02-29',29,'2025-02-01') is distinct from '2025-02-28'::date then
    raise exception 'Yearly Feb 29 did not clip in a non-leap year';
  end if;
  if public.next_recurring_occurrence_date('yearly','2024-02-29',29,'2025-03-01') is distinct from '2026-02-28'::date then
    raise exception 'Yearly occurrence repeated in the same year';
  end if;
  if public.next_recurring_occurrence_date('biweekly','2026-11-30',30,'2026-12-01') is distinct from '2026-12-14'::date then
    raise exception 'Biweekly phase shifted at month boundary';
  end if;
  if public.next_recurring_occurrence_date('weekly',null,5,d) is not null then
    raise exception 'Legacy rule without anchor was guessed';
  end if;
  if has_function_privilege('authenticated','public.list_due_recurring_occurrences(integer)','execute') then
    raise exception 'All-user scheduler query available to browser role';
  end if;
  if (public.post_recurring_occurrence_v2(cutover,d-7,d)->>'status') is distinct from 'before_start' then
    raise exception 'Pre-cutover recurring occurrence was not guarded';
  end if;
  begin
    perform public.post_recurring_occurrence_v2(biweekly,d-7,d);
    raise exception 'Off-schedule biweekly occurrence was accepted';
  exception when sqlstate '22023' then null;
  end;
  if not (public.post_recurring_occurrence_v2(weekly,d-14,d)->>'created')::boolean
     or not (public.post_recurring_occurrence_v2(weekly,d-7,d)->>'created')::boolean then
    raise exception 'Distinct weekly occurrences did not commit';
  end if;
  result := public.post_recurring_occurrence_v2('60000000-0000-0000-0000-000000000016',d-7,d);
  if result->>'status' is distinct from 'already_recorded' or result->'transaction'->>'source' is distinct from 'web' then
    raise exception 'Previously recorded legacy weekly row was not replayed';
  end if;
  result := public.post_recurring_occurrence_v2('60000000-0000-0000-0000-000000000017',date_trunc('month',d-5)::date+4,d);
  if result->>'status' is distinct from 'already_recorded' or result->'transaction'->>'source' is distinct from 'recurring' then
    raise exception 'Previously recorded legacy monthly row was not replayed';
  end if;
  result := public.post_recurring_occurrence_v2(weekly,d-14,d);
  if result->>'status' <> 'already_recorded' or result->'transaction'->>'idempotency_key'
       <> 'rec:' || weekly::text || ':' || to_char(d-14,'YYYY-MM-DD') then
    raise exception 'Oldest occurrence replay failed';
  end if;
end $$;

reset role;
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare
  d date := (now() at time zone 'Asia/Jakarta')::date;
  weekly uuid := '60000000-0000-0000-0000-000000000011';
  no_anchor uuid := '60000000-0000-0000-0000-000000000014';
begin
  if exists(select from public.list_due_recurring_occurrences() due where due.rule_id=no_anchor) then
    raise exception 'Cron selected non-monthly rule with no anchor';
  end if;
  if (select array_agg(due.due_date) from public.list_due_recurring_occurrences() due where due.rule_id=weekly)
     is distinct from array[d] then
    raise exception 'Scheduler disagrees with browser about next occurrence';
  end if;
  if not (public.post_recurring_occurrence_v2(weekly,d,d)->>'created')::boolean then
    raise exception 'Cron did not create third occurrence';
  end if;
  if (public.post_recurring_occurrence_v2(weekly,d,d)->>'created')::boolean then
    raise exception 'Cron replay created duplicate';
  end if;
  if exists(select from public.list_due_recurring_occurrences() due where due.rule_id=weekly) then
    raise exception 'Scheduler kept returning completed occurrence';
  end if;
end $$;
rollback;
