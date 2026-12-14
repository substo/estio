# Effective dates across Knowledge consumers

## Result at 1ca17911

The original pasted contradiction now reaches Review. It leaves revision 2 current with two citations. The independent dated test also recovered 1 March 2025 in the accepted revision and on the Statement. Both new SQL regressions and the five project queries passed on the same restored schema.

An additional check found a release issue. The current coding-agent overview, topic and draft research readers return an expired fact and a future revision as ordinary approved evidence. The test uses a fictional orchard. It found no cross-Location disclosure. No production service ran.

## Reproduce

Use the [validity fixture](../../studio/tests/knowledge-phase6-validity-assertions.sql) on a fresh PostgreSQL 17 database with all migrations through 20261219260000. Insert the check after the fixture schedules the 2099 price and verifies the overview. At that point revision 4 is effective. Revision 5 starts on 1 January 2099. The separate 2024 price expired on 1 January 2025.

Issue an admin grant for the fixture subject via `studio_manage_knowledge_coding_grant`. Call `studio_read_knowledge_coding_grant` for the two operations below. Compare with the [draft tool](../../lib/studio/agent-tools.ts) SQL function and the shared Knowledge reader. Use “orchard permit” for the searches. Check the exact text of the three prices and match the revision by Statement ID.

| Reader | Effective price | Future price | Expired price |
|---|---|---|---|
| Shared search via studio_knowledge_read | Revision 4 | Absent | Absent |
| Coding read_overview | Absent | Revision 5 | Present |
| Coding read_topic | Absent | Revision 5 | Present |
| Draft search via studio_search_knowledge | Absent | Present | Present |

## Release checks

Use the effective accepted revision across current reads. The [coding reader](../../prisma/migrations/20261219256000_knowledge_v2_coding_reader/migration.sql) requires the stored head revision even when the shared reader selects an earlier revision. Check decision search, pagination, topic identity, current authority, current citation access and stale derived text. A future revision must not cause the current fact to disappear. A historical citation with an explicit authorized address must continue to reopen. Preserve management views that clearly label expired and scheduled evidence.

Test the real draft search and supporting tools with the same data. Extend the [Phase 7 acceptance cases](knowledge-v2-phase7-consumer-baseline.md) to cover scheduled and expired material in new drafts, CRM context, and public previews. Run the new checks at the end of the migration chain.
