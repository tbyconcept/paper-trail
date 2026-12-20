#!/bin/bash
# SQL tests for the migrations, on a THROWAWAY local Postgres -- never
# point this at the real Supabase project.
#
# For each *_tests.sql file: drop and recreate database "$PGTEST_DB", apply
# stub.sql and every migration in order (plus an optional <name>_seed.sql,
# see below), run the file, print its results.
#
#   PGHOST=/tmp PGPORT=5499 PGUSER=postgres supabase/tests/run.sh [file ...]
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$DIR/../.." && pwd)
DB=${PGTEST_DB:-paper_trail_test}
P="psql -q -v ON_ERROR_STOP=1 -X"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

files=("$@")
[ ${#files[@]} -eq 0 ] && files=("$DIR"/*_tests.sql)

total_pass=0; total_fail=0
for t in "${files[@]}"; do
  $P -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
  $P -d "$DB" -f "$DIR/stub.sql" >/dev/null
  # Optional seed: <name>_seed.sql whose first line is "-- before: <migration>"
  # runs just before that migration (to test what it does to existing data).
  seed="${t%_tests.sql}_seed.sql"; seed_before=""
  [ -f "$seed" ] && seed_before=$(head -1 "$seed" | sed -n 's/^-- before: *//p')
  for m in "$ROOT"/supabase/migrations/*.sql; do
    if [ -n "$seed_before" ] && [ "$(basename "$m")" = "$seed_before" ]; then
      $P -d "$DB" -f "$seed" >/dev/null 2>"$TMP/err" || { echo "FAILED seed $(basename "$seed")"; cat "$TMP/err"; exit 1; }
    fi
    # pg_cron and pg_net aren't available locally; stub.sql provides
    # cron.schedule / cron.unschedule and net.http_post.
    grep -v -E 'create extension if not exists (pg_cron|pg_net)' "$m" > "$TMP/m.sql"
    $P -d "$DB" -f "$TMP/m.sql" >/dev/null 2>"$TMP/err" || { echo "FAILED migration $(basename "$m")"; cat "$TMP/err"; exit 1; }
  done
  # A test may re-apply a migration or start a second session (see
  # weather_schedule_tests.sql): it gets the repo, a scratch dir and the DB.
  out=$(PT_ROOT="$ROOT" PT_TMP="$TMP" PT_DB="$DB" $P -d "$DB" -f "$t" -A -F '|' 2>&1)
  pass=$(echo "$out" | grep -c '|PASS|' || true)
  fail=$(echo "$out" | grep -c '|FAIL|' || true)
  echo "$(basename "$t"): $pass passed, $fail failed"
  echo "$out" | grep '|FAIL|' || true
  total_pass=$((total_pass + pass)); total_fail=$((total_fail + fail))
done
echo "TOTAL: $total_pass passed, $total_fail failed"
[ "$total_fail" -eq 0 ]
