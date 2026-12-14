# Knowledge Phase 4 implementation and acceptance

Prepared against f7ca2dd5. Phase 3 integration is still open. Follow [§13 and Phase 4](knowledge-v2-architecture.md#13-source-ingestion) and [tracker rows 4.1–4.5](knowledge-v2-progress.md#phase-4--library-and-external-sources).

## Start with one failing case

Queue a website version in disposable PostgreSQL. Stop the learning job after enqueue and before its outcome commits. Recollect unchanged content and resume. Assert one durable outcome for that version. Repeat after losing the reply to a successful commit. Inspect both the discovery position and the completed learning position.

[The watch collector](../lib/studio/knowledge-watches-collector.ts) calls the intake queue and then checkpoints a fingerprint. Its in-memory history has a [200-item bound](../lib/studio/knowledge-watches-policy.ts). [YouTube discovery](../lib/studio/worker/youtube-discovery.ts) saves results before attaching intake. These are separate stages. Verify what survives a failure at each boundary before changing the schema. A queued job alone cannot establish that the agent read an item.

## Implementation order

1. **4.1 and 4.2.** Extend the existing scoped sources, cursors, immutable excerpts, [intake](../lib/studio/knowledge-curator.ts) and Library imports. Map SourceItem, SourceVersion, SourceUnit and SourceCursor onto existing records wherever possible. Use one intake command. Check current Location, subject, actor, watch, version and lease before committing an outcome. Preserve versioned skip reasons and allow re-examination after a goal change. Cover an existing Library item, changed revision, separate transcript and slide completion, retry and Bin. Reopen exact quotes with timestamps and slide positions after a newer import. Preserve Phase 2 deletion, access and disabled-erasure behavior. Keep the existing paste, Ask AI, repository and conversation positions compatible.
2. **4.3.** Use the same contract for [web pages, feeds and sections](../lib/studio/knowledge-watches-web.ts), approved channels and supported platform items. Reuse the public fetch and scope rules, discovery permissions and existing comment collector. Distinguish item identity from content version. Test changed content at one URL, reordered pages, a partial feed, late videos, repeated pages beyond the history bound, revocation and retries. Retain the last successful position where a gap remains. An unchanged version must avoid duplicate learning. A failure on one item must leave it recoverable.
3. **4.4.** Verify the current [import counts](../prisma/migrations/20261219200000_studio_import_knowledge_agent/migration.sql), [result line](../app/(main)/studio/_components/import-knowledge-line.tsx) and [notifications](../lib/studio/import-notifications.ts) against real outcomes. Cover applied, auto-applied, pending, skipped, undone, repeated and mixed body/slide outcomes. Reconcile accepted and pending counts separately. Open the correct item or filtered changes from each link. Keep review on the subject and reuse adaptive refresh. Verify keyboard, mobile, empty and populated states.

Run one Sol implementation at a time in the shared checkout. Reuse the same disposable fixture and test harness. Run targeted tests per change. Run the combined routing, migration, type and build checks on the integrated phase before push. Do not fetch private accounts or use paid providers to populate a test.

## 4.5 Acceptance

Use a synthetic channel with two videos that share a fact and have distinct facts. Include one timed transcript and one OCR slide. Record item versions, learning attempts, accepted facts and pending changes after each step.

1. Import both videos. Check that the shared fact appears once and retains independent support.
2. Repeat discovery in a different order. Check that unchanged versions require zero new learning calls.
3. Add a third video. Check that only this video requires new learning. Lose one completion response and replay it.
4. Open a timestamp and an OCR citation from accepted statements. Compare the saved text, version and position with the fixture.
5. Open the Library result and bell notification. Verify the affected subject and counts. Check that another Location cannot read them.
6. Record signed-in and connected-channel observations separately from disposable tests. Do not publish, delete live originals or change a live watch for this fixture.
