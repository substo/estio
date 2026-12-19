#!/usr/bin/env bash
# Real SQL for the Studio Trends review inbox (settings, intake, decisions, seen, link import), with every Studio migration
# in order on a disposable PostgreSQL 17 cluster, then the assertions and the parallel-session concurrency script.
# Then the TypeScript inbox service (lib/studio/trends/inbox-service.db.test.ts) runs its real SQL against a copy of the same
# database. No credentials, network, providers or production database: only this cluster's private Unix socket.
set -euo pipefail
export LC_ALL=C
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ -x "$pg/initdb" ] && PATH="$pg:$PATH"; done
for binary in initdb pg_ctl psql; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
port=55471
inbox_migration=20261219295000_studio_trends_review_inbox
reads_migration=20261219295500_studio_trends_inbox_runtime_reads
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-trends-inbox.XXXXXX")
cleanup() { pg_ctl -D "$test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$test_dir"; }
trap cleanup EXIT
initdb -D "$test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$test_dir/init.log"
mkdir "$test_dir/socket"
pg_ctl -D "$test_dir/db" -l "$test_dir/server.log" -o "-k $test_dir/socket -h '' -p $port" -w start >/dev/null
run=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=$port --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
"${run[@]}" --quiet --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$test_dir/setup.log"
# Every Studio migration in timestamp order, through the Phase 2 grant migration. The filter covers 2026-10-28 to 2026-12-31 and the
# knowledge_* chain (needed by later studio_* migrations); the CRM-only migrations touch no Studio object. The existing runners apply
# studio_* first and knowledge_v2 afterwards, which no longer works for 20261219280000, so this runner keeps the real order.
migrations=$(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|knowledge_|brand_profile|ai_route|crm_ai_route)' | sort | grep -v '^20261028100000_' | awk -v end="$reads_migration" '$0 <= end')
grep -qx "$inbox_migration" <<<"$migrations"
grep -qx "$reads_migration" <<<"$migrations"
# Later migrations read the CRM settings table in SQL function bodies. A stand-in with the columns they use is enough.
"${run[@]}" --quiet --command='CREATE TABLE public.settings_documents (scope_type text, scope_id text, domain text, payload jsonb)' >>"$test_dir/setup.log"
for migration in $migrations; do
  case "$migration" in
    20261219221000_*) "${run[@]}" --quiet --command='CREATE SCHEMA test_vector; CREATE EXTENSION vector WITH SCHEMA test_vector' >>"$test_dir/setup.log" ;;
    20261219267000_*) "${run[@]}" --quiet --file=studio/tests/knowledge-phase7-website-fixture.sql >>"$test_dir/setup.log" ;;
    "$inbox_migration") "${run[@]}" --quiet --file=studio/tests/trends-inbox-private-restore-fixture.sql >>"$test_dir/setup.log" ;;
  esac
  "${run[@]}" --quiet --single-transaction --file="prisma/migrations/$migration/migration.sql" >>"$test_dir/setup.log" 2>"$test_dir/error.log" || { echo "migration failed: $migration" >&2; tail -5 "$test_dir/error.log" >&2; exit 1; }
done
runtime_assertions=studio/tests/trends-inbox-runtime-assertions.sql
"${run[@]}" --quiet --file="$runtime_assertions" \
  --file="prisma/migrations/$reads_migration/migration.sql" --file="$runtime_assertions" >>"$test_dir/setup.log"
echo 'Phase 2 runtime privileges passed after the first apply and the idempotent reapply.'
"${run[@]}" --quiet --file=studio/tests/trends-inbox-fixture.sql >>"$test_dir/setup.log"
# A marker proves to the TypeScript test that it is connected to this disposable cluster. The service test gets its own copy of the
# migrated database (taken before the SQL assertions run), so neither suite sees the other's rows.
"${run[@]}" --quiet --command="CREATE TABLE public.estio_disposable_marker (port int NOT NULL); INSERT INTO public.estio_disposable_marker VALUES ($port); GRANT SELECT ON public.estio_disposable_marker TO estio_app" >>"$test_dir/setup.log"
env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=$port --username=studio_test --dbname=template1 --set=ON_ERROR_STOP=1 --quiet --command='CREATE DATABASE trends_service TEMPLATE postgres' >>"$test_dir/setup.log"
# TRENDS_SERVICE_ONLY=1 skips the SQL assertions and the concurrency script while developing the service test.
if [ "${TRENDS_SERVICE_ONLY:-}" != 1 ]; then
  "${run[@]}" --file=studio/tests/trends-inbox-assertions.sql
  bash studio/tests/trends-inbox-concurrency.sh "$test_dir/socket" "$port" "$test_dir"
fi
# Every database variable the Prisma client or Studio code can read points at the disposable cluster, so nothing falls back to a .env file.
service_url="postgresql://estio_app@localhost:$port/trends_service?host=$test_dir/socket"
fixture_url="postgresql://studio_test@localhost:$port/trends_service?host=$test_dir/socket"
STUDIO_TEST_DATABASE_URL="$service_url" STUDIO_TEST_FIXTURE_DATABASE_URL="$fixture_url" STUDIO_TEST_PORT="$port" \
  DATABASE_URL="$service_url" DIRECT_URL="$service_url" ./node_modules/.bin/tsx --test lib/studio/trends/inbox-service.db.test.ts
# Migration evidence: atomic apply, second apply rejected, and a cluster without the anon/authenticated/service_role roles.
[ "${TRENDS_SERVICE_ONLY:-}" = 1 ] || bash scripts/test-studio-trends-migration.sh
echo 'Studio Trends review inbox disposable PostgreSQL 17 tests passed.'
