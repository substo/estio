#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do
  if [[ -x "$pg/initdb" ]]; then PATH="$pg:$PATH"; fi
done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }

test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-cli-notifications.XXXXXX")
cleanup() {
  pg_ctl -D "$test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf "$test_dir"
}
trap cleanup EXIT
initdb -D "$test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$test_dir/init.log"
mkdir "$test_dir/socket"
pg_ctl -D "$test_dir/db" -l "$test_dir/server.log" -o "-k $test_dir/socket -h '' -p 55439" -w start >/dev/null
env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=55439 \
  --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1 \
  --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql \
  --file=studio/tests/crm-fixture-writes.sql --file=studio/tests/knowledge-cli-notifications-fixture.sql \
  --file=prisma/migrations/20260308140000_settings_platform/migration.sql \
  --file=prisma/migrations/20261120120003_studio_device_ai_routes/migration.sql \
  >"$test_dir/setup.log" 2> >(sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g' >&2)
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/postgres?host=$test_dir/socket" \
  ./node_modules/.bin/tsx --experimental-test-module-mocks --test "$@" studio/tests/knowledge-cli-notifications.test.ts \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
