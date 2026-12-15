# Conversation Statement receipt review

15 December 2026. Local candidate based on `fb50aafc`. The last recorded live revision is `4c91a9f7` with Companion 85.

The [release gate](knowledge-v2-companion-86-release.md) reproduced SQLSTATE `23503` after the broker staged a revision for a v2-only Statement. [Migration 20261219269000](../../prisma/migrations/20261219269000_knowledge_v2_scheduled_conversation_receipts/migration.sql) routes scheduled, named-thread and topic Statement proposals through the v2 writer.

- Scheduled checks honor saved source and subject modes. An explicit watch choice of Ask first stays in effect. Mixed receipts follow their strictest source. Protected changes become conflicts for a decision-maker. Quick tests and local-only inputs retain review safeguards.
- Named threads hold proposals until the final checkpoint. Subsequent batches can supersede earlier drafts. Topic runs retain their topic scope and require Review.
- The broker requests a longer quote when the same passage appears more than once in a part. Cross-turn citations keep their exact text, endpoint positions and conversation identities.
- Topic creation uses structural Review. Conversation runs keep existing Statements in their current topics. Standalone Statement placement has no v2 review command.

## Local verification

The [broker regression](../../studio/tests/knowledge-conversation-watch.db.test.ts) uses the simulated native CLI, the Unix-socket MCP broker and leased device commands. It exercises high read fan-out, automatic Add, Ask first, mixed evidence, code and owner authority, restricted facts, exact citations and Undo. It also covers deferred thread publication, supersession, scoped topic Review and cross-speaker quote ambiguity.

A concurrent change after staging rolled back admission and metering. The watch resumed at the saved position and advanced once. Repeating device acknowledgement or collection created no duplicate effects. The fixture recorded zero paid usage.

The two dense batches covered 18 and 15 turns. They retained 6,405 and 17,596 context bytes after completion. The final focused batch covered two turns and retained 12,106 bytes. The retry covered 23 turns and retained both exact cross-turn endpoints.

The fresh disposable PostgreSQL 17.10 and pgvector 0.8.0 routing run passed all 134 tests and its SQL assertions. All 65 focused tests passed. Strict TypeScript on changed modules and `git diff --check` passed. Verification used synthetic data and a simulated native CLI. The full build, migration rehearsal, and signed-in review remain release checks.

## Release handoff

The release owner owns the tracker, migration rehearsal and canonical integration. Confirm readiness on Companion 86 before the first schedule sweep. Verify the saved production position advances once and that a signed-in reviewer can open the resulting Review items.

Only the release owner deploys the clean, freshly fetched canonical tip with `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`. Keep the task checkout active.
