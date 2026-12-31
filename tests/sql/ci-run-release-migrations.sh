#!/usr/bin/env bash
# This runner is only for the throwaway PostgreSQL service in Actions.
# It intentionally accepts a container ID, not a URL or credentials.
set -euo pipefail
export LC_ALL=C
: "${PG_CONTAINER:?Set the disposable CI service container ID}"
: "${UPGRADE_MODE:?Set the synthetic release test mode}"
case "$UPGRADE_MODE" in fresh-feature|upgrade-v32052) ;; *) exit 2 ;; esac

apply() {
  printf 'Applying %s\n' "$1"
  docker exec -i -e 'PGOPTIONS=-c search_path=public,extensions' "$PG_CONTAINER" \
    psql -X -v ON_ERROR_STOP=1 -U postgres -d fixture < "$1"
}
apply tests/sql/ci-supabase-bootstrap.sql
apply db/schema.sql
apply db/002_wallets.sql
seeded_upgrade=false

# The real migrations are applied in ordering used by the repository.
# Required test scripts are explicit; a missing file fails the job.
for migration in supabase/migrations/*.sql; do
  case "${migration##*/}" in
    20261130120000_*) apply tests/sql/ci-historical-audit-seed.sql ;;
  esac
  apply "$migration"
  if [[ "$UPGRADE_MODE" == upgrade-v32052 && "${migration##*/}" == 20261203120000_* ]]; then
    apply tests/sql/ci-release-upgrade-seed.sql
    seeded_upgrade=true
  fi
done

if [[ "$UPGRADE_MODE" == upgrade-v32052 ]]; then
  [[ "$seeded_upgrade" == true ]]
  apply tests/sql/ci-release-upgrade-verify.sql
fi
apply tests/sql/restore-feature-metadata-regression.sql
apply tests/sql/recurring-frequency-regression.sql
apply tests/sql/atomic-split-regression.sql
apply tests/sql/workspace-ledger-regression.sql
apply tests/sql/initial-data-rpc-regression.sql
apply tests/sql/rotasi-kunci-s1-s2-s5-regression.sql
apply tests/sql/profiles-insert-grant-regression.sql
apply tests/sql/rls-active-user-initplan-regression.sql
apply tests/sql/delete-account-password-attempts-regression.sql
apply tests/sql/transaction-write-rpc-v2-regression.sql
# Gelombang 2 v3.28 (belum terpasang ke produksi saat ditambahkan).
apply tests/sql/client-errors-regression.sql
apply tests/sql/cron-watchdog-regression.sql
# Review H2: log_client_error kalah advisory lock -> false tanpa antre.
bash tests/sql/client-errors-trylock.sh
apply supabase/migrations/20261228160000_dormancy.sql
apply tests/sql/dormancy-regression.sql
apply supabase/migrations/20261229110000_telegram_pending_kinds.sql
apply tests/sql/telegram-pending-kinds-regression.sql
apply supabase/migrations/20261230090000_dormancy_grace.sql
apply tests/sql/dormancy-regression.sql
apply tests/sql/dormancy-grace-regression.sql
# Audit 094 D1-sisa: siklus penuh akun lama dimulai dari hari ke-20.
# Terpasang di produksi 30 Des 2026, ledger 20261230160615.
apply supabase/migrations/20261230140000_dormancy_rebase_schedule.sql
apply tests/sql/dormancy-grace-regression.sql
apply tests/sql/dormancy-rebase-schedule-regression.sql
# Gelombang 4 v3.40.
apply tests/sql/fx-rates-daily-regression.sql
apply tests/sql/setting-write-token-regression.sql
apply tests/sql/debt-archive-regression.sql
# Sesudah loop migrasi, ulangi Step 85–87 secara eksplisit untuk menguji regresi tiap tahap.
# Audit 096: watchdog melewati jadwal pg_cron yang sengaja dijeda.
apply supabase/migrations/20261230180000_watchdog_skip_paused_cron.sql
apply tests/sql/cron-watchdog-regression.sql
apply tests/sql/fx-rates-daily-regression.sql
apply tests/sql/watchdog-skip-paused-regression.sql
# Gelombang 7: saran advisor database (indeks FK, policy initplan,
# alasan anon count_activation_step). Terpasang 31 Des 2026, ledger 20261231082549.
apply supabase/migrations/20261231090000_g7_db_advisor.sql
apply tests/sql/g7-db-advisor-regression.sql
apply tests/sql/rls-active-user-initplan-regression.sql
# Q-26: pengingat 14/21/28 menyusul bila cron terlewat. Terpasang 31 Des
# 2026, ledger 20261231082620; regresi dormancy lama diulang di atasnya.
apply supabase/migrations/20261231090100_dormancy_reminder_catchup.sql
apply tests/sql/dormancy-grace-regression.sql
apply tests/sql/dormancy-rebase-schedule-regression.sql
apply tests/sql/dormancy-reminder-catchup-regression.sql
# Gelombang 8 paket B (keamanan & privasi). Kandidat sampai pemilik
# mengizinkan: struk yatim + kuota dari storage, email tersamar di log
# admin, dan penanda balasan chat Telegram belum terpasang.
apply tests/sql/candidate-g8-receipt-integrity.sql
apply tests/sql/g8-receipt-integrity-regression.sql
apply tests/sql/g8-receipt-purge-flood-regression.sql
apply tests/sql/rls-active-user-initplan-regression.sql
apply tests/sql/candidate-g8-admin-log-email-mask.sql
apply tests/sql/g8-admin-log-email-mask-regression.sql
apply tests/sql/dormancy-reminder-catchup-regression.sql
apply tests/sql/candidate-g8-telegram-unpaired.sql
apply tests/sql/telegram-pending-kinds-regression.sql
apply tests/sql/g8-telegram-unpaired-regression.sql
# Gelombang 8 paket C (kandidat, belum dipasang): edge_errors + alarm per jam,
# retensi tabel percobaan lewat purge_cron_logs; regresi retensi lama diulang.
apply tests/sql/candidate-g8-edge-errors.sql
apply tests/sql/g8-edge-errors-regression.sql
apply tests/sql/cron-watchdog-regression.sql
