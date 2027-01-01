#!/usr/bin/env bash
# Runs the migrations and database tests on a throwaway local PostgreSQL 16.
# Postgres refuses to run as root, so the cluster runs as a regular user.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
RUN_AS="${PG_RUN_AS:-$(id -un)}"
PORT="${PG_TEST_PORT:-54329}"
HOME_DIR="$(getent passwd "$RUN_AS" | cut -d: -f6)"
DATA="$(mktemp -d "$HOME_DIR/.xsgym-pgtest.XXXXXX")"
chown "$RUN_AS" "$DATA"

as_user() { if [ "$(id -un)" = "$RUN_AS" ]; then "$@"; else su "$RUN_AS" -s /bin/bash -c "$(printf '%q ' "$@")"; fi; }

cleanup() { as_user "$PGBIN/pg_ctl" -D "$DATA/db" stop -m fast >/dev/null 2>&1 || true; [ -z "${KEEP_LOG:-}" ] || cp "$DATA/log" "$KEEP_LOG" 2>/dev/null || true; rm -rf -- "$DATA"; }
trap cleanup EXIT

as_user "$PGBIN/initdb" -D "$DATA/db" -A trust -U postgres >/dev/null

# The older money tests were written around late December 2026 and use dates of that time ("15 Dec",
# "31 Dec", a trial of about 57 days). They run with the database clock set to 27 Dec 2026, 10:00 India
# time, and ticking from there (libfaketime). The newer tests run with the real clock.
# TEST_CLOCK=real runs everything with the real clock.
FAKELIB="${FAKELIB:-$( (ls /usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1 /usr/lib/faketime/libfaketime.so.1 2>/dev/null || true) | head -1)}"
CLOCK="$DATA/clock"
OLD_CLOCK_AT="${OLD_CLOCK_AT:-2026-12-27T10:00:00+05:30}"
set_clock() {   # "old" or "real"
  # (NEW_CLOCK_AT=... tries the newer tests on another day, as if the run happened then)
  if [ "$1" = old ]; then printf "%+d\n" "$(( $(date -d "$OLD_CLOCK_AT" +%s) - $(date +%s) ))" > "$CLOCK"
  elif [ -n "${NEW_CLOCK_AT:-}" ]; then printf "%+d\n" "$(( $(date -d "$NEW_CLOCK_AT" +%s) - $(date +%s) ))" > "$CLOCK"
  else echo "+0" > "$CLOCK"; fi
  chmod 644 "$CLOCK"; sleep 1.2   # each database process reads the file at most once a second
}
if [ "${TEST_CLOCK:-old}" = old ]; then
  [ -n "$FAKELIB" ] || { echo "libfaketime is needed for the older money tests (apt-get install faketime), or set TEST_CLOCK=real" >&2; exit 1; }
  echo "+0" > "$CLOCK"; chmod 644 "$CLOCK"
  as_user env LD_PRELOAD="$FAKELIB" FAKETIME_TIMESTAMP_FILE="$CLOCK" FAKETIME_CACHE_DURATION=1 FAKETIME_DONT_FAKE_MONOTONIC=1 \
    "$PGBIN/pg_ctl" -D "$DATA/db" -o "-k $DATA -p $PORT -c listen_addresses=" -l "$DATA/log" -w start >/dev/null
else
  set_clock() { :; }
  as_user "$PGBIN/pg_ctl" -D "$DATA/db" -o "-k $DATA -p $PORT -c listen_addresses=" -l "$DATA/log" -w start >/dev/null
fi

PSQL=(psql -h "$DATA" -p "$PORT" -U postgres -X -q -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f "$ROOT/tests/db/supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "migrate: $(basename "$f")"
  "${PSQL[@]}" -f "$f"
done
set_clock old
echo "older money tests: database clock $OLD_CLOCK_AT"
for t in "$ROOT"/tests/db/all_plans_open.sql "$ROOT"/tests/db/test_core.sql "$ROOT"/tests/db/test_billing.sql "$ROOT"/tests/db/test_subscriptions.sql "$ROOT"/tests/db/test_end_days.sql "$ROOT"/tests/db/test_qa_g4.sql "$ROOT"/tests/db/test_periods.sql "$ROOT"/tests/db/test_profile.sql "$ROOT"/tests/db/test_terms.sql; do
  "${PSQL[@]}" -f "$t" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
done
set_clock real
echo "newer tests: real clock"
for t in "$ROOT"/tests/db/test_starter_only.sql; do
  "${PSQL[@]}" -f "$t" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
done
