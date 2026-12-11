#!/bin/bash
# Run the API tests against a throw-away local mysqld. Data dir lives under $TMPDIR,
# which the SSD runner points at the SSD. Usage (from table-booking/server):
#   ssd-workspace.mjs run ... -- bash -c 'cd table-booking/server && npm ci && bash scripts/test-mysql.sh'
set -euo pipefail
: "${TMPDIR:?TMPDIR must be set (use the SSD runner)}"
DATA="$TMPDIR/tb-mysql-$$"
PORT="${BOOKING_TEST_DB_PORT:-33977}"
mkdir -p "$DATA"
# socket path is relative to the data dir: the absolute SSD path exceeds the 103-char limit
mysqld --no-defaults --initialize-insecure --datadir="$DATA/data" >"$DATA/init.log" 2>&1
mysqld --no-defaults --datadir="$DATA/data" --port="$PORT" --bind-address=127.0.0.1 --socket=tb.sock --mysqlx=OFF --pid-file="$DATA/mysqld.pid" >"$DATA/mysqld.log" 2>&1 &
MPID=$!
trap 'kill "$MPID" 2>/dev/null || true; wait "$MPID" 2>/dev/null || true' EXIT
for i in $(seq 1 60); do mysqladmin --no-defaults -h 127.0.0.1 -P "$PORT" -u root ping >/dev/null 2>&1 && break; sleep 0.5; done
mysqladmin --no-defaults -h 127.0.0.1 -P "$PORT" -u root ping
BOOKING_TEST_DB_HOST=127.0.0.1 BOOKING_TEST_DB_PORT="$PORT" BOOKING_TEST_DB_USER=root BOOKING_TEST_DB_PASSWORD= node --test --test-concurrency=1 --test-timeout="${BOOKING_TEST_TIMEOUT:-60000}" test/*.test.js
