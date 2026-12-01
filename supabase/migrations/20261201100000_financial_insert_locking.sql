-- Serialize new transaction and transfer writes with existing wallet RPC locks.
-- Preserve historical expense recording; do not impose a global overdraft policy.
-- Transfer insert validation runs AFTER INSERT so ON CONFLICT DO NOTHING is a no-op.
begin;
set local lock_timeout = '5s';

create or replace function public.lock_new_transaction_wallet()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  -- Trigger name sorts after transactions_default_wallet.
  if new.wallet_id is not null then
    perform 1 from public.wallets w
    where w.id = new.wallet_id and w.user_id = new.user_id
    for update;
    if not found then
      raise exception 'Dompet tidak ditemukan atau bukan milik Anda.' using errcode = '23503';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.lock_new_transfer_wallets()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_wallet_id uuid;
begin
  if new.from_wallet is null then
    raise exception 'Dompet asal wajib diisi.' using errcode = '23514';
  end if;
  if new.from_wallet = new.to_wallet then
    raise exception 'Pilih dompet asal dan tujuan yang berbeda.' using errcode = '23514';
  end if;
  -- NULL destination remains valid for investment and legacy restore.
  if new.fee is null or new.fee < 0 or new.fee > 999999999999.99 then
    raise exception 'Biaya transfer tidak valid.' using errcode = '23514';
  end if;
  for v_wallet_id in
    select distinct x.id from unnest(array[new.from_wallet,new.to_wallet]) as x(id)
    where x.id is not null order by x.id
  loop
    perform 1 from public.wallets w
    where w.id = v_wallet_id and w.user_id = new.user_id
    for update;
    if not found then
      raise exception 'Dompet tidak ditemukan atau bukan milik Anda.' using errcode = '23503';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function public.validate_new_transfer_balance()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_default_wallet_id uuid;
  v_balance numeric;
begin
  -- Wallet lock acquired before the row insert. Use the same cash delta
  -- rules as wallet_balance_locked and transfer_between_wallets.
  select w.id into v_default_wallet_id
  from public.wallets w where w.user_id = new.user_id
  order by w.sort,w.name limit 1;

  select coalesce(w.opening_balance,0)
      + coalesce((select sum(case
          when t.kategori ilike 'piutang%' then (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
          when t.kategori ilike 'utang%' then (case when t.tipe = 'Pemasukan' then 0 else -t.nominal end)
          else (case when t.tipe = 'Pemasukan' then t.nominal else -t.nominal end)
        end) from public.transactions t
        where t.user_id = new.user_id
          and coalesce(t.wallet_id,v_default_wallet_id) = new.from_wallet),0)
      + coalesce((select sum(case
          when x.to_wallet = new.from_wallet then x.nominal
          when x.from_wallet = new.from_wallet then -(x.nominal + x.fee)
          else 0 end) from public.transfers x
        where x.user_id = new.user_id
          and (x.from_wallet = new.from_wallet or x.to_wallet = new.from_wallet)),0)
    into v_balance
    from public.wallets w where w.id = new.from_wallet and w.user_id = new.user_id;
  if v_balance is null or v_balance < 0 then
    raise exception 'Saldo dompet asal tidak mencukupi untuk transfer ini.' using errcode = '23514';
  end if;
  return null;
end;
$$;

drop trigger if exists transactions_lock_wallet on public.transactions;
create trigger transactions_lock_wallet before insert on public.transactions
for each row execute function public.lock_new_transaction_wallet();
drop trigger if exists transfers_lock_wallets on public.transfers;
create trigger transfers_lock_wallets before insert on public.transfers
for each row execute function public.lock_new_transfer_wallets();
drop trigger if exists transfers_validate_balance on public.transfers;
create trigger transfers_validate_balance after insert on public.transfers
for each row execute function public.validate_new_transfer_balance();

revoke execute on function public.lock_new_transaction_wallet() from public, anon, authenticated;
revoke execute on function public.lock_new_transfer_wallets() from public, anon, authenticated;
revoke execute on function public.validate_new_transfer_balance() from public, anon, authenticated;
commit;
