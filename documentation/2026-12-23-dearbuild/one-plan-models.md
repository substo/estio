# Choose models for one plan

Local work on `test/dearbuild-phase-1` starts from the [23 December release](astra-release.md). These controls are pending deployment.

## Owner flow

1. Select **Review plan**. Describe the change and submit it.
2. Read the proposed steps, checks and model recommendations.
3. Optionally open **Change models for this plan**. Select a different model for a step or for verification.
4. Check the changes below the selector. Use **Restore proposed models** to undo all selections before approval.
5. Select **Approve plan with selected models** to start work in the same conversation.

The original proposal stays visible. The approval records the selected models in step order, including verification. The planner does not run again. A choice applies to this plan only. Saved defaults, delegation and planned checks stay unchanged. Push and deployment still require separate approval.

Use **Request changes** for a different scope or sequence. Autonomous tasks still use the planner's choices automatically.

## Validation and recovery

The first implementation request must include the complete original proposal. Optional replacements contain one route per step and one verification route. The server checks the original candidate list and the current relay policy. If a selected model becomes unavailable, restore the proposal or choose an available model.

The server constructs the approved model plan and validates the owner's confirmation against it. Later steps validate the stored first approval and the complete sequence against the original plan. A missing or mismatched approval blocks execution with changed models. Keep the receipt wording and model labels stable when reading existing history.

The change adds no database fields or relay permissions. Older web code cannot validate the changed model sequence. Before rollback, let affected tasks finish or pause them. Restore compatible web code before resuming those tasks. Never rewrite the original plan to recover a task.

## Local verification · 23 December 2026

Commit `665f22abc` passed 37 focused checks across 11 files with no skips. Strict TypeScript passed for the seven changed source and test files. All five private Prisma clients validated and generated. The existing Prisma `SetNull` warning remains.

The [phone test](../../app/%28main%29/dearbuild/owner-task-select-models.browser.test.ts) used a 390 px viewport, disposable PostgreSQL, a temporary Git repository, the real handlers and simulated T3 replies. One thread used Astra High for planning. After a restore and two selections, it used Sol Medium for the edit and Astra High for verification. The original proposal and preferences remained unchanged. The test exercised separate push and release approval against local fixtures.

The [sequence checks](../../lib/build/chat-task-checks.test.ts) covered two steps, delegated work, invalid substitutions, a missing confirmation and a held edit. The initial test run exposed two fixture errors. The new browser case now has its own process. The interrupted edit uses the actual held-edit report.

The tests made no live model request. The signed-in production dashboard remains unverified for the Astra release. Safari redirected to sign-in. The Chrome connection timed out.
