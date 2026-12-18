#!/usr/bin/env bash
# Real SQL for Studio Trends phase 5 device consent (grants, leases, limits, stop, device revoke cascade), with every Studio migration in
# order on a disposable PostgreSQL 17 cluster. Then the SQL assertions, the runtime privilege assertions, the parallel-session concurrency
# script and the TypeScript service tests (as the real estio_app role). A second cluster WITHOUT the anon/authenticated/service_role/estio_app
# roles restores the schema from before the Trends inbox, applies the Trends migrations through this phase and runs the assertions again.
# No credentials, network, providers or production database: only these clusters' private Unix sockets.
set -euo pipefail
export LC_ALL=C LANG=C
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ -x "$pg/initdb" ] && PATH="$pg:$PATH"; done
for binary in initdb pg_ctl psql pg_dump; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
port=55521; port_b=55522
inbox_migration=20261219295000_studio_trends_review_inbox
devices_migration=20261219308000_studio_trends_interactive_browser
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-trends-devices.XXXXXX")
test_dir_b=$(mktemp -d "${TMPDIR:-/tmp}/estio-trends-devices-b.XXXXXX")
cleanup() { for d in "$test_dir" "$test_dir_b"; do pg_ctl -D "$d/db" -m immediate -w stop >/dev/null 2>&1 || true; done; rm -rf "$test_dir" "$test_dir_b"; }
trap cleanup EXIT
start_cluster() { # dir port
  initdb -D "$1/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$1/init.log"
  mkdir "$1/socket"
  pg_ctl -D "$1/db" -l "$1/server.log" -o "-k $1/socket -h '' -p $2" -w start >/dev/null
}
start_cluster "$test_dir" $port
run=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=$port --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
"${run[@]}" --quiet --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$test_dir/setup.log"
migrations=$(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|knowledge_|brand_profile|ai_route|crm_ai_route)' | sort | grep -v '^20261028100000_')
grep -qx "$devices_migration" <<<"$migrations" || { echo "$devices_migration is missing from the migration list" >&2; exit 1; }
grep -qx "$inbox_migration" <<<"$migrations" || { echo "$inbox_migration is missing from the migration list" >&2; exit 1; }
"${run[@]}" --quiet --command='CREATE TABLE public.settings_documents (scope_type text, scope_id text, domain text, payload jsonb)' >>"$test_dir/setup.log"
psql_to() { env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$1/socket" --port="$2" --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1 "${@:3}"; }
apply() { # cluster dir, port, migration, log file
  case "$3" in
    20261219221000_*) psql_to "$1" "$2" --quiet --command='CREATE SCHEMA test_vector; CREATE EXTENSION vector WITH SCHEMA test_vector' >>"$4" ;;
    20261219267000_*) psql_to "$1" "$2" --quiet --file=studio/tests/knowledge-phase7-website-fixture.sql >>"$4" ;;
  esac
  psql_to "$1" "$2" --quiet --single-transaction --file="prisma/migrations/$3/migration.sql" >>"$4" 2>"$4.err" || { echo "migration failed: $3" >&2; tail -5 "$4.err" >&2; exit 1; }
}
for migration in $migrations; do
  if [ "$migration" = "$inbox_migration" ]; then
    # The schema before the Trends inbox, for the cluster without the legacy roles. No owners and no grants, so no role is needed to restore it.
    pg_dump --host="$test_dir/socket" --port=$port --username=studio_test --dbname=postgres --no-owner --no-privileges --no-comments --file="$test_dir/pre-trends.sql"
    "${run[@]}" --quiet --file=studio/tests/trends-inbox-private-restore-fixture.sql >>"$test_dir/setup.log"
  fi
  apply "$test_dir" $port "$migration" "$test_dir/setup.log"
done
echo "All $(wc -l <<<"$migrations" | tr -d ' ') Studio migrations applied in order, through $devices_migration."
"${run[@]}" --quiet --file=studio/tests/trends-devices-fixture.sql >>"$test_dir/setup.log"
"${run[@]}" --quiet >>"$test_dir/setup.log" <<'SQL'
GRANT UPDATE (id) ON studio.studio_records TO estio_app;
CREATE POLICY estio_lock_only ON studio.studio_records FOR UPDATE TO estio_app USING (true) WITH CHECK (false);
SQL
# A marker proves to a TypeScript test that it is connected to this disposable cluster. A service test gets its own copy of the migrated database.
"${run[@]}" --quiet --command="CREATE TABLE public.estio_disposable_marker (port int NOT NULL); INSERT INTO public.estio_disposable_marker VALUES ($port); GRANT SELECT ON public.estio_disposable_marker TO estio_app" >>"$test_dir/setup.log"
admin=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=$port --username=studio_test --dbname=template1 --set=ON_ERROR_STOP=1 --quiet)
"${admin[@]}" --command='CREATE DATABASE devices_service_seed TEMPLATE postgres' >>"$test_dir/setup.log"
# DEVICES_SERVICE_ONLY=1 skips the SQL assertions, the second cluster and the concurrency script while developing a service test.
if [ "${DEVICES_SERVICE_ONLY:-}" != 1 ]; then
  # The concurrency script runs first, on a copy, so its rows never reach the assertions.
  "${admin[@]}" --command='DROP DATABASE IF EXISTS devices_assert' --command='CREATE DATABASE devices_assert TEMPLATE devices_service_seed' >>"$test_dir/setup.log"
  run_assert=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=$port --username=studio_test --dbname=devices_assert --set=ON_ERROR_STOP=1)
  "${run_assert[@]}" --file=studio/tests/trends-devices-assertions.sql >"$test_dir/assert.out" 2>"$test_dir/assert.err" || { tail -20 "$test_dir/assert.err" >&2; echo "device SQL assertions failed" >&2; exit 1; }
  grep -o 'Studio Trends device consent SQL assertions passed' "$test_dir/assert.out"
  "${run_assert[@]}" --quiet --file=studio/tests/trends-devices-runtime-assertions.sql >"$test_dir/runtime.out" 2>"$test_dir/runtime.err" || { tail -20 "$test_dir/runtime.err" >&2; echo "device runtime assertions failed" >&2; exit 1; }
  grep -o 'Studio Trends device runtime privileges passed' "$test_dir/runtime.out"
  "${admin[@]}" --command='DROP DATABASE IF EXISTS devices_concurrency' --command='CREATE DATABASE devices_concurrency TEMPLATE devices_service_seed' >>"$test_dir/setup.log"
  bash studio/tests/trends-devices-concurrency.sh "$test_dir/socket" "$port" "$test_dir" devices_concurrency

  # ---- A cluster without any of the roles --------------------------------------------------------------------------------
  start_cluster "$test_dir_b" $port_b
  [ "$(env -u PGSERVICE psql --no-psqlrc --host="$test_dir_b/socket" --port=$port_b --username=studio_test --dbname=template1 -qAt -c "select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','estio_app')")" = 0 ]
  run_b=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir_b/socket" --port=$port_b --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
  "${run_b[@]}" --quiet --file="$test_dir/pre-trends.sql" >"$test_dir_b/setup.log" 2>"$test_dir_b/restore.err" || { tail -5 "$test_dir_b/restore.err" >&2; echo "restore into the role-free cluster failed" >&2; exit 1; }
  after=$(awk -v n="$inbox_migration" '$0 >= n' <<<"$migrations")
  for migration in $after; do apply "$test_dir_b" $port_b "$migration" "$test_dir_b/setup.log"; done
  "${run_b[@]}" --quiet --file=studio/tests/trends-devices-fixture.sql >>"$test_dir_b/setup.log"
  echo "Role-free cluster: $(wc -l <<<"$after" | tr -d ' ') migrations from $inbox_migration through $devices_migration applied; roles present: $("${run_b[@]}" -qAt -c "select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','estio_app')")."
  [ "$("${run_b[@]}" -qAt -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname like 'studio\_trends\_device\_%' and p.prokind='f' and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee <> p.proowner and a.privilege_type='EXECUTE')")" = 0 ]
  echo "Role-free cluster: every Trends device function can be executed by its owner only."
  "${run_b[@]}" --file=studio/tests/trends-devices-assertions.sql >"$test_dir_b/assert.out" 2>"$test_dir_b/assert.err" || { tail -20 "$test_dir_b/assert.err" >&2; echo "device SQL assertions failed on the role-free cluster" >&2; exit 1; }
  echo "Role-free cluster: $(grep -o 'Studio Trends device consent SQL assertions passed' "$test_dir_b/assert.out")."
fi
# TypeScript device service tests, as the real estio_app role. Every database variable points at the disposable cluster.
shopt -s nullglob
service_tests=(lib/studio/trends/devices/*.db.test.ts)
if [ "${#service_tests[@]}" = 0 ]; then
  echo "No device database tests found."
else
  service_url="postgresql://estio_app@localhost:$port/devices_service?host=$test_dir/socket"
  fixture_url="postgresql://studio_test@localhost:$port/devices_service?host=$test_dir/socket"
  for service_test in "${service_tests[@]}"; do
    "${admin[@]}" --command='DROP DATABASE IF EXISTS devices_service' --command='CREATE DATABASE devices_service TEMPLATE devices_service_seed' >>"$test_dir/setup.log"
    STUDIO_TEST_DATABASE_URL="$service_url" STUDIO_TEST_FIXTURE_DATABASE_URL="$fixture_url" STUDIO_TEST_PORT="$port" \
      DATABASE_URL="$service_url" DIRECT_URL="$service_url" ./node_modules/.bin/tsx --test "$service_test"
  done
fi
echo 'Studio Trends device consent disposable PostgreSQL 17 tests passed.'
