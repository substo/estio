#!/usr/bin/env bash
# Exercise the private Studio lease against a disposable CRM database.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# == 0 || ( $# == 1 && "${1:-}" == --use-subscription ) ]] || exit 2
unset DIRECT_URL NODE_OPTIONS PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
tmp=$(mktemp -d /tmp/mac-draft.XXXXXX)
export PGHOST="$tmp" PGUSER=draft_test PGPORT=57346 PGDATABASE=postgres
initdb -D "$tmp/data" -U "$PGUSER" -A trust --no-sync --locale=C -E UTF8 > "$tmp/setup.log"
pg_ctl -D "$tmp/data" -o "-h '' -p $PGPORT -k $tmp -c shared_buffers=12MB -c timezone=UTC" -l "$tmp/server.log" -w start
trap 'pg_ctl -D "$tmp/data" -m fast -w stop && python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
export DATABASE_URL="postgresql://$PGUSER@localhost:$PGPORT/postgres?host=$tmp&connection_limit=3"
export NODE_ENV=test DIRECT_URL="$DATABASE_URL"
node_modules/.bin/prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script | psql -X -v ON_ERROR_STOP=1 > "$tmp/tables.log"
psql -X -v ON_ERROR_STOP=1 -f prisma/migrations/20261231090200_outreach_activation/migration.sql
psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE TABLE access_request (realm text,subject text,state text, id uuid default gen_random_uuid(), version int default 1,primary key(realm,subject));
CREATE SCHEMA studio;
CREATE TABLE studio.studio_knowledge_embedding_work(location_id text, device_id uuid, state text, lease_expires_at timestamptz);
CREATE TABLE studio.platform_profile_deletions(app text, clerk_user_id text);
CREATE TABLE studio.studio_location_members(id uuid default gen_random_uuid(),updated_at timestamptz default now(), role text,
 location_app text,location_id text, clerk_user_id text);
SQL
# Use the shipped job and device table definitions and their actual lease constraints.
sed -n '/^CREATE TABLE studio.studio_jobs (/,/^);/p; /^CREATE TABLE studio.studio_devices (/,/^);/p' \
  prisma/migrations/20261028100000_studio_schema/migration.sql | psql -X -v ON_ERROR_STOP=1
sed -n '2,4p' prisma/migrations/20261214100000_studio_source_details/migration.sql | psql -X -v ON_ERROR_STOP=1
psql -X -v ON_ERROR_STOP=1 -c 'ALTER TABLE studio.studio_jobs ADD UNIQUE(location_id,idempotency_key)'
psql -X -v ON_ERROR_STOP=1 -f prisma/migrations/20261231133000_reviewed_mac_reply/migration.sql
# Only an explicit operator run uses the installed Codex login. Never inherit provider keys.
fixture_home="$tmp"
if [[ $# == 1 ]]; then fixture_home="$HOME"; fi
mkdir "$tmp/cli"
env -i SUBSTO_APP_HOSTS=substo.com PATH="$PATH" HOME="$fixture_home" TMPDIR="$tmp/cli" NODE_ENV=test DATABASE_URL="$DATABASE_URL" DIRECT_URL="$DATABASE_URL" \
  node_modules/.bin/tsx lib/studio/mac-reply.postgres.ts "$@"
