begin;

create or replace function public.delete_wallet(p_wallet_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_deleted public.wallets%rowtype;
  v_replacement public.wallets%rowtype;
  v_default_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  select w.* into v_deleted
  from public.wallets w
  where w.id = p_wallet_id and w.user_id = v_user_id
  for update;
  if not found then
    raise exception 'Dompet tidak ditemukan.';
  end if;

  select w.id into v_default_id
  from public.wallets w
  where w.user_id = v_user_id
  order by w.sort, w.name
  limit 1;

  select w.* into v_replacement
  from public.wallets w
  where w.user_id = v_user_id and w.id <> p_wallet_id
    and w.opening_balance + v_deleted.opening_balance >= 0
  order by w.sort, w.name
  limit 1
  for update;
  if not found then
    if not exists (select 1 from public.wallets w where w.user_id = v_user_id and w.id <> p_wallet_id) then
      raise exception 'Minimal harus ada satu dompet aktif.';
    end if;
    raise exception 'Saldo awal gabungan semua calon dompet pengganti negatif.'
      using errcode = '23514', constraint = 'wallets_opening_balance_nonnegative';
  end if;

  update public.transactions
  set wallet_id = v_replacement.id
  where user_id = v_user_id
    and (wallet_id = p_wallet_id or (wallet_id is null and v_default_id = p_wallet_id));

  -- The principal cancels out after combining both wallets. Post each fee
  -- on its original date so opening balances and dated expenses stay distinct.
  with collapsed as (
    delete from public.transfers
    where user_id = v_user_id
      and (from_wallet = p_wallet_id or to_wallet = p_wallet_id)
      and from_wallet in (p_wallet_id, v_replacement.id)
      and to_wallet in (p_wallet_id, v_replacement.id)
    returning id, tanggal, from_wallet, to_wallet, nominal, fee, keterangan
  )
  insert into public.transactions (user_id, wallet_id, tanggal, tipe, kategori, nominal, keterangan, legacy_id)
  select v_user_id, v_replacement.id, tanggal, 'Pengeluaran', 'Biaya Transfer', fee,
    format('%s → %s (%s)%s',
      case when from_wallet = p_wallet_id then v_deleted.name else v_replacement.name end,
      case when to_wallet = p_wallet_id then v_deleted.name else v_replacement.name end,
      nominal, case when keterangan <> '' then ': ' || keterangan else '' end),
    'wallet-merge-fee:' || id::text
  from collapsed
  where fee > 0;

  update public.transfers
  set from_wallet = case when from_wallet = p_wallet_id then v_replacement.id else from_wallet end,
      to_wallet = case when to_wallet = p_wallet_id then v_replacement.id else to_wallet end
  where user_id = v_user_id and (from_wallet = p_wallet_id or to_wallet = p_wallet_id);

  update public.wallets
  set opening_balance = v_replacement.opening_balance + v_deleted.opening_balance
  where id = v_replacement.id and user_id = v_user_id;

  delete from public.wallets where id = p_wallet_id and user_id = v_user_id;
end;
$$;

revoke all on function public.delete_wallet(uuid) from public, anon;
grant execute on function public.delete_wallet(uuid) to authenticated;

commit;
