# Knowledge Phase 6 maintenance and quality

Follow [the maintenance scope and acceptance test](knowledge-v2-architecture.md#phase-6--improve-autonomous-maintenance). Use the same synthetic collection for all four rows. Extend its dates and expected results as each row lands. Keep one integration build and production rollback rehearsal for the phase.

## 6.1 Preserve topic identity and history

Source inspection at c890c320 found a saved-link risk. The [tree command](../prisma/migrations/20261218100000_studio_knowledge_base/migration.sql) deletes the source topic on merge. The [Statement migration](../prisma/migrations/20261219215000_knowledge_v2_atomic_apply/migration.sql) adds placement changes but leaves that deletion in place. The [subject page](../app/%28main%29/studio/%28tenant%29/knowledge/subjects/%5BsubjectId%5D/page.tsx) returns notFound when the selected ID is absent. The existing editor changes the selection for the person who performs the merge. Check a previously saved selection in an independent session.

Extend the tree command, [screen commands](../lib/studio/knowledge-screen-commands.ts), subject controls and [in-place Review](../lib/studio/knowledge-v2-review.ts). Resolve former IDs inside the authorized subject. Keep one existing page route. Do not introduce HTTP redirects or URL aliases. Preserve the source identity and placement history on merge. Record each Statement placement on split. Distinguish name and position pins from pinned brief text. Recheck pins and expected versions at apply and Undo. Keep edits, proposals, source bindings, exact historical citations and affected ancestor summaries consistent.

Test a split, rename, chained merge, move, stale approval, replay and Undo. Include pinned descendants and unrelated branches. Test cycles, depth, cross-subject and cross-Location requests. Verify that restoring a placement cannot overwrite a later edit or reveal restricted evidence.

## 6.2 Learn editorial preferences

Keep observations separate from confirmed rules. Use accepted edits, repeated skips, reversals and explicit instructions. Reuse existing [triage controls](../lib/studio/knowledge-triage-policy.ts) where their scope matches. Show the user why a suggestion appeared. Support inspect, edit and forget. Avoid retaining private source text in patterns. Respect erasure and prevent forgotten observations from immediately recreating the same suggestion.

Exercise the next learning prompt with a confirmed preference. Then edit it and forget it. Compare another member, subject and Location. Confirm that a preference cannot change source access, routing, spending, review rules or publication authority.

## 6.3 Resolve conflicts and track freshness

Use the [contradiction and freshness rules](knowledge-v2-architecture.md#73-contradictions). Separate source check time, Statement confirmation and effective dates. Include overlapping and disjoint dates, separate editions, owner corrections, equal-authority disputes and unsupported claims. Keep both supported scopes. Send unresolved disputes to the subject. Verify current and historical Ask AI answers and retained evidence after resolution and Undo.

Advance the fixture clock across several days. Check the same source twice without confirming any fact. Confirm one fact with new evidence. Verify that only its confirmation changes. Compare due dates for stable and volatile material.

## 6.4 Run maintenance and measure results

Reuse scoped jobs, budgets, authorization, lease recovery, adaptive refresh and [summary cascades](../lib/studio/knowledge-cascades.ts). Compare the existing outline before proposing changes. Run wider maintenance on accumulated work. Test an unchanged pass, an interrupted pass, duplicate completion, revocation and budget exhaustion. Recheck pinned topics and preference changes between proposal and application.

Use [§17](knowledge-v2-architecture.md#17-how-i-would-measure-quality) for the measures and targets. Show the denominator, evaluation window and missing data. Separate exact quote position from actual claim support. Use independently labeled cases for semantic quality. Keep unmeasured rates distinct from zero. Report automatic reversals, edits, rejections, useful change cost, imported duration, structural churn and provider recovery when the records support them.

## 6.5 Acceptance

Reuse the overlapping import collection. Reopen pre-merge links and saved citations, inspect automatic changes, verify the next proposal reflects accepted corrections and restore an earlier version. Record simulated time separately from actual elapsed time. Keep signed-in acceptance and the owner's multi-day observation separate from disposable results.
