# Knowledge v2 subject Review at scale

15 December 2026. Local verification for tracker item 2.8. The previous failure is recorded in [the review baseline](knowledge-v2-review-and-notice-baseline.md#review-navigation-at-205-pending-changes).

The subject page reads ordered queue metadata, then reads the selected receipt and its evidence. PostgreSQL applies the current member's visibility before the page calculates the count and position. Pending v2 rows use creation time and change ID for order. Recent keeps its 14-day window and 20-entry limit.

| Requested proposal | Position | Pending total | Prev | Next |
| --- | ---: | ---: | ---: | ---: |
| 199 | 199 | 205 | 198 | 200 |
| 200 | 200 | 205 | 199 | 201 |
| 201 | 201 | 205 | 200 | 202 |
| 205 | 205 | 205 | 204 | — |

The disposable PostgreSQL 17 test uses the real subject selection, receipt reads and decision commands. It checks tied timestamps, exact quotes, missing sources, member visibility, wrong-subject links, scoped import runs and mixed legacy proposals. It also checks a decision between the queue and detail reads. When 201 is skipped before Keep on 200, the next destination is 202. A resolved receipt can still open as a saved decision.

The installed Next.js 15.5.10 Link uses automatic partial prefetch by default. Prev and Next specify this mode for the loading shell. The dynamic subject route reads the receipt and available actions on navigation. The Chrome fixture exercises the rendered toolbar at 390 × 844 and 1280 × 800. It tests keyboard navigation, touch, draft input, the command-in-progress guard and disabled controls.

The disposable Studio AI routing suite, 71 focused tests, strict TypeScript for changed modules and `git diff --check` passed. Signed-in end-to-end checks and interaction timing remain for the release gate. The task checkout stays active.

## Live fixture check

At 13:01 Cyprus time, a read-only check on green `685b7609` verified both stored Harbour Library anchor hashes. The historical twelve-day quote retained its byte range of 0–73. The approved sixteen-day correction remained at revision 2. The violet folder proposal remained pending. The evidence resolver takes a membership lock with `FOR SHARE`. The read-only transaction rejected that lock with SQLSTATE `25006`. The snapshot check does not verify signed-in reopening. No decision or source changed.
