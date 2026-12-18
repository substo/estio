#!/usr/bin/env bash
# One-time maintenance operation. Only creates a new database on the local 17/main cluster.
set -euo pipefail
umask 077
db=${1:?new database}
archive=${2:?private archive}
case "$db" in estio|estio_rehearsal|estio_drill) ;; *) exit 2;; esac
[[ $EUID = 0 && "$archive" = /root/.config/estio/postgres/* && ! -L "$archive" ]]
export PATH=/usr/lib/postgresql/17/bin:/usr/sbin:/usr/bin:/bin
cd "$archive"
sha256sum --check SHA256SUMS
grep -q '  erasure-watermark.json$' SHA256SUMS
node -e 'if(require("./erasure-watermark.json").inactive!==true)process.exit(1)'
for schema in public studio; do grep -q " TABLE DATA $schema " database.toc; done
! grep -q ' TABLE DATA studio studio_knowledge_erasure_ready ' database.toc || exit 1
admin=(runuser -u postgres -- env -i PATH="$PATH" PGHOST=/var/run/postgresql PGPORT=5432)
"${admin[@]}" createdb -T template0 --locale=en_US.UTF-8 -O estio_owner "$db"
sql=("${admin[@]}" psql -Xq -v ON_ERROR_STOP=1 -d "$db")
"${sql[@]}" <<'SQL'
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
"${sql[@]}" <<'SQL'
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA studio FROM PUBLIC;
GRANT USAGE ON SCHEMA studio TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO estio_app;
REVOKE INSERT, UPDATE, DELETE ON public._prisma_migrations FROM estio_app;
GRANT SELECT, USAGE ON ALL SEQUENCES IN SCHEMA public TO estio_app;
ALTER DEFAULT PRIVILEGES FOR ROLE estio_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO estio_app;
ALTER DEFAULT PRIVILEGES FOR ROLE estio_owner IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO estio_app;
GRANT SELECT ON ALL TABLES IN SCHEMA studio TO estio_app;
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
"${sql[@]}" -v db="$db" -f /root/.config/estio/postgres/runtime-grants.sql
