# Knowledge v2 Phase 2, step 8 — isolation and encoder recovery

14 December 2026. **Pass for the disposable SQL and encoder checks.** Tested code at `f727e65a` with migrations through `20261219240000`. Run 4 records the production baseline at `da9a59c1`. This follow-up made no production reads or changes. [Run 4](knowledge-v2-phase2-acceptance-run-4.md)

## Isolation

The test used two synthetic Substo actors with role `member`. Each actor had exactly one Location membership. Scoped calls used `service_role` and the authenticated actor and Location arguments used by Studio. The fixture paired each test device before lowering its actor from fixture admin to member.

| Check | First Location | Second Location |
| --- | --- | --- |
| Resolve own saved citation | 14-day quote and source name | 60-day quote and source name |
| Resolve the other Location's exact saved tuple | Only `{"status":"unavailable"}` | Only `{"status":"unavailable"}` |
| All-subjects lexical search | 11 hits, 0 foreign | 1 hit, 0 foreign |
| All-subjects search with real E5 query vector | 11 hits, 0 foreign | 1 hit, 0 foreign |
| Read supporting section after recovery | 21-day quote, revision 2, exact current evidence ID | 60-day quote, revision 1, exact evidence ID |

The same production-folder question retrieved the local answer in both Locations. The second Location's 60-day result was a deliberately similar passage. The first Location also returned its Juniper Archive subject, which confirmed the all-subjects scope. Both foreign section reads failed with `KA001`. Passing the first Location directly with the second actor failed membership with `42501`. The first actor could still open the 14-day citation as historical. The second actor saw only `unavailable` for both revisions of that Statement.

The all-subjects tool omits retrieval mode from its response. The run supplied the actual query vector to that tool and confirmed both devices were eligible. The scoped hybrid reader independently returned `hybrid_rrf` and a vector rank for each expected local result.

## Recovery

The Mac ran the real pinned `multilingual-e5-small` encoder through `LocalKnowledgeEncoder` and `runKnowledgeEmbeddingBatch`. The encoder verified the model file hashes and ran Python and ONNX offline. The in-process transport validated device command bodies and called the normal SQL functions.

1. Drop the first real encoder result at completion. The queue holds 8 leased passages and 3 queued passages, with 0 vectors written.
2. Age only the disposable worker heartbeat by 120 seconds. Poll returns null and completion returns false. Queue counts stay at 8 leased and 3 queued.
3. Expire the lease in SQL and restore the heartbeat. Submit the first payload and expect SQLSTATE `40001`. Reclaim work with a new lease and submit the old payload again. Expect false.
4. Cancel the reclaimed batch after its native Python process starts. Use the real process runner with input held back and abort after 100 ms. Expect `cli_cancelled` and no completion. Expire that lease, advance the first Location's retention head to revision 2, and resume with the normal encoder.
5. Poll until the queue drains and both generations become active. Submit the stale payload again and expect false. Search and read the revision 2 support.

| Measure | First Location | Second Location |
| --- | ---: | ---: |
| Active generations | 1 | 1 |
| Current passages / stored vectors | 11 / 11 | 1 / 1 |
| Missing current vectors / duplicate passage keys | 0 / 0 | 0 / 0 |
| Queued / leased work after drain | 0 / 0 | 0 / 0 |
| AI usage rows, including reservations | 0 | 0 |

Across both Locations, 5 nonempty claims led to 3 accepted batch completions. No paid calls ran. The disconnect and elapsed heartbeat and lease times were simulated. The native process cancellation and subsequent offline encoding were real. The installed companion stayed running and untouched.

## Reproduce

- Use the SQL fixture setup in [the Studio routing test](../../scripts/test-studio-ai-routing.sh). Use PostgreSQL 17 with pgvector and a fresh private Unix socket with TCP disabled. Verify the socket connection, test DB and role, server major version, and private data directory before loading fixtures. Run the migrations through evidence precision. Skip live, erasure and restore tests.
- Use the [grouped retrieval corpus](../../lib/studio/knowledge-eval/phase2-retrieval.fixture.json). Add three approved, supported, one-passage Statements to its first Location for the backlog. Use the pairing and answer command pattern from [the answer assertions](../../studio/tests/knowledge-answer-assertions.sql). Give the independent member devices only the fixture capabilities needed for the search and E5 paths. No text provider runs.
- Map the injected worker transport to `studio_poll_knowledge_embeddings` and `studio_return_knowledge_embeddings`. Check the work state, generation, passage keys and input hashes before and after the interruption. Compare storage to all current lexical heads and passages, and check `studio_ai_usage` for both Locations.
- Resolve saved evidence with `studio_knowledge_resolve_evidence`. Open a turn with `studio_ask_knowledge` and scope `all`. Claim it through `studio_priority_device_command`. Run `search_knowledge` and `read_section` through `studio_knowledge_agent_device_command`. Compare the first Location's exact citation tuple and Statement ID under both member scopes. Repeat search with and without `_queryEmbedding`.

The test used local membership fixtures and never opened a signed-in production screen. The in-process transport exercised the application worker and SQL, with no HTTP server or physical device disconnect. Erasure and restore were covered by the earlier disposable marker scan and archive replay. This run did not repeat either operation. [Batch F evidence](../2026-12-13/knowledge-v2-phase2-batch-f.md)
