# Knowledge Phase 4 source intake

Rows 4.1 and 4.2 start from b33fb0cb. The release base is d8b977ff. The worktree remains active for the next Phase 4 task.

## Source contract

| Record | Current storage |
|---|---|
| SourceItem | Location, subject-source binding and item key. Library uses the record ID. A watch uses its discovered item key and the hash of its authorized target. |
| SourceVersion | The intake pins the body or slides independently. The fingerprint includes the readable text, original URL and native positions. A metadata edit or an identical recapture keeps the same version. |
| SourceUnit | The current agent reads stable part IDs. IDs derive from the item, part and fingerprint. The server verifies each quote against a part the current lease read. |
| SourceCursor | `studio.studio_knowledge_source_cursor` contains committed part outcomes. It includes the goal hash, job ID, covered unit IDs, skip reasons, and the admission outcomes. |

The watch discovery position can move after a version has been saved and offered. The version remains eligible for the next check if its learning job fails or its lease expires. Old discovery entries can recover when their saved excerpt still exists and the current watch position proves its identity and fingerprint. New watch saves record the target at capture.

The device completion transaction verifies the lease, current authorizer, subject, binding, goal and version. It saves excerpts, admits Statement changes and completes the cursor in one transaction. Repeating the successful completion uses the existing usage receipt. A failed attempt leaves no new cursor or Statement effects. A repeat Library request or the next watch check can reconsider a skipped version after the saved subject goal changes.

Library body and slide jobs keep separate pins. A new transcript can replace the body without acknowledging the slide pass. A slide-only redo can use the prior transcript when its saved chunks match. Citations keep the saved text, version and position. Timed citations show the exact saved time range. The existing Library link opens the original transcript at the saved second. The slide link opens the original transcription and frame, including after a later import.

## Handoff for rows 4.3 and 4.4

- The collector saves scoped versions with `studio_save_knowledge_watch_evidence`. Use `studio_offer_knowledge_watch_intake` under the current collector lease. It calls `studio_queue_knowledge_intake`. Use `studio_pending_knowledge_watch_intake` to offer saved work on the existing scheduled check. Keep adapter pagination and the bounded discovery map separate from the completion cursor.
- Web section traversal, refreshed feed entries and approved-channel discovery still need the baseline work. Channel discovery still uses the existing Library import handoff. Extend its provenance and incremental discovery in 4.3.
- Join the current `studio_knowledge_imports.body_job_id` and `slides_job_id` to the completion cursor. Use `studio_knowledge_changes.receipt->>'sourceIntakeJobId'` to join the current review and accepted effects. Count current change status and undo separately from the admission result. The existing import counts and notification text still need 4.4.
- The [disposable fixture](../../studio/tests/knowledge-phase4-source-fixture.sql) provides scripted device claims, staging, completion and timed Library captures. The [assertions](../../studio/tests/knowledge-phase4-source-assertions.sql) show how to seed a watch with the real capture and offer commands. Reuse these helpers for changed pages and channel items, repeated facts, late arrivals, and pending or applied result counts.
- Paste, Ask AI, project and conversation jobs keep their existing position and evidence protocols. The routing suite exercises those paths alongside the new fixture.

## Verification

- `scripts/test-studio-knowledge-watches.sh` passed on PostgreSQL 17.10 and pgvector 0.8.0. It ran the full routing suite once through completion, with 112 TypeScript tests, SQL checks and race fixtures. All live evaluation flags were off.

- Focused disposable PostgreSQL 17 and pgvector assertions passed. They cover saved watch versions before queueing, retry after failure, lost completion replies, stable units and allowance groups, goal re-examination, changed versions, stale evidence, Ask First, account revocation and Bin. They also cover delayed OCR, exact old quotes after a newer import, and Location isolation.
- The focused watch, worker and companion tests passed 26 cases. The evidence viewer passed seven focused rendering cases. The changed TypeScript modules and their dependencies passed the focused type check.
- The phase integration owns the full build and migration rollback check before push. This task uses synthetic inputs and scripted device results.
