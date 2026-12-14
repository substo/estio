# Phase 6 conflict and effective date regression

**Hold deployment of 7448ae80.** The final Phase 5 schema rejects an ordinary pasted contradiction before the agent can save it for Review. Production da9a59c1 precedes the failing project validation. The tests used synthetic data on disposable PostgreSQL 17.10 and pgvector. No live job ran.

## Reproduction

Restore the [Phase 5 test database](knowledge-v2-phase6-topic-baseline.md). In a transaction, enable the v2 reader for the fixture. Use a new synthetic owner, subject and permitted device. Set the subject to Automatic. Adapt [the existing paste fixture](../../studio/tests/knowledge-atomic-apply-fixture.sql) to the current access capabilities and [metered completion](../../studio/tests/knowledge-run-budget-assertions.sql). Send a paste checkpoint with the final usage receipt. Replay each completion with the same lease and payload.

1. Add “An orchard permit costs six credits.” in the Permits topic.
2. Confirm it with “The price of an orchard permit is six credits.” Read the accepted revision and its citations.
3. Use a third paste with “Our second guide says an orchard permit costs ten credits.” Search and read the complete current Statement. Stage Revise against revision 2 with the new quote and cited reading levels.

| Third paste | Observed result |
|---|---|
| Explicit conflict flag | KA003 rejected the proposal in the shared project claim check. It never reached Review. |
| Same request without the flag on a fresh fixture | Automatic accepted revision 3 with zero pending conflicts. |
| Plain revision with effectiveDate 2025-03-01 | The proposal receipt retained the date. The current head did not contain it. Its valid_from date did not match. |

Each run confirmed two independent citations on revision 2. Repeating the successful completions did not duplicate the revision. The control demonstrates the importance of preserving the conflict flag. Removing the flag would let a disputed correction replace accepted information.

## Fix and gate

The [paste validator](../../prisma/migrations/20261219214000_knowledge_v2_paste_proposals/migration.sql) allows conflict only on a revision and calls the shared validator. The [project topic migration](../../prisma/migrations/20261219253000_knowledge_v2_project_topics/migration.sql) rejects both projectClaim and conflict for every non-project topic job. The earlier atomic apply and review fixtures run before that migration. Add a forward migration and run regression tests **after the full migration chain**. Keep the existing project authority checks. Reject forged project fields on paste jobs and invalid conflict operations. Verify the ordinary paste creates exactly one pending conflict, keeps revision 2 current, supports explicit resolution and preserves history on Undo.

Test date semantics separately. Keep the observation time, effective period, fact confirmation and source check distinct. Verify effective dates and current versus historical evidence in the authorized reader and Ask AI. Avoid inferring old effective dates from import or check time.
