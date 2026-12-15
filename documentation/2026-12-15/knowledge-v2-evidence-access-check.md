# Member access to Statement evidence

15 December 2026. A disposable check on `e392181b` found a difference between the saved citation viewer and two other Knowledge reads. This is a release blocker. The test used fictional data only. It gives no evidence of an actual disclosure in production.

## Fixture

The [active outline test](../../lib/studio/knowledge-active-outline.db.test.ts) creates two revisions. The second revision keeps the Statement shared and marks its supporting quote restricted. The original fixture used the same text for both. The independent check appended a unique synthetic marker to the restricted quote only. This separates authorized Statement text from restricted evidence.

The check used the final schema from the [disposable routing suite](../../scripts/test-studio-ai-routing.sh) on PostgreSQL 17 with pgvector. It called the server readers as an existing test owner and a separate member of the same Location. The owner reopened both the historical quote and the marked quote.

| Member read | Expected | Observed |
|---|---|---|
| Approved shared Statement | Visible | Visible |
| Saved evidence resolver | Unavailable | Unavailable |
| Numbered evidence links | None | None |
| Full text preview data | No restricted quote | One row with the marker |
| Statement detail and History data | No restricted quote | One row with the marker |

## Acceptance

Filter evidence on the server before counts, pagination and serialization. Apply current access to both [subject previews](../../lib/studio/knowledge-screens-data.ts) and [Statement details](../../lib/studio/knowledge.ts). Keep the shared Statement readable when only the evidence is restricted. Prevent disclosure of source metadata, highlights and evidence identifiers. Preserve the owner's access and the exact older revision. Test mixed shared and restricted evidence, a later visible page, and loss of permission. Repeat the marker check against both returned objects.

## Related release checks

The [numbered link correction](knowledge-v2-statement-bullet-citations.md) passed 136 database tests and 92 focused tests at `ed2f71b8`. The broader synthesis suite still expected the old skip message. The [router](../../lib/ai/routing.ts) excludes personal devices when no authorized subscription owner exists. The [corrected test](../../lib/studio/knowledge-synthesis.test.ts) at `e392181b` supplies a ready personal Mac and explicitly sets background execution. It also checks that no paid fallback runs. All 18 synthesis and routing tests passed. The routing implementation did not change.
