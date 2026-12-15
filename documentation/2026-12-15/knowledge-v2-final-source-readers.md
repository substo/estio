# Project and channel evidence on the final schema

15 December 2026. Release candidate `6841c700`. These checks used one disposable PostgreSQL 17 cluster with pgvector. No live source, provider, publication or production connection was required.

## Results

| Synthetic source | Approved Statements | Current citations | Earlier citations |
|---|---:|---:|---:|
| Watched channel | 4 | 5 | 1 |
| Orchard project | 6 | 7 | 1 |

All 14 saved quotes matched their evidence rows. Each owner could reopen the exact revision. Requests using the other Location and its valid owner returned zero quotes. A request using an actor outside that Location returned 403. The current Full text and History pages returned the expected evidence IDs for every Statement.

The channel fixture kept independent support for the same fact from two videos. The [Library reader](../../lib/studio/saved-transcript-citation.ts) selected line zero for the saved passage at 25.25 to 29.75 seconds. A mismatched record version returned the saved quote with no line selection. A different record ID returned no result.

The five Orchard queries ranked the expected current behavior, reason, unimplemented proposal, change and open question first. The five results had six exact citations. The separate Transport Statement accounts for the seventh current project citation. The older code quote with a limit of twelve still opened after the limit changed to sixteen.

The [draft](../../studio/tests/knowledge-phase7-subject-creation-assertions.sql), [CRM](../../studio/tests/knowledge-phase7-crm-lookup-assertions.sql) and [Website](../../studio/tests/knowledge-phase7-website-assertions.sql) SQL tests also passed. All three transactions rolled back. The approved Website snapshot stayed the same after a private change. New approval updated the public copy. Withdrawal removed it from the public result.

## Method and limits

1. Use the [routing suite](../../scripts/test-studio-ai-routing.sh) through migration `20261219271000`. Keep the [channel fixture](../../studio/tests/knowledge-phase4-external-sources-assertions.sql) in the disposable storage database. Leave both live flags off.
2. Run a temporary copy of the [project fixture](../../studio/tests/knowledge-project-topic-assertions.sql) after the last migration. Add `knowledgeProjectContinuationVersion` set to 1 to both the device report and the claim. Keep the fixture's negative controls. Commit only inside that disposable database so the application reader can connect. Check the v2 reader is enabled and PL/pgSQL assertions are on.
3. Use the test database and synthetic owner identity in the [outline test](../../lib/studio/knowledge-active-outline.db.test.ts) setup. Stub the optional erasure-owner lookup to return null. Compare the preview and detail IDs with each approved head. Convert revision numbers to integers for the JSON interface. Compare each saved quote with the result from `getSavedEvidence`. Check the other Location through the SQL resolver.
4. Repeat the fixture queries with `studio_search_knowledge_hybrid`. Require the first result to match the approved ID, revision and text. Resolve each returned evidence reference. Stop the cluster and verify removal of its data directory.

The search route was `fts_trigram`. This checks lexical ranking, application data access and saved positions. It does not measure generated answer quality, real channel playback, signed-in publication or real repository learning. The owner limited new test sources to disposable data.
