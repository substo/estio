#!/usr/bin/env bash
# Real SQL for Studio Trends phase 3 monitoring (monitors, consent versions, claim, budgets, worker fences, commit, retention, series),
# with every Studio migration in order on a disposable PostgreSQL 17 cluster, then the assertions and the parallel-session concurrency
# script. Then the monitoring and ranking database tests run against copies of the same database.
# No credentials, network, providers or production database: only this cluster's private Unix socket.
set -euo pipefail
export LC_ALL=C LANG=C
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ -x "$pg/initdb" ] && PATH="$pg:$PATH"; done
for binary in initdb pg_ctl psql; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
port=55491
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-trends-monitor.XXXXXX")
cleanup() { pg_ctl -D "$test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$test_dir"; }
trap cleanup EXIT
initdb -D "$test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$test_dir/init.log"
mkdir "$test_dir/socket"
pg_ctl -D "$test_dir/db" -l "$test_dir/server.log" -o "-k $test_dir/socket -h '' -p $port" -w start >/dev/null
run=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=$port --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
"${run[@]}" --quiet --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$test_dir/setup.log"
"${run[@]}" --quiet --command='CREATE ROLE estio_app LOGIN; GRANT service_role TO estio_app; GRANT USAGE ON SCHEMA studio TO service_role;' >>"$test_dir/setup.log"
# Every Studio migration in timestamp order, including ranking evidence (see scripts/test-studio-trends-inbox.sh).
migrations=$(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|knowledge_|brand_profile|ai_route|crm_ai_route)' | sort | grep -v '^20261028100000_')
for required in 20261219295000_studio_trends_review_inbox 20261219296000_studio_trends_connections 20261219297000_studio_trends_monitoring 20261219298000_studio_trends_runtime_reads 20261219299000_studio_trends_ranking_evidence 20261219300000_studio_trends_ranking_metadata; do
  case "$migrations" in *"$required"*) ;; *) echo "$required is missing from the migration list" >&2; exit 1 ;; esac
done
"${run[@]}" --quiet --command='CREATE TABLE public.settings_documents (scope_type text, scope_id text, domain text, payload jsonb)' >>"$test_dir/setup.log"
for migration in $migrations; do
  case "$migration" in
    20261219221000_*) "${run[@]}" --quiet --command='CREATE SCHEMA test_vector; CREATE EXTENSION vector WITH SCHEMA test_vector' >>"$test_dir/setup.log" ;;
    20261219267000_*) "${run[@]}" --quiet --file=studio/tests/knowledge-phase7-website-fixture.sql >>"$test_dir/setup.log" ;;
  esac
  "${run[@]}" --quiet --single-transaction --file="prisma/migrations/$migration/migration.sql" >>"$test_dir/setup.log" 2>"$test_dir/error.log" || { echo "migration failed: $migration" >&2; tail -5 "$test_dir/error.log" >&2; exit 1; }
done
"${run[@]}" --quiet --file=studio/tests/trends-monitor-fixture.sql >>"$test_dir/setup.log"
# Match the canonical restore's privileges on the pre-existing Studio tables the monitor service reads.
"${run[@]}" --quiet >>"$test_dir/setup.log" <<'SQL'
GRANT SELECT ON ALL TABLES IN SCHEMA public TO estio_app;
DO $$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY['studio.studio_records'::regclass, 'studio.studio_jobs'::regclass,
    'studio.platform_profile_deletions'::regclass, 'studio.platform_google_youtube_connections'::regclass,
    'studio.platform_youtube_schedule_authorizations'::regclass, 'studio.studio_schedule_recurring'::regclass,
    'studio.studio_schedules'::regclass] LOOP
    EXECUTE format('GRANT SELECT ON %s TO estio_app', target);
    IF (SELECT relrowsecurity FROM pg_class WHERE oid = target) THEN
      EXECUTE format('CREATE POLICY estio_server_read ON %s FOR SELECT TO estio_app USING (true)', target);
    END IF;
  END LOOP;
END $$;
GRANT UPDATE (id) ON studio.studio_records TO estio_app;
CREATE POLICY estio_lock_only ON studio.studio_records FOR UPDATE TO estio_app USING (true) WITH CHECK (false);
SQL
# A marker proves to a TypeScript test that it is connected to this disposable cluster. A service test gets its own copy of the migrated
# database (taken before the SQL assertions run), so no suite sees another's rows.
"${run[@]}" --quiet --command="CREATE TABLE public.estio_disposable_marker (port int NOT NULL); INSERT INTO public.estio_disposable_marker VALUES ($port); GRANT SELECT ON public.estio_disposable_marker TO estio_app" >>"$test_dir/setup.log"
admin=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=$port --username=studio_test --dbname=template1 --set=ON_ERROR_STOP=1 --quiet)
"${admin[@]}" --command='CREATE DATABASE trends_service_seed TEMPLATE postgres' >>"$test_dir/setup.log"
# TRENDS_SERVICE_ONLY=1 skips the SQL assertions and the concurrency script while developing a service test.
if [ "${TRENDS_SERVICE_ONLY:-}" != 1 ]; then
  "${run[@]}" --file=studio/tests/trends-runtime-reads-assertions.sql --file=studio/tests/trends-monitor-assertions.sql
  bash studio/tests/trends-monitor-concurrency.sh "$test_dir/socket" "$port" "$test_dir"
fi
# TypeScript monitoring and ranking database tests: every database variable points at the disposable cluster, so nothing falls back to a .env file.
shopt -s nullglob
service_tests=(lib/studio/trends/monitoring/*.db.test.ts lib/studio/trends/ranking/*.db.test.ts)
if [ "${#service_tests[@]}" = 0 ]; then
  echo "No monitoring or ranking database tests found."
else
  service_url="postgresql://studio_test@localhost:$port/trends_service?host=$test_dir/socket"
  for service_test in "${service_tests[@]}"; do
    "${admin[@]}" --command='DROP DATABASE IF EXISTS trends_service' \
      --command='CREATE DATABASE trends_service TEMPLATE trends_service_seed' >>"$test_dir/setup.log"
    STUDIO_TEST_DATABASE_URL="$service_url" STUDIO_TEST_PORT="$port" DATABASE_URL="$service_url" DIRECT_URL="$service_url" npx tsx --test "$service_test"
  done
fi
echo 'Studio Trends monitoring disposable PostgreSQL 17 tests passed.'
