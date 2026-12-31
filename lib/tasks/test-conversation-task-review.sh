#!/usr/bin/env bash
# Socket-only fixture. Derive the existing CRM tables from the schema without generating a client.
set -euo pipefail
cd "$(dirname "$0")/../.."
unset DIRECT_URL NODE_OPTIONS PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
tmp=$(mktemp -d /tmp/conversation-tasks.XXXXXX)
export PGHOST="$tmp" PGUSER=task_test PGPORT=57343 PGDATABASE=postgres NODE_ENV=test
export DATABASE_URL="postgresql://$PGUSER@localhost:$PGPORT/postgres?host=$tmp&connection_limit=6"
export DIRECT_URL="$DATABASE_URL" GHL_INTEGRATION_ENABLED=true
initdb -D "$tmp/data" -U "$PGUSER" -A trust --no-sync --locale=C -E UTF8 > "$tmp/setup.log"
pg_ctl -D "$tmp/data" -o "-h '' -p $PGPORT -k $tmp -c shared_buffers=12MB -c timezone=UTC" -l "$tmp/server.log" -w start
trap 'pg_ctl -D "$tmp/data" -m fast -w stop && python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
node_modules/.bin/prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > "$tmp/schema.sql"
python3 - "$tmp/schema.sql" <<'PY' | psql -v ON_ERROR_STOP=1 > /dev/null
import re,sys
tables = set("""User Location _LocationToUser UserLocationRole Contact Conversation ConversationParticipant
Message ContactTask ContactTaskSync ContactTaskOutbox TaskReminderJob UserTaskReminderPreference settings_secrets""".split())
for statement in open(sys.argv[1]).read().split(';\n'):
    names = re.findall(r'(?:TABLE|ON|REFERENCES) "([^"]+)"', statement)
    if 'CREATE TYPE' in statement or (names and set(names) <= tables):
        print(statement+';')
PY
psql -v ON_ERROR_STOP=1 -f prisma/migrations/20261231100000_conversation_task_reviews/migration.sql
node_modules/.bin/tsx --test lib/tasks/conversation-task-review.db.test.ts
