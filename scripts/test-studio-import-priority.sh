#!/usr/bin/env bash
# Real SQL for the owner-first Mac claim and the import phase trail, with every migration in order on a disposable PostgreSQL 17 cluster. No credentials, network or providers.
set -euo pipefail
export LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ -x "$pg/initdb" ] && PATH="$pg:$PATH"; done
for binary in initdb pg_ctl psql; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-import-priority.XXXXXX")
cleanup() { pg_ctl -D "$test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$test_dir"; }
trap cleanup EXIT
initdb -D "$test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$test_dir/init.log"
mkdir "$test_dir/socket"
pg_ctl -D "$test_dir/db" -l "$test_dir/server.log" -o "-k $test_dir/socket -h '' -p 55447" -w start >/dev/null
run=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$test_dir/socket" --port=55447 --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
run_psql() { "${run[@]}" "$@" 2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'; }
run_psql --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$test_dir/setup.log"
audit_counts() { run_psql -qAt -F ' = ' --file=scripts/audit/knowledge-evidence-store.sql; }
for migration in $(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|brand_profile|ai_route|crm_ai_route)' | sort | grep -v '^20261028100000_'); do
  if [[ "$migration" == 20261219200000_studio_import_knowledge_agent ]]; then
    run_psql --file=studio/tests/knowledge-agent-fixture-functions.sql \
      --command="SELECT public.test_knowledge_agent_fixture('kb-import-preservation','kb-import-preservation-owner','codex',repeat('c5',32),'KBMPQRTW')" \
      --command="SELECT studio.studio_save_record('kb-import-preservation',gen_random_uuid(),'reference','Preserved Library item','{}',0,'kb-import-preservation-owner')" >>"$test_dir/setup.log"
    audit_counts >"$test_dir/audit-before"
  fi
  run_psql --file="prisma/migrations/$migration/migration.sql" >>"$test_dir/setup.log" || { echo "migration failed: $migration" >&2; tail -5 "$test_dir/setup.log" >&2; exit 1; }
done
audit_counts >"$test_dir/audit-after"
diff -u "$test_dir/audit-before" "$test_dir/audit-after"
cat "$test_dir/audit-after"
run_psql --file=studio/tests/import-priority-assertions.sql --file=studio/tests/knowledge-import-agent-assertions.sql
for migration in prisma/migrations/*_knowledge_v2_*/migration.sql; do
  case "$migration" in
    */20261219221000_*) run_psql --command='CREATE SCHEMA test_vector; CREATE EXTENSION vector WITH SCHEMA test_vector' ;;
    */20261219267000_*) run_psql --file=studio/tests/knowledge-phase7-website-fixture.sql ;;
  esac
  run_psql --single-transaction --file="$migration" >>"$test_dir/setup.log" || { echo "migration failed: $migration" >&2; tail -5 "$test_dir/setup.log" >&2; exit 1; }
  if [[ "$migration" == */20261219213000_knowledge_v2_paste_sections/migration.sql ]]; then
    run_psql --file=studio/tests/knowledge-paste-section-assertions.sql
  fi
done
run_psql --file=studio/tests/knowledge-phase6-quality-source-assertions.sql
if [[ "${STUDIO_KB_AGENT_LIVE:-}" == 1 ]]; then
  STUDIO_KB_AGENT_CASE=library-import STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55447/postgres?host=$test_dir/socket" \
    npx tsx studio/tests/knowledge-agent-live.ts
fi
echo 'Studio import priority disposable PostgreSQL 17 tests passed.'
