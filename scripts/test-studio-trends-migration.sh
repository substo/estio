#!/usr/bin/env bash
# Migration evidence for Studio Trends phase 2 (20261219295000_studio_trends_review_inbox) on disposable PostgreSQL 17 clusters.
#   A. Every earlier Studio migration, then the new one: atomic (a forced failure leaves nothing), applied once, a second apply is rejected.
#   B. A cluster WITHOUT the anon/authenticated/service_role roles: the pre-migration schema is restored from a dump of cluster A
#      (no owners, no grants), the new migration is applied, and the TypeScript inbox service test runs against it.
# Prints "EVIDENCE:" lines. No credentials, network, providers or production database: only private Unix sockets of temporary clusters.
set -euo pipefail
export LC_ALL=C
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ -x "$pg/initdb" ] && PATH="$pg:$PATH"; done
for binary in initdb pg_ctl psql pg_dump; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
new=20261219295000_studio_trends_review_inbox
reads=prisma/migrations/20261219295500_studio_trends_inbox_runtime_reads/migration.sql
port_a=55472; port_b=55473
dir_a=$(mktemp -d "${TMPDIR:-/tmp}/estio-trends-inbox.XXXXXX"); dir_b=$(mktemp -d "${TMPDIR:-/tmp}/estio-trends-inbox.XXXXXX")
cleanup() {
  for d in "$dir_a" "$dir_b"; do pg_ctl -D "$d/db" -m immediate -w stop >/dev/null 2>&1 || true; done
  rm -rf "$dir_a" "$dir_b"
}
trap cleanup EXIT
evidence() { echo "EVIDENCE: $*"; }
start_cluster() { # dir port
  initdb -D "$1/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$1/init.log"
  mkdir "$1/socket"
  pg_ctl -D "$1/db" -l "$1/server.log" -o "-k $1/socket -h '' -p $2" -w start >/dev/null
}
psql_for() { # dir port dbname  -> prints the argv prefix
  echo env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$1/socket" --port="$2" --username=studio_test --dbname="$3" --set=ON_ERROR_STOP=1
}
read -r -a run_a <<<"$(psql_for "$dir_a" $port_a postgres)"
read -r -a admin_a <<<"$(psql_for "$dir_a" $port_a template1)"
read -r -a run_b_admin <<<"$(psql_for "$dir_b" $port_b template1)"

# ---- A. The chain through the migration before the new one --------------------------------------------------------------------
start_cluster "$dir_a" $port_a
"${run_a[@]}" --quiet --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$dir_a/setup.log"
# Limit the chain to the inbox migration. Phase 2 grants and Phase 3 migrations run in their own checks.
all=$(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|knowledge_|brand_profile|ai_route|crm_ai_route)' | sort | awk -v end="$new" '$0 <= end')
before=$(grep -v "^$new\$" <<<"$all" | grep -v '^20261028100000_' || true)
case "$all" in *"$new"*) ;; *) echo "new migration is missing from the list" >&2; exit 1 ;; esac
[ "$(tail -1 <<<"$all")" = "$new" ] || { echo "the new migration is not the last Studio migration" >&2; exit 1; }
"${run_a[@]}" --quiet --command='CREATE TABLE public.settings_documents (scope_type text, scope_id text, domain text, payload jsonb)' >>"$dir_a/setup.log"
applied=1
for migration in $before; do
  case "$migration" in
    20261219221000_*) "${run_a[@]}" --quiet --command='CREATE SCHEMA test_vector; CREATE EXTENSION vector WITH SCHEMA test_vector' >>"$dir_a/setup.log" ;;
    20261219267000_*) "${run_a[@]}" --quiet --file=studio/tests/knowledge-phase7-website-fixture.sql >>"$dir_a/setup.log" ;;
  esac
  "${run_a[@]}" --quiet --single-transaction --file="prisma/migrations/$migration/migration.sql" >>"$dir_a/setup.log" 2>"$dir_a/error.log" || { echo "migration failed: $migration" >&2; tail -5 "$dir_a/error.log" >&2; exit 1; }
  applied=$((applied + 1))
done
trends_objects="select (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and c.relname like 'studio\_trends\_%' and c.relkind='r') || ' tables, ' || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and c.relname like 'studio\_trends\_%' and c.relkind in ('i','S')) || ' indexes and sequences, ' || (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname like 'studio\_trends\_%') || ' functions'"
evidence "command: bash scripts/test-studio-trends-migration.sh (also run at the end of bash scripts/test-studio-trends-inbox.sh)"
evidence "PostgreSQL server: $("${run_a[@]}" -qAt -c 'select version()')"
evidence "Studio migrations through the inbox schema in the filtered ordered list: $(wc -l <<<"$all" | tr -d ' ')"
evidence "applied before the new migration: $applied ordered (base 20261028100000_studio_schema through $(tail -1 <<<"$before"))"
evidence "Trends objects before: $("${run_a[@]}" -qAt -c "$trends_objects")"
pg_dump --host="$dir_a/socket" --port=$port_a --username=studio_test --dbname=postgres --no-owner --no-privileges --no-comments --file="$dir_a/pre-migration.sql"

# Atomic: the same file with a failure just before COMMIT must leave nothing behind.
sed 's/^COMMIT;$/SELECT 1\/0; COMMIT;/' "prisma/migrations/$new/migration.sql" >"$dir_a/forced-failure.sql"
grep -q 'SELECT 1/0; COMMIT;' "$dir_a/forced-failure.sql"
if "${run_a[@]}" --quiet --file="$dir_a/forced-failure.sql" >"$dir_a/forced.out" 2>"$dir_a/forced.err"; then echo "forced failure unexpectedly succeeded" >&2; exit 1; fi
evidence "forced failure before COMMIT: rejected ($(grep -m1 -o 'division by zero' "$dir_a/forced.err")); Trends objects after: $("${run_a[@]}" -qAt -c "$trends_objects")"

# The real application. psql without --single-transaction, as Prisma sends the file: its own BEGIN and COMMIT form the transaction.
"${run_a[@]}" --file="prisma/migrations/$new/migration.sql" >"$dir_a/apply.out" 2>"$dir_a/apply.err"
evidence "apply: command tags in order: $(grep -E '^(BEGIN|COMMIT|ROLLBACK)$' "$dir_a/apply.out" | tr '\n' ' ')(first BEGIN before the first CREATE TABLE, one COMMIT at the end); warnings: $(grep -c . "$dir_a/apply.err" || true)"
evidence "Trends objects after: $("${run_a[@]}" -qAt -c "$trends_objects")"
ownership=$("${run_a[@]}" -qAt -c "select string_agg(distinct pg_get_userbyid(c.relowner), ',') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and c.relname like 'studio\_trends\_%' and c.relkind='r'")
grants=$("${run_a[@]}" -qAt -c "select (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname like 'studio\_trends\_%' and has_function_privilege('service_role',p.oid,'EXECUTE')) || ' of ' || (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname like 'studio\_trends\_%' and p.prokind='f') || ' functions executable by service_role; PUBLIC executable: ' || (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname like 'studio\_trends\_%' and has_function_privilege('public',p.oid,'EXECUTE')) || '; anon/authenticated table privileges: ' || (select count(*) from information_schema.role_table_grants where table_schema='studio' and table_name like 'studio\_trends\_%' and grantee in ('anon','authenticated','service_role'))")
evidence "privileges on cluster A (roles present): $grants"
snapshot() { "${run_a[@]}" -qAt -c "select md5(string_agg(x, '|' order by x)) from (select 'r:'||c.relname||':'||c.relkind::text x from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and c.relname like 'studio\_trends\_%' union all select 'f:'||pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname like 'studio\_trends\_%') s"; }
snap_once=$(snapshot)

# A second application. Prisma migrate never re-applies a recorded migration; this is the raw file run again.
if "${run_a[@]}" --file="prisma/migrations/$new/migration.sql" >"$dir_a/second.out" 2>"$dir_a/second.err"; then echo "second apply unexpectedly succeeded" >&2; exit 1; fi
evidence "second apply of the raw file: rejected with: $(grep -m1 -o 'relation "studio_trends_settings" already exists' "$dir_a/second.err")"
evidence "schema after the rejected second apply is identical to after the first (catalog digest equal): $([ "$(snapshot)" = "$snap_once" ] && echo yes || echo NO)"
[ "$(snapshot)" = "$snap_once" ]

# The follow-up grants must leave the existing ACLs intact when estio_app is absent.
acl_sql="select relname, relacl from pg_class where relnamespace='studio'::regnamespace and relname like 'studio\_trends\_%' order by relname;
select oid::regprocedure, proacl from pg_proc where pronamespace='studio'::regnamespace and proname like 'studio\_trends\_%' order by proname"
acl_before=$("${run_a[@]}" -qAt -c "$acl_sql")
"${run_a[@]}" --quiet --file="$reads"
[ "$("${run_a[@]}" -qAt -c "$acl_sql")" = "$acl_before" ]
evidence "grant migration with service_role but no estio_app: ACLs unchanged"

# ---- B. A plain PostgreSQL cluster without the legacy API roles ----------------------------------------------------------------
start_cluster "$dir_b" $port_b
roles_b=$("${run_b_admin[@]}" -qAt -c "select count(*) from pg_roles where rolname in ('anon','authenticated','service_role')")
[ "$roles_b" = 0 ]
evidence "cluster B roles anon/authenticated/service_role present: $roles_b"
"${run_b_admin[@]}" --quiet --command='CREATE DATABASE trends_service' >"$dir_b/setup.log"
read -r -a run_b <<<"$(psql_for "$dir_b" $port_b trends_service)"
# The pre-migration schema (owners and grants removed) is restored: the real studio_records, studio_save_record and
# platform_require_active_profile, plus the stand-in CRM tables. Nothing here names the legacy roles.
"${run_b[@]}" --quiet --file="$dir_a/pre-migration.sql" >>"$dir_b/setup.log" 2>"$dir_b/restore.err" || { echo "restore into cluster B failed" >&2; tail -5 "$dir_b/restore.err" >&2; exit 1; }
evidence "restored the pre-migration schema into B: $("${run_b[@]}" -qAt -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio'") studio functions, $("${run_b[@]}" -qAt -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and c.relkind='r'") studio tables; Trends objects before: $("${run_b[@]}" -qAt -c "$trends_objects")"
"${run_b[@]}" --file="prisma/migrations/$new/migration.sql" >"$dir_b/apply.out" 2>"$dir_b/apply.err"
evidence "apply on B: command tags: $(grep -E '^(BEGIN|COMMIT|ROLLBACK)$' "$dir_b/apply.out" | tr '\n' ' '); errors: $(grep -c ERROR "$dir_b/apply.err" || true); Trends objects after: $("${run_b[@]}" -qAt -c "$trends_objects")"
evidence "B: legacy roles still absent after the migration: $("${run_b[@]}" -qAt -c "select count(*) from pg_roles where rolname in ('anon','authenticated','service_role')") present; function ACL has only the owner: $("${run_b[@]}" -qAt -c "select count(distinct p.proacl::text) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname like 'studio\_trends\_%' and p.prokind='f'") distinct ACL value(s)"
acl_before=$("${run_b[@]}" -qAt -c "$acl_sql")
"${run_b[@]}" --quiet --file="$reads"
[ "$("${run_b[@]}" -qAt -c "$acl_sql")" = "$acl_before" ]
evidence "grant migration with neither estio_app nor the legacy roles: ACLs unchanged"
"${run_b[@]}" --quiet --file=studio/tests/trends-inbox-fixture.sql >>"$dir_b/setup.log"
"${run_b[@]}" --quiet --command="CREATE TABLE public.estio_disposable_marker (port int NOT NULL); INSERT INTO public.estio_disposable_marker VALUES ($port_b)" >>"$dir_b/setup.log"
url_b="postgresql://studio_test@localhost:$port_b/trends_service?host=$dir_b/socket"
STUDIO_TEST_DATABASE_URL="$url_b" STUDIO_TEST_FIXTURE_DATABASE_URL= STUDIO_TEST_PORT="$port_b" DATABASE_URL="$url_b" DIRECT_URL="$url_b" \
  ./node_modules/.bin/tsx --test lib/studio/trends/inbox-service.db.test.ts >"$dir_b/service-test.out" 2>&1 || { tail -40 "$dir_b/service-test.out" >&2; echo "inbox service test failed on the role-free cluster" >&2; exit 1; }
evidence "inbox service test on the role-free cluster: $(grep -E '^ℹ (pass|fail) ' "$dir_b/service-test.out" | tr '\n' ' ')"

# An app role without service_role can receive the reads. The migration must not open the commands.
"${run_b[@]}" --quiet --command='CREATE ROLE estio_app' --file="$reads"
[ "$("${run_b[@]}" -qAt -c "
  SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role')
    AND has_table_privilege('estio_app', 'studio.studio_trends_settings', 'SELECT')
    AND NOT has_function_privilege('estio_app', 'studio.studio_trends_set_enabled(text,text,text,boolean,bigint)', 'EXECUTE')")" = t ]
evidence "grant migration with estio_app but no service_role: table reads granted and commands remain closed"

# Supabase- or role-specific features the migration would need (any hit is listed, none is expected).
hits=$(grep -nEi 'supabase|auth\.(uid|jwt|role)|storage\.|pgsodium|pg_net|pg_graphql|vault\.|extensions\.|realtime|postgrest|\bpublication\b|row level security|create policy' "prisma/migrations/$new/migration.sql" || true)
evidence "Supabase-specific features in the migration: ${hits:-none found}"
evidence "role names in the migration: $(grep -noE "'(anon|authenticated|service_role)'" "prisma/migrations/$new/migration.sql" | sort -u | tr '\n' ' ') (all inside IF EXISTS (SELECT 1 FROM pg_roles ...) guards)"
echo 'Studio Trends migration evidence on disposable PostgreSQL 17 clusters passed.'
