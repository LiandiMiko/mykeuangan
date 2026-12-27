#!/usr/bin/env bash
# v3.28 (review H2): log_client_error memakai pg_try_advisory_xact_lock.
# Bila sesi lain memegang lock pengguna yang sama, panggilan kedua harus
# langsung false (tidak antre, tidak menulis baris). Hanya untuk
# container PostgreSQL CI sekali pakai.
set -euo pipefail
: "${PG_CONTAINER:?CI container required}"
psqlc() { docker exec -i "$PG_CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d fixture "$@"; }
uid=84000000-0000-0000-0000-000000000001
work="$(mktemp -d)"
cleanup() {
  psqlc -c "delete from public.client_errors where user_id = '$uid'; delete from public.profiles where id = '$uid'; delete from auth.users where id = '$uid';" >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT

psqlc <<SQL
insert into auth.users(id, email) values ('$uid', 'trylock@example.test') on conflict do nothing;
insert into public.profiles(id, email, status) values ('$uid', 'trylock@example.test', 'active')
on conflict (id) do update set status = 'active';
SQL

psqlc >"$work/holder" 2>&1 <<SQL &
set application_name = 'mk_ce_lock_holder';
begin;
select pg_advisory_xact_lock(hashtextextended('client_errors:$uid', 0));
select pg_sleep(4);
commit;
SQL
holder=$!
ready=0
for _ in $(seq 1 80); do
  if [[ "$(psqlc -Atc "select count(*) from pg_stat_activity where application_name = 'mk_ce_lock_holder' and wait_event = 'PgSleep'")" == 1 ]]; then ready=1; break; fi
  sleep 0.05
done
[[ "$ready" == 1 ]] || { wait "$holder" || true; cat "$work/holder"; echo "pemegang lock tidak siap"; exit 1; }

start=$(date +%s)
result="$(psqlc -At <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '$uid', true);
select public.log_client_error('error', 'kalah lock');
commit;
SQL
)"
elapsed=$(( $(date +%s) - start ))
wait "$holder" || { cat "$work/holder"; exit 1; }
result="$(printf '%s\n' "$result" | grep -E '^(t|f)$' | tail -1)"
[[ "$result" == "f" ]] || { echo "log_client_error harus false saat lock dipegang sesi lain, dapat '$result'"; exit 1; }
(( elapsed < 3 )) || { echo "log_client_error menunggu lock ${elapsed}s (harus langsung)"; exit 1; }
[[ "$(psqlc -Atc "select count(*) from public.client_errors where user_id = '$uid'")" == 0 ]] || { echo "baris tertulis walau kalah lock"; exit 1; }

# Tanpa pesaing: panggilan yang sama diterima.
ok="$(psqlc -At <<SQL | grep -E '^(t|f)$' | tail -1
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '$uid', true);
select public.log_client_error('error', 'tanpa pesaing');
commit;
SQL
)"
[[ "$ok" == "t" ]] || { echo "tanpa pesaing seharusnya true, dapat '$ok'"; exit 1; }
echo "PASS: log_client_error kalah lock -> false langsung, tanpa pesaing -> true"
