#!/usr/bin/env bash
set -euo pipefail
: "${PG_CONTAINER:?CI container required}"
psqlc(){ docker exec -i "$PG_CONTAINER" psql -X -v ON_ERROR_STOP=1 -U postgres -d fixture "$@"; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
rule=40000000-0000-0000-0000-000000000005
uid=a0000000-0000-0000-0000-000000000001
month="$(psqlc -Atc \"select to_char(now() at time zone 'Asia/Jakarta','YYYY-MM')\")"
today="$(psqlc -Atc \"select (now() at time zone 'Asia/Jakarta')::date\")"
psqlc >"$work/a" 2>&1 <<SQL &
set application_name='mk_rec_a';
begin;
set local role authenticated;
select set_config('test.uid','$uid',true);
select public.post_recurring_occurrence('$rule','$month-01','$today',null)->>'created';
select pg_sleep(4);
commit;
SQL
a=$!
ready=0
for i in $(seq 1 80); do
 if [[ "$(psqlc -Atc "select count(*) from pg_stat_activity where application_name='mk_rec_a' and wait_event='PgSleep'")" == 1 ]]; then ready=1; break; fi
 sleep 0.05
done
[[ "$ready" == 1 ]] || { wait "$a" || true; cat "$work/a"; exit 1; }
psqlc -At >"$work/b" 2>&1 <<SQL &
set application_name='mk_rec_b';
begin;
set local role service_role;
select set_config('test.uid','',true);
select public.post_recurring_occurrence('$rule','$month-01','$today',null)->>'created';
commit;
SQL
b=$!
blocked=0
for i in $(seq 1 60); do
 if [[ "$(psqlc -Atc "select count(*) from pg_stat_activity where application_name='mk_rec_b' and wait_event_type='Lock'")" == 1 ]]; then blocked=1; break; fi
 sleep 0.05
done
wait "$a" || { cat "$work/a"; exit 1; }
wait "$b" || { cat "$work/b"; exit 1; }
[[ "$blocked" == 1 ]]
grep -qx false "$work/b"
[[ "$(psqlc -Atc "select count(*) from public.transactions where idempotency_key='recurring:$rule:$month'")" == 1 ]]
echo 'PASS: concurrent web and cron recurring calls commit exactly one transaction'
