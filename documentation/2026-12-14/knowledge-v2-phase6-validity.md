# Phase 6.3 conflict, validity and freshness

The pasted conflict blocker reproduces before migration `20261219258000`. The forward fix binds the exception to the leased paste and its comparison. Final-schema tests reject forged project fields and a conflict flag on Add. The project Ollama assertions still pass.

Review shows the accepted text and citations alongside the proposal. A decision-maker can keep the proposed fact or keep the current fact. The final-schema test covers both choices, exact Undo, replay, stale Keep and a member's attempt to claim owner authority. The agent skips unsupported assertions. SQL verifies exact citation positions, expected revisions and application authority. The test scripts use synthetic agent decisions, so they do not measure semantic accuracy.

## Dates and freshness

The Statement stores the applicable scope and effective period on its revision effect. The end day is exclusive. A supported newer value can revise the same fact. Separate scopes and disjoint periods keep separate Statements. An exact older revision remains available in history. Existing accepted receipt dates are recovered without inferring dates from publication, import or check time.

Ask AI and overview synthesis read the applicable accepted revision. A dated Ask AI claim reuses its search date and exact revision. SQL verifies its evidence again at completion. The subject shows scheduled, expired and due facts, along with effective and confirmation dates in Full text. Watch settings show the source's check time separately.

The default refresh intervals are 7 days for volatile facts, 30 days for standard facts and 180 days for stable facts. Spaced confirmations extend the interval up to three times its base. A revision resets the interval. Two checks of the same watched page left its cited fact's confirmation unchanged. An explicit Confirm advanced only its target's confirmation, and a repeated paste quote was rejected.

Phase 6.4 can call `studio.studio_knowledge_due_facts(location, app, actor, subject, now, limit)` for Statement IDs, expected revisions, topic IDs and due times. It must authorize the source and route before dispatch. `studio.studio_knowledge_due_effective_overviews(location, app, actor, subject, limit)` returns saved unpinned topics whose Statement dependencies changed solely through applicability. Reuse the existing affected-overview command and quiet window for these topics.

## Verification

- Changed-module TypeScript checking and 109 focused companion, review, prompt and rendered UI tests passed. Final-schema erasure-client and paste lifecycle assertions passed.

- Restored the synthetic PostgreSQL 17 baseline. Applied migrations 57000 through 60000. Ran the [conflict regression](../../studio/tests/knowledge-phase6-conflict-assertions.sql), [validity regression](../../studio/tests/knowledge-phase6-validity-assertions.sql), [project Ollama assertions](../../studio/tests/knowledge-project-ollama-assertions.sql), [topic identity assertions](../../studio/tests/knowledge-topic-identity-assertions.sql) and [overview assertions](../../studio/tests/knowledge-batched-synthesis-assertions.sql).
- Ran the dated control before the validity migration. On the final schema, the accepted date became readable and its confirmation remained unknown.
- The validity fixture opened current and historical Ask AI claims through the device tools, rejected a date stripped from historical evidence, completed a dated owner decision, preserved exact historical citations after Undo and excluded scheduled or expired facts from the current overview. It advanced the due-work clock by eight days. PostgreSQL check and confirmation timestamps came from the actual fixture run.
- Full build, full routing suite, signed-in browser acceptance and production rollback remain for integration. The checkout stays active.
