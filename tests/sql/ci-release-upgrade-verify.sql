-- All checks operate on fixed synthetic records; no historical rows changed.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"52000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.wallets WHERE name = 'CI Upgrade Credit'
      AND kind = 'credit_card' AND credit_limit = 975000.25 AND billing_day = 19 AND due_day = 28) <> 1 THEN
    RAISE EXCEPTION 'Upgrade changed existing credit wallet metadata';
  END IF;
  IF (SELECT count(*) FROM public.transactions t JOIN public.wallets w ON w.id = t.wallet_id
      WHERE t.keterangan = 'CI v3.20.52 history' AND t.nominal = 1234.56
      AND t.tanggal = '2026-11-30' AND w.kind = 'bank') <> 1 THEN
    RAISE EXCEPTION 'Upgrade changed existing personal ledger history';
  END IF;
  IF (SELECT count(*) FROM public.recurring WHERE kategori = 'CI Upgrade Recurring'
      AND frequency = 'weekly' AND anchor_date = '2026-11-03' AND last_run = '2026-11-03'
      AND nominal = 25000.50 AND is_subscription) <> 1 THEN
    RAISE EXCEPTION 'Upgrade changed existing recurring rule or prior occurrence';
  END IF;
  IF (SELECT count(*) FROM public.budgets WHERE kategori = 'CI Upgrade Budget'
      AND bulan = '2026-11' AND jumlah = 123456.78 AND rollover_enabled AND rollover_cap = 25678.90) <> 1 THEN
    RAISE EXCEPTION 'Upgrade changed existing rollover budget';
  END IF;
  IF (SELECT count(*) FROM public.workspace_transactions t JOIN public.workspaces w ON w.id = t.workspace_id
      WHERE w.name = 'CI v3.20.52 workspace' AND t.nominal = 1532.19 AND t.tanggal = '2026-11-30'
      AND t.created_by = auth.uid()) <> 1 THEN
    RAISE EXCEPTION 'Upgrade changed existing workspace ledger history';
  END IF;
END
$$;
ROLLBACK;
