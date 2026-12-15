# Knowledge review and notification checks

15 December 2026. Comparison base `e812841a` with the Companion 87 release note at `6082ff77`. The [scheduled import](knowledge-v2-companion-87-live.md) is due later today. These checks do not change production or depend on the retry.

## Review navigation at 205 pending changes

The [review query](../../lib/studio/knowledge-v2-review.ts) orders pending proposals by creation time and ID. It selects a maximum of 200. The separate count reads the full set. The [subject page](../../app/(main)/studio/(tenant)/knowledge/subjects/[subjectId]/page.tsx) uses the length of the limited list for the Review total. It can load a detail directly by receipt ID even when that receipt is outside the list. The [navigation helper](../../lib/studio/knowledge-update-review-policy.ts) then falls back to the first local item.

I ran the real list, count and navigation functions with synthetic access and a query adapter. The adapter supplied 205 pending additions to a single subject in stable order. It applied the bound limit from the generated SQL. The table uses one-based positions. A dash means no link. This check covers the data and navigation functions. It does not measure rendered layout or database latency.

| Selected proposal | Total shown | Toolbar position | Prev | Next |
|---|---:|---:|---:|---:|
| 199 | 200 | 199 | 198 | 200 |
| 200 | 200 | 200 | 199 | — |
| 201 | 200 | 0 | — | 2 |
| 205 | 200 | 0 | — | 2 |

The count function returned 205. A correct traversal must reach all 205 without requiring earlier decisions. Check deep links, both directions, a decision at the old boundary and a stale or inaccessible receipt. Keep the 14-day, 20-item Recent view separate from pending work. Preserve import restrictions, the highlighted topic, keyboard navigation and the existing subject page. Avoid loading hundreds of full receipts to render one proposal.

## Two different notification paths

- **A comparison stopped.** Read-only counts from the live jobs, notice queue and in-app deliveries matched three failed comparisons with three processed stop notices and three bell entries. The period covered the first failure on Companion 84 through the restart on Companion 87. The parent watch jobs did not add duplicate alerts. This confirms delivery records. Opening a notice in a signed-in session remains unverified.
- **A CLI changed.** The [scheduled delivery query](../../lib/studio/knowledge-cli-notifications.ts) limited results to the first 50 before checking previous deliveries, membership, preferences and quiet hours. Those devices continue to report each heartbeat. A later check can remain outside the selected set on every sweep. Verify the fix with more than 50 earlier checks and a second eligible user. Confirm concurrent delivery, recovery links and current access.

## Acceptance boundaries

The [combined acceptance record](../2026-12-14/knowledge-v2-release-acceptance.md) still applies. The original source deletion and retained citation checks already ran. Do not repeat deletion. Keep production erasure inactive. The controlled interruption, connected account, real project questions and several days of observation require separate evidence. The [interaction targets](../knowledge-v2-architecture.md#15-performance-and-user-experience) require measurements from the signed-in flow. Passing the navigation check cannot establish a latency target.
