# Knowledge Phase 6 maintenance and quality

Follow [the maintenance scope and acceptance test](knowledge-v2-architecture.md#phase-6--improve-autonomous-maintenance). Use the same synthetic collection for all four rows. Extend its dates and expected results as each row lands. Keep one integration build and production rollback rehearsal for the phase.

## 6.1 Preserve topic identity and history

Source inspection at c890c320 found a saved-link risk. The [tree command](../prisma/migrations/20261218100000_studio_knowledge_base/migration.sql) deletes the source topic on merge. The [Statement migration](../prisma/migrations/20261219215000_knowledge_v2_atomic_apply/migration.sql) adds placement changes but leaves that deletion in place. The [subject page](../app/%28main%29/studio/%28tenant%29/knowledge/subjects/%5BsubjectId%5D/page.tsx) returns notFound when the selected ID is absent. The existing editor changes the selection for the person who performs the merge. Check a previously saved selection in an independent session.

Extend the tree command, [screen commands](../lib/studio/knowledge-screen-commands.ts), subject controls and [in-place Review](../lib/studio/knowledge-v2-review.ts). Resolve former IDs inside the authorized subject. Keep one existing page route. Do not introduce HTTP redirects or URL aliases. Preserve the source identity and placement history on merge. Record each Statement placement on split. Distinguish name and position pins from pinned brief text. Recheck pins and expected versions at apply and Undo. Keep edits, proposals, source bindings, exact historical citations and affected ancestor summaries consistent.

Test a split, rename, chained merge, move, stale approval, replay and Undo. Include pinned descendants and unrelated branches. Test cycles, depth, cross-subject and cross-Location requests. Verify that restoring a placement cannot overwrite a later edit or reveal restricted evidence.

## 6.2 Learn editorial preferences

At 7448ae80 a disposable PG17 check extended the [Ollama fixture](../studio/tests/knowledge-project-ollama-assertions.sql) with one saved subject triage rule. The triage reader returned the rule. Neither of the two overview claims nor either topic claim included it. These rules select relevant items for review. Keep that behavior independent of editorial instructions. The companion currently sends goal, lenses and project preferences through separate fields.

Exercise [the existing attributed review cases](../studio/tests/knowledge-phase2-review-assertions.sql). Count a repeated request once. An automatic dismissal of a repeated identical input is not a second user choice. Use independent human decisions to identify a repeated pattern. Include an edit followed by Undo and verify that the reversal changes the suggestion. Check both the compact Ollama prompt and the subscription prompt. The erasure command can suppress a change without deleting its row. Ensure that any dependent observations or suggested text become unavailable too.

Keep observations separate from confirmed rules. Use accepted edits, repeated skips, reversals and explicit instructions. Reuse existing [triage controls](../lib/studio/knowledge-triage-policy.ts) where their scope matches. Show the user why a suggestion appeared. Support inspect, edit and forget. Avoid retaining private source text in patterns. Respect erasure and prevent forgotten observations from immediately recreating the same suggestion.

Exercise the next learning prompt with a confirmed preference. Then edit it and forget it. Compare another member, subject and Location. Confirm that a preference cannot change source access, routing, spending, review rules or publication authority.

## 6.3 Resolve conflicts and track freshness

Use the [contradiction and freshness rules](knowledge-v2-architecture.md#73-contradictions). Separate source check time, Statement confirmation and effective dates. Include overlapping and disjoint dates, separate editions, owner corrections, equal-authority disputes and unsupported claims. Keep both supported scopes. Send unresolved disputes to the subject. Verify current and historical Ask AI answers and retained evidence after resolution and Undo.

Advance the fixture clock across several days. Check the same source twice without confirming any fact. Confirm one fact with new evidence. Verify that only its confirmation changes. Compare due dates for stable and volatile material.

## 6.4 Run maintenance and measure results

### Verified controls at 5e7ce98b

The [validity fixture](../studio/tests/knowledge-phase6-validity-assertions.sql) returns revision 4 as the effective price before and after the 2099 revision is scheduled. Advance the test clock by 400 days. Revision 4 remains effective and its refresh deadline has passed. The due list contains it once before scheduling and zero times afterward. The [due query](../prisma/migrations/20261219259000_knowledge_v2_statement_validity/migration.sql) uses the stored head. Fix this when connecting maintenance. Select the applicable revision at the requested time. Check both the current effective revision and the stored head before committing anything. A refresh must preserve a later scheduled change. An unavailable source must leave the check unconfirmed.

The [dispute fixture](../studio/tests/knowledge-phase6-conflict-assertions.sql) produced the following counts on a disposable PG17 replay. Use these as independent controls for quality reporting.

| What the records count | Observed |
|---|---|
| Jobs, usage receipts | 6 jobs and 6 receipts |
| Input, cached input, output | 2,406 input including 30 cached, plus 600 output. Total 3,006 tokens. |
| Automatic applications | 1 Add and 2 Confirm |
| Disputed revisions | 1 pending, 1 dismissed, 1 accepted then undone |
| Changes including Undo | 7 |
| Effects and affected Statements | 5 effects on 1 Statement |
| Rows after joining each effect to all revision evidence | 9 |

Count decisions, applications, effects, citations, and distinct Statements separately. The owner reversal in this fixture is a reversal of a human decision. It must not count as an automatic reversal. Aggregate usage before joining effects or evidence. The synthetic paste has no video duration. Its tokens per video hour are unavailable. The input values are scripted test receipts.

### Integration

Reuse scoped jobs, budgets, authorization, lease recovery, adaptive refresh and [summary cascades](../lib/studio/knowledge-cascades.ts). Compare the existing outline before proposing changes. Run wider maintenance on accumulated work. Test an unchanged pass, an interrupted pass, duplicate completion, revocation and budget exhaustion. Recheck pinned topics and preference changes between proposal and application.

Use [§17](knowledge-v2-architecture.md#17-how-i-would-measure-quality) for the measures and targets. Show the denominator, evaluation window and missing data. Separate exact quote position from actual claim support. Use independently labeled cases for semantic quality. Keep unmeasured rates distinct from zero. Report automatic reversals, edits, rejections, useful change cost, imported duration, structural churn and provider recovery when the records support them.

Use the [20 Orchard cases and measurement notes](knowledge-v2-eval/README.md#phase-6-quality-controls) for the labeled replay. Verify known error rates with missing and deliberately wrong answers. Keep expected labels outside the provider input.

## 6.5 Acceptance

Reuse the overlapping import collection. Reopen pre-merge links and saved citations, inspect automatic changes, verify the next proposal reflects accepted corrections and restore an earlier version. Record simulated time separately from actual elapsed time. Keep signed-in acceptance and the owner's multi-day observation separate from disposable results.
