#!/usr/bin/env bash
# Synthetic data in a disposable, socket-only database. No queue or phone.
set -euo pipefail
cd "$(dirname "$0")/.."
unset DIRECT_URL NODE_OPTIONS PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
tmp=$(mktemp -d /tmp/sms-gateway.XXXXXX)
export PGHOST="$tmp" PGUSER=sms_test PGPORT=57344 PGDATABASE=postgres
initdb -D "$tmp/data" -U "$PGUSER" -A trust --no-sync --locale=C -E UTF8 > "$tmp/setup.log"
pg_ctl -D "$tmp/data" -o "-h '' -p $PGPORT -k $tmp -c shared_buffers=12MB -c timezone=UTC" -l "$tmp/server.log" -w start
trap 'pg_ctl -D "$tmp/data" -m fast -w stop && python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
export DATABASE_URL="postgresql://$PGUSER@localhost:$PGPORT/postgres?host=$tmp&connection_limit=4"
export NODE_ENV=test DIRECT_URL="$DATABASE_URL" SMS_RELAY_OUTBOX_STALE_LOCK_MS=300000
node_modules/.bin/prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script | psql -X -v ON_ERROR_STOP=1 > "$tmp/tables.log"
psql -X -v ON_ERROR_STOP=1 -f prisma/migrations/20261231090200_outreach_activation/migration.sql
node_modules/.bin/tsx --test lib/sms-relay/gateway.postgres.ts
