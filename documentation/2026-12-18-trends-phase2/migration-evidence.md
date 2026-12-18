# Studio Trends phase 2: migration evidence

18 December 2026 · migration `prisma/migrations/20261219295000_studio_trends_review_inbox/migration.sql` · contract: [studio-trends-phase2.md](../studio-trends-phase2.md)

All runs use temporary PostgreSQL 17 clusters on private Unix sockets, created and deleted by the script. They use synthetic data, no network, no provider and no production or Supabase database. Both `DATABASE_URL` and `DIRECT_URL` are set to the disposable URL for the TypeScript test, and the test refuses any other host.

## Command

```
bash scripts/test-studio-trends-inbox.sh     # everything: SQL assertions, concurrency, service test, then the evidence below
bash scripts/test-studio-trends-migration.sh # the evidence below only
```

## Captured output (this run)

```
command: bash scripts/test-studio-trends-migration.sh (also run at the end of bash scripts/test-studio-trends-inbox.sh)
PostgreSQL server: PostgreSQL 17.10 (Homebrew) on aarch64-apple-darwin24.6.0, compiled by Apple clang version 17.0.0 (clang-1700.6.4.2), 64-bit
Studio migrations in the filtered ordered list: 206 (of 296 migration directories; the rest are CRM-only and touch no Studio object)
applied before the new migration: 205 ordered (base 20261028100000_studio_schema through 20261219294000_studio_source_comments)
Trends objects before: 0 tables, 0 indexes and sequences, 0 functions
forced failure before COMMIT: rejected (division by zero); Trends objects after: 0 tables, 0 indexes and sequences, 0 functions
apply: command tags in order: BEGIN COMMIT (first BEGIN before the first CREATE TABLE, one COMMIT at the end); warnings: 0
Trends objects after: 7 tables, 19 indexes and sequences, 8 functions
privileges on cluster A (roles present): 5 of 8 functions executable by service_role; PUBLIC executable: 0; anon/authenticated table privileges: 0
second apply of the raw file: rejected with: relation "studio_trends_settings" already exists
schema after the rejected second apply is identical to after the first (catalog digest equal): yes
cluster B roles anon/authenticated/service_role present: 0
restored the pre-migration schema into B: 1053 studio functions, 166 studio tables; Trends objects before: 0 tables, 0 indexes and sequences, 0 functions
apply on B: command tags: BEGIN COMMIT ; errors: 0; Trends objects after: 7 tables, 19 indexes and sequences, 8 functions
B: legacy roles still absent after the migration: 0 present; function ACL has only the owner: 1 distinct ACL value(s)
inbox service test on the role-free cluster: ℹ pass 13 ℹ fail 0 
Supabase-specific features in the migration: none found
role names in the migration: 125:'anon' 125:'authenticated' 125:'service_role' 381:'service_role'  (all inside IF EXISTS (SELECT 1 FROM pg_roles ...) guards)
```

## What this shows

- **Order and count.** The runner applies the base Studio migration, then the 205 earlier Studio/Knowledge/AI-route migrations in timestamp order, then the new one last (206 in the filtered list; 296 directories exist, the others are CRM-only and touch no Studio object).
- **Transaction.** The file has its own `BEGIN` … `COMMIT`. Applied without `--single-transaction`, as Prisma sends it, psql reports one `BEGIN` and one `COMMIT`. A copy with `SELECT 1/0` inserted before `COMMIT` fails and leaves zero Trends tables, indexes and functions: the whole file is one atomic unit.
- **Second application.** The raw file run a second time is rejected (`relation "studio_trends_settings" already exists`) and the catalog digest (tables and function bodies) is identical afterwards. This is not an idempotent migration (no `IF NOT EXISTS`); that is the normal rule for these migrations. Prisma `migrate deploy` never re-applies a recorded migration, so the second apply cannot happen through Prisma.
- **Privileges.** Where the legacy roles exist, `service_role` can execute the five public functions (`set_enabled`, `submit_link`, `decide`, `mark_seen`, `import_link`), the two helpers and the trigger function are private, and `PUBLIC`, `anon` and `authenticated` have nothing.
- **Portable PostgreSQL (cluster B).** B has no `anon`, `authenticated` or `service_role` role. Because the earlier chain itself grants to those roles, B receives the real pre-migration schema from a `pg_dump --no-owner --no-privileges` of cluster A (the real `studio_records`, `studio_save_record`, `platform_require_active_profile` and the stand-in `Location`, `User`, `UserLocationRole`). The new migration then applies with zero errors, creates no role and grants nothing, and the full inbox service test (13 tests: both editions, tenant rejection, submit, list, filters, seen, decide, import) passes against it.
- **Supabase-specific features.** None found in the migration (searched for supabase, `auth.*`, `storage.*`, vault, pgsodium, pg_net, pg_graphql, realtime, policies, publications, `extensions.` schema). The three role names appear only inside `IF EXISTS (SELECT 1 FROM pg_roles …)` guards.
- **Other requirements to note.** `ON DELETE SET NULL (source_record_id)` (a column list) needs PostgreSQL 15 or later. `gen_random_uuid()` is in core since 13. Functions are `SECURITY DEFINER` with `SET search_path=''` and need the owner to read `public."User"`, `public."UserLocationRole"` and `public."Location"`.

## Not covered by this evidence

- The dump-and-restore on cluster B stands in for applying the whole earlier chain on a role-free cluster, because the earlier migrations grant to the legacy roles. A fresh role-free production database would need those earlier migrations fixed the same way; that is outside this migration.
- Prisma's `_prisma_migrations` ledger is not exercised; the files are applied with psql.
