# DearBuild 2.1a — private project migration

Local rehearsal on 19 December 2026. Source base `0ad2054d476c822d637c847b77f77abdf3db08e5`, branch `t3/dearbuild-database-foundation`. This change covers [the Prisma schema](../../prisma/schema.prisma) and [one migration](../../prisma/migrations/20261219311000_dearbuild_project_foundation/migration.sql). It changes no route, credential, policy, worker setting or execution state.

## Pilot boundary

- `BuildProject_pilot_only` allows only the primary key `estio-pilot`. PostgreSQL rejects a second project even if a writer bypasses Prisma. This SQL check is outside the Prisma model. Preserve it in future migrations.
- The pilot still requires a real Estio `PLATFORM_ADMIN`, the Estio application host and no impersonation. Keep the existing same-origin write check. Worker and external bearer checks remain separate. The migration adds no grants.
- `BuildProjectMember` pairs project and internal `User.id`. A row requires an explicit OWNER or REVIEWER role. A revocation time retains the record. The migration creates zero memberships, even for administrators. No Location, account email, conversation, review, repository or edition confers access.
- `estio-repository` identifies the shared source. Its expected remote is `github.com/substo/estio`, as in [worker diagnostics](../../lib/build/worker-diagnostics.ts). This is configuration only. Verify the remote and exact commit independently before trusting a checkout.
- `BuildEdition` keys are local to the project. Each `BuildOrigin` maps an exact HTTPS origin to one edition and environment within that project. The two production labels are `estio` at `https://estio.co` and `substo` at `https://substo.com`. Neither enables review, login or execution. No aliases, ports, preview hosts or wildcard origins are seeded. SQL format checks limit stored forms. A caller must still parse and compare canonical origins exactly.

## Compatibility window

The migration runs in one transaction. Each of the five existing tables gets a required project foreign key with a constant default. PostgreSQL supplies that value to old rows and inserts that omit the column. No data update rewrites identifiers, timestamps, revisions, JSON, approvals or leases. An empty installation gets metadata only. The existing first mutation can still create control `build`.

Global primary keys, job key and lease-token uniqueness, edge uniqueness and both original endpoint foreign keys remain. New compound foreign keys require each edge endpoint to exist under the edge's project. The new relations use `ON UPDATE NO ACTION` to prevent project changes from cascading through the graph. The original relations retain ID cascades. Restore can change trigger order. The SQL migration defers both compound checks until commit so the original ID cascades finish first. Handle errors at transaction commit. Use `scopedFrom` and `scopedTo` for new reads.

Project indexes cover control and node IDs, edge identity and reverse links, job keys and queue order, talk order and thread lookup. The migration preserves all historical control IDs. The runtime still uses one control named `build`. Thread IDs remain non-unique. Project ownership does not validate identifiers inside JSON, scope reads or isolate credentials. No Studio Knowledge, Atlas or customer content is imported.

## Disposable rehearsal

Run `node scripts/test-dearbuild-project-migration.cjs` with PostgreSQL 17 tools, the existing dependencies and release revision `3b7c7ee7` available in Git. Its Prisma schema is identical to the pre-migration task base. The [script](../../scripts/test-dearbuild-project-migration.cjs) creates a private socket-only cluster under `/tmp`. It loads the original Build workspace and talk migrations plus a minimal synthetic User table. It copies Prisma and its dependencies to scratch and generates both clients there. It accepts no database URL. It stops the cluster and removes its fixtures on completion.

PostgreSQL 17.10 and Prisma 6.19.2 passed. Each cell gives the count before and after the migration, before compatibility writes.

| Fixture | Control | Node | Edge | Job | Talk |
| --- | ---: | ---: | ---: | ---: | ---: |
| Empty | 0 | 0 | 0 | 0 | 0 |
| Populated | 1 | 2 | 1 | 2 | 1 |
| Recreated from original migrations and seed | 1 | 2 | 1 | 2 | 1 |
| Restored from pre-change custom dump | 1 | 2 | 1 | 2 | 1 |

- All original columns matched after removing only the new project key from comparisons. The fixtures include pinned memory, archived messages, a prior result, approval, checkpoint, worker and lease. There were zero project or endpoint orphans.
- The old Prisma client wrote all five tables under a role with access only to the original Build tables. Existing edge, job and lease lookups worked. A stale revision updated zero rows. The new client read scoped keys and accepted existing edge and job write shapes.
- The pilot check rejected another project. Inside disposable transactions only, the script removed that check and added a second project. Inserts, endpoint changes, moving a linked node and a foreign edition reference failed on the expected compound constraints. Disconnect rolled back each transaction. The test forces pending checks before rollback. The pilot check still rejected another project afterward.
- A forced error before commit rolled back the schema change and preserved the original rows. A pre-change restore matched the original and migrated cleanly. A post-change restore matched all ten Build tables and passed the same ownership and rejection checks. Node ID cascades passed before and after restore.
- Both schemas validated and generated with the same existing `SetNull` warning. Prisma reported no difference between the migrated fixture and the modeled Build schema. SQL-only checks have separate rejection tests.
- Strict TypeScript passed for the store, talk, external and design-system store entry points against the generated client. The Build, host-brand, public-site, host-routing and WhatsApp route tests passed 132 of 132 with a private placeholder socket.

The drill uses synthetic data. It does not measure live lock duration, reproduce server grants, run the full migration history or prove application isolation. No shared development or production database was used.

## Recovery and release precautions

1. Follow the [canonical release workflow](../release-workflow.md) for any later authorized release. Verify a restorable backup, the migration ledger and pre-change counts first. Record active leases and pending work without exposing their contents.
2. Allow for exclusive table locks, index builds and foreign key validation. The transaction limits each lock wait to five seconds. A timeout or constraint failure must stop the release. Preserve the error and inspect the ledger and actual schema before a reviewed repair. Never edit an applied migration or reset the ledger.
3. After commit, verify the one pilot, expected bindings, zero inferred memberships, unchanged rows and zero orphans. If application rollback is necessary, keep the additive schema and use the prior compatible client. Do not remove columns or replay jobs.
4. For suspected data damage, hold writers and dispatch under the existing operational procedure. Preserve the current state and restore the verified backup to a separate private target. Compare records, migrations, approvals, leases and intervening writes before a reviewed recovery. Reconcile uncertain work before resuming. Follow [PostgreSQL recovery guidance](../postgres-backups.md).

## Contract for 2.1b

1. Resolve a required server-side project context after authentication. Pin the pilot on every existing entry point. Reject mismatched project input. Preserve the Estio gate and deny impersonation. Require explicit active membership for any later project access. Recheck revocation at use. Verify runtime database privileges separately before reading new metadata.
2. Pass that context through `store.ts`, `talk.ts`, `external.ts`, design storage, inventory and all callers. Supply `projectId` on creates, bulk writes and both sides of upserts. Use `projectId_id` for nodes and control, `projectId_key` for jobs and `projectId_fromId_toId_kind` for edges. Include project in every ID, thread and lease filter, list, count, join, raw SQL update, row lock and mutation. Keep expected revisions and lease checks atomic.
3. Resolve JSON references under the same project before following them. Cover task and talk links, history, approvals, files, memory, artifacts and release evidence. Bind worker credentials, external reports, caches, locks, daily keys, quotas, scans, claims, renewals, completions and retries to the authorized project. Verify repository identity and pinned revision. Never trust a checkout path as identity.
4. Before permitting overlapping keys, separate global row IDs from project-local source, control and external identities. Migrate references and links without renaming existing records. Retire old writers first. Remove pilot defaults and replace conflicting global keys and legacy endpoint relations only in a reviewed follow-up. Keep lease tokens globally unique and require project scope too.
5. Prove isolation in disposable fixtures with overlapping routes, source keys, job keys and thread IDs. Cover cross-project reads, writes, claims, caches, revoked users and credentials, stale revisions and retries. Keep the database pilot check until all access paths pass and onboarding has separate approval.
