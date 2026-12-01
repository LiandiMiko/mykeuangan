#!/usr/bin/env bash
# Runs only in the disposable PostgreSQL CI container.
set -euo pipefail
: "${PG_CONTAINER:?CI container required}"
psqlc(){ docker exec -i "$PG_CONTAINER" psql -X -v ON_ERROR_STOP=1 -U postgres -d fixture "$@"; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
uid=a0000000-0000-0000-0000-000000000001
src=10000000-0000-0000-0000-000000000001
dst=10000000-0000-0000-0000-000000000003
race(){
  local label="$1" first="$2" second="$3"
  psqlc >"$work/a" 2>&1 <<SQL &
set application_name='mk_race_a';
begin;
set local role authenticated;
select set_config('test.uid','$uid',true);
$first
select pg_sleep(4);
commit;
SQL
  local a=$!
  local ready=0
  for i in $(seq 1 80); do
    if [[ "$(psqlc -Atc "select count(*) from pg_stat_activity where application_name='mk_race_a' and wait_event='PgSleep'")" == 1 ]]; then ready=1; break; fi
    sleep 0.05
  done
  if [[ "$ready" != 1 ]]; then wait "$a" || true; cat "$work/a"; return 1; fi
  psqlc >"$work/b" 2>&1 <<SQL &
set application_name='mk_race_b';
begin;
set local role authenticated;
select set_config('test.uid','$uid',true);
$second
commit;
SQL
  local b=$!
  local blocked=0
  for i in $(seq 1 60); do
    if [[ "$(psqlc -Atc "select count(*) from pg_stat_activity where application_name='mk_race_b' and wait_event_type='Lock'")" == 1 ]]; then blocked=1; break; fi
    sleep 0.05
  done
  wait "$a" || { cat "$work/a"; return 1; }
  if wait "$b"; then cat "$work/b"; echo "Both operations succeeded"; return 1; fi
  [[ "$blocked" == 1 ]] || { cat "$work/b"; echo "Second session did not demonstrably wait"; return 1; }
  grep -q 'Saldo dompet asal tidak mencukupi untuk transfer ini' "$work/b"
  echo "PASS: $label (second connection blocked, then rejected)"
}
race "transaction vs transfer" "insert into public.transactions(user_id,tipe,kategori,nominal,wallet_id) values('$uid','Pengeluaran','Concurrent',70,'$src');" "insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal) values(201,'$uid','transfer','$src','$dst',50);"
[[ "$(psqlc -Atc "select count(*) from public.transfers")" == 0 ]]
[[ "$(psqlc -Atc "select count(*) from public.transactions where nominal=70")" == 1 ]]
psqlc -c "delete from public.transactions;"
race "transfer vs transfer" "insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal) values(202,'$uid','transfer','$src','$dst',60);" "insert into public.transfers(id,user_id,kind,from_wallet,to_wallet,nominal) values(203,'$uid','transfer','$src','$dst',60);"
[[ "$(psqlc -Atc "select count(*) from public.transfers")" == 1 ]]
[[ "$(psqlc -Atc "select sum(nominal) from public.transfers")" == 60 ]]
echo "PASS: concurrent writes leave expected committed rows"
