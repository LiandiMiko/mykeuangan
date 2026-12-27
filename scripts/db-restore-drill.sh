#!/usr/bin/env bash
# Latihan restore backup DB terenkripsi (v3.28). Dipanggil job backup
# di .github/workflows/db-backup.yml (identitas age efemeral yang dibuat
# job itu); bisa juga dipakai pemilik secara lokal dengan kunci privatnya
# sendiri untuk restore sungguhan ke Postgres kosong.
#
# Masukan (env):
#   BACKUP_FILE         path mykeuguech-db-<UTC>.tar.age
#   AGE_IDENTITY_FILE   file identitas age (kunci privat efemeral atau
#                       milik pemilik), mode 600
#   PG_CONTAINER        ID container Postgres 17 sekali pakai (CI service)
# Langkah: verifikasi sha256 -> dekripsi -> siapkan peran/ekstensi yang
# dirujuk dump Supabase -> pg_restore (--no-owner --no-privileges) ->
# bandingkan hitungan baris tabel kunci dengan hitungan produksi saat
# backup (harus di antara hitungan sebelum dan sesudah pg_dump).
#
# Repo ini PUBLIK, jadi log dan ringkasan job juga publik: skrip hanya
# mencetak status cocok/tidak per tabel dan jumlah error pg_restore,
# TANPA angka baris dan tanpa teks error pg_restore (pesan error COPY
# bisa memuat nilai data).
set -euo pipefail
umask 077

: "${BACKUP_FILE:?BACKUP_FILE kosong}"
: "${AGE_IDENTITY_FILE:?AGE_IDENTITY_FILE kosong}"
: "${PG_CONTAINER:?PG_CONTAINER kosong}"

if [ -f "$BACKUP_FILE.sha256" ]; then
  ( cd "$(dirname "$BACKUP_FILE")" && sha256sum -c "$(basename "$BACKUP_FILE").sha256" )
fi

plain="$(mktemp -d)"
cleanup() { rm -rf -- "$plain"; }
trap cleanup EXIT

age -d -i "$AGE_IDENTITY_FILE" "$BACKUP_FILE" | tar -C "$plain" -xf -
for f in db.dump counts-before.tsv counts-after.tsv; do
  [ -s "$plain/$f" ] || { echo "::error::Bundel backup tanpa $f"; exit 1; }
done

psql_drill() {
  docker exec -i "$PG_CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d drill
}

docker exec -i "$PG_CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
drop database if exists drill;
create database drill;
SQL

# Peran + skema + ekstensi yang dirujuk policy/default kolom dump
# Supabase. Bukan Supabase sungguhan; cukup supaya objek bisa dibuat.
psql_drill <<'SQL'
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role','authenticator',
                           'supabase_auth_admin','supabase_admin','dashboard_user',
                           'drift_probe_ro'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
drop schema if exists public cascade;
SQL

docker cp "$plain/db.dump" "$PG_CONTAINER:/tmp/drill.dump"
set +e
docker exec "$PG_CONTAINER" pg_restore -U postgres -d drill --no-owner --no-privileges /tmp/drill.dump \
  > "$plain/restore.log" 2>&1
restore_exit=$?
set -e
docker exec "$PG_CONTAINER" rm -f /tmp/drill.dump
restore_errors="$(grep -c '^pg_restore: error:' "$plain/restore.log" || true)"
echo "pg_restore exit=$restore_exit, error objek=$restore_errors (objek khusus Supabase bisa gagal tanpa mempengaruhi data; teks error tidak dicetak)."

docker exec -i "$PG_CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d drill -At \
  < "$(dirname "$0")/db-backup-counts.sql" > "$plain/counts-restored.tsv"

fail=0
summary="| Tabel | Status |\n| --- | --- |\n"
while IFS='|' read -r table restored; do
  before="$(awk -F'|' -v t="$table" '$1 == t { print $2 }' "$plain/counts-before.tsv")"
  after="$(awk -F'|' -v t="$table" '$1 == t { print $2 }' "$plain/counts-after.tsv")"
  if [ -z "$before" ] || [ -z "$after" ]; then
    status="TIDAK ADA DI BACKUP"; fail=1
  else
    lo=$(( before < after ? before : after ))
    hi=$(( before > after ? before : after ))
    if [ "$restored" -ge "$lo" ] && [ "$restored" -le "$hi" ]; then status="cocok"; else status="TIDAK COCOK"; fail=1; fi
  fi
  summary+="| \`$table\` | $status |\n"
done < "$plain/counts-restored.tsv"

printf '%b' "$summary"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Latihan restore backup DB"
    echo
    echo "pg_restore exit $restore_exit, $restore_errors error objek (lihat log job)."
    echo
    printf '%b' "$summary"
  } >> "$GITHUB_STEP_SUMMARY"
fi
if [ "$fail" -ne 0 ]; then
  echo "::error::Latihan restore gagal: hitungan baris tabel kunci tidak cocok dengan produksi saat backup."
  exit 1
fi
echo "Latihan restore lolos: semua tabel kunci terpulihkan dengan hitungan yang cocok."
