-- Gelombang 4 update besar: recurring fleksibel.
-- Interval N minggu / N bulan (interval_count), tanggal berakhir
-- (ends_on), dan lewati satu kemunculan (skipped_dates).
-- Jadwal lama tidak berubah arti: interval_count default 1,
-- ends_on null, skipped_dates kosong; 'biweekly' tetap 14 hari.
-- Kalender kemunculan server = kalender klien
-- (nextRecurringOccurrence di finance-analysis-core.js).
begin;
set local lock_timeout = '5s';

alter table public.recurring
  add column if not exists interval_count integer not null default 1,
  add column if not exists ends_on date,
  add column if not exists skipped_dates date[] not null default '{}'::date[];

do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint
                 where conname = 'recurring_interval_count_check') then
    alter table public.recurring
      add constraint recurring_interval_count_check
      check (interval_count between 1 and 12);
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint
                 where conname = 'recurring_ends_on_check') then
    alter table public.recurring
      add constraint recurring_ends_on_check
      check (ends_on is null or anchor_date is null or ends_on >= anchor_date);
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint
                 where conname = 'recurring_skipped_dates_check') then
    alter table public.recurring
      add constraint recurring_skipped_dates_check
      check (cardinality(skipped_dates) <= 366);
  end if;
end;
$$;

-- Kemunculan pertama >= p_not_before. p_ignore_skip=true dipakai
-- validasi posting (kemunculan yang dilewati ditolak terpisah
-- dengan status 'skipped', bukan dianggap tanggal tidak valid).
create or replace function public.next_recurring_occurrence_date(
  p_frequency text, p_anchor date, p_day integer, p_not_before date,
  p_interval_count integer, p_ends_on date, p_skipped_dates date[],
  p_ignore_skip boolean default false
) returns date
language plpgsql immutable security invoker set search_path = ''
as $$
declare
  v_interval integer := least(greatest(coalesce(p_interval_count, 1), 1), 12);
  v_cursor date := p_not_before;
  v_candidate date;
  v_month date;
  v_step_days integer;
  v_step_months integer;
  v_month_diff integer;
  v_k integer;
  v_guard integer := 0;
begin
  if p_day not between 1 and 31 or p_not_before is null then return null; end if;
  loop
    v_guard := v_guard + 1;
    if v_guard > 600 then return null; end if;
    if p_frequency = 'monthly' and v_interval = 1 and p_anchor is null then
      v_month := date_trunc('month', v_cursor)::date;
      v_candidate := least(v_month + (p_day - 1),
                           (v_month + interval '1 month - 1 day')::date);
      if v_candidate < v_cursor then
        v_month := (v_month + interval '1 month')::date;
        v_candidate := least(v_month + (p_day - 1),
                             (v_month + interval '1 month - 1 day')::date);
      end if;
    elsif p_frequency in ('weekly', 'biweekly') then
      if p_anchor is null then return null; end if;
      v_step_days := case when p_frequency = 'biweekly' then 14
                          else 7 * v_interval end;
      if v_cursor <= p_anchor then
        v_candidate := p_anchor;
      else
        v_candidate := p_anchor +
          (((v_cursor - p_anchor + v_step_days - 1) / v_step_days) * v_step_days);
      end if;
    elsif p_frequency in ('monthly', 'yearly') then
      if p_anchor is null then return null; end if;
      v_step_months := case when p_frequency = 'yearly'
                            then 12 * v_interval else v_interval end;
      if v_cursor <= p_anchor then
        v_candidate := p_anchor;
      else
        v_month_diff := (extract(year from v_cursor)::integer
                           - extract(year from p_anchor)::integer) * 12
                        + (extract(month from v_cursor)::integer
                           - extract(month from p_anchor)::integer);
        v_k := greatest(0, v_month_diff / v_step_months);
        -- Postgres menjepit hari ke akhir bulan (31 Jan + 1 bulan
        -- = 28/29 Feb) dan karena selalu dihitung dari acuan,
        -- +2 bulan kembali ke 31 Mar. Sama dengan klien.
        v_candidate := (p_anchor + (v_k * v_step_months) * interval '1 month')::date;
        while v_candidate < v_cursor loop
          v_k := v_k + 1;
          v_candidate := (p_anchor + (v_k * v_step_months) * interval '1 month')::date;
        end loop;
      end if;
    else
      return null;
    end if;
    if p_ends_on is not null and v_candidate > p_ends_on then
      return null;
    end if;
    if coalesce(p_ignore_skip, false)
       or p_skipped_dates is null
       or not (v_candidate = any (p_skipped_dates)) then
      return v_candidate;
    end if;
    v_cursor := v_candidate + 1;
  end loop;
end;
$$;
revoke all on function public.next_recurring_occurrence_date(text,date,integer,date,integer,date,date[],boolean) from public, anon;
grant execute on function public.next_recurring_occurrence_date(text,date,integer,date,integer,date,date[],boolean) to authenticated, service_role;

-- Tanda tangan lama tetap hidup untuk klien/edge lama: interval 1,
-- tanpa ends/skip — persis perilaku sebelumnya.
create or replace function public.next_recurring_occurrence_date(
  p_frequency text, p_anchor date, p_day integer, p_not_before date
) returns date
language sql immutable security invoker set search_path = ''
as $$
  select public.next_recurring_occurrence_date(
    p_frequency, p_anchor, p_day, p_not_before, 1, null, null, false)
$$;
revoke all on function public.next_recurring_occurrence_date(text,date,integer,date) from public, anon;
grant execute on function public.next_recurring_occurrence_date(text,date,integer,date) to authenticated, service_role;

create or replace function public.list_due_recurring_occurrences(p_limit integer default 201)
returns table (rule_id uuid, user_id uuid, due_date date, kategori text, nominal numeric)
language sql stable security invoker set search_path = ''
as $$
  with day as (select (now() at time zone 'Asia/Jakarta')::date as today),
  first_due as (
    select r.id, r.user_id, r.kategori, r.nominal, r.frequency,
      r.interval_count,
      public.next_recurring_occurrence_date(r.frequency, r.anchor_date, r.day_of_month,
        case when r.frequency = 'monthly' then
          greatest(date_trunc('month', d.today)::date,
            (date_trunc('month', r.last_run) + interval '1 month')::date)
        else greatest(r.posting_starts_on, d.today - 30, r.last_run + 1) end,
        r.interval_count, r.ends_on, r.skipped_dates, false) as due,
      d.today
    from public.recurring r
    join public.profiles p on p.id = r.user_id and p.status = 'active'
    cross join day d
    where r.active
  )
  , candidates as (
    select f.id, f.user_id, f.kategori, f.nominal, f.frequency, f.today,
      f.due + offsets.n * (case when f.frequency = 'biweekly' then 14
                                 else 7 * f.interval_count end) as due
    from first_due f
    cross join lateral generate_series(0,
      case when f.frequency in ('weekly', 'biweekly')
           then least(4, 30 / (case when f.frequency = 'biweekly' then 14
                                    else 7 * f.interval_count end))
           else 0 end) offsets(n)
  )
  select c.id, c.user_id, c.due, c.kategori, c.nominal
  from candidates c
  join public.recurring rr on rr.id = c.id
  where c.due <= c.today
    and (rr.ends_on is null or c.due <= rr.ends_on)
    and not (c.due = any (rr.skipped_dates))
    and not exists (
    select 1 from public.transactions t where t.user_id = c.user_id and t.idempotency_key in (
      'rec:' || c.id::text || ':' || to_char(c.due, 'YYYY-MM-DD'),
      'recurring:' || c.id::text || ':' || to_char(c.due, 'YYYY-MM')
    )
    and (t.idempotency_key = 'rec:' || c.id::text || ':' || to_char(c.due, 'YYYY-MM-DD')
         or c.frequency in ('monthly', 'yearly'))
  )
  order by c.due, c.id limit least(greatest(coalesce(p_limit, 201), 1), 1000);
$$;
revoke all on function public.list_due_recurring_occurrences(integer) from public, anon, authenticated;
grant execute on function public.list_due_recurring_occurrences(integer) to service_role;

-- Posting: sama seperti 20261205160200, ditambah penolakan
-- kemunculan yang dilewati / sesudah tanggal berakhir dan
-- validasi kalender interval fleksibel.
create or replace function public.post_recurring_occurrence_v2(
  p_rule_id uuid, p_occurrence_date date, p_post_date date, p_wallet_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_rule public.recurring%rowtype;
  v_tx public.transactions%rowtype;
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_month date;
  v_key text;
  v_legacy_key text;
  v_wallet uuid;
  v_service boolean := current_user = 'service_role';
begin
  if not v_service and (auth.uid() is null or not public.is_active_user()) then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
  end if;
  if p_occurrence_date is null or p_post_date is null or p_occurrence_date > p_post_date
     or p_post_date > v_today or (v_service and p_post_date <> v_today) then
    raise exception 'Tanggal pencatatan rutin tidak valid.' using errcode = '22023';
  end if;
  v_month := date_trunc('month', p_occurrence_date)::date;
  select * into v_rule from public.recurring r
    where r.id = p_rule_id and (v_service or r.user_id = auth.uid()) for update;
  if not found then
    raise exception 'Jadwal rutin tidak ditemukan.' using errcode = '42501';
  end if;
  if v_service and not exists (select 1 from public.profiles p
                               where p.id = v_rule.user_id and p.status = 'active') then
    raise exception 'Akun tidak aktif.' using errcode = '42501';
  end if;

  v_key := 'rec:' || v_rule.id::text || ':' || to_char(p_occurrence_date, 'YYYY-MM-DD');
  if v_rule.frequency in ('monthly', 'yearly') then
    v_legacy_key := 'recurring:' || v_rule.id::text || ':' || to_char(v_month, 'YYYY-MM');
  end if;
  select * into v_tx from public.transactions t
    where t.user_id = v_rule.user_id and (t.idempotency_key = v_key or t.idempotency_key = v_legacy_key)
    order by (t.idempotency_key = v_key) desc limit 1;
  if found then
    if v_tx.source not in ('recurring', 'web') then
      raise exception 'Kunci transaksi rutin konflik.' using errcode = '23505';
    end if;
    return jsonb_build_object('created', false, 'transaction', to_jsonb(v_tx), 'status', 'already_recorded');
  end if;

  if not v_rule.active then
    return jsonb_build_object('created', false, 'transaction', null, 'status', 'inactive');
  end if;
  if v_rule.ends_on is not null and p_occurrence_date > v_rule.ends_on then
    return jsonb_build_object('created', false, 'transaction', null, 'status', 'ended');
  end if;
  if p_occurrence_date = any (v_rule.skipped_dates) then
    return jsonb_build_object('created', false, 'transaction', null, 'status', 'skipped');
  end if;
  if (v_rule.frequency <> 'monthly' or v_rule.interval_count > 1)
     and v_rule.anchor_date is null then
    raise exception 'Isi tanggal acuan jadwal rutin ini sebelum mencatat.' using errcode = '22023';
  end if;
  if v_rule.last_run >= (case when v_rule.frequency = 'monthly' then v_month else p_occurrence_date end) then
    return jsonb_build_object('created', false, 'transaction', null, 'status', 'already_recorded');
  end if;
  if v_rule.frequency <> 'monthly' and p_occurrence_date < v_rule.posting_starts_on then
    return jsonb_build_object('created', false, 'transaction', null, 'status', 'before_start');
  end if;
  if v_service and ((v_rule.frequency = 'monthly' and v_month <> date_trunc('month', v_today)::date)
      or (v_rule.frequency <> 'monthly' and p_occurrence_date < v_today - 30)) then
    return jsonb_build_object('created', false, 'transaction', null, 'status', 'before_start');
  end if;
  if public.next_recurring_occurrence_date(v_rule.frequency, v_rule.anchor_date,
        v_rule.day_of_month, p_occurrence_date, v_rule.interval_count,
        v_rule.ends_on, v_rule.skipped_dates, true)
      is distinct from p_occurrence_date then
    raise exception 'Tanggal tidak sesuai dengan jadwal rutin.' using errcode = '22023';
  end if;
  if v_rule.nominal <= 0 or v_rule.nominal > 999999999999.99 then
    raise exception 'Nominal rutin tidak valid.' using errcode = '23514';
  end if;

  v_wallet := p_wallet_id;
  if v_wallet is null then
    select w.id into v_wallet from public.wallets w
      where w.user_id = v_rule.user_id order by w.sort, w.name, w.id limit 1;
  elsif not exists (select 1 from public.wallets w
                    where w.id = v_wallet and w.user_id = v_rule.user_id) then
    raise exception 'Dompet tidak ditemukan atau bukan milik Anda.' using errcode = '23503';
  end if;

  begin
    insert into public.transactions(user_id, tanggal, tipe, kategori, nominal, keterangan, source, wallet_id, idempotency_key)
    values (v_rule.user_id, p_post_date, v_rule.tipe, v_rule.kategori, v_rule.nominal,
      case when btrim(v_rule.keterangan) = '' then '(rutin)' else btrim(v_rule.keterangan) || ' (rutin)' end,
      'recurring', v_wallet, v_key)
    returning * into v_tx;
  exception when unique_violation then
    select * into v_tx from public.transactions t
      where t.user_id = v_rule.user_id and t.idempotency_key = v_key;
    if not found or v_tx.source not in ('recurring', 'web') then raise; end if;
    update public.recurring set last_run = greatest(last_run, p_occurrence_date)
      where id = v_rule.id and user_id = v_rule.user_id;
    return jsonb_build_object('created', false, 'transaction', to_jsonb(v_tx), 'status', 'already_recorded');
  end;
  update public.recurring set last_run = greatest(last_run, p_occurrence_date)
    where id = v_rule.id and user_id = v_rule.user_id;
  return jsonb_build_object('created', true, 'transaction', to_jsonb(v_tx), 'status', 'recorded');
end;
$$;
revoke all on function public.post_recurring_occurrence_v2(uuid,date,date,uuid) from public, anon;
grant execute on function public.post_recurring_occurrence_v2(uuid,date,date,uuid) to authenticated, service_role;

commit;
