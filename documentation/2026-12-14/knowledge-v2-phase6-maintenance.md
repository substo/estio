# Phase 6.4 subject maintenance

The subject's **Maintenance** control starts an outline comparison, shows due facts with saved evidence, and opens an in-place proposal. Topic History shows the reason, approval method and Undo. The model receives accepted evidence and the decision-maker's confirmed editorial preferences. It can suggest one rename, split, move or merge.

The schedule uses the subject creation authorizer and their current subscription opt-in. It can compare after four material Statement changes and one day between scheduled attempts. Each comparison fits an outline of up to 40 nodes and a sample of up to 48 accepted facts. Affected facts outside that sample require approval. Restricted or device-local subjects use manual review.

A watched-page recheck uses the watch bound to the effective revision's evidence. It records both the effective revision and stored head. Fetching an unchanged page leaves fact confirmation unchanged. Facts without a permitted matching watch remain visible for evidence review. Effective overview changes mark affected topics and their ancestors through the existing summary path.

## Disposable verification

- PostgreSQL 17 with pgvector reproduced the independent due regression. At a simulated 400 days, revision 4 stays effective before and after revision 5 is scheduled for 2099. The corrected due query returns revision 4 in both cases.
- The validity fixture also schedules a future change above a watched fact. Its recheck queues once with effective revision 1 and stored head 2. A disabled watch queues nothing. The recheck keeps both revisions and the earlier confirmation.
- The maintenance fixture uses the same device command, job lease and topic transaction as Studio. It checks Ask AI priority, lease recovery, budget exhaustion, changed subscription permission, pin and preference changes, Ask first, scope, duplicate completion, saved evidence and Undo. It covers split, merge, rename proposals and move. The existing topic, editorial and conflict fixtures replay against the final schema.
- The companion fixture uses fake transport and model output. It verifies the captured prompt and completion envelope. The simulated model output does not measure semantic quality. [Companion fixture](../../lib/studio/companion/knowledge-maintenance.test.ts)
- The existing overview stamped-dependency fixture verifies one stale mark for the affected branch and its ancestor. A second sweep marks zero. [Final-schema regression runner](../../scripts/test-studio-ai-routing.sh)

Signed-in browser checks, owner observation, a full build and a production rollback rehearsal remain for phase integration.

## Quality reporting inputs

Join `studio_knowledge_maintenance_runs` to `studio_jobs` by Location and job ID. Use the job status for failed and cancelled jobs. Each row represents one logical outline comparison. `consent_at` records schedule authorization. Count no-change, pending, stale, dismissed and applied outcomes separately.

Aggregate `studio_knowledge_run_usage` by Location and job before joining to a run. Each lease has a separate receipt. Keep unknown usage separate from zero. The job result stores the comparison outcome and reported usage without the proposal text.

Join `history_id` to `studio_knowledge_structure_history` by Location. The matching command's `request.action` is `maintenance.approved` for explicit approval. A later history row with `reverts` naming that history ID identifies Undo. One `studio_knowledge_maintenance_checks` row records one effective revision linked to a source check job. A watch job can check several facts, and a source check does not establish a confirmation.
