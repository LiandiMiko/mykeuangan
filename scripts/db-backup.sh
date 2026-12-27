#!/usr/bin/env bash
# Backup DB produksi terenkripsi (v3.28). Dipanggil
# .github/workflows/db-backup.yml; lihat docs/BACKUP-DB.md.
#
# Masukan (env, diisi dari secret Environment `backup` oleh workflow):
#   SUPABASE_DB_URL              connection string session pooler
#   BACKUP_ENCRYPTION_PUBLIC_KEY recipient age pemilik (age1... / age1pq1...)
#   BACKUP_EXTRA_RECIPIENT       opsional: recipient age efemeral untuk
#                                latihan restore di job yang sama
#   BACKUP_OUT                   direktori keluaran
# Keluaran di BACKUP_OUT:
#   mykeuguech-db-<UTC>.tar.age  (db.dump custom format + counts)
#   mykeuguech-db-<UTC>.tar.age.sha256
# Plaintext dump hanya hidup di direktori kerja sementara dan dihapus
# sebelum skrip selesai (juga saat gagal, lewat trap). Tidak ada nilai
# secret yang dicetak.
#
# Data sesi/token auth tidak ikut (--exclude-table-data): refresh token,
# sesi, klaim/tantangan MFA, flow_state PKCE, token sekali pakai, dan
# log audit auth. Strukturnya tetap ikut; pengguna cukup login ulang
# sesudah restore.
set -euo pipefail
umask 077

: "${SUPABASE_DB_URL:?SUPABASE_DB_URL kosong}"
: "${BACKUP_ENCRYPTION_PUBLIC_KEY:?BACKUP_ENCRYPTION_PUBLIC_KEY kosong}"
: "${BACKUP_OUT:?BACKUP_OUT kosong}"
# Digest = indeks multi-arch postgres:17 (17.12, dibuat 19 Des 2026) dari
# `docker image inspect postgres:17` lokal 27 Des 2026, dicocokkan dengan
# `docker buildx imagetools inspect postgres:17` (registry) hari yang sama.
# Harus sama dengan services.postgres di .github/workflows/db-backup.yml.
PG_IMAGE="${PG_IMAGE:-postgres:17@sha256:00bac32e99d4924150fa2a55aa5ae7ef0cea493b04f9484af55219ca20152a57}"

check_recipient() {
  case "$2" in
    age1*) ;;
    *) echo "::error::$1 bukan recipient age (harus diawali age1)."; exit 1 ;;
  esac
}
check_recipient BACKUP_ENCRYPTION_PUBLIC_KEY "$BACKUP_ENCRYPTION_PUBLIC_KEY"
recipients=(-r "$BACKUP_ENCRYPTION_PUBLIC_KEY")
if [ -n "${BACKUP_EXTRA_RECIPIENT:-}" ]; then
  check_recipient BACKUP_EXTRA_RECIPIENT "$BACKUP_EXTRA_RECIPIENT"
  recipients+=(-r "$BACKUP_EXTRA_RECIPIENT")
fi

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
plain="$(mktemp -d)"
cleanup() { rm -rf -- "$plain"; }
trap cleanup EXIT

pg() {
  # SUPABASE_DB_URL masuk ke container lewat env (-e NAMA tanpa nilai),
  # jadi tidak muncul di argumen `docker run` maupun log. Di DALAM
  # container, psql/pg_dump menerimanya sebagai argv (terlihat di daftar
  # proses container itu); dapat diterima karena runner dan container
  # sekali pakai, tanpa proses pihak lain.
  docker run --rm --network host --user "$(id -u):$(id -g)" \
    -e SUPABASE_DB_URL -e PGCONNECT_TIMEOUT=30 \
    -v "$plain:/out" -v "$repo_root/scripts:/scripts:ro" \
    "$PG_IMAGE" "$@"
}

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="mykeuguech-db-${stamp}.tar.age"

pg sh -ec 'psql "$SUPABASE_DB_URL" -X -q -v ON_ERROR_STOP=1 -At -f /scripts/db-backup-counts.sql > /out/counts-before.tsv'
pg sh -ec 'pg_dump "$SUPABASE_DB_URL" --format=custom --compress=6 --no-owner --no-privileges \
  --schema=public --schema=auth \
  --exclude-table-data=auth.refresh_tokens \
  --exclude-table-data=auth.sessions \
  --exclude-table-data=auth.mfa_amr_claims \
  --exclude-table-data=auth.mfa_challenges \
  --exclude-table-data=auth.flow_state \
  --exclude-table-data=auth.one_time_tokens \
  --exclude-table-data=auth.audit_log_entries \
  --file=/out/db.dump'
pg sh -ec 'psql "$SUPABASE_DB_URL" -X -q -v ON_ERROR_STOP=1 -At -f /scripts/db-backup-counts.sql > /out/counts-after.tsv'
pg pg_restore --list /out/db.dump > /dev/null

# tar dan age tidak butuh URL DB: jalankan tanpa variabel itu di env.
env -u SUPABASE_DB_URL tar -C "$plain" -cf - db.dump counts-before.tsv counts-after.tsv \
  | env -u SUPABASE_DB_URL age "${recipients[@]}" -o "$BACKUP_OUT/$name"
( cd "$BACKUP_OUT" && sha256sum "$name" > "$name.sha256" )

# Repo publik: log tidak memuat ukuran dump atau hitungan baris.
echo "Backup terenkripsi siap: $name ($(( ${#recipients[@]} / 2 )) recipient)"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "file=$name" >> "$GITHUB_OUTPUT"
fi
