-- Ganti nama dompet legacy bersaldo awal negatif masih ditolak
-- (laporan Liandi 7 Des 2026 malam, sesudah perbaikan v3.20.58).
--
-- Akar masalah: constraint dari Gelombang 4
-- (20261128080000_wave4_low_hardening.sql)
--   wallets_opening_balance_nonnegative check (opening_balance >= 0)
--   not valid
-- memang membebaskan baris LAMA dari pemeriksaan saat constraint
-- dibuat, tetapi Postgres tetap menegakkannya pada setiap UPDATE
-- baris tersebut — termasuk UPDATE yang hanya mengganti nama/jenis
-- dan sama sekali tidak menyentuh opening_balance. Jadi dompet
-- legacy yang saldo awalnya negatif (keadaan nyata, mis. dompet
-- bank yang total transaksi tercatatnya melebihi saldo tampil)
-- tidak bisa di-rename sama sekali: perbaikan klien v3.20.58
-- (tidak lagi mengirim openingBalance saat rename) tidak cukup,
-- karena penolakannya terjadi di constraint, bukan di payload.
--
-- Perbaikan: ganti check constraint dengan trigger penjaga yang
-- hanya menolak bila opening_balance BARU dibuat negatif:
--   * INSERT dengan opening_balance < 0            -> ditolak
--   * UPDATE yang MENGUBAH opening_balance menjadi < 0 -> ditolak
--   * UPDATE kolom lain (nama/jenis/kredit/sort) pada baris legacy
--     bersaldo awal negatif                        -> diizinkan
--   * UPDATE yang menulis ulang nilai negatif yang SAMA persis
--     (klien lama)                                 -> diizinkan
-- Kode error + nama constraint dipertahankan (23514 /
-- wallets_opening_balance_nonnegative) supaya pemetaan error yang
-- sudah ada di klien (mis. hapus dompet) tidak berubah.

alter table public.wallets
  drop constraint if exists wallets_opening_balance_nonnegative;

create or replace function public.guard_wallet_opening_balance()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.opening_balance < 0
     and (tg_op = 'INSERT'
          or new.opening_balance is distinct from old.opening_balance) then
    raise exception 'Saldo awal dompet tidak valid.'
      using errcode = '23514',
            constraint = 'wallets_opening_balance_nonnegative';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_wallet_opening_balance_trigger
  on public.wallets;
create trigger guard_wallet_opening_balance_trigger
  before insert or update of opening_balance on public.wallets
  for each row execute function public.guard_wallet_opening_balance();

-- Fungsi trigger tidak perlu bisa dipanggil langsung lewat API.
revoke all on function public.guard_wallet_opening_balance()
  from public, anon, authenticated;
