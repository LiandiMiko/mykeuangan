-- Preserve nullable wallet references and existing relationship names.
-- PostgreSQL 15+ required for column-specific ON DELETE SET NULL.
-- Atomic: an invalid historical reference aborts rather than rewriting data.
begin;
set local lock_timeout = '5s';
create unique index if not exists wallets_id_user_id_uidx on public.wallets (id, user_id);
create index if not exists transactions_wallet_owner_idx on public.transactions (wallet_id, user_id);
create index if not exists transfers_from_wallet_owner_idx on public.transfers (from_wallet, user_id);
create index if not exists transfers_to_wallet_owner_idx on public.transfers (to_wallet, user_id);
create index if not exists asset_value_history_wallet_owner_idx on public.asset_value_history (wallet_id, user_id);

alter table public.transactions
  drop constraint transactions_wallet_id_fkey,
  add constraint transactions_wallet_id_fkey
    foreign key (wallet_id, user_id) references public.wallets (id, user_id)
    on delete set null (wallet_id);
alter table public.transfers
  drop constraint transfers_from_wallet_fkey,
  add constraint transfers_from_wallet_fkey
    foreign key (from_wallet, user_id) references public.wallets (id, user_id)
    on delete set null (from_wallet),
  drop constraint transfers_to_wallet_fkey,
  add constraint transfers_to_wallet_fkey
    foreign key (to_wallet, user_id) references public.wallets (id, user_id)
    on delete set null (to_wallet);
alter table public.asset_value_history
  drop constraint asset_value_history_wallet_id_fkey,
  add constraint asset_value_history_wallet_id_fkey
    foreign key (wallet_id, user_id) references public.wallets (id, user_id)
    on delete set null (wallet_id);

-- Retain existing SELECT/INSERT/UPDATE/DELETE grants and RLS policies.
revoke truncate, trigger, references on table
  public.wallets, public.transactions, public.transfers, public.asset_value_history
  from public, anon, authenticated;
commit;
