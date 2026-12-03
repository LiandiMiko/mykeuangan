-- ============================================================
-- Sprint 2: Realized P/L, Split Category, Recurring Frequency,
-- Budget Rollover & Sinking Funds (additive, idempotent)
-- ============================================================
BEGIN;

ALTER TABLE public.asset_value_history
  ADD COLUMN IF NOT EXISTS realized_pnl numeric(20,2),
  ADD COLUMN IF NOT EXISTS cost_basis numeric(20,2),
  ADD COLUMN IF NOT EXISTS proceeds numeric(20,2);

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS split_group_id uuid;

CREATE INDEX IF NOT EXISTS idx_transactions_user_split_group
  ON public.transactions (user_id, split_group_id)
  WHERE split_group_id IS NOT NULL;

ALTER TABLE public.recurring
  ADD COLUMN IF NOT EXISTS frequency text NOT NULL DEFAULT 'monthly',
  ADD COLUMN IF NOT EXISTS is_subscription boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS anchor_date date;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'recurring_frequency_check'
  ) THEN
    ALTER TABLE public.recurring
      ADD CONSTRAINT recurring_frequency_check
      CHECK (frequency IN ('weekly', 'biweekly', 'monthly', 'yearly'));
  END IF;
END $$;

ALTER TABLE public.budgets
  ADD COLUMN IF NOT EXISTS rollover_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rollover_cap numeric(20,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'budgets_rollover_cap_nonnegative'
  ) THEN
    ALTER TABLE public.budgets
      ADD CONSTRAINT budgets_rollover_cap_nonnegative
      CHECK (rollover_cap IS NULL OR rollover_cap >= 0);
  END IF;
END $$;

COMMIT;
