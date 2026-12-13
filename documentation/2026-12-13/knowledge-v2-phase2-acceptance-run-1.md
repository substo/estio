# Knowledge v2 Phase 2 production acceptance, run 1

Tracker 2.10, 13 December 2026. **Blocked at the routing preflight.** The shared production version endpoint returned build `ots3nLzxy_XKTLxKNjBzV`, which the release record maps to `deccb648`. Scoped Studio commands used the paired Substo owner membership from Phase 1 run 4.

## Verified

- The Knowledge v2 reader gate and owner decision-maker check both returned true.
- Companion 75 reported healthy, answer contract 2 and `e5-onnx-cpu-v1`. Active generation `c8b969ac` used 384 dimensions. All 94 Location embedding work rows were completed. No Harbour Library query ran, so the active generation does not establish the retrieval mode or recall for this fixture.
- The scoped create command saved one root named `Harbour Library test`, ID `e52c2ec4-b38f-4005-a127-cec81404955a`. It has zero child topics. Reuse this root for setup. No synthetic source text was submitted.
- The fixture had zero queued jobs and zero model or encoder calls. The Location recorded zero Studio AI usage rows, zero reserved micros and zero cost micros during the creation check.
- Production had zero journal installations and zero erasure requests. Use the disposable recovery evidence in [Phase 2 integration](knowledge-v2-phase2-integration.md#recovery).

## Reproduce the routing blocker

Evaluate `studio_knowledge_agent_route` for the fresh paired device under the same owner scope and project only the candidate kinds. The live order was `device_codex`, then `device_claude`. The [setup command](../../prisma/migrations/20261219218000_knowledge_v2_subject_outline/migration.sql#L39) has no per-request provider argument. The [companion route loop](../../lib/studio/companion/route.ts#L55) can enter Claude when Codex has no capacity, fails readiness or receives a rate-limit rejection before generation. The [paste claim](../../prisma/migrations/20261219213000_knowledge_v2_paste_sections/migration.sql#L97) takes its route from the paired device at claim time.

Resume with an existing or explicitly authorized supported route that admits Codex alone for the full run. Confirm that the device still reports the local E5 profile. The run did not change settings, pairing or credentials.

## Remaining acceptance

| Plan step | Evidence gap |
| --- | --- |
| 1 | Ask AI setup, generated hierarchy and subject rail. |
| 2 | Import A, separate B, reading levels, indexing, and four initial overview generations. |
| 3 | All three paraphrases, retrieval mode, clause support, verified quotes and one saved citation address. |
| 4 | Partial, missing and conflicting evidence, including the pending conflict. |
| 5 | Authority controls, attributed decision, Discuss, edit, Keep, Undo and Skip. |
| 6 | Sixteen-day correction, three affected overviews, stable Reading room generation, three fresh answers and twelve-day history. |
| 7 | Original A preview, Bin, Restore, fresh retention preview, Delete forever and historic citation reopen. The required correction and saved citation were absent. |
| 8 | Second-Location citation and all-subjects search. The paired owner had zero other Substo owner memberships. No second authorized test session was established. Production erasure and device interruption were outside this run's scope. |

The §16 gate remains open. Zero phrasings and zero citations were scored. No cross-Location disclosure rate was measured. Signed-in owner checks still include the subject rail and category clearing, citation viewer, Learn from a source action, Review Prev/Next and rail highlight, full-width diff, keyboard focus, automatic-change History, exact change from a header notification, and mobile dark mode. The original deletion and retention UI also remain unverified.
