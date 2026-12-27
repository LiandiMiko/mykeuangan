-- Hitungan baris tabel kunci untuk backup DB + latihan restore (v3.28).
-- Keluaran: satu baris "skema.tabel<TAB>jumlah" per tabel, urut nama.
-- Dipakai di produksi (sebelum + sesudah pg_dump) dan di DB latihan
-- restore; hanya angka, tanpa isi baris.
select 'auth.users' as t, count(*) from auth.users
union all select 'public.profiles', count(*) from public.profiles
union all select 'public.transactions', count(*) from public.transactions
union all select 'public.wallets', count(*) from public.wallets
union all select 'public.transfers', count(*) from public.transfers
union all select 'public.categories', count(*) from public.categories
union all select 'public.budgets', count(*) from public.budgets
union all select 'public.recurring', count(*) from public.recurring
union all select 'public.assets', count(*) from public.assets
union all select 'public.settings', count(*) from public.settings
order by 1;
