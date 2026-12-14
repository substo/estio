# Phase 4 source baseline

Tested fe2779b8 with synthetic data and injected web responses. No external service, production source, CLI provider or private data was used.

The existing [watch tests](../../lib/studio/knowledge-watches.test.ts) and [import handoff tests](../../lib/studio/worker/import-knowledge.test.ts) passed 9/9 with a dummy DATABASE_URL and tsx --conditions=react-server --test. The worker imports require server resolution and a placeholder URL even when the database is a stub.

The following extra cases reproduce gaps in [web source collection](../../lib/studio/knowledge-watches-web.ts).

- Seed 200 known /docs/000 through /docs/199 URLs. Offer /docs/new from every HTML page and an optional root sitemap. Allow every URL in robots. Carry the returned cursor and frontier into the next call for 16 checks. The collector read 400 pages and 200 distinct URLs. It never visited the sitemap and never queued the new link. Known URLs consume the entire discovery set before the collector checks new links. Keep bounded work per run and prove eventual discovery after saturation.
- Offer an RSS entry pointing to known /docs/001 with a newer publication date. Give the page revised text. The collector read only the feed, never requested the page and returned no partial failure. Check the version even when identity stays the same. Prevent repeat learning when the normalized content is unchanged. Include Atom and feed metadata changes.

The existing scripts/test-studio-knowledge-watches.sh delegates to scripts/test-studio-ai-routing.sh. Run the latter once when both are needed. The script scripts/test-studio-import-priority.sh provides a separate import fixture. Keep live evaluation flags off.

## Result and notification checks

At b33fb0cb the five [notification target tests](../../lib/notifications/targets.test.ts) passed. They cover destination URLs and click handling. The following cases need the destination data and rendered page.

- Undo one of two applied changes. The [count query](../../prisma/migrations/20261219200000_studio_import_knowledge_agent/migration.sql) requires `undone_at IS NULL`. The [applied list](../../lib/studio/knowledge-update-review.ts) filters by status only. The existing [Undo command](../../prisma/migrations/20261218270000_studio_knowledge_topic_structure/migration.sql) records the undo time without changing status. Verify that opening the remaining count shows exactly the active change. History must retain the undone change.
- Follow the same record from both the Library and bell. The [subject page](../../app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/page.tsx) excludes [v2 review rows](../../lib/studio/knowledge-v2-review.ts) when a source filter is active. If the import creates v2 changes, verify the filter includes the matching changes once. Preserve existing legacy review and keep Prev and Next inside the selected import.
- Resolve a proposal during quiet hours before its notification is delivered. The [delivery code](../../lib/studio/import-notifications.ts) reads the recorded payload. Verify that a stale review count does not direct the user to an empty review. Recheck access after revocation. Test both direct and deferred delivery.
- Skip all proposals, then repeat with already known evidence. The [formatter](../../lib/studio/import-knowledge-policy.ts) calls every zero-count outcome already known. Require provenance for that explanation. Distinguish skipped evidence, duplicate confirmation and no accepted changes.

## Transcript navigation after f2dd825c

The database assertions verify a saved quote, transcription ID and exact position after a newer import. The viewer test checks a link ending in `?t=65#transcript`. That link carries only the Library record and integer timestamp. The [destination](../../app/(main)/studio/(tenant)/library/[recordId]/page.tsx) renders the current transcript. [TranscriptLines](../../app/(main)/studio/_components/transcript-lines.tsx) derives its DOM target from the integer second alone. A synthetic check with [timedTranscriptLine](../../lib/studio/source-highlights.ts) gave one target for three different lines starting at second 12. The current [jump action](../../app/(main)/studio/_components/source-sections.tsx) takes the first matching ID or falls back to the section.

For row 4.4, test the destination with two different segments in the same second and a later capture with a different passage at that time. Carry the saved evidence identity through the existing route. Focus the verified segment only when the capture matches. Keep the saved quote, version and position visible when it differs and label the current transcript clearly. Do not fetch a removed original or expose an unauthorized earlier capture. Preserve ordinary search links and exact slide navigation.
