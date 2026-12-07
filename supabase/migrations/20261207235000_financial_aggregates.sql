-- Gelombang 1 roadmap 7 Des 2026 (muat bertahap) — fondasi agregat
-- server. Audit membuktikan memotong transaksi awal ke jendela N
-- siklus TIDAK aman hari ini: saldo dompet, kekayaan bersih,
-- utang/piutang (termasuk reimburse), runway, widget, ekspor, dan
-- backup semuanya dihitung klien dari SELURUH riwayat. RPC
-- read-only ini menghitung agregat all-time yang sama di server
-- (semantik identik computeWalletBalances /
-- aggregateWalletAndPeriodFlows / computeDebtBalances di klien,
-- saldo per dompet memakai ulang wallet_balance_amount yang sudah
-- terbukti paritas dengan walletCashDelta), supaya gelombang
-- berikutnya bisa memuat transaksi berjendela tanpa menggeser
-- satu angka pun. Gelombang ini klien hanya memakainya sebagai
-- pembanding bayangan (shadow) — angka tampil tidak berubah.
begin;
set local lock_timeout = '5s';

-- Indeks jendela/agregat per pengguna (belum ada (user_id,tanggal)).
create index if not exists transactions_user_tanggal_idx
  on public.transactions (user_id, tanggal);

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
    'wallets_total', coalesce((
      select sum(public.wallet_balance_amount(v_uid, w.id))
      from public.wallets w
      where w.user_id = v_uid
    ), 0),
    'piutang_total', coalesce((
      select sum(case when t.tipe = 'Pengeluaran' then t.nominal else -t.nominal end)
      from public.transactions t
      where t.user_id = v_uid and t.kategori ilike 'piutang%'
    ), 0),
    'utang_total', coalesce((
      select sum(case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
      from public.transactions t
      where t.user_id = v_uid
        and t.kategori ilike 'utang%'
        and t.kategori not ilike 'piutang%'
    ), 0),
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
          where t.user_id = v_uid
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

commit;
