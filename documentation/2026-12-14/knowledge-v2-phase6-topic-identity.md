# Phase 6.1 topic identity verification

Phase 6.1 adds split, merge, rename, move, name and position pins, and Undo to the existing Knowledge subject. Topic history records the actor, changed topic fields and affected Statement placements. Owners and admins can preview and approve structural changes. Unpin an affected topic before approving a change that its pin blocks.

A merge retains the original topic row and resolves its ID inside the subject. It preserves Statement revisions, exact citations, child links and source bindings. A merge or move that changes effective visibility fails. Undo checks the recorded structure and placement versions. An undone split keeps its saved link working through the original topic.

## Evidence

- PostgreSQL 17 restored the Phase 5 synthetic dump and repeated the pre-change control. The [Phase 6.1 SQL assertions](../../studio/tests/knowledge-topic-identity-assertions.sql) then passed. They cover split and Undo, chain resolution, pins on descendants, unrelated branches, replay, stale versions, depth, cycles, Location and subject isolation, restricted reads, adaptive refresh, pending Review, and the legacy reader gate. The coding reader returned the original historical quote and byte range after the merges.
- Five disposable database and transport tests passed. The [outline check](../../lib/studio/knowledge-active-outline.db.test.ts) resolves a saved selection through two merges and reads its history. The [routing script](../../scripts/test-studio-ai-routing.sh) runs these checks after Phase 5.6. A separate run of the Phase 5.3 fixture against the final Phase 5 dump returned `unavailable` at its original start step both before and after the migration. The routing script keeps that fixture at Phase 5.3.
- 66 rendering and Review policy tests passed. The browser fixture used the real topic controls and styles with synthetic data and mocked server actions. At 1280 × 800, keyboard entry opened the actions menu, and a stale restore displayed an inline error. At 390 × 720, a split preview reported one selected Statement. Tab and Shift+Tab stayed in the dialog. Escape returned focus to the topic action. The mobile pin controls showed independent values. The empty and populated mobile views stayed within the viewport.
- Changed-module TypeScript, shell syntax and `git diff --check` passed.

## Integration handoff

Apply migration `20261219257000_knowledge_v2_topic_identity` after Phase 5.6. The typed proposal and decision live in [the screen commands](../../lib/studio/knowledge-screen-commands.ts). Phase 6.4 can pass a proposal through the same preview and approval path. The preview token binds the Location, subject, proposal and current affected state.

Keep the checkout active. Full routing, the canonical build, signed-in acceptance and the production rollback rehearsal remain with the release owner. The [pasted conflict regression](knowledge-v2-phase6-conflict-baseline.md) still gates rollout.

## Project learning after the topic migration

The earlier `unavailable` response came from the continuation capability check. In a disposable copy of the [Phase 5.3 fixture](../../studio/tests/knowledge-project-topic-assertions.sql), add `knowledgeProjectContinuationVersion: 1` to the device report and claim. Keep the existing negative controls and expectations. The [continuation migration](../../prisma/migrations/20261219254000_knowledge_v2_project_continuation/migration.sql) requires this capability. No production code or device setting changed.

On the schema through 20261219257000, the original assertions then passed. A second check required a unique exact snippet for each of the five questions, an approved current Statement with the same subject, ID, revision and text, and a successful resolution of each citation with a nonempty quote. The expected current behavior, reason, unimplemented plan, recent change and unresolved question each ranked first. All six current citations reopened. The prior twelve-entry code quote also reopened after the sixteen-entry change. The [continuation](../../studio/tests/knowledge-project-continuation-assertions.sql) and [local model](../../studio/tests/knowledge-project-ollama-assertions.sql) fixtures passed on the same restored schema.

These queries used the lexical `fts_trigram` route. They measure retrieval and citation availability. They do not measure semantic support, model-generated answers, or learning from a real project.
