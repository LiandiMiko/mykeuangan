#!/usr/bin/env bash
set -euo pipefail
: "${PG_CONTAINER:?CI container required}"
psqlc(){ docker exec -i "$PG_CONTAINER" psql -X -v ON_ERROR_STOP=1 -U postgres -d fixture "$@"; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
uid=a0000000-0000-0000-0000-000000000001
key=50000000-0000-0000-0000-000000000003
request="select public.execute_financial_request('$key','contribute_to_goal','{\"p_goal_id\":\"30000000-0000-0000-0000-000000000001\",\"p_amount\":7}');"
psqlc >"$work/a" 2>&1 <<SQL &
set application_name='mk_fin_a';
begin;
set local role authenticated;
select set_config('test.uid','$uid',true);
$request
select pg_sleep(4);
commit;
SQL
a=$!
ready=0
for i in $(seq 1 80); do
 if [[ "$(psqlc -Atc "select count(*) from pg_stat_activity where application_name='mk_fin_a' and wait_event='PgSleep'")" == 1 ]]; then ready=1; break; fi
 sleep 0.05
done
[[ "$ready" == 1 ]] || { wait "$a" || true; cat "$work/a"; exit 1; }
psqlc >"$work/b" 2>&1 <<SQL &
set application_name='mk_fin_b';
begin;
set local role authenticated;
select set_config('test.uid','$uid',true);
$request
commit;
SQL
b=$!
blocked=0
for i in $(seq 1 60); do
 if [[ "$(psqlc -Atc "select count(*) from pg_stat_activity where application_name='mk_fin_b' and wait_event_type='Lock'")" == 1 ]]; then blocked=1; break; fi
 sleep 0.05
done
wait "$a" || { cat "$work/a"; exit 1; }
wait "$b" || { cat "$work/b"; exit 1; }
[[ "$blocked" == 1 ]]
[[ "$(psqlc -Atc "select current_amount::integer from public.financial_goals where id='30000000-0000-0000-0000-000000000001'")" == 7 ]]
[[ "$(psqlc -Atc "select count(*) from finance_private.rpc_requests where request_id='$key'")" == 1 ]]
echo 'PASS: concurrent financial request commits one goal contribution'
