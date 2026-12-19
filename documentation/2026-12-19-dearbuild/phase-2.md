# DearBuild Phase 2 — Project access and durable memory

The first acceptance example is Studio Library → Add source. A new conversation must find an earlier decision, its reason and evidence. It must preserve human notes when a URL already exists. The [implementation plan](../dearbuild-implementation-plan.md) defines tasks 2.2 through 2.7 and the full acceptance test.

## Task 2.1a — Database foundation

Reviewed `ad30b870` from `t3/dearbuild-database-foundation` and included it in local candidate `bb57b369`. See [migration and recovery](project-migration.md). PostgreSQL assigns the five existing Build tables to one project. It checks both ends of a graph link. No account received membership. The database still rejects a second project. Existing application queries can still address global records.

### Combined checks at fd185384

- Ran `node scripts/test-dearbuild-project-migration.cjs` on PostgreSQL 17.10 using a private socket. Empty, populated, repeated and restored fixtures passed. Populated counts remained one control, two nodes, one edge, two jobs and one conversation. All original field values matched. The test covered rollback, restore, old and new clients, deferred edge checks and rejected cross-project links.
- Used the schema from release revision `3b7c7ee7` for the previous client. Its Git blob matches the original task base. This avoids a dependency on unpublished test history. Both schemas have the same existing Prisma warning about a required relation with `SetNull`.
- Generated Prisma 6.19.2 in an isolated source copy. Used private copies of Prisma packages. Ran the [Phase 1 combined suite](phase-1.md) with the status tests and `DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin`. All 177 tests passed with zero skips. The first copy omitted public assets, Next configuration and Form files. Restoring those inputs fixed three fixture failures without changing application code.
- Focused strict TypeScript passed for the page tests, database fixture, Product view and their imports. Whitespace checks passed. Temporary databases and source copies were removed. The two unrelated baseline tests recorded in Phase 1 were outside this selection. No full build, production access, live authentication, worker activation or deployment occurred.

## Task 2.1b — Scope application access

Keep the pilot constraint and existing authentication throughout these steps. Apply the project restriction before ordering, limiting, locking or returning rows. Preserve the old advisory lock while older writers can run. Test with synthetic foreign records inside disposable databases only. Do not start a second project in a shared environment.

| Step | Scope | Acceptance |
| --- | --- | --- |
| 2.1b1 | Bind the server project after admin, worker or explicit CLI authorization. Convert external reports, stories, design settings and the shared control bootstrap. | Forged selectors fail. Wrong-project records remain inaccessible. A concurrent stale report cannot overwrite a newer revision. Reports grant no execution authority. |
| 2.1b2 | Scope operator reads, snapshots, files, guidance, product memory, node changes, links, job proposals and approvals. | Foreign data cannot displace a pilot job from the latest 200. Foreign file, node or approval references fail without partial writes. Lease tokens stay out of responses. |
| 2.1b3 | Scope conversation reads, history, row locks, thread mirrors, proposals, relay, archive and recovery. | The same synthetic thread ID in two projects cannot expose messages, start duplicate work or transfer an approval. Preserve existing conversation links. |
| 2.1b4 | Scope repository scans, bulk SQL, change propagation, watch references, daily review and stale evidence. | Verify repository identity and pinned revision. Repeating an unchanged scan affects zero rows. No foreign page changes freshness or enters a review. |
| 2.1b5 | Scope worker claims, renewals, completions, quotas, actions, recovery scripts, artifacts and cache keys. | A wrong project or stale lease changes zero rows. Resolve linked IDs inside the project. Reject mismatched reports and retries. Respect pauses and preserve existing opt-ins. |
| 2.1b6 | Audit every API, CLI and direct database caller. Exercise the combined application with independent project fixtures. | Test revoked authority, retries, locks, cross-project data and overlapping identifiers. Record which keys still require database changes. Fail closed wherever identity remains uncertain. |

Use Astra 6.3 High for changes to authorization, data integrity and execution. Use Sol 6.2 for bounded fixtures and operator guidance. Review the project context from 2.1b1 before splitting dependent work. Serialize changes to the same functions. Run combined checks after each integration.

### Before wider use

Keep existing global keys and pilot defaults until legacy writers retire. A separate migration must distinguish row IDs from project-local keys before real projects can share those keys. Preserve existing links and audit history. Test the transition on disposable data. Verify membership revocation, project credentials, runtime privileges and restore procedures before considering onboarding. Admission of another project remains a separate decision under Phase 5.
