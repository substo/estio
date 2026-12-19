# Studio Trends phase 2: migration evidence

18 December 2026 · Phase 2 migrations `20261219295000_studio_trends_review_inbox` and `20261219295500_studio_trends_inbox_runtime_reads` · contract: [studio-trends-phase2.md](../studio-trends-phase2.md)

The runners create and delete temporary PostgreSQL 17 clusters. They use synthetic data, private Unix sockets and `LC_ALL=C`. Both `DATABASE_URL` and `DIRECT_URL` point to the disposable socket for the service tests. The tests verify the socket and database marker before changing fixtures.

## Private PostgreSQL runtime verification

The canonical merge adds the Knowledge watch collector migration before the inbox. The main runner applies 208 migrations in the filtered chain. It checks the permissions after applying the runtime grant migration once and again after reapplying it.

- `estio_app` has SELECT on settings, contenders, origins, reviews, review events and seen state. Direct alias reads, table writes, sequence access and privilege delegation are denied.
- The runtime inherits EXECUTE on exactly five inbox commands from `service_role`. Internal helpers stay private. The fixture checks the login and confirms it lacks superuser and bypass-RLS privileges.
- All 13 inbox service tests passed with the restricted runtime login. An owner client sets up and inspects fixtures. The real service uses `estio_app` for all inbox operations in both editions.
- The SQL runner passed the 65-call denial matrix and all eight concurrency scenarios. Missing-role checks preserve existing ACLs and confirm that a runtime role without `service_role` receives only its reads.

The grant migration sorts before `20261219296000_studio_trends_connections`. Phase 3's `20261219298000_studio_trends_runtime_reads` repeats the six grants and adds its own permissions.

## Command

```
bash scripts/test-studio-trends-inbox.sh     # everything: SQL assertions, concurrency, service test, then the evidence below
bash scripts/test-studio-trends-migration.sh # the evidence below only
```

## Captured output (this run)

```
command: bash scripts/test-studio-trends-migration.sh (also run at the end of bash scripts/test-studio-trends-inbox.sh)
PostgreSQL server: PostgreSQL 17.10 (Homebrew) on aarch64-apple-darwin24.6.0, compiled by Apple clang version 17.0.0 (clang-1700.6.4.2), 64-bit
Studio migrations through the inbox schema in the filtered ordered list: 207
applied before the new migration: 206 ordered (base 20261028100000_studio_schema through 20261219295000_knowledge_watch_collectors)
Trends objects before: 0 tables, 0 indexes and sequences, 0 functions
forced failure before COMMIT: rejected (division by zero); Trends objects after: 0 tables, 0 indexes and sequences, 0 functions
apply: command tags in order: BEGIN COMMIT (first BEGIN before the first CREATE TABLE, one COMMIT at the end); warnings: 0
Trends objects after: 7 tables, 19 indexes and sequences, 8 functions
privileges on cluster A (roles present): 5 of 8 functions executable by service_role; PUBLIC executable: 0; anon/authenticated table privileges: 0
second apply of the raw file: rejected with: relation "studio_trends_settings" already exists
schema after the rejected second apply is identical to after the first (catalog digest equal): yes
grant migration with service_role but no estio_app: ACLs unchanged
cluster B roles anon/authenticated/service_role present: 0
restored the pre-migration schema into B: 1054 studio functions, 166 studio tables; Trends objects before: 0 tables, 0 indexes and sequences, 0 functions
apply on B: command tags: BEGIN COMMIT ; errors: 0; Trends objects after: 7 tables, 19 indexes and sequences, 8 functions
B: legacy roles still absent after the migration: 0 present; function ACL has only the owner: 1 distinct ACL value(s)
grant migration with neither estio_app nor the legacy roles: ACLs unchanged
inbox service test on the role-free cluster: ℹ pass 13 ℹ fail 0
grant migration with estio_app but no service_role: table reads granted and commands remain closed
Supabase-specific features in the migration: none found
role names in the migration: 125:'anon' 125:'authenticated' 125:'service_role' 381:'service_role'  (all inside IF EXISTS (SELECT 1 FROM pg_roles ...) guards)
```

## What this shows

- **Order and count.** The migration runner applies 206 ordered migrations before the inbox schema. The main runner follows the inbox schema with the runtime grant migration.
- **Transaction.** The file has its own `BEGIN` … `COMMIT`. Applied without `--single-transaction`, as Prisma sends it, psql reports one `BEGIN` and one `COMMIT`. A copy with `SELECT 1/0` inserted before `COMMIT` fails and leaves zero Trends tables, indexes and functions: the whole file is one atomic unit.
- **Second application.** The raw file run a second time is rejected (`relation "studio_trends_settings" already exists`) and the catalog digest (tables and function bodies) is identical afterwards. This is not an idempotent migration (no `IF NOT EXISTS`); that is the normal rule for these migrations. Prisma `migrate deploy` never re-applies a recorded migration, so the second apply cannot happen through Prisma.
- **Privileges.** Where the legacy roles exist, `service_role` can execute the five public functions (`set_enabled`, `submit_link`, `decide`, `mark_seen`, `import_link`), the two helpers and the trigger function are private, and `PUBLIC`, `anon` and `authenticated` have nothing.
- **Portable PostgreSQL (cluster B).** B has no `anon`, `authenticated` or `service_role` role. Because the earlier chain itself grants to those roles, B receives the real pre-migration schema from a `pg_dump --no-owner --no-privileges` of cluster A (the real `studio_records`, `studio_save_record`, `platform_require_active_profile` and the stand-in `Location`, `User`, `UserLocationRole`). The new migration then applies with zero errors, creates no role and grants nothing, and the full inbox service test (13 tests: both editions, tenant rejection, submit, list, filters, seen, decide, import) passes against it.
- **Supabase-specific features.** None found in the migration (searched for supabase, `auth.*`, `storage.*`, vault, pgsodium, pg_net, pg_graphql, realtime, policies, publications, `extensions.` schema). The three role names appear only inside `IF EXISTS (SELECT 1 FROM pg_roles …)` guards.
- **Other requirements to note.** `ON DELETE SET NULL (source_record_id)` (a column list) needs PostgreSQL 15 or later. `gen_random_uuid()` is in core since 13. Functions are `SECURITY DEFINER` with `SET search_path=''` and need the owner to read `public."User"`, `public."UserLocationRole"` and `public."Location"`.

## Not covered by this evidence

- The dump-and-restore on cluster B stands in for applying the whole earlier chain on a role-free cluster, because the earlier migrations grant to the legacy roles. A fresh role-free production database would need those earlier migrations fixed the same way; that is outside this migration.
- Prisma's `_prisma_migrations` ledger is not exercised; the files are applied with psql.
