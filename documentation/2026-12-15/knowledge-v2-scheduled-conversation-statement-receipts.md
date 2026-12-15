# Scheduled conversation Statement receipts

15 December 2026. Local candidate based on `b4b999a7`. The last recorded live revision is `4c91a9f7` with Companion 85.

The [release gate](knowledge-v2-companion-86-release.md) reproduced SQLSTATE `23503` after the broker staged a revision for a v2-only Statement. Migration [20261219269000](../../prisma/migrations/20261219269000_knowledge_v2_scheduled_conversation_receipts/migration.sql) admits scheduled Statement changes through existing v2 Review. They still require approval. Mixed receipts commit in one transaction. Topic creation and supported legacy moves keep the structural path. The proposal tool rejects a standalone move of a v2-only Statement before finalization.

## Local verification

- The [broker regression](../../studio/tests/knowledge-conversation-watch.db.test.ts) stages a real revision through the MCP socket and device commands. It also checks Add, Confirm, Merge, Link, conflict Review and a structural proposal in the same receipt.
- A concurrent head change after staging rolls back the earlier writes and metering. The watch keeps its saved position. One retry completes from that position. Repeated device acknowledgement and an unchanged scheduled check create zero duplicate changes.
- In-place Review returns the before text and exact quotes under the authorizing account. Keep appends the changed revision. Undo appends a restoration. Both old and new exact citations remain readable. The new citation stores an independent excerpt, conversation position and watch erasure provenance.
- The disposable routing suite passed all 134 tests and its SQL assertions on PostgreSQL 17.10 with pgvector 0.8.0. It covers existing thread, topic, Library, paste and project paths. The 66 focused tests, strict TypeScript check and Git whitespace check also passed.

## Release handoff

The release owner owns independent review, canonical integration and deployment. Verify Companion 86 readiness on the idle paired Mac before the first schedule sweep. Verify the saved production position advances once and that a signed-in reviewer can open the resulting Review items. Keep the active task checkout.
