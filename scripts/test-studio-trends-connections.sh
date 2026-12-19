#!/usr/bin/env bash
# Studio Trends phase 3 (T1): per-account Meta and TikTok connections and Location sharing, on disposable PostgreSQL 17 clusters.
#   A. Every Studio migration in the real order, through 20261219296000_studio_trends_connections: atomic apply (a forced failure leaves
#      nothing), applied once, a second apply rejected, then the SQL assertions and the TypeScript connection test on a copy of the database.
#   B. A cluster WITHOUT the anon/authenticated/service_role roles: the pre-migration schema is restored from a dump of cluster A,
#      the migration is applied, the same SQL assertions and the TypeScript test run again.
# No credentials, network, providers or production database: only private Unix sockets of temporary clusters.
# Prints "EVIDENCE:" lines. Later phase 3 migrations (monitoring) are intentionally not applied here: T2's script owns them.
set -euo pipefail
export LC_ALL=C LANG=C
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ -x "$pg/initdb" ] && PATH="$pg:$PATH"; done
for binary in initdb pg_ctl psql pg_dump; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
new=20261219296000_studio_trends_connections
port_a=55481; port_b=55482
dir_a=$(mktemp -d "${TMPDIR:-/tmp}/estio-trends-connections.XXXXXX"); dir_b=$(mktemp -d "${TMPDIR:-/tmp}/estio-trends-connections.XXXXXX")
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
psql_for() { echo env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$1/socket" --port="$2" --username=studio_test --dbname="$3" --set=ON_ERROR_STOP=1; }
read -r -a run_a <<<"$(psql_for "$dir_a" $port_a postgres)"
read -r -a admin_a <<<"$(psql_for "$dir_a" $port_a template1)"
read -r -a admin_b <<<"$(psql_for "$dir_b" $port_b template1)"

# ---- A. The chain through the migration before the new one --------------------------------------------------------------------
start_cluster "$dir_a" $port_a
"${run_a[@]}" --quiet --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$dir_a/setup.log"
all=$(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|knowledge_|brand_profile|ai_route|crm_ai_route)' | sort)
case "$all" in *"$new"*) ;; *) echo "the connections migration is missing from the migration list" >&2; exit 1 ;; esac
# Everything before the new migration, in the real order (the base schema is applied above). Later migrations are not applied.
before=$(grep -v '^20261028100000_' <<<"$all" | awk -v n="$new" '$0 < n')
case "$before" in *20261219295000_studio_trends_review_inbox*) ;; *) echo "the phase 2 inbox migration must come before the connections migration" >&2; exit 1 ;; esac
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
objects="select (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and (c.relname like 'platform\_trends\_%' or c.relname like 'studio\_trends\_connection%') and c.relkind='r') || ' tables, ' || (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and (p.proname like 'platform\_trends\_%' or p.proname like 'studio\_trends\_%connection%' or p.proname in ('studio_trends_valid_cipher','studio_trends_profile_deleted'))) || ' functions, ' || (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and t.tgname like '%trends%' and not t.tgisinternal and c.relname in ('platform_google_youtube_connections','platform_profile_deletions','platform_trends_connections','platform_trends_oauth_states')) || ' triggers'"
evidence "command: bash scripts/test-studio-trends-connections.sh"
evidence "PostgreSQL server: $("${run_a[@]}" -qAt -c 'select version()'); locale LC_ALL=C LANG=C, initdb --no-locale"
evidence "Studio migrations in the filtered ordered list: $(wc -l <<<"$all" | tr -d ' '); applied before the new migration: $applied ordered (base 20261028100000_studio_schema through $(tail -1 <<<"$before"))"
evidence "connection objects before: $("${run_a[@]}" -qAt -c "$objects")"
"${run_a[@]}" --quiet --file=studio/tests/trends-inbox-fixture.sql >>"$dir_a/setup.log"
pg_dump --host="$dir_a/socket" --port=$port_a --username=studio_test --dbname=postgres --no-owner --no-privileges --no-comments --file="$dir_a/pre-migration.sql"

# Atomic: the same file with a failure just before COMMIT must leave nothing behind.
sed 's/^COMMIT;$/SELECT 1\/0; COMMIT;/' "prisma/migrations/$new/migration.sql" >"$dir_a/forced-failure.sql"
grep -q 'SELECT 1/0; COMMIT;' "$dir_a/forced-failure.sql"
if "${run_a[@]}" --quiet --file="$dir_a/forced-failure.sql" >"$dir_a/forced.out" 2>"$dir_a/forced.err"; then echo "forced failure unexpectedly succeeded" >&2; exit 1; fi
evidence "forced failure before COMMIT: rejected ($(grep -m1 -o 'division by zero' "$dir_a/forced.err")); connection objects after: $("${run_a[@]}" -qAt -c "$objects")"
[ "$("${run_a[@]}" -qAt -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and c.relname='platform_trends_connections'")" = 0 ]

# The real application: psql without --single-transaction, as Prisma sends the file (its own BEGIN and COMMIT form the transaction).
"${run_a[@]}" --file="prisma/migrations/$new/migration.sql" >"$dir_a/apply.out" 2>"$dir_a/apply.err"
evidence "apply: command tags in order: $(grep -E '^(BEGIN|COMMIT|ROLLBACK)$' "$dir_a/apply.out" | tr '\n' ' ')(one BEGIN before the first CREATE TABLE, one COMMIT at the end); warnings: $(grep -c . "$dir_a/apply.err" || true)"
evidence "connection objects after: $("${run_a[@]}" -qAt -c "$objects")"
snapshot() { "${run_a[@]}" -qAt -c "select md5(string_agg(x, '|' order by x)) from (select 'r:'||c.relname||':'||c.relkind::text x from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='studio' and (c.relname like 'platform\_trends\_%' or c.relname like 'studio\_trends\_connection%') union all select 'f:'||pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and (p.proname like 'platform\_trends\_%' or p.proname like 'studio\_trends\_%connection%')) s"; }
snap_once=$(snapshot)
if "${run_a[@]}" --file="prisma/migrations/$new/migration.sql" >"$dir_a/second.out" 2>"$dir_a/second.err"; then echo "second apply unexpectedly succeeded" >&2; exit 1; fi
evidence "second apply of the raw file: rejected with: $(grep -m1 -o 'relation "platform_trends_connections" already exists' "$dir_a/second.err")"
[ "$(snapshot)" = "$snap_once" ]
evidence "schema after the rejected second apply is identical to after the first (catalog digest equal): yes"
evidence "privileges on cluster A (roles present): $("${run_a[@]}" -qAt -c "select (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and (p.proname like 'platform\_trends\_%' or p.proname like 'studio\_trends\_%connection%') and has_function_privilege('service_role',p.oid,'EXECUTE')) || ' functions executable by service_role; PUBLIC executable: ' || (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and (p.proname like 'platform\_trends\_%' or p.proname like 'studio\_trends\_%connection%') and has_function_privilege('public',p.oid,'EXECUTE')) || '; legacy-role table privileges: ' || (select count(*) from information_schema.role_table_grants where table_schema='studio' and table_name in ('platform_trends_connections','platform_trends_oauth_states','studio_trends_connection_shares') and grantee in ('anon','authenticated','service_role'))")"

# A marker proves to the TypeScript test that it is connected to this disposable cluster; it gets its own copy of the migrated database
# (taken before the SQL assertions run), so neither suite sees the other's rows.
"${run_a[@]}" --quiet --command="CREATE TABLE public.estio_disposable_marker (port int NOT NULL); INSERT INTO public.estio_disposable_marker VALUES ($port_a)" >>"$dir_a/setup.log"
"${admin_a[@]}" --quiet --command='CREATE DATABASE trends_service TEMPLATE postgres' >>"$dir_a/setup.log"
"${run_a[@]}" --file=studio/tests/trends-connections-assertions.sql >"$dir_a/assertions.out"
evidence "SQL assertions on cluster A (roles present): $(grep -c . "$dir_a/assertions.out") output lines; $(tail -n 3 "$dir_a/assertions.out" | grep -o 'Studio Trends connections SQL assertions passed')"
url_a="postgresql://studio_test@localhost:$port_a/trends_service?host=$dir_a/socket"
STUDIO_TEST_DATABASE_URL="$url_a" STUDIO_TEST_PORT="$port_a" DATABASE_URL="$url_a" DIRECT_URL="$url_a" \
  npx tsx --test lib/studio/trends/connections/connections.db.test.ts >"$dir_a/service-test.out" 2>&1 || { tail -60 "$dir_a/service-test.out" >&2; echo "connections TypeScript test failed on cluster A" >&2; exit 1; }
evidence "connections TypeScript DB test on cluster A: $(grep -E '^ℹ (pass|fail|skipped) ' "$dir_a/service-test.out" | tr '\n' ' ')"

# ---- B. A plain PostgreSQL cluster without the legacy API roles ----------------------------------------------------------------
start_cluster "$dir_b" $port_b
roles_b=$("${admin_b[@]}" -qAt -c "select count(*) from pg_roles where rolname in ('anon','authenticated','service_role')")
[ "$roles_b" = 0 ]
evidence "cluster B roles anon/authenticated/service_role present: $roles_b"
"${admin_b[@]}" --quiet --command='CREATE DATABASE trends_service' >"$dir_b/setup.log"
read -r -a run_b <<<"$(psql_for "$dir_b" $port_b trends_service)"
"${run_b[@]}" --quiet --file="$dir_a/pre-migration.sql" >>"$dir_b/setup.log" 2>"$dir_b/restore.err" || { echo "restore into cluster B failed" >&2; tail -5 "$dir_b/restore.err" >&2; exit 1; }
"${run_b[@]}" --file="prisma/migrations/$new/migration.sql" >"$dir_b/apply.out" 2>"$dir_b/apply.err"
evidence "apply on B: command tags: $(grep -E '^(BEGIN|COMMIT|ROLLBACK)$' "$dir_b/apply.out" | tr '\n' ' '); errors: $(grep -c ERROR "$dir_b/apply.err" || true); connection objects after: $("${run_b[@]}" -qAt -c "$objects")"
evidence "B: legacy roles still absent after the migration: $("${run_b[@]}" -qAt -c "select count(*) from pg_roles where rolname in ('anon','authenticated','service_role')") present; distinct function ACL values (owner only): $("${run_b[@]}" -qAt -c "select count(distinct p.proacl::text) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and (p.proname like 'platform\_trends\_%' or p.proname like 'studio\_trends\_%connection%') and p.prokind='f'")"
"${run_b[@]}" --quiet --command="CREATE TABLE public.estio_disposable_marker (port int NOT NULL); INSERT INTO public.estio_disposable_marker VALUES ($port_b)" >>"$dir_b/setup.log"
# The assertions get their own copy of the database, so neither suite sees the other's rows (as on cluster A).
"${admin_b[@]}" --quiet --command='CREATE DATABASE trends_assert TEMPLATE trends_service' >>"$dir_b/setup.log"
url_b="postgresql://studio_test@localhost:$port_b/trends_service?host=$dir_b/socket"
STUDIO_TEST_DATABASE_URL="$url_b" STUDIO_TEST_PORT="$port_b" DATABASE_URL="$url_b" DIRECT_URL="$url_b" \
  npx tsx --test lib/studio/trends/connections/connections.db.test.ts >"$dir_b/service-test.out" 2>&1 || { tail -60 "$dir_b/service-test.out" >&2; echo "connections TypeScript test failed on the role-free cluster" >&2; exit 1; }
evidence "connections TypeScript DB test on the role-free cluster: $(grep -E '^ℹ (pass|fail|skipped) ' "$dir_b/service-test.out" | tr '\n' ' ')"
read -r -a assert_b <<<"$(psql_for "$dir_b" $port_b trends_assert)"
"${assert_b[@]}" --file=studio/tests/trends-connections-assertions.sql >"$dir_b/assertions.out" 2>&1 || { tail -20 "$dir_b/assertions.out" >&2; echo "SQL assertions failed on the role-free cluster" >&2; exit 1; }
evidence "SQL assertions on the role-free cluster: $(grep -o 'Studio Trends connections SQL assertions passed' "$dir_b/assertions.out")"

hits=$(grep -nEi 'supabase|auth\.(uid|jwt|role)|storage\.|pgsodium|pg_net|pg_graphql|vault\.|extensions\.|realtime|postgrest|\bpublication\b|row level security|create policy' "prisma/migrations/$new/migration.sql" || true)
evidence "Supabase-specific features in the migration: ${hits:-none found}"
evidence "role names in the migration: $(grep -noE "'(anon|authenticated|service_role)'" "prisma/migrations/$new/migration.sql" | sort -u | tr '\n' ' ') (all inside IF EXISTS (SELECT 1 FROM pg_roles ...) guards)"
echo 'Studio Trends connections disposable PostgreSQL 17 tests passed.'
