# DearBuild 2.3b1 — Permanent memory storage

Local candidate on `t3/dearbuild-memory-foundation`, based on `5f058240a1d3b31a8e9a4655b17b10ae7d4957cb`. **Keep shared writes disabled.** This step adds [one migration](../../prisma/migrations/20261219313000_dearbuild_product_memory/migration.sql) and a [Prisma model](../../prisma/schema.prisma). No service, API, worker or user interface uses the new table.

## Storage contract

Each `BuildMemoryEvent` stores one [2.3a event](../../lib/build/product-memory.ts). Existing tables, IDs, memberships, grants, the pilot check and `BuildControl.worker.memory` stay in place. There is no import, default project or new account grant.

- The foreign key matches `BuildNode(projectId, id)` to `(projectId, subjectId)`. A referenced node cannot move or disappear. The node can still change its display name. SQL does not interpret its JSON.
- Read one exact `(projectId, subjectId, app)` in ascending `position`. Keep `both`, `estio` and `substo` separate. The caller supplies the next bigint position, starting at one. SQL requires the preceding position to exist. An immediate unique index admits one writer per position. Uncommitted rows cannot supply predecessors to another transaction. Clocks may tie. Never sort by time, record ID or event ID.
- The primary key reserves each event ID across its project. Unique `(projectId, recordId, revision)` reserves revision one for a single scope. Each later revision must follow its exact predecessor there, with `expectedRevision = revision - 1`. Record time cannot move backwards. A recorded original cannot acquire another revision. A partial unique index reserves each feedback source ID once per project.
- Store `change` fields as columns. Preserve text and reason exactly. Convert `at` between UTC ISO milliseconds and `timestamptz(3)`. Map source evidence to `evidenceSourceId` and `sourceRevision` (opaque strings). Map memory evidence to `evidenceRecordId` and `evidenceRevision` (positive integer revision). The cited event must already exist in that exact scope at an earlier position and have no later timestamp. Attribution uses separate `source` and `sourceId` fields.
- Reviews follow a draft or edit and have no replacement body. A supersession points to an earlier acceptance on the same record. A partial unique index allows one initial acceptance and one successor per acceptance. Reconstruct the strict command by omitting absent fields. Derive status, inherited evidence and current guidance through `readProductMemory`. Keep all events.
- The insert trigger uses indexed lookups on immutable rows. The existing project guard takes a key-share lock for admission. No new advisory lock or global counter is needed. A statement trigger rejects update, delete and truncate, even with those privileges. Preserve SQL-only checks, partial indexes and triggers through later schema changes. Restrict ownership, DDL, trigger management and replication privileges to trusted operators. Verify actual default privileges before rollout.

## Later authorized caller

1. Close the [pilot access and association findings](project-isolation-audit.md). Check active and rollback readers. Follow [project access](project-access.md) and [confirmed identity](product-identity-store.md). Authenticate before reading any event or retry receipt. Use the Estio administrator gate, deny impersonation and reject client project selectors. Require same-origin POST for changes.
2. Use the existing Build transaction and lock. Recheck the account binding, role and applicable grants after waiting. Lock the confirmed node in the server project. Verify kind, permanent ID, identity revision, edition and current access. Require one confirmed shared subject for `both`. Exclude inferred identities.
3. Derive attribution and UTC time on the server. Verify source ownership, access, original author and exact text against the retained source snapshot. Preserve the snapshot across archival. Check the precise draft shown to the owner. SQL cannot authenticate a label, verify external evidence or establish consent.
4. Load the complete, contiguous scope. Validate it with the [journal rules](product-memory.md). Use `reviseProductMemory` for every command, including retries. It checks actor and source combinations, draft ownership, explicit owner review, the active accepted predecessor and strict prose limits. Bind stable event and record IDs before retry. Insert only a nonduplicate result. Never skip conflicts or upsert history.
5. On contention, roll back and reauthorize. Reload the winning history and compare the exact receipt. A changed request, foreign scope, stale head or reused source must fail. A matching retry returns its original event without moving the head. Treat incomplete or invalid history as unavailable. Redact database errors and private attribution from responses. Guidance grants no execution authority.

## Disposable verification

Run `node scripts/test-dearbuild-project-migration.cjs` from the checkout. Use the [private client setup](combined-checks.md) for the following focused tests in scratch. Include the legacy client from `3b7c7ee7`. Both procedures create socket-only PostgreSQL clusters and use synthetic data.

```zsh
node --import tsx --test --test-reporter=tap --test-concurrency=1 lib/build/{product-memory.db,product-memory,library-history,worker-admission.db,product-identity-store.db,daily-scope.db,worker-leases.db}.test.ts
```

- All 95 focused tests passed with zero skips. Strict TypeScript passed for the memory modules, Library tests, admission and lease database tests, database client and their imports. Git whitespace checks passed.
- PostgreSQL 17.10 and Prisma 6.19.2 passed validation, private generation and the complete Build model diff. Both schemas emitted the existing unrelated `SetNull` warning. The [migration drill](../../scripts/test-dearbuild-project-migration.cjs) compared every original column, including pinned memory, jobs, approvals, leases, edges and talks. Empty fixtures retained zero operational rows. Populated, repeated and restored fixtures retained one control, two nodes, one edge, two jobs and one talk. A forced error rolled back the new DDL. Each successful migration created an empty journal.
- The [database test](../../lib/build/product-memory.db.test.ts) maps the [synthetic Library pilot](library-history.md) to `estio-pilot` only in private copies. The foreign fixture uses a distinct node ID because node IDs remain globally unique. Only rolled-back transactions in the private cluster relax the pilot check. They verify foreign key rejection and valid reuse of event, record and source IDs across projects.
- Concurrent retries and conflicting drafts each produced one winner. The tests rejected gaps, stale revisions, moved records, invalid references, duplicate feedback and repeated supersession. A failed batch left no reservation. Twelve events across four scopes replayed exactly before and after a custom dump restore. Estio kept feedback whitespace and revision 4 as current despite draft 5. Substo retained its separate rule. Two shared events used identical times. A separate recovery test appended a synthetic owner review at revision 6 on each copy.
- A synthetic role with mutation privileges could append but could not edit, delete or truncate history. The pre-project client retained old writes and pinned memory without access to the journal. The lease fixture now deletes unreferenced nodes during reset because PostgreSQL protects referenced tables from truncation.

## Recovery

Before a later authorized release, verify a restorable backup, the ledger, privileges, pilot constraint, original counts and reader compatibility. The migration runs in one transaction with a five-second lock timeout. The foreign key briefly needs a lock on the node table. Stop on any failure. Inspect actual schema and migration state before repair. Keep the additive schema and all records on application rollback.

For suspected damage, hold writers and dispatch. Preserve current data. Follow [database recovery](../postgres-backups.md) to restore a verified dump into an isolated target. Verify checks, indexes, trigger definitions and enabled states, grants, pilot restriction, nodes and all original records. A full restore can load data before installing triggers. Compare every event, position and citation with the trusted source. Replay every complete scope, check evidence snapshots and reconcile later writes before resuming. Never reset history to free an ID.

This rehearsal covers the Build migration slice with a minimal User table. It does not verify production privileges, live lock duration, the full migration history, authentication or shared-write readiness.
