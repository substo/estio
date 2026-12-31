#!/usr/bin/env bash
# Disposable socket-only PostgreSQL. Real Prisma reads and claims, stubbed providers.
set -euo pipefail
cd "$(dirname "$0")/.."
unset DIRECT_URL NODE_OPTIONS PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
tmp=$(mktemp -d /tmp/outreach-pg.XXXXXX)
export PGHOST="$tmp" PGUSER=outreach_test PGPORT=57343 PGDATABASE=postgres
initdb -D "$tmp/data" -U "$PGUSER" -A trust --no-sync --locale=C -E UTF8 > "$tmp/setup.log"
pg_ctl -D "$tmp/data" -o "-h '' -p $PGPORT -k $tmp -c shared_buffers=12MB -c timezone=UTC" -l "$tmp/server.log" -w start
trap 'pg_ctl -D "$tmp/data" -m fast -w stop && python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
export DATABASE_URL="postgresql://$PGUSER@localhost:$PGPORT/postgres?host=$tmp&connection_limit=3"
export NODE_ENV=test DIRECT_URL="$DATABASE_URL"
sed '/^model OutreachRestriction {/,/^}/d; /outreachRestrictions OutreachRestriction/d' prisma/schema.prisma > "$tmp/base.prisma"
node_modules/.bin/prisma migrate diff --from-empty --to-schema-datamodel "$tmp/base.prisma" --script | psql -X -v ON_ERROR_STOP=1 > "$tmp/tables.log"
psql -X -v ON_ERROR_STOP=1 -f prisma/migrations/20261231090000_conversation_outreach_restrictions/migration.sql
psql -X -v ON_ERROR_STOP=1 -f prisma/migrations/20261231090100_outreach_adoption/migration.sql
node_modules/.bin/tsx --test lib/conversations/outreach.postgres.ts
