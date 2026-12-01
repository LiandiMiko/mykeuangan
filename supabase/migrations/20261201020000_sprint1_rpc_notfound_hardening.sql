-- Sprint 1 — Hardening 2 RPC kategori (probe isolasi run 8, 1 Des 2026)
--
-- TEMUAN (matriks ~/workspace/sprint1-c-evidence/probe-run8/matrix.md):
-- akun B memanggil `delete_category` dan `rename_category_with_transactions`
-- dengan kategori milik akun A dan mendapat HTTP 204 (sukses), padahal yang
-- diharapkan error 400/404. Data A TIDAK berubah (terverifikasi utuh) — ini
-- BUKAN kebocoran data, tapi sinyal API yang menyesatkan.
--
-- AKAR MASALAH: kedua fungsi `security invoker`, semua DML-nya
-- `where user_id = auth.uid()` — panggilan lintas-akun = 0 baris
-- terpengaruh -> returns void -> 204, tanpa error.
--
-- PERBAIKAN: kedua fungsi kini memeriksa keberadaan target milik caller di
-- awal (pola yang sama dengan `delete_wallet`: `perform 1 ... for update;
-- if not found then raise exception ...`) dan me-raise exception bila
-- target tidak ada. Pesan berbahasa Indonesia, konsisten dengan gaya repo.
-- Perilaku untuk kategori milik sendiri TIDAK berubah (predikat cek =
-- predikat DML yang sudah ada; rename lama=baru atas kategori yang ada
-- tetap no-op sukses seperti sebelumnya).
--
-- RPC penulis lain dalam daftar probe run 8 SUDAH me-raise bila target
-- bukan milik caller (terverifikasi di badan live): transfer_between_wallets,
-- create_asset_with_expense, top_up_asset, liquidate_asset,
-- contribute_to_goal, delete_wallet_checked, delete_wallet,
-- rename_entity_with_transactions, restore_backup. `replace_telegram_pairing`
-- TIDAK diubah (hanya menerima p_otp, semua DML milik caller — tidak bisa
-- menyentuh akun lain secara desain). RPC admin (Forbidden) tidak disentuh.

begin;

-- §1 delete_category: raise bila kategori (tipe+nama) bukan milik caller.
-- Badan disalin dari 20261118000000_comprehensive_upgrade.sql:153 (definisi
-- terakhir fungsi ini) + pemeriksaan keberadaan di awal.
create or replace function public.delete_category(
  p_tipe text,
  p_name text
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_tipe not in ('pemasukan', 'pengeluaran') then
    raise exception 'Tipe kategori tidak valid.';
  end if;

  perform 1
    from public.categories
   where user_id = auth.uid()
     and tipe = p_tipe
     and name = p_name
   for update;
  if not found then
    raise exception 'Kategori tidak ditemukan.';
  end if;

  delete from public.categories
  where user_id = auth.uid()
    and tipe = p_tipe
    and name = p_name;
end;
$$;

revoke all on function public.delete_category(text, text) from public, anon;
grant execute on function public.delete_category(text, text) to authenticated;

-- §2 rename_category_with_transactions: raise bila kategori lama (tipe+nama
-- lama, dinormalisasi seperti DML yang sudah ada) bukan milik caller.
-- Badan disalin dari 20261125000000_normalize_categories_and_search.sql:75
-- (definisi terakhir fungsi ini) + pemeriksaan keberadaan di awal.
create or replace function public.rename_category_with_transactions(
  p_tipe text,
  p_old_name text,
  p_new_name text
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_old text := btrim(coalesce(p_old_name, ''));
  v_new text := btrim(coalesce(p_new_name, ''));
  v_tx_tipe text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_tipe not in ('pemasukan', 'pengeluaran') then
    raise exception 'Tipe kategori tidak valid.';
  end if;
  if v_old = '' or v_new = '' then
    raise exception 'Nama kategori wajib diisi.';
  end if;
  if char_length(v_new) > 80 then
    raise exception 'Nama kategori maksimal 80 karakter.';
  end if;

  perform 1
    from public.categories
   where user_id = auth.uid()
     and tipe = p_tipe
     and lower(btrim(name)) = lower(v_old)
   for update;
  if not found then
    raise exception 'Kategori lama tidak ditemukan.';
  end if;

  v_tx_tipe := case when p_tipe = 'pemasukan' then 'Pemasukan' else 'Pengeluaran' end;

  insert into public.categories (user_id, tipe, name)
  values (auth.uid(), p_tipe, v_new)
  on conflict (user_id, tipe, name) do nothing;

  delete from public.categories
  where user_id = auth.uid()
    and tipe = p_tipe
    and lower(btrim(name)) = lower(v_old)
    and name <> v_new;

  update public.transactions
     set kategori = v_new
   where user_id = auth.uid()
     and tipe = v_tx_tipe
     and lower(btrim(kategori)) = lower(v_old)
     and kategori <> v_new;

  if p_tipe = 'pengeluaran' then
    insert into public.budgets (user_id, kategori, bulan, jumlah)
    select b.user_id, v_new, b.bulan, sum(b.jumlah)
    from public.budgets b
    where b.user_id = auth.uid()
      and lower(btrim(b.kategori)) = lower(v_old)
      and b.kategori <> v_new
    group by b.user_id, b.bulan
    on conflict (user_id, kategori, bulan)
    do update set jumlah = public.budgets.jumlah + excluded.jumlah;

    delete from public.budgets
    where user_id = auth.uid()
      and lower(btrim(kategori)) = lower(v_old)
      and kategori <> v_new;
  end if;

  update public.recurring
     set kategori = v_new
   where user_id = auth.uid()
     and tipe = v_tx_tipe
     and lower(btrim(kategori)) = lower(v_old)
     and kategori <> v_new;
end;
$$;

revoke all on function public.rename_category_with_transactions(text, text, text) from public, anon;
grant execute on function public.rename_category_with_transactions(text, text, text) to authenticated;

-- §3 Penjaga: gagal keras bila salah satu fungsi belum mengandung
-- pemeriksaan keberadaan, atau tidak lagi SECURITY INVOKER.
-- (to_regprocedure menerima daftar argumen — JANGAN pakai to_regproc.)
do $$
declare
  v_body text;
begin
  select pg_get_functiondef(oid) into v_body
    from pg_proc
   where oid = to_regprocedure('public.delete_category(text, text)');
  if v_body is null or v_body not like '%Kategori tidak ditemukan.%' then
    raise exception 'Penjaga gagal: delete_category belum memeriksa keberadaan kategori.';
  end if;
  if exists (select 1 from pg_proc
              where oid = to_regprocedure('public.delete_category(text, text)')
                and prosecdef) then
    raise exception 'Penjaga gagal: delete_category harus tetap SECURITY INVOKER.';
  end if;

  select pg_get_functiondef(oid) into v_body
    from pg_proc
   where oid = to_regprocedure('public.rename_category_with_transactions(text, text, text)');
  if v_body is null or v_body not like '%Kategori lama tidak ditemukan.%' then
    raise exception 'Penjaga gagal: rename_category_with_transactions belum memeriksa keberadaan kategori lama.';
  end if;
  if exists (select 1 from pg_proc
              where oid = to_regprocedure('public.rename_category_with_transactions(text, text, text)')
                and prosecdef) then
    raise exception 'Penjaga gagal: rename_category_with_transactions harus tetap SECURITY INVOKER.';
  end if;
end
$$;

commit;
