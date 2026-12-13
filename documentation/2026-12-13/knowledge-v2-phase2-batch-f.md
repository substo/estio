# Knowledge v2 Phase 2 Group F

The local candidate starts at `a9713d0c` and includes release commit `95499c8e`. Group F remains open. The worktree is registered to its implementing T3 session.

## Ordinary source lifecycle

- Subject Settings uses the existing watch registration for Turn off, Turn on, Remove, Reattach, Move to Bin and Delete forever. Confirmations recheck the scoped impact. Disabling the watch clears its check token and revokes affected intake leases. Reattachment leaves the watch off until the next deliberate action.
- Studio Bin restores watched sources and expires them after 30 days. Expiry preserves imported Library items and existing Knowledge. The manual watch action offers independent keep choices. Shared and linked imports stay.
- Library deletion uses its existing preview and adds a version check for Knowledge impact. Permanent removal verifies saved quotes before claim. Sealed evidence and anchors reference durable excerpt addresses. The purge can remove the larger original unit while historical answers keep their exact quotes and positions.
- The scoped viewer keeps restricted access after loss of the original record or binding. Library object purge records acknowledged object deletions using digests. A retry skips those acknowledgments. Object deletion remains idempotent if interruption happens before receipt storage.

## Privacy erasure dependency audit

Source erasure needs a durable provenance and suppression path across these stores. Ordinary retention keeps history by design.

| Store | Dependencies and unresolved erasure work |
| --- | --- |
| Source and original | Watch configuration and cursor, source binding, excerpts and positions, Library payload, source details and comments, highlights, summary requests, transcript chunks and extraction units. Paste versions and units hold original bytes, while sections retain staged proposals. A pasted-notes binding can represent several separate originals. |
| Sealed Knowledge history | Statement revisions and reading levels, evidence payloads and snapshots, quote anchors, legacy insights and baseline copies. Review applies and Undo traverse change receipts and effects. Removing a citation does not remove a copy inside another revision or an overview. Mixed-source text needs clause-level independent support before reuse. |
| Ask AI and review | Group D turns store the exact question, receipt and citation keys. Group E adds owner decisions linked to turns, proposal copies, skip keys, edit evidence and discussion references. Disputes reopen pending evidence. Review History reads revision text directly. A fence only in the saved-citation resolver cannot protect those paths. |
| Browser | Group E stores review edits and Ask AI drafts in session storage. Draft keys carry Location, subject and discussion or proposal identifiers. An offline tab needs invalidation on reconnect. An active tab also needs to discard material already rendered. |
| Jobs and projections | Requests and replay results, intake staging and capabilities, Studio job payloads, results and events, change and import notices, overviews, lexical projections, vector passages, generation deltas, work and checkpoints. Existing leases can carry an older copy into a save. Reindex must read from the surviving material after the fence. |
| Objects and devices | Media links, upload keys, legacy files, frames, job-derived files and shared objects can retain bytes. The paired Mac can retain caption JSON and reusable media after a job finishes. Ephemeral CLI execution reduces persistence for new runs. The current companion contract has no scoped purge acknowledgment for these copies. |
| Backups and imports | The unified dump and restore drill carry both schemas. Old database archives and recovery snapshots can contain previously erased rows. Restoring needs a suppression ledger from outside the restored snapshot before reopening reads or jobs. External object copies need separate acknowledgments. |

Erasure admission, the Location-owner check for cross-subject erasure, immediate suppression, purge acknowledgments and restore-time suppression remain open. No erasure action or completion status is available in this candidate.

## Verification

- 59 focused and screen tests passed. They include an interrupted fake object-store purge with successful resume and a source-impact rendering check.
- The Studio routing suite passed on disposable PostgreSQL 17 with pgvector. The Group F fixture covers a shared Library item, source scope, stale watch and Library previews, a revoked check token and intake, Restore twice, scheduled source expiry, restricted historical evidence, exact anchor carry and an old answer after actual fixture deletion.
- TypeScript passed for changed modules and their dependencies.
- `npm run build` passed with local database placeholders and generated 110 static pages. Preflight measured 33.27 GB free against a 32.88 GB threshold. The lowest observed free space was 25.69 GB, with 28.30 GB after the build. The build reported the existing protobuf dependency warning and omitted viewing-session secrets in its placeholder environment.
- The signed-in desktop and phone acceptance, real keyboard interaction, concurrent source deletion and worker completion, paste-source lifecycle, real companion reconnect, erasure and restore marker tests remain open. The Group F fixture uses synthetic sources and receipts.

## Pasted original lifecycle

- Subject Settings lists each stored paste by submission. Identical bytes can belong to distinct originals. Remove from subject pauses processing and hides the original. Reattach resumes unfinished work. Move to Bin preserves the original for 30 days, and Restore recovers its previous connection state.
- Delete forever and scheduled expiry remove the selected units and section checkpoints, clear staged and masked copies, and discard unapplied proposals. Saved quotes and their positions remain available to authorized readers. Manual deletion can also retire Statements that rely only on that submission. Expiry keeps current Knowledge. Paste expiry can run with only the Studio database configured.
- The disposable PostgreSQL 17 and pgvector routing suite covered independently addressed identical and distinct pastes, a shared binding and Statement, preview parity, a stale preview, retried commands, Restore twice, expiry, and cross-subject and cross-Location isolation. An old answer reopened its twelve-day citation after permanent deletion. The current head kept sixteen days. Both exact byte ranges and the saved capture data survived.
- Two PostgreSQL sessions exercised the real companion command in both orders. A checkpoint that won the lock invalidated the deletion preview. Deletion that won the lock revoked the lease and rejected late completion and checkpointing. The fixture used lock timeouts and transaction barriers. It made no provider calls.
- 76 focused screen, companion and lifecycle tests passed. TypeScript passed for the changed modules and their dependencies. Signed-in mobile, desktop and keyboard checks remain for acceptance.

### Paste provenance for privacy erasure

- Use `studio_knowledge_paste_submissions(location_id,id)` as the original identity. Its row keeps the subject, topic, actor and lifecycle timestamps. Join `studio_knowledge_paste_versions` by `(location_id,submission_id)`. The version ID and fingerprint survive ordinary deletion. A shared `pasted_notes` binding or matching hash cannot identify a submission.
- Units and checkpoints use `(location_id,version_id,ordinal)`. The part ID is `studio_knowledge_paste_part_id(version_id,ordinal)`. The run remains keyed by `(location_id,submission_id)`. Its `version_id` and `job_id` lead to the job, events, and change notices. Job payloads contain `pasteSubmissionId` and `sourceRevisionId`. Undelivered notices are removed with the original. Delivered notices and associated in-app notification payloads retain the run and review IDs.
- The receipt ID joins to `studio_knowledge_changes.idempotency_key` within the Location. Paste-origin changes also carry `paste_version_id` and `paste_ordinal`. Follow `studio_knowledge_change_effects.change_id` to prior and new revisions and `studio_knowledge_statement_links.added_by_change_id` to links. A review edit can replace the source quote with an attributed excerpt. Follow the receipt's edit request and the excerpt's proposal and request positions to find those copies.
- Sealed anchors retain `(location_id,paste_version_id,paste_ordinal)` and the part ID. Join the anchor to evidence and snapshots by `(location_id,statement_id,revision_no,evidence_id)`. The evidence payload retains `submissionId`, `sourceRevisionId`, `partId` and `ordinal`. Answer claims hold the same Statement/revision/evidence address. Review and discussion can also point to the change or receipt. Follow historical as well as current addresses before suppressing reads or rebuilding projections.

## Production rehearsal

Production reported 14 pending migrations, from `20261219220000` through `20261219233000`. The first two attempts hit the one-second lock limit on the Group E change-notice foreign key. Fresh connections verified rollback after each attempt. A later lock sample showed no locks on the two affected relations.

The third attempt applied all 14 migrations in order inside an outer rollback transaction. It retained the one-second lock and ten-second statement limits. It found 420 snapshots, zero quote mismatches, zero excerpt address mismatches and zero new deletion receipts. A fresh connection verified that the schema and migration ledger matched the baseline.


## Handoff

Keep the registered implementation worktree for the remaining work. Group F's privacy erasure and signed-in acceptance remain open. The integration branch remains at `95499c8e`.

### Database erasure handoff

The database checkpoint is `efcc96ef`. The two forward migrations add the erasure ledger and command. The registered checkout stays with the parent for integration.

- The server can call `studio_preview_knowledge_erasure`, `studio_request_knowledge_erasure` and `studio_read_knowledge_erasure` through the typed adapter. Version 1 previews include a stamp, affected subjects and dependency counts. SQL locks current Location-owner authority. It rejects a stale stamp and returns the original request on a retry. A competing write in the same Location can return `55P03`. Refresh the preview after that conflict. [Typed database adapter](../../lib/studio/knowledge-erasure-db.ts)
- Acceptance commits the logical database scrub and the content-free fence together. An affected citation returns `erased`. An affected saved answer returns an empty result with `erased: true`. The command retains independent citations and can append a head built from an exact, surviving support quote. It clears affected overview text and marks it stale for the existing synthesis path. A separate paste with the same bytes remains independent.
- The database owner can call `studio_list_knowledge_erasure_work`, `studio_confirm_knowledge_erasure_store`, `studio_export_knowledge_erasure_ledger` and `studio_replay_knowledge_erasure`. The backend service role cannot call these four functions. The external restore ledger must carry the request and its dependency addresses. Replay it before opening reads or jobs. The object work includes SHA-256 digests of PostgreSQL's UTF-8 `jsonb_build_array(bucket,key)::text` and selected job IDs. Check surviving object references before confirming deletion. [Erasure commands](../../prisma/migrations/20261219236000_knowledge_v2_erasure_command/migration.sql)
- The full Studio routing suite passed on disposable PostgreSQL 17 with pgvector. The SQL fixtures covered stale and duplicate requests, owner and Location checks, ordinary retention, same-byte submissions, old answers, sealed revisions, notices, active and retired vector generations, Library full-text, an upload digest, and restore replay. A unique-marker scan found zero matching rows in scoped Studio base tables after erasure. The real companion checkpoint and completion race passed in both orders. Focused TypeScript and diff checks passed. [Erasure assertions](../../studio/tests/knowledge-erasure-assertions.sql) [Companion race](../../studio/tests/knowledge-paste-lifecycle-race.sh)
- `databaseAppliedAt` records the logical database change. Object, device, browser, restore and database retention receipts remain pending until confirmed. The next tasks own external workers, browser invalidation, the external ledger and backup tooling, physical PostgreSQL retention, the UI, and the final build and rollback rehearsal. Older retired watches may lack an original watch ID. Copies without durable provenance still need an inventory check. Erasure cancels a paste run whose recorded comparison used erased text. Its independent original stays stored for a future retry.

### Server storage and recovery

- The server entry point is `requestStudioKnowledgeErasure`. SQL checks the current Location owner and preview. The server appends an authenticated, content-free record before the database commits. The deferred database guard requires the external position. A failed external write rolls back the SQL change. A durable record survives a failed or uncertain SQL commit. Retry or the authenticated Bin cron reconciles that record.
- Bin cron inventories the configured Studio bucket in bounded pages under the exact Location prefix. It matches listed keys to recorded address digests and supported Studio namespaces. It checks surviving references across Locations before reserving an address. The reservation survives interruption and prevents new references. The worker retries the exact delete and records verified absence after HEAD. The 24-hour wait allows issued Studio upload URLs to expire. Unknown job, bucket and object provenance remains pending.
- The owner-scoped `inventoryRetiredKnowledgeWatches` reports up to 100 retired bindings without a recorded watch ID. It returns IDs only. Use its cursor to continue within the Location. A watch erasure that encounters these bindings reports `retired_watch_provenance_missing`. It does not resolve them by source name, URL or a guessed object key.
- The owner status includes pending reasons. `restore` confirms the durable replay record. `backup_expiry` remains pending until archive expiry is independently verified. `database_retention` remains pending for physical PostgreSQL copies, including WAL, replicas and snapshots. Object HEAD proves current absence at the verified address. It supplies no evidence about physical storage retention. The browser and companion stores remain pending.
- The forward-only storage migration is `20261219237000_knowledge_v2_erasure_storage`. Configure and rehearse the recovery gate before activating erasure. [Migration](../../prisma/migrations/20261219237000_knowledge_v2_erasure_storage/migration.sql) [Recovery operations](../knowledge-erasure-recovery.md)

- Checkpoint `50e5fd8b` passed the disposable PostgreSQL 17 and pgvector routing suite. The storage test covered paged inventory, an interrupted delete and retry, cross-Location and unrelated keys, a shared reference, and rejection of a late object reference. The scoped retired-watch check returned only the selected Location's binding.
- A real unified dump taken before the synthetic erasure restored into a separate PostgreSQL cluster. Replay applied the newer journal before readiness. The marker scan found zero matching Studio rows. A late job could not reopen the erased Library item. The drill rejected a stale external listing and a tampered record. The journal test also rejected missing and wrong-key data. An external write rejection rolled back the database. A lost write response and a database commit failure both recovered from their durable external records.
- The 15 focused Bin and R2 tests, the backup shell test, changed-module TypeScript, shell syntax and diff checks passed. The storage tests used a fake HTTPS S3 store and private disposable databases. Production R2 configuration and the full build and rollback rehearsal remain for integration. Browser, Mac and physical-retention verification remain open. [Storage test](../../studio/tests/knowledge-erasure-storage.test.ts)
