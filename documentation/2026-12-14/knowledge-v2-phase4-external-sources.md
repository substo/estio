# Phase 4 external sources

Row 4.3 uses the source positions and scripted device fixture from 4.1 and 4.2. The task checkout stays active for 4.4.

## Collection and recovery

- A one-time Library website import saves the readable main text and keeps publisher metadata separate. The Library Knowledge request uses the saved text. Existing Library edits and saved captures survive a repeated import.
- Section checks reserve page reads for discovered links and rotate through known pages and sitemap URLs. A section checks up to five sitemap files and reads up to 25 pages per check. Feed checks rotate through current links, including known URLs. Both keep up to 200 unread or retry URLs. The collector saves each readable version before it advances discovery. The learning lease records the final outcome.
- An approved YouTube watch reads five recent uploads and up to five older uploads per check. Its saved discovery result carries the next uploads position. The watch advances that position after the Library handoff succeeds. An expired position restarts the bounded history scan. The companion retains the existing gated transcription and comment collection paths.
- The migration associates admitted video IDs with their watch and Library record. It recovers prior watch discoveries with matching current approval and profile grants. The visible Library record stays shared within its Location. Body and OCR keep independent version positions. The scheduled scan retries eligible work outside the current uploads result. Source disable cancels intake for the affected binding.

## Verification

The [routing suite](../../scripts/test-studio-knowledge-watches.sh) passed on PostgreSQL 17 with pgvector. It ran 112 TypeScript cases plus the SQL and race fixtures. All live evaluation flags were off. The final forward migration recovered one earlier watch association from the disposable fixture.

The [scripted external-source fixture](../../studio/tests/knowledge-phase4-external-sources-assertions.sql) used saved video segments, OCR frames and real device claim and completion commands. Two videos produced one shared Statement with independent evidence, plus two separate Statements. Reversed discovery reused both Library records and started zero new learning jobs. A transient transcription failure retried after its video left the result. A late third source learned once across an expired lease and a repeated completion reply. Its retry started after the video left the current result. The fixture opened the second video’s exact quote from 25.25 to 29.75 seconds and verified its Library destination. It also checked a delayed slide, a revoked profile grant, source and Location isolation, and cancellation of unread slides on disable.

The focused adapter tests passed 29 cases. They include HTML and sitemap discovery with 200 known URLs, a changed RSS page, unchanged text after Atom metadata changes, and a failed item that left the feed. They also cover the website robots rules, public YouTube paging and the existing comment handoff. Eight evidence rendering cases passed. The focused TypeScript check and `git diff --check` passed. The phase integration owns the full build and rollback check.

## Interfaces for 4.4

- Use `studio_knowledge_imports.body_job_id` and `slides_job_id` for direct Library requests. Channel watch intake uses its subject-source binding and video ID in `studio_knowledge_source_cursor`. The cursor’s `source_id` is the Library record ID for channel captures.
- Join `studio_knowledge_changes.receipt->>'sourceIntakeJobId'` to the current part outcome. Use the current change status and undo state for result counts. The outcome records source examination, including a skip reason when applicable.
- The existing evidence resolver returns the channel video’s Library record ID, saved transcription ID, exact quote and native position. Its Location and visibility checks still apply. The result count, review filter and notification work remain in 4.4.
