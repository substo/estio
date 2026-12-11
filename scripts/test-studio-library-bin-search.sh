#!/usr/bin/env bash
# Real SQL for Library delete (preview, keep rules, Bin restore, purge) and Studio search (full text, typos, scopes, timestamps, slides),
# with every Studio migration in order on a disposable PostgreSQL 17 cluster, then the matching policy tests. No credentials, network or providers.
set -euo pipefail
export LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ -x "$pg/initdb" ] && PATH="$pg:$PATH"; done
for binary in initdb pg_ctl psql; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-library-bin-search.XXXXXX")
cleanup() { pg_ctl -D "$test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$test_dir"; }
trap cleanup EXIT
initdb -D "$test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$test_dir/init.log"
mkdir "$test_dir/socket"
pg_ctl -D "$test_dir/db" -l "$test_dir/server.log" -o "-k $test_dir/socket -h '' -p 55461" -w start >/dev/null
run=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=55461 --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
"${run[@]}" --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$test_dir/setup.log"
for migration in $(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|brand_profile|ai_route|crm_ai_route)' | sort | grep -v '^20261028100000_'); do
  "${run[@]}" --file="prisma/migrations/$migration/migration.sql" >>"$test_dir/setup.log" 2>"$test_dir/error.log" || { echo "migration failed: $migration" >&2; tail -5 "$test_dir/error.log" >&2; exit 1; }
done
"${run[@]}" --file=studio/tests/library-bin-search-assertions.sql
npx tsx --test lib/studio/library-search-policy.test.ts lib/studio/library-delete-policy.test.ts lib/studio/bin-purge.test.ts
echo 'Studio Library bin and search disposable PostgreSQL 17 tests passed.'
