-- Run just after v3.20.52's final migration. Data exercises contracts which
-- the stabilization changes must not rewrite during an in-place upgrade.
BEGIN;
INSERT INTO auth.users(id, email)
VALUES ('52000000-0000-4000-8000-000000000001', 'upgrade-fixture@example.invalid');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"52000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
INSERT INTO public.wallets(name, kind, opening_balance, credit_limit, billing_day, due_day, sort)
VALUES ('CI Upgrade Credit', 'credit_card', 0, 975000.25, 19, 28, 50);

INSERT INTO public.transactions(tanggal, tipe, kategori, nominal, keterangan, wallet_id)
SELECT DATE '2026-11-30', 'Pemasukan', 'Gaji', 1234.56, 'CI v3.20.52 history', w.id
FROM public.wallets w WHERE w.kind = 'bank' LIMIT 1;

INSERT INTO public.recurring(tipe, kategori, nominal, day_of_month, frequency, is_subscription, anchor_date, last_run)
VALUES ('Pengeluaran', 'CI Upgrade Recurring', 25000.50, 3, 'weekly', true, '2026-11-03', '2026-11-03');

INSERT INTO public.budgets(kategori, bulan, jumlah, rollover_enabled, rollover_cap)
VALUES ('CI Upgrade Budget', '2026-11', 123456.78, true, 25678.90);

DO $$
DECLARE
  v_workspace_id uuid;
BEGIN
  SELECT w.id INTO STRICT v_workspace_id FROM public.create_shared_workspace('CI v3.20.52 workspace') w;
  INSERT INTO public.workspace_transactions(workspace_id, tanggal, tipe, kategori, nominal)
  VALUES (v_workspace_id, '2026-11-30', 'Pemasukan', 'CI cash', 1532.19);
END
$$;
COMMIT;
