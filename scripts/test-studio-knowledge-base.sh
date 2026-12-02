#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for binary in initdb pg_ctl psql; do command -v "$binary" >/dev/null; done
knowledge_test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-knowledge-test.XXXXXX")
cleanup() { pg_ctl -D "$knowledge_test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$knowledge_test_dir"; }
trap cleanup EXIT
initdb -D "$knowledge_test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$knowledge_test_dir/init.log"
mkdir "$knowledge_test_dir/socket"
pg_ctl -D "$knowledge_test_dir/db" -l "$knowledge_test_dir/server.log" -o "-k $knowledge_test_dir/socket -h '' -p 55442" -w start >/dev/null
knowledge_psql=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$knowledge_test_dir/socket" --port=55442 --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
migration=prisma/migrations/20261218100000_studio_knowledge_base/migration.sql
"${knowledge_psql[@]}" --quiet --file=studio/tests/crm-fixture.sql \
  --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql \
  --file="$migration" --command="SET client_min_messages=warning" --file="$migration" \
  --file=prisma/migrations/20261218135000_studio_knowledge_topic_rename/migration.sql
"${knowledge_psql[@]}" --file=studio/tests/knowledge-base-assertions.sql \
  --file=studio/tests/knowledge-edit-topics-assertions.sql
echo 'Studio Knowledge Base disposable database tests passed.'
