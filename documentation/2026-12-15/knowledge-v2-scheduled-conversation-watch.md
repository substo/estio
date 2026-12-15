# Scheduled conversation watch verification

15 December 2026. Phase 5.4 follow-up to the [production rollout](knowledge-v2-production-rollout.md).

On the disposable release schema, a fresh Companion 84-shaped heartbeat passed the report sanitizer. The hosted collector passed null record and URL arguments through Prisma. PostgreSQL then rejected device selection with `KW004`. Prisma preserved the SQLSTATE, and the watch saved the specific Mac message. The job still used the generic `knowledge_watch_collection` code. The production record alone cannot identify the cause of the nine earlier failures.

The retired `knowledgeLocalProjectVersion` check also blocked the Mac's claim after dispatch. The [forward migration](../../prisma/migrations/20261219268000_knowledge_v2_scheduled_conversation_collection/migration.sql) uses the current repository and conversation capabilities at both gates. It rechecks checkout approval on collection replay, lease extension and completion. The collector stops before saving evidence if it receives an old non-agent result. Mac readiness failures now record `knowledge_watch_mac_unavailable`.

The [integration test](../../studio/tests/knowledge-conversation-watch.db.test.ts) passed on PostgreSQL 17.10 and pgvector 0.8.0. It restored the synthetic baseline through migration 56000, applied the release migrations through 67000, then applied the fix. The test used the real hosted collector, sanitized heartbeat, scheduled device claim and device completion commands. It simulated the Mac's collection and comparison outputs.

- A missing checkout approval failed early, recorded the Mac error and kept the cursor. A later check recovered after the approval returned.
- A missing conversation capability blocked the claim. Removing the checkout from the report blocked lease extension and completion. Revoking the author's membership cancelled collection and invalidated the hosted check.
- A disabled Knowledge agent prevented collection. Unavailable Codex left comparison waiting. The ready device then claimed the comparison with the saved Codex route and a metered lease with zero paid allowance.
- One comparison completed and advanced the saved position. An unchanged retry reused that position and created no new comparison.

All 89 focused tests passed. They covered device policy, watches, companion collection, the Knowledge agent and AI routing. The TypeScript check of the changed files passed. The full routing suite and physical paired-Mac acceptance remain release gates. Companion 84 already supplies the required capabilities. This fix requires a server release.
