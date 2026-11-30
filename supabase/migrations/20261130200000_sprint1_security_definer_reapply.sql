-- Sprint 1 Security Lockdown — integrasi Tim A + Tim B.
--
-- MASALAH URUTAN REPO (bukan produksi): migrasi Tim A
-- (20261130120000) memakai ALTER FUNCTION ... SECURITY DEFINER atas
-- keempat RPC penulis history, tetapi migrasi Tim B
-- (20261130180000, timestamp LEBIH BESAR) mendefinisikan ulang
-- kelima RPC lewat CREATE OR REPLACE ... security invoker. Deploy
-- segar dari repo menjalankan 120000 dulu lalu 180000 — keempat RPC
-- berakhir SECURITY INVOKER, sementara policy INSERT history sudah
-- dicabut (§2 migrasi 120000): RPC pembelian/top-up/pencairan/goal
-- gagal menulis history. Produksi saat ini TIDAK terkena (kedua
-- migrasi terlanjur diterapkan dalam urutan yang benar: badan Tim B
-- dulu, ALTER Tim A sesudahnya) — migrasi ini hanya mengunci urutan
-- yang benar itu ke dalam repo, supaya deploy segar berakhir sama.
--
-- Isi: hanya 4 baris ALTER yang sama dengan §1 migrasi 120000.
-- Idempotent: di produksi tidak mengubah apa pun (keempat RPC sudah
-- SECURITY DEFINER — diverifikasi via pg_proc.prosecdef). Guard di
-- akhir gagal keras bila salah satu RPC tidak definer (fail-closed).
-- Tidak menyalin badan fungsi apa pun.

begin;

alter function public.create_asset_with_expense(text, text, text, numeric, numeric, numeric, uuid, date)
  security definer;
alter function public.top_up_asset(uuid, numeric, numeric, numeric, uuid, date)
  security definer;
alter function public.liquidate_asset(uuid, numeric, numeric, uuid, date)
  security definer;
alter function public.contribute_to_goal(uuid, numeric, uuid, date)
  security definer;

do $$
declare
  v_bad text;
begin
  select string_agg(proname, ', ')
    into v_bad
    from pg_proc
   where proname in ('create_asset_with_expense', 'top_up_asset',
                     'liquidate_asset', 'contribute_to_goal')
     and pronamespace = 'public'::regnamespace
     and not prosecdef;
  if v_bad is not null then
    raise exception 'sprint1-definer-reapply: RPC berikut bukan SECURITY DEFINER: %', v_bad;
  end if;
end $$;

commit;
