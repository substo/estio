#!/usr/bin/env bash
# Real watch functions in a disposable PostgreSQL 17 cluster.
set -euo pipefail
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do
  [ ! -x "$pg/initdb" ] || PATH="$pg:$PATH"
done
for binary in initdb pg_ctl psql; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
watch_test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-knowledge-watches.XXXXXX")
cleanup() { pg_ctl -D "$watch_test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$watch_test_dir"; }
trap cleanup EXIT
initdb -D "$watch_test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$watch_test_dir/init.log"
mkdir "$watch_test_dir/socket"
pg_ctl -D "$watch_test_dir/db" -l "$watch_test_dir/server.log" -o "-k $watch_test_dir/socket -h '' -p 55439" -w start >/dev/null
run=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$watch_test_dir/socket" --port=55439 --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
"${run[@]}" --quiet --file=studio/tests/crm-fixture.sql \
  --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql
for migration in 20261118130000_studio_video_transcription 20261214100000_studio_source_details 20261217100000_studio_knowledge_base 20261217130000_studio_knowledge_watches; do
  "${run[@]}" --quiet --file="prisma/migrations/$migration/migration.sql"
done
"${run[@]}" --quiet --file=prisma/migrations/20261217130000_studio_knowledge_watches/migration.sql
"${run[@]}" --file=studio/tests/knowledge-watches-assertions.sql
echo 'Studio Knowledge Watches disposable database tests passed.'
