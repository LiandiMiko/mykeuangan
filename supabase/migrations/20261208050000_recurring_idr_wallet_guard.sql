-- Audit pasca update besar v3.21.1 (B, P0): recurring auto-post
-- tidak boleh jatuh ke dompet valas.
--
-- Sebelumnya: p_wallet_id null memilih dompet pertama apa pun
-- (termasuk USD) dan p_wallet_id valas diterima apa adanya,
-- sehingga nominal Rupiah tercatat sebagai saldo valas.
--
-- Sesudahnya (hanya blok pemilihan dompet yang berubah; seluruh
-- validasi jadwal/idempotensi sama persis dengan 20261208020000):
--   * default = dompet IDR pertama (sort, name, id);
--   * p_wallet_id non-IDR -> status 'foreign_wallet_rejected';
--   * tidak ada dompet IDR -> status 'no_idr_wallet' (skip tercatat,
--     last_run tidak maju, bisa dicatat ulang setelah dompet IDR ada).
begin;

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

  -- Audit pasca update besar (B): jadwal rutin berbasis Rupiah.
  -- Dompet default hanya IDR; p_wallet_id valas ditolak eksplisit;
  -- tidak ada dompet IDR = skip tercatat (status), bukan jatuh ke
  -- dompet valas dan bukan transaksi tanpa dompet.
  v_wallet := p_wallet_id;
  if v_wallet is null then
    select w.id into v_wallet from public.wallets w
      where w.user_id = v_rule.user_id
        and upper(coalesce(w.currency, 'IDR')) = 'IDR'
      order by w.sort, w.name, w.id limit 1;
    if v_wallet is null then
      return jsonb_build_object('created', false, 'transaction', null,
        'status', 'no_idr_wallet',
        'message', 'Tidak ada dompet Rupiah (IDR); jadwal rutin dilewati.');
    end if;
  elsif not exists (select 1 from public.wallets w
                    where w.id = v_wallet and w.user_id = v_rule.user_id) then
    raise exception 'Dompet tidak ditemukan atau bukan milik Anda.' using errcode = '23503';
  elsif exists (select 1 from public.wallets w
                where w.id = v_wallet and w.user_id = v_rule.user_id
                  and upper(coalesce(w.currency, 'IDR')) <> 'IDR') then
    return jsonb_build_object('created', false, 'transaction', null,
      'status', 'foreign_wallet_rejected',
      'message', 'Dompet tujuan bukan Rupiah (IDR); jadwal rutin tidak dicatat ke dompet valas.');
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
revoke all on function public.post_recurring_occurrence_v2(uuid,date,date,uuid) from public, anon;
grant execute on function public.post_recurring_occurrence_v2(uuid,date,date,uuid) to authenticated, service_role;

commit;
