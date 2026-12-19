# DearBuild 2.1b1 — pilot project access

Local candidate on `t3/dearbuild-project-boundary`, based on `fd18538469bb25eb376dd77c3c3da9e4683e3122`. This step depends on [the project migration](project-migration.md). It changes no database schema, grants, memberships, queue settings or services.

## Server contract

[Project access](../../lib/build/project-access.ts) binds the existing authority to one project, `estio-pilot`. A project context supplies scope only. It never authenticates a caller.

- For an interactive read, call `getAdminProject()`. For a write, pass the request to `getAdminProject(request)`. Both require the Estio host, an Estio platform administrator and no impersonation. Writes also require the existing origin check.
- For worker requests, call `getWorkerBinding(request)` and check the registered repository and worker ID before dispatch. For reports, call `getExternalProject(request)`. Both require the Estio host. [Task 2.1b5d](worker-identity.md) replaces the shared bearer.
- Use `projectForDatabaseOperator()` only in direct database tools with existing operator authority. The external CLI uses this path only with `--database`. The normal CLI sends only the reporting bearer. The seed tool still defaults to a read-only preview.
- Reject missing authority before parsing user input. The operator, worker and external APIs reject project selectors in query keys, headers and top-level JSON keys. Even a matching pilot ID or a repeated selector returns HTTP 400. No command needs a project field.
- Pass the required `BuildProjectContext` through the call. Use `projectIdOf(project)` or `controlKey(project)` before database access. The frozen server object must match by identity. Missing contexts, JSON, copies and forged IDs fail. Never derive scope from a Location, edition, thread, job, repository, membership or URL.

## Covered operations

[External reports and stories](../../lib/build/external.ts) lock the job by project and ID before reading its checkpoint. Registration checks each distinct referenced node under that project. The job ID, key, revision, state and dashboard fragment keep their existing formats. Updates match the project and key, ID, expected revision and current external state in the write. A collision cannot attach to a foreign job. Invalid updates retain the existing generic API error. Reports remain observations. They grant no approval, lease or execution.

Reports preserve unrelated checkpoint fields, existing stories when omitted, T3 metadata and the last 50 history entries. Story edits replace only the description. They do not advance the revision or change scope, state or approval. The row lock prevents a concurrent report from losing a story.

[Design storage](../../lib/build/design-system-store.ts) uses the project and control ID for reads and updates. The page returns only the recorded design fields. The operator and external commands preserve unrelated control metadata. Shared `mutate` validates the context before opening the transaction. It retains advisory lock `741903211` for old writers and scopes the control upsert and create. Direct CLI writes keep the same lock.

The converted callers include both operator cases, all three external cases, the Design page, `scripts/build-external.ts` and `scripts/build/seed-stories.ts`. The other direct caller of `mutate`, `scripts/build-recheck.ts`, scopes its job reads and update. Recheck still requires separate operator approval to apply.

## Remaining work

Keep `BuildProject_pilot_only`, legacy key constraints and the existing defaults. This step does not establish full project isolation.

- The operator GET route authenticates and checks selectors. The underlying `snapshot`, `guidanceDoc`, `jobFile`, `talk`, `talks` and `pastTalks` queries still need project filters.
- The other operator, worker, reconciliation and talk commands pass context to the shared mutation helper. Their individual queries, joins, raw updates, row locks, approvals, JSON links, inventory, memory and claims still need conversion. Some talk paths bypass the helper.
- Separate project credentials, repository and revision checks, caches, quotas, worker leases, thread identities and overlapping global keys remain open. No membership enforcement or onboarding is enabled. Verify revocation and runtime database privileges before allowing other projects.

## Local verification

Used a private scratch source copy with independent dependencies, including real copies of `prisma` and `@prisma/client`. Generated Prisma Client 6.19.2 from the current schema there. Targeted strict TypeScript passed for the three API routes, Design page, changed scripts, access, external, story and database tests and their dependencies. No full typecheck or build ran.

The focused suite passed 122 of 122 tests with no skips. Run these commands in the isolated copy with PostgreSQL 17 tools available.

```bash
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
node --import tsx --test lib/build/{access,atlas-inventory,build,conversations,design-system,experience,external,features,pages,project-access.db,retired-pages.db,story,talk-policy,watch,worker-diagnostics}.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
```

- The access fixture simulates Clerk and Next. It covers denial before data access, host and origin checks, impersonation, bearer failures, repeated selectors and generic responses.
- [Database tests](../../lib/build/project-access.db.test.ts) use PostgreSQL 17.10 on private Unix sockets. Two independent reports raced one revision alongside a story edit. One report succeeded, one failed and the story survived. Ordinary approved work kept its approval and revision. The external database CLI ran with synthetic commands.
- Separate test tables copied columns and unique indexes without foreign keys. These held invalid project IDs for negative tests. The migrated tables retained the pilot constraint, one project and zero memberships. Foreign control, job and node checks failed closed. Neither job nor control changed. The CLI disclosed no foreign data.
- The existing retired-pages database regression passed with the shared bootstrap. The tests stopped both clusters and removed their fixtures.

No real session, shared database, credentials, provider, worker service or release was used. The production seed data and recovery commands were not executed. No browser or live acceptance is claimed.
