#!/usr/bin/env bash
# Synthetic data in disposable local clusters only. Never source project database settings.
set -euo pipefail
export LC_ALL=C LANG=C
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do
  if [ -x "$pg/initdb" ]; then PATH="$pg:$PATH"; fi
done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
scratch=$(mktemp -d /tmp/estio-t5.XXXXXX)
port=55527
migration=20261219307000_studio_trends_processing
first_trends=20261219295000_studio_trends_review_inbox
cleanup() {
  for dir in "$scratch/full" "$scratch/role-free"; do
    pg_ctl -D "$dir/db" -m immediate -w stop >/dev/null 2>&1 || true
  done
  rm -rf "$scratch"
}
trap cleanup EXIT
start() {
  mkdir -p "$1/socket"
  initdb -D "$1/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$1/init.log"
  pg_ctl -D "$1/db" -l "$1/server.log" -o "-k $1/socket -h '' -p $port" -w start >/dev/null
}
run() {
  env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$1/socket" --port="$port" \
    --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1 "${@:2}"
}
apply() {
  run "$1" --quiet --single-transaction --file="prisma/migrations/$2/migration.sql" >"$1/migrate.log" 2>&1 || {
    echo "Migration failed: $2" >&2
    tail -30 "$1/migrate.log" >&2
    exit 1
  }
}

cluster="$scratch/full"
start "$cluster"
url="postgresql://estio_app@localhost:$port/postgres?host=$cluster/socket"
export DATABASE_URL="$url" DIRECT_URL="$url"
run "$cluster" --quiet --file=studio/tests/crm-fixture.sql \
  --file=prisma/migrations/20261028100000_studio_schema/migration.sql \
  --file=studio/tests/crm-fixture-writes.sql >"$cluster/setup.log"
run "$cluster" --quiet --command='CREATE TABLE public.settings_documents (scope_type text, scope_id text, domain text, payload jsonb)'
migrations=$(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|knowledge_|brand_profile|ai_route|crm_ai_route)' |
  sort | grep -v '^20261028100000_' | awk -v end="$migration" '$0 <= end')
grep -qx "$migration" <<<"$migrations"
for item in $migrations; do
  case "$item" in
    20261219221000_*) run "$cluster" --quiet --command='CREATE SCHEMA test_vector; CREATE EXTENSION vector WITH SCHEMA test_vector' ;;
    20261219267000_*) run "$cluster" --quiet --file=studio/tests/knowledge-phase7-website-fixture.sql ;;
    "$first_trends")
      pg_dump --host="$cluster/socket" --port="$port" --username=studio_test --dbname=postgres \
        --no-owner --no-privileges --no-comments --file="$scratch/baseline.sql"
      run "$cluster" --quiet --file=studio/tests/trends-inbox-private-restore-fixture.sql
      ;;
  esac
  apply "$cluster" "$item"
done
echo "Applied $(wc -l <<<"$migrations" | tr -d ' ') migrations after the Studio schema."
run "$cluster" --quiet --file=studio/tests/trends-processing-fixture.sql
STUDIO_TEST_DATABASE_URL="$url" STUDIO_TEST_FIXTURE_DATABASE_URL="postgresql://studio_test@localhost:$port/postgres?host=$cluster/socket" \
  node_modules/.bin/tsx --test lib/studio/trends/processing.db.test.ts

cluster="$scratch/role-free"
start "$cluster"
export DATABASE_URL="postgresql://studio_test@localhost:$port/postgres?host=$cluster/socket"
export DIRECT_URL="$DATABASE_URL"
run "$cluster" --quiet --file="$scratch/baseline.sql" >"$cluster/setup.log" 2>&1 || { tail -30 "$cluster/setup.log" >&2; exit 1; }
trends=$(awk -v start="$first_trends" '$0 >= start' <<<"$migrations")
for item in $trends; do apply "$cluster" "$item"; done
[ "$(run "$cluster" -qAt -c "select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','estio_app')")" = 0 ]
[ "$(run "$cluster" -qAt -c "select count(*) from pg_proc p where p.pronamespace='studio'::regnamespace and p.proname like 'studio_trends_%processing%' and exists (select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee <> p.proowner and a.privilege_type='EXECUTE')")" = 0 ]
echo "Applied $(wc -l <<<"$trends" | tr -d ' ') Trends migrations and checked owner-only processing privileges in the role-free cluster."
