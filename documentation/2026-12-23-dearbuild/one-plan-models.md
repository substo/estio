# Choose models for one plan

The [23 December release](plan-release.md) includes these controls. The Mac relay uses the same revision. The [default models](astra-release.md) still apply when the owner leaves the proposal unchanged.

## Owner flow

1. Select **Review plan**. Describe the change and submit it.
2. Read the proposed steps, checks and model recommendations.
3. Optionally open **Change models for this plan**. Select a different model for a step or for verification.
4. Check the changes below the selector. Use **Restore proposed models** to undo all selections before approval.
5. Select **Approve plan with selected models** to start work in the same conversation.

The original proposal stays visible. The approval records the selected models in step order, including verification. The planner does not run again. A choice applies to this plan only. Saved defaults, delegation and planned checks stay unchanged. Push and deployment still require separate approval.

Use **Request changes** for a different scope or sequence. Autonomous tasks still use the planner's choices automatically.

## Get a second opinion before push

After verification passes, open **Get a second opinion before push** in the push review. Choose a model and select **Request second review**. DearBuild asks T3 to start a fresh reviewer in the same task. The reviewer receives the original checks and the exact Git comparison. The previous conclusions stay out of the reviewer instructions.

This option requires a verified plan, a connected relay that supports subagents and space for the review, push and release. It applies before a push. For autonomous tasks, leave automatic push off to keep this choice available.

Check the latest result before pushing. Expand **Earlier passing checks on this commit** to compare the reviews. A new review replaces the earlier pass as the gate for push. A failed check or missing reviewer confirmation stops the task. Push and deployment still need separate approval.

**Verify again** repeats a failed verification with the same model. **Request changes** returns to planning. Neither action lets an earlier pass override the latest review.

## Validation and recovery

The first implementation request must include the complete original proposal. Optional replacements contain one route per step and one verification route. The server checks the original candidate list and the current relay policy. If a selected model becomes unavailable, restore the proposal or choose an available model.

The server constructs the approved model plan and validates the owner's confirmation against it. Later steps validate the stored first approval and the complete sequence against the original plan. A missing or mismatched approval blocks execution with changed models. Keep the receipt wording and model labels stable when reading existing history.

The change adds no database fields or relay permissions. Older web code cannot validate the changed model sequence. Before rollback, let affected tasks finish or pause them. Restore compatible web code before resuming those tasks. Never rewrite the original plan to recover a task.

## Local verification · 23 December 2026

Commit `665f22abc` passed 37 focused checks across 11 files with no skips. Strict TypeScript passed for the seven changed source and test files. All five private Prisma clients validated and generated. The existing Prisma `SetNull` warning remains.

The [phone test](../../app/%28main%29/dearbuild/owner-task-select-models.browser.test.ts) used a 390 px viewport, disposable PostgreSQL, a temporary Git repository, the real handlers and simulated T3 replies. One thread used Astra High for planning. After a restore and two selections, it used Sol Medium for the edit and Astra High for verification. The original proposal and preferences remained unchanged. The test exercised separate push and release approval against local fixtures.

The [sequence checks](../../lib/build/chat-task-checks.test.ts) covered two steps, delegated work, invalid substitutions, a missing confirmation and a held edit. The initial test run exposed two fixture errors. The new browser case now has its own process. The interrupted edit uses the actual held-edit report.

The tests made no live model request. The signed-in production dashboard remains unverified for the Astra release. Safari redirected to sign-in. The Chrome connection timed out.

## Second review verification

Local commit `2d8d4e900` passed 64 tests across 13 files with zero failures or skips. Strict TypeScript passed for all 11 changed code and test files. Five isolated Prisma clients passed validation and generation. The existing Prisma `SetNull` warning remains.

The [passing review](../../app/%28main%29/dearbuild/owner-task-second-review.browser.test.ts) verified a fresh reviewer in the same task at 390 px. The owner selected the model and checked the same commit before a separate push. The [review finding](../../app/%28main%29/dearbuild/owner-task-review-finding.browser.test.ts) blocked both stale and current push attempts. Work showed the latest result. The tests used real handlers, disposable PostgreSQL and temporary Git repositories. Sign-in, T3 and deployment were simulated. No live task ran.

Keep compatible web code available for tasks with second reviews. Older versions do not recognize the approval sequence. This change requires no new database columns, relay grants or model defaults.
