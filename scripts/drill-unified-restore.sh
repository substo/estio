#!/usr/bin/env bash
# Isolated archive restore only. Never accepts a target connection string.
set -euo pipefail
repo_dir=$(cd "$(dirname "$0")/.." && pwd)
umask 077
if [[ $# != 1 && ( $# != 3 || "$2" != --live-inactive-service || ! "$3" =~ ^[a-zA-Z0-9_-]+$ ) ]]; then
  echo 'Usage: drill-unified-restore.sh PRIVATE_ARCHIVE_DIRECTORY [--live-inactive-service SERVICE]' >&2
  exit 1
fi
archive_dir=$1
live_service=${3:-}
archive_dir=$(cd "$archive_dir" && pwd)
(cd "$archive_dir" && shasum -a 256 --check SHA256SUMS)
root=$(mktemp -d "${TMPDIR:-/tmp}/estio-unified-restore.XXXXXX")
for binary in initdb pg_ctl pg_restore psql createdb; do command -v "$binary" >/dev/null; done
initdb -D "$root/db" --username=drill --no-locale --encoding=UTF8 --auth=trust > "$root/init.log"
mkdir "$root/socket"
pg_ctl -D "$root/db" -l "$root/server.log" -o "-k $root/socket -h '' -p 55443" -w start >/dev/null
trap 'pg_ctl -D "$root/db" -m immediate -w stop >/dev/null' EXIT
unset PGSERVICE PGHOSTADDR PGOPTIONS
export PGHOST="$root/socket" PGPORT=55443 PGUSER=drill PGDATABASE=postgres
psql -X -v ON_ERROR_STOP=1 > "$root/setup.log" <<'SQL'
-- Standalone archives contain policies bound to these roles. Never grant login.
create role estio_owner nologin; create role estio_app nologin; create role estio_backup nologin;
create role anon; create role authenticated; create role service_role; create role authenticator;
create role supabase_auth_admin; create role supabase_storage_admin;
SQL
createdb restored
export PGDATABASE=restored
psql -X -v ON_ERROR_STOP=1 >> "$root/setup.log" <<'SQL'
revoke connect on database restored from public;
create schema studio;
create schema extensions; create extension pgcrypto with schema extensions;
create extension "uuid-ossp" with schema extensions;
SQL
# Restore the required search extensions into their original schemas.
for extension in pg_trgm vector; do
  awk -v extension="$extension" '$4=="EXTENSION" && $5=="-" && $6==extension' "$archive_dir/database.toc" > "$root/$extension.toc"
  if [[ -s "$root/$extension.toc" ]]; then
    pg_restore --use-list="$root/$extension.toc" --file="$root/$extension.sql" "$archive_dir/database.dump"
    extension_schema=$(sed -nE "s/^CREATE EXTENSION IF NOT EXISTS $extension WITH SCHEMA ([a-z_][a-z0-9_]*);$/\\1/p" "$root/$extension.sql")
    [[ "$extension_schema" =~ ^[a-z_][a-z0-9_]*$ ]]
    psql -X -v ON_ERROR_STOP=1 -c "CREATE SCHEMA IF NOT EXISTS $extension_schema" >> "$root/setup.log"
    psql -X -v ON_ERROR_STOP=1 -f "$root/$extension.sql" >> "$root/setup.log"
  fi
done
# Supabase infrastructure schemas/extensions require Supabase itself. Restore all
# application schemas, functions, sequences and constraints, with local ownership.
pg_restore --exit-on-error --no-owner --no-acl --schema=public --schema=studio --dbname=restored "$archive_dir/database.dump" > "$root/restore.log" 2>&1
source "$repo_dir/scripts/postgres/dearbuild-restore.sh"
restore_dearbuild "$archive_dir" restored drill >> "$root/restore.log" 2>&1
watermark=
if grep -Eq ' TABLE studio studio_knowledge_erasure_ready ' "$archive_dir/database.toc"; then
  grep -Eq '  erasure-watermark.json$' "$archive_dir/SHA256SUMS"
  watermark="$archive_dir/erasure-watermark.json"
fi
journal=("$repo_dir/node_modules/.bin/tsx" "$repo_dir/scripts/knowledge-erasure-journal.ts")
if [[ -n "$live_service" ]]; then
  # An inactive drill validates the backup at its own schema revision.
  "${journal[@]}" verify-inactive-restore "$live_service" ${watermark:+"$watermark"} > "$root/erasure-replay.json"
elif [[ -z "$watermark" ]]; then
  # Active recovery of an older archive requires the preceding application migrations.
  if ! grep -Eq ' TABLE studio studio_knowledge_erasure_requests ' "$archive_dir/database.toc"; then
    for migration in 20261219235000_knowledge_v2_erasure_ledger 20261219236000_knowledge_v2_erasure_command; do
      psql -X -v ON_ERROR_STOP=1 -1 -f "$repo_dir/prisma/migrations/$migration/migration.sql" >> "$root/setup.log"
    done
  fi
  psql -X -v ON_ERROR_STOP=1 -1 -f "$repo_dir/prisma/migrations/20261219237000_knowledge_v2_erasure_storage/migration.sql" >> "$root/setup.log"
fi
if [[ -z "$live_service" ]]; then
  "${journal[@]}" replay ${watermark:+"$watermark"} > "$root/erasure-replay.json"
fi
# Only in the isolated standalone rehearsal. Check archived signatures without
# executing any service routine. Roll back the grant probe before inventory.
if [[ -n "$live_service" && -f "$archive_dir/service-functions.tsv" ]]; then
  grep -Eq '  service-functions.tsv$' "$archive_dir/SHA256SUMS"
  (
    cd "$archive_dir"
    psql -X -v ON_ERROR_STOP=1 > "$root/grants.log" <<'SQL'
BEGIN;
DO $$ BEGIN
 IF inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>'' OR current_database()<>'restored'
 THEN RAISE EXCEPTION 'Unsafe grant probe'; END IF;
END $$;
CREATE TEMP TABLE allowed(signature text PRIMARY KEY);
\copy allowed FROM 'service-functions.tsv'
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM allowed) OR EXISTS (
   SELECT FROM allowed a LEFT JOIN pg_proc p ON p.oid=to_regprocedure(a.signature)
   WHERE p.oid IS NULL OR p.pronamespace<>'studio'::regnamespace OR p.prokind<>'f'
 ) THEN RAISE EXCEPTION 'Invalid grant inventory'; END IF;
END $$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA studio FROM PUBLIC;
GRANT USAGE ON SCHEMA studio TO service_role;
GRANT service_role TO estio_app;
SELECT format('GRANT EXECUTE ON FUNCTION %s TO service_role',p.oid::regprocedure)
FROM pg_proc p JOIN allowed ON p.oid=to_regprocedure(signature) \gexec
DO $$ BEGIN
 IF EXISTS (SELECT FROM allowed WHERE NOT has_function_privilege('estio_app',to_regprocedure(signature),'EXECUTE'))
 OR has_table_privilege('estio_app','public._prisma_migrations','UPDATE')
 THEN RAISE EXCEPTION 'Grant verification failed'; END IF;
END $$;
ROLLBACK;
SQL
  )
fi
psql -X -At -v ON_ERROR_STOP=1 > "$root/inventory.tsv" <<'SQL'
select format('select %L, count(*), md5(coalesce(string_agg(to_jsonb(t)::text,E''\n'' order by to_jsonb(t)::text),'''')) from %I.%I t;',schemaname||'.'||tablename,schemaname,tablename)
from pg_tables where schemaname in ('public','studio') order by schemaname,tablename \gexec
SQL
psql -X -At -v ON_ERROR_STOP=1 > "$root/invariants.json" <<'SQL'
do $$ begin
 if to_regclass('studio.studio_knowledge_erasure_installation') is not null then
   if not studio.studio_assert_knowledge_erasure_ready((select ledger_id from studio.studio_knowledge_erasure_installation)) then
     raise exception 'Missing Knowledge erasure replay proof';
   end if;
 end if;
 if exists(select 1 from pg_constraint where contype='f' and not convalidated and connamespace in ('public'::regnamespace,'studio'::regnamespace)) then raise exception 'Unvalidated application foreign key'; end if;
 if (studio.studio_readiness_snapshot()->>'schema')::integer <> 29 then raise exception 'Unexpected readiness schema'; end if;
 if exists(select 1 from studio.studio_location_members m join public."Location" l on l.id=m.location_id where m.location_app<>l."authRealm"::text) then raise exception 'Cross realm authority'; end if;
 if not exists(select 1 from public."_prisma_migrations" where migration_name='20261028100000_studio_schema' and finished_at is not null) then raise exception 'Missing merge ledger'; end if;
end $$;
select studio.studio_readiness_snapshot();
select jsonb_build_object('legacyMedia',count(*) filter(where legacy_key_prefix is not null),'mediaObjects',count(*)) from studio.studio_media_objects;
select jsonb_build_object('authorityRows',count(*)) from studio.studio_location_members;
select jsonb_build_object('unvalidatedForeignKeys',count(*)) from pg_constraint where contype='f' and not convalidated and connamespace in ('public'::regnamespace,'studio'::regnamespace);
select jsonb_build_object('migrations',count(*)) from public."_prisma_migrations" where finished_at is not null;
SQL
if [[ -n "$live_service" ]]; then
  "${journal[@]}" verify-inactive-restore "$live_service" ${watermark:+"$watermark"} > "$root/erasure-replay.json"
fi
printf 'Application restore passed. Private evidence and stopped disposable cluster: %s\n' "$root"
