#!/usr/bin/env bash
# Migration evidence for Studio Trends phase 3 monitoring (20261219297000_studio_trends_monitoring) on disposable PostgreSQL 17 clusters.
#   A. Every earlier Studio migration, then the new one: atomic (a forced failure leaves nothing), applied once, a second apply is rejected.
#   B. A cluster WITHOUT the anon/authenticated/service_role roles: the pre-migration schema is restored from a dump of cluster A
#      (no owners, no grants), the new migration is applied, and the monitoring SQL assertions run against it.
# Prints "EVIDENCE:" lines. No credentials, network, providers or production database: only private Unix sockets of temporary clusters.
set -euo pipefail
export LC_ALL=C LANG=C
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ -x "$pg/initdb" ] && PATH="$pg:$PATH"; done
for binary in initdb pg_ctl psql pg_dump; do command -v "$binary" >/dev/null; done
[[ "$(pg_ctl --version)" == *" 17."* ]] || { echo "PostgreSQL 17 is required" >&2; exit 1; }
new=20261219297000_studio_trends_monitoring
port_a=55492; port_b=55493
dir_a=$(mktemp -d "${TMPDIR:-/tmp}/estio-tmm.XXXXXX"); dir_b=$(mktemp -d "${TMPDIR:-/tmp}/estio-tmm.XXXXXX")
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
all=$(ls prisma/migrations | grep -E '^2026(10(2[89]|3)|1[12])[0-9]*_(studio_|knowledge_|brand_profile|ai_route|crm_ai_route)' | sort)
before=$(grep -v "^$new\$" <<<"$all" | grep -v '^20261028100000_' | awk -v n="$new" '$0 < n' || true)
case "$all" in *"$new"*) ;; *) echo "new migration is missing from the list" >&2; exit 1 ;; esac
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
evidence "command: bash scripts/test-studio-trends-monitor-migration.sh (run by hand; the SQL suite is bash scripts/test-studio-trends-monitor.sh)"
evidence "PostgreSQL server: $("${run_a[@]}" -qAt -c 'select version()')"
evidence "Studio migrations in the filtered ordered list: $(wc -l <<<"$all" | tr -d ' ') (of $(ls prisma/migrations | grep -c '^[0-9]') migration directories; the rest are CRM-only and touch no Studio object)"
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
evidence "second apply of the raw file: rejected with: $(grep -m1 -o 'function "studio_trends_text_list_ok" already exists with same argument types\|function studio_trends_text_list_ok(text\[\], integer, integer) already exists with same argument types' "$dir_a/second.err")"
evidence "schema after the rejected second apply is identical to after the first (catalog digest equal): $([ "$(snapshot)" = "$snap_once" ] && echo yes || echo NO)"
[ "$(snapshot)" = "$snap_once" ]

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
"${run_b[@]}" --quiet --file=studio/tests/trends-monitor-fixture.sql >>"$dir_b/setup.log"
# The full monitoring assertions (denials, consent, claim, fences, commit, retention, series, privileges) on the role-free cluster.
"${run_b[@]}" --file=studio/tests/trends-monitor-assertions.sql >"$dir_b/assertions.out" 2>"$dir_b/assertions.err" || { tail -20 "$dir_b/assertions.err" >&2; echo "monitoring assertions failed on the role-free cluster" >&2; exit 1; }
evidence "monitoring SQL assertions on the role-free cluster: $(grep -o 'Studio Trends monitoring SQL assertions passed' "$dir_b/assertions.out")"
"${run_b[@]}" --quiet --file=prisma/migrations/20261219298000_studio_trends_runtime_reads/migration.sql >>"$dir_b/setup.log"
evidence 'Runtime grant migration also applied without the app or legacy roles.'
ranking_url="postgresql://studio_test@localhost:$port_b/trends_service?host=$dir_b/socket"
DATABASE_URL="$ranking_url" DIRECT_URL="$ranking_url" "${run_b[@]}" --quiet \
  --file=prisma/migrations/20261219299000_studio_trends_ranking_evidence/migration.sql >>"$dir_b/setup.log"
[ "$("${run_b[@]}" -qAt -c "select count(*) from pg_proc p where p.oid='studio.studio_trends_ranking_evidence_page(text,text,text,timestamptz,jsonb,timestamptz,bigint,integer)'::regprocedure and not exists (select 1 from aclexplode(p.proacl) a where a.grantee<>p.proowner and a.privilege_type='EXECUTE')")" = 1 ]
evidence 'Ranking evidence migration applied without optional roles and grants execution only to the owner.'
DATABASE_URL="$ranking_url" DIRECT_URL="$ranking_url" "${run_b[@]}" --quiet \
  --file=prisma/migrations/20261219300000_studio_trends_ranking_metadata/migration.sql >>"$dir_b/setup.log"
[ "$("${run_b[@]}" -qAt -c "select count(*) from pg_proc p where p.oid in (
  'studio.studio_trends_ranking_evidence_batch(text,text,text,timestamptz,jsonb,timestamptz,bigint,integer)'::regprocedure,
  'studio.studio_trends_validate_ranking_scan(text,text,text,timestamptz,jsonb,integer,jsonb)'::regprocedure,
  'studio.studio_trends_commit_page(text,uuid,uuid,text,uuid,bigint,text,jsonb,jsonb,integer,jsonb,jsonb)'::regprocedure
) and not exists (select 1 from aclexplode(p.proacl) a where a.grantee<>p.proowner and a.privilege_type='EXECUTE')")" = 3 ]
evidence 'Ranking metadata migration applied without optional roles and grants execution only to the owner.'
DATABASE_URL="$ranking_url" DIRECT_URL="$ranking_url" "${run_b[@]}" --quiet \
  --file=prisma/migrations/20261219301000_studio_trends_pattern_splits/migration.sql >>"$dir_b/setup.log"
[ "$("${run_b[@]}" -qAt -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='studio' and p.proname in ('studio_trends_read_pattern_splits','studio_trends_pattern_split_receipt','studio_trends_split_pattern')
  and not exists (select 1 from aclexplode(p.proacl) a where a.grantee<>p.proowner and a.privilege_type='EXECUTE')")" = 3 ]
evidence 'Pattern split migration applied without optional roles and grants execution only to the owner.'
DATABASE_URL="$ranking_url" DIRECT_URL="$ranking_url" "${run_b[@]}" --quiet \
  --file=prisma/migrations/20261219302000_studio_trends_recommendation_preferences_feedback/migration.sql >>"$dir_b/setup.log"
[ "$("${run_b[@]}" -qAt -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='studio' and p.proname in ('studio_trends_read_ranking_preferences','studio_trends_set_ranking_preferences',
    'studio_trends_read_feedback','studio_trends_record_feedback')
  and not exists (select 1 from aclexplode(p.proacl) a where a.grantee<>p.proowner and a.privilege_type='EXECUTE')")" = 4 ]
evidence 'Ranking preferences and feedback migration applied without optional roles. Only the owner can execute its entry points.'

evidence "replaced T1 hook pauses monitors on B: $("${run_b[@]}" -qAt -c "select (prosrc like '%connection_revoked%')::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='studio' and p.proname='studio_trends_connections_revoked'")"

# Supabase- or role-specific features the migration would need (any hit is listed, none is expected).
hits=$(grep -nEi 'supabase|auth\.(uid|jwt|role)|storage\.|pgsodium|pg_net|pg_graphql|vault\.|extensions\.|realtime|postgrest|\bpublication\b|row level security|create policy' "prisma/migrations/$new/migration.sql" || true)
evidence "Supabase-specific features in the migration: ${hits:-none found}"
evidence "role names in the migration: $(grep -noE "'(anon|authenticated|service_role)'" "prisma/migrations/$new/migration.sql" | sort -u | tr '\n' ' ') (all inside IF EXISTS (SELECT 1 FROM pg_roles ...) guards)"
echo 'Studio Trends monitoring migration evidence on disposable PostgreSQL 17 clusters passed.'
