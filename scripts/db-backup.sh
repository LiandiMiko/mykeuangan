#!/usr/bin/env bash
# Backup DB produksi terenkripsi (v3.28). Dipanggil
# .github/workflows/db-backup.yml; lihat docs/BACKUP-DB.md.
#
# Masukan (env, diisi dari GitHub Secrets oleh workflow):
#   SUPABASE_DB_URL              connection string session pooler
#   BACKUP_ENCRYPTION_PUBLIC_KEY recipient age (age1...)
#   BACKUP_OUT                   direktori keluaran
# Keluaran di BACKUP_OUT:
#   mykeuguech-db-<UTC>.tar.age  (db.dump custom format + counts)
#   mykeuguech-db-<UTC>.tar.age.sha256
# Plaintext dump hanya hidup di direktori kerja sementara dan dihapus
# sebelum skrip selesai (juga saat gagal, lewat trap). Tidak ada nilai
# secret yang dicetak.
set -euo pipefail
umask 077

: "${SUPABASE_DB_URL:?SUPABASE_DB_URL kosong}"
: "${BACKUP_ENCRYPTION_PUBLIC_KEY:?BACKUP_ENCRYPTION_PUBLIC_KEY kosong}"
: "${BACKUP_OUT:?BACKUP_OUT kosong}"
PG_IMAGE="${PG_IMAGE:-postgres:17}"

case "$BACKUP_ENCRYPTION_PUBLIC_KEY" in
  age1*) ;;
  *) echo "::error::BACKUP_ENCRYPTION_PUBLIC_KEY bukan recipient age (harus diawali age1)."; exit 1 ;;
esac

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
plain="$(mktemp -d)"
cleanup() { rm -rf -- "$plain"; }
trap cleanup EXIT

pg() {
  # SUPABASE_DB_URL diteruskan lewat env (-e NAMA tanpa nilai), bukan
  # argumen baris perintah, jadi tidak tampil di daftar proses/log.
  docker run --rm --network host --user "$(id -u):$(id -g)" \
    -e SUPABASE_DB_URL -e PGCONNECT_TIMEOUT=30 \
    -v "$plain:/out" -v "$repo_root/scripts:/scripts:ro" \
    "$PG_IMAGE" "$@"
}

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="mykeuguech-db-${stamp}.tar.age"

pg sh -ec 'psql "$SUPABASE_DB_URL" -X -q -v ON_ERROR_STOP=1 -At -f /scripts/db-backup-counts.sql > /out/counts-before.tsv'
pg sh -ec 'pg_dump "$SUPABASE_DB_URL" --format=custom --compress=6 --no-owner --no-privileges --schema=public --schema=auth --file=/out/db.dump'
pg sh -ec 'psql "$SUPABASE_DB_URL" -X -q -v ON_ERROR_STOP=1 -At -f /scripts/db-backup-counts.sql > /out/counts-after.tsv'
pg pg_restore --list /out/db.dump > /dev/null

tar -C "$plain" -cf - db.dump counts-before.tsv counts-after.tsv \
  | age -r "$BACKUP_ENCRYPTION_PUBLIC_KEY" -o "$BACKUP_OUT/$name"
( cd "$BACKUP_OUT" && sha256sum "$name" > "$name.sha256" )

# Repo publik: log tidak memuat ukuran dump atau hitungan baris.
echo "Backup terenkripsi siap: $name"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "file=$name" >> "$GITHUB_OUTPUT"
fi
