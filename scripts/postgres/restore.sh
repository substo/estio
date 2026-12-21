#!/usr/bin/env bash
# Restore to a new database only. Drills always use a private, disposable cluster.
set -euo pipefail
umask 077
[[ $EUID = 0 && $# = 2 ]]
export PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/sbin:/usr/bin:/bin
script_dir=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
db=$1
archive=$2
case "$db" in
  estio|estio_rehearsal)
    [[ "$archive" = /root/.config/estio/postgres/* && ! -L "$archive" ]]
    admin=(runuser -u postgres -- env -i PATH="$PATH" PGHOST=/var/run/postgresql PGPORT=5432)
    ;;
  estio_drill)
    [[ "$archive" = /var/lib/estio-postgres-backup/work/unified && ! -L "$archive" ]]
    ;;
  *) exit 2;;
esac
cd "$archive"
sha256sum --check SHA256SUMS
grep -q '  erasure-watermark.json$' SHA256SUMS
node -e 'if(require("./erasure-watermark.json").inactive!==true)process.exit(1)'
for schema in public studio; do grep -q " TABLE DATA $schema " database.toc; done
! grep -q ' TABLE DATA studio studio_knowledge_erasure_ready ' database.toc || exit 1
if [[ "$db" = estio_drill ]]; then
    # The unprivileged cluster has no listener and uses a fresh, private socket.
    # Refuse the run if the production volume would lose its 8 GiB reserve.
    size=$(PGSERVICEFILE=/root/.config/estio/postgres/services psql -XwqAt "service=estio_estio_owner" -c 'SELECT pg_database_size(current_database())')
    space=$(df -B1 --output=avail /var/lib/postgresql | tail -1)
    [[ $size =~ ^[0-9]+$ ]]
    (( space > 8589934592 + 3*size + 134217728 ))
    scratch=$(mktemp -d /var/lib/postgresql/estio-drill.XXXXXXXX)
    chown postgres:postgres "$scratch"
    pg=(runuser -u postgres -- env -i PATH="$PATH" LC_ALL=C)
    cleanup_drill() {
        if [[ -e "$scratch/data/postmaster.pid" ]]; then
            "${pg[@]}" pg_ctl -D "$scratch/data" -m fast -w stop >/dev/null || return 1
        fi
        rm -rf -- "$scratch"
    }
    trap cleanup_drill EXIT
    trap 'exit 143' TERM
    trap 'exit 130' INT
    cd /
    "${pg[@]}" initdb -D "$scratch/data" --locale=en_US.UTF-8 --encoding=UTF8 --auth-local=trust --auth-host=reject >/dev/null
    "${pg[@]}" pg_ctl -D "$scratch/data" -o "-k $scratch -h '' -p 55443 -c shared_buffers=32MB -c max_connections=12 -c max_wal_size=256MB" -l "$scratch/pg.log" -w start >/dev/null
    admin=(env -i PATH="$PATH" PGHOST="$scratch" PGPORT=55443 PGUSER=postgres)
    "${admin[@]}" psql -Xwq -v ON_ERROR_STOP=1 -d postgres <<'SQL'
DO $$ BEGIN
 IF inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>'' THEN RAISE EXCEPTION 'Unsafe drill cluster'; END IF;
END $$;
CREATE ROLE estio_owner;
CREATE ROLE estio_app;
CREATE ROLE estio_backup;
CREATE ROLE service_role;
GRANT service_role TO estio_app;
SQL
    cd "$archive"
fi
"${admin[@]}" createdb -T template0 --locale=en_US.UTF-8 -O estio_owner "$db"
sql=("${admin[@]}" psql -Xq -v ON_ERROR_STOP=1 -d "$db")
"${sql[@]}" <<'SQL'
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC',current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA studio AUTHORIZATION estio_owner;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION vector WITH SCHEMA public;
CREATE EXTENSION pg_trgm WITH SCHEMA public;
CREATE EXTENSION pg_stat_statements WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO estio_owner,estio_app;
GRANT EXECUTE ON FUNCTION pg_control_system() TO estio_owner;
GRANT SET ON PARAMETER "pg_trgm.similarity_threshold" TO estio_owner;
SQL
"${admin[@]}" pg_restore --single-transaction --exit-on-error --no-owner --no-acl --schema=public --schema=studio --role=estio_owner --dbname="$db" < database.dump
source "$script_dir/dearbuild-restore.sh"
restore_dearbuild "$archive" "$db" estio_owner "${admin[@]}"
"${sql[@]}" <<'SQL'
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA studio FROM PUBLIC;
GRANT USAGE ON SCHEMA studio TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO estio_app;
REVOKE INSERT, UPDATE, DELETE ON public._prisma_migrations FROM estio_app;
-- The normal web login must not obtain approval permits through blanket grants.
SELECT format('REVOKE ALL ON %s FROM estio_app',oid::regclass) FROM pg_class
 WHERE relnamespace='public'::regnamespace AND relname IN ('BuildGuidancePermit','BuildReviewGuidanceReview') \gexec
SELECT format('REVOKE INSERT, UPDATE, DELETE ON %s FROM estio_app',oid::regclass) FROM pg_class
 WHERE relnamespace='public'::regnamespace AND relname='BuildReviewGuidanceConsent' \gexec
GRANT SELECT, USAGE ON ALL SEQUENCES IN SCHEMA public TO estio_app;
ALTER DEFAULT PRIVILEGES FOR ROLE estio_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO estio_app;
ALTER DEFAULT PRIVILEGES FOR ROLE estio_owner IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO estio_app;
GRANT SELECT ON ALL TABLES IN SCHEMA studio TO estio_app;
-- A Hetzner archive already contains the policies created on the first transfer.
-- Replace only our own policies inside this newly created database.
SELECT format('DROP POLICY %I ON %s',polname,polrelid::regclass)
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid
 WHERE c.relnamespace='studio'::regnamespace
 AND polname IN ('estio_server_read','estio_notice_delivery','estio_lock_only') \gexec
SELECT format('CREATE POLICY estio_server_read ON %s FOR SELECT TO estio_app USING (true)',oid::regclass)
 FROM pg_class WHERE relnamespace='studio'::regnamespace AND relkind='r' AND relrowsecurity \gexec
SQL
# Restore only grants on functions which the original service role could execute.
{
  echo 'BEGIN; CREATE TEMP TABLE allowed(signature text PRIMARY KEY); COPY allowed FROM STDIN;'
  cat service-functions.tsv
  cat <<'SQL'
\.
DO $$ BEGIN
 IF (SELECT count(*) FROM allowed)<1 OR EXISTS (SELECT FROM allowed WHERE to_regprocedure(signature) IS NULL)
 THEN RAISE EXCEPTION 'Unresolved service function'; END IF;
END $$;
SELECT format('GRANT EXECUTE ON FUNCTION %s TO service_role',p.oid::regprocedure)
FROM pg_proc p JOIN allowed ON p.oid=to_regprocedure(signature)
WHERE pronamespace='studio'::regnamespace \gexec
COMMIT;
ANALYZE;
SQL
} | "${sql[@]}"
# Pipe the reviewed files so the system postgres user need not traverse /root.
{
  sed '/^\\ir dispatch-grants.sql$/d' "$script_dir/runtime-grants.sql"
  cat "$script_dir/dispatch-grants.sql"
} | "${sql[@]}" -v db="$db"
if [[ "$db" = estio_drill ]]; then
    verify_primary() {
        "${admin[@]}" PGDATABASE="$db" PGSERVICEFILE=/root/.config/estio/postgres/services \
          node --import tsx "$script_dir/../knowledge-erasure-journal.ts" verify-inactive-restore estio_estio_owner "$archive/erasure-watermark.json"
    }
    cd "$script_dir/../.."
    verify_primary
    "${sql[@]}" < "$script_dir/verify-dispatch.sql"
    "${sql[@]}" -At < "$script_dir/inventory.sql" > "$archive/drill.inventory"
    expected=$(awk '$4=="TABLE" && ($5=="studio" || $5=="public") {n++} END {print n+0}' "$archive/database.toc")
    test "$expected" -gt 0
    test "$(grep -c '^table:' "$archive/drill.inventory")" -eq "$expected"
    "${sql[@]}" -At <<'SQL' > "$archive/drill.json"
SELECT json_build_object('at',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'tables',(SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','studio')),
  'migrations',(SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL),
  'media',(SELECT count(*) FROM studio.studio_media_objects));
SQL
    verify_primary
    cleanup_drill
    trap - EXIT
    mv -fT "$archive/drill.json" /var/lib/estio-postgres-backup/last-drill.json
fi
